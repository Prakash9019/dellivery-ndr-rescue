/** Opt-in live smoke test. Four synthetic requests may incur OpenRouter charges. */
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { askModel } from '../src/llm.ts';
import { readWithLlm } from '../src/understand.ts';
import { maskForModel } from '../src/address.ts';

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
  } catch {
    console.log(`${language}: FAIL (model request or response)`);
    failed++;
  }
}
if (failed) process.exitCode = 1;
