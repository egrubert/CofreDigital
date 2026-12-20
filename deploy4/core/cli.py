"""CLI híbrida (proprietário / SSH / agente JSON) do CofreOnline Deploy 4.0."""

import argparse
import json
import os
import sys
from typing import Any

from .api_server import serve_local_api
from .approvals import (
    ApprovalError,
    approve_plan_external_ssh,
    approve_plan_terminal,
    build_approval_message,
    get_plan,
    list_plans,
    summarize_plan_for_display,
)
from .constants import (
    DEFAULT_INSTALL_DIR,
    EXIT_FORBIDDEN_OWNER_ONLY,
    EXIT_INTERNAL,
    EXIT_OK,
    OWNER_ONLY_OPERATIONS,
    SPEC_VERSION,
    VERSION,
)
from .identities import (
    IdentityError,
    authenticate_agent,
    create_agent,
    list_agents,
    revoke_agent,
)
from .orchestrator import (
    ALL_STEPS_METADATA,
    PolicyError,
    execute_approved_plan,
    execute_readonly_steps,
    request_execution_plan,
)
from .storage import LockBusyError, RuntimePaths


def _emit(payload: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2))


def _require_owner_root() -> None:
    if os.geteuid() != 0:
        raise PolicyError(
            "Esta operação é exclusiva do proprietário (execute com sudo).",
            EXIT_FORBIDDEN_OWNER_ONLY,
        )


