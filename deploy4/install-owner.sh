#!/usr/bin/env bash
# ==============================================================================
# COFREONLINE DEPLOY 4.0 — INSTALADOR DO NÚCLEO PRIVILEGIADO (EXCLUSIVO PROPRIETÁRIO)
# ==============================================================================
# Instala o núcleo em /usr/local/lib/cofreonline-deploy4 (root:root) para que
# operações privilegiadas NUNCA executem código direto do repositório mutável
# da aplicação (Objeção Técnica 3.1).
# ==============================================================================
set -Eeuo pipefail

if [ "$EUID" -ne 0 ]; then
  echo "[ERR] Execute com sudo: sudo ./deploy4/install-owner.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_CORE="${SCRIPT_DIR}/core"
DEST_CORE="/usr/local/lib/cofreonline-deploy4"
ETC_DIR="/etc/cofreonline-deploy4"
STATE_DIR="/var/lib/cofreonline-deploy4"
LOG_DIR="/var/log/cofreonline-deploy4"
BIN_LINK="/usr/local/bin/cofreonline-deploy4"

if [ ! -d "$SRC_CORE" ]; then
  echo "[ERR] Pasta core não encontrada em ${SRC_CORE}." >&2
  exit 1
fi

if [ ! -x /usr/bin/python3 ]; then
  echo "[ERR] /usr/bin/python3 não encontrado. Instale python3 antes." >&2
  exit 1
fi

echo "[INFO] Instalando núcleo protegido em ${DEST_CORE}..."
rm -rf "${DEST_CORE}.new"
mkdir -p "${DEST_CORE}.new"
cp -r "$SRC_CORE" "${DEST_CORE}.new/core"

cat > "${DEST_CORE}.new/run.py" <<'PYEOF'
"""Launcher isolado root-owned para execução via /usr/bin/python3 -I."""
import sys

CORE_ROOT = "/usr/local/lib/cofreonline-deploy4"
if CORE_ROOT not in sys.path:
    sys.path.insert(0, CORE_ROOT)

from core.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
PYEOF

chown -R root:root "${DEST_CORE}.new"
find "${DEST_CORE}.new" -type d -exec chmod 0755 {} +
find "${DEST_CORE}.new" -type f -exec chmod 0644 {} +

if [ -d "$DEST_CORE" ]; then
  rm -rf "${DEST_CORE}.old"
  mv "$DEST_CORE" "${DEST_CORE}.old"
fi
mv "${DEST_CORE}.new" "$DEST_CORE"
rm -rf "${DEST_CORE}.old"

echo "[INFO] Preparando diretórios protegidos de config, estado e auditoria..."
mkdir -p "$ETC_DIR/secrets" "$STATE_DIR" "$LOG_DIR"
chown -R root:root "$ETC_DIR" "$STATE_DIR" "$LOG_DIR"
chmod 0700 "$ETC_DIR" "$ETC_DIR/secrets" "$STATE_DIR" "$LOG_DIR"

if [ ! -f "$ETC_DIR/allowed_signers" ]; then
  touch "$ETC_DIR/allowed_signers"
  chown root:root "$ETC_DIR/allowed_signers"
  chmod 0644 "$ETC_DIR/allowed_signers"
fi

cat > "$BIN_LINK" <<'SHEOF'
#!/usr/bin/env bash
set -Eeuo pipefail
exec /usr/bin/python3 -I /usr/local/lib/cofreonline-deploy4/run.py "$@"
SHEOF
chown root:root "$BIN_LINK"
chmod 0755 "$BIN_LINK"

echo "[OK] Núcleo Deploy 4.0 instalado em ${DEST_CORE} (root:root)."
echo "[OK] Comando global disponível: cofreonline-deploy4"
echo ""
echo "Próximos passos do proprietário (exemplos):"
echo "  1. Adicionar sua chave pública SSH em ${ETC_DIR}/allowed_signers:"
echo "     echo \"edinho namespaces=\\\"cofreonline-deploy4-approval\\\" \$(cat ~/.ssh/id_ed25519.pub)\" | sudo tee -a ${ETC_DIR}/allowed_signers"
echo "  2. Criar identidade de agente:"
echo "     sudo cofreonline-deploy4 agent create agente-ci --profile deployer --json"
echo "  3. (Opcional) Iniciar API local restrita em 127.0.0.1:"
echo "     sudo cofreonline-deploy4 serve-api --host 127.0.0.1 --port 8787"
