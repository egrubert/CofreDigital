"""Testes unitários do núcleo CofreOnline Deploy 4.0 (stdlib unittest)."""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

DEPLOY4_ROOT = str(Path(__file__).resolve().parent.parent)
if DEPLOY4_ROOT not in sys.path:
    sys.path.insert(0, DEPLOY4_ROOT)

from core.approvals import (  # noqa: E402
    ApprovalError,
    approve_plan_terminal,
    consume_approved_plan,
    create_plan,
    finish_plan,
)
from core.caddy_guard import CaddyGuardError, render_site_block, validate_proxy_change  # noqa: E402
from core.constants import (  # noqa: E402
    EXIT_APPROVAL_INVALID,
    EXIT_APPROVAL_REQUIRED,
    EXIT_FORBIDDEN_OWNER_ONLY,
    EXIT_LOCK_BUSY,
    EXIT_RATE_LIMITED,
    SERVICE_STATE_DEGRADED,
    SERVICE_STATE_FAILED_AWAITING_DECISION,
    SERVICE_STATE_HEALTHY,
    SERVICE_STATE_RECOVERING,
)
from core.env_config import read_shared_env, validate_firebase_config  # noqa: E402
from core.identities import (  # noqa: E402
    IdentityError,
    authenticate_agent,
    authenticate_bearer_header,
    check_and_record_rate_limit,
    create_agent,
    revoke_agent,
)
from core.orchestrator import (  # noqa: E402
    PolicyError,
    authorize_steps_for_actor,
    parse_and_validate_steps,
    request_execution_plan,
)
from core.state import compute_service_state  # noqa: E402
from core.storage import LockBusyError, RuntimePaths, shared_deploy_lock  # noqa: E402


