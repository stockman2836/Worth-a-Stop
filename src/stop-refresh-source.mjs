import { load } from 'cheerio';
import { page } from './official-calendars.mjs';
import { publishedEvents } from './official-events.mjs';
import { overpassQuery } from './overpass.mjs';
import { localInstant } from './opening-hours.mjs';
import { validSourceUrl } from './stop-verification.mjs';
import { visitorInfoFromTags } from './place-knowledge-data.mjs';
import { visitorWebsite } from './official-visitor-data.mjs';
import { createOfficialVisitorReader } from './official-visitor.mjs';

const osm = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/([1-9]\d{0,15})$/;
export function validRefreshRequest(value) {
  if (!value || typeof value.timeZone !== 'string' || !Array.isArray(value.items) || !value.items.length || value.items.length > 20) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: value.timeZone }); } catch { return false; }
  return new Set(value.items.map(item => item?.key)).size === value.items.length && value.items.every(item => {
    if (!item || typeof item.key !== 'string' || !/^\d{1,6}$/.test(item.key) || !['osm', 'event'].includes(item.type) || typeof item.url !== 'string' || item.url.length > 2000) return false;
    return validSourceUrl(item.url) && (item.type !== 'event' || item.start === null || Number.isFinite(item.start));
  });
}
function instant(value, zone) {
  if (typeof value !== 'string') return null;
  const day = value.slice(0, 10), date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/i.test(value)) return Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
  const match = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::([0-5]\d))?$/.exec(value);
  const time = match && localInstant(match[1], match[2], zone);
  return Number.isFinite(time) ? time + Number(match[3] || 0) * 1000 : null;
}
function eventRecords(document, zone) {
  const $ = load(document.html), records = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if ([].concat(node['@type'] || []).some(type => /Event$/.test(type)) && !node.eventSchedule) {
      const url = node.url ? new URL(node.url, document.url).href : document.url.href;
      const eventStatus = typeof node.eventStatus === 'object' ? node.eventStatus?.['@id'] : node.eventStatus;
      const offers = [].concat(node.offers || []);
      const status = /EventCancelled$/.test(eventStatus) ? 'cancelled' : /EventPostponed$/.test(eventStatus) ? 'postponed' :
        /OnlineEventAttendanceMode$/.test(node.eventAttendanceMode) || /EventMovedOnline$/.test(eventStatus) ? 'online' :
        offers.length && offers.every(offer => /SoldOut$/.test(offer?.availability)) ? 'sold-out' :
        eventStatus && !/Event(?:Scheduled|Rescheduled)$/.test(eventStatus) ? 'unknown' : 'available';
      records.push({ url, start: instant(node.startDate, zone), end: instant(node.endDate, zone), previous: instant(node.previousStartDate, zone), availability: status });
      // An unavailable parent event must not be reconfirmed as available by
      // an old nested session which omits its own status.
      if (!['available', 'unknown'].includes(status)) return;
    }
    if (node['@graph']) visit(node['@graph']);
    if (node.subEvent) visit(node.subEvent);
    if (node.itemListElement) visit(node.itemListElement);
    if (node.item) visit(node.item);
  }
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    try { visit(JSON.parse($(script).text())); } catch { /* An unsupported block cannot confirm a change. */ }
  }
  if (!records.length) for (const event of publishedEvents(document)) records.push({ url: event.url, start: instant(event.begin, zone), end: instant(event.end, zone), previous: null, availability: 'available' });
  return records;
}

