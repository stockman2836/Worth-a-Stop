import test from 'node:test';
import assert from 'node:assert/strict';
import { createStopRefresh, validRefreshRequest } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { plannedPause } from '../src/planned-pause.mjs';
import { sourceBlocked } from '../src/stop-verification.mjs';
import { replanRemainingDay } from '../src/remaining-day.mjs';
import { generateDayPlan } from '../src/auto-plan.mjs';

const zone = 'Europe/Budapest', day = '2026-11-28', stamp = Date.parse(day + 'T08:00:00Z');
const at = time => Date.parse(day + 'T' + time + ':00+01:00');
const url = 'https://events.example/concert';
const osm = (key = '0', id = 1) => ({ key, type: 'osm', url: 'https://www.openstreetmap.org/node/' + id });
const event = (key = '1', time = '12:00') => ({ key, type: 'event', url, start: at(time) });
const document = records => ({ url: new URL(url), html: '<script type="application/ld+json">' + JSON.stringify(records) + '</script>' });
const schema = more => ({ '@type': 'Event', name: 'Concert', url, startDate: day + 'T12:00:00+01:00', endDate: day + 'T13:00:00+01:00', ...more });
const place = (id = 1) => ({ ...itineraryStop({ name: 'Place ' + id, hours: '24/7', latitude: 47.5, longitude: 19,
  url: osm('0', id).url }, 'place'), duration: 30, required: true });
const savedEvent = () => itineraryStop({ title: 'Concert', url, start: at('12:00'), end: at('13:00'), location: { latitude: 47.5, longitude: 19 } }, 'event');
const api = server => async (_url, options) => Response.json(await server(JSON.parse(options.body)));

test('background place checks skip events, break venues and completed history while preserving request indices', async () => {
  const stops = [savedEvent(), place(), { ...place(2), completed: true }, plannedPause({ kind: 'meal', start: at('13:00'), end: at('14:00'), duration: 30 },
    { latitude: 47.5, longitude: 19 }, { name: 'Cafe', names: {}, category: 'cafe', latitude: 47.5, longitude: 19, hours: '24/7', url: osm('3', 3).url })];
  let items;
  const checked = await refreshSelectedStops(stops, zone, { placesOnly: true, fetchResponse: async (_url, options) => {
    items = JSON.parse(options.body).items;
    return Response.json({ checks: items.map(item => ({ key: item.key, url: item.url, checkedAt: stamp, state: 'checked', availability: 'available', hours: '10:00-18:00' })) });
  } });
  assert.deepEqual(items.map(item => [item.key, item.type]), [['1', 'osm']]);
  assert.equal(checked.stops[0], stops[0]);assert.equal(checked.stops[2], stops[2]);assert.equal(checked.stops[3], stops[3]);
  assert.equal(checked.stops[1].hours, '10:00-18:00');assert.equal(stops[1].hours, '24/7');
});

test('fetches exact OSM IDs once per batch and retains the actual source check time in cache', async () => {
  let calls = 0, now = stamp, queryText;
  const server = createStopRefresh({ now: () => now, query: async query => { calls++; queryText = query; return [{ type: 'node', id: 1, tags: { opening_hours: '10:00-18:00' } }]; } });
  const request = { timeZone: zone, items: [osm(), osm('1')] };
  const first = await server(request);
  assert.equal(calls, 1); assert(queryText.includes('node(1)')); assert(!/around|is_in/.test(queryText));
  assert(first.checks.every(check => check.hours === '10:00-18:00' && check.state === 'checked'));
  now += 60000; const cached = await server(request); assert.equal(calls, 1); assert.equal(cached.checks[0].checkedAt, stamp);
  now += 300000; await server(request); assert.equal(calls, 2);
});

test('distinguishes missing hours, missing objects, restricted access and failed providers', async () => {
  const server = createStopRefresh({ now: () => stamp, query: async () => [
    { type: 'node', id: 1, tags: { name: 'No hours' } }, { type: 'node', id: 2, tags: { access: 'private' } }] });
  const { checks } = await server({ timeZone: zone, items: [osm(), osm('1', 2), osm('2', 3)] });
  assert.equal(checks[0].hours, null); assert.equal(checks[0].availability, 'available');
  assert.equal(checks[1].availability, 'closed'); assert.equal(checks[2].state, 'not-found');
  const failed = createStopRefresh({ query: async () => { throw Error('Down'); } });
  assert.equal((await failed({ timeZone: zone, items: [osm()] })).checks[0].state, 'unavailable');
});

