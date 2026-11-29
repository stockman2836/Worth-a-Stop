import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDayPlan } from '../src/auto-plan.mjs';
import { itineraryStop } from '../src/itinerary.mjs';

const place = (i, hours = '24/7') => ({ name: 'Place ' + i, names: {}, category: 'viewpoint',
  url: 'https://example.com/' + i, latitude: 47.5, longitude: 19 + i / 10000, hours });
const input = { day: '2030-06-10', startTime: '09:00', endTime: '09:25', timeZone: 'Europe/Budapest' };
const route = async url => {
  const p = new URL(url, 'http://localhost').searchParams;
  return Response.json({ status: 'ok', duration: 300, distance: 400,
    geometry: { type: 'LineString', coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
};

test('a feasible model recommendation outside the normal shortlist can be chosen without inventing a stop', async () => {
  const places = Array.from({ length: 20 }, (_, i) => place(i));
  const recommendedIds = [itineraryStop(places[19], 'place').id];
  const result = await generateDayPlan({ ...input, places, recommendedIds }, { fetchResponse: route });
  assert.deepEqual(result.stops.map(stop => stop.id), recommendedIds);
});

test('closed recommended places fall back to ordinary candidates', async () => {
  const closed = place(50, 'off'), safe = place(1);
  const recommendedIds = [itineraryStop(closed, 'place').id];
  const result = await generateDayPlan({ ...input, places: [closed, safe], recommendedIds }, { fetchResponse: route });
  assert.equal(result.stops[0].url, safe.url);
});

test('recommendations cannot discard required visits or defeat a return deadline', async () => {
  const required = { ...itineraryStop(place(1), 'place'), required: true, duration: 20 };
  const optional = place(2), recommendedIds = [itineraryStop(optional, 'place').id];
  const result = await generateDayPlan({ ...input, places: [optional], required: [required], recommendedIds,
    returnTrip: { point: { latitude: 47.5, longitude: 19 }, bufferMinutes: 0 } }, { fetchResponse: route });
  assert.deepEqual(result.stops.map(stop => stop.id), [required.id]);
  assert.ok(result.finish <= result.end);
});
