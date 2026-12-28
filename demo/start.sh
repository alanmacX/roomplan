#!/usr/bin/env sh
set -eu
cd -- "$(dirname -- "$0")"
if [ -f .local/.env ]; then
  set -a
  . ./.local/.env
  set +a
fi
export HOME_LLM_BASE_URL="${HOME_LLM_BASE_URL:-https://api.deepseek.com}"
export HOME_LLM_MODEL="${HOME_LLM_MODEL:-deepseek-flash}"
if [ ! -d node_modules ]; then npm ci --no-audit --no-fund; fi
npm run build
exec node backend/server.ts "$@"
