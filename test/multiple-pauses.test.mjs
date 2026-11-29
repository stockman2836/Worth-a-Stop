import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDayPlan } from '../src/auto-plan.mjs';
import { pauseWindows, plannedPause, pauseVenue, pauseSettingsStore } from '../src/planned-pause.mjs';
import { itineraryStore } from '../src/itinerary.mjs';
import { findMealOptions } from '../src/meal-options.mjs';
import { createMealSearch } from '../src/meal-search.mjs';
import { replanRemainingDay, unfinishedPause } from '../src/remaining-day.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { arrivalTimes } from '../src/arrival-times.mjs';
import { withTripEndpoints } from '../src/return-trip.mjs';
import { resetCityPlans } from '../src/city-plan-state.mjs';

const day = '2026-11-29', timeZone = 'Europe/Budapest', origin = { latitude: 47.5, longitude: 19 };
const input = { day, timeZone, startTime: '09:00', endTime: '18:00', origin, returnTrip: { point: origin, bufferMinutes: 15 } };
const pauses = [
  { key: 'coffee', kind: 'coffee', from: '09:30', to: '10:30', duration: 15 },
  { key: 'lunch', kind: 'meal', from: '12:00', to: '14:00', duration: 45 },
  { key: 'rest', kind: 'rest', from: '15:30', to: '16:30', duration: 20 },
];
const places = Array.from({ length: 5 }, (_, i) => ({ name: 'View ' + i, names: {}, category: 'viewpoint', hours: '24/7',
  latitude: 47.5, longitude: 19 + (i + 1) / 1000, url: 'https://www.openstreetmap.org/node/' + (i + 1) }));
const venue = (id, category, hours = '24/7') => ({ name: category + ' ' + id, names: { ru: 'Место ' + id }, category, hours,
  latitude: 47.5001, longitude: 19.003 + id / 100000, url: 'https://www.openstreetmap.org/node/' + id });
const route = async url => { const p = new URL(url, 'https://app.example').searchParams;
  return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString',
    coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } }); };
const source = venues => async url => /\/api\/(?:meal|rest)-venues\?/.test(String(url)) ? Response.json({ venues }) : route(url);
const memoryStorage = () => { const values = new Map(); return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key), key: i => [...values.keys()][i], get length() { return values.size; } }; };

test('plans coffee, lunch and rest with all windows, real legs and the return buffer', async () => {
  const plan = await generateDayPlan({ ...input, pause: pauses, places }, { fetchResponse: route });
  assert(!plan.requiredConflict, JSON.stringify(plan.requiredConflict));
  assert.deepEqual(plan.stops.filter(stop => stop.type === 'pause').map(stop => stop.pauseKey).sort(), ['coffee', 'lunch', 'rest']);
  assert(plan.stops.some(stop => stop.type === 'place'));
  const times = arrivalTimes(withTripEndpoints(plan.stops, origin, input.returnTrip, { deadline: plan.returnTrip.deadline }), plan.legs, plan.start);
  assert(times.every(time => !time.reason && !time.late)); assert(plan.finish <= plan.returnTrip.deadline);
});

test('impossible overlapping windows never produce an applicable partial set of pauses', async () => {
  const plan = await generateDayPlan({ ...input, pause: [
    { ...pauses[0], from: '09:00', to: '09:20', duration: 20 }, { ...pauses[1], from: '09:00', to: '09:20', duration: 20 }] }, { fetchResponse: route });
  assert(plan.requiredConflict); assert.deepEqual(plan.stops, []);
});

test('separate pause keys avoid identity collisions even with identical kinds and windows', () => {
  const windows = pauseWindows([{ ...pauses[0], key: 'a' }, { ...pauses[0], key: 'b' }], day, timeZone,
    Date.parse(day + 'T08:00Z'), Date.parse(day + 'T17:00Z'));
  assert.notEqual(plannedPause(windows[0], origin).id, plannedPause(windows[1], origin).id);
  assert.throws(() => pauseWindows([pauses[0], pauses[0]], day, timeZone, 0, Date.now()), /Invalid pause/);
  assert.throws(() => pauseWindows(Array.from({ length: 9 }, (_, i) => ({ ...pauses[0], key: 'k' + i })), day, timeZone, 0, Date.now()), /Invalid pause/);
});

