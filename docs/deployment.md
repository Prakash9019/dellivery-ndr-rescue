# Deploy to Cloudflare Workers

## Vercel alternative

Vercel can serve the static Vite build using `npm run build` and output directory
`dist`. This project’s API also needs Durable Objects, SQLite storage, alarms,
KV, OAuth and rate-limit bindings. Vercel Functions have no direct Durable Objects
equivalent. Deploying the repository to Vercel alone will leave the API
nonfunctional.

For a split deployment, keep the Worker on Cloudflare and configure a
same-origin reverse proxy for the API and authentication routes. Verify cookie
domains, redirects, chat links and OAuth issuer URLs with the final domain.
For a Vercel-only backend, migrate storage, per-shipment coordination, durable
jobs and authentication first. See [Vercel’s migration guide](https://vercel.com/kb/guide/migrate-a-tanstack-start-app-from-cloudflare-to-vercel).

The application needs a Worker with static assets, SQLite Durable Objects, a KV namespace and a rate-limit binding. Use the Cloudflare dashboard at https://dash.cloudflare.com/ to create or select an account and enable Workers. The instructions below deploy the web-chat and ops-console version. They do not configure the optional WhatsApp Worker.

## 1. Prepare

Install Node.js 22.19 or newer. From the repository root run

```powershell
npm ci
npm run typecheck
npm test
npm run build
npx wrangler login
npx wrangler kv namespace create OAUTH_KV --no-update-config
```

Copy the namespace ID printed by Wrangler into `wrangler.production.jsonc` in place of `REPLACE_WITH_KV_NAMESPACE_ID`. Choose a unique Worker name if `dellivery-ndr-rescue` is already in use. The rate-limit namespace ID must be unique within your account for this limiter.

## 2. Set secrets

Create a private file named `.env.production` in the project root. This filename is ignored by Git. Enter the following values in your editor

```dotenv
TMS_API_KEY=your_dellivery_sandbox_key
CONSOLE_PASSWORD=your_long_unique_password
SESSION_SECRET=your_random_32_byte_or_longer_secret
OPENROUTER_API_KEY=your_openrouter_key
OPENROUTER_MODEL=your_openrouter_model_id
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
```

Get the TMS key by running `npm run tms:register` locally if you do not already have one. That command writes to `.env`, so copy only the TMS key into the production file. Obtain an OpenRouter key at https://openrouter.ai/settings/keys and select a model at https://openrouter.ai/models. Generate a session secret with

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Use a sandbox key for evaluation. A production TMS requires a separately authorized endpoint and credentials. Do not commit the secrets file.

### Optional webhook

Polling works without a webhook. To enable one, generate a second random secret
with the session-secret command above and add it as `TMS_WEBHOOK_SECRET` to
`.env.production`. After deploying, put the same secret, the sandbox key and
`TMS_WEBHOOK_URL=https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/api/webhooks/tms`
in your private local `.env`, then run

```powershell
npm run tms:webhook
```

The sandbox registration API accepts a URL, so the callback includes the token
in its query string. Configure edge and access logs to exclude query strings
before enabling this option. Prefer polling if you cannot guarantee that.
The endpoint also accepts `X-TMS-Webhook-Token` for providers supporting headers.

## 3. Deploy when ready

```powershell
npm run build
npx wrangler deploy -c wrangler.production.jsonc --secrets-file .env.production
```

Wrangler prints the Worker URL. Open `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/console` and log in with `CONSOLE_PASSWORD`. The first TMS import can take several minutes. Use the Cloudflare dashboard's Workers & Pages logs to inspect errors.

The evaluation routes are disabled in the production configuration. If an authorized evaluator needs them, temporarily set `EVAL_HOOKS` to `on` in the production config and redeploy, then set it back to `off` after evaluation. These routes accept a caller-supplied TMS key. Restrict access during testing.

## 4. Verify

Open **Orders → Failed deliveries**, start a chat, confirm a new slot and inspect its timeline. Test human takeover and STOP with synthetic sandbox shipments. Confirm the TMS record separately. The console checks downstream TMS status for terminal outcomes when available. Unknown statuses remain awaiting.

Cloudflare documentation

- [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/)
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Static assets](https://developers.cloudflare.com/workers/static-assets/binding/)
