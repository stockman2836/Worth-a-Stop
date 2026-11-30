import { generateDayPlan, paces } from './auto-plan.mjs';
import { itineraryStop } from './itinerary.mjs';
import { eventLocation } from './event-location.mjs';
import { localInstant } from './opening-hours.mjs';
import { pauseWindows, plannedPause, matchesPause } from './planned-pause.mjs';
import { validReturnTrip, returnStop } from './return-trip.mjs';
import { withStartingPoint } from './starting-point.mjs';
import { walkingLegs } from './walking-legs.mjs';
import { sourceBlocked } from './stop-verification.mjs';
import { validOfficialVisitorInfo } from './official-visitor-data.mjs';

export function unvisitedCandidates(candidates, stops) {
  const completed = stops.filter(stop => stop.completed);
  const excluded = [...completed, ...stops.filter(sourceBlocked)];
  const places = new Set(excluded.filter(stop => stop.type === 'place').map(stop => stop.url));
  const events = new Set(excluded.filter(stop => stop.type === 'event').map(stop => stop.id));
  const publications = new Map(stops.filter(stop => !stop.completed && validOfficialVisitorInfo(stop.officialInfo, stop.url)).map(stop => [stop.url, stop.officialInfo]));
  return { ...candidates, places: candidates.places.filter(place => !places.has(place.url)).map(place => {
    const saved = publications.get(place.url);
    return saved && (!place.officialInfo || saved.checkedAt > place.officialInfo.checkedAt) ? { ...place, officialInfo: saved } : place;
  }),
    events: candidates.events.filter(event => {
      try { return !events.has(itineraryStop(event, 'event').id); } catch { return false; }
    }) };
}

export function unfinishedPause(settings, stops, day, zone) {
  if (Array.isArray(settings)) return settings.filter(row => !stops.some(stop => stop.completed && matchesPause(row, stop, day, zone)));
  return settings && stops.some(stop => stop.completed && matchesPause(settings, stop, day, zone)) ? null : settings;
}

// Reuse the day planner with the saved choices, not a new city-wide discovery.
// Existing events and breaks are commitments; ordinary places can be omitted,
// but every omission is returned for review before applying the proposal.
export async function replanRemainingDay(context, { time, point }, { timeZone, pace = 'balanced', interests = [], pause = null } = {},
  { signal, fetchResponse = fetch, onProgress = () => {} } = {}) {
  signal?.throwIfAborted();
  const fail = (code, stop) => ({ remainingConflict: { code, ...(stop && { stop }) }, stops: [], entries: [] });
  if (!timeZone) return fail('time-zone');
  const start = localInstant(context.day, time, timeZone), end = localInstant(context.day, context.endTime, timeZone);
  const previous = localInstant(context.day, context.startTime, timeZone);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || Number.isFinite(previous) && start < previous) return fail('time-window');
  if (!eventLocation(point?.latitude, point?.longitude)) return fail('current-point');
  if (!Object.hasOwn(paces, pace) || !validReturnTrip(context.returnTrip ?? null)) return fail('settings');
  const returnTrip = context.returnTrip ?? null, deadline = end - (returnTrip?.bufferMinutes ?? 0) * 60000;
  if (deadline <= start) return fail('return');
  const remaining = context.stops.filter(stop => !stop.completed);
  const blocked = remaining.find(stop => sourceBlocked(stop) && (stop.required || stop.type !== 'place'));
  if (blocked) return fail('source-status', blocked);
  const missed = remaining.find(stop => stop.type === 'event' && (!Number.isFinite(stop.start) || !Number.isFinite(stop.end) || stop.end <= stop.start || stop.start < start));
  if (missed) return fail('event-missed', missed);
  const fixed = remaining.filter(stop => ['event', 'pause'].includes(stop.type));
  const latePause = fixed.find(stop => stop.type === 'pause' && Math.max(start, stop.start) + stop.duration * 60000 > stop.end);
  if (latePause) return fail('pause', latePause);
  const pending = unfinishedPause(pause, context.stops, context.day, timeZone);
  const rows = (Array.isArray(pending) ? pending : pending ? [pending] : []).filter(row => !fixed.some(stop => matchesPause(row, stop, context.day, timeZone)));
  let settings = rows.length ? Array.isArray(pause) ? rows : rows[0] : null;
  let windows;
  try { windows = pauseWindows(settings, context.day, timeZone, start, deadline); }
  catch { return fail('pause'); }
  const places = remaining.filter(stop => stop.type === 'place' && !sourceBlocked(stop)).map(stop => ({ ...stop,
    latitude: stop.location?.latitude, longitude: stop.location?.longitude, category: 'attraction' }));
  if (!fixed.length && !places.length && windows.length) { fixed.push(...windows.map(window => plannedPause(window, point))); settings = null; }
  let result = await generateDayPlan({ day: context.day, startTime: time, endTime: context.endTime, timeZone,
    pace, interests, origin: point, returnTrip, pause: settings, required: remaining.filter(stop => stop.required),
    fixed, places, events: [] }, { signal, fetchResponse, onProgress });
  if (result.requiredConflict) return { ...result, remainingConflict: result.requiredConflict };
  if (!result.stops.length) {
    if (result.failedRoutes || result.limited) return fail(result.limited ? 'search-limit' : 'route');
    if (settings) return fail('pause');
    // A finished day may still need its final walk to the original destination.
    let back;
    if (returnTrip) {
      const destination = returnStop(returnTrip.point, 'Return', deadline);
      const route = withStartingPoint([destination], point, 'Start');
      const [leg] = await walkingLegs(route, { signal, fetchResponse });
      if (leg.status !== 'ok' || !Number.isFinite(leg.duration) || leg.duration < 0 || !Number.isFinite(leg.distance) || leg.distance < 0) return fail('route', destination);
      if (Math.ceil(leg.duration / 60) > paces[pace].walk) return fail('walk-limit', destination);
      const arrival = start + Math.ceil(leg.duration / 60) * 60000;
      if (arrival > deadline) return fail('return', destination);
      back = { stop: destination, leg, arrival, deadline, bufferMinutes: returnTrip.bufferMinutes };
    }
    result = { ...result, start, end, finish: back?.arrival ?? start, legs: back ? [back.leg] : [],
      walkingMinutes: back ? Math.ceil(back.leg.duration / 60) : 0, ...(back && { returnTrip: back }) };
  }
  signal?.throwIfAborted();
  const ids = new Set(result.stops.map(stop => stop.id));
  return { ...result, resume: { time, point: { ...point }, returnTrip },
    removed: remaining.filter(stop => !ids.has(stop.id)),
    completed: context.stops.filter(stop => stop.completed) };
}
