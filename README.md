# Dellivery NDR Rescue

An NDR agent and operations console for failed deliveries. The Worker reads the TMS feed, opens a WhatsApp-style web conversation, confirms a structured outcome and writes it to the TMS. The repository also contains the existing Shopi storefront and merchant tools.

## Run locally

Install Node.js **22.19 or newer** and npm. PowerShell commands from the project root

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

Open [the console](http://127.0.0.1:8787/console), sign in with `CONSOLE_PASSWORD` from `.env`, and choose **Orders → Failed deliveries**. Open a shipment and select **Start the chat**, then **See it as the customer**. The chat URL contains a private capability in its fragment. Treat it as a password. The console refreshes automatically.

If `CONSOLE_PASSWORD` or `SESSION_SECRET` is blank, local credentials are generated in `.local/runtime.json`. You can instead set both in `.env`. Keep the file private. The first import may take several minutes because of the TMS rate limit. Recent failures are contacted automatically in the web channel, while older records can be contacted manually. The web channel does not send a real WhatsApp message.

The local server builds the frontend and runs the Worker and SQLite-backed Durable Objects through Wrangler. Local Worker data is stored under `.wrangler/`. Restarting preserves it.

## Environment and keys

All values are read on the backend from `.env` by `scripts/dev.mjs`. Do not use `VITE_` for secrets.

| Variable | Required | Purpose |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | For live AI | OpenRouter API key |
| `OPENROUTER_MODEL` | For live AI | Exact model ID from the OpenRouter catalog |
| `OPENROUTER_BASE_URL` | Default supplied | `https://openrouter.ai/api/v1` |
| `TMS_MODE` | Default `mock` | `sandbox` for hosted TMS, `mock` for the local simulator |
| `TMS_API_KEY` | Sandbox only | Bearer key issued by Dellivery |
| `TMS_BASE_URL` | Default supplied | Hosted sandbox URL |
| `TMS_WEBHOOK_SECRET` | Optional | Shared token for the TMS webhook. Blank disables the webhook; polling continues. |
| `CONSOLE_PASSWORD` | Recommended | Owner login, generated locally if blank |
| `SESSION_SECRET` | Recommended | Signing and encryption secret, generated locally if blank |
| `EVAL_HOOKS` | Optional | `on` enables the two evaluation endpoints locally |
| `DEMO` | Optional | `on` enables guest access, default `off` |
| `REMINDER_MINUTES` | Optional | Reminder delay, default 30 |
| `MOCK_TMS_PORT` | Optional | Local simulator port, default 8802 |

### Get an OpenRouter key

1. Sign in at [OpenRouter keys](https://openrouter.ai/settings/keys).
2. Create a key, copy it once and put it in `OPENROUTER_API_KEY` in `.env`. Set a spend limit if appropriate.
3. Choose a text model from [the model catalog](https://openrouter.ai/models). Copy its full ID into `OPENROUTER_MODEL`, for example `deepseek/deepseek-v4.1-flash` if available to your account.
4. Keep the base URL above and restart `npm run dev`. Paid models may incur OpenRouter charges. No other AI provider credentials are used.

To verify the configured model with four synthetic multilingual requests, run
`npm run check:openrouter`. This opt-in check may incur charges. It exits with
code 2 when configuration is missing and reports failures without printing keys.
The check compiles its TypeScript first and also works on Node 20.19. The full
application and test suite still require Node 22.19 or newer.

`z-ai/glm-5.3-flash` is a low-cost option for this agent. OpenRouter also lists
`z-ai/glm-5.3-flash:free`, which has separate availability and rate limits.
Run the check with your chosen model before relying on it. See the
[model page](https://openrouter.ai/z-ai/glm-5.3-flash) and
[free model limits](https://openrouter.ai/docs/faq) for current pricing.

Without an OpenRouter key and model, the NDR agent uses its deterministic language and intent rules. Ambiguous cases may go to an operator. AI-dependent shop features may return their existing fallback or be unavailable.

### Hosted TMS sandbox

The assignment sandbox is [documented at its root](https://d2fx6o52qv8n2b.cloudfront.net). To create a tenant without an existing key

```powershell
npm run tms:register
npm run dev
```

The registration command saves the key to `.env` and sets `TMS_MODE=sandbox`. It refuses to overwrite an existing key. Alternatively, POST `{"name":"ndr-rescue-local"}` to `https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants` with JSON content type and copy the returned `api_key` into `.env`. The hosted sandbox is an actual remote API with test data. Its limit is 30 requests per minute per key.

To use the simulator, set `TMS_MODE=mock`. The simulator persists writes and idempotency receipts in `.local/tms.json` and enforces a rate limit. It uses the pilot events when the local pack is present, or 2,000 synthetic events in a fresh clone. Set `MOCK_LOSE_WRITE=1` to simulate a committed write with a lost response. Stop the server before changing modes.

The raw pilot pack is excluded from the public repository. To run the 300-conversation evaluation, download the [assignment pack](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip) and extract its contents into `1797841775583-dellivery_pack_v1.1/` at the project root. Confirm that `sample_conversations.jsonl` and `ndr_events.jsonl` are directly inside that directory. Keep the pack private.

## Verify

```powershell
npm test
npm run lint
npm run typecheck
npm run build
npm run eval
```

For end-to-end checks, set `TMS_MODE=mock` in `.env`, start `npm run dev` in one terminal, then run `npm run test:e2e` in another. The checks create synthetic shipments and exercise both evaluation routes, language handling, writes, takeover, STOP, duplicate keys and errors. The script also supports `E2E_BASE`, `E2E_TMS` and `E2E_TMS_KEY` for an explicitly configured sandbox.

`npm run eval` scores the 300 provided conversations using rules and a simulated write sink. This measures agreement with the supplied gold outcomes. It does not measure live model accuracy or delivered parcels. `npm run eval:live -- http://127.0.0.1:8787` runs the separate synthetic sandbox cases and creates a new tenant.

## Evaluation API

Enable `EVAL_HOOKS=on` locally. Keep it off on public instances except during authorized evaluation.

```text
POST /api/eval/conversations
{"awb":"...","tms_api_key":"..."}
→ {"conversation_id":"...","messages":[{"text":"..."}]}

POST /api/eval/conversations/{id}/messages
{"text":"..."}
→ {"messages":[{"text":"..."}]}
```

An optional `Idempotency-Key` on a message replays its response. Reusing it with different text returns 409. TMS decisions are saved before sending and reuse their keys on retries. If the write response is missing, the client reads the shipment to reconcile the outcome. Unknown outcomes remain pending for retry or operator review.

## Requirements and design

- [Discovery note](docs/discovery.md) covers users, process, scope, risks and pilot targets.
- `src/tms.ts` handles pagination, rate limiting, retries and reconciliation.
- `src/agent.ts`, `src/understand.ts` and `src/replies.ts` implement confirmed actions in English, Hinglish, Hindi and Tamil. The agent checks pincodes against the TMS and never generates refund or discount promises.
- `src/desk.ts` stores conversations, timelines, decisions, opt-outs and reminders. It applies per-brand rules and supports human takeover.
- The console shows contacted, resolved, accepted fixes and time to resolve. It separately checks TMS shipment status for delivered and returned outcomes. Unknown or nonterminal statuses remain awaiting. The checker processes up to three shipments per five-minute window.
- AI cost uses OpenRouter-reported NDR interpretation cost, converted at an illustrative ₹90/USD. The console shows cost per accepted fix and per observed delivery. It is unavailable if a model call lacks a reported cost. It excludes infrastructure and human costs.
- Confirmed turns are journaled before TMS writes. Restart recovery reuses the same decision keys. Customer messages should include an `Idempotency-Key` when retried.

The local default supports the web channel. The existing optional WhatsApp and email integrations require their own setup and are not needed for the assignment. Browser speech requires browser support and does not place a telephone call. No deployment is performed by the commands above.

## Deployment

See [Cloudflare deployment instructions](docs/deployment.md) for the Worker, Durable Objects, KV, secrets and evaluation flag.

Vercel can host the static Vite frontend. The current backend uses Cloudflare
Durable Objects, alarms, KV and rate-limit bindings, which require Cloudflare
or a backend migration. A full Vercel deployment needs replacement persistent
storage, coordinated writes and scheduled jobs. See the deployment guide.

## Test logins

Run `npm run dev` and open `http://127.0.0.1:8787/console`.
Use `CONSOLE_PASSWORD` from your private `.env`. When blank, read
`(Get-Content .local/runtime.json | ConvertFrom-Json).password` locally.
Team login codes are created in the console. No shared production password is published.

## Feature status

| Feature | Status |
|---|---|
| TMS polling, retries, pagination and idempotent writes | Implemented |
| Four-language recovery, STOP and human takeover | Implemented |
| Pincode checks, reminders and shipment timeline | Implemented |
| Evaluation hooks and offline scoring | Implemented; hooks disabled by default in production |
| Per-brand policies and cost metrics | Implemented; cost depends on provider reporting |
| Telephone calls | Browser simulation only |

## AI usage log

- OpenRouter interprets ambiguous customer messages when configured. Personal
  details are masked before model calls. Deterministic rules provide a fallback.
- AI coding assistance was used for interface redesign, branding, troubleshooting
  and documentation. Review the source and tests before presenting the project.
- The offline evaluation uses a simulated write sink. Live model accuracy and
  actual delivery rates require separate measurement.

The exact evaluation routes are documented above. MCP tool names are defined in
`src/tools.ts` and registered in `src/mcp.ts`.
