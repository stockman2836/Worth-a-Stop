import test from 'node:test';
import assert from 'node:assert/strict';
import { replanRemainingDay, unvisitedCandidates, unfinishedPause } from '../src/remaining-day.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { localInstant } from '../src/opening-hours.mjs';
import { plannedPause } from '../src/planned-pause.mjs';
import { withTripEndpoints } from '../src/return-trip.mjs';
import { arrivalTimes } from '../src/arrival-times.mjs';

const day = '2026-11-28', timeZone = 'Europe/Budapest';
const instant = time => localInstant(day, time, timeZone);
const point = { latitude: 47.5, longitude: 19 }, current = { latitude: 47.501, longitude: 19.001 };
const place = (id, hours = '24/7', extra = {}) => ({ ...itineraryStop({ name: 'Place ' + id, names: { ru: 'Место ' + id },
  latitude: 47.5, longitude: 19 + id / 1000, hours, url: 'https://www.openstreetmap.org/node/' + id }, 'place'), duration: 20, ...extra });
const event = (from, to) => itineraryStop({ title: 'Concert', url: 'https://events.example/concert', start: instant(from), end: instant(to), location: point }, 'event');
const context = stops => ({ day, startTime: '09:00', endTime: '16:00', origin: point, returnTrip: { point, bufferMinutes: 15 }, stops });
const resume = { time: '11:00', point: current };
const prefs = { timeZone };
const route = async url => {
  const p = new URL(url, 'https://app.example').searchParams;
  return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString',
    coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
};
const storeFor = id => {
  const values = new Map();
  return itineraryStore(id, { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) });
};

test('rebuilds from the current point and time while keeping pins, durations and the original return', async () => {
  const input = context([place(1, '24/7', { completed: true, required: true }), place(2, '24/7', { required: true, duration: 37 }), place(3)]);
  const before = structuredClone(input);
  const result = await replanRemainingDay(input, resume, prefs, { fetchResponse: route });
  assert(!result.remainingConflict);
  assert.equal(result.start, instant('11:00'));
  assert(!result.stops.some(stop => stop.id === input.stops[0].id));
  assert.equal(result.stops.find(stop => stop.required).duration, 37);
  assert.deepEqual(result.completed, [input.stops[0]]);
  assert.deepEqual(result.legs[0].from.location, current);
  assert.deepEqual(result.returnTrip.stop.location, point);
  assert(result.finish <= result.returnTrip.deadline);
  const times = arrivalTimes(withTripEndpoints(result.stops, current, input.returnTrip, { deadline: result.returnTrip.deadline }), result.legs, result.start);
  assert(times.every(time => !time.reason && !time.late));
  assert.deepEqual(input, before);
});

test('preserves a future saved event including long waiting rather than dropping it', async () => {
  const session = event('14:00', '15:00');
  const result = await replanRemainingDay(context([place(1), session]), resume, prefs, { fetchResponse: route });
  assert(!result.remainingConflict);
  const kept = result.entries.find(entry => entry.stop.type === 'event');
  assert.equal(kept.stop.start, session.start); assert.equal(kept.departure, session.end);
  assert(kept.waiting > 60);
  assert(result.stops.some(stop => stop.type === 'place'));
});

test('missed or unreachable fixed events produce conflicts without any applicable partial plan', async () => {
  let calls = 0;
  const missed = await replanRemainingDay(context([event('10:00', '12:00'), place(1)]), resume, prefs, { fetchResponse: () => { calls++; } });
  assert.equal(missed.remainingConflict.code, 'event-missed'); assert.equal(calls, 0); assert.deepEqual(missed.stops, []);
  const unreachable = await replanRemainingDay(context([event('11:01', '12:00')]), resume, prefs, { fetchResponse: route });
  assert.equal(unreachable.remainingConflict.code, 'time'); assert.deepEqual(unreachable.stops, []);
});