test('choosing a rest spot reroutes its pause and retains already selected coffee and all other pauses', async () => {
  const base = await generateDayPlan({ ...input, pause: pauses, places: places.slice(0, 2) }, { fetchResponse: route });
  const coffee = base.stops.find(stop => stop.pauseKind === 'coffee');
  const coffeeResult = await findMealOptions(base, { origin, returnTrip: input.returnTrip, timeZone, pauseId: coffee.id }, { fetchResponse: source([venue(100, 'cafe')]) });
  assert(coffeeResult.options.length);
  const chosenCoffee = coffeeResult.options[0].plan;
  const rest = chosenCoffee.stops.find(stop => stop.pauseKind === 'rest');
  const restResult = await findMealOptions(chosenCoffee, { origin, returnTrip: input.returnTrip, timeZone, pauseId: rest.id }, { fetchResponse: source([venue(200, 'park')]) });
  assert(restResult.options.length);
  const plan = restResult.options[0].plan;
  assert.equal(plan.stops.find(stop => stop.pauseKind === 'coffee').mealVenue.url, venue(100, 'cafe').url);
  assert.equal(plan.stops.find(stop => stop.pauseKind === 'rest').restVenue.url, venue(200, 'park').url);
  assert.equal(plan.stops.filter(stop => stop.type === 'pause').length, 3); assert(plan.finish <= plan.returnTrip.deadline);
});

test('coffee checks cafés only; a healthy restaurant-only source is not reported as an outage', async () => {
  const base = await generateDayPlan({ ...input, pause: pauses[0], places }, { fetchResponse: route });
  const coffee = base.stops.find(stop => stop.type === 'pause');
  const result = await findMealOptions(base, { timeZone, origin, returnTrip: input.returnTrip, pauseId: coffee.id }, { fetchResponse: source([venue(100, 'restaurant')]) });
  assert.equal(result.state, 'empty'); assert.equal(result.incomplete, false);
});

test('completed coffee suppresses only its own setting, keeping another coffee and lunch', async () => {
  const configured = [pauses[0], { ...pauses[0], key: 'afternoon', from: '15:00', to: '16:00' }, pauses[1]];
  const plan = await generateDayPlan({ ...input, pause: configured }, { fetchResponse: route });
  const completed = { ...plan.stops.find(stop => stop.pauseKey === 'coffee'), completed: true };
  const remaining = unfinishedPause(configured, [completed], day, timeZone);
  assert.deepEqual(remaining.map(row => row.key), ['afternoon', 'lunch']);
  const result = await replanRemainingDay({ day, startTime: '09:00', endTime: '18:00', origin, returnTrip: input.returnTrip,
    stops: [completed, ...plan.stops.filter(stop => stop.pauseKey !== 'coffee')] }, { time: '11:00', point: origin },
    { timeZone, pause: configured }, { fetchResponse: route });
  assert(!result.remainingConflict); assert.equal(result.stops.filter(stop => stop.type === 'pause').length, 2);
  assert(!result.stops.some(stop => stop.pauseKey === 'coffee'));
});

test('pinned break venues survive storage, regeneration and are never replaced or omitted', async () => {
  const storage = memoryStorage(), store = itineraryStore(89001, storage);
  const window = pauseWindows(pauses, day, timeZone, Date.parse(day + 'T08:00Z'), Date.parse(day + 'T17:00Z'))[2];
  const park = venue(200, 'park'), rest = plannedPause(window, { latitude: park.latitude, longitude: park.longitude }, park);
  store.add(day, rest); store.pinVenue(day, rest.id, true);
  const pinned = store.read(day).stops[0]; assert.equal(pinned.venuePinned, true);
  const result = await generateDayPlan({ ...input, pause: pauses, fixed: [pinned], places }, { fetchResponse: route });
  assert(!result.requiredConflict); assert.equal(result.stops.filter(stop => stop.pauseKey === 'rest').length, 1);
  assert(result.stops.some(stop => stop.id === pinned.id && stop.venuePinned));
  assert.throws(() => store.replaceAll(day, [plannedPause(window, origin)], [pinned]), /Pinned break missing/);
  const options = await findMealOptions(result, { timeZone, pauseId: pinned.id }, { fetchResponse: () => { throw Error('Pinned venue must not search'); } });
  assert.equal(options.state, 'pinned');
});

