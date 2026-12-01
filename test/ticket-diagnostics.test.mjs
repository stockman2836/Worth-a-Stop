import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { validTicketDiagnostics } from '../src/official-visitor-data.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';

const website = 'https://museum.example/', provider = 'https://tickets.example/museum', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Town Museum'], wikidata: 'Q31' };
const document = (html, url = website) => ({ url: new URL(url), html });
const schema = (qid = 'Q31', extra = {}) => '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'Museum', '@id': '#museum', sameAs: 'https://www.wikidata.org/wiki/' + qid, name: 'Town Museum', url: website, offers: { '@id': '#offer' } },
  { '@type': 'Offer', '@id': '#offer', name: 'Adult admission ticket', price: 20, priceCurrency: 'EUR', ...extra },
] }) + '</script>';

test('diagnoses missing and unsupported schema separately from rejected identity, price and conditions', async () => {
  for (const [html, reason, schemaState] of [
    ['<p>No recognised price here.</p>', undefined, 'none'], ['<script type="application/ld+json">{broken</script>', undefined, 'unusable'],
    [schema('Q32'), 'unconfirmed-place', 'supported'], [schema('Q31', { priceCurrency: undefined }), 'invalid-values', 'supported'],
    [schema('Q31', { eligibleRegion: 'EU' }), 'unsupported-conditions', 'supported'],
    [schema('Q31', { priceSpecification: { '@type': 'PriceSpecification', price: 99, priceCurrency: 'EUR' } }), 'conflicting-conditions', 'supported'],
  ]) {
    const read = createOfficialVisitorReader({ now: () => 1000, readPage: async () => document(html) });
    const value = await read(website, { identity }), report = value.ticketDiagnostics;
    assert.equal(validTicketDiagnostics(report, source), true);assert.equal(report.pages[0].schema, schemaState);
    if (reason) assert(report.pages[0].reasons.includes(reason), JSON.stringify(report));
    assert.equal(report.pages[0].accepted, 0);assert.equal(JSON.stringify(report).includes('@graph'), false);
  }
});

test('cached reports retain page retrieval dates and are rebound independently for shared-website venues', async () => {
  let now = 1000, calls = 0;
  const read = createOfficialVisitorReader({ now: () => now, readPage: async () => { calls++;return document(schema()); } });
  const first = await read(website, { identity });now = 2000;
  const second = await read(website, { identity: { ...identity, source: source + '1', wikidata: 'Q32' } });
  assert.equal(first.ticketDiagnostics.pages[0].accepted, 1);assert.equal(second.ticketDiagnostics.pages[0].accepted, 0);
  assert(second.ticketDiagnostics.pages[0].reasons.includes('unconfirmed-place'));
  assert.equal(second.ticketDiagnostics.checkedAt, 1000);assert.equal(second.ticketDiagnostics.pages[0].checkedAt, 1000);assert.equal(calls, 1);
  assert.equal((await read(website, { identity })).ticketDiagnostics.pages[0].accepted, 1);
});

test('provider failures and blocked redirects identify the requested source and retain its venue referral', async () => {
  for (const blocked of [false, true]) {
    const read = createOfficialVisitorReader({ now: () => 1000, readPage: async url => {
      if (url.href === website) return document(`<a href="${provider}">Tickets</a>`);
      if (blocked) return document('', 'https://unlisted.example/');throw Error('Network failed, private debug text');
    } });
    const report = (await read(website, { identity })).ticketDiagnostics;
    assert.equal(report.pages.length, 2);assert.equal(report.pages[1].state, blocked ? 'blocked' : 'unavailable');
    assert.equal(report.pages[1].url, provider);assert.equal(report.pages[1].referral.from, website);
    assert.equal(validTicketDiagnostics(report, source), true);assert.equal(JSON.stringify(report).includes('private debug text'), false);
  }
});

test('deadline reports distinguish an interrupted read from queued pages that were never checked', async () => {
  const read = createOfficialVisitorReader({ timeout: 5, readPage: async (url, redirects, { signal }) => {
    if (url.href === website) return document(`<a href="/visit">Visitor information</a><a href="/prices">Prices</a><a href="${provider}">Tickets</a>`);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 30);
      signal.addEventListener('abort', () => { clearTimeout(timer);reject(signal.reason); }, { once: true });
    });return document('', url.href);
  } });
  const result = await read(website, { identity }), report = result.ticketDiagnostics;
  assert.equal(result.state, 'incomplete');assert.equal(report.limited, true);
  assert.deepEqual(report.pages.map(page => page.state), ['read', 'deadline', 'not-read', 'not-read']);
  assert.equal(validTicketDiagnostics(report, source), true);
});

