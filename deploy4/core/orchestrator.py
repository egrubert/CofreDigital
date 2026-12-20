"""Orquestrador central do Deploy 4.0 (políticas, planos, lock compartilhado e contingência)."""

import time
from typing import Any

from .approvals import (
    ApprovalError,
    consume_approved_plan,
    create_plan,
    finish_plan,
)
from .caddy_guard import validate_proxy_change
from .constants import (
    DEFAULT_INSTALL_DIR,
    EXIT_APPROVAL_REQUIRED,
    EXIT_FORBIDDEN_OWNER_ONLY,
    EXIT_OK,
    EXIT_VALIDATION_ERROR,
    OWNER_ONLY_OPERATIONS,
    SERVICE_STATE_FAILED_AWAITING_DECISION,
)
from .env_config import read_shared_env, validate_port_number
from .identities import check_and_record_rate_limit
from .state import record_service_state
from .steps import (
    StepError,
    step_apply_proxy,
    step_build_image,
    step_deploy_swap,
    step_git_sync,
    step_preflight,
    step_rollback,
    step_smoke_test,
    step_status,
)
from .storage import LockBusyError, RuntimePaths, append_audit, shared_deploy_lock

ALL_STEPS_METADATA = [
    {
        "name": "preflight",
        "mutates": False,
        "requiresApproval": False,
        "description": "Verifica disco, memória, arquitetura, arquivos essenciais e configuração Firebase.",
    },
    {
        "name": "status",
        "mutates": False,
        "requiresApproval": False,
        "description": "Retorna estado global efetivo do serviço, container, commit e disponibilidade de rollback.",
    },
    {
        "name": "smoke-test",
        "mutates": False,
        "requiresApproval": False,
        "description": "Executa verificações HTTP reais (/healthz, /, /documents) e atualiza o estado global.",
    },
    {
        "name": "git-sync",
        "mutates": True,
        "requiresApproval": True,
        "description": "Atualiza o código da aplicação via git fetch/pull fast-forward (nunca altera o núcleo privilegiado).",
    },
    {
        "name": "build-image",
        "mutates": True,
        "requiresApproval": True,
        "description": "Salva snapshot :previous e constrói imagem cofreonline:current em ambiente sanitizado.",
    },
    {
        "name": "deploy-swap",
        "mutates": True,
        "requiresApproval": True,
        "description": "Recria container cofreonline com --no-build usando a imagem já validada.",
    },
    {
        "name": "proxy-request",
        "mutates": True,
        "requiresApproval": True,
        "description": "Solicita alteração restrita de domínio/porta no Caddy modular (backup + validate + reload).",
    },
    {
        "name": "rollback",
        "mutates": True,
        "requiresApproval": True,
        "description": "Restaura cofreonline:previous — exige aprovação explícita do proprietário (ou contingência no planHash).",
    },
]

STEP_BY_NAME = {item["name"]: item for item in ALL_STEPS_METADATA}


class PolicyError(RuntimeError):
    def __init__(self, message: str, exit_code: int = EXIT_FORBIDDEN_OWNER_ONLY) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def parse_and_validate_steps(raw_steps: list[str]) -> list[str]:
    cleaned: list[str] = []
    for raw in raw_steps:
        for part in raw.split(","):
            name = part.strip()
            if not name:
                continue
            if name in OWNER_ONLY_OPERATIONS:
                raise PolicyError(
                    f"Operação '{name}' é exclusiva do proprietário (infraestrutura/Firebase) e bloqueada para agentes.",
                    EXIT_FORBIDDEN_OWNER_ONLY,
                )
            if name not in STEP_BY_NAME:
                valid = ", ".join(STEP_BY_NAME.keys())
                raise PolicyError(
                    f"Etapa desconhecida: '{name}'. Etapas válidas: {valid}.",
                    EXIT_VALIDATION_ERROR,
                )
            if name not in cleaned:
                cleaned.append(name)
    if not cleaned:
        raise PolicyError("Nenhuma etapa especificada.", EXIT_VALIDATION_ERROR)
    return cleaned


