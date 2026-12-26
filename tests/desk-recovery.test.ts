import { afterEach, expect, test, vi } from 'vitest';
import type { Env } from '../src/desk.ts';

vi.mock('cloudflare:workers', () => import('./in-memory.mjs' as string));
const { Desk } = await import('../src/desk.ts');
const { memory } = await import('./in-memory.mjs' as string) as { memory: () => DurableObjectState };

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test.each(['saved', 'pending'] as const)('restarts a %s decision with the same TMS key', async (status) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T10:00:00+05:30'));
  const event = {
    ndr_id: 'N1', awb: 'A1', brand: 'Pilot', reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: '', attempt_no: 1, attempted_at: '2026-12-22T04:00:00Z',
    payment_mode: 'COD', cod_amount: 400, customer: { name: 'Test', phone: '9000000000', preferred_language: 'en' },
    address: { line1: '12 Road', city: 'Pune', pincode: '411001' }, items: [],
  };
  const keys: string[] = [];
  const bookings = new Set<string>();
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === '/v1/ndr') return Response.json({ data: [event] });
    if (url.pathname.endsWith('/reattempt')) {
      const key = new Headers(init?.headers).get('Idempotency-Key')!;
      keys.push(key); bookings.add(key);
      return Response.json({ awb: 'A1', status: 'REATTEMPT_SCHEDULED', opted_out: false });
    }
    throw new Error('Unexpected request');
  });
  const ctx = memory();
  const env = {
    TMS_BASE_URL: 'https://tms.test', REMINDER_MINUTES: '30',
    SHOP: { idFromName: () => '', get: () => ({ tell: async () => {} }) },
  } as unknown as Env;
  const desk = new Desk(ctx, env);
  await desk.setUp('desk', 'key', false);
  const chat = (await desk.start('A1', true))!;
  await desk.receive(chat.id, 'tomorrow evening');
  const internals = desk as unknown as { send: (...args: unknown[]) => Promise<unknown> };
  const send = internals.send.bind(desk);
  internals.send = async (...args) => {
    await send(...args);
    if (status === 'pending') ctx.storage.sql.exec("UPDATE decisions SET status = 'pending'");
    throw new Error('simulated process loss');
  };
  await expect(desk.receive(chat.id, 'yes', 'confirm-1')).rejects.toThrow('simulated process loss');
  const restarted = new Desk(ctx, env);
  const reply = await restarted.receive(chat.id, 'yes', 'confirm-1');
  expect(reply?.length).toBeGreaterThan(0);
  expect(await restarted.receive(chat.id, 'yes', 'confirm-1')).toEqual(reply);
  expect(bookings.size).toBe(1);
  expect(new Set(keys).size).toBe(1);
  expect(keys.length).toBe(status === 'pending' ? 2 : 1);
});

test('schedules overdue work with a valid future alarm', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  const ctx = memory();
  const env = { SHOP: { idFromName: () => "", get: () => ({ tell: async () => {} }) } } as unknown as Env;
  const desk = new Desk(ctx, env) as unknown as { wakeAt: (at: number) => Promise<void> };
  const alarm = vi.spyOn(ctx.storage, 'setAlarm');
  await desk.wakeAt(0);
  expect(alarm).toHaveBeenCalledWith(1_800_000_001_000);
});
