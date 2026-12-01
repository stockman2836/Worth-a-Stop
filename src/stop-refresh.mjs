import { itineraryStop } from './itinerary.mjs';
import { verification, validSourceUrl } from './stop-verification.mjs';
import { pauseVenue } from './planned-pause.mjs';
import { validVisitorInfo } from './place-knowledge-data.mjs';
import { validOfficialVisitorInfo, validTicketDiagnostics } from './official-visitor-data.mjs';

export async function refreshSelectedStops(stops, timeZone, { signal, fetchResponse = fetch, now = Date.now, placesOnly = false } = {}) {
  const selected = stops.flatMap((stop, index) => stop.completed || placesOnly && stop.type !== 'place' || stop.type === 'pause' && !pauseVenue(stop) ? [] :
    [{ key: String(index), type: stop.type === 'event' ? 'event' : 'osm', url: pauseVenue(stop)?.url ?? stop.url,
      ...(stop.type === 'event' && { start: stop.start }) }]);
  const checks = new Map();
  const items = selected.filter(item => { if (validSourceUrl(item.url)) return true; checks.set(item.key, { ...item, state: 'unsupported', checkedAt: now() }); return false; });
  for (let offset = 0; offset < items.length; offset += 20) {
    signal?.throwIfAborted();
    const batch = items.slice(offset, offset + 20);
    try {
      const response = await fetchResponse('/api/stop-refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeZone, items: batch }), signal });
      if (!response.ok) throw Error('Refresh unavailable');
      const data = await response.json();
      if (!Array.isArray(data.checks) || data.checks.length !== batch.length || new Set(data.checks.map(check => check.key)).size !== batch.length) throw Error('Invalid checks');
      for (const item of batch) {
        const check = data.checks.find(value => value.key === item.key && value.url === item.url);
        if (!check || !['checked', 'unavailable', 'not-found', 'ambiguous', 'unsupported'].includes(check.state) ||
            !Number.isFinite(check.checkedAt) || check.checkedAt < 0 || check.checkedAt > now() + 60000 ||
            check.hours != null && (typeof check.hours !== 'string' || check.hours.length > 2000) ||
            Object.hasOwn(check, 'visitorInfo') && check.visitorInfo !== null && !validVisitorInfo(check.visitorInfo, item.url) ||
            check.officialInfo != null && !validOfficialVisitorInfo({ ...check.officialInfo,
              state: check.officialInfo.state === 'unavailable' && check.officialInfo.facts?.length === 0 ? 'checked' : check.officialInfo.state }, item.url) ||
            check.state === 'checked' && !['available', 'cancelled', 'postponed', 'sold-out', 'online', 'closed'].includes(check.availability) ||
            check.state === 'checked' && item.type === 'osm' && !Object.hasOwn(check, 'hours') ||
            check.state === 'checked' && item.type === 'event' && check.availability === 'available' && !Object.hasOwn(check, 'start') ||
            Object.hasOwn(check, 'start') && (!Number.isFinite(check.start) || !Number.isFinite(check.end) || check.end <= check.start)) throw Error('Invalid check');
      }
      for (const check of data.checks) {
        const { ticketDiagnostics, ...record } = check;
        checks.set(check.key, { ...record, ...(validTicketDiagnostics(ticketDiagnostics, check.url) && { ticketDiagnostics }) });
      }
    } catch { signal?.throwIfAborted(); for (const item of batch) checks.set(item.key, { ...item, state: 'unavailable', checkedAt: now() }); }
  }
  signal?.throwIfAborted();
  const rows = [];
  const updated = stops.map((stop, index) => {
    const check = checks.get(String(index)); if (!check) return stop;
    const confirmed = check.state === 'checked';
    const info = verification({ state: check.state, attemptedAt: now(), confirmedAt: confirmed ? check.checkedAt : stop.verification?.confirmedAt ?? null,
      availability: confirmed ? check.availability : stop.verification?.availability ?? 'unknown', source: check.url });
    const changed = { ...stop, verification: info };
    if (stop.type === 'place' && check.ticketDiagnostics) changed.ticketDiagnostics = check.ticketDiagnostics;
    if (confirmed && stop.type === 'event' && Number.isFinite(check.start)) { changed.start = check.start; changed.end = check.end; }
    if (confirmed && stop.type !== 'event' && Object.hasOwn(check, 'hours')) {
      changed.hours = check.hours;
      if (stop.type === 'place' && Object.hasOwn(check, 'visitorInfo')) changed.visitorInfo = check.visitorInfo;
      if (stop.type === 'place' && Object.hasOwn(check, 'officialInfo')) {
        const publication = check.officialInfo;
        // A partial crawl can introduce quotes when none were saved; it cannot
        // replace an earlier snapshot with fewer pages or relabel its date.
        if (publication === null || publication.state === 'checked' || publication.state === 'incomplete' && !stop.officialInfo &&
            (publication.facts.length || publication.ticketTables?.length || publication.ticketOffers?.length)) changed.officialInfo = publication;
      }
      if (pauseVenue(stop)) changed[stop.pauseKind === 'rest' ? 'restVenue' : 'mealVenue'] = { ...pauseVenue(stop), hours: check.hours };
    }
    const next = { ...itineraryStop(changed, stop.type), duration: stop.duration };
    rows.push({ before: stop, after: next, state: check.state, officialState: check.officialInfo?.state, ticketDiagnostics: check.ticketDiagnostics,
      changed: stop.hours !== next.hours || stop.start !== next.start ||
      stop.end !== next.end || (stop.verification?.availability ?? 'unknown') !== info.availability ||
      stop.visitorInfo?.fee !== next.visitorInfo?.fee || stop.visitorInfo?.reservation !== next.visitorInfo?.reservation ||
      JSON.stringify(stop.officialInfo?.facts) !== JSON.stringify(next.officialInfo?.facts) ||
      JSON.stringify(stop.officialInfo?.ticketTables) !== JSON.stringify(next.officialInfo?.ticketTables) ||
      JSON.stringify(stop.officialInfo?.ticketOffers) !== JSON.stringify(next.officialInfo?.ticketOffers) || stop.officialInfo?.website !== next.officialInfo?.website });
    return next;
  });
  return { stops: updated, rows, duplicate: new Set(updated.map(stop => stop.id)).size !== updated.length };
}
