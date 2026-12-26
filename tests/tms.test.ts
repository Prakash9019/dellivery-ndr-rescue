import { expect, test } from 'vitest';
import { deliveryOutcome, RateLimiter, TmsClient, TmsRefused, TmsUnavailable, type Write } from '../src/tms.ts';

test.each([
  ['DELIVERED', 'delivered'], ['RTO_COMPLETED', 'returned'], ['RTO_DELIVERED', 'returned'],
  ['RTO_CONFIRMED', 'pending'], ['REATTEMPT_SCHEDULED', 'pending'], ['UNKNOWN', 'pending'],
])('classifies only terminal shipment status %s', (status, outcome) => {
  expect(deliveryOutcome(status)).toBe(outcome);
});

const WRITE: Write = { id: 'decision-1', action: 'reattempt', body: { date: '2026-12-25', slot: 'morning' } };

/** A client whose fake TMS is `handler`. Waiting is instant and recorded. */
function clientFor(handler: (request: Request) => Response | Promise<Response>) {
  const waits: number[] = [];
  const client = new TmsClient('https://tms.test', 'key', {
    fetch: (async (input: string, init: RequestInit) => handler(new Request(input, init))) as typeof fetch,
    sleep: async (ms) => void waits.push(ms),
  });
  return { client, waits };
}

test('a lost response does not book twice', async () => {
  const bookings = new Set<string>();
  let calls = 0;
  const { client } = clientFor((request) => {
    bookings.add(request.headers.get('Idempotency-Key')!);
    if (++calls === 1) throw new TypeError('saved, but the response was lost');
    return Response.json({ awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: WRITE.body });
  });
  await client.write('AWB1', WRITE);
  expect(calls).toBe(2);
  expect(bookings.size).toBe(1);
});

test('an empty successful write is reconciled by reading the shipment', async () => {
  const methods: string[] = [];
  const { client } = clientFor((request) => {
    methods.push(request.method);
    return request.method === 'POST' ? new Response(null, { status: 204 }) :
      Response.json({ awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: WRITE.body });
  });
  expect((await client.write('AWB1', WRITE)).status).toBe('REATTEMPT_SCHEDULED');
  expect(methods).toEqual(['POST', 'GET']);
});

test('a lost response on every write attempt is recovered from shipment state', async () => {
  const keys: string[] = [];
  const { client } = clientFor((request) => {
    if (request.method === 'GET') return Response.json({ awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: WRITE.body });
    keys.push(request.headers.get('Idempotency-Key')!);
    throw new TypeError('connection lost');
  });
  expect((await client.write('AWB1', WRITE)).awb).toBe('AWB1');
  expect(new Set(keys)).toEqual(new Set([WRITE.id]));
});

test('unknown write outcomes are kept pending', async () => {
  const { client } = clientFor((request) => request.method === 'POST' ? new Response(null, { status: 204 }) :
    Response.json({ awb: 'AWB1', status: 'NDR' }));
  await expect(client.write('AWB1', WRITE)).rejects.toBeInstanceOf(TmsUnavailable);
});

test('server errors are retried', async () => {
  const answers = [500, 503, 200];
  const { client, waits } = clientFor(() => Response.json({ awb: 'AWB1' }, { status: answers.shift() }));
  expect(await client.shipment('AWB1')).toEqual({ awb: 'AWB1' });
  expect(waits).toHaveLength(2);
});

test('429 waits for as long as the TMS asks', async () => {
  const answers = [new Response('', { status: 429, headers: { 'Retry-After': '17' } }), Response.json({})];
  const { client, waits } = clientFor(() => answers.shift()!);
  await client.shipment('AWB1');
  expect(waits).toEqual([17_000]);
});

test('a refusal is not retried', async () => {
  let calls = 0;
  const { client } = clientFor(() => {
    calls++;
    return Response.json({ error: { code: 'NOT_SERVICEABLE' } }, { status: 422 });
  });
  await expect(client.write('AWB1', WRITE)).rejects.toMatchObject({ code: 'NOT_SERVICEABLE' } satisfies Partial<TmsRefused>);
  expect(calls).toBe(1);
});

test('it gives up after five tries', async () => {
  let calls = 0;
  const { client } = clientFor(() => {
    calls++;
    return new Response('', { status: 500 });
  });
  await expect(client.shipment('AWB1')).rejects.toBeInstanceOf(TmsUnavailable);
  expect(calls).toBe(5);
});

test('the limiter holds the 29th call until the minute is over', async () => {
  let now = 0;
  const limiter = new RateLimiter(28, 60_000, { now: () => now, sleep: async (ms) => void (now += ms) });
  for (let n = 0; n < 28; n++) await limiter.wait();
  expect(now).toBe(0);
  await limiter.wait();
  expect(now).toBe(60_000);
});

test('customers are not held up by background work', async () => {
  let now = 0;
  const limiter = new RateLimiter(28, 60_000, { now: () => now, sleep: async (ms) => void (now += ms) });
  for (let n = 0; n < 9; n++) await limiter.wait('background');
  expect(now).toBe(0);
  for (let n = 0; n < 19; n++) await limiter.wait();
  expect(now).toBe(0);
  await limiter.wait('background');
  expect(now).toBe(60_000);
});
