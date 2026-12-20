"""Alterações restritas e validadas no Caddy modular (/etc/caddy/sites/cofreonline.caddy — Objeção 3.3)."""

import os
import re
import shutil
import subprocess
from typing import Any

from .constants import (
    DEFAULT_CADDY_SITES_DIR,
    DEFAULT_CADDY_SITE_FILE,
    DEFAULT_CADDYFILE_MAIN,
    EXIT_CONFIG_INVALID,
    resolve_bin,
)
from .env_config import validate_port_number
from .storage import utc_now_iso

DOMAIN_RE = re.compile(
    r"^(?=.{4,253}$)([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$"
)


class CaddyGuardError(RuntimeError):
    def __init__(self, message: str, exit_code: int = EXIT_CONFIG_INVALID) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def validate_proxy_change(domain: str, port: Any) -> dict[str, Any]:
    """Aceita SOMENTE domínio válido e porta numérica segura (zero diretivas livres)."""
    clean_domain = (domain or "").strip().lower()
    if not DOMAIN_RE.match(clean_domain):
        raise CaddyGuardError(f"Domínio inválido para o proxy: {domain!r}")
    if any(ch in clean_domain for ch in (" ", "\n", "\r", ";", "{", "}")):
        raise CaddyGuardError("Domínio contém caracteres proibidos.")
    valid_port = validate_port_number(port)
    return {
        "domain": clean_domain,
        "port": valid_port,
    }


def render_site_block(domain: str, port: int) -> str:
    """Gera bloco Caddy estrito e mínimo — impossibilita injeção de configuração arbitrária."""
    checked = validate_proxy_change(domain, port)
    return (
        f"# Gerenciado pelo CofreOnline Deploy 4.0 em {utc_now_iso()}\n"
        f"{checked['domain']} {{\n"
        f"  encode zstd gzip\n"
        f"  reverse_proxy 127.0.0.1:{checked['port']}\n"
        f"}}\n"
    )


def apply_proxy_change_with_backup(
    *,
    domain: str,
    port: int,
    caddyfile_main: str = DEFAULT_CADDYFILE_MAIN,
    sites_dir: str = DEFAULT_CADDY_SITES_DIR,
    site_file: str = DEFAULT_CADDY_SITE_FILE,
) -> dict[str, Any]:
    """Aplica somente domínio+porta validados em arquivo modular, com backup e restauração."""
    checked = validate_proxy_change(domain, port)
    new_content = render_site_block(checked["domain"], checked["port"])

    os.makedirs(sites_dir, exist_ok=True)
    site_backup = None
    main_backup = None

    if os.path.exists(site_file):
        site_backup = f"{site_file}.bak"
        shutil.copy2(site_file, site_backup)

    if os.path.exists(caddyfile_main):
        with open(caddyfile_main, "r", encoding="utf-8") as fh:
            main_text = fh.read()
        if f"import {sites_dir}/*.caddy" not in main_text:
            main_backup = f"{caddyfile_main}.bak"
            shutil.copy2(caddyfile_main, main_backup)
            with open(caddyfile_main, "a", encoding="utf-8") as fh:
                fh.write(f"\nimport {sites_dir}/*.caddy\n")
    else:
        with open(caddyfile_main, "w", encoding="utf-8") as fh:
            fh.write(f"import {sites_dir}/*.caddy\n")

    with open(site_file, "w", encoding="utf-8") as fh:
        fh.write(new_content)

    caddy_bin = resolve_bin("caddy")
    systemctl_bin = resolve_bin("systemctl")
    try:
        validate_proc = subprocess.run(
            [caddy_bin, "validate", "--config", caddyfile_main],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
            timeout=15,
        )
        if validate_proc.returncode != 0:
            raise CaddyGuardError(
                f"Validação do Caddy falhou: {validate_proc.stderr.decode('utf-8', 'ignore').strip()}"
            )
        reload_proc = subprocess.run(
            [systemctl_bin, "reload", "caddy"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
            timeout=15,
        )
        if reload_proc.returncode != 0:
            raise CaddyGuardError(
                f"Recarga do Caddy falhou: {reload_proc.stderr.decode('utf-8', 'ignore').strip()}"
            )
    except Exception:
        # Restaura configuração anterior automaticamente se validação/recarga falhar
        if site_backup and os.path.exists(site_backup):
            shutil.move(site_backup, site_file)
        elif os.path.exists(site_file):
            os.unlink(site_file)
        if main_backup and os.path.exists(main_backup):
            shutil.move(main_backup, caddyfile_main)
        raise

    if site_backup and os.path.exists(site_backup):
        os.unlink(site_backup)
    if main_backup and os.path.exists(main_backup):
        os.unlink(main_backup)

    return {
        "applied": True,
        "domain": checked["domain"],
        "port": checked["port"],
        "siteFile": site_file,
    }
