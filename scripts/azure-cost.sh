#!/usr/bin/env bash
# Show what this month has cost so far, and set an email alert.
# Usage: scripts/azure-cost.sh [email-for-alerts]
set -euo pipefail
SUB=$(az account show --query id -o tsv)
BASE="https://management.azure.com/subscriptions/$SUB/providers"
errors=$(mktemp)
trap 'rm -f "$errors"' EXIT

if [[ -n ${1:-} ]]; then
  # An alert only sends an email. It does not stop anything.
  if az rest --method put --url "$BASE/Microsoft.Consumption/budgets/krikbuzz?api-version=2023-11-01" --output none --body "{
    \"properties\": {
      \"category\": \"Cost\", \"amount\": 30, \"timeGrain\": \"Monthly\",
      \"timePeriod\": {\"startDate\": \"$(date -u +%Y-%m-01)T00:00:00Z\"},
      \"notifications\": {
        \"half\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 50, \"contactEmails\": [\"$1\"]},
        \"full\": {\"enabled\": true, \"operator\": \"GreaterThan\", \"threshold\": 100, \"contactEmails\": [\"$1\"]}
      }
    }
  }"; then
    echo "Alert set: $1 gets an email at 15 and again at 30 in one month."
  else
    echo "The alert was NOT set. The error is above."
  fi
fi

# Azure allows only a few cost requests a minute, so wait and try again when it says 429.
for try in {1..5}; do
  if rows=$(az rest --method post --url "$BASE/Microsoft.CostManagement/query?api-version=2023-11-01" --body '{
    "type": "ActualCost", "timeframe": "MonthToDate",
    "dataset": {
      "granularity": "None",
      "aggregation": {"cost": {"name": "Cost", "function": "Sum"}},
      "grouping": [{"type": "Dimension", "name": "ServiceName"}]
    }
  }' --query "properties.rows" -o json 2>"$errors"); then
    echo "Cost this month, by service (Azure can be up to a day behind):"
    echo "$rows"
    exit 0
  fi
  grep -qiE "429|too many requests" "$errors" || { cat "$errors" >&2; exit 1; }
  echo "Azure is busy (try $try of 5). Waiting 30 seconds..."
  sleep 30
done
echo "Azure is still busy. See your credit here instead: https://www.microsoftazuresponsorships.com/balance"
exit 1
