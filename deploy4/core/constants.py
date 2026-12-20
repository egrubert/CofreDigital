"""Constantes oficiais e caminhos reais compartilhados com o Deploy 3.0 (CofreOnline)."""

import os

VERSION = "4.0.0"
SPEC_VERSION = "1.0"
APP_NAME = "cofreonline"

# Caminhos reais compatíveis com /deploy.sh v3.0 (NÃO modificar o v3.0)
DEFAULT_INSTALL_DIR = "/opt/cofreonline"
DEFAULT_LOCK_FILE = "/var/lock/cofreonline-deploy.lock"
DEFAULT_V3_LOG_FILE = "/var/log/cofreonline-deploy.log"
DEFAULT_CADDYFILE_MAIN = "/etc/caddy/Caddyfile"
DEFAULT_CADDY_SITES_DIR = "/etc/caddy/sites"
DEFAULT_CADDY_SITE_FILE = "/etc/caddy/sites/cofreonline.caddy"

# Diretórios isolados e protegidos (root-owned) do núcleo Deploy 4.0 (Objeção 3.1)
CORE_INSTALL_DIR = "/usr/local/lib/cofreonline-deploy4"
DEFAULT_ETC_DIR = "/etc/cofreonline-deploy4"
DEFAULT_STATE_DIR = "/var/lib/cofreonline-deploy4"
DEFAULT_LOG_DIR = "/var/log/cofreonline-deploy4"
DEFAULT_UNIX_SOCKET = "/run/cofreonline-deploy4/api.sock"

# Namespace SSH para assinaturas criptográficas (Objeção 3.2)
SSH_SIGNATURE_NAMESPACE = "cofreonline-deploy4-approval"

# Imagens Docker compartilhadas com o v3.0
CURRENT_IMAGE = "cofreonline:current"
PREVIOUS_IMAGE = "cofreonline:previous"

# Chaves permitidas no .env compartilhado com o v3.0 (segredos externos ficam fora)
SHARED_ENV_KEYS = (
    "PORT",
    "BIND_ADDR",
    "NODE_MAX_OLD_SPACE_MB",
    "USE_DUCKDNS",
    "APP_DOMAIN",
)

# Chaves que nunca devem aparecer em respostas JSON ou logs
SECRET_KEY_HINTS = ("TOKEN", "SECRET", "PASSWORD", "KEY", "CREDENTIAL", "AUTH")

# Caminhos absolutos de executáveis do sistema (Objeção 3.1)
BIN_PATHS = {
    "python3": "/usr/bin/python3",
    "git": "/usr/bin/git",
    "docker": "/usr/bin/docker",
    "curl": "/usr/bin/curl",
    "caddy": "/usr/bin/caddy",
    "systemctl": "/usr/bin/systemctl",
    "ssh-keygen": "/usr/bin/ssh-keygen",
}

# Perfis de agentes (RBAC mínimo privilégio)
AGENT_PROFILES = {
    "reader": {
        "steps": ("preflight", "status", "smoke-test"),
        "can_request_plan": False,
        "can_request_proxy": False,
    },
    "deployer": {
        "steps": ("preflight", "status", "git-sync", "build-image", "deploy-swap", "smoke-test"),
        "can_request_plan": True,
        "can_request_proxy": False,
    },
    "proxy_requester": {
        "steps": ("preflight", "status", "smoke-test", "proxy-request"),
        "can_request_plan": True,
        "can_request_proxy": True,
    },
}

# Etapas explicitamente exclusivas do proprietário (bloqueadas para agentes)
OWNER_ONLY_OPERATIONS = (
    "firewall",
    "swap",
    "docker-install",
    "os-update",
    "firestore-rules",
    "firebase-console",
    "caddy-apply",
    "identity-manage",
    "core-update",
    "duckdns-secret",
)

# Estados globais efetivos do serviço (Objeção 3.5)
SERVICE_STATE_HEALTHY = "HEALTHY"
SERVICE_STATE_DEGRADED = "DEGRADED"
SERVICE_STATE_FAILED_AWAITING_DECISION = "FAILED_AWAITING_DECISION"
SERVICE_STATE_RECOVERING = "RECOVERING"

# Limites padrão por agente (Objeção 3.4)
DEFAULT_MAX_PENDING_PER_AGENT = 3
DEFAULT_MAX_REQUESTS_PER_HOUR = 20
DEFAULT_PLAN_TTL_SECONDS = 1800  # 30 minutos

# Códigos de saída semânticos para automação e humanos
EXIT_OK = 0
EXIT_PRECONDITION = 10
EXIT_PORT_CONFLICT = 20
EXIT_CONFIG_INVALID = 30
EXIT_BUILD_FAILED = 40
EXIT_FORBIDDEN_OWNER_ONLY = 43
EXIT_APPROVAL_REQUIRED = 44
EXIT_APPROVAL_INVALID = 45
EXIT_RATE_LIMITED = 46
EXIT_SMOKE_FAILED = 50
EXIT_LOCK_BUSY = 60
EXIT_VALIDATION_ERROR = 70
EXIT_INTERNAL = 90


def resolve_bin(name: str) -> str:
    """Retorna o caminho absoluto fixo do executável, validando existência."""
    path = BIN_PATHS.get(name)
    if path and os.path.isabs(path) and os.path.exists(path):
        return path
    if path:
        return path
    raise ValueError(f"Executável não permitido: {name}")
