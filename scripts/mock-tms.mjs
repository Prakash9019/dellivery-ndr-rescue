/** Local-only TMS simulator. State and idempotency receipts survive restarts. */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const reasons = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const names = ['Asha Rao', 'Kabir Shah', 'Meera Nair', 'Rohan Das', 'Tara Iyer'];
const places = [['Mumbai', '400013'], ['Delhi', '110016'], ['Chennai', '600017'], ['Bengaluru', '560038']];
const seedFile = new URL('../1797841775583-dellivery_pack_v1.1/ndr_events.jsonl', import.meta.url);
// The assignment pack stays local. A fresh clone works with synthetic data.
const events = existsSync(seedFile)
  ? readFileSync(seedFile, 'utf8').trim().split(/\r?\n/).map(JSON.parse)
  : Array.from({ length: 2000 }, (_, i) => {
    const [city, pincode] = places[i % places.length];
    return {
      ndr_id: 'NDRDEMO' + i, awb: 'DLVDEMO' + i, brand: ['Pilot A', 'Pilot B'][i % 2],
      reason_code: reasons[i % reasons.length], courier_remark: 'Delivery failed',
      attempt_no: 1, attempted_at: new Date(Date.now() - (2000 - i) * 60000).toISOString(),
      payment_mode: 'COD', cod_amount: 499,
      customer: { name: 'Demo Customer ' + i, phone: String(9000000000 + i), preferred_language: ['en', 'hinglish', 'hi', 'ta'][i % 4] },
      address: { line1: '12 Station Road', landmark: 'Post office', city, pincode },
      items: [{ sku: 'DEMO', name: 'Kurta', qty: 1 }],
    };
  });
const localKey = 'local-mock-key';
const file = resolve(process.env.MOCK_TMS_FILE ?? '.local/tms.json');
const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { tenants: {} };

