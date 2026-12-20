#!/usr/bin/env bash
# ==============================================================================
# COFREONLINE DEPLOY 4.0 — LAUNCHER HÍBRIDO (SEM EXECUTAR CÓDIGO DO REPO)
# ==============================================================================
# Este script apenas encaminha a execução para o núcleo protegido instalado
# pelo proprietário em /usr/local/lib/cofreonline-deploy4 usando python3 -I.
# O /deploy.sh (v3.0) permanece intacto e exclusivo do proprietário.
# ==============================================================================
set -Eeuo pipefail

CORE_ENTRY="/usr/local/lib/cofreonline-deploy4/run.py"
PYTHON_BIN="/usr/bin/python3"

if [ ! -x "$PYTHON_BIN" ]; then
  echo '{"ok":false,"exitCode":10,"error":"/usr/bin/python3 não encontrado."}' >&2
  exit 10
fi

if [ ! -f "$CORE_ENTRY" ]; then
  echo '{"ok":false,"exitCode":10,"error":"Núcleo Deploy 4.0 não instalado. Proprietário: execute sudo ./deploy4/install-owner.sh"}' >&2
  exit 10
fi

exec "$PYTHON_BIN" -I "$CORE_ENTRY" "$@"
