import test from 'node:test';
import assert from 'node:assert/strict';
import { calculatedSunset, visitTip, visitPreferenceWindow, visitPreferenceScore } from '../src/visit-preferences.mjs';
import { generateDayPlan } from '../src/auto-plan.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { localInstant } from '../src/opening-hours.mjs';

const day = '2030-06-10', timeZone = 'Europe/Budapest';
const point = { latitude: 47.5, longitude: 19 };
const place = (id, category, duration, hours = '24/7') => ({ name: 'Place ' + id, names: {}, url: 'https://example.com/' + id,
  category, duration, hours, latitude: point.latitude, longitude: point.longitude + id / 10000 });
const route = async url => {
  const p = new URL(url, 'http://localhost').searchParams;
  return Response.json({ status: 'ok', duration: 300, distance: 400,
    geometry: { type: 'LineString', coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
};

test('evening preferences reorder feasible visits without waiting or changing closures', async () => {
  const gallery = place(1, 'gallery', 20), museum = place(2, 'museum', 90, '10:00-18:00');
  const result = await generateDayPlan({ day, timeZone, startTime: '16:30', endTime: '20:00', places: [gallery, museum],
    recommendations: [{ id: itineraryStop(gallery, 'place').id, preferredTime: 'evening' }, { id: itineraryStop(museum, 'place').id, preferredTime: 'any' }] }, { fetchResponse: route });
  assert.deepEqual(result.stops.map(stop => stop.url), [museum.url, gallery.url]);
  assert.equal(result.entries[1].waiting, 0);
  assert.equal(visitTip(result.stops[1], result.entries[1], { day, timeZone, language: 'ru', hours: 'fits' }).text, 'Оставили на вечер.');
  assert.ok(result.entries[0].departure <= localInstant(day, '18:00', timeZone));
});

test('unreachable time preferences never force waiting or violate a return deadline', async () => {
  const gallery = place(1, 'gallery', 20);
  const result = await generateDayPlan({ day, timeZone, startTime: '09:00', endTime: '09:30', places: [gallery],
    returnTrip: { point, bufferMinutes: 0 }, recommendations: [{ id: itineraryStop(gallery, 'place').id, preferredTime: 'evening' }] }, { fetchResponse: route });
  assert.equal(result.stops.length, 1);
  assert.equal(result.entries[0].waiting, 0);
  assert.ok(result.finish <= result.end);
  assert.equal(visitTip(result.stops[0], result.entries[0], { day, timeZone, language: 'en', hours: 'fits' }), null);
});

test('an unsupported evening preference cannot defer a place beyond its known closing time', () => {
  const stop = { ...itineraryStop(place(1, 'cathedral', 30, '10:00-16:00'), 'place'), duration: 30,
    visitPreference: { period: 'evening', category: 'cathedral' } };
  assert.equal(visitPreferenceScore(stop, localInstant(day, '14:00', timeZone), {
    day, timeZone, start: localInstant(day, '10:00', timeZone), end: localInstant(day, '20:00', timeZone),
  }), 0);
});

test('insertion around fixed sessions honours soft evening preferences while preserving required visits and return', async () => {
  const museum = { ...itineraryStop(place(1, 'museum', 90, '10:00-18:00'), 'place'), required: true, duration: 90 };
  const gallery = place(2, 'gallery', 20);
  const event = itineraryStop({ title: 'Concert', url: 'https://example.com/concert', location: point,
    start: localInstant(day, '18:00', timeZone), end: localInstant(day, '19:00', timeZone) }, 'event');
  const result = await generateDayPlan({ day, timeZone, startTime: '16:00', endTime: '20:00', places: [gallery], required: [museum], fixed: [event],
    returnTrip: { point, bufferMinutes: 10 }, recommendations: [{ id: itineraryStop(gallery, 'place').id, preferredTime: 'evening' }] }, { fetchResponse: route });
  assert.deepEqual(result.stops.map(stop => stop.id), [museum.id, event.id, itineraryStop(gallery, 'place').id]);
  assert.ok(result.entries[2].visitStart >= event.end);
  assert.ok(result.returnTrip.arrival <= result.returnTrip.deadline);
});

test('a sunset hint requires a published-open visit spanning the calculated sunset and updates when times change', () => {
  const stop = { ...itineraryStop(place(1, 'viewpoint', 20), 'place'), visitPreference: { period: 'evening', category: 'viewpoint' } };
  const sunset = calculatedSunset(day, timeZone, stop.location);
  const timing = { visitStart: sunset - 10 * 60000, departure: sunset + 10 * 60000 };
  const context = { day, timeZone, language: 'ru', hours: 'fits' };
  assert.equal(visitTip(stop, timing, context).kind, 'sunset');
  assert.match(visitTip(stop, timing, context).text, /расчётное время/);
  assert.match(visitTip(stop, timing, { ...context, language: 'en' }).text, /calculated/);
  assert.equal(visitTip(stop, timing, { ...context, hours: 'unknown' }), null);
  assert.equal(visitTip(stop, { ...timing, departure: sunset - 1 }, context), null);
  assert.equal(visitTip(stop, { visitStart: sunset + 5 * 60000, departure: sunset + 20 * 60000 }, context), null);
  assert.equal(visitTip({ ...stop, verification: { availability: 'closed' } }, timing, context), null);
});

test('sunset calculations follow the destination date across the date line, DST and polar day', () => {
  for (const [zone, location] of [
    ['Pacific/Kiritimati', { latitude: 1.87, longitude: -157.4 }],
    ['Pacific/Pago_Pago', { latitude: -14.27, longitude: -170.7 }],
    ['America/New_York', { latitude: 40.7, longitude: -74 }],
  ]) {
    const sunset = calculatedSunset('2030-11-03', zone, location);
    assert.ok(Number.isFinite(sunset));
    assert.equal(new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(sunset), '2030-11-03');
  }
  assert.equal(calculatedSunset('2030-06-21', 'Europe/Oslo', { latitude: 69.65, longitude: 18.96 }), null);
});

test('visit intent survives saving and reload without storing generated prose or exact solar times', () => {
  const data = new Map(), storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const stop = { ...itineraryStop(place(1, 'viewpoint', 20), 'place'), duration: 20,
    visitPreference: { period: 'evening', category: 'viewpoint', text: 'Invented weather claim', sunset: 0 } };
  const store = itineraryStore(89104, storage);
  store.replaceAll(day, [stop], []);
  const saved = itineraryStore(89104, storage).read(day).stops[0];
  assert.deepEqual(saved.visitPreference, { period: 'evening', category: 'viewpoint' });
  assert(visitPreferenceWindow(saved, { day, timeZone }));
});
