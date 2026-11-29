import test from 'node:test';
import assert from 'node:assert/strict';
import { localModelConfig, recommendCandidates } from '../src/local-model.mjs';
import { itineraryStop } from '../src/itinerary.mjs';

const place = i => ({ name: 'Lookout ' + i, names: { ru: 'Обзорная площадка ' + i }, category: 'viewpoint',
  url: 'https://www.openstreetmap.org/node/' + i, latitude: 47.5, longitude: 19 + i / 1000, hours: '24/7' });
const input = { city: { name: 'Test city', timezone: 'Europe/Budapest' }, day: '2030-06-10', startTime: '09:00', endTime: '17:00',
  language: 'ru', interests: ['architecture'], places: [place(1), place(2)], events: [] };
const answer = selections => Response.json({ done: true, done_reason: 'stop', message: { content: JSON.stringify({ selections }) } });

test('local recommendation requests are bounded and map opaque IDs back to original source identities', async () => {
  const data = structuredClone(input); data.places.push(data.places[0], { name: 'Missing location', url: 'https://example.com/missing' });
  const original = structuredClone(data);
  const result = await recommendCandidates(data, { fetchResponse: async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11435/api/chat');
    assert.equal(options.redirect, 'error');
    const request = JSON.parse(options.body), catalogue = JSON.parse(request.messages[1].content);
    assert.equal(request.stream, false); assert.equal(request.think, false);
    assert.equal(catalogue.candidates.length, 2);
    assert.equal(catalogue.candidates[0].name, 'Обзорная площадка 1');
    assert.equal('url' in catalogue.candidates[0], false);
    assert.deepEqual(request.format.properties.selections.items.properties.id.enum, ['c1', 'c2']);
    return answer([{ id: 'c2', preferredTime: 'any' }]);
  } });
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.selections, [{ id: itineraryStop(place(2), 'place').id, preferredTime: 'any' }]);
  assert.deepEqual(data, original);
});

test('unknown IDs, duplicates, invented fields and incomplete outputs cannot become recommendations', async () => {
  for (const selections of [
    [{ id: 'invented', preferredTime: 'any' }],
    [{ id: 'c1', preferredTime: 'any' }, { id: 'c1', preferredTime: 'evening' }],
    [{ id: 'c1', preferredTime: 'any', hours: 'invented' }],
    [{ id: 'c1', preferredTime: 'midnight' }],
  ]) {
    const result = await recommendCandidates(input, { fetchResponse: async () => answer(selections) });
    assert.equal(result.status, 'unavailable'); assert.deepEqual(result.selections, []);
  }
  for (const response of [
    { done: false, message: { content: '{"selections":[]}' } },
    { done: true, done_reason: 'length', message: { content: '{"selections":[]}' } },
    { done: true, message: { content: '{not json}' } },
  ]) assert.equal((await recommendCandidates(input, { fetchResponse: async () => Response.json(response) })).status, 'unavailable');
});

test('model outages and oversized output fall back, while explicit caller cancellation propagates', async () => {
  assert.equal((await recommendCandidates(input, { fetchResponse: async () => new Response(null, { status: 503 }) })).status, 'unavailable');
  assert.equal((await recommendCandidates(input, { fetchResponse: async () => new Response('x'.repeat(33000)) })).status, 'unavailable');
  const controller = new AbortController(); controller.abort();
  await assert.rejects(recommendCandidates(input, { signal: controller.signal }), { name: 'AbortError' });
  const result = await recommendCandidates(input, { timeoutMs: 5, fetchResponse: (url, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 100);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  }) });
  assert.equal(result.reason, 'timeout');
});

test('catalogues are limited and empty catalogues never call the model', async () => {
  const result = await recommendCandidates({ ...input, places: [] }, { fetchResponse: () => { throw Error('Must not call'); } });
  assert.equal(result.status, 'empty');
  await recommendCandidates({ ...input, places: Array.from({ length: 100 }, (_, i) => place(i)) }, { fetchResponse: async (url, options) => {
    assert.equal(JSON.parse(JSON.parse(options.body).messages[1].content).candidates.length, 24);
    return answer([]);
  } });
});

test('a response that outlives the wall-clock deadline is rejected even before the abort callback runs', async () => {
  const result = await recommendCandidates(input, { timeoutMs: 2, fetchResponse: async () => {
    const until = performance.now() + 10;
    while (performance.now() < until) { /* Simulate a temporarily blocked event loop. */ }
    return answer([]);
  } });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.reason, 'timeout');
});

test('eligible dated events keep catalogue space while cancelled, undated and out-of-window events are excluded', async () => {
  const event = { title: 'Published session', url: 'https://example.com/session', location: { latitude: 47.5, longitude: 19 },
    start: Date.parse('2030-06-10T10:00:00+02:00'), end: Date.parse('2030-06-10T11:00:00+02:00') };
  const result = await recommendCandidates({ ...input, places: Array.from({ length: 100 }, (_, i) => place(i)),
    events: [event, { ...event, url: 'https://example.com/cancelled', status: 6 },
      { ...event, url: 'https://example.com/unknown', end: null }, { ...event, url: 'https://example.com/late', end: Date.parse('2030-06-11T11:00:00+02:00') }] }, {
    fetchResponse: async (url, options) => {
      const catalogue = JSON.parse(JSON.parse(options.body).messages[1].content).candidates;
      assert.equal(catalogue.length, 24);
      assert.equal(catalogue.filter(item => item.type === 'event').length, 1);
      assert.equal(catalogue[0].name, 'Published session');
      return answer([{ id: catalogue[0].id, preferredTime: 'any' }]);
    },
  });
  assert.equal(result.status, 'ok');
  assert.equal(result.selections[0].id, itineraryStop(event, 'event').id);
});

test('the local provider rejects remote, credentialed and cloud configurations', () => {
  for (const url of ['https://api.example.com', 'http://127.0.0.1:11435/other', 'http://user:pass@localhost', 'http://localhost/?x=1']) {
    assert.throws(() => localModelConfig({ LOCAL_AI_URL: url }));
  }
  assert.throws(() => localModelConfig({ LOCAL_AI_MODEL: 'model:cloud' }));
  assert.equal(localModelConfig({}).model, 'qwen3:4b');
});