function persist() {
  mkdirSync(resolve(file, '..'), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
function tenant() { return { events: structuredClone(events), shipments: {}, receipts: {}, calls: [] }; }
state.tenants[localKey] ??= tenant();
function shipment(t, awb) {
  const event = t.events.find(e => e.awb === awb);
  if (!event) return null;
  return t.shipments[awb] ??= {
    awb, brand: event.brand, status: 'NDR', payment_mode: event.payment_mode,
    address: { ...event.address }, next_attempt: null, opted_out: false,
    timeline: [{ at: event.attempted_at, event: 'DELIVERY_FAILED', detail: event.reason_code }],
  };
}
function today() { return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }

export function createMockTms() {
  return createServer(async (req, res) => {
    const reply = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(JSON.stringify(data));
    };
    const fail = (status, code) => reply(status, { error: { code } });
    try {
      const url = new URL(req.url, 'http://localhost');
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 32000) return fail(413, 'TOO_LARGE');
      }
      let body;
      try { body = raw ? JSON.parse(raw) : {}; } catch { return fail(400, 'BAD_JSON'); }
      const parts = url.pathname.split('/').filter(Boolean);
      if (!parts.length) return reply(200, { service: 'Local mock TMS', limits: '30/min per key' });
      if (req.method === 'POST' && url.pathname === '/v1/sandbox/tenants') {
        const key = randomUUID();
        state.tenants[key] = tenant(); persist();
        return reply(201, { tenant_id: key, api_key: key, ndr_events: events.length });
      }
      const key = req.headers.authorization?.replace(/^Bearer /, '');
      const t = state.tenants[key];
      if (!t) return fail(401, 'UNAUTHORIZED');
      const now = Date.now();
      t.calls = t.calls.filter(at => now - at < 60000);
      if (t.calls.length >= 30) return reply(429, { error: { code: 'RATE_LIMIT' } }, { 'Retry-After': String(Math.ceil((60000 - (now - t.calls[0])) / 1000)) });
      t.calls.push(now);
      if (req.method === 'GET' && url.pathname === '/v1/ndr') {
        const awb = url.searchParams.get('awb');
        const all = awb ? t.events.filter(e => e.awb === awb) : t.events;
        const page = Number(url.searchParams.get('page') ?? 1);
        const size = Number(url.searchParams.get('per_page') ?? 50);
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(size) || size < 1 || size > 100) return fail(400, 'BAD_PAGE');
        return reply(200, { data: all.slice((page - 1) * size, page * size), total: all.length, next_page: page * size < all.length ? page + 1 : null });
      }
      if (req.method === 'GET' && parts[1] === 'pincodes') {
        return reply(200, { valid: /^[1-9]\d{5}$/.test(parts[2]), serviceable: !parts[2]?.startsWith('79') });
      }
      if (req.method === 'POST' && url.pathname === '/v1/sandbox/ndr') {
        const n = t.events.length, [city, pincode] = places[n % places.length];
        const event = {
          ndr_id: 'NDRLOCAL' + randomUUID(), awb: 'DLVLOCAL' + randomUUID(), brand: 'Pilot',
          reason_code: body.reason_code ?? reasons[n % reasons.length], courier_remark: 'Delivery failed',
          attempt_no: 1, attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 499,
          customer: { name: body.customer_name ?? names[n % names.length], phone: '9000000000', preferred_language: body.language ?? 'en' },
          address: { line1: '12 Station Road', landmark: 'Post office', city, pincode },
          items: [{ sku: 'LOCAL', name: 'Kurta', qty: 1 }],
        };
        t.events.push(event); persist(); return reply(201, event);
      }
      if (parts[1] === 'shipments' && parts[2]) {
        const s = shipment(t, parts[2]);
        if (!s) return fail(404, 'NOT_FOUND');
        if (req.method === 'GET' && !parts[3]) return reply(200, s);
        if (req.method !== 'POST') return fail(405, 'METHOD');
        const id = req.headers['idempotency-key'];
        if (!id) return fail(400, 'IDEMPOTENCY_REQUIRED');
        const fingerprint = JSON.stringify([parts[2], parts[3], body]);
        if (t.receipts[id]) {
          if (t.receipts[id].fingerprint !== fingerprint) return fail(409, 'KEY_REUSED');
          return reply(200, t.receipts[id].result);
        }
        const action = parts[3];
        const labels = { reattempt: 'REATTEMPT_SCHEDULED', address: 'ADDRESS_UPDATED', 'payment-mode': 'SWITCHED_TO_PREPAID', rto: 'RTO_CONFIRMED', 'opt-out': 'CUSTOMER_OPTED_OUT' };
        if (!labels[action]) return fail(404, 'NOT_FOUND');
        if (action === 'reattempt') {
          const date = new Date(body.date + 'T12:00:00Z');
          const max = new Date(Date.parse(today()) + 3 * 86400000).toISOString().slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? '') || !Number.isFinite(date.getTime()) || body.date < today() || body.date > max || date.getUTCDay() === 0 || !['morning','afternoon','evening'].includes(body.slot)) return fail(422, 'DATE_OR_SLOT');
          s.next_attempt = { date: body.date, slot: body.slot }; s.status = 'REATTEMPT_SCHEDULED';
        }
        if (action === 'address') {
          if (!body.line1 || !body.city || !/^[1-9]\d{5}$/.test(body.pincode ?? '') || body.pincode.startsWith('79')) return fail(422, 'NOT_SERVICEABLE');
          s.address = { ...body }; s.status = 'ADDRESS_UPDATED';
        }
        if (action === 'payment-mode') {
          if (body.mode !== 'prepaid') return fail(422, 'BAD_MODE');
          s.payment_mode = 'PREPAID'; s.payment_link = 'https://example.invalid/local-payment'; 
        }
        if (action === 'rto') { s.status = 'RTO_CONFIRMED'; s.next_attempt = null; }
        if (action === 'opt-out') s.opted_out = true;
        s.timeline.push({ at: new Date().toISOString(), event: labels[action], detail: action });
        const result = structuredClone(s);
        t.receipts[id] = { fingerprint, result }; persist();
        // Optional fault injection for testing a committed write with a lost response.
        if (process.env.MOCK_LOSE_WRITE === '1') return req.socket.destroy();
        return reply(200, result);
      }
      return fail(404, 'NOT_FOUND');
    } catch { if (!res.headersSent) reply(500, { error: { code: 'INTERNAL' } }); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.MOCK_TMS_PORT ?? 8802);
  createMockTms().listen(port, '127.0.0.1', () => console.log(`Local mock TMS listening on 127.0.0.1:${port}`));
}
