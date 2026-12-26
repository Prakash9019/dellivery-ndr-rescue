/** Opt-in live smoke test. Four synthetic requests may incur OpenRouter charges. */
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
// The npm command compiles these modules first so Node 20 can run the check.
import { askModel } from '../.local/smoke-build/llm.js';
import { readWithLlm } from '../.local/smoke-build/understand.js';
import { maskForModel } from '../.local/smoke-build/address.js';

const env = { ...(existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {}), ...process.env };
if (!env.OPENROUTER_API_KEY || !env.OPENROUTER_MODEL || !env.OPENROUTER_BASE_URL) {
  console.error('Set OPENROUTER_API_KEY, OPENROUTER_MODEL and OPENROUTER_BASE_URL in .env first.');
  process.exit(2);
}
const cases = [
  ['English', 'I want to pay online', 'payOnline'],
  ['Hinglish', 'online payment chahiye', 'payOnline'],
  ['Hindi', 'मुझे ऑनलाइन भुगतान करना है', 'payOnline'],
  ['Tamil', 'ஆன்லைனில் பணம் செலுத்த வேண்டும்', 'payOnline'],
];
let failed = 0;
for (const [language, text, field] of cases) {
  try {
    const { facts } = await readWithLlm((system, user) => askModel(env, system, user), maskForModel(text), 'payment', Date.now());
    const ok = facts[field] === true;
    console.log(`${language}: ${ok ? 'PASS' : 'FAIL'}`);
    if (!ok) failed++;
  } catch (error) {
    const status = error instanceof Error && /^OpenRouter returned HTTP \d+$/.test(error.message) ? error.message : 'model request or response';
    console.log(`${language}: FAIL (${status})`);
    failed++;
  }
}
if (failed) process.exitCode = 1;
