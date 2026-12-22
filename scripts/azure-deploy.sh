#!/usr/bin/env bash
# Build this folder and put it on Azure. Run scripts/azure-setup.sh once before.
set -euo pipefail
source .azure.env
command -v zip >/dev/null || { echo "Run: sudo apt install -y zip"; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
npm ci
npm run build
cp -r dist package.json package-lock.json "$work"
(cd "$work" && npm ci --omit=dev && zip -qr app.zip dist node_modules package.json)
az webapp deploy -g krikbuzz -n "$APP" --type zip --src-path "$work/app.zip" --output none

url=https://$(az webapp show -g krikbuzz -n "$APP" --query defaultHostName -o tsv)
for _ in {1..30}; do
  if curl -fsS "$url/api/health" 2>/dev/null; then echo; echo "Live at $url"; exit 0; fi
  sleep 5
done
echo "No answer from $url yet. See the logs: az webapp log tail -g krikbuzz -n $APP"
exit 1
