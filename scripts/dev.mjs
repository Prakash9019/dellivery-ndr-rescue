/** Start the Worker and, when no sandbox key is configured, the local TMS. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createMockTms } from './mock-tms.mjs';

mkdirSync('.local', { recursive: true });
const fileEnv = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
const env = { ...fileEnv, ...process.env };
const runtimeFile = '.local/runtime.json';
const runtime = existsSync(runtimeFile) ? JSON.parse(readFileSync(runtimeFile, 'utf8')) : {
  password: randomBytes(18).toString('base64url'), secret: randomBytes(32).toString('base64url'),
};
writeFileSync(runtimeFile, JSON.stringify(runtime, null, 2), { mode: 0o600 });
const mock = env.TMS_MODE === 'mock' || (!env.TMS_API_KEY && env.TMS_MODE !== 'sandbox');
if (!mock && !env.TMS_API_KEY) throw new Error('TMS_MODE=sandbox requires TMS_API_KEY');
const port = Number(env.MOCK_TMS_PORT || 8802);
const vars = {
  TMS_BASE_URL: mock ? `http://127.0.0.1:${port}` : env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net',
  TMS_API_KEY: mock ? 'local-mock-key' : env.TMS_API_KEY,
  CONSOLE_PASSWORD: env.CONSOLE_PASSWORD || runtime.password,
  SESSION_SECRET: env.SESSION_SECRET || runtime.secret,
  OPENROUTER_API_KEY: env.OPENROUTER_API_KEY || '',
  OPENROUTER_MODEL: env.OPENROUTER_MODEL || '',
  OPENROUTER_BASE_URL: env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  TMS_WEBHOOK_SECRET: env.TMS_WEBHOOK_SECRET || '',
  EVAL_HOOKS: env.EVAL_HOOKS || 'on',
  DEMO: env.DEMO || 'off',
  REMINDER_MINUTES: env.REMINDER_MINUTES || '30',
};
// Wrangler receives only the selected backend variables. Never put them in Vite.
writeFileSync('.local/worker.env', Object.entries(vars).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n') + '\n', { mode: 0o600 });
let server;
if (mock) {
  server = createMockTms();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
}
console.log(`TMS: ${mock ? 'LOCAL MOCK' : 'hosted sandbox'}; console password: ${env.CONSOLE_PASSWORD ? 'from .env' : 'in .local/runtime.json'}`);
const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '-c', 'wrangler.local.jsonc', '--env-file', '.local/worker.env', '--ip', '127.0.0.1', ...process.argv.slice(2)], { stdio: 'inherit' });
const stop = () => { child.kill(); server?.close(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', code => { server?.close(); process.exitCode = code ?? 1; });
