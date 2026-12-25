/** Create a sandbox tenant and save its key to the backend .env file. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const file = '.env';
const original = existsSync(file) ? readFileSync(file, 'utf8') : readFileSync('.env.example', 'utf8');
const current = parseEnv(original);
if (current.TMS_API_KEY) throw new Error('TMS_API_KEY is already set. Remove it first to create another tenant.');
const base = current.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';
if (new URL(base).protocol !== 'https:') throw new Error('Sandbox URL must use HTTPS');
const response = await fetch(base.replace(/\/$/, '') + '/v1/sandbox/tenants', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'ndr-rescue-local' }), signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`Tenant creation returned HTTP ${response.status}`);
const { api_key } = await response.json();
if (typeof api_key !== 'string' || !api_key) throw new Error('Sandbox returned no key');
function set(name, value, text) {
  const line = `${name}=${JSON.stringify(value)}`;
  const pattern = new RegExp('^' + name + '=.*$', 'm');
  return pattern.test(text) ? text.replace(pattern, line) : text + '\n' + line + '\n';
}
writeFileSync(file, set('TMS_MODE', 'sandbox', set('TMS_API_KEY', api_key, original)), { mode: 0o600 });
console.log('Sandbox key saved to .env. Keep this file private.');
