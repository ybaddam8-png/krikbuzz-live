# Deploy to Azure

```bash
scripts/azure-setup.sh centralindia   # once; use a region your subscription allows
scripts/azure-deploy.sh               # every time you want to ship
```

The second script first asks the real AI for 200 balls of commentary and stops if they are poor. Then it builds, deploys and watches the live site, because Azure sometimes says 502 about a deploy that does go live. It ends with `DEPLOYED` or `NOT DEPLOYED`.

Optional, once: the backup AI. Make a free key at https://console.groq.com/keys (no card), then check it and hand it to the app. The key is asked for without being shown.

```bash
source .azure.env && read -rsp 'Groq key: ' GROQ_API_KEY && echo && export GROQ_API_KEY && npx tsx scripts/check-groq.ts
az webapp config appsettings set -g krikbuzz -n "$APP" --settings GROQ_API_KEY="$GROQ_API_KEY" --output none; unset GROQ_API_KEY
```

The live site runs on Azure for Students credit: one B1 App Service and one B1ms Postgres. `scripts/azure-cost.sh <email>` sets an email alert on spending. For more than one server, set `REDIS_URL` and the balls travel through Redis (`src/redis.ts`).
