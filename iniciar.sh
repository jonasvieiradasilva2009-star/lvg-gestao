#!/usr/bin/env sh
# LVG Sistemas PDV: instalador/iniciador para macOS e Linux.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "[ERRO] O Node.js não está instalado. Instale a versão LTS 22 ou mais nova: https://nodejs.org/pt"
  exit 1
fi
MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$MAJOR" -lt 22 ]; then
  echo "[ERRO] Seu Node.js é a versão $MAJOR. O LVG Sistemas PDV precisa da 22 ou mais nova: https://nodejs.org/pt"
  exit 1
fi

if [ ! -d node_modules/better-sqlite3 ]; then
  echo "Primeira execução: instalando o sistema..."
  npm install --omit=dev || { echo "[ERRO] A instalação falhou."; exit 1; }
fi

PORT=${PORT:-3000}
export PORT
URL="http://localhost:$PORT"
( sleep 3; if command -v open >/dev/null 2>&1; then open "$URL"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1; fi ) &
echo "Abrindo $URL ... Não feche este terminal enquanto estiver usando o sistema."
exec node src/server.js
