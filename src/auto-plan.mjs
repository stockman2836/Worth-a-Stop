import { itineraryStop } from './itinerary.mjs';
import { walkingLegs } from './walking-legs.mjs';
import { arrivalTimes } from './arrival-times.mjs';
import { localInstant, visitOpeningState } from './opening-hours.mjs';
import { withStartingPoint } from './starting-point.mjs';
import { eventLocation } from './event-location.mjs';
import { interestIds, normalizeInterests, matchingInterests, shortlistPlaces } from './travel-interests.mjs';
import { validReturnTrip, returnStop } from './return-trip.mjs';
import { pauseWindows, plannedPause } from './planned-pause.mjs';
import { planRequiredVisits } from './required-plan.mjs';
import { sourceBlocked } from './stop-verification.mjs';
import { visitPeriods, visitPreferenceScore } from './visit-preferences.mjs';

export const paces = { relaxed: { factor: 1.3, stops: 4, walk: 25 }, balanced: { factor: 1, stops: 6, walk: 35 }, active: { factor: .8, stops: 8, walk: 45 } };
const visits = { museum: 75, gallery: 50, cathedral: 40, castle: 60, park: 35, garden: 35, viewpoint: 20, marketplace: 30 };
export function estimatedVisitMinutes(category, pace = 'balanced') {
  if (!Object.hasOwn(paces, pace)) throw Error('Invalid pace');
  return Math.round(((visits[category] || 40) * paces[pace].factor) / 5) * 5;
}

