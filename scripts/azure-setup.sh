#!/usr/bin/env bash
# Create the Azure resources once. Usage: scripts/azure-setup.sh <region>
set -euo pipefail
REGION=${1:?Usage: scripts/azure-setup.sh <region>, for example centralindia}
GROUP=krikbuzz
SETTINGS=.azure.env # passwords live here and git ignores it

# Reuse names and passwords if an earlier run stopped halfway.
if [[ ! -f $SETTINGS ]]; then
  suffix=$(openssl rand -hex 3)
  (umask 077; cat > "$SETTINGS" <<EOF
APP=krikbuzz-live-$suffix
DB_SERVER=krikbuzz-db-$suffix
DB_PASSWORD=Kb1$(openssl rand -hex 16)
JWT_SECRET=$(openssl rand -hex 32)
ADMIN_PASSWORD=admin-$(openssl rand -hex 6)
EOF
  )
fi
source "$SETTINGS"

for provider in Microsoft.Web Microsoft.DBforPostgreSQL; do
  az provider register --namespace "$provider" --wait
done
az group create --name $GROUP --location "$REGION" --output none

echo "Creating Postgres. This takes several minutes."
if ! az postgres flexible-server show -g $GROUP -n "$DB_SERVER" --output none 2>/dev/null; then
  # 0.0.0.0 means "only from inside Azure". The database still needs the password.
  az postgres flexible-server create -g $GROUP -n "$DB_SERVER" --location "$REGION" \
    --tier Burstable --sku-name Standard_B1ms --storage-size 32 --version 16 \
    --admin-user krikbuzz --admin-password "$DB_PASSWORD" --public-access 0.0.0.0 --yes --output none
fi
az postgres flexible-server db create -g $GROUP -s "$DB_SERVER" -n krikbuzz --output none

echo "Creating the web app."
az appservice plan create -g $GROUP -n krikbuzz-plan --location "$REGION" --is-linux --sku B1 --output none
az webapp create -g $GROUP -p krikbuzz-plan -n "$APP" --runtime "NODE:22-lts" --output none
az webapp config set -g $GROUP -n "$APP" --always-on true --web-sockets-enabled true \
  --startup-file "node dist/index.js" --output none
az webapp update -g $GROUP -n "$APP" --https-only true --output none
az webapp config appsettings set -g $GROUP -n "$APP" --output none --settings \
  DATABASE_URL="postgres://krikbuzz:$DB_PASSWORD@$DB_SERVER.postgres.database.azure.com:5432/krikbuzz?sslmode=verify-full" \
  JWT_SECRET="$JWT_SECRET" \
  ADMIN_EMAIL=admin@krikbuzz.test ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  FAN_EMAIL=fan@krikbuzz.test FAN_PASSWORD=fan-demo-2026 DEMO_ADMIN_PASSWORD=admin-demo-2026 # both are public, see the README
echo "Done. Now run: scripts/azure-deploy.sh"