export function createStopRefresh({ query = overpassQuery, readPage = page, now = Date.now, selectFragments } = {}) {
  const readVisitor = createOfficialVisitorReader({ readPage, now, selectFragments });
  const cache = new Map();
  function save(key, value, ttl = 300000) { if (cache.size >= 200) cache.delete(cache.keys().next().value); cache.set(key, { value, expires: now() + ttl }); return value; }
  const cached = key => cache.get(key)?.expires > now() ? cache.get(key).value : undefined;
  return async function refresh(request, { signal } = {}) {
    if (!validRefreshRequest(request)) throw Error('Invalid refresh request');
    signal?.throwIfAborted();
    const results = new Map(), missing = new Map();
    for (const item of request.items.filter(item => item.type === 'osm')) {
      const match = osm.exec(item.url), saved = cached(item.url);
      if (!match) results.set(item.key, { state: 'unsupported', checkedAt: now() });
      else if (saved) results.set(item.key, saved);
      else missing.set(item.url, match);
    }
    if (missing.size) {
      try {
        const statements = [...missing.values()].map(match => `${match[1]}(${match[2]});`).join('');
        const elements = await query(`(${statements});out tags;`, { signal, queryTimeout: 6 });
        signal?.throwIfAborted();
        const byId = new Map(elements.map(element => [`https://www.openstreetmap.org/${element.type}/${element.id}`, element]));
        for (const url of missing.keys()) {
          const element = byId.get(url), tags = element?.tags;
          const checkedAt = now();
          const value = !element ? { state: 'not-found', checkedAt: now() } : !tags || typeof tags !== 'object' ? { state: 'unavailable', checkedAt: now() } :
            { state: 'checked', checkedAt, hours: typeof tags.opening_hours === 'string' && tags.opening_hours.length <= 2000 ? tags.opening_hours : null,
              visitorInfo: visitorInfoFromTags(tags, url, checkedAt),
              website: visitorWebsite(tags.website) || visitorWebsite(tags['contact:website']),
              identity: { source: url, names: [tags.name, tags['name:en'], tags['name:ru']].filter(value => typeof value === 'string' && value.trim() && value.length <= 500),
                ...(/^Q[1-9]\d*$/.test(tags.wikidata) && { wikidata: tags.wikidata }) },
              availability: ['no', 'private'].includes(tags.access) || tags.disused === 'yes' || tags.abandoned === 'yes' || tags['disused:amenity'] || tags['abandoned:amenity'] ? 'closed' : 'available' };
          save(url, value, value.state === 'checked' ? 300000 : 60000);
        }
      } catch { signal?.throwIfAborted(); for (const url of missing.keys()) save(url, { state: 'unavailable', checkedAt: now() }, 60000); }
      for (const item of request.items.filter(item => item.type === 'osm' && missing.has(item.url))) results.set(item.key, cached(item.url));
    }
    // Only selected, freshly identified mapped objects supply website URLs.
    // Website failure cannot invalidate a successful OSM hours check.
    const websites = [...new Set([...results.values()].filter(value => value.state === 'checked' && value.website).map(value => value.website))];
    const publications = new Map();
    const visitorSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10000)]);
    let nextWebsite = 0;
    async function visitorWorker() {
      while (nextWebsite < websites.length) {
        const website = websites[nextWebsite++];
        const identities = [...results.values()].filter(value => value.website === website && value.identity).map(value => value.identity);
        try { visitorSignal.throwIfAborted(); publications.set(website, await readVisitor(website, { signal: visitorSignal, identities })); }
        catch { signal?.throwIfAborted(); publications.set(website, { website, state: 'unavailable', checkedAt: now(), facts: [] }); }
      }
    }
    await Promise.all([visitorWorker(), visitorWorker()]);
    for (const [key, value] of results) {
      const source = request.items.find(item => item.key === key).url;
      if (!osm.test(source)) continue;
      if (value.state !== 'checked') {
        results.set(key, { ...value, ticketDiagnostics: { source, website: null, checkedAt: value.checkedAt, state: 'osm-unavailable', limited: false, pages: [] } });continue;
      }
      const publication = publications.get(value.website);
      const { identity, ...record } = value;
      const { publicationsBySource, ticketOffersBySource, ticketDiagnosticsBySource, ...sharedSnapshot } = publication ?? {};
      const { ticketDiagnostics: scopedDiagnostics, ...snapshot } = publicationsBySource?.get(source) ?? sharedSnapshot;
      const offers = ticketOffersBySource?.get(identity?.source);
      const diagnostics = ticketDiagnosticsBySource?.get(source) ?? { source, website: value.website ?? null,
        checkedAt: publication?.checkedAt ?? value.checkedAt, state: value.website ? 'not-started' : 'no-website',
        limited: Boolean(value.website && visitorSignal.aborted), pages: [] };
      results.set(key, { ...record, ticketDiagnostics: diagnostics, officialInfo: publication ? { ...snapshot, source,
        ...(offers?.length && { ticketOffers: offers }) } : null });
    }
    const urls = [...new Set(request.items.filter(item => item.type === 'event').map(item => item.url))];
    for (let at = 0; at < urls.length; at += 2) {
      await Promise.all(urls.slice(at, at + 2).map(async url => {
        const key = request.timeZone + ':' + url;
        let document = cached(key);
        if (!document) {
          try { const data = await readPage(new URL(url)); signal?.throwIfAborted(); document = save(key, { state: 'checked', checkedAt: now(), records: eventRecords(data, request.timeZone), finalUrl: data.url.href }); }
          catch { signal?.throwIfAborted(); document = save(key, { state: 'unavailable', checkedAt: now() }, 60000); }
        }
        for (const item of request.items.filter(item => item.type === 'event' && item.url === url)) {
          if (document.state !== 'checked') { results.set(item.key, document); continue; }
          const records = document.records.filter(record => record.url === url || record.url === document.finalUrl);
          const exact = records.filter(record => record.start === item.start || record.previous !== null && record.previous === item.start);
          const matched = exact.length === 1 ? exact[0] : records.length === 1 && records[0].start === null && records[0].availability !== 'available' ? records[0] : null;
          const known = matched && matched.availability !== 'unknown' && (matched.availability !== 'available' || Number.isFinite(matched.start) && Number.isFinite(matched.end) && matched.end > matched.start);
          results.set(item.key, known ? { state: 'checked', checkedAt: document.checkedAt, availability: matched.availability,
            ...(Number.isFinite(matched.start) && Number.isFinite(matched.end) && matched.end > matched.start && { start: matched.start, end: matched.end }) } :
            { state: records.length ? 'ambiguous' : 'not-found', checkedAt: document.checkedAt });
        }
      }));
      signal?.throwIfAborted();
    }
    return { checks: request.items.map(item => ({ key: item.key, url: item.url, ...results.get(item.key) })) };
  };
}
