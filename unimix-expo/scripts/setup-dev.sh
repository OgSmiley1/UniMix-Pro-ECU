#!/usr/bin/env bash
# One-shot developer setup: checks tooling, installs dependencies, builds every package.
set -euo pipefail
cd "$(dirname "$0")/.."

need_node_major=20
node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$node_major" -lt "$need_node_major" ]; then
  echo "Node.js >= $need_node_major is required (found: $(node -v 2>/dev/null || echo none))." >&2
  exit 1
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "pnpm not found - enabling it through corepack..."
  corepack enable
  corepack prepare pnpm@10.28.0 --activate
fi

echo "Installing dependencies..."
pnpm install

if [ ! -f apps/backend-api/.env ]; then
  cp apps/backend-api/.env.example apps/backend-api/.env
  echo "Created apps/backend-api/.env from the example."
fi
if [ ! -f apps/mobile-app/.env ]; then
  cp apps/mobile-app/.env.example apps/mobile-app/.env
  echo "Created apps/mobile-app/.env from the example."
fi

echo "Building packages..."
pnpm build

cat <<'MSG'

Setup complete.
  Start the API:        ./scripts/start-all.sh
  Verify end to end:    ./scripts/verify.sh
  Phone app (BLE):      cd apps/mobile-app && pnpm dev   (needs an Expo dev build, Bluetooth does not work in Expo Go)
MSG