def authorize_steps_for_actor(
    steps: list[str],
    *,
    is_owner: bool,
    agent_identity: dict[str, Any] | None = None,
) -> None:
    if is_owner:
        return
    if not agent_identity:
        raise PolicyError("Identidade do agente obrigatória.", EXIT_FORBIDDEN_OWNER_ONLY)
    allowed = set(agent_identity["allowedSteps"])
    for step in steps:
        if step == "rollback":
            raise PolicyError(
                "Rollback autônomo proibido. Solicite aprovação explícita do proprietário.",
                EXIT_FORBIDDEN_OWNER_ONLY,
            )
        if step not in allowed:
            raise PolicyError(
                f"Perfil '{agent_identity['profile']}' do agente '{agent_identity['agentId']}' não permite a etapa '{step}'.",
                EXIT_FORBIDDEN_OWNER_ONLY,
            )


def request_execution_plan(
    paths: RuntimePaths,
    *,
    requested_steps: list[str],
    install_dir: str = DEFAULT_INSTALL_DIR,
    target_ref: str = "",
    contingency_rollback: bool = False,
    proxy_domain: str = "",
    proxy_port: int | None = None,
    ttl_seconds: int = 1800,
    is_owner: bool = False,
    agent_identity: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Cria um plano verificável (planHash) sem executar alterações."""
    steps = parse_and_validate_steps(requested_steps)
    authorize_steps_for_actor(steps, is_owner=is_owner, agent_identity=agent_identity)

    env_vals = read_shared_env(install_dir)
    effective_port = validate_port_number(proxy_port or env_vals.get("PORT", "3000"))
    proxy_change = None
    if "proxy-request" in steps:
        if not proxy_domain:
            raise PolicyError(
                "A etapa 'proxy-request' exige --proxy-domain válido.",
                EXIT_VALIDATION_ERROR,
            )
        proxy_change = validate_proxy_change(proxy_domain, effective_port)

    actor = "owner" if is_owner else str(agent_identity["agentId"])
    if not is_owner and agent_identity:
        check_and_record_rate_limit(paths, agent_identity)

    max_pending = 999 if is_owner else int(agent_identity["maxPending"])
    return create_plan(
        paths,
        requested_by=actor,
        steps=steps,
        install_dir=install_dir,
        port=effective_port,
        target_ref=target_ref,
        contingency_rollback=contingency_rollback,
        proxy_change=proxy_change,
        ttl_seconds=ttl_seconds,
        max_pending_for_agent=max_pending,
        is_owner=is_owner,
    )


def execute_readonly_steps(
    paths: RuntimePaths,
    *,
    requested_steps: list[str],
    install_dir: str = DEFAULT_INSTALL_DIR,
    is_owner: bool = False,
    agent_identity: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Executa apenas etapas de leitura/verificação (preflight, status, smoke-test)."""
    steps = parse_and_validate_steps(requested_steps)
    for step in steps:
        if STEP_BY_NAME[step]["mutates"]:
            raise PolicyError(
                f"A etapa '{step}' altera estado e exige plano aprovado (--plan + aprovação do proprietário).",
                EXIT_APPROVAL_REQUIRED,
            )
    authorize_steps_for_actor(steps, is_owner=is_owner, agent_identity=agent_identity)

    actor = "owner" if is_owner else str(agent_identity["agentId"])
    if not is_owner and agent_identity:
        check_and_record_rate_limit(paths, agent_identity)

    results = []
    for step in steps:
        started = time.monotonic()
        if step == "preflight":
            out = step_preflight(install_dir)
        elif step == "status":
            out = step_status(paths, install_dir)
        elif step == "smoke-test":
            out = step_smoke_test(paths, install_dir)
        else:
            raise PolicyError(f"Etapa não suportada em modo leitura: {step}", EXIT_VALIDATION_ERROR)
        out["durationMs"] = int((time.monotonic() - started) * 1000)
        results.append(out)

    append_audit(paths, {"action": "steps.readonly", "actor": actor, "steps": steps})
    return {
        "ok": True,
        "exitCode": EXIT_OK,
        "actor": actor,
        "results": results,
    }


def execute_approved_plan(
    paths: RuntimePaths,
    *,
    plan_id: str,
    is_owner: bool = False,
    agent_identity: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Executa um plano previamente aprovado, sob o mesmo lock flock do Deploy 3.0."""
    actor = "owner" if is_owner else str(agent_identity["agentId"])
    if not is_owner and agent_identity:
        check_and_record_rate_limit(paths, agent_identity)

    with shared_deploy_lock(paths.lock_file):
        plan = consume_approved_plan(paths, plan_id)
        if not is_owner and agent_identity and plan["requestedBy"] != agent_identity["agentId"]:
            finish_plan(paths, plan_id, "denied", "Agente não é o solicitante do plano.")
            raise PolicyError(
                "Apenas o proprietário ou o próprio agente solicitante pode executar este plano.",
                EXIT_FORBIDDEN_OWNER_ONLY,
            )

        install_dir = plan["installDir"]
        steps = list(plan["steps"])
        contingency_authorized = bool(plan.get("contingencyRollback", False))
        results: list[dict[str, Any]] = []
        swapped = False

        try:
            for step in steps:
                started = time.monotonic()
                if step == "preflight":
                    out = step_preflight(install_dir)
                elif step == "status":
                    out = step_status(paths, install_dir)
                elif step == "smoke-test":
                    out = step_smoke_test(paths, install_dir, port=plan.get("port"))
                elif step == "git-sync":
                    out = step_git_sync(install_dir, target_ref=plan.get("targetRef", ""))
                elif step == "build-image":
                    out = step_build_image(install_dir)
                elif step == "deploy-swap":
                    out = step_deploy_swap(install_dir)
                    swapped = True
                elif step == "proxy-request":
                    out = step_apply_proxy(plan["proxyChange"])
                elif step == "rollback":
                    out = step_rollback(paths, install_dir)
                else:
                    raise PolicyError(f"Etapa inválida no plano: {step}", EXIT_VALIDATION_ERROR)
                out["durationMs"] = int((time.monotonic() - started) * 1000)
                results.append(out)

            finish_plan(paths, plan_id, "executed", "Todas as etapas concluídas com sucesso.")
            return {
                "ok": True,
                "exitCode": EXIT_OK,
                "planId": plan_id,
                "planHash": plan["planHash"],
                "executedBy": actor,
                "results": results,
            }
        except (StepError, LockBusyError, ApprovalError, PolicyError, Exception) as exc:
            err_msg = str(exc)
            exit_code = getattr(exc, "exit_code", 90)
            rollback_result = None
            if swapped and contingency_authorized:
                # Rollback SOMENTE ocorre aqui porque estava pré-autorizado no planHash assinado!
                try:
                    rollback_result = step_rollback(paths, install_dir)
                except Exception as rb_exc:
                    rollback_result = {"ok": False, "error": str(rb_exc)}
                finish_plan(paths, plan_id, "failed_rolled_back", err_msg)
            else:
                record_service_state(
                    paths,
                    state=SERVICE_STATE_FAILED_AWAITING_DECISION,
                    reason=f"Falha no plano {plan_id} (sem contingência pré-autorizada): {err_msg}",
                )
                finish_plan(paths, plan_id, "failed_awaiting_decision", err_msg)

            return {
                "ok": False,
                "exitCode": exit_code,
                "planId": plan_id,
                "planHash": plan["planHash"],
                "error": err_msg,
                "contingencyAuthorized": contingency_authorized,
                "rollbackResult": rollback_result,
                "results": results,
            }
