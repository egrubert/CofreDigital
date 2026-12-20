"""Planos, planHash SHA-256, aprovações (terminal ou SSH criptográfica) e anti-replay."""

import os
import secrets
import subprocess
import tempfile
from typing import Any

from .constants import (
    DEFAULT_MAX_PENDING_PER_AGENT,
    DEFAULT_PLAN_TTL_SECONDS,
    EXIT_APPROVAL_INVALID,
    EXIT_APPROVAL_REQUIRED,
    EXIT_RATE_LIMITED,
    SSH_SIGNATURE_NAMESPACE,
    resolve_bin,
)
from .storage import (
    RuntimePaths,
    append_audit,
    atomic_write_json,
    canonical_json,
    read_json,
    sha256_json,
    utc_now_iso,
    utc_timestamp,
)


class ApprovalError(RuntimeError):
    def __init__(self, message: str, exit_code: int = EXIT_APPROVAL_INVALID) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def compute_plan_hash(plan_payload: dict[str, Any]) -> str:
    """Calcula SHA-256 canônico sobre os campos imutáveis do plano."""
    immutable = {
        "steps": list(plan_payload["steps"]),
        "targetRef": plan_payload.get("targetRef", ""),
        "contingencyRollback": bool(plan_payload.get("contingencyRollback", False)),
        "proxyChange": plan_payload.get("proxyChange"),
        "installDir": plan_payload.get("installDir", ""),
        "port": int(plan_payload.get("port", 3000)),
        "nonce": plan_payload["nonce"],
        "expiresAtTs": int(plan_payload["expiresAtTs"]),
        "requestedBy": plan_payload["requestedBy"],
    }
    return sha256_json(immutable)


def build_approval_message(plan_id: str, plan_hash: str, nonce: str, expires_at_ts: int) -> str:
    """Mensagem exata assinada pelo proprietário no canal externo confiável."""
    return (
        f"COFREONLINE-DEPLOY4-APPROVAL\n"
        f"planId={plan_id}\n"
        f"planHash={plan_hash}\n"
        f"nonce={nonce}\n"
        f"expiresAtTs={expires_at_ts}\n"
    )


def _prune_expired(plans: dict[str, Any], now_ts: int) -> None:
    for rec in plans.values():
        if rec.get("status") == "pending" and int(rec.get("expiresAtTs", 0)) < now_ts:
            rec["status"] = "expired"


def create_plan(
    paths: RuntimePaths,
    *,
    requested_by: str,
    steps: list[str],
    install_dir: str,
    port: int,
    target_ref: str = "",
    contingency_rollback: bool = False,
    proxy_change: dict[str, Any] | None = None,
    ttl_seconds: int = DEFAULT_PLAN_TTL_SECONDS,
    max_pending_for_agent: int = DEFAULT_MAX_PENDING_PER_AGENT,
    is_owner: bool = False,
) -> dict[str, Any]:
    """Registra um plano verificável preso a planHash, nonce e validade."""
    now_ts = utc_timestamp()
    store = read_json(paths.plans_file, default={"plans": {}})
    _prune_expired(store["plans"], now_ts)

    if not is_owner:
        pending_count = sum(
            1
            for rec in store["plans"].values()
            if rec.get("requestedBy") == requested_by and rec.get("status") == "pending"
        )
        if pending_count >= max_pending_for_agent:
            append_audit(
                paths,
                {
                    "action": "plan.pending_limit_exceeded",
                    "agentId": requested_by,
                    "pendingCount": pending_count,
                    "limit": max_pending_for_agent,
                },
            )
            raise ApprovalError(
                f"Limite de planos pendentes excedido ({max_pending_for_agent}) para '{requested_by}'.",
                EXIT_RATE_LIMITED,
            )

    ttl = max(60, min(int(ttl_seconds), 86400))
    plan_id = f"plan-{secrets.token_hex(8)}"
    nonce = secrets.token_hex(16)
    expires_at_ts = now_ts + ttl

    payload = {
        "steps": list(steps),
        "targetRef": target_ref,
        "contingencyRollback": bool(contingency_rollback),
        "proxyChange": proxy_change,
        "installDir": install_dir,
        "port": int(port),
        "nonce": nonce,
        "expiresAtTs": expires_at_ts,
        "requestedBy": requested_by,
    }
    plan_hash = compute_plan_hash(payload)

    record = {
        "planId": plan_id,
        "planHash": plan_hash,
        "status": "pending",
        "createdAt": utc_now_iso(),
        "approvedAt": None,
        "approvedBy": None,
        "approvalChannel": None,
        "executedAt": None,
        **payload,
    }
    store["plans"][plan_id] = record
    atomic_write_json(paths.plans_file, store, mode=0o600)
    append_audit(
        paths,
        {
            "action": "plan.create",
            "actor": requested_by,
            "planId": plan_id,
            "planHash": plan_hash,
            "steps": list(steps),
            "contingencyRollback": bool(contingency_rollback),
        },
    )
    return record


