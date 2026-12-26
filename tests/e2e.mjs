/** Run against npm run dev with TMS_MODE=mock. No paid API calls are made. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';

const env = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
const base = process.env.E2E_BASE || 'http://127.0.0.1:8787';
const tms = process.env.E2E_TMS || 'http://127.0.0.1:8802';
const key = process.env.E2E_TMS_KEY || 'local-mock-key';
async function call(url, body, headers = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.status === 429 && attempt < 5) {
      await new Promise(resolve => setTimeout(resolve, Number(response.headers.get('Retry-After') || 2) * 1000));
      continue;
    }
    const data = await response.json();
    return { response, data };
  }
}
async function ok(url, body, headers) {
  const { response, data } = await call(url, body, headers);
  assert.ok(response.ok, `${url} returned ${response.status}`);
  return data;
}
const auth = { Authorization: 'Bearer ' + key };
async function start(reason, language) {
  const ndr = await ok(tms + '/v1/sandbox/ndr', { reason_code: reason, language, customer_name: 'Test Customer' }, auth);
  const chat = await ok(base + '/api/eval/conversations', { awb: ndr.awb, tms_api_key: key });
  assert.ok(chat.conversation_id && chat.messages[0]?.text);
  return { awb: ndr.awb, id: chat.conversation_id };
}
const message = (id, text, requestKey) => ok(base + `/api/eval/conversations/${id}/messages`, { text }, requestKey ? { 'Idempotency-Key': requestKey } : {});
const shipment = awb => ok(tms + '/v1/shipments/' + awb, undefined, auth);
function nextDay() {
  const day = new Date(Date.now() + 330 * 60000).getUTCDay();
  return day === 6 ? 'day after tomorrow' : 'tomorrow';
}
let passed = 0;
async function check(name, run) { await run(); passed++; console.log('PASS', name); }

await check('English reschedule and duplicate request', async () => {
  const { id, awb } = await start('CUSTOMER_NOT_REACHABLE', 'en');
  await message(id, nextDay() + ' evening');
  const requestKey = randomUUID();
  const first = await message(id, 'yes', requestKey);
  assert.deepEqual(await message(id, 'yes', requestKey), first);
  assert.equal((await call(base + `/api/eval/conversations/${id}/messages`, { text: 'no' }, { 'Idempotency-Key': requestKey })).response.status, 409);
  const s = await shipment(awb);
  assert.equal(s.next_attempt.slot, 'evening');
  assert.equal(s.timeline.filter(e => e.event === 'REATTEMPT_SCHEDULED').length, 1);
});
await check('Hinglish reschedule', async () => {
  const { id, awb } = await start('FUTURE_DELIVERY_REQUESTED', 'hinglish');
  const day = nextDay() === 'tomorrow' ? 'kal' : 'parso';
  await message(id, day + ' subah bhej do'); await message(id, 'haan');
  assert.equal((await shipment(awb)).next_attempt.slot, 'morning');
});
await check('Hindi cancellation', async () => {
  const { id, awb } = await start('CUSTOMER_REFUSED', 'hi');
  await message(id, 'मुझे नहीं चाहिए, वापस ले जाओ'); await message(id, 'हाँ');
  assert.match((await shipment(awb)).status, /RTO/);
});
await check('Tamil prepaid', async () => {
  const { id, awb } = await start('COD_NOT_READY', 'ta');
  await message(id, 'ஆன்லைனில் பணம் செலுத்தலாம்'); await message(id, 'ஆம்');
  assert.match((await shipment(awb)).payment_mode, /PREPAID/);
});
await check('Address rejects an unserviceable pincode', async () => {
  const { id, awb } = await start('ADDRESS_ISSUE', 'en');
  await message(id, 'Flat 12, Rose Apartments, near City Hospital, 790001');
  await message(id, 'yes');
  assert.notEqual((await shipment(awb)).address.pincode, '790001');
  await message(id, '560038'); await message(id, 'yes');
  assert.equal((await shipment(awb)).address.pincode, '560038');
});
await check('STOP prevents further replies', async () => {
  const { id, awb } = await start('CUSTOMER_NOT_REACHABLE', 'en');
  await message(id, 'STOP');
  assert.equal((await shipment(awb)).opted_out, true);
  assert.deepEqual((await message(id, 'hello')).messages, []);
});
await check('Human takeover and release', async () => {
  const { id } = await start('CUSTOMER_NOT_REACHABLE', 'en');
  const password = env.CONSOLE_PASSWORD || JSON.parse(readFileSync('.local/runtime.json', 'utf8')).password;
  const login = await call(base + '/api/login', { password });
  assert.ok(login.response.ok);
  const cookie = login.response.headers.get('set-cookie').split(';')[0];
  const headers = { Cookie: cookie };
  await ok(base + `/api/ops/conversations/${id}/takeover`, {}, headers);
  assert.deepEqual((await message(id, 'hello')).messages, []);
  await ok(base + `/api/ops/conversations/${id}/messages`, { text: 'Our team is here.' }, headers);
  await ok(base + `/api/ops/conversations/${id}/release`, {}, headers);
  assert.ok((await message(id, 'hello')).messages.length);
});
await check('Invalid requests fail cleanly', async () => {
  assert.equal((await call(base + '/api/eval/conversations', {})).response.status, 400);
  assert.equal((await call(base + '/api/eval/conversations/missing/messages', { text: '' })).response.status, 400);
});
console.log(`${passed} end-to-end checks passed`);
