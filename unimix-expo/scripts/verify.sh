#!/usr/bin/env bash
# Build everything and run the end-to-end smoke check against the simulated ELM327.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Build =="
pnpm build
echo "== Core checks (DTC framing, scan, clear, bridge, Bluetooth, relay) =="
pnpm check:core
echo "== Car bridge (MCP over stdio + HTTP, fake WiFi adapter) =="
pnpm check:car
echo "== Smoke check (simulator, no hardware needed) =="
pnpm smoke
