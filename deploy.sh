#!/usr/bin/env bash
# ==============================================================================
# COFREONLINE — ORCHESTRADOR DE DEPLOY v3.0 (ORACLE CLOUD FREE TIER / UBUNTU)
# ==============================================================================
# Recursos principais:
#  • Compatível com VM Micro (AMD64 / 1 GB RAM) e Ampere A1 (ARM64)
#  • Convive com outros apps (Uno-KaWiHe, Searchy, etc.) na mesma VM:
#      - Detecta conflito de porta automaticamente
#      - Usa arquivo modular /etc/caddy/sites/cofreonline.caddy (não sobrescreve
#        outros domínios no /etc/caddy/Caddyfile)
#  • Rollback automático para imagem anterior (:previous) se build ou smoke test falhar
#  • Zero-downtime quando há RAM livre (>= 2 GB) e modo econômico abaixo disso
#  • Pre-flight checks: disco livre, RAM/arquitetura, JSON do Firebase e portas
#  • Smoke tests reais: /healthz, index.html (#root) e fallback SPA (/documents)
#  • Lock (flock) contra execuções paralelas + log em /var/log/cofreonline-deploy.log
#  • Limpeza automática de imagens órfãs para proteger o disco gratuito
#
# Modos de uso:
#   sudo ./deploy.sh              # Deploy assistido interativo (padrão)
#   sudo ./deploy.sh --yes        # Modo não-interativo usando .env e padrões
#   sudo ./deploy.sh --update     # Atualização rápida (git pull + build + smoke test)
#   sudo ./deploy.sh --rollback   # Volta imediatamente para a imagem anterior
#   sudo ./deploy.sh --status     # Diagnóstico do container, recursos e HTTPS
# ==============================================================================
set -Eeuo pipefail

DEPLOY_VERSION="v3.0.0"
APP_NAME="cofreonline"
LOG_FILE="/var/log/cofreonline-deploy.log"
LOCK_FILE="/var/lock/cofreonline-deploy.lock"
CADDYFILE_MAIN="/etc/caddy/Caddyfile"
CADDY_SITES_DIR="/etc/caddy/sites"
CADDY_SITE_FILE="${CADDY_SITES_DIR}/cofreonline.caddy"

MODE="interactive"
for arg in "$@"; do
  case "$arg" in
    --yes|-y) MODE="yes" ;;
    --update) MODE="update" ;;
    --rollback) MODE="rollback" ;;
    --status) MODE="status" ;;
    --help|-h)
      sed -n '2,27p' "$0"
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $arg (use --help)"
      exit 1
      ;;
  esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

log_write() {
  local line="$1"
  echo -e "$line"
  if [ -w "$(dirname "$LOG_FILE")" ] || [ "$EUID" -eq 0 ]; then
    echo -e "[$(date -u '+%Y-%m-%d %H:%M:%S UTC')] $(echo -e "$line" | sed -E 's/\x1b\[[0-9;]*m//g')" >> "$LOG_FILE" 2>/dev/null || true
  fi
}
log_info() { log_write "${BLUE}[INFO]${NC} $1"; }
log_ok()   { log_write "${GREEN}[OK]${NC}   $1"; }
log_skip() { log_write "${CYAN}[SKIP]${NC} $1"; }
log_warn() { log_write "${YELLOW}[WARN]${NC} $1"; }
log_err()  { log_write "${RED}[ERR]${NC}  $1"; }

# Rollback automático caso o novo container falhe após o build iniciar
ROLLBACK_ARMED=false
PREVIOUS_IMAGE_READY=false
STOPPED_FOR_LOW_RAM=false

