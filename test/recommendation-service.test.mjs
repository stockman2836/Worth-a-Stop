import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecommendationService } from '../src/recommendation-service.mjs';

test('cold requests fall back immediately while a single background warm-up owns initialization', async () => {
  let finish, warms = 0, calls = 0;
  const service = createRecommendationService({ warm: () => { warms++; return new Promise(resolve => { finish = resolve; }); },
    recommend: async () => { calls++; return { status: 'ok', selections: [{ id: 'known', preferredTime: 'any' }] }; } });
  assert.equal((await service.select({ city: 1 })).reason, 'warming');
  assert.equal((await service.select({ city: 2 })).reason, 'warming');
  assert.equal(warms, 1); assert.equal(calls, 0);
  finish(true); await service.prewarm();
  assert.equal((await service.select({ city: 1 })).status, 'ok');
  service.close();
});

test('catalogue changes invalidate the bounded cache and concurrent inference never queues a user', async () => {
  let calls = 0, release, clock = 0;
  const service = createRecommendationService({ now: () => clock, warm: async () => true,
    recommend: () => { calls++; return new Promise(resolve => { release = () => resolve({ status: 'ok', selections: [] }); }); } });
  await service.prewarm();
  const active = service.select({ city: 1, hours: 'old' });
  assert.equal((await service.select({ city: 2 })).reason, 'busy');
  release(); await active;
  await service.select({ city: 1, hours: 'old' }); assert.equal(calls, 1);
  const updated = service.select({ city: 1, hours: 'new' }); release(); await updated; assert.equal(calls, 2);
  clock += 5 * 60000 + 1;
  const expired = service.select({ city: 1, hours: 'new' }); release(); await expired; assert.equal(calls, 3);
  service.close();
});

test('cancelled work cannot be cached, and unavailable models enter cooldown without repeated warm-ups', async () => {
  let warms = 0, calls = 0, clock = 0;
  const service = createRecommendationService({ now: () => clock, warm: async () => { warms++; return true; }, recommend: async (input, { signal }) => {
    calls++;
    if (input.cancel) { await new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })); }
    return { status: 'unavailable', reason: 'timeout', selections: [] };
  } });
  await service.prewarm();
  const controller = new AbortController(), pending = service.select({ cancel: true }, { signal: controller.signal });
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' });
  assert.equal((await service.select({})).status, 'unavailable');
  await service.select({}); assert.equal(warms, 1); assert.equal(calls, 2);
  clock += 30001; await service.prewarm(); assert.equal(warms, 2);
  service.close();
});