test('rest spot hours and provenance participate in manual storage, source refresh and duration edits', async () => {
  const park = venue(200, 'park'), window = pauseWindows(pauses, day, timeZone, Date.parse(day + 'T08:00Z'), Date.parse(day + 'T17:00Z'))[2];
  const rest = plannedPause(window, { latitude: park.latitude, longitude: park.longitude }, park);
  const store = itineraryStore(89002, memoryStorage()); store.add(day, rest); store.pinVenue(day, rest.id, true);
  const before = store.read(day).stops;
  const result = await refreshSelectedStops(before, timeZone, { fetchResponse: async (_url, options) => {
    const { items } = JSON.parse(options.body); assert.equal(items[0].url, park.url);
    return Response.json({ checks: items.map(item => ({ ...item, state: 'checked', checkedAt: Date.now(), availability: 'available', hours: '15:00-16:00' })) });
  } });
  store.refresh(day, result.stops, before);
  const saved = store.read(day).stops[0]; assert.equal(pauseVenue(saved).hours, '15:00-16:00'); assert.equal(saved.venuePinned, true);
  assert.equal(store.duration(day, saved.id, 60).stops[0].restVenue.url, park.url);
});

test('rest discovery uses real OSM categories, excludes restricted spots and labels unnamed benches', async () => {
  let calls = 0;
  const search = createMealSearch({ kind: 'rest', fetchResponse: async url => {
    calls++; assert(new URL(url).searchParams.get('data').includes('park|garden'));
    return Response.json({ elements: [
      { type: 'node', id: 100, lat: 47.5, lon: 19.001, tags: { name: 'Public Park', leisure: 'park', opening_hours: '24/7' } },
      { type: 'node', id: 101, lat: 47.5, lon: 19.002, tags: { amenity: 'bench' } },
      { type: 'node', id: 102, lat: 47.5, lon: 19.003, tags: { name: 'Private', leisure: 'garden', access: 'private' } },
      { type: 'node', id: 103, lat: 47.5, lon: 19.004, tags: { amenity: 'bench', access: 'customers' } },
      { type: 'node', id: 104, lat: 47.5, lon: 19.005, tags: { amenity: 'shelter', abandoned: 'yes' } },
    ] });
  } });
  const result = await search(origin); assert.deepEqual(result.venues.map(venue => venue.category), ['park', 'bench']);
  assert.equal(result.venues[1].names.ru, 'Скамейка'); assert.equal(result.venues[1].hours, null);
  const checked = calls; await search(origin); assert.equal(calls, checked);
});

test('multi-pause preferences remain compatible with old records, isolate dates and reset temporary state', () => {
  const storage = memoryStorage(), store = pauseSettingsStore(89003, storage), legacy = { enabled: true, kind: 'meal', from: '13:00', to: '15:00', duration: 45 };
  store.set(day, legacy); assert.deepEqual(store.read(day).settings, legacy);
  const rows = pauses.map(row => ({ ...row, enabled: true })); store.set(day, rows); assert.deepEqual(store.read(day).settings, rows);
  assert.equal(store.read('2026-11-30').settings.enabled, false); resetCityPlans(89003, storage); assert.equal(store.read(day).settings.enabled, false);
  const blocked = { getItem() { throw Error(); }, setItem() { throw Error(); } };
  pauseSettingsStore(89003, blocked).set(day, rows); assert.deepEqual(pauseSettingsStore(89003, blocked).read(day).settings, rows);
  resetCityPlans(89003); assert.equal(pauseSettingsStore(89003, blocked).read(day).settings.enabled, false);
});