test('source offer limits are disclosed without reporting the selected sample as the entire programme', async () => {
  const data = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Museum', sameAs: 'https://www.wikidata.org/wiki/Q31', offers: Array.from({ length: 7 }, (_,i) => ({ '@type': 'Offer', name: 'Admission ticket ' + i, price: i + 1, priceCurrency: 'EUR' })) },
  ] };
  const read = createOfficialVisitorReader({ readPage: async () => document('<script type="application/ld+json">' + JSON.stringify(data) + '</script>') });
  const value = await read(website, { identity });assert.equal(value.ticketOffers.length, 6);
  assert.equal(value.ticketDiagnostics.pages[0].seen, 7);assert.equal(value.ticketDiagnostics.pages[0].accepted, 6);assert.equal(value.ticketDiagnostics.limited, true);
});

test('no recorded website and failed OSM lookup remain distinct', async () => {
  const request = { timeZone: 'UTC', items: [{ key: '0', type: 'osm', url: source }] };
  const missing = await createStopRefresh({ now: () => 1000, query: async () => [{ type: 'node', id: 31, tags: {} }] })(request);
  assert.equal(missing.checks[0].ticketDiagnostics.state, 'no-website');
  const failed = await createStopRefresh({ now: () => 2000, query: async () => { throw Error('offline'); } })(request);
  assert.equal(failed.checks[0].ticketDiagnostics.state, 'osm-unavailable');
  for (const value of [missing, failed]) assert.equal(validTicketDiagnostics(value.checks[0].ticketDiagnostics, source), true);
});

test('latest failed diagnostics can be reviewed and saved without relabelling or replacing an earlier price snapshot', async () => {
  const oldInfo = { source, website, state: 'checked', checkedAt: 1000, facts: [{ text: 'Admission tickets cost €20.', language: 'en', url: website }] };
  const old = { ...itineraryStop({ name: 'Museum', url: source, hours: '24/7', officialInfo: oldInfo }, 'place'), duration: 30 };
  const server = createStopRefresh({ now: () => 2000, query: async () => [{ type: 'node', id: 31, tags: { website, opening_hours: '24/7' } }], readPage: async () => { throw Error('offline'); } });
  const result = await refreshSelectedStops([old], 'UTC', { fetchResponse: async (_url, options) => Response.json(await server(JSON.parse(options.body))) });
  assert.equal(old.ticketDiagnostics, undefined);assert.equal(result.rows[0].ticketDiagnostics.pages[0].state, 'unavailable');
  assert.deepEqual(result.stops[0].officialInfo, oldInfo);assert.equal(result.stops[0].ticketDiagnostics.checkedAt, 2000);
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key,value) => values.set(key,value) }, store = itineraryStore(89116, storage);
  store.add('2030-06-10',old);store.refresh('2030-06-10',result.stops,[old]);
  const restored = itineraryStore(89116, storage).read('2030-06-10').stops[0];
  assert.equal(restored.officialInfo.checkedAt, 1000);assert.equal(restored.ticketDiagnostics.checkedAt, 2000);
  const request = recommendationRequest({ id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 },
    { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: null },
    { places: [{ ...restored, latitude: 0, longitude: 0 }], events: [] }, { language: 'en', pace: 'balanced', interests: [] });
  assert.equal(request.places[0].ticketDiagnostics, undefined);
});

test('unsafe or malformed auxiliary reports are ignored without discarding healthy source hours', async () => {
  const valid = (await createOfficialVisitorReader({ now: () => 1000, readPage: async () => document('') })(website, { identity })).ticketDiagnostics;
  for (const invalid of [{ ...valid, source: source + '1' }, { ...valid, pages: [{ ...valid.pages[0], url: 'javascript:alert(1)' }] },
    { ...valid, pages: [{ ...valid.pages[0], kind: 'provider', url: provider }] }, { ...valid, pages: [{ ...valid.pages[0], reasons: ['invented'] }] }]) {
    assert.equal(validTicketDiagnostics(invalid, source), false);
    const old = { ...itineraryStop({ name: 'Museum', url: source, hours: '24/7' }, 'place'), duration: 30 };
    const result = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [{ key: '0', url: source, state: 'checked',
      checkedAt: 1000, hours: '10:00-18:00', availability: 'available', ticketDiagnostics: invalid }] }) });
    assert.equal(result.stops[0].hours, '10:00-18:00');assert.equal(result.stops[0].ticketDiagnostics, undefined);
  }
});