test('a saved meal preserves its venue, duration, window and published hours', async () => {
  const venue = { name: 'Cafe', names: {}, url: 'https://www.openstreetmap.org/node/100', latitude: 47.5, longitude: 19.003, category: 'cafe', hours: '11:00-14:00' };
  const pause = plannedPause({ kind: 'meal', start: instant('12:00'), end: instant('13:00'), duration: 40 }, { latitude: venue.latitude, longitude: venue.longitude }, venue);
  const result = await replanRemainingDay(context([place(1), pause, place(2, '24/7', { required: true })]), resume, prefs, { fetchResponse: route });
  assert(!result.remainingConflict);
  const kept = result.entries.find(entry => entry.stop.type === 'pause');
  assert.deepEqual(kept.stop, pause); assert.equal(kept.venueHours, 'fits');
  const closed = { ...pause, hours: 'off', mealVenue: { ...venue, hours: 'off' } };
  const conflict = await replanRemainingDay(context([closed]), resume, prefs, { fetchResponse: route });
  assert.equal(conflict.remainingConflict.code, 'closed-arrival');
});

test('an expired uncompleted break conflicts; completing it prevents a second configured meal', async () => {
  const pause = plannedPause({ kind: 'meal', start: instant('09:00'), end: instant('10:00'), duration: 30 }, point);
  const settings = { kind: 'meal', from: '09:00', to: '10:00', duration: 30 };
  const missed = await replanRemainingDay(context([pause, place(1)]), resume, { ...prefs, pause: settings }, { fetchResponse: route });
  assert.equal(missed.remainingConflict.code, 'pause');
  const done = await replanRemainingDay(context([{ ...pause, completed: true }, place(1)]), resume, { ...prefs, pause: settings }, { fetchResponse: route });
  assert(!done.remainingConflict); assert(!done.stops.some(stop => stop.type === 'pause'));
  assert.equal(unfinishedPause(settings, [{ ...pause, completed: true }]), null);
});

test('closed optional visits are explicitly omitted while a closed pin blocks applying', async () => {
  const input = context([place(1, 'off'), place(2, '24/7', { required: true })]);
  const result = await replanRemainingDay(input, resume, prefs, { fetchResponse: route });
  assert(!result.remainingConflict); assert.deepEqual(result.removed, [input.stops[0]]);
  const failed = await replanRemainingDay(context([place(1, 'off', { required: true })]), resume, prefs, { fetchResponse: route });
  assert.equal(failed.remainingConflict.code, 'closed-arrival'); assert.deepEqual(failed.stops, []);
});

test('all visits completed still produces a checked return route, or an explicitly finished day', async () => {
  const input = context([place(1, '24/7', { completed: true, required: true })]);
  const result = await replanRemainingDay(input, resume, prefs, { fetchResponse: route });
  assert(!result.remainingConflict); assert.deepEqual(result.stops, []); assert.equal(result.legs.length, 1);
  assert.equal(result.returnTrip.arrival, instant('11:05'));
  const routeStops = withTripEndpoints([], current, input.returnTrip, { deadline: result.returnTrip.deadline, returnWhenEmpty: true });
  assert.equal(arrivalTimes(routeStops, result.legs, result.start).at(-1).departure, result.finish);
  const finished = await replanRemainingDay({ ...input, returnTrip: null }, resume, prefs, { fetchResponse: route });
  assert(!finished.remainingConflict); assert.equal(finished.finish, instant('11:00')); assert.deepEqual(finished.legs, []);
  const alreadyBack = await replanRemainingDay(input, { ...resume, point }, prefs, { fetchResponse: () => { throw Error('No request needed at the destination'); } });
  assert.equal(alreadyBack.returnTrip.leg.duration, 0);
});

test('a remaining break can be the only unfinished activity', async () => {
  const result = await replanRemainingDay(context([place(1, '24/7', { completed: true })]), resume,
    { ...prefs, pause: { kind: 'rest', from: '11:00', to: '12:00', duration: 20 } }, { fetchResponse: route });
  assert(!result.remainingConflict); assert.equal(result.stops[0].type, 'pause'); assert.equal(result.stops[0].duration, 20);
});