def get_plan(paths: RuntimePaths, plan_id: str) -> dict[str, Any]:
    store = read_json(paths.plans_file, default={"plans": {}})
    _prune_expired(store["plans"], utc_timestamp())
    rec = store["plans"].get(plan_id)
    if not rec:
        raise ApprovalError(f"Plano '{plan_id}' não encontrado.")
    return rec


def list_plans(paths: RuntimePaths, status_filter: str | None = None) -> list[dict[str, Any]]:
    store = read_json(paths.plans_file, default={"plans": {}})
    _prune_expired(store["plans"], utc_timestamp())
    items = list(store["plans"].values())
    if status_filter:
        items = [item for item in items if item.get("status") == status_filter]
    items.sort(key=lambda item: item.get("createdAt", ""), reverse=True)
    return items


def _mark_nonce_used(paths: RuntimePaths, nonce: str, plan_id: str) -> None:
    store = read_json(paths.used_nonces_file, default={"nonces": {}})
    if nonce in store["nonces"]:
        raise ApprovalError("Nonce já utilizado — tentativa de reutilização (replay) bloqueada.")
    store["nonces"][nonce] = {
        "planId": plan_id,
        "usedAt": utc_now_iso(),
    }
    atomic_write_json(paths.used_nonces_file, store, mode=0o600)


def approve_plan_terminal(
    paths: RuntimePaths,
    plan_id: str,
    approver_identity: str = "owner-terminal",
) -> dict[str, Any]:
    """Aprovação local exclusiva do proprietário no terminal."""
    store = read_json(paths.plans_file, default={"plans": {}})
    now_ts = utc_timestamp()
    _prune_expired(store["plans"], now_ts)
    rec = store["plans"].get(plan_id)
    if not rec:
        raise ApprovalError(f"Plano '{plan_id}' não encontrado.")
    if rec["status"] != "pending":
        raise ApprovalError(f"Plano '{plan_id}' não está pendente (status: {rec['status']}).")
    expected_hash = compute_plan_hash(rec)
    if rec["planHash"] != expected_hash:
        raise ApprovalError("Integridade do plano violada (planHash divergente).")

    rec["status"] = "approved"
    rec["approvedAt"] = utc_now_iso()
    rec["approvedBy"] = approver_identity
    rec["approvalChannel"] = "terminal"
    atomic_write_json(paths.plans_file, store, mode=0o600)

    append_audit(
        paths,
        {
            "action": "plan.approve",
            "approver": approver_identity,
            "channel": "terminal",
            "planId": plan_id,
            "planHash": rec["planHash"],
        },
    )
    return rec


def verify_ssh_signature_file(
    *,
    allowed_signers_file: str,
    signer_principal: str,
    message: str,
    signature_pem: str,
) -> bool:
    """Verifica assinatura criptográfica OpenSSH (ssh-keygen -Y verify) — 100% gratuito."""
    if not os.path.exists(allowed_signers_file):
        raise ApprovalError(
            f"Arquivo de chaves públicas do proprietário ausente: {allowed_signers_file}"
        )
    ssh_keygen = resolve_bin("ssh-keygen")
    with tempfile.TemporaryDirectory(prefix="cofre-sig-") as tmpdir:
        sig_path = os.path.join(tmpdir, "approval.sig")
        with open(sig_path, "w", encoding="utf-8") as fh:
            fh.write(signature_pem)
        proc = subprocess.run(
            [
                ssh_keygen,
                "-Y",
                "verify",
                "-f",
                allowed_signers_file,
                "-I",
                signer_principal,
                "-n",
                SSH_SIGNATURE_NAMESPACE,
                "-s",
                sig_path,
            ],
            input=message.encode("utf-8"),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
            timeout=10,
        )
        return proc.returncode == 0


