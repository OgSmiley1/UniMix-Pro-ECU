#!/usr/bin/env bash
# Start the backend API (watch mode). Pass --mobile to also start the Expo dev server.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  echo "Dependencies missing - run ./scripts/setup-dev.sh first." >&2
  exit 1
fi

pids=()
cleanup() { for p in "${pids[@]:-}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

echo "Starting backend API on port ${PORT:-4000}..."
pnpm --filter @unimix/backend-api dev &
pids+=($!)

if [ "${1:-}" = "--mobile" ]; then
  echo "Starting Expo dev server..."
  pnpm --filter @unimix/mobile-app dev &
  pids+=($!)
fi

wait