def _resolve_actor(args: argparse.Namespace, paths: RuntimePaths) -> tuple[bool, dict[str, Any] | None]:
    if args.agent_id:
        token = os.environ.get("DEPLOY4_AGENT_TOKEN", "")
        if not token:
            raise IdentityError(
                "Defina a variável de ambiente DEPLOY4_AGENT_TOKEN (tokens nunca devem ir em argumentos CLI).",
                EXIT_FORBIDDEN_OWNER_ONLY,
            )
        ident = authenticate_agent(paths, args.agent_id, token)
        return False, ident
    _require_owner_root()
    return True, None


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="deploy-v4",
        description=f"CofreOnline Deploy {VERSION} (Especificação v{SPEC_VERSION}) — Orquestrador Híbrido.",
    )
    parser.add_argument("--json", action="store_true", help="Saída estruturada em JSON.")
    parser.add_argument("--install-dir", default=DEFAULT_INSTALL_DIR, help="Pasta da aplicação (padrão: /opt/cofreonline).")
    parser.add_argument("--agent-id", default="", help="Identidade do agente (requer DEPLOY4_AGENT_TOKEN no env).")

    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("list", help="Lista todas as etapas, contratos e operações exclusivas do proprietário.")

    p_run = sub.add_parser("run", help="Executa etapas de leitura/verificação (preflight, status, smoke-test).")
    p_run.add_argument("--only", required=True, help="Etapas separadas por vírgula.")

    p_plan = sub.add_parser("plan", help="Gera plano verificável com planHash, nonce e validade.")
    p_plan.add_argument("--only", required=True, help="Etapas separadas por vírgula.")
    p_plan.add_argument("--target-ref", default="", help="Commit ou tag alvo (opcional para git-sync).")
    p_plan.add_argument("--contingency-rollback", action="store_true", help="Inclui pré-autorização de rollback no planHash.")
    p_plan.add_argument("--proxy-domain", default="", help="Domínio para solicitação proxy-request.")
    p_plan.add_argument("--proxy-port", type=int, default=None, help="Porta local para solicitação proxy-request.")
    p_plan.add_argument("--ttl", type=int, default=1800, help="Validade do plano em segundos.")

    p_plans = sub.add_parser("plans", help="Lista planos registrados.")
    p_plans.add_argument("--status", default="", help="Filtrar por status.")

    p_show = sub.add_parser("show-plan", help="Exibe detalhes e mensagem exata para assinatura SSH.")
    p_show.add_argument("plan_id")

    p_approve = sub.add_parser("approve", help="Aprova um plano (terminal root ou assinatura SSH externa).")
    p_approve.add_argument("plan_id")
    p_approve.add_argument("--principal", default="", help="Identidade da chave SSH (para canal externo).")
    p_approve.add_argument("--signature-file", default="", help="Caminho do arquivo de assinatura SSH (.sig).")

    p_exec = sub.add_parser("execute", help="Executa um plano previamente aprovado (lock compartilhado com v3.0).")
    p_exec.add_argument("plan_id")

    p_agent = sub.add_parser("agent", help="Administra identidades individuais de agentes (exclusivo proprietário).")
    ag_sub = p_agent.add_subparsers(dest="agent_cmd", required=True)
    ag_create = ag_sub.add_parser("create", help="Cria agente e exibe token uma única vez.")
    ag_create.add_argument("agent_id")
    ag_create.add_argument("--profile", required=True, choices=["reader", "deployer", "proxy_requester"])
    ag_create.add_argument("--description", default="")
    ag_create.add_argument("--max-pending", type=int, default=3)
    ag_create.add_argument("--max-per-hour", type=int, default=20)
    ag_revoke = ag_sub.add_parser("revoke", help="Revoga credencial de um agente.")
    ag_revoke.add_argument("agent_id")
    ag_revoke.add_argument("--reason", default="")
    ag_sub.add_parser("list", help="Lista identidades registradas (sem hashes/tokens).")

    p_serve = sub.add_parser("serve-api", help="Inicia API HTTP estritamente local (127.0.0.1 ou Unix socket).")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8787)
    p_serve.add_argument("--unix-socket", default="")

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    paths = RuntimePaths()

    try:
        if args.command == "list":
            _emit(
                {
                    "ok": True,
                    "version": VERSION,
                    "specVersion": SPEC_VERSION,
                    "steps": ALL_STEPS_METADATA,
                    "ownerOnlyOperations": list(OWNER_ONLY_OPERATIONS),
                },
                args.json,
            )
            return EXIT_OK

        if args.command == "agent":
            _require_owner_root()
            paths.ensure_all()
            if args.agent_cmd == "create":
                created = create_agent(
                    paths,
                    args.agent_id,
                    args.profile,
                    description=args.description,
                    max_pending=args.max_pending,
                    max_per_hour=args.max_per_hour,
                )
                _emit({"ok": True, "agent": created, "notice": "Guarde este token agora; ele não será exibido novamente."}, args.json)
            elif args.agent_cmd == "revoke":
                rev = revoke_agent(paths, args.agent_id, reason=args.reason)
                _emit({"ok": True, "agent": rev}, args.json)
            elif args.agent_cmd == "list":
                _emit({"ok": True, "agents": list_agents(paths)}, args.json)
            return EXIT_OK

        if args.command == "serve-api":
            _require_owner_root()
            serve_local_api(
                paths,
                install_dir=args.install_dir,
                host=args.host,
                port=args.port,
                unix_socket=args.unix_socket,
            )
            return EXIT_OK

        if args.command == "approve":
            if args.signature_file:
                if not args.principal:
                    raise PolicyError("Informe --principal junto de --signature-file.", 70)
                with open(args.signature_file, "r", encoding="utf-8") as fh:
                    sig_pem = fh.read()
                approved = approve_plan_external_ssh(
                    paths,
                    plan_id=args.plan_id,
                    signer_principal=args.principal,
                    signature_pem=sig_pem,
                )
            else:
                _require_owner_root()
                approved = approve_plan_terminal(paths, args.plan_id)
            _emit({"ok": True, "plan": summarize_plan_for_display(approved)}, args.json)
            return EXIT_OK

        if args.command == "show-plan":
            is_owner, agent = _resolve_actor(args, paths)
            plan = get_plan(paths, args.plan_id)
            if not is_owner and agent and plan["requestedBy"] != agent["agentId"]:
                raise PolicyError("Acesso negado a plano de outro agente.", EXIT_FORBIDDEN_OWNER_ONLY)
            msg = build_approval_message(
                plan_id=plan["planId"],
                plan_hash=plan["planHash"],
                nonce=plan["nonce"],
                expires_at_ts=int(plan["expiresAtTs"]),
            )
            _emit({"ok": True, "plan": summarize_plan_for_display(plan), "signingMessage": msg}, args.json)
            return EXIT_OK

        if args.command == "plans":
            is_owner, agent = _resolve_actor(args, paths)
            items = list_plans(paths, status_filter=args.status or None)
            if not is_owner and agent:
                items = [p for p in items if p.get("requestedBy") == agent["agentId"]]
            _emit({"ok": True, "plans": [summarize_plan_for_display(p) for p in items]}, args.json)
            return EXIT_OK

        if args.command == "run":
            is_owner, agent = _resolve_actor(args, paths)
            out = execute_readonly_steps(
                paths,
                requested_steps=[args.only],
                install_dir=args.install_dir,
                is_owner=is_owner,
                agent_identity=agent,
            )
            _emit(out, args.json)
            return int(out["exitCode"])

        if args.command == "plan":
            is_owner, agent = _resolve_actor(args, paths)
            paths.ensure_all()
            plan = request_execution_plan(
                paths,
                requested_steps=[args.only],
                install_dir=args.install_dir,
                target_ref=args.target_ref,
                contingency_rollback=args.contingency_rollback,
                proxy_domain=args.proxy_domain,
                proxy_port=args.proxy_port,
                ttl_seconds=args.ttl,
                is_owner=is_owner,
                agent_identity=agent,
            )
            msg = build_approval_message(
                plan_id=plan["planId"],
                plan_hash=plan["planHash"],
                nonce=plan["nonce"],
                expires_at_ts=int(plan["expiresAtTs"]),
            )
            _emit({"ok": True, "plan": summarize_plan_for_display(plan), "signingMessage": msg}, args.json)
            return EXIT_OK

        if args.command == "execute":
            is_owner, agent = _resolve_actor(args, paths)
            out = execute_approved_plan(
                paths,
                plan_id=args.plan_id,
                is_owner=is_owner,
                agent_identity=agent,
            )
            _emit(out, args.json)
            return int(out["exitCode"])

        parser.error(f"Comando inválido: {args.command}")
        return EXIT_INTERNAL
    except (IdentityError, ApprovalError, PolicyError, LockBusyError) as exc:
        _emit({"ok": False, "exitCode": exc.exit_code, "error": str(exc)}, args.json)
        return int(exc.exit_code)
    except Exception as exc:
        _emit({"ok": False, "exitCode": EXIT_INTERNAL, "error": str(exc)}, args.json)
        return EXIT_INTERNAL


if __name__ == "__main__":
    sys.exit(main())