test('empty and ordinary routes never hide a failed router or a late return', async () => {
  const done = context([place(1, '24/7', { completed: true })]);
  const unavailable = await replanRemainingDay(done, resume, prefs, { fetchResponse: async () => new Response(null, { status: 502 }) });
  assert.equal(unavailable.remainingConflict.code, 'route');
  const optional = await replanRemainingDay(context([place(1)]), resume, prefs, { fetchResponse: async () => new Response(null, { status: 502 }) });
  assert.equal(optional.remainingConflict.code, 'route');
  const late = await replanRemainingDay({ ...done, endTime: '11:20' }, resume, prefs, { fetchResponse: async url => Response.json({ ...await (await route(url)).json(), duration: 600 }) });
  assert.equal(late.remainingConflict.code, 'return');
});

test('validates point, time, DST, return settings and missing time zones before routing', async () => {
  const fetchResponse = () => { throw Error('Must validate before requests'); };
  for (const [value, expected] of [[{ time: '08:00', point: current }, 'time-window'], [{ time: '17:00', point: current }, 'time-window'],
    [{ time: '11:00', point: null }, 'current-point']]) {
    assert.equal((await replanRemainingDay(context([place(1)]), value, prefs, { fetchResponse })).remainingConflict.code, expected);
  }
  const dst = await replanRemainingDay({ ...context([]), day: '2026-10-25', startTime: '01:00' }, { time: '02:30', point: current }, prefs, { fetchResponse });
  assert.equal(dst.remainingConflict.code, 'time-window');
  assert.equal((await replanRemainingDay(context([]), resume, {}, { fetchResponse })).remainingConflict.code, 'time-zone');
});

test('cancellation propagates and does not produce a completed proposal', async () => {
  const controller = new AbortController();
  await assert.rejects(replanRemainingDay(context([place(1, '24/7', { required: true })]), resume, prefs,
    { signal: controller.signal, fetchResponse: async url => { controller.abort(); return route(url); } }), { name: 'AbortError' });
});

test('completed history survives reloads, replacements and undo without repeating visited places', async () => {
  const store = storeFor(86001), first = place(1, '24/7', { required: true }), second = place(2);
  store.add(day, first); store.add(day, second); store.complete(day, first.id, true);
  assert.equal(store.read(day).stops[0].completed, true); assert.equal(store.read(day).stops[0].required, true);
  const expected = store.read(day).stops;
  assert.throws(() => store.replaceAll(day, [first, second], expected), /Completed stop repeated/);
  store.replaceAll(day, [second], expected);
  assert.equal(store.read(day).stops[0].completed, true);
  store.complete(day, first.id, false);
  assert.equal(store.read(day).stops.find(stop => stop.id === first.id).completed, undefined);
  assert.equal(store.read('2026-11-29').stops.length, 0);
});

test('applying cannot discard remaining events or breaks and rejects stale completion snapshots', () => {
  const store = storeFor(86002), session = event('14:00', '15:00');
  store.add(day, session); store.add(day, place(1));
  const snapshot = store.read(day).stops;
  assert.throws(() => store.replaceAll(day, [place(1)], snapshot, { preserveScheduled: true }), /Scheduled stop missing/);
  store.complete(day, session.id, true);
  assert.throws(() => store.replaceAll(day, [place(1)], snapshot), /Plan changed/);
  store.complete(day, place(1).id, true);
  store.replaceAll(day, [], store.read(day).stops, { allowEmpty: true, preserveScheduled: true });
  assert.equal(store.read(day).stops.length, 2); assert(store.read(day).stops.every(stop => stop.completed));
});

test('blocked storage retains completion and undo in the current tab', () => {
  const storage = { getItem() { throw Error(); }, setItem() { throw Error(); } }, store = itineraryStore(86003, storage);
  store.add(day, place(1)); assert.equal(store.complete(day, place(1).id, true).saved, false);
  assert.equal(itineraryStore(86003, storage).read(day).stops[0].completed, true);
  store.complete(day, place(1).id, false); assert.equal(store.read(day).stops[0].completed, undefined);
});

test('new auto plans filter completed places and exact event sessions, retaining later sessions', () => {
  const done = event('10:00', '11:00'), next = event('14:00', '15:00');
  const result = unvisitedCandidates({ places: [place(1), place(2)], events: [done, next] },
    [{ ...place(1), completed: true }, { ...done, completed: true }]);
  assert.deepEqual(result.places.map(stop => stop.title), ['Place 2']); assert.deepEqual(result.events, [next]);
});
