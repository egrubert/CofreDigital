#!/usr/bin/env bash
# ==============================================================================
# COFREONLINE — DEPLOY ÚNICO ASSISTIDO & IDEMPOTENTE (ORACLE CLOUD / UBUNTU)
# ==============================================================================
# Combina checkpoint/retomada e economia de RAM (VM Micro 1 GB) com instalação
# idempotente, firewall persistente e HTTPS automático via DuckDNS + Caddy:
#  1. Sistema base + Swap 2 GB (ativa apenas se faltar)
#  2. Docker Engine + Docker Compose
#  3. Código do projeto (pasta atual, git pull ou git clone assistido)
#  4. Configuração .env (porta e domínio opcional preservados)
#  5. Firewall persistente Ubuntu/Oracle (22, 80, 443 + 3000 opcional)
#  6. Container cofreonline (libera RAM antes do build + health check /healthz)
#  7. DuckDNS + Caddy Server (HTTPS Let's Encrypt automático — opcional)
# ==============================================================================
set -Eeuo pipefail

DEPLOY_VERSION="v2.0.0"
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $1"; }
log_ok()   { echo -e "${GREEN}[OK]${NC}   $1"; }
log_skip() { echo -e "${CYAN}[SKIP]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_err()  { echo -e "${RED}[ERR]${NC}  $1"; }

trap 'log_err "Falha inesperada na linha $LINENO (código $?). Corrija e rode novamente: ele pula automaticamente o que já está pronto."' ERR

# Garante root / sudo
if [ "$EUID" -ne 0 ]; then
  log_err "Execute com sudo: sudo bash deploy.sh"
  exit 1
fi

TARGET_USER="${SUDO_USER:-ubuntu}"
if ! id "$TARGET_USER" &>/dev/null; then
  TARGET_USER="root"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_REPO_URL="https://github.com/edinhogrubert/cofreonline.git"
if [ -d "$SCRIPT_DIR/.git" ]; then
  DETECTED_REMOTE="$(git -C "$SCRIPT_DIR" remote get-url origin 2>/dev/null || true)"
  DEFAULT_REPO_URL="${DETECTED_REMOTE:-$DEFAULT_REPO_URL}"
fi
INSTALL_DIR="${INSTALL_DIR:-/opt/cofreonline}"
if [ -f "$SCRIPT_DIR/Dockerfile" ] && [ -f "$SCRIPT_DIR/docker-compose.yml" ] && [ "$SCRIPT_DIR" != "/root" ] && [ "$SCRIPT_DIR" != "/tmp" ]; then
  INSTALL_DIR="$SCRIPT_DIR"
fi

# Leitura interativa segura mesmo quando executado após download
prompt_text() {
  local prompt_msg="$1"
  local default_val="${2:-}"
  local reply=""
  if [ -n "$default_val" ]; then
    read -r -p "${prompt_msg} [${default_val}]: " reply </dev/tty || true
    echo "${reply:-$default_val}"
  else
    read -r -p "${prompt_msg}: " reply </dev/tty || true
    echo "$reply"
  fi
}

prompt_secret() {
  local prompt_msg="$1"
  local reply=""
  read -r -s -p "${prompt_msg}: " reply </dev/tty || true
  echo "" >/dev/tty
  echo "$reply"
}

prompt_yes_no() {
  local prompt_msg="$1"
  local default_yn="${2:-S}"
  local reply=""
  if [ "$default_yn" = "S" ]; then
    read -r -p "${prompt_msg} [S/n]: " reply </dev/tty || true
    reply="${reply:-S}"
  else
    read -r -p "${prompt_msg} [s/N]: " reply </dev/tty || true
    reply="${reply:-N}"
  fi
  case "$reply" in
    [SsYy]*) return 0 ;;
    *) return 1 ;;
  esac
}