function distance(a, b) {
  if (!a || !b) return 0;
  const rad = Math.PI / 180;
  const lat = (b.latitude - a.latitude) * rad, lon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(lon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// Candidate preparation is independent of route feasibility and network calls.
function prepareDayCandidates({ required, fixed, places, events, interests, origin, pace, start, end, recommendedIds, recommendations }) {
  const candidates = [], ids = new Set();
  let skippedEvents = 0;
  for (const item of required) {
    if (item.type !== 'place') throw Error('Invalid required stop');
    const source = places.find(place => place.url === item.url);
    const stop = itineraryStop({ ...item, ...(source && { hours: source.hours, names: source.names,
      wikidata: source.wikidata, reference: source.reference ?? (source.wikidata === item.wikidata ? item.reference : undefined),
      visitorInfo: source.visitorInfo ?? item.visitorInfo }), required: true }, 'place');
    if (ids.has(stop.id)) continue;
    if (item.duration !== null && item.duration !== undefined && (!Number.isInteger(item.duration) || item.duration < 1 || item.duration > 1440)) throw Error('Invalid required duration');
    stop.duration = item.duration ?? estimatedVisitMinutes(source?.category, pace);
    candidates.push({ stop, category: source?.category || 'attraction', interests: matchingInterests(source?.category, interests), order: candidates.length });
    ids.add(stop.id);
  }
  for (const item of fixed) {
    if (!['event', 'pause'].includes(item.type) || item.completed) throw Error('Invalid fixed stop');
    const stop = itineraryStop(item, item.type);
    if (ids.has(stop.id)) continue;
    candidates.push({ stop, mandatory: true, category: item.type, interests: [], order: candidates.length });
    ids.add(stop.id);
  }
  const preference = id => { const rank = recommendedIds.indexOf(id); return rank < 0 ? 0 : 10 - rank * .5; };
  const recommendedPlaces = places.filter(item => {
    try { return recommendedIds.includes(itineraryStop(item, 'place').id); } catch { return false; }
  }).sort((a, b) => recommendedIds.indexOf(itineraryStop(a, 'place').id) - recommendedIds.indexOf(itineraryStop(b, 'place').id));
  for (const [items, type] of [[[...recommendedPlaces, ...shortlistPlaces(places, interests, origin)], 'place'], [events, 'event']]) {
    for (const item of items) {
      try {
        const stop = itineraryStop(item, type);
        if (!stop.location) { if (type === 'event') skippedEvents++; continue; }
        if (ids.has(stop.id)) continue;
        if (type === 'event' && ([3, 4, 5, 6].includes(item.status) || !Number.isFinite(stop.start) ||
            !Number.isFinite(stop.end) || stop.end <= stop.start || stop.start < start || stop.end > end)) { skippedEvents++; continue; }
        if (type === 'place') stop.duration = Number.isInteger(item.duration) && item.duration >= 1 && item.duration <= 1440 ? item.duration : estimatedVisitMinutes(item.category, pace);
        candidates.push({ stop, category: item.category || type, interests: type === 'place' ? matchingInterests(item.category, interests) : [], order: candidates.length });
        ids.add(stop.id);
      } catch { if (type === 'event') skippedEvents++; }
    }
  }
  for (const candidate of candidates) {
    candidate.preference = preference(candidate.stop.id);
    const advice = recommendations.find(value => value.id === candidate.stop.id);
    if (candidate.stop.type === 'place' && advice) {
      if (advice.preferredTime === 'any') delete candidate.stop.visitPreference;
      else candidate.stop.visitPreference = { period: advice.preferredTime, category: candidate.category };
    }
  }
  const pool = [...candidates.filter(c => c.stop.type !== 'event' || c.mandatory), ...candidates.filter(c => c.stop.type === 'event' && !c.mandatory)
    .sort((a,b) => b.preference - a.preference || a.stop.start - b.stop.start).slice(0, 12)];
  if (recommendedIds.length) pool.sort((a, b) => b.preference - a.preference || a.order - b.order);
  return { pool, skippedEvents };
}

export async function generateDayPlan({ day, startTime, endTime, timeZone, pace = 'balanced', interests = [], origin = null, returnTrip = null, pause = null, required = [], fixed = [], places = [], events = [], recommendedIds = [], recommendations = [] },
  { signal, fetchResponse = fetch, onProgress = () => {} } = {}) {
  const start = timeZone && localInstant(day, startTime, timeZone);
  const end = timeZone && localInstant(day, endTime, timeZone);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Object.hasOwn(paces, pace) ||
      !Array.isArray(interests) || interests.some(id => !interestIds.includes(id)) || !Array.isArray(required) || !Array.isArray(fixed) ||
      !Array.isArray(recommendedIds) || recommendedIds.length > 8 || recommendedIds.some(id => typeof id !== 'string' || id.length > 2200) ||
      !Array.isArray(recommendations) || recommendations.length > 8 || recommendations.some(value => typeof value?.id !== 'string' ||
        value.id.length > 2200 || !['any', ...visitPeriods].includes(value.preferredTime)) ||
      !validReturnTrip(returnTrip) || origin !== null && !eventLocation(origin?.latitude, origin?.longitude)) throw Error('Invalid planning options');
  const returnDeadline = returnTrip ? end - returnTrip.bufferMinutes * 60000 : end;
  if (returnDeadline <= start) throw Error('Invalid planning options');
  const destination = returnTrip && returnStop(returnTrip.point, 'Return', returnDeadline);
  const windows = pauseWindows(pause, day, timeZone, start, returnDeadline).filter(window => !fixed.some(stop => stop.type === 'pause' &&
    (window.key && stop.pauseKey ? window.key === stop.pauseKey : window.kind === stop.pauseKind && window.start === stop.start && window.end === stop.end)));
  const pauseOptions = windows[0] ?? null;
  const multiplePauses = windows.length > 1;
  signal?.throwIfAborted();
  const profile = paces[pace];
  const blocked = [...required, ...fixed].find(sourceBlocked);
  if (blocked) return { stops: [], entries: [], requiredConflict: { code: 'source-status', stop: blocked } };
  interests = normalizeInterests(interests);
  recommendedIds = [...new Set([...recommendations.map(value => value.id), ...recommendedIds])].slice(0, 8);
  const timingContext = { day, timeZone, start, end: returnDeadline };
  const { pool, skippedEvents } = prepareDayCandidates({ required, fixed, places, events, interests, origin, pace, start, end, recommendedIds, recommendations });
  const stops = [], entries = [], legs = [], categories = new Set(), routes = new Map();
  let checks = 0, failedRoutes = 0, limited = false, finalReturn, finalPause, visitCount = 0;
  async function legTo(from, to) {
    const key = JSON.stringify([from.location, to.location]);
    if (!routes.has(key)) {
      if (checks >= (required.length || fixed.length || multiplePauses ? 48 : 24)) { limited = true; return null; }
      checks++;
      routes.set(key, walkingLegs([from, to], { signal, fetchResponse }).then(([leg]) => {
        if (leg.status !== 'ok' || !Number.isFinite(leg.duration) || leg.duration < 0 || !Number.isFinite(leg.distance) || leg.distance < 0) {
          failedRoutes++;
          return null;
        }
        return leg;
      }));
    }
    const cached = await routes.get(key);
    return cached && { ...cached, from, to };
  }
  const pauseEntry = (stop, timing) => ({ stop, ...timing, hours: 'pause', walkingMinutes: 0, variety: false, interests: [] });
  async function evaluateVariant(candidate, placement) {
    const anchor = stops.at(-1) ?? (origin ? withStartingPoint([candidate.stop], origin, 'Start')[0] : null);
    const before = placement === 'before' ? plannedPause(pauseOptions, anchor?.location ?? candidate.stop.location) : null;
    const bridge = before && anchor ? (await walkingLegs([anchor, before], { signal, fetchResponse }))[0] : null;
    const trial = withStartingPoint([...stops, ...(before ? [before] : []), candidate.stop], origin, 'Start');
    const from = trial.at(-2);
    const leg = from ? await legTo(from, candidate.stop) : null;
    if (from && !leg || leg && Math.ceil(leg.duration / 60) > profile.walk) return null;
    signal?.throwIfAborted();
    const trialLegs = [...legs, ...(bridge ? [bridge] : []), ...(leg ? [leg] : [])];
    const times = arrivalTimes(trial, trialLegs, start);
    const timing = times.at(-1), beforeTiming = before && times.at(-2);
    if (beforeTiming && (beforeTiming.reason || beforeTiming.late > 0)) return null;
    if (timing.reason || timing.late > 0 || timing.departure > end || timing.waiting > 60) return null;
    const hours = candidate.stop.type === 'place' ? visitOpeningState(candidate.stop.hours, timing.arrival, timing.departure, timeZone).state : 'event';
    if (!['fits', 'unknown', 'event'].includes(hours)) return null;
    let tail;
    if (placement === 'after') {
      const stop = plannedPause(pauseOptions, candidate.stop.location);
      const pauseLeg = (await walkingLegs([candidate.stop, stop], { signal, fetchResponse }))[0];
      const pauseTiming = arrivalTimes([...trial, stop], [...trialLegs, pauseLeg], start).at(-1);
      if (pauseTiming.reason || pauseTiming.late > 0 || pauseTiming.departure > end) return null;
      tail = { stop, leg: pauseLeg, timing: pauseTiming };
    }
    const departure = tail?.timing.departure ?? timing.departure;
    let back;
    if (destination) {
      if (departure > returnDeadline) return null;
      const returnLeg = await legTo(tail?.stop ?? candidate.stop, destination);
      signal?.throwIfAborted();
      if (!returnLeg || Math.ceil(returnLeg.duration / 60) > profile.walk) return null;
      const arrival = departure + Math.ceil(returnLeg.duration / 60) * 60000;
      if (arrival > returnDeadline) return null;
      back = { stop: destination, leg: returnLeg, arrival, deadline: returnDeadline, bufferMinutes: returnTrip.bufferMinutes };
    }
    const walking = leg ? Math.ceil(leg.duration / 60) : 0;
    const variety = !categories.has(candidate.category);
    const score = candidate.preference + visitPreferenceScore(candidate.stop, timing.visitStart, timingContext) +
      (hours === 'fits' ? 12 : hours === 'event' ? 24 : 0) + (candidate.interests.length ? 12 : 0) + (variety ? 5 : 0) - walking * .2 - timing.waiting * .15 - candidate.order * .01;
    return { candidate, leg, timing, hours, walking, variety, score, back, tail, before, beforeTiming, bridge };
  }
  async function evaluate(candidate) {
    if (!pauseOptions || stops.some(stop => stop.type === 'pause')) return evaluateVariant(candidate, 'none');
    // Reserve a break after each trial visit; commit it before a later visit
    // when it no longer fits afterward. Every trial already includes its cost.
    const after = await evaluateVariant(candidate, 'after');
    return after ?? evaluateVariant(candidate, 'before');
  }
  if (required.length || fixed.length || multiplePauses) {
    const result = await planRequiredVisits({ candidates: pool, start, end, timeZone, origin, destination,
      returnDeadline, returnTrip, pauseOptions: multiplePauses ? windows : pauseOptions, profile, interests }, { legTo, signal, onProgress });
    return { ...result, failedRoutes, skippedEvents, limited: limited || result.limited,
      ...(result.requiredConflict && limited && { requiredConflict: { code: 'search-limit' } }) };
  }
  while (visitCount < profile.stops && pool.length) {
    signal?.throwIfAborted();
    const point = stops.at(-1)?.location || origin;
    const now = entries.at(-1)?.departure || start;
    const ranked = pool.filter(c => c.stop.type !== 'event' || c.stop.start >= now).map(c => ({ candidate: c,
      priority: (c.stop.type === 'event' ? 18 - (c.stop.start - now) / 600000 :
        visitOpeningState(c.stop.hours, now, now + c.stop.duration * 60000, timeZone).state === 'fits' ? 10 : 0) -
        distance(point, c.stop.location) * 2 + c.preference + visitPreferenceScore(c.stop, now, timingContext) +
        (c.interests.length ? 12 : 0) + (!categories.has(c.category) ? 2 : 0) }))
      .sort((a,b) => b.priority - a.priority || a.candidate.order - b.candidate.order).map(c => c.candidate);
    let chosen;
    for (let offset = 0; offset < ranked.length && !chosen; offset += 4) {
      const options = (await Promise.all(ranked.slice(offset, offset + 4).map(evaluate))).filter(Boolean);
      chosen = options.sort((a,b) => b.score - a.score)[0];
    }
    if (!chosen) break;
    if (chosen.before) {
      stops.push(chosen.before); if (chosen.bridge) legs.push(chosen.bridge); entries.push(pauseEntry(chosen.before, chosen.beforeTiming));
    }
    stops.push(chosen.candidate.stop);
    visitCount++;
    if (chosen.leg) legs.push(chosen.leg);
    finalReturn = chosen.back;
    finalPause = chosen.tail;
    entries.push({ stop: chosen.candidate.stop, ...chosen.timing, hours: chosen.hours, walkingMinutes: chosen.walking, variety: chosen.variety, interests: chosen.candidate.interests });
    categories.add(chosen.candidate.category);
    pool.splice(pool.indexOf(chosen.candidate), 1);
    onProgress({ stops: visitCount, routeChecks: checks });
  }
  signal?.throwIfAborted();
  if (finalPause) { stops.push(finalPause.stop); legs.push(finalPause.leg); entries.push(pauseEntry(finalPause.stop, finalPause.timing)); }
  const routeLegs = finalReturn ? [...legs, finalReturn.leg] : legs;
  return { stops, entries, legs: routeLegs, start, end, finish: finalReturn?.arrival ?? entries.at(-1)?.departure ?? start,
    ...(returnTrip && { returnTrip: finalReturn ?? null }),
    ...(pauseOptions && { pause: stops.find(stop => stop.type === 'pause') ?? null }),
    walkingMinutes: routeLegs.reduce((sum, leg) => sum + Math.ceil(leg.duration / 60), 0),
    interests, walkingLimit: profile.walk, failedRoutes, limited, skippedEvents, unverifiedHours: entries.filter(entry => entry.hours === 'unknown').length };
}
