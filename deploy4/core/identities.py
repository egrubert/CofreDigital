"""Gestão de identidades individuais de agentes, revogação e rate limits (Objeção 3.4)."""

import hashlib
import hmac
import re
import secrets
from typing import Any

from .constants import (
    AGENT_PROFILES,
    DEFAULT_MAX_PENDING_PER_AGENT,
    DEFAULT_MAX_REQUESTS_PER_HOUR,
    EXIT_FORBIDDEN_OWNER_ONLY,
    EXIT_RATE_LIMITED,
    EXIT_VALIDATION_ERROR,
)
from .storage import (
    RuntimePaths,
    append_audit,
    atomic_write_json,
    read_json,
    utc_now_iso,
    utc_timestamp,
)

AGENT_ID_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{2,47}$")


class IdentityError(RuntimeError):
    def __init__(self, message: str, exit_code: int = EXIT_VALIDATION_ERROR) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def _hash_token(token: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256",
        token.encode("utf-8"),
        bytes.fromhex(salt_hex),
        120_000,
    ).hex()


def _load_registry(paths: RuntimePaths) -> dict[str, Any]:
    return read_json(paths.agents_file, default={"agents": {}})


def _save_registry(paths: RuntimePaths, registry: dict[str, Any]) -> None:
    atomic_write_json(paths.agents_file, registry, mode=0o600)


def create_agent(
    paths: RuntimePaths,
    agent_id: str,
    profile: str,
    description: str = "",
    max_pending: int = DEFAULT_MAX_PENDING_PER_AGENT,
    max_per_hour: int = DEFAULT_MAX_REQUESTS_PER_HOUR,
) -> dict[str, Any]:
    """Cria nova identidade individual de agente (somente proprietário)."""
    if not AGENT_ID_RE.match(agent_id):
        raise IdentityError("agentId inválido (use 3–48 caracteres: letras, números, _ ou -).")
    if profile not in AGENT_PROFILES:
        valid = ", ".join(sorted(AGENT_PROFILES.keys()))
        raise IdentityError(f"Perfil inválido. Opções permitidas: {valid}.")
    if max_pending < 1 or max_pending > 50:
        raise IdentityError("maxPending deve estar entre 1 e 50.")
    if max_per_hour < 1 or max_per_hour > 500:
        raise IdentityError("maxPerHour deve estar entre 1 e 500.")

    registry = _load_registry(paths)
    if agent_id in registry["agents"]:
        raise IdentityError(f"Agente '{agent_id}' já existe.")

    raw_token = secrets.token_urlsafe(32)
    salt_hex = secrets.token_hex(16)
    record = {
        "agentId": agent_id,
        "profile": profile,
        "description": description[:200],
        "tokenSalt": salt_hex,
        "tokenHash": _hash_token(raw_token, salt_hex),
        "maxPending": int(max_pending),
        "maxPerHour": int(max_per_hour),
        "revoked": False,
        "createdAt": utc_now_iso(),
        "revokedAt": None,
    }
    registry["agents"][agent_id] = record
    _save_registry(paths, registry)
    append_audit(
        paths,
        {
            "action": "agent.create",
            "actor": "owner",
            "agentId": agent_id,
            "profile": profile,
        },
    )
    # Token retornado APENAS uma vez na criação — nunca persistido em texto puro
    return {
        "agentId": agent_id,
        "profile": profile,
        "token": raw_token,
        "maxPending": record["maxPending"],
        "maxPerHour": record["maxPerHour"],
        "createdAt": record["createdAt"],
    }


def revoke_agent(paths: RuntimePaths, agent_id: str, reason: str = "") -> dict[str, Any]:
    registry = _load_registry(paths)
    record = registry["agents"].get(agent_id)
    if not record:
        raise IdentityError(f"Agente '{agent_id}' não encontrado.")
    record["revoked"] = True
    record["revokedAt"] = utc_now_iso()
    record["revokeReason"] = reason[:200]
    _save_registry(paths, registry)
    append_audit(
        paths,
        {
            "action": "agent.revoke",
            "actor": "owner",
            "agentId": agent_id,
            "reason": reason[:200],
        },
    )
    return {
        "agentId": agent_id,
        "revoked": True,
        "revokedAt": record["revokedAt"],
    }