def approve_plan_external_ssh(
    paths: RuntimePaths,
    *,
    plan_id: str,
    signer_principal: str,
    signature_pem: str,
) -> dict[str, Any]:
    """Aprovação por canal externo confiável com assinatura SSH vinculada ao planHash (Objeção 3.2)."""
    store = read_json(paths.plans_file, default={"plans": {}})
    now_ts = utc_timestamp()
    _prune_expired(store["plans"], now_ts)
    rec = store["plans"].get(plan_id)
    if not rec:
        raise ApprovalError(f"Plano '{plan_id}' não encontrado.")
    if rec["status"] != "pending":
        raise ApprovalError(f"Plano '{plan_id}' não está pendente (status: {rec['status']}).")

    expected_hash = compute_plan_hash(rec)
    if rec["planHash"] != expected_hash:
        raise ApprovalError("Integridade do plano violada (planHash divergente).")

    message = build_approval_message(
        plan_id=rec["planId"],
        plan_hash=rec["planHash"],
        nonce=rec["nonce"],
        expires_at_ts=int(rec["expiresAtTs"]),
    )
    valid = verify_ssh_signature_file(
        allowed_signers_file=paths.allowed_signers_file,
        signer_principal=signer_principal,
        message=message,
        signature_pem=signature_pem,
    )
    if not valid:
        append_audit(
            paths,
            {
                "action": "plan.approve_denied",
                "approver": signer_principal,
                "channel": "external-ssh",
                "planId": plan_id,
                "reason": "invalid_signature",
            },
        )
        raise ApprovalError("Assinatura criptográfica SSH inválida ou chave não autorizada.")

    rec["status"] = "approved"
    rec["approvedAt"] = utc_now_iso()
    rec["approvedBy"] = signer_principal
    rec["approvalChannel"] = "external-ssh"
    atomic_write_json(paths.plans_file, store, mode=0o600)

    append_audit(
        paths,
        {
            "action": "plan.approve",
            "approver": signer_principal,
            "channel": "external-ssh",
            "planId": plan_id,
            "planHash": rec["planHash"],
        },
    )
    return rec


def consume_approved_plan(paths: RuntimePaths, plan_id: str) -> dict[str, Any]:
    """Consome um plano aprovado exatamente uma vez (proteção contra replay)."""
    store = read_json(paths.plans_file, default={"plans": {}})
    now_ts = utc_timestamp()
    _prune_expired(store["plans"], now_ts)
    rec = store["plans"].get(plan_id)
    if not rec:
        raise ApprovalError(f"Plano '{plan_id}' não encontrado.", EXIT_APPROVAL_REQUIRED)
    if rec["status"] == "expired":
        raise ApprovalError(f"Plano '{plan_id}' expirou; gere um novo plano.", EXIT_APPROVAL_INVALID)
    if rec["status"] == "executed":
        raise ApprovalError(
            f"Plano '{plan_id}' já foi executado (replay bloqueado).",
            EXIT_APPROVAL_INVALID,
        )
    if rec["status"] != "approved":
        raise ApprovalError(
            f"Plano '{plan_id}' aguarda aprovação do proprietário.",
            EXIT_APPROVAL_REQUIRED,
        )
    if compute_plan_hash(rec) != rec["planHash"]:
        raise ApprovalError("Integridade do plano violada (planHash divergente).")

    _mark_nonce_used(paths, rec["nonce"], plan_id)
    rec["status"] = "executing"
    rec["executedAt"] = utc_now_iso()
    atomic_write_json(paths.plans_file, store, mode=0o600)
    return rec


def finish_plan(paths: RuntimePaths, plan_id: str, final_status: str, summary: str = "") -> None:
    store = read_json(paths.plans_file, default={"plans": {}})
    rec = store["plans"].get(plan_id)
    if not rec:
        return
    rec["status"] = final_status
    rec["summary"] = summary[:400]
    rec["finishedAt"] = utc_now_iso()
    atomic_write_json(paths.plans_file, store, mode=0o600)
    append_audit(
        paths,
        {
            "action": "plan.finish",
            "planId": plan_id,
            "planHash": rec["planHash"],
            "status": final_status,
            "summary": summary[:200],
        },
    )


def summarize_plan_for_display(plan: dict[str, Any]) -> dict[str, Any]:
    return {
        "planId": plan["planId"],
        "planHash": plan["planHash"],
        "status": plan["status"],
        "requestedBy": plan["requestedBy"],
        "steps": plan["steps"],
        "targetRef": plan.get("targetRef", ""),
        "contingencyRollback": bool(plan.get("contingencyRollback", False)),
        "proxyChange": plan.get("proxyChange"),
        "port": plan.get("port"),
        "expiresAtTs": plan.get("expiresAtTs"),
        "createdAt": plan.get("createdAt"),
        "approvedBy": plan.get("approvedBy"),
        "approvalChannel": plan.get("approvalChannel"),
        "canonicalPreview": canonical_json(
            {
                "steps": plan["steps"],
                "contingencyRollback": bool(plan.get("contingencyRollback", False)),
                "proxyChange": plan.get("proxyChange"),
            }
        ),
    }