class TestDeploy4Core(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        base = self.tmp.name
        self.paths = RuntimePaths(
            etc_dir=os.path.join(base, "etc"),
            state_dir=os.path.join(base, "state"),
            log_dir=os.path.join(base, "log"),
            lock_file=os.path.join(base, "cofreonline-deploy.lock"),
        )
        self.paths.ensure_all()
        self.app_dir = os.path.join(base, "app")
        os.makedirs(self.app_dir, exist_ok=True)
        with open(os.path.join(self.app_dir, ".env"), "w", encoding="utf-8") as fh:
            fh.write("PORT=3010\nBIND_ADDR=127.0.0.1\nDUCKDNS_TOKEN=super-secret\nAPP_DOMAIN=cofre.teste.org\n")
        with open(os.path.join(self.app_dir, "firebase-applet-config.json"), "w", encoding="utf-8") as fh:
            json.dump(
                {
                    "projectId": "demo-proj",
                    "firestoreDatabaseId": "demo-db",
                    "apiKey": "fake-key-123",
                    "authDomain": "demo.firebaseapp.com",
                },
                fh,
            )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_env_hides_secrets(self) -> None:
        env = read_shared_env(self.app_dir)
        self.assertEqual(env["PORT"], "3010")
        self.assertEqual(env["APP_DOMAIN"], "cofre.teste.org")
        self.assertNotIn("DUCKDNS_TOKEN", env)

    def test_firebase_validation_does_not_leak_apikey(self) -> None:
        res = validate_firebase_config(self.app_dir)
        self.assertTrue(res["valid"])
        self.assertTrue(res["apiKeyPresent"])
        self.assertNotIn("apiKey", res)

    def test_agent_identity_auth_and_revoke(self) -> None:
        created = create_agent(self.paths, "agent-ci", "deployer", max_pending=2, max_per_hour=2)
        ident = authenticate_agent(self.paths, "agent-ci", created["token"])
        self.assertEqual(ident["profile"], "deployer")

        bearer = authenticate_bearer_header(self.paths, f"Bearer agent-ci:{created['token']}")
        self.assertEqual(bearer["agentId"], "agent-ci")

        with self.assertRaises(IdentityError) as ctx:
            authenticate_agent(self.paths, "agent-ci", "wrong-token")
        self.assertEqual(ctx.exception.exit_code, EXIT_FORBIDDEN_OWNER_ONLY)

        revoke_agent(self.paths, "agent-ci", reason="teste")
        with self.assertRaises(IdentityError) as ctx2:
            authenticate_agent(self.paths, "agent-ci", created["token"])
        self.assertEqual(ctx2.exception.exit_code, EXIT_FORBIDDEN_OWNER_ONLY)

    def test_rate_limit_enforced(self) -> None:
        created = create_agent(self.paths, "agent-rl", "reader", max_per_hour=2)
        ident = authenticate_agent(self.paths, "agent-rl", created["token"])
        check_and_record_rate_limit(self.paths, ident)
        check_and_record_rate_limit(self.paths, ident)
        with self.assertRaises(IdentityError) as ctx:
            check_and_record_rate_limit(self.paths, ident)
        self.assertEqual(ctx.exception.exit_code, EXIT_RATE_LIMITED)

    def test_owner_only_operations_blocked(self) -> None:
        for op in ("firewall", "swap", "docker-install", "os-update", "firestore-rules"):
            with self.assertRaises(PolicyError) as ctx:
                parse_and_validate_steps([op])
            self.assertEqual(ctx.exception.exit_code, EXIT_FORBIDDEN_OWNER_ONLY)

    def test_autonomous_rollback_blocked_for_agent(self) -> None:
        created = create_agent(self.paths, "agent-rb", "deployer")
        ident = authenticate_agent(self.paths, "agent-rb", created["token"])
        with self.assertRaises(PolicyError) as ctx:
            authorize_steps_for_actor(["rollback"], is_owner=False, agent_identity=ident)
        self.assertEqual(ctx.exception.exit_code, EXIT_FORBIDDEN_OWNER_ONLY)

    def test_plan_approval_and_replay_protection(self) -> None:
        created = create_agent(self.paths, "agent-dep", "deployer", max_pending=1)
        ident = authenticate_agent(self.paths, "agent-dep", created["token"])
        plan = request_execution_plan(
            self.paths,
            requested_steps=["git-sync", "build-image", "deploy-swap", "smoke-test"],
            install_dir=self.app_dir,
            contingency_rollback=True,
            agent_identity=ident,
        )
        # Limite de 1 plano pendente por agente
        with self.assertRaises(ApprovalError) as lim_ctx:
            create_plan(
                self.paths,
                requested_by="agent-dep",
                steps=["build-image"],
                install_dir=self.app_dir,
                port=3010,
                max_pending_for_agent=1,
            )
        self.assertEqual(lim_ctx.exception.exit_code, EXIT_RATE_LIMITED)

        # Não executa sem aprovação
        with self.assertRaises(ApprovalError) as unapproved_ctx:
            consume_approved_plan(self.paths, plan["planId"])
        self.assertEqual(unapproved_ctx.exception.exit_code, EXIT_APPROVAL_REQUIRED)

        approve_plan_terminal(self.paths, plan["planId"])
        consumed = consume_approved_plan(self.paths, plan["planId"])
        self.assertEqual(consumed["planHash"], plan["planHash"])
        finish_plan(self.paths, plan["planId"], "executed", "ok")

        # Bloqueia replay
        with self.assertRaises(ApprovalError) as replay_ctx:
            consume_approved_plan(self.paths, plan["planId"])
        self.assertEqual(replay_ctx.exception.exit_code, EXIT_APPROVAL_INVALID)

    def test_caddy_guard_blocks_injection(self) -> None:
        checked = validate_proxy_change("Cofre.Exemplo.DuckDNS.org", 3005)
        self.assertEqual(checked, {"domain": "cofre.exemplo.duckdns.org", "port": 3005})
        block = render_site_block("cofre.exemplo.duckdns.org", 3005)
        self.assertIn("reverse_proxy 127.0.0.1:3005", block)

        with self.assertRaises(CaddyGuardError):
            validate_proxy_change("evil.org { respond 200 }", 3005)
        with self.assertRaises(ValueError):
            validate_proxy_change("cofre.exemplo.org", 80)

    def test_shared_lock_contention(self) -> None:
        with shared_deploy_lock(self.paths.lock_file):
            with self.assertRaises(LockBusyError) as ctx:
                with shared_deploy_lock(self.paths.lock_file):
                    pass
            self.assertEqual(ctx.exception.exit_code, EXIT_LOCK_BUSY)

    def test_global_service_state(self) -> None:
        self.assertEqual(
            compute_service_state(smoke_health_ok=True, smoke_root_ok=True, smoke_spa_ok=True),
            SERVICE_STATE_HEALTHY,
        )
        self.assertEqual(
            compute_service_state(smoke_health_ok=True, smoke_root_ok=True, smoke_spa_ok=False),
            SERVICE_STATE_DEGRADED,
        )
        self.assertEqual(
            compute_service_state(smoke_health_ok=False, smoke_root_ok=False, smoke_spa_ok=False),
            SERVICE_STATE_FAILED_AWAITING_DECISION,
        )
        self.assertEqual(
            compute_service_state(
                smoke_health_ok=False,
                smoke_root_ok=False,
                smoke_spa_ok=False,
                recovering=True,
            ),
            SERVICE_STATE_RECOVERING,
        )


if __name__ == "__main__":
    unittest.main()