def list_agents(paths: RuntimePaths) -> list[dict[str, Any]]:
    registry = _load_registry(paths)
    out = []
    for rec in registry["agents"].values():
        out.append(
            {
                "agentId": rec["agentId"],
                "profile": rec["profile"],
                "description": rec.get("description", ""),
                "maxPending": rec.get("maxPending", DEFAULT_MAX_PENDING_PER_AGENT),
                "maxPerHour": rec.get("maxPerHour", DEFAULT_MAX_REQUESTS_PER_HOUR),
                "revoked": bool(rec.get("revoked", False)),
                "createdAt": rec.get("createdAt"),
                "revokedAt": rec.get("revokedAt"),
            }
        )
    out.sort(key=lambda item: item["agentId"])
    return out


def authenticate_agent(paths: RuntimePaths, agent_id: str, raw_token: str) -> dict[str, Any]:
    """Autentica credencial do agente em tempo constante."""
    if not agent_id or not raw_token:
        raise IdentityError("Credenciais de agente ausentes.", EXIT_FORBIDDEN_OWNER_ONLY)
    registry = _load_registry(paths)
    rec = registry["agents"].get(agent_id)
    if not rec:
        append_audit(paths, {"action": "agent.auth_denied", "agentId": agent_id, "reason": "unknown"})
        raise IdentityError("Identidade de agente inválida.", EXIT_FORBIDDEN_OWNER_ONLY)
    if rec.get("revoked"):
        append_audit(paths, {"action": "agent.auth_denied", "agentId": agent_id, "reason": "revoked"})
        raise IdentityError("Credencial revogada pelo proprietário.", EXIT_FORBIDDEN_OWNER_ONLY)
    expected = rec.get("tokenHash", "")
    actual = _hash_token(raw_token, rec["tokenSalt"])
    if not hmac.compare_digest(expected, actual):
        append_audit(paths, {"action": "agent.auth_denied", "agentId": agent_id, "reason": "bad_token"})
        raise IdentityError("Credencial de agente inválida.", EXIT_FORBIDDEN_OWNER_ONLY)
    return {
        "agentId": rec["agentId"],
        "profile": rec["profile"],
        "maxPending": int(rec.get("maxPending", DEFAULT_MAX_PENDING_PER_AGENT)),
        "maxPerHour": int(rec.get("maxPerHour", DEFAULT_MAX_REQUESTS_PER_HOUR)),
        "allowedSteps": list(AGENT_PROFILES[rec["profile"]]["steps"]),
        "canRequestPlan": bool(AGENT_PROFILES[rec["profile"]]["can_request_plan"]),
        "canRequestProxy": bool(AGENT_PROFILES[rec["profile"]]["can_request_proxy"]),
    }


def authenticate_bearer_header(paths: RuntimePaths, auth_header: str) -> dict[str, Any]:
    """Aceita formato 'Bearer <agentId>:<token>'."""
    if not auth_header or not auth_header.startswith("Bearer "):
        raise IdentityError("Cabeçalho Authorization ausente ou inválido.", EXIT_FORBIDDEN_OWNER_ONLY)
    payload = auth_header[7:].strip()
    if ":" not in payload:
        raise IdentityError("Formato esperado: Bearer <agentId>:<token>.", EXIT_FORBIDDEN_OWNER_ONLY)
    agent_id, raw_token = payload.split(":", 1)
    return authenticate_agent(paths, agent_id.strip(), raw_token.strip())


def check_and_record_rate_limit(paths: RuntimePaths, agent_identity: dict[str, Any]) -> None:
    """Impõe limite de frequência por hora por agente (Objeção 3.4)."""
    agent_id = agent_identity["agentId"]
    max_per_hour = int(agent_identity.get("maxPerHour", DEFAULT_MAX_REQUESTS_PER_HOUR))
    now = utc_timestamp()
    window_start = now - 3600

    store = read_json(paths.rate_limits_file, default={"windows": {}})
    timestamps = [int(ts) for ts in store["windows"].get(agent_id, []) if int(ts) >= window_start]
    if len(timestamps) >= max_per_hour:
        append_audit(
            paths,
            {
                "action": "agent.rate_limited",
                "agentId": agent_id,
                "countLastHour": len(timestamps),
                "limit": max_per_hour,
            },
        )
        raise IdentityError(
            f"Limite de frequência excedido ({max_per_hour}/hora) para o agente '{agent_id}'.",
            EXIT_RATE_LIMITED,
        )
    timestamps.append(now)
    store["windows"][agent_id] = timestamps
    atomic_write_json(paths.rate_limits_file, store, mode=0o600)
