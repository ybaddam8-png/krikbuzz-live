#!/usr/bin/env bash
# Before a deploy: ask the real AI for one batch of commentary with this folder's prompt, print it, and fail
# if it is poor. The key is read from the app's own settings on Azure and is never shown.
set -euo pipefail
source .azure.env
GEMINI_API_KEY=$(az webapp config appsettings list -g krikbuzz -n "$APP" --query "[?name=='GEMINI_API_KEY'].value" -o tsv)
export GEMINI_API_KEY
npx tsx scripts/check-ai.ts commentary
