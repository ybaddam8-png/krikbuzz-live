#!/usr/bin/env bash
# Set an email alert on Azure spending. Usage: scripts/azure-cost.sh <email>
# Azure's cost API refuses student subscriptions, so see the credit left here:
# https://www.microsoftazuresponsorships.com/balance
set -euo pipefail
EMAIL=${1:?Usage: scripts/azure-cost.sh <email>}
SUB=$(az account show --query id -o tsv)
# An alert only sends an email. It does not stop anything.
az rest --method put --output none \
  --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.Consumption/budgets/krikbuzz?api-version=2023-11-01" \
  --body "{
  \"properties\": {
    \"category\": \"Cost\", \"amount\": 30, \"timeGrain\": \"Monthly\",
    \"timePeriod\": {\"startDate\": \"$(date -u +%Y-%m-01)T00:00:00Z\"},
    \"notifications\": {
      \"half\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 50, \"contactEmails\": [\"$EMAIL\"]},
      \"full\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 100, \"contactEmails\": [\"$EMAIL\"]}
    }
  }
}"
echo "Alert set: $EMAIL gets an email at 15 and again at 30 in one month."
echo "Credit left: https://www.microsoftazuresponsorships.com/balance"
