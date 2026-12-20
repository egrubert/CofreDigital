"""Etapas modulares e verificáveis do Deploy 4.0 (independentes do deploy.sh v3.0)."""

import os
import platform
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from typing import Any

SAFE_GIT_REF_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,79}$")

from .caddy_guard import apply_proxy_change_with_backup, validate_proxy_change
from .constants import (
    APP_NAME,
    CURRENT_IMAGE,
    DEFAULT_CADDY_SITE_FILE,
    DEFAULT_INSTALL_DIR,
    EXIT_BUILD_FAILED,
    EXIT_CONFIG_INVALID,
    EXIT_PRECONDITION,
    EXIT_SMOKE_FAILED,
    PREVIOUS_IMAGE,
    resolve_bin,
)
from .env_config import read_shared_env, validate_firebase_config, validate_port_number
from .state import compute_service_state, load_service_state, record_service_state
from .storage import RuntimePaths, utc_now_iso


class StepError(RuntimeError):
    def __init__(self, step: str, message: str, exit_code: int = EXIT_PRECONDITION) -> None:
        super().__init__(message)
        self.step = step
        self.exit_code = exit_code


def _run_cmd(
    args: list[str],
    *,
    cwd: str | None = None,
    env: dict[str, str] | None = None,
    timeout: int = 300,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=cwd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        check=False,
        timeout=timeout,
    )


def _sanitized_build_env() -> dict[str, str]:
    """Ambiente mínimo para build não confiável (Regra #9 — zero segredos do host)."""
    return {
        "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
        "HOME": "/tmp",
        "LANG": "C.UTF-8",
    }


def _http_probe(url: str, timeout: int = 4) -> tuple[int, str]:
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read(8192).decode("utf-8", "ignore")
            return int(resp.status), body
    except urllib.error.HTTPError as exc:
        return int(exc.code), ""
    except Exception:
        return 0, ""


def _read_ram_mb() -> int:
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as fh:
            for line in fh:
                if line.startswith("MemTotal:"):
                    return int(line.split()[1]) // 1024
    except OSError:
        pass
    return 0