get_env_value() {
  local env_file="$1"
  local key="$2"
  if [ ! -f "$env_file" ]; then
    return 0
  fi
  local line
  line=$(grep -E "^${key}=" "$env_file" | tail -n 1 || true)
  local val="${line#*=}"
  val="${val%\"}"
  val="${val#\"}"
  val="${val%\'}"
  val="${val#\'}"
  printf '%s' "$val"
}

clear || true
echo "===================================================================="
echo "    COFREONLINE — DEPLOY ASSISTIDO ÚNICO (${DEPLOY_VERSION} • ORACLE VM)    "
echo "===================================================================="
echo "Verifica o que já existe na VM e executa apenas o que falta,"
echo "preservando seu .env, domínio e configurações do Caddy."
echo ""

PUBLIC_IP=$(curl -s --max-time 4 https://api.ipify.org || curl -s --max-time 4 https://icanhazip.com || echo "")
log_info "IP Público detectado na VM: ${PUBLIC_IP:-não detectado}"
echo ""

# ==============================================================================
# 1. SISTEMA BASE & SWAP 2 GB (VM Micro 1 GB RAM)
# ==============================================================================
log_info "=== [1/7] Verificando dependências do sistema e Swap ==="
MISSING_PKGS=()
for pkg in curl git jq ca-certificates; do
  if ! dpkg -s "$pkg" &>/dev/null; then
    MISSING_PKGS+=("$pkg")
  fi
done
if [ ${#MISSING_PKGS[@]} -gt 0 ]; then
  log_info "Instalando pacotes faltantes: ${MISSING_PKGS[*]}..."
  apt-get update -y
  apt-get install -y "${MISSING_PKGS[@]}"
  log_ok "Pacotes base instalados."
else
  log_skip "Pacotes base já instalados (curl, git, jq, ca-certificates)."
fi

if [ "$(swapon --show | wc -l)" -gt 0 ]; then
  log_skip "Swap já está ativo ($(swapon --show --noheadings | awk '{print $3}' | head -n 1))."
elif [ -f /swapfile ]; then
  chmod 600 /swapfile
  swapon /swapfile
  log_ok "Swapfile existente reativado."
else
  log_info "Criando Swap de 2 GB para estabilidade na VM Micro (1 GB RAM)..."
  dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
  log_ok "Swap de 2 GB criado e ativado."
fi

# ==============================================================================
# 2. DOCKER ENGINE & DOCKER COMPOSE
# ==============================================================================
echo ""
log_info "=== [2/7] Verificando Docker Engine e Docker Compose ==="
if ! command -v docker &>/dev/null; then
  log_info "Instalando Docker..."
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  usermod -aG docker "$TARGET_USER" || true
  rm -f /tmp/get-docker.sh
  log_ok "Docker instalado."
else
  log_skip "Docker já instalado ($(docker --version))."
fi

if ! docker compose version &>/dev/null; then
  log_info "Instalando plugin Docker Compose..."
  apt-get update -y
  apt-get install -y docker-compose-plugin
  log_ok "Docker Compose instalado."
else
  log_skip "Docker Compose já disponível."
fi

# ==============================================================================
# 3. SINCRONIZAÇÃO DO CÓDIGO VIA GIT
# ==============================================================================
echo ""
log_info "=== [3/7] Verificando código do CofreOnline ==="
INSTALL_DIR="$(prompt_text "Pasta de instalação" "$INSTALL_DIR")"
if [ -d "$INSTALL_DIR/.git" ]; then
  cd "$INSTALL_DIR"
  git config --global --add safe.directory "$INSTALL_DIR" || true
  git config core.fileMode false || true
  if prompt_yes_no "Atualizar código com git pull em ${INSTALL_DIR}?" "S"; then
    git fetch origin --tags
    git checkout -- deploy.sh Dockerfile docker-compose.yml nginx.conf 2>/dev/null || true
    git pull --ff-only origin main || git pull --ff-only origin master || log_warn "Não foi possível aplicar fast-forward; mantendo estado local."
  else
    log_skip "Mantendo código local atual em ${INSTALL_DIR}."
  fi
else
  REPO_URL="$(prompt_text "URL do repositório Git" "${REPO_URL:-$DEFAULT_REPO_URL}")"
  if [ -d "$INSTALL_DIR" ]; then
    log_warn "Pasta ${INSTALL_DIR} existe sem repositório Git."
    if prompt_yes_no "Recriar ${INSTALL_DIR} clonando do Git?" "S"; then
      rm -rf "$INSTALL_DIR"
    fi
  fi
  if [ ! -d "$INSTALL_DIR/.git" ]; then
    log_info "Clonando ${REPO_URL} em ${INSTALL_DIR}..."
    git clone "$REPO_URL" "$INSTALL_DIR"
    chown -R "$TARGET_USER:$TARGET_USER" "$INSTALL_DIR" || true
  fi
  cd "$INSTALL_DIR"
fi

for required_file in package.json Dockerfile docker-compose.yml nginx.conf firebase-applet-config.json; do
  if [ ! -f "$INSTALL_DIR/$required_file" ]; then
    log_err "Arquivo essencial ausente em ${INSTALL_DIR}: ${required_file}"
    exit 1
  fi
done
ACTIVE_COMMIT="$(git -C "$INSTALL_DIR" rev-parse --short HEAD 2>/dev/null || echo "local")"
log_ok "Arquivos essenciais verificados (commit: ${ACTIVE_COMMIT})."

# ==============================================================================
# 4. CONFIGURAÇÃO (.env) & OPÇÃO DE DOMÍNIO HTTPS
# ==============================================================================
echo ""
log_info "=== [4/7] Configuração do ambiente (.env) ==="
ENV_FILE="$INSTALL_DIR/.env"
PREV_PORT="$(get_env_value "$ENV_FILE" "PORT")"
PREV_DOMAIN="$(get_env_value "$ENV_FILE" "APP_DOMAIN")"
PREV_DUCK="$(get_env_value "$ENV_FILE" "USE_DUCKDNS")"

APP_PORT="$(prompt_text "Porta local/externa do CofreOnline" "${PORT:-${PREV_PORT:-3000}}")"

USE_DUCKDNS=false
FULL_DOMAIN=""
DUCK_DEFAULT="N"
[ "$PREV_DUCK" = "true" ] && DUCK_DEFAULT="S"
[ -n "$PREV_DOMAIN" ] && DUCK_DEFAULT="S"

if prompt_yes_no "Configurar domínio DuckDNS + HTTPS automático via Caddy?" "$DUCK_DEFAULT"; then
  USE_DUCKDNS=true
  FULL_DOMAIN="$(prompt_text "Domínio completo (ex.: cofre.seudominio.duckdns.org)" "${PREV_DOMAIN}")"
fi

cat > "$ENV_FILE" <<EOF
PORT=${APP_PORT}
USE_DUCKDNS=${USE_DUCKDNS}
APP_DOMAIN=${FULL_DOMAIN}
EOF
chmod 600 "$ENV_FILE"
log_ok "Arquivo .env salvo com permissão 600."

# ==============================================================================
# 5. FIREWALL PERSISTENTE (UBUNTU / ORACLE CLOUD)
# ==============================================================================
echo ""
log_info "=== [5/7] Verificando Firewall local ==="
OPEN_APP_PORT=false
if [ "$USE_DUCKDNS" = false ] || prompt_yes_no "Abrir também porta ${APP_PORT} para teste direto por IP?" "N"; then
  OPEN_APP_PORT=true
fi

PORTS_NEEDED=(22 80 443)
if [ "$OPEN_APP_PORT" = true ]; then
  PORTS_NEEDED+=("$APP_PORT")
fi

if command -v ufw &>/dev/null && ufw status | grep -q "Status: active"; then
  for p in "${PORTS_NEEDED[@]}"; do
    if ufw status | grep -qE "\b${p}/tcp\b.*ALLOW"; then
      log_skip "Porta ${p}/tcp já liberada no UFW."
    else
      ufw allow "${p}/tcp" >/dev/null
      log_ok "Porta ${p}/tcp liberada no UFW."
    fi
  done
elif command -v iptables &>/dev/null; then
  ADDED_IPTABLES=false
  for p in "${PORTS_NEEDED[@]}"; do
    if iptables -C INPUT -p tcp -m state --state NEW -m tcp --dport "$p" -j ACCEPT 2>/dev/null \
       || iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null; then
      log_skip "Porta ${p}/tcp já liberada no iptables."
    else
      iptables -I INPUT 1 -p tcp -m state --state NEW -m tcp --dport "$p" -j ACCEPT
      ADDED_IPTABLES=true
      log_ok "Porta ${p}/tcp liberada acima de REJECT no iptables."
    fi
  done
  if [ "$ADDED_IPTABLES" = true ]; then
    if ! command -v netfilter-persistent &>/dev/null; then
      DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent >/dev/null 2>&1 || true
    fi
    if command -v netfilter-persistent &>/dev/null; then
      netfilter-persistent save >/dev/null 2>&1 || true
      log_ok "Regras iptables salvas para sobreviver a reboots."
    fi
  fi
else
  log_warn "Nenhum firewall local ativo detectado."
fi

# ==============================================================================
# 6. BUILD & EXECUÇÃO DO CONTAINER (LIBERA RAM NA VM MICRO 1 GB)
# ==============================================================================
echo ""
log_info "=== [6/7] Build e subida do container CofreOnline ==="
cd "$INSTALL_DIR"
chmod +x deploy.sh 2>/dev/null || true

RUNNING_CID="$(docker compose ps --status running -q cofreonline 2>/dev/null || true)"
DO_REBUILD=true
if [ -n "$RUNNING_CID" ]; then
  log_ok "Container cofreonline já está em execução."
  if ! prompt_yes_no "Reconstruir e reiniciar o container para aplicar alterações?" "S"; then
    DO_REBUILD=false
    log_skip "Mantendo container cofreonline atual em execução."
  fi
fi

if [ "$DO_REBUILD" = true ]; then
  log_info "Parando container antigo para liberar RAM antes do build..."
  docker compose down --remove-orphans || true
  log_info "Construindo imagem leve (Node build -> Nginx alpine)..."
  docker compose build cofreonline
  docker compose up -d --no-build
fi

log_info "Aguardando /healthz responder na porta ${APP_PORT}..."
HTTP_STATUS="000"
for i in $(seq 1 20); do
  HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${APP_PORT}/healthz" || echo "000")
  if [ "$HTTP_STATUS" = "200" ]; then
    break
  fi
  sleep 2
done

if [ "$HTTP_STATUS" = "200" ]; then
  log_ok "CofreOnline respondendo HTTP 200 localmente!"
else
  log_err "CofreOnline não respondeu HTTP 200 em /healthz (status: ${HTTP_STATUS}). Últimos logs:"
  docker compose logs --tail=35 || true
  exit 1
fi

# ==============================================================================
# 7. DUCKDNS + CADDY HTTPS AUTOMÁTICO (OPCIONAL)
# ==============================================================================
echo ""
log_info "=== [7/7] Verificando DuckDNS & Caddy HTTPS ==="
CADDY_STATUS="SKIP"
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  CADDY_NEEDS_INSTALL=false
  if ! command -v caddy &>/dev/null; then
    CADDY_NEEDS_INSTALL=true
  fi

  CADDYFILE_PATH="/etc/caddy/Caddyfile"
  CADDY_ALREADY_CONFIGURED=false
  if [ -f "$CADDYFILE_PATH" ] && grep -q "${FULL_DOMAIN}" "$CADDYFILE_PATH" && systemctl is-active --quiet caddy; then
    CADDY_ALREADY_CONFIGURED=true
    log_skip "Caddy já instalado e configurado para ${FULL_DOMAIN}."
  fi

  DO_DNS_SETUP=true
  if [ "$CADDY_ALREADY_CONFIGURED" = true ]; then
    if ! prompt_yes_no "Reatualizar o IP no DuckDNS / regravar Caddyfile?" "N"; then
      DO_DNS_SETUP=false
      CADDY_STATUS="ATIVO (existente)"
    fi
  fi

  if [ "$DO_DNS_SETUP" = true ]; then
    DUCK_TOKEN="$(prompt_secret "Token do DuckDNS para ${FULL_DOMAIN} (Enter para pular atualização DNS)")"
    if [ -n "$DUCK_TOKEN" ]; then
      STRIPPED="${FULL_DOMAIN%.duckdns.org}"
      DUCK_SUB="${STRIPPED##*.}"
      DUCK_RESP="$(curl -s "https://www.duckdns.org/update?domains=${DUCK_SUB}&token=${DUCK_TOKEN}&ip=")"
      if [ "$DUCK_RESP" = "OK" ]; then
        log_ok "DuckDNS (${DUCK_SUB}.duckdns.org -> ${PUBLIC_IP:-IP atual}) atualizado!"
      else
        log_warn "DuckDNS retornou '${DUCK_RESP}'. Confira token/domínio em duckdns.org."
      fi
    else
      log_skip "Atualização de IP no DuckDNS pulada (token não informado)."
    fi

    if [ "$CADDY_NEEDS_INSTALL" = true ]; then
      log_info "Instalando Caddy Server..."
      apt-get update -y
      apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
      curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
      apt-get update -y
      apt-get install -y caddy
      log_ok "Caddy instalado."
    fi

    cat > "$CADDYFILE_PATH" <<EOF
${FULL_DOMAIN} {
  encode gzip zstd
  reverse_proxy 127.0.0.1:${APP_PORT}
}
EOF
    caddy fmt --overwrite "$CADDYFILE_PATH" >/dev/null
    caddy validate --config "$CADDYFILE_PATH"
    systemctl enable caddy
    systemctl restart caddy
    sleep 2
    if systemctl is-active --quiet caddy; then
      log_ok "Caddy ativo com HTTPS automático para https://${FULL_DOMAIN}!"
      CADDY_STATUS="CONFIGURADO"
    else
      log_err "Caddy falhou ao iniciar. Veja: journalctl -u caddy -n 30"
      exit 1
    fi
  fi
else
  log_skip "Domínio/HTTPS pulado pelo usuário."
fi

# ==============================================================================
# RESUMO FINAL
# ==============================================================================
echo ""
echo "===================================================================="
echo "DEPLOY COFREONLINE CONCLUÍDO (${DEPLOY_VERSION} • commit ${ACTIVE_COMMIT})"
echo "===================================================================="
echo "Pasta instalada : ${INSTALL_DIR}"
echo "Proxy HTTPS     : ${CADDY_STATUS}"
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  echo "URL de acesso   : https://${FULL_DOMAIN}"
  echo ""
  echo "Lembretes finais:"
  echo "  1. Oracle Cloud (Ingress Rules VCN): libere TCP 80 e 443."
  echo "  2. Firebase Auth (Authorized domains): adicione ${FULL_DOMAIN}"
  echo "     para o login com Google funcionar normalmente."
else
  echo "URL de acesso   : http://${PUBLIC_IP:-127.0.0.1}:${APP_PORT}"
  echo ""
  echo "Lembretes finais:"
  echo "  1. Oracle Cloud (Ingress Rules VCN): libere TCP ${APP_PORT}."
  echo "  2. Firebase Auth (Authorized domains): adicione ${PUBLIC_IP:-seu domínio/IP}"
  echo "     para o login com Google funcionar normalmente."
fi
echo "===================================================================="
