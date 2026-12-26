/** Explicitly register the optional TMS webhook. Never print its token or URL. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const env = { ...(existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}), ...process.env };
if (!env.TMS_API_KEY || !env.TMS_WEBHOOK_URL || !env.TMS_WEBHOOK_SECRET || env.TMS_WEBHOOK_SECRET.length < 32) {
  throw new Error('Set TMS_API_KEY, TMS_WEBHOOK_URL and a TMS_WEBHOOK_SECRET of at least 32 characters.');
}
const callback = new URL(env.TMS_WEBHOOK_URL);
const base = new URL(env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net');
if (callback.protocol !== 'https:' || base.protocol !== 'https:' || callback.username || callback.password || base.username || base.password) {
  throw new Error('Use HTTPS URLs without embedded credentials.');
}
callback.searchParams.set('token', env.TMS_WEBHOOK_SECRET);
const key = createHash('sha256').update(callback.href).digest('hex');
const response = await fetch(base.href.replace(/\/$/, '') + '/v1/webhooks', {
  method: 'POST',
  headers: { Authorization: `Bearer ${env.TMS_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
  body: JSON.stringify({ url: callback.href }),
  signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`Webhook registration failed with HTTP ${response.status}.`);
console.log('Webhook registered. Keep callback URLs out of logs.');
