#!/usr/bin/env bash
# Show what this month has cost so far, and set an email alert.
# Usage: scripts/azure-cost.sh [email-for-alerts]
set -euo pipefail
SUB=$(az account show --query id -o tsv)
BASE="https://management.azure.com/subscriptions/$SUB/providers"

echo "Cost this month, by service (Azure can be up to a day behind):"
az rest --method post --url "$BASE/Microsoft.CostManagement/query?api-version=2023-11-01" --body '{
  "type": "ActualCost", "timeframe": "MonthToDate",
  "dataset": {
    "granularity": "None",
    "aggregation": {"cost": {"name": "Cost", "function": "Sum"}},
    "grouping": [{"type": "Dimension", "name": "ServiceName"}]
  }
}' --query "properties.rows" -o table

if [[ -n ${1:-} ]]; then
  # An alert only sends an email. It does not stop anything.
  az rest --method put --url "$BASE/Microsoft.Consumption/budgets/krikbuzz?api-version=2023-11-01" --output none --body "{
    \"properties\": {
      \"category\": \"Cost\", \"amount\": 30, \"timeGrain\": \"Monthly\",
      \"timePeriod\": {\"startDate\": \"$(date -u +%Y-%m-01)T00:00:00Z\"},
      \"notifications\": {
        \"half\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 50, \"contactEmails\": [\"$1\"]},
        \"full\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 100, \"contactEmails\": [\"$1\"]}
      }
    }
  }"
  echo "Alert set: $1 gets an email at 15 and again at 30 in one month."
fi
