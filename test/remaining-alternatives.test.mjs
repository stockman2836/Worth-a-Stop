import test from 'node:test';
import assert from 'node:assert/strict';
import { replanRemainingDay } from '../src/remaining-day.mjs';
import { findRemainingAlternatives, nextOmittedPlace } from '../src/remaining-alternatives.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { localInstant } from '../src/opening-hours.mjs';
import { arrivalTimes } from '../src/arrival-times.mjs';
import { withTripEndpoints } from '../src/return-trip.mjs';
import { plannedPause } from '../src/planned-pause.mjs';

const day = '2026-11-28', timeZone = 'Europe/Budapest', origin = { latitude: 47.5, longitude: 19 };
const raw = (id, category = 'park', hours = '24/7') => ({ name: 'Place ' + id, names: {}, category, hours, km: .1,
  latitude: 47.5, longitude: 19 + id / 10000, url: 'https://www.openstreetmap.org/node/' + id });
const stop = (id, hours = '24/7', more = {}) => ({ ...itineraryStop(raw(id, 'viewpoint', hours), 'place'), duration: 20, ...more });
const route = async url => {
  const p = new URL(url, 'https://app.example').searchParams;
  return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString',
    coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
};
async function base(extra = {}) {
  return replanRemainingDay({ day, startTime: '09:00', endTime: '16:00', origin, returnTrip: { point: origin, bufferMinutes: 15 },
    stops: [stop(1, 'off'), stop(2, '24/7', { required: true }), stop(3, '24/7', { completed: true })], ...extra },
  { time: '11:00', point: origin }, { timeZone }, { fetchResponse: route });
}
const source = places => async url => String(url).startsWith('/api/places?') ? Response.json(places) : route(url);

test('adds a real source option and recalculates the full proposal without mutating its base', async () => {
  const plan = await base(), original = structuredClone(plan);
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  assert.equal(result.state, 'ready'); assert.equal(result.options.length, 1);
  const option = result.options[0];
  assert.equal(option.stop.url, raw(10).url); assert.equal(option.stop.duration, 35);
  assert.equal(option.plan.stops.length, plan.stops.length + 1);
  assert.deepEqual(plan, original);
  assert.deepEqual(option.plan.completed, plan.completed); assert.deepEqual(option.plan.removed, plan.removed);
  assert.equal(option.plan.replacements[0].removedId, plan.removed[0].id);
  assert(option.plan.stops.some(stop => stop.required));
  assert.deepEqual(option.plan.resume, plan.resume);
  const times = arrivalTimes(withTripEndpoints(option.plan.stops, origin, plan.resume.returnTrip, { deadline: plan.returnTrip.deadline }), option.plan.legs, plan.start);
  assert(times.every(time => !time.reason && !time.late));
  assert.equal(times.at(-1).departure, option.plan.finish);
  assert.equal(option.walkingDifference, option.plan.walkingMinutes - plan.walkingMinutes);
});

test('excludes visited, omitted and already chosen places, merging repeated source records', async () => {
  const plan = await base();
  const duplicate = { ...raw(10), url: raw(11).url };
  const result = await findRemainingAlternatives(plan, { timeZone, savedStops: [stop(4)] }, {
    fetchResponse: source([raw(1), raw(2), raw(3), raw(4), raw(10), duplicate]),
  });
  assert.deepEqual(result.options.map(option => option.stop.title), ['Place 10']);
});

test('prioritizes interests among feasible choices and labels unknown hours explicitly', async () => {
  const result = await findRemainingAlternatives(await base(), { timeZone, interests: ['nature'], pace: 'relaxed' },
    { fetchResponse: source([raw(10, 'museum'), raw(11, 'park'), raw(12, 'garden', null), raw(13, 'park', 'off')]) });
  assert.equal(result.options[0].stop.title, 'Place 11');
  assert.deepEqual(result.options[0].interests, ['nature']); assert.equal(result.options[0].stop.duration, 45);
  assert.equal(result.options.find(option => option.stop.title === 'Place 12').hours, 'unknown');
  assert(!result.options.some(option => option.stop.title === 'Place 13'));
});

test('checks later pinned opening hours rather than just the new place', async () => {
  const plan = await base({ stops: [stop(1, 'off'), stop(2, '11:00-11:30', { required: true })] });
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  assert.equal(result.options.length, 1);
  const revised = result.options[0].plan;
  assert(revised.stops.findIndex(stop => stop.required) < revised.stops.findIndex(stop => stop.title === 'Place 10'));
  assert(revised.entries.every(entry => entry.hours === 'fits'));
});

test('rejects detours consuming the return buffer or an individual walking limit', async () => {
  const plan = await base({ endTime: '11:45' });
  const late = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  assert.equal(late.state, 'no-fit'); assert.deepEqual(late.options, []);
  const long = await findRemainingAlternatives(await base(), { timeZone }, { fetchResponse: async url => String(url).startsWith('/api/places?')
    ? Response.json([raw(10)]) : Response.json({ ...await (await route(url)).json(), duration: 3600 }) });
  assert.equal(long.state, 'no-fit');
});

test('never shifts a saved session into lateness or loses it to make a replacement fit', async () => {
  const session = itineraryStop({ title: 'Concert', url: 'https://events.example/concert', location: origin,
    start: localInstant(day, '11:35', timeZone), end: localInstant(day, '12:00', timeZone) }, 'event');
  const plan = await base({ endTime: '12:20', stops: [stop(1, 'off'), stop(2, '24/7', { required: true }), session] });
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  assert.equal(result.state, 'no-fit'); assert.deepEqual(result.options, []);
});

