#!/bin/sh
# Drive the PRO app in a phone-size browser against a simulated car. Needs Playwright and Chromium.
# Prints what it saw; screenshots go to the folder named at the end.
set -e
cd "$(dirname "$0")/../.."
OUT=$(mktemp -d)
mkdir -p "$OUT/site/assets" && cp -r autiq-pro/web "$OUT/site/assets/web"
npx esbuild tools/sim-car/car.ts --bundle --log-level=warning --outfile="$OUT/car.js"
NODE_PATH=$(npm root -g) timeout 170 node tools/sim-car/run.cjs "$OUT/site" "$OUT"
echo "Screenshots: $OUT"
