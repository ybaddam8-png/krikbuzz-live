#!/usr/bin/env bash
# Build this folder and put it on Azure, once the real AI has shown that it writes good commentary with this version.
# Run scripts/azure-setup.sh once before.
set -euo pipefail
source .azure.env
command -v zip >/dev/null || { echo "Run: sudo apt install -y zip"; exit 1; }
url=https://$(az webapp show -g krikbuzz -n "$APP" --query defaultHostName -o tsv)
built() { curl -fsSI -m 10 "$url/" 2>/dev/null | grep -i '^last-modified' || true; } # when the page now live was built
before=$(built)

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
npm ci
scripts/try-commentary.sh # stops here if the lines are poor
npm run build
cp -r dist package.json package-lock.json "$work"
(cd "$work" && npm ci --omit=dev && zip -qr app.zip dist node_modules package.json)

# Azure sometimes says 502 about a deploy that does go live, so the site itself has the last word.
az webapp deploy -g krikbuzz -n "$APP" --type zip --src-path "$work/app.zip" --output none ||
  echo "Azure did not confirm the deploy. Looking at the site itself..."
for _ in {1..60}; do
  now=$(built)
  if [[ -n $now && $now != "$before" ]] && curl -fsS -m 10 "$url/api/health" 2>/dev/null; then
    echo; echo "DEPLOYED: the new version is live at $url"; exit 0
  fi
  sleep 5
done
echo "NOT DEPLOYED: $url still shows the old version. See the logs: az webapp log tail -g krikbuzz -n $APP"
exit 1