test('recognizes published cancellation, postponement, sold-out and online statuses', async () => {
  for (const [fields, expected] of [[{ eventStatus: 'https://schema.org/EventCancelled' }, 'cancelled'],
    [{ eventStatus: 'https://schema.org/EventPostponed' }, 'postponed'], [{ offers: { availability: 'https://schema.org/SoldOut' } }, 'sold-out'],
    [{ eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode' }, 'online']]) {
    const server = createStopRefresh({ readPage: async () => document(schema(fields)) });
    assert.equal((await server({ timeZone: zone, items: [event()] })).checks[0].availability, expected);
  }
});

test('uses previousStartDate to match a rescheduled session across dates', async () => {
  const server = createStopRefresh({ readPage: async () => document(schema({ previousStartDate: day + 'T12:00:00+01:00',
    startDate: '2026-11-29T18:00:00+01:00', endDate: '2026-11-29T19:00:00+01:00', eventStatus: 'https://schema.org/EventRescheduled' })) });
  const check = (await server({ timeZone: zone, items: [event()] })).checks[0];
  assert.equal(check.state, 'checked'); assert.equal(check.start, Date.parse('2026-11-29T18:00:00+01:00'));
});

test('does not infer cancellation from absence, words in prose or an ambiguous changed session', async () => {
  for (const [data, expected] of [[{ url: new URL(url), html: '<h1>Concert cancelled?</h1>' }, 'not-found'],
    [document(schema({ startDate: day + 'T15:00:00+01:00', endDate: day + 'T16:00:00+01:00' })), 'ambiguous']]) {
    const server = createStopRefresh({ readPage: async () => data });
    const check = (await server({ timeZone: zone, items: [event()] })).checks[0];
    assert.equal(check.state, expected); assert.equal(check.availability, undefined);
  }
});

test('multiple selected sessions on one page are independently matched with only one page request', async () => {
  let reads = 0;
  const server = createStopRefresh({ readPage: async () => { reads++; return document([schema({}), schema({ startDate: day + 'T16:00:00+01:00', endDate: day + 'T17:00:00+01:00' })]); } });
  const checks = (await server({ timeZone: zone, items: [event(), event('2', '16:00')] })).checks;
  assert.equal(reads, 1); assert.equal(checks[0].start, at('12:00')); assert.equal(checks[1].start, at('16:00'));
});

test('source failures are cooled down and cancellation cannot become cached failure', async () => {
  let calls = 0, fail = true;
  const server = createStopRefresh({ readPage: async () => { calls++; if (fail) throw Error('Down'); return document(schema({})); } });
  await server({ timeZone: zone, items: [event()] }); await server({ timeZone: zone, items: [event()] }); assert.equal(calls, 1);
  const controller = new AbortController();
  const cancelled = createStopRefresh({ query: async () => { if (fail) controller.abort(); return []; } });
  await assert.rejects(cancelled({ timeZone: zone, items: [osm()] }, { signal: controller.signal }), { name: 'AbortError' });
  fail = false; assert.equal((await cancelled({ timeZone: zone, items: [osm()] })).checks[0].state, 'not-found');
});

test('validates bounded source descriptors and rejects unsafe protocols and duplicate keys', () => {
  assert(validRefreshRequest({ timeZone: zone, items: [osm(), event()] }));
  for (const input of [{ timeZone: 'not-a-zone', items: [osm()] }, { timeZone: zone, items: Array(21).fill(osm()) },
    { timeZone: zone, items: [osm(), osm()] }, { timeZone: zone, items: [{ ...event(), url: 'http://events.example/a' }] },
    { timeZone: zone, items: [{ ...event(), url: 'https://127.0.0.1/a' }] }, { timeZone: zone, items: [{ ...event(), url: 'https://user:pass@events.example/' }] }]) assert.equal(validRefreshRequest(input), false);
});

test('client preview preserves visit settings, selected meal identity and completed history', async () => {
  const venue = { name: 'Cafe', names: {}, latitude: 47.5, longitude: 19, category: 'cafe', hours: '24/7', url: osm('0', 2).url };
  const meal = plannedPause({ kind: 'meal', start: at('11:00'), end: at('14:00'), duration: 45 }, { latitude: 47.5, longitude: 19 }, venue);
  const input = [place(), savedEvent(), meal, { ...place(3), completed: true }], original = structuredClone(input);
  const server = createStopRefresh({ now: () => stamp, query: async () => [1, 2].map(id => ({ type: 'node', id, tags: { opening_hours: '10:00-12:00' } })),
    readPage: async () => document(schema({ previousStartDate: day + 'T12:00:00+01:00', startDate: day + 'T13:00:00+01:00', endDate: day + 'T14:00:00+01:00' })) });
  const result = await refreshSelectedStops(input, zone, { fetchResponse: api(server), now: () => stamp });
  assert.deepEqual(input, original); assert.equal(result.rows.length, 3);
  assert.equal(result.stops[0].duration, 30); assert.equal(result.stops[0].required, true); assert.equal(result.stops[0].hours, '10:00-12:00');
  assert.notEqual(result.stops[1].id, input[1].id); assert.equal(result.stops[1].start, at('13:00'));
  assert.equal(result.stops[2].mealVenue.url, venue.url); assert.equal(result.stops[2].duration, 45); assert.equal(result.stops[2].hours, '10:00-12:00');
  assert.deepEqual(result.stops[3], input[3]);
});

test('unavailable and malformed responses retain prior times, hours and confirmed cancellation', async () => {
  const info = { state: 'checked', attemptedAt: stamp, confirmedAt: stamp, availability: 'cancelled', source: url };
  const old = { ...savedEvent(), verification: info };
  for (const fetchResponse of [async () => new Response(null, { status: 502 }), async () => Response.json({ checks: [{ key: '0', url, state: 'checked', checkedAt: stamp, availability: 'available' }] })]) {
    const result = await refreshSelectedStops([old], zone, { fetchResponse, now: () => stamp + 1000 });
    assert.equal(result.stops[0].start, old.start); assert.equal(result.stops[0].verification.state, 'unavailable');
    assert.equal(result.stops[0].verification.confirmedAt, stamp); assert(sourceBlocked(result.stops[0]));
  }
});

test('client splits large selections into bounded batches and skips ordinary pauses', async () => {
  let calls = 0;
  const result = await refreshSelectedStops(Array.from({ length: 21 }, (_, i) => place(i + 1)), zone, { now: () => stamp,
    fetchResponse: async (_url, options) => { calls++; const data = JSON.parse(options.body); assert(data.items.length <= 20);
      return Response.json({ checks: data.items.map(item => ({ ...item, state: 'checked', hours: null, availability: 'available', checkedAt: stamp })) }); } });
  assert.equal(calls, 2); assert.equal(result.rows.length, 21);
});

test('applying refreshed data is atomic, preserves flags and rejects stale snapshots and session collisions', async () => {
  const values = new Map(), store = itineraryStore(88001, { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) });
  store.add(day, place()); store.add(day, savedEvent());
  const before = store.read(day).stops;
  const server = createStopRefresh({ now: () => stamp, query: async () => [{ type: 'node', id: 1, tags: { opening_hours: 'off' } }], readPage: async () => document(schema({ eventStatus: 'https://schema.org/EventCancelled' })) });
  const result = await refreshSelectedStops(before, zone, { fetchResponse: api(server), now: () => stamp });
  store.refresh(day, result.stops, before);
  assert.equal(store.read(day).stops[0].required, true); assert(sourceBlocked(store.read(day).stops[1]));
  assert.throws(() => store.refresh(day, result.stops, before), /Plan changed/);
  const duplicate = { ...savedEvent(), start: at('16:00'), end: at('17:00') }; store.add(day, itineraryStop(duplicate, 'event'));
  const current = store.read(day).stops, collision = current.map(stop => ({ ...stop, ...(stop.type === 'event' && { start: at('12:00'), end: at('13:00') }) }));
  assert.throws(() => store.refresh(day, collision, current), /Duplicate refreshed/);
});

test('confirmed unavailable commitments block replanning without fetching any walking path', async () => {
  const blocked = { ...savedEvent(), verification: { state: 'checked', attemptedAt: stamp, confirmedAt: stamp, availability: 'cancelled', source: url } };
  const fetchResponse = () => { throw Error('Must not route a cancelled event'); };
  const result = await replanRemainingDay({ day, startTime: '09:00', endTime: '16:00', origin: null, returnTrip: null, stops: [blocked] },
    { time: '11:00', point: { latitude: 47.5, longitude: 19 } }, { timeZone: zone }, { fetchResponse });
  assert.equal(result.remainingConflict.code, 'source-status');
  const generated = await generateDayPlan({ day, startTime: '09:00', endTime: '16:00', timeZone: zone, fixed: [blocked] }, { fetchResponse });
  assert.equal(generated.requiredConflict.code, 'source-status');
});

test('a closed optional place becomes an explicit omission rather than blocking the remaining day', async () => {
  const optional = { ...place(), required: undefined, verification: { state: 'checked', attemptedAt: stamp, confirmedAt: stamp, availability: 'closed', source: osm().url } };
  const result = await replanRemainingDay({ day, startTime: '09:00', endTime: '16:00', origin: null, returnTrip: null, stops: [optional] },
    { time: '11:00', point: { latitude: 47.5, longitude: 19 } }, { timeZone: zone }, { fetchResponse: () => { throw Error('No visits remain'); } });
  assert(!result.remainingConflict); assert.deepEqual(result.removed, [optional]);
});

test('unsupported legacy source URLs cannot prevent healthy selected records from being checked', async () => {
  const legacy = itineraryStop({ title: 'Legacy', url: 'http://events.example/old', start: at('12:00'), end: at('13:00') }, 'event');
  let sent;
  const result = await refreshSelectedStops([legacy, place()], zone, { now: () => stamp, fetchResponse: async (_url, options) => {
    sent = JSON.parse(options.body).items;
    return Response.json({ checks: sent.map(item => ({ ...item, checkedAt: stamp, state: 'checked', availability: 'available', hours: 'off' })) });
  } });
  assert.equal(sent.length, 1); assert.equal(result.rows[0].state, 'unsupported'); assert.equal(result.stops[1].hours, 'off');
});

test('blocked storage retains refreshed source data and status through view recreation', async () => {
  const storage = { getItem() { throw Error('Blocked'); }, setItem() { throw Error('Blocked'); } }, store = itineraryStore(88003, storage);
  store.add(day, savedEvent());
  const expected = store.read(day).stops;
  const server = createStopRefresh({ now: () => stamp, readPage: async () => document(schema({ eventStatus: 'https://schema.org/EventCancelled' })) });
  const result = await refreshSelectedStops(expected, zone, { fetchResponse: api(server), now: () => stamp });
  assert.equal(store.refresh(day, result.stops, expected).saved, false);
  assert(sourceBlocked(itineraryStore(88003, storage).read(day).stops[0]));
});

test('a published cancellation without times retains the old session; invalid dates never become confirmed sessions', async () => {
  const cancelled = createStopRefresh({ readPage: async () => document(schema({ startDate: undefined, endDate: undefined, eventStatus: 'https://schema.org/EventCancelled' })) });
  const result = await refreshSelectedStops([savedEvent()], zone, { fetchResponse: api(cancelled) });
  assert.equal(result.stops[0].start, at('12:00')); assert(sourceBlocked(result.stops[0]));
  const invalid = createStopRefresh({ readPage: async () => document(schema({ previousStartDate: day + 'T12:00:00+01:00', startDate: '2027-02-30T12:00:00+01:00' })) });
  assert.equal((await invalid({ timeZone: zone, items: [event()] })).checks[0].state, 'ambiguous');
});

test('a sold-out ticket class does not imply the whole event is sold out, and unknown statuses stay unconfirmed', async () => {
  const mixed = createStopRefresh({ readPage: async () => document(schema({ offers: [
    { availability: 'https://schema.org/SoldOut' }, { availability: 'https://schema.org/InStock' }] })) });
  assert.equal((await mixed({ timeZone: zone, items: [event()] })).checks[0].availability, 'available');
  const unknown = createStopRefresh({ readPage: async () => document(schema({ eventStatus: 'custom-status' })) });
  assert.equal((await unknown({ timeZone: zone, items: [event()] })).checks[0].state, 'ambiguous');
});

test('an old nested session cannot override a published cancellation of its parent event', async () => {
  const server = createStopRefresh({ readPage: async () => document({ '@type': 'Event', url, eventStatus: 'https://schema.org/EventCancelled', subEvent: schema({}) }) });
  assert.equal((await server({ timeZone: zone, items: [event()] })).checks[0].availability, 'cancelled');
});