cleanup_on_error() {
  local code=$1
  local line=$2
  log_err "Falha na linha ${line} (código ${code}). Log salvo em: ${LOG_FILE}"
  if [ "$ROLLBACK_ARMED" = true ] && [ "$PREVIOUS_IMAGE_READY" = true ]; then
    log_warn "Tentando restaurar automaticamente a versão anterior (${APP_NAME}:previous)..."
    docker tag "${APP_NAME}:previous" "${APP_NAME}:current" 2>/dev/null || true
    docker compose up -d --no-build 2>/dev/null || true
    log_warn "Versão anterior restaurada. Verifique os logs antes de tentar novamente."
  elif [ "$STOPPED_FOR_LOW_RAM" = true ] && docker image inspect "${APP_NAME}:current" &>/dev/null; then
    log_warn "Religando imagem anterior para não deixar o serviço fora do ar..."
    docker compose up -d --no-build 2>/dev/null || true
  fi
  exit "$code"
}
trap 'cleanup_on_error $? $LINENO' ERR

if [ "$EUID" -ne 0 ]; then
  log_err "Execute com sudo: sudo ./deploy.sh"
  exit 1
fi

# Impede dois deploys simultâneos
if command -v flock &>/dev/null; then
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    log_err "Já existe outro deploy em execução (lock: ${LOCK_FILE})."
    exit 1
  fi
fi

TARGET_USER="${SUDO_USER:-ubuntu}"
id "$TARGET_USER" &>/dev/null || TARGET_USER="root"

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

# ==============================================================================
# HELPERS
# ==============================================================================
prompt_text() {
  local msg="$1"
  local default_val="${2:-}"
  if [ "$MODE" = "yes" ] || [ "$MODE" = "update" ] || [ ! -r /dev/tty ]; then
    echo "$default_val"
    return 0
  fi
  local reply=""
  if [ -n "$default_val" ]; then
    read -r -p "${msg} [${default_val}]: " reply </dev/tty || true
    echo "${reply:-$default_val}"
  else
    read -r -p "${msg}: " reply </dev/tty || true
    echo "$reply"
  fi
}

prompt_secret() {
  local msg="$1"
  if [ "$MODE" = "yes" ] || [ "$MODE" = "update" ] || [ ! -r /dev/tty ]; then
    echo ""
    return 0
  fi
  local reply=""
  read -r -s -p "${msg}: " reply </dev/tty || true
  echo "" >/dev/tty
  echo "$reply"
}

prompt_yes_no() {
  local msg="$1"
  local default_yn="${2:-S}"
  if [ "$MODE" = "yes" ] || [ "$MODE" = "update" ] || [ ! -r /dev/tty ]; then
    [ "$default_yn" = "S" ] && return 0 || return 1
  fi
  local reply=""
  if [ "$default_yn" = "S" ]; then
    read -r -p "${msg} [S/n]: " reply </dev/tty || true
    reply="${reply:-S}"
  else
    read -r -p "${msg} [s/N]: " reply </dev/tty || true
    reply="${reply:-N}"
  fi
  case "$reply" in
    [SsYy]*) return 0 ;;
    *) return 1 ;;
  esac
}

get_env_value() {
  local file="$1"
  local key="$2"
  [ -f "$file" ] || return 0
  local line
  line=$(grep -E "^${key}=" "$file" | tail -n 1 || true)
  local val="${line#*=}"
  val="${val%\"}"; val="${val#\"}"
  val="${val%\'}"; val="${val#\'}"
  printf '%s' "$val"
}

port_in_use_by_other() {
  local port="$1"
  local my_cid=""
  my_cid="$(docker ps -q --filter "name=^${APP_NAME}$" 2>/dev/null || true)"
  # Checa se há outro processo/container escutando na porta
  if command -v ss &>/dev/null; then
    if ss -tlnH "sport = :${port}" 2>/dev/null | grep -q .; then
      if [ -n "$my_cid" ] && docker port "$my_cid" 80 2>/dev/null | grep -q ":${port}$"; then
        return 1
      fi
      return 0
    fi
  fi
  return 1
}

find_free_port() {
  local candidate="$1"
  while port_in_use_by_other "$candidate"; do
    candidate=$((candidate + 1))
  done
  echo "$candidate"
}

