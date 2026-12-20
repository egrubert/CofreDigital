"""Compatibilidade segura com /opt/cofreonline/.env e firebase-applet-config.json."""

import json
import os
import re
from typing import Any

from .constants import DEFAULT_INSTALL_DIR, SECRET_KEY_HINTS, SHARED_ENV_KEYS

PORT_RE = re.compile(r"^\d{1,5}$")
REQUIRED_FIREBASE_KEYS = ("projectId", "firestoreDatabaseId", "apiKey", "authDomain")


def read_shared_env(install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, str]:
    """Lê apenas as chaves públicas/operacionais compartilhadas com o Deploy 3.0."""
    env_path = os.path.join(install_dir, ".env")
    values: dict[str, str] = {
        "PORT": "3000",
        "BIND_ADDR": "127.0.0.1",
        "NODE_MAX_OLD_SPACE_MB": "768",
        "USE_DUCKDNS": "false",
        "APP_DOMAIN": "",
    }
    if not os.path.exists(env_path):
        return values

    with open(env_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            if key not in SHARED_ENV_KEYS:
                continue
            if any(hint in key.upper() for hint in SECRET_KEY_HINTS):
                continue
            val = val.strip().strip('"').strip("'")
            values[key] = val
    return values


def validate_port_number(value: Any) -> int:
    text = str(value).strip()
    if not PORT_RE.match(text):
        raise ValueError(f"Porta inválida: {value!r}")
    port = int(text)
    if port < 1024 or port > 65535:
        raise ValueError("A porta da aplicação deve estar entre 1024 e 65535.")
    return port


def validate_firebase_config(install_dir: str = DEFAULT_INSTALL_DIR) -> dict[str, Any]:
    """Valida estrutura do firebase-applet-config.json sem retornar a apiKey completa."""
    cfg_path = os.path.join(install_dir, "firebase-applet-config.json")
    if not os.path.exists(cfg_path):
        return {
            "valid": False,
            "error": f"Arquivo ausente: {cfg_path}",
            "projectId": None,
        }
    try:
        with open(cfg_path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, json.JSONDecodeError) as exc:
        return {
            "valid": False,
            "error": f"JSON inválido em firebase-applet-config.json: {exc}",
            "projectId": None,
        }
    missing = [k for k in REQUIRED_FIREBASE_KEYS if not str(data.get(k, "")).strip()]
    if missing:
        return {
            "valid": False,
            "error": f"Campos obrigatórios ausentes: {', '.join(missing)}",
            "projectId": data.get("projectId"),
        }
    return {
        "valid": True,
        "projectId": data["projectId"],
        "firestoreDatabaseId": data["firestoreDatabaseId"],
        "authDomain": data["authDomain"],
        "apiKeyPresent": True,
    }
