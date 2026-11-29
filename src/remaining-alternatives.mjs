import { pauseVenue } from './planned-pause.mjs';
import { loadPlaces } from './saved-places.mjs';
import { itineraryStop } from './itinerary.mjs';
import { estimatedVisitMinutes } from './auto-plan.mjs';
import { matchingInterests } from './travel-interests.mjs';
import { withTripEndpoints } from './return-trip.mjs';
import { walkingLegs } from './walking-legs.mjs';
import { arrivalTimes } from './arrival-times.mjs';
import { visitOpeningState } from './opening-hours.mjs';

function distance(a, b) {
  const rad = Math.PI / 180, lat = (b.latitude - a.latitude) * rad, lon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(lon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
const edgeKey = (from, to) => JSON.stringify([from.location, to.location]);
const validLeg = leg => leg?.status === 'ok' && Number.isFinite(leg.duration) && leg.duration >= 0 && Number.isFinite(leg.distance) && leg.distance >= 0;

export function nextOmittedPlace(plan) {
  return plan.removed?.find(stop => stop.type === 'place' && !stop.required && !stop.completed && !plan.replacements?.some(item => item.removedId === stop.id));
}

export async function findRemainingAlternatives(plan, { timeZone, interests = [], pace = 'balanced', savedStops = [] },
  { signal, fetchResponse = fetch, storage } = {}) {
  signal?.throwIfAborted();
  const target = nextOmittedPlace(plan);
  if (!target || !plan.resume || !timeZone) return { state: 'not-needed', options: [] };
  const origin = plan.resume.point, trip = plan.resume.returnTrip;
  const points = [origin, ...plan.stops.map(stop => stop.location), ...(trip ? [trip.point] : [])];
  const anchors = [];
  for (const point of [points[0], points[Math.floor(points.length / 2)], points.at(-1)]) {
    if (point && !anchors.some(anchor => distance(anchor, point) < .2)) anchors.push(point);
  }
  const results = await Promise.allSettled(anchors.map(point => loadPlaces(point, { scope: 'nearby', signal, fetchResponse, storage })));
  signal?.throwIfAborted();
  let incomplete = results.some(result => result.status === 'rejected' || result.value.incomplete || result.value.stale), stale = false;
  const used = new Set([...savedStops, ...plan.stops, ...plan.removed, ...(plan.completed ?? [])].map(stop => stop.url));
  const places = [];
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    stale ||= Boolean(result.value.stale);
    for (const place of result.value.places) {
      try { itineraryStop(place, 'place'); } catch { incomplete = true; continue; }
      if (used.has(place.url) || places.some(other => other.name.trim().toLocaleLowerCase() === place.name.trim().toLocaleLowerCase() && distance(other, place) < .05)) continue;
      used.add(place.url); places.push(place);
    }
  }
  if (results.every(result => result.status === 'rejected')) return { state: 'unavailable', options: [], retryAt: Date.now() + 60000 };
  const candidates = places.map(place => ({ place, interests: matchingInterests(place.category, interests),
    proximity: Math.min(...anchors.map(anchor => distance(anchor, place))) }))
    .sort((a, b) => b.interests.length - a.interests.length ||
      Number(b.place.prominence === 'highlight') - Number(a.place.prominence === 'highlight') || a.proximity - b.proximity).slice(0, 6);
  const cache = new Map(plan.legs.filter(validLeg).map(leg => [edgeKey(leg.from, leg.to), leg]));
  let checks = 0, limited = false;
  async function legTo(from, to) {
    const key = edgeKey(from, to);
    if (!cache.has(key)) {
      if (checks >= 24) { limited = true; return null; }
      checks++;
      const [leg] = await walkingLegs([from, to], { signal, fetchResponse });
      if (!validLeg(leg)) incomplete = true;
      cache.set(key, validLeg(leg) ? leg : null);
    }
    const leg = cache.get(key);
    return leg && { ...leg, from, to };
  }
  async function insert(stop, at, matches) {
    const stops = [...plan.stops.slice(0, at), stop, ...plan.stops.slice(at)];
    const route = withTripEndpoints(stops, origin, trip, { deadline: plan.returnTrip?.deadline });
    const legs = [];
    for (let i = 1; i < route.length; i++) {
      const leg = await legTo(route[i - 1], route[i]);
      if (!leg) return null;
      if (Math.ceil(leg.duration / 60) > plan.walkingLimit) return null;
      legs.push(leg);
    }
    const times = arrivalTimes(route, legs, plan.start);
    if (times.some(time => time.reason || time.late || !Number.isFinite(time.departure))) return null;
    const finish = times.at(-1).departure;
    if (finish > plan.end || plan.returnTrip && finish > plan.returnTrip.deadline) return null;
    const timings = times.slice(1, 1 + stops.length);
    const entries = [];
    for (const [i, item] of stops.entries()) {
      const timing = timings[i];
      const hours = item.type === 'place' || pauseVenue(item)
        ? visitOpeningState(item.hours, pauseVenue(item) ? timing.visitStart : timing.arrival, timing.departure, timeZone).state : null;
      if (hours && !['fits', 'unknown'].includes(hours)) return null;
      const previous = plan.entries.find(entry => entry.stop.id === item.id);
      entries.push({ ...previous, stop: item, ...timing, hours: item.type === 'pause' ? 'pause' : hours ?? 'event',
        ...(pauseVenue(item) && { venueHours: hours }), walkingMinutes: Math.ceil(legs[i].duration / 60),
        interests: previous?.interests ?? matches, variety: previous?.variety ?? false });
    }
    const walkingMinutes = legs.reduce((sum, leg) => sum + Math.ceil(leg.duration / 60), 0);
    return { ...plan, stops, entries, legs, finish, walkingMinutes,
      unverifiedHours: entries.filter(entry => entry.hours === 'unknown' || entry.venueHours === 'unknown').length,
      replacements: [...(plan.replacements ?? []), { removedId: target.id, stopId: stop.id }],
      ...(plan.returnTrip && { returnTrip: { ...plan.returnTrip, arrival: finish, leg: legs.at(-1) } }) };
  }
  const options = [];
  for (const candidate of candidates) {
    signal?.throwIfAborted();
    const stop = { ...itineraryStop(candidate.place, 'place'), duration: estimatedVisitMinutes(candidate.place.category, pace) };
    const slots = Array.from({ length: plan.stops.length + 1 }, (_, at) => {
      const before = plan.stops[at - 1]?.location ?? origin;
      const after = plan.stops[at]?.location ?? trip?.point;
      return { at, detour: distance(before, stop.location) + (after ? distance(stop.location, after) - distance(before, after) : 0) };
    }).sort((a, b) => a.detour - b.detour).slice(0, 2);
    let best;
    for (const { at } of slots) {
      const result = await insert(stop, at, candidate.interests);
      if (result && (!best || result.walkingMinutes < best.walkingMinutes || result.walkingMinutes === best.walkingMinutes && result.finish < best.finish)) best = result;
    }
    if (best) options.push({ stop, plan: best, interests: candidate.interests,
      hours: best.entries.find(entry => entry.stop.id === stop.id).hours,
      walkingDifference: best.walkingMinutes - plan.walkingMinutes, finishDifference: Math.round((best.finish - plan.finish) / 60000) });
  }
  options.sort((a, b) => Number(b.hours === 'fits') - Number(a.hours === 'fits') || b.interests.length - a.interests.length ||
    a.walkingDifference - b.walkingDifference || a.finishDifference - b.finishDifference);
  return { state: options.length ? 'ready' : incomplete ? 'unavailable' : places.length ? 'no-fit' : 'empty',
    options: options.slice(0, 3).map(option => ({ ...option, plan: { ...option.plan,
      replacementStale: Boolean(plan.replacementStale || stale), replacementIncomplete: Boolean(plan.replacementIncomplete || incomplete || limited) } })), target,
    incomplete: incomplete || limited, stale, checks, ...(incomplete || limited ? { retryAt: Date.now() + 60000 } : {}) };
}