test('cannot omit or overrun a selected meal to fit an extra visit', async () => {
  const venue = { ...raw(100, 'cafe', '11:00-12:00'), latitude: origin.latitude, longitude: origin.longitude };
  const meal = plannedPause({ kind: 'meal', start: localInstant(day, '11:30', timeZone),
    end: localInstant(day, '12:00', timeZone), duration: 30 }, origin, venue);
  const plan = await base({ endTime: '12:20', stops: [stop(1, 'off'), stop(2, '24/7', { required: true }), meal] });
  assert(!plan.remainingConflict); assert(plan.pause.mealVenue);
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  assert.equal(result.state, 'no-fit'); assert.deepEqual(result.options, []);
  assert.equal(plan.pause.duration, 30);
});

test('distinguishes healthy emptiness, confirmed non-fit and source or walking failure', async () => {
  const plan = await base();
  assert.equal((await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([]) })).state, 'empty');
  assert.equal((await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10, 'park', 'off')]) })).state, 'no-fit');
  const failed = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: async () => new Response(null, { status: 502 }) });
  assert.equal(failed.state, 'unavailable'); assert(failed.retryAt > Date.now());
  const routeFailed = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: async url => String(url).startsWith('/api/places?')
    ? Response.json([raw(10)]) : new Response(null, { status: 502 }) });
  assert.equal(routeFailed.state, 'unavailable'); assert.equal(routeFailed.incomplete, true);
  const malformed = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([{ ...raw(10), km: undefined }]) });
  assert.equal(malformed.state, 'unavailable');
});

test('bounds nearby queries, candidate routing and returned options', async () => {
  const plan = await base({ stops: [stop(1, 'off'), { ...stop(2, '24/7', { required: true }), location: { latitude: 47.52, longitude: 19.02 } }] });
  let queries = 0, checks = 0;
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: async url => {
    if (String(url).startsWith('/api/places?')) { queries++; assert.equal(new URL(url, 'https://app.example').searchParams.get('scope'), 'nearby'); return Response.json(Array.from({ length: 12 }, (_, i) => raw(i + 10))); }
    checks++; return route(url);
  } });
  assert(queries <= 3 && queries > 0); assert(checks <= 24); assert.equal(result.options.length, 3);
});

test('a surviving nearby source remains usable when another route area fails', async () => {
  const plan = await base({ stops: [stop(1, 'off'), { ...stop(2, '24/7', { required: true }), location: { latitude: 47.52, longitude: 19.02 } }] });
  let calls = 0;
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: async url => {
    if (String(url).startsWith('/api/places?')) return ++calls === 1 ? Response.json([raw(10)]) : new Response(null, { status: 502 });
    return route(url);
  } });
  assert.equal(result.state, 'ready'); assert.equal(result.incomplete, true); assert(result.retryAt);
});

test('selecting several replacements excludes prior choices and preserves all previous visits', async () => {
  const plan = await base({ stops: [stop(1, 'off'), stop(4, 'off'), stop(2, '24/7', { required: true })] });
  const fetchResponse = source([raw(10), raw(11)]);
  const first = (await findRemainingAlternatives(plan, { timeZone }, { fetchResponse })).options[0].plan;
  const second = (await findRemainingAlternatives(first, { timeZone }, { fetchResponse })).options[0].plan;
  assert.equal(second.replacements.length, 2); assert.equal(nextOmittedPlace(second), undefined);
  assert(first.stops.every(stop => second.stops.some(other => other.id === stop.id)));
  assert.equal(new Set(second.stops.map(stop => stop.id)).size, second.stops.length);
});

test('cancellation propagates while nearby sources or walking routes are loading', async () => {
  const plan = await base();
  for (const stage of ['source', 'route']) {
    const controller = new AbortController();
    await assert.rejects(findRemainingAlternatives(plan, { timeZone }, { signal: controller.signal, fetchResponse: async url => {
      if (String(url).startsWith('/api/places?')) { if (stage === 'source') controller.abort(); return Response.json([raw(10)]); }
      controller.abort(); return route(url);
    } }), { name: 'AbortError' });
  }
});

test('cached sources are labelled through selection and failed requests observe a cooldown', async () => {
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  let fail = false, calls = 0;
  const fetchResponse = async url => {
    if (String(url).startsWith('/api/places?')) { calls++; return fail ? new Response(null, { status: 502 }) : Response.json([raw(10)]); }
    return route(url);
  };
  const plan = await base();
  await findRemainingAlternatives(plan, { timeZone }, { storage, fetchResponse });
  fail = true;
  const cached = await findRemainingAlternatives(plan, { timeZone }, { storage, fetchResponse });
  assert.equal(cached.state, 'ready'); assert.equal(cached.stale, true); assert.equal(cached.incomplete, true);
  assert.equal(cached.options[0].plan.replacementStale, true); assert.equal(cached.options[0].plan.replacementIncomplete, true);
  const before = calls;
  await findRemainingAlternatives(plan, { timeZone }, { storage, fetchResponse }); assert.equal(calls, before);
});

test('applying selected source stops keeps history and pins through itinerary normalization', async () => {
  const plan = await base(), values = new Map(), store = itineraryStore(87001, { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) });
  for (const item of [...plan.completed, ...plan.stops, ...plan.removed]) store.add(day, item);
  const result = await findRemainingAlternatives(plan, { timeZone }, { fetchResponse: source([raw(10)]) });
  const saved = store.replaceAll(day, result.options[0].plan.stops, store.read(day).stops, { preserveScheduled: true });
  assert(saved.stops.some(stop => stop.completed)); assert(saved.stops.some(stop => stop.required));
  assert.equal(store.read(day).stops.find(stop => stop.title === 'Place 10').hours, '24/7');
  assert(!store.read(day).stops.some(stop => stop.title === 'Place 1'));
});