def step_preflight(install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Verifica disco, memória, arquitetura, arquivos essenciais e Firebase (somente leitura)."""
    disk_target = install_dir if os.path.exists(install_dir) else "/"
    usage = shutil.disk_usage(disk_target)
    free_mb = usage.free // (1024 * 1024)
    ram_mb = _read_ram_mb()
    arch = platform.machine()
    required_files = ("package.json", "Dockerfile", "docker-compose.yml", "nginx.conf")
    missing_files = [f for f in required_files if not os.path.isfile(os.path.join(install_dir, f))]
    fb = validate_firebase_config(install_dir)
    env_vals = read_shared_env(install_dir)

    ok = free_mb >= 1200 and not missing_files and bool(fb.get("valid"))
    result = {
        "step": "preflight",
        "ok": ok,
        "changed": False,
        "architecture": arch,
        "ramMb": ram_mb,
        "diskFreeMb": free_mb,
        "missingFiles": missing_files,
        "firebase": fb,
        "sharedEnv": env_vals,
    }
    if not ok:
        raise StepError(
            "preflight",
            f"Pré-requisitos incompletos (disco={free_mb}MB, faltando={missing_files}, firebase={fb.get('error')}).",
            EXIT_CONFIG_INVALID if (missing_files or not fb.get("valid")) else EXIT_PRECONDITION,
        )
    return result


def step_smoke_test(paths: RuntimePaths, install_dir: str = DEFAULT_INSTALL_DIR, port: int | None = None) -> dict[str, Any]:
    """Testa /healthz, index.html (#root), fallback SPA (/documents) e atualiza estado global."""
    env_vals = read_shared_env(install_dir)
    target_port = validate_port_number(port or env_vals.get("PORT", "3000"))

    health_code = 0
    for _ in range(15):
        health_code, _ = _http_probe(f"http://127.0.0.1:{target_port}/healthz", timeout=3)
        if health_code == 200:
            break
        time.sleep(2)

    root_code, root_body = _http_probe(f"http://127.0.0.1:{target_port}/", timeout=4)
    spa_code, _ = _http_probe(f"http://127.0.0.1:{target_port}/documents", timeout=4)

    health_ok = health_code == 200
    root_ok = root_code == 200 and 'id="root"' in root_body
    spa_ok = spa_code == 200

    domain = env_vals.get("APP_DOMAIN", "")
    proxy_expected = env_vals.get("USE_DUCKDNS") == "true" and bool(domain)
    proxy_ok = True
    if proxy_expected:
        ext_code, _ = _http_probe(f"https://{domain}/healthz", timeout=5)
        proxy_ok = ext_code == 200

    global_state = compute_service_state(
        smoke_health_ok=health_ok,
        smoke_root_ok=root_ok,
        smoke_spa_ok=spa_ok,
        proxy_expected=proxy_expected,
        proxy_ok=proxy_ok,
    )
    record_service_state(
        paths,
        state=global_state,
        reason="Verificação ativa via smoke-test",
        details={
            "healthCode": health_code,
            "rootOk": root_ok,
            "spaCode": spa_code,
            "proxyExpected": proxy_expected,
            "proxyOk": proxy_ok,
        },
    )

    result = {
        "step": "smoke-test",
        "ok": health_ok and root_ok and spa_ok,
        "changed": False,
        "port": target_port,
        "healthCode": health_code,
        "rootOk": root_ok,
        "spaCode": spa_code,
        "proxyOk": proxy_ok,
        "serviceState": global_state,
    }
    if not result["ok"]:
        raise StepError(
            "smoke-test",
            f"Smoke test falhou (health={health_code}, rootOk={root_ok}, spa={spa_code}).",
            EXIT_SMOKE_FAILED,
        )
    return result


def step_status(paths: RuntimePaths, install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Retorna diagnóstico completo em JSON (sem segredos)."""
    env_vals = read_shared_env(install_dir)
    port = env_vals.get("PORT", "3000")
    docker_bin = resolve_bin("docker")
    git_bin = resolve_bin("git")

    container_status = "unknown"
    if os.path.exists(docker_bin):
        proc = _run_cmd(
            [docker_bin, "ps", "--filter", f"name=^{APP_NAME}$", "--format", "{{.Status}}"],
            timeout=10,
        )
        container_status = proc.stdout.strip() or "stopped"

    rollback_ready = False
    if os.path.exists(docker_bin):
        rb_proc = _run_cmd([docker_bin, "image", "inspect", PREVIOUS_IMAGE], timeout=10)
        rollback_ready = rb_proc.returncode == 0

    commit = "n/a"
    if os.path.isdir(os.path.join(install_dir, ".git")) and os.path.exists(git_bin):
        g_proc = _run_cmd([git_bin, "-C", install_dir, "rev-parse", "--short", "HEAD"], timeout=10)
        if g_proc.returncode == 0:
            commit = g_proc.stdout.strip()

    health_code, _ = _http_probe(f"http://127.0.0.1:{port}/healthz", timeout=3)
    return {
        "step": "status",
        "ok": True,
        "changed": False,
        "checkedAt": utc_now_iso(),
        "installDir": install_dir,
        "commit": commit,
        "containerStatus": container_status,
        "rollbackReady": rollback_ready,
        "localHealthCode": health_code,
        "port": port,
        "domain": env_vals.get("APP_DOMAIN", ""),
        "caddySiteExists": os.path.exists(DEFAULT_CADDY_SITE_FILE),
        "globalServiceState": load_service_state(paths),
    }


def step_git_sync(install_dir: str = DEFAULT_INSTALL_DIR, target_ref: str = "") -> dict[str, Any]:
    """Atualiza código via git pull fast-forward (nunca toca no núcleo privilegiado)."""
    git_bin = resolve_bin("git")
    before = _run_cmd([git_bin, "-C", install_dir, "rev-parse", "--short", "HEAD"], timeout=10).stdout.strip()
    fetch = _run_cmd([git_bin, "-C", install_dir, "fetch", "origin", "--tags"], timeout=60)
    if fetch.returncode != 0:
        raise StepError("git-sync", f"git fetch falhou: {fetch.stderr.strip()}", EXIT_PRECONDITION)

    if target_ref:
        if not SAFE_GIT_REF_RE.match(target_ref) or ".." in target_ref:
            raise StepError("git-sync", f"Referência Git inválida: '{target_ref}'.", EXIT_CONFIG_INVALID)
        co = _run_cmd([git_bin, "-C", install_dir, "checkout", "--detach", target_ref], timeout=30)
        if co.returncode != 0:
            raise StepError("git-sync", f"Checkout de '{target_ref}' falhou: {co.stderr.strip()}", EXIT_PRECONDITION)
    else:
        pull = _run_cmd([git_bin, "-C", install_dir, "pull", "--ff-only"], timeout=60)
        if pull.returncode != 0:
            raise StepError("git-sync", f"git pull --ff-only falhou: {pull.stderr.strip()}", EXIT_PRECONDITION)

    after = _run_cmd([git_bin, "-C", install_dir, "rev-parse", "--short", "HEAD"], timeout=10).stdout.strip()
    return {
        "step": "git-sync",
        "ok": True,
        "changed": before != after,
        "beforeCommit": before,
        "afterCommit": after,
    }


def step_build_image(install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Constrói imagem isolada com ambiente sanitizado e snapshot :previous."""
    docker_bin = resolve_bin("docker")
    env_vals = read_shared_env(install_dir)
    node_mb_raw = str(env_vals.get("NODE_MAX_OLD_SPACE_MB", "768")).strip()
    node_mb_int = max(256, min(int(node_mb_raw), 4096)) if node_mb_raw.isdigit() else 768
    node_mb = str(node_mb_int)

    # Salva snapshot da imagem atual para rollback controlado
    inspect_cur = _run_cmd([docker_bin, "image", "inspect", CURRENT_IMAGE], timeout=10)
    previous_saved = False
    if inspect_cur.returncode == 0:
        tag_proc = _run_cmd([docker_bin, "tag", CURRENT_IMAGE, PREVIOUS_IMAGE], timeout=15)
        previous_saved = tag_proc.returncode == 0

    proc = _run_cmd(
        [
            docker_bin,
            "build",
            "--build-arg",
            f"NODE_MAX_OLD_SPACE_MB={node_mb}",
            "-t",
            CURRENT_IMAGE,
            ".",
        ],
        cwd=install_dir,
        env=_sanitized_build_env(),
        timeout=900,
    )
    if proc.returncode != 0:
        raise StepError(
            "build-image",
            f"Docker build falhou: {proc.stderr[-800:].strip()}",
            EXIT_BUILD_FAILED,
        )
    return {
        "step": "build-image",
        "ok": True,
        "changed": True,
        "image": CURRENT_IMAGE,
        "previousSaved": previous_saved,
        "nodeMaxOldSpaceMb": int(node_mb) if node_mb.isdigit() else 768,
    }


def step_deploy_swap(install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Sobe container cofreonline usando exclusivamente a imagem já construída (--no-build)."""
    docker_bin = resolve_bin("docker")
    proc = _run_cmd(
        [docker_bin, "compose", "up", "-d", "--no-build", "--remove-orphans"],
        cwd=install_dir,
        timeout=120,
    )
    if proc.returncode != 0:
        raise StepError(
            "deploy-swap",
            f"Subida do container falhou: {proc.stderr[-600:].strip()}",
            EXIT_BUILD_FAILED,
        )
    return {
        "step": "deploy-swap",
        "ok": True,
        "changed": True,
        "image": CURRENT_IMAGE,
    }


def step_rollback(paths: RuntimePaths, install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Executa rollback SOMENTE quando já autorizado pelo proprietário no orquestrador."""
    docker_bin = resolve_bin("docker")
    inspect_prev = _run_cmd([docker_bin, "image", "inspect", PREVIOUS_IMAGE], timeout=10)
    if inspect_prev.returncode != 0:
        raise StepError("rollback", f"Imagem anterior '{PREVIOUS_IMAGE}' indisponível.", EXIT_PRECONDITION)

    record_service_state(paths, state="RECOVERING", reason="Rollback autorizado pelo proprietário em andamento")
    tag_proc = _run_cmd([docker_bin, "tag", PREVIOUS_IMAGE, CURRENT_IMAGE], timeout=15)
    if tag_proc.returncode != 0:
        raise StepError("rollback", f"Falha ao restaurar tag: {tag_proc.stderr.strip()}", EXIT_BUILD_FAILED)
    up_proc = _run_cmd(
        [docker_bin, "compose", "up", "-d", "--no-build"],
        cwd=install_dir,
        timeout=120,
    )
    if up_proc.returncode != 0:
        raise StepError("rollback", f"Falha ao subir versão anterior: {up_proc.stderr.strip()}", EXIT_BUILD_FAILED)
    smoke = step_smoke_test(paths, install_dir)
    return {
        "step": "rollback",
        "ok": smoke["ok"],
        "changed": True,
        "restoredImage": PREVIOUS_IMAGE,
        "serviceState": smoke["serviceState"],
    }


def step_apply_proxy(proxy_change: dict[str, Any]) -> dict[str, Any]:
    """Aplica alteração validada no Caddy modular (somente após aprovação do proprietário)."""
    checked = validate_proxy_change(proxy_change["domain"], proxy_change["port"])
    res = apply_proxy_change_with_backup(domain=checked["domain"], port=checked["port"])
    return {
        "step": "proxy-request",
        "ok": True,
        "changed": True,
        **res,
    }