validate_firebase_config() {
  local cfg="$1"
  if [ ! -f "$cfg" ]; then
    log_err "Arquivo firebase-applet-config.json não encontrado em ${INSTALL_DIR}."
    return 1
  fi
  if command -v jq &>/dev/null; then
    local missing
    missing="$(jq -r '[
      (if (.projectId // "") == "" then "projectId" else empty end),
      (if (.firestoreDatabaseId // "") == "" then "firestoreDatabaseId" else empty end),
      (if (.apiKey // "") == "" then "apiKey" else empty end),
      (if (.authDomain // "") == "" then "authDomain" else empty end)
    ] | join(", ")' "$cfg" 2>/dev/null || echo "JSON inválido")"
    if [ -n "$missing" ]; then
      log_err "firebase-applet-config.json com problema (${missing})."
      return 1
    fi
    local proj
    proj="$(jq -r '.projectId' "$cfg")"
    log_ok "Configuração Firebase válida (projeto: ${proj})."
  fi
  return 0
}

run_smoke_tests() {
  local port="$1"
  log_info "Executando smoke tests locais na porta ${port}..."
  local status="000"
  for i in $(seq 1 20); do
    status="$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${port}/healthz" || echo "000")"
    if [ "$status" = "200" ]; then
      break
    fi
    sleep 2
  done
  if [ "$status" != "200" ]; then
    log_err "Health check /healthz falhou (HTTP ${status})."
    return 1
  fi
  local root_body
  root_body="$(curl -fsS --max-time 5 "http://127.0.0.1:${port}/" || echo "")"
  if ! echo "$root_body" | grep -q 'id="root"'; then
    log_err "Página inicial (/) não retornou o app React esperado."
    return 1
  fi
  local spa_status
  spa_status="$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${port}/documents" || echo "000")"
  if [ "$spa_status" != "200" ]; then
    log_err "Fallback SPA (/documents) falhou (HTTP ${spa_status}). Confira nginx.conf."
    return 1
  fi
  log_ok "Smoke tests aprovados (/healthz 200 • / com #root • SPA fallback /documents 200)."
  return 0
}

configure_caddy_modular() {
  local domain="$1"
  local port="$2"
  local duck_token="$3"

  if [ -n "$duck_token" ]; then
    local stripped="${domain%.duckdns.org}"
    local duck_sub="${stripped##*.}"
    local resp
    resp="$(curl -fsS --max-time 8 "https://www.duckdns.org/update?domains=${duck_sub}&token=${duck_token}&ip=" || echo "ERR")"
    if [ "$resp" = "OK" ]; then
      log_ok "DuckDNS atualizado: ${duck_sub}.duckdns.org -> ${PUBLIC_IP:-IP atual}"
    else
      log_warn "DuckDNS retornou '${resp}'. Confira token/subdomínio em duckdns.org."
    fi
  fi

  if ! command -v caddy &>/dev/null; then
    log_info "Instalando Caddy Server..."
    apt-get update -y
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    apt-get update -y
    apt-get install -y caddy
    log_ok "Caddy instalado."
  fi

  mkdir -p "$CADDY_SITES_DIR"

  # Backup e preservação integral de outros sites já configurados no Caddyfile!
  if [ -f "$CADDYFILE_MAIN" ]; then
    if ! grep -q "${CADDY_SITES_DIR}/\*.caddy" "$CADDYFILE_MAIN"; then
      cp "$CADDYFILE_MAIN" "${CADDYFILE_MAIN}.bak.$(date +%Y%m%d%H%M%S)"
      if grep -q "${domain}" "$CADDYFILE_MAIN"; then
        log_warn "O domínio ${domain} já existe diretamente em ${CADDYFILE_MAIN}; evitando duplicar."
        caddy validate --config "$CADDYFILE_MAIN"
        systemctl reload caddy 2>/dev/null || systemctl restart caddy
        return 0
      fi
      printf '\n# Sites modulares (gerenciado sem sobrescrever outros apps)\nimport %s/*.caddy\n' "$CADDY_SITES_DIR" >> "$CADDYFILE_MAIN"
      log_ok "Diretiva 'import ${CADDY_SITES_DIR}/*.caddy' adicionada preservando os demais apps."
    fi
  else
    cat > "$CADDYFILE_MAIN" <<EOF
# Caddyfile principal — suporta múltiplos apps na mesma VM
import ${CADDY_SITES_DIR}/*.caddy
EOF
  fi

  cat > "$CADDY_SITE_FILE" <<EOF
${domain} {
  encode zstd gzip
  reverse_proxy 127.0.0.1:${port}
}
EOF
  caddy fmt --overwrite "$CADDY_SITE_FILE" >/dev/null 2>&1 || true
  caddy fmt --overwrite "$CADDYFILE_MAIN" >/dev/null 2>&1 || true
  caddy validate --config "$CADDYFILE_MAIN"
  systemctl enable caddy >/dev/null
  systemctl reload caddy 2>/dev/null || systemctl restart caddy
  sleep 2
  if systemctl is-active --quiet caddy; then
    log_ok "Caddy ativo com HTTPS automático para https://${domain} (config isolada em ${CADDY_SITE_FILE})."
  else
    log_err "Caddy falhou ao iniciar. Veja: journalctl -u caddy -n 30"
    return 1
  fi
}

# ==============================================================================
# MODOS ESPECIAIS: --status e --rollback
# ==============================================================================
if [ "$MODE" = "status" ]; then
  ENV_FILE="$INSTALL_DIR/.env"
  PORT_CUR="$(get_env_value "$ENV_FILE" "PORT")"; PORT_CUR="${PORT_CUR:-3000}"
  DOM_CUR="$(get_env_value "$ENV_FILE" "APP_DOMAIN")"
  echo "===================================================================="
  echo "STATUS DO COFREONLINE (${DEPLOY_VERSION})"
  echo "===================================================================="
  echo "Pasta           : ${INSTALL_DIR}"
  echo "Commit ativo    : $(git -C "$INSTALL_DIR" rev-parse --short HEAD 2>/dev/null || echo 'n/a')"
  echo "Arquitetura     : $(uname -m)"
  echo "RAM / Swap      : $(free -h | awk '/Mem:/{print $3"/"$2}') RAM | $(free -h | awk '/Swap:/{print $3"/"$2}') Swap"
  echo "Disco livre     : $(df -h "$INSTALL_DIR" 2>/dev/null | awk 'NR==2{print $4" livres de "$2}' || echo 'n/a')"
  echo "Porta local     : ${PORT_CUR}"
  echo "Domínio Caddy   : ${DOM_CUR:-não configurado}"
  if docker ps --filter "name=^${APP_NAME}$" --format '{{.Status}}' | grep -q .; then
    echo "Container       : $(docker ps --filter "name=^${APP_NAME}$" --format '{{.Status}}')"
  else
    echo "Container       : PARADO"
  fi
  echo "Rollback pronto : $(docker image inspect "${APP_NAME}:previous" &>/dev/null && echo 'SIM' || echo 'NÃO')"
  echo "Health local    : $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT_CUR}/healthz" || echo '000')"
  echo "===================================================================="
  exit 0
fi

if [ "$MODE" = "rollback" ]; then
  cd "$INSTALL_DIR"
  if ! docker image inspect "${APP_NAME}:previous" &>/dev/null; then
    log_err "Nenhuma imagem anterior (${APP_NAME}:previous) disponível para rollback."
    exit 1
  fi
  log_info "Restaurando ${APP_NAME}:previous..."
  docker tag "${APP_NAME}:previous" "${APP_NAME}:current"
  docker compose up -d --no-build
  PORT_CUR="$(get_env_value "$INSTALL_DIR/.env" "PORT")"; PORT_CUR="${PORT_CUR:-3000}"
  run_smoke_tests "$PORT_CUR"
  log_ok "Rollback concluído com sucesso!"
  exit 0
fi

# ==============================================================================
# INÍCIO DO DEPLOY
# ==============================================================================
[ -t 1 ] && [ "$MODE" = "interactive" ] && clear || true
echo "===================================================================="
echo "  COFREONLINE — DEPLOY INTELIGENTE ${DEPLOY_VERSION} (ORACLE CLOUD)  "
echo "===================================================================="
ARCH="$(uname -m)"
RAM_MB="$(free -m | awk '/Mem:/{print $2}')"
DISK_FREE_MB="$(df -Pm / | awk 'NR==2{print $4}')"
PUBLIC_IP="$(curl -s --max-time 4 https://api.ipify.org || curl -s --max-time 4 https://icanhazip.com || echo "")"
NODE_BUILD_MB=768
if [ "$RAM_MB" -lt 1500 ]; then
  NODE_BUILD_MB=640
elif [ "$RAM_MB" -ge 3500 ]; then
  NODE_BUILD_MB=1536
fi
log_info "Host: ${ARCH} | RAM: ${RAM_MB} MB | Disco livre: ${DISK_FREE_MB} MB | IP: ${PUBLIC_IP:-n/a}"

# Pre-flight: garante espaço mínimo em disco
if [ "$DISK_FREE_MB" -lt 1800 ]; then
  log_warn "Pouco espaço livre (${DISK_FREE_MB} MB). Limpando cache antigo do Docker..."
  docker system prune -f >/dev/null 2>&1 || true
  DISK_FREE_MB="$(df -Pm / | awk 'NR==2{print $4}')"
  if [ "$DISK_FREE_MB" -lt 1200 ]; then
    log_err "Disco insuficiente (${DISK_FREE_MB} MB livres). Libere espaço antes de continuar."
    exit 1
  fi
fi

# ==============================================================================
# 1. SISTEMA BASE & SWAP INTELIGENTE
# ==============================================================================
echo ""
log_info "=== [1/7] Sistema base e memória Swap ==="
MISSING_PKGS=()
for pkg in curl git jq ca-certificates iproute2; do
  dpkg -s "$pkg" &>/dev/null || MISSING_PKGS+=("$pkg")
done
if [ ${#MISSING_PKGS[@]} -gt 0 ]; then
  apt-get update -y
  apt-get install -y "${MISSING_PKGS[@]}"
  log_ok "Pacotes instalados: ${MISSING_PKGS[*]}"
else
  log_skip "Pacotes base já instalados."
fi

if [ "$RAM_MB" -lt 3000 ]; then
  if [ "$(swapon --show | wc -l)" -gt 0 ]; then
    log_skip "Swap já ativo ($(swapon --show --noheadings | awk '{print $3}' | head -n 1))."
  elif [ -f /swapfile ]; then
    chmod 600 /swapfile && swapon /swapfile
    log_ok "Swapfile existente reativado."
  else
    log_info "RAM < 3 GB detectada — criando Swap de 2 GB para evitar OOM no build..."
    dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress
    chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    log_ok "Swap de 2 GB ativado."
  fi
else
  log_skip "RAM suficiente (${RAM_MB} MB); criação de swap dispensável."
fi

# ==============================================================================
# 2. DOCKER ENGINE & DOCKER COMPOSE
# ==============================================================================
echo ""
log_info "=== [2/7] Docker Engine & Compose ==="
if ! command -v docker &>/dev/null; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  usermod -aG docker "$TARGET_USER" || true
  rm -f /tmp/get-docker.sh
  log_ok "Docker instalado."
else
  log_skip "Docker já disponível."
fi
if ! docker compose version &>/dev/null; then
  apt-get update -y && apt-get install -y docker-compose-plugin
  log_ok "Docker Compose instalado."
else
  log_skip "Docker Compose já disponível."
fi

# ==============================================================================
# 3. CÓDIGO DO PROJETO & VALIDAÇÃO FIREBASE
# ==============================================================================
echo ""
log_info "=== [3/7] Código fonte e validação Firebase ==="
INSTALL_DIR="$(prompt_text "Pasta de instalação" "$INSTALL_DIR")"
if [ -d "$INSTALL_DIR/.git" ]; then
  cd "$INSTALL_DIR"
  git config --global --add safe.directory "$INSTALL_DIR" || true
  git config core.fileMode false || true
  if prompt_yes_no "Atualizar código via git pull em ${INSTALL_DIR}?" "S"; then
    git fetch origin --tags
    git pull --ff-only origin main || git pull --ff-only origin master || log_warn "Pull fast-forward não aplicável; mantendo estado local."
  else
    log_skip "Mantendo código local atual."
  fi
else
  REPO_URL="$(prompt_text "URL do repositório Git" "${REPO_URL:-$DEFAULT_REPO_URL}")"
  if [ -d "$INSTALL_DIR" ]; then
    if prompt_yes_no "Recriar ${INSTALL_DIR} clonando do Git?" "S"; then
      rm -rf "$INSTALL_DIR"
    fi
  fi
  if [ ! -d "$INSTALL_DIR/.git" ]; then
    git clone "$REPO_URL" "$INSTALL_DIR"
    chown -R "$TARGET_USER:$TARGET_USER" "$INSTALL_DIR" || true
  fi
  cd "$INSTALL_DIR"
fi

for f in package.json Dockerfile docker-compose.yml nginx.conf; do
  [ -f "$INSTALL_DIR/$f" ] || { log_err "Arquivo ausente: $f"; exit 1; }
done
validate_firebase_config "$INSTALL_DIR/firebase-applet-config.json"
ACTIVE_COMMIT="$(git -C "$INSTALL_DIR" rev-parse --short HEAD 2>/dev/null || echo "local")"
log_ok "Projeto validado (commit: ${ACTIVE_COMMIT})."

# ==============================================================================
# 4. AMBIENTE (.env) + DETECÇÃO DE CONFLITO DE PORTA
# ==============================================================================
echo ""
log_info "=== [4/7] Configuração (.env) e verificação de portas ==="
ENV_FILE="$INSTALL_DIR/.env"
PREV_PORT="$(get_env_value "$ENV_FILE" "PORT")"
PREV_DOMAIN="$(get_env_value "$ENV_FILE" "APP_DOMAIN")"
PREV_DUCK="$(get_env_value "$ENV_FILE" "USE_DUCKDNS")"

DESIRED_PORT="${PORT:-${PREV_PORT:-3000}}"
if port_in_use_by_other "$DESIRED_PORT"; then
  SUGGESTED_PORT="$(find_free_port "$((DESIRED_PORT + 1))")"
  log_warn "Porta ${DESIRED_PORT} já está em uso por outro serviço nesta VM!"
  DESIRED_PORT="$SUGGESTED_PORT"
fi
APP_PORT="$(prompt_text "Porta local para o CofreOnline" "$DESIRED_PORT")"
if port_in_use_by_other "$APP_PORT"; then
  log_err "A porta ${APP_PORT} também está ocupada por outro serviço. Escolha outra."
  exit 1
fi

DUCK_DEFAULT="N"
if [ "$PREV_DUCK" = "true" ] || [ -n "$PREV_DOMAIN" ]; then
  DUCK_DEFAULT="S"
fi
USE_DUCKDNS=false
FULL_DOMAIN=""
if prompt_yes_no "Configurar domínio DuckDNS + HTTPS via Caddy (preservando outros sites)?" "$DUCK_DEFAULT"; then
  USE_DUCKDNS=true
  FULL_DOMAIN="$(prompt_text "Domínio completo (ex.: cofre.seudominio.duckdns.org)" "$PREV_DOMAIN")"
fi

BIND_ADDR="0.0.0.0"
OPEN_APP_PORT=true
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  if prompt_yes_no "Manter porta ${APP_PORT} fechada para fora (acesso apenas via HTTPS/Caddy)?" "S"; then
    BIND_ADDR="127.0.0.1"
    OPEN_APP_PORT=false
  fi
fi

cat > "$ENV_FILE" <<EOF
PORT=${APP_PORT}
BIND_ADDR=${BIND_ADDR}
NODE_MAX_OLD_SPACE_MB=${NODE_BUILD_MB}
USE_DUCKDNS=${USE_DUCKDNS}
APP_DOMAIN=${FULL_DOMAIN}
EOF
chmod 600 "$ENV_FILE"
log_ok ".env salvo (${BIND_ADDR}:${APP_PORT} • build Node limit ${NODE_BUILD_MB} MB)."

# ==============================================================================
# 5. FIREWALL PERSISTENTE (UBUNTU / ORACLE)
# ==============================================================================
echo ""
log_info "=== [5/7] Firewall persistente ==="
PORTS_NEEDED=(22 80 443)
if [ "$OPEN_APP_PORT" = true ]; then
  PORTS_NEEDED+=("$APP_PORT")
fi

if command -v ufw &>/dev/null && ufw status | grep -q "Status: active"; then
  for p in "${PORTS_NEEDED[@]}"; do
    ufw status | grep -qE "\b${p}/tcp\b.*ALLOW" && log_skip "UFW ${p}/tcp já liberada." || { ufw allow "${p}/tcp" >/dev/null && log_ok "UFW ${p}/tcp liberada."; }
  done
elif command -v iptables &>/dev/null; then
  ADDED=false
  for p in "${PORTS_NEEDED[@]}"; do
    if iptables -C INPUT -p tcp -m state --state NEW -m tcp --dport "$p" -j ACCEPT 2>/dev/null \
       || iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null; then
      log_skip "iptables ${p}/tcp já liberada."
    else
      iptables -I INPUT 1 -p tcp -m state --state NEW -m tcp --dport "$p" -j ACCEPT
      ADDED=true
      log_ok "iptables ${p}/tcp liberada acima de REJECT."
    fi
  done
  if [ "$ADDED" = true ]; then
    if ! command -v netfilter-persistent &>/dev/null; then
      DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent >/dev/null 2>&1 || true
    fi
    if command -v netfilter-persistent &>/dev/null; then
      netfilter-persistent save >/dev/null 2>&1 && log_ok "Regras salvas para sobreviver a reboots." || true
    fi
  fi
else
  log_warn "Nenhum firewall local ativo."
fi

# ==============================================================================
# 6. BUILD INTELIGENTE COM ROLLBACK AUTOMÁTICO + SMOKE TESTS
# ==============================================================================
echo ""
log_info "=== [6/7] Build Docker, rollback de segurança e smoke tests ==="
cd "$INSTALL_DIR"
chmod +x deploy.sh 2>/dev/null || true

if docker image inspect "${APP_NAME}:current" &>/dev/null; then
  docker tag "${APP_NAME}:current" "${APP_NAME}:previous"
  PREVIOUS_IMAGE_READY=true
  log_ok "Snapshot da versão atual salvo em ${APP_NAME}:previous."
fi

# VMs com pouca RAM (< 2 GB): para antes do build para evitar OOM kill.
# VMs maiores (>= 2 GB): constrói sem parar o site atual (zero downtime).
if [ "$RAM_MB" -lt 2000 ] && docker ps -q --filter "name=^${APP_NAME}$" | grep -q .; then
  log_info "RAM < 2 GB: pausando container atual para liberar memória durante o build..."
  STOPPED_FOR_LOW_RAM=true
  docker compose stop "$APP_NAME" || true
fi

ROLLBACK_ARMED=true
log_info "Construindo imagem (${ARCH}, limite Node ${NODE_BUILD_MB} MB)..."
docker compose build "$APP_NAME"
docker compose up -d --no-build --remove-orphans
STOPPED_FOR_LOW_RAM=false

run_smoke_tests "$APP_PORT"
ROLLBACK_ARMED=false

# Higieniza imagens órfãs antigas mantendo :previous intacta
docker image prune -f >/dev/null 2>&1 || true
log_ok "Limpeza de imagens temporárias concluída."

# ==============================================================================
# 7. DUCKDNS + CADDY MODULAR (SEM SOBRESCREVER OUTROS APPS)
# ==============================================================================
echo ""
log_info "=== [7/7] DuckDNS & Caddy HTTPS modular ==="
CADDY_STATUS="SKIP"
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  if [ -f "$CADDY_SITE_FILE" ] && grep -q "${FULL_DOMAIN}" "$CADDY_SITE_FILE" && systemctl is-active --quiet caddy; then
    if [ "$MODE" = "update" ] || [ "$MODE" = "yes" ]; then
      log_skip "Caddy já configurado para ${FULL_DOMAIN}."
      CADDY_STATUS="ATIVO (modular)"
    else
      if prompt_yes_no "Atualizar IP no DuckDNS ou regravar ${CADDY_SITE_FILE}?" "N"; then
        DUCK_TOKEN="$(prompt_secret "Token DuckDNS (Enter para pular DNS)")"
        configure_caddy_modular "$FULL_DOMAIN" "$APP_PORT" "$DUCK_TOKEN"
        CADDY_STATUS="ATUALIZADO"
      else
        CADDY_STATUS="ATIVO (modular)"
      fi
    fi
  else
    DUCK_TOKEN="$(prompt_secret "Token DuckDNS para ${FULL_DOMAIN} (Enter para pular DNS)")"
    configure_caddy_modular "$FULL_DOMAIN" "$APP_PORT" "$DUCK_TOKEN"
    CADDY_STATUS="CONFIGURADO"
  fi
else
  log_skip "Domínio/HTTPS pulado."
fi

# Verificação externa HTTPS opcional
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  EXT_STATUS="$(curl -s -o /dev/null -w "%{http_code}" --max-time 6 "https://${FULL_DOMAIN}/healthz" || echo "000")"
  if [ "$EXT_STATUS" = "200" ]; then
    log_ok "HTTPS externo verificado: https://${FULL_DOMAIN}/healthz (200 OK)"
  else
    log_warn "HTTPS externo ainda não respondeu 200 (status: ${EXT_STATUS}). Pode levar alguns segundos para o certificado emitir ou verifique as portas 80/443 na VCN."
  fi
fi

# ==============================================================================
# RESUMO FINAL
# ==============================================================================
echo ""
echo "===================================================================="
echo "DEPLOY COFREONLINE ${DEPLOY_VERSION} CONCLUÍDO (commit ${ACTIVE_COMMIT})"
echo "===================================================================="
echo "Arquitetura     : ${ARCH} | Node build: ${NODE_BUILD_MB} MB"
echo "Pasta           : ${INSTALL_DIR}"
echo "Bind / Porta    : ${BIND_ADDR}:${APP_PORT}"
echo "Proxy HTTPS     : ${CADDY_STATUS}"
echo "Rollback pronto : $([ "$PREVIOUS_IMAGE_READY" = true ] && echo 'SIM (sudo ./deploy.sh --rollback)' || echo 'no próximo deploy')"
echo "Log completo    : ${LOG_FILE}"
if [ "$USE_DUCKDNS" = true ] && [ -n "$FULL_DOMAIN" ]; then
  echo "URL de acesso   : https://${FULL_DOMAIN}"
  echo ""
  echo "Lembretes finais:"
  echo "  1. Oracle Cloud (Ingress Rules VCN): libere TCP 80 e 443."
  echo "  2. Firebase Auth -> Authorized domains: adicione ${FULL_DOMAIN}."
else
  echo "URL de acesso   : http://${PUBLIC_IP:-127.0.0.1}:${APP_PORT}"
  echo ""
  echo "Lembretes finais:"
  echo "  1. Oracle Cloud (Ingress Rules VCN): libere TCP ${APP_PORT}."
  echo "  2. Firebase Auth -> Authorized domains: adicione ${PUBLIC_IP:-seu domínio/IP}."
fi
echo ""
echo "Comandos úteis: sudo ./deploy.sh --update | --rollback | --status"
echo "===================================================================="
