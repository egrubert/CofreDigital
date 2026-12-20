"""API HTTP local do Deploy 4.0 (stdlib Python, bind exclusivo em 127.0.0.1 ou Unix socket)."""

import http.server
import json
import os
import socketserver
from typing import Any

from .approvals import ApprovalError, approve_plan_external_ssh, get_plan, list_plans, summarize_plan_for_display
from .constants import DEFAULT_INSTALL_DIR, DEFAULT_UNIX_SOCKET, EXIT_INTERNAL
from .identities import IdentityError, authenticate_bearer_header
from .orchestrator import (
    ALL_STEPS_METADATA,
    PolicyError,
    execute_approved_plan,
    execute_readonly_steps,
    request_execution_plan,
)
from .state import load_service_state
from .storage import LockBusyError, RuntimePaths

MAX_BODY_BYTES = 64 * 1024  # 64 KB — evita abuso de memória na VM Micro 1 GB


def _status_for_exit_code(exit_code: int) -> int:
    if exit_code == 0:
        return 200
    if exit_code in (43,):
        return 403
    if exit_code in (44, 45, 70):
        return 400
    if exit_code == 46:
        return 429
    if exit_code == 60:
        return 409
    return 500


def make_handler(paths: RuntimePaths, install_dir: str):
    class Deploy4Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            # Silencia log HTTP padrão para não vazar tokens/cabeçalhos
            return

        def _send_json(self, code: int, payload: dict[str, Any]) -> None:
            body = (json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json_body(self) -> dict[str, Any]:
            length_raw = self.headers.get("Content-Length", "0")
            try:
                length = int(length_raw)
            except ValueError as exc:
                raise PolicyError("Content-Length inválido.", 70) from exc
            if length < 0 or length > MAX_BODY_BYTES:
                raise PolicyError("Corpo da requisição excede o limite de 64 KB.", 70)
            if length == 0:
                return {}
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise PolicyError("JSON inválido na requisição.", 70) from exc
            if not isinstance(data, dict):
                raise PolicyError("O corpo JSON deve ser um objeto.", 70)
            return data

        def _require_agent(self) -> dict[str, Any]:
            return authenticate_bearer_header(paths, self.headers.get("Authorization", ""))

        def do_GET(self) -> None:  # noqa: N802
            try:
                if self.path == "/v1/health":
                    self._send_json(200, {"ok": True, "serviceState": load_service_state(paths)})
                    return
                agent = self._require_agent()
                if self.path == "/v1/steps":
                    self._send_json(200, {"ok": True, "agent": agent["agentId"], "steps": ALL_STEPS_METADATA})
                    return
                if self.path == "/v1/status":
                    out = execute_readonly_steps(
                        paths,
                        requested_steps=["status"],
                        install_dir=install_dir,
                        agent_identity=agent,
                    )
                    self._send_json(200, out)
                    return
                if self.path.startswith("/v1/plans/"):
                    plan_id = self.path[len("/v1/plans/"):].strip().strip("/")
                    plan = get_plan(paths, plan_id)
                    if plan["requestedBy"] != agent["agentId"]:
                        raise PolicyError("Plano pertence a outro solicitante.", 43)
                    self._send_json(200, {"ok": True, "plan": summarize_plan_for_display(plan)})
                    return
                if self.path == "/v1/plans":
                    own = [
                        summarize_plan_for_display(p)
                        for p in list_plans(paths)
                        if p.get("requestedBy") == agent["agentId"]
                    ]
                    self._send_json(200, {"ok": True, "plans": own})
                    return
                self._send_json(404, {"ok": False, "error": "Rota não encontrada."})
            except (IdentityError, ApprovalError, PolicyError, LockBusyError) as exc:
                self._send_json(_status_for_exit_code(exc.exit_code), {"ok": False, "exitCode": exc.exit_code, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "exitCode": EXIT_INTERNAL, "error": str(exc)})

        def do_POST(self) -> None:  # noqa: N802
            try:
                body = self._read_json_body()
                # Endpoint de aprovação externa exige assinatura SSH válida (não aceita autoaprovação por agente)
                if self.path == "/v1/approvals/external":
                    plan_id = str(body.get("planId", "")).strip()
                    principal = str(body.get("principal", "")).strip()
                    signature_pem = str(body.get("signature", ""))
                    approved = approve_plan_external_ssh(
                        paths,
                        plan_id=plan_id,
                        signer_principal=principal,
                        signature_pem=signature_pem,
                    )
                    self._send_json(200, {"ok": True, "plan": summarize_plan_for_display(approved)})
                    return

                agent = self._require_agent()
                if self.path == "/v1/run-readonly":
                    steps = body.get("steps", [])
                    if not isinstance(steps, list):
                        raise PolicyError("Campo 'steps' deve ser uma lista.", 70)
                    out = execute_readonly_steps(
                        paths,
                        requested_steps=[str(s) for s in steps],
                        install_dir=install_dir,
                        agent_identity=agent,
                    )
                    self._send_json(_status_for_exit_code(out["exitCode"]), out)
                    return

                if self.path == "/v1/plans":
                    steps = body.get("steps", [])
                    if not isinstance(steps, list):
                        raise PolicyError("Campo 'steps' deve ser uma lista.", 70)
                    plan = request_execution_plan(
                        paths,
                        requested_steps=[str(s) for s in steps],
                        install_dir=install_dir,
                        target_ref=str(body.get("targetRef", "")),
                        contingency_rollback=bool(body.get("contingencyRollback", False)),
                        proxy_domain=str(body.get("proxyDomain", "")),
                        proxy_port=body.get("proxyPort"),
                        ttl_seconds=int(body.get("ttlSeconds", 1800)),
                        agent_identity=agent,
                    )
                    self._send_json(201, {"ok": True, "plan": summarize_plan_for_display(plan)})
                    return

                if self.path.startswith("/v1/plans/") and self.path.endswith("/execute"):
                    plan_id = self.path[len("/v1/plans/"):-len("/execute")].strip().strip("/")
                    out = execute_approved_plan(paths, plan_id=plan_id, agent_identity=agent)
                    self._send_json(_status_for_exit_code(out["exitCode"]), out)
                    return

                self._send_json(404, {"ok": False, "error": "Rota não encontrada."})
            except (IdentityError, ApprovalError, PolicyError, LockBusyError) as exc:
                self._send_json(_status_for_exit_code(exc.exit_code), {"ok": False, "exitCode": exc.exit_code, "error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"ok": False, "exitCode": EXIT_INTERNAL, "error": str(exc)})

    return Deploy4Handler


class _UnixHTTPServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


class _LocalHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def serve_local_api(
    paths: RuntimePaths,
    *,
    install_dir: str = DEFAULT_INSTALL_DIR,
    host: str = "127.0.0.1",
    port: int = 8787,
    unix_socket: str = "",
) -> None:
    """Inicia API estritamente local (127.0.0.1 ou Unix socket — zero exposição pública)."""
    paths.ensure_all()
    handler = make_handler(paths, install_dir)
    if unix_socket:
        os.makedirs(os.path.dirname(unix_socket), mode=0o750, exist_ok=True)
        if os.path.exists(unix_socket):
            os.unlink(unix_socket)
        server = _UnixHTTPServer(unix_socket, handler)
        os.chmod(unix_socket, 0o660)
    else:
        if host not in ("127.0.0.1", "::1", "localhost"):
            raise ValueError(
                "Por segurança, a API do Deploy 4.0 aceita bind apenas em 127.0.0.1/localhost ou Unix socket."
            )
        server = _LocalHTTPServer((host, port), handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if unix_socket and os.path.exists(unix_socket):
            os.unlink(unix_socket)


def default_socket_path() -> str:
    return DEFAULT_UNIX_SOCKET
