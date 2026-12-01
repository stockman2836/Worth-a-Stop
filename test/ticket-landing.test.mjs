import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialVisitorReader, visitorPublication } from '../src/official-visitor.mjs';
import { ticketOffers } from '../src/ticket-offers.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { validOfficialVisitorInfo, validTicketDiagnostics } from '../src/official-visitor-data.mjs';

const website = 'https://museum.example/', provider = 'https://tickets.example/museum', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Town Museum'], wikidata: 'Q31' }, referral = { from: website, to: provider };
const venue = (more = {}) => ({ '@type': 'Museum', '@id': '#museum', sameAs: 'https://www.wikidata.org/wiki/Q31', ...more });
const offer = (more = {}) => ({ '@type': 'Offer', '@id': '#adult', name: 'Adult admission ticket', price: '25.00', priceCurrency: 'EUR',
  url: provider, itemOffered: { '@id': '#museum' }, ...more });
const product = (more = {}) => ({ '@type': 'Product', '@id': '#ticket', name: 'Museum admission ticket', url: provider,
  description: 'Permanent collection only. Special exhibitions cost extra.', offers: { '@id': '#adult' }, ...more });
const document = (nodes, url = provider) => ({ url: new URL(url), html: '<html lang="en"><script type="application/ld+json">' +
  JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }) + '</script></html>' });
const parse = (nodes, options = {}) => ticketOffers(visitorPublication(document(nodes)).offerGraph, identity, website, { referral, ...options });

test('external admission offers can identify their exact landing page without WebPage metadata', () => {
  for (const nodes of [[venue(), offer()], [venue({ offers: { '@id': '#adult' } }), offer({ itemOffered: undefined })]]) {
    const found = parse(nodes);assert.equal(found.length, 1);assert.equal(found[0].price, '25.00');
    assert.equal(found[0].url, provider);assert.deepEqual(found[0].referral, referral);
    assert.deepEqual(ticketOffers(visitorPublication(document(nodes)).offerGraph, identity, website), []);
  }
  const found = parse([venue(), offer({ url: '/museum', mainEntityOfPage: provider })]);
  assert.equal(found.length, 1);assert.equal(found[0].url, provider);
});

test('venue-bound Products and Services retain parent qualifications and distinct ticket variants', () => {
  const nodes = [venue({ offers: { '@id': '#adult' } }), product({ category: 'Admission — adults 18+', validThrough: '2030-03-31' }),
    offer({ name: 'Online', itemOffered: { '@id': '#ticket' }, url: provider + '/adult' })];
  const found = parse(nodes);assert.equal(found.length, 1);assert.equal(found[0].url, provider + '/adult');
  assert.equal(found[0].name, 'Museum admission ticket — Online');assert(found[0].description.includes('exhibitions cost extra'));
  assert(found[0].conditions.some(condition => condition.field === 'category' && condition.value === 'Admission — adults 18+'));
  assert(found[0].conditions.some(condition => condition.field === 'validThrough' && condition.value === '2030-03-31'));
  const service = product({ '@type': 'Service', provider: { '@id': '#museum' }, category: 'Children under 6 with an adult',
    offers: [{ '@id': '#adult' }, { '@id': '#child' }] });
  const variants = parse([venue(), service, offer({ itemOffered: { '@id': '#ticket' }, url: undefined }),
    offer({ '@id': '#child', itemOffered: { '@id': '#ticket' }, name: 'Child', price: 0, url: provider + '/child' })]);
  assert.deepEqual(variants.map(value => value.price), ['25.00', '0']);
  assert(variants.every(value => value.conditions.some(condition => condition.value === 'Children under 6 with an adult')));
});

test('a provider domain, fragment, entity id or matching name alone cannot identify the landing ticket', () => {
  for (const url of [undefined, '', '#ticket', provider + '#ticket', 'https://tickets.example/', provider + '/other', provider + '?other=1', ['https://tickets.example/museum']])
    assert.deepEqual(parse([venue(), offer({ url })]), [], JSON.stringify(url));
  assert.deepEqual(parse([venue(), offer({ '@id': provider, url: undefined })]), []);
  assert.deepEqual(parse([venue(), product(), offer({ itemOffered: { '@id': '#ticket' } })]), []);
  for (const fields of [{ provider: undefined, brand: { '@id': '#museum' } }, { provider: undefined, areaServed: { '@id': '#museum' } }])
    assert.deepEqual(parse([venue(), product({ '@type': 'Service', ...fields }), offer({ itemOffered: { '@id': '#ticket' } })]), []);
  assert.deepEqual(parse([venue({ sameAs: 'https://www.wikidata.org/wiki/Q32' }), offer()]), []);
});

test('explicit page contradictions and shared foreign owners cannot be bypassed with a landing URL', () => {
  for (const fields of [{}, { mainEntity: { '@id': '#other' } }, { about: { '@id': '#other' }, mainEntity: { '@id': '#adult' } }]) {
    const diagnostics = {};
    assert.deepEqual(parse([venue(), offer(), { '@type': 'ItemPage', '@id': provider, ...fields }], { diagnostics }), []);
    assert(diagnostics.reasons.includes('unconfirmed-link'));
  }
  assert.deepEqual(parse([venue({ offers: { '@id': '#adult' } }), offer(),
    venue({ '@id': '#other', sameAs: 'https://www.wikidata.org/wiki/Q32', offers: { '@id': '#adult' } })]), []);
  for (const mainEntityOfPage of [provider + '/other', { '@id': 'https://other.example/' }, [provider, provider + '/other']])
    assert.deepEqual(parse([venue(), offer({ mainEntityOfPage })]), []);
  assert.deepEqual(parse([venue({ offers: { '@id': '#adult' } }), product(),
    offer({ itemOffered: { '@id': '#ticket' }, mainEntityOfPage: provider + '/other' })]), []);
});

test('recommendation tickets for another landing page stay excluded even when their venue identity is known', () => {
  const nodes = [venue(), offer(), venue({ '@id': '#other', sameAs: 'https://www.wikidata.org/wiki/Q32' }),
    offer({ '@id': '#otherOffer', itemOffered: { '@id': '#other' }, url: provider + '/other', price: 99 })];
  assert.deepEqual(parse(nodes).map(value => value.price), ['25.00']);
  assert.deepEqual(ticketOffers(visitorPublication(document(nodes)).offerGraph,
    { source: source + '1', names: [], wikidata: 'Q32' }, website, { referral }), []);
});

test('landing URLs do not bypass admission purpose, unsupported parent restrictions or ambiguous identities', () => {
  for (const fields of [{ name: 'Admission ticket holder souvenir' }, { name: 'Admission guided tour ticket' }, { '@type': ['Offer', 'Event'] },
    { eligibleRegion: 'EU' }, { priceCurrency: undefined }, { priceSpecification: { '@type': 'PriceSpecification', price: 99, priceCurrency: 'EUR' } }])
    assert.deepEqual(parse([venue(), offer(fields)]), []);
  for (const fields of [{ name: 'Admission ticket souvenir' }, { audience: { suggestedMinAge: 18 } }, { url: provider + '/other' }, { validThrough: '2030-02-31' }])
    assert.deepEqual(parse([venue({ offers: { '@id': '#adult' } }), product(fields), offer({ itemOffered: { '@id': '#ticket' } })]), []);
  assert.deepEqual(parse([venue(), offer(), offer({ price: 99 })]), []);
});

test('cached external landing data stays isolated by venue without following provider navigation', async () => {
  let now = 1000;const calls = [];
  const reader = createOfficialVisitorReader({ now: () => now, readPage: async url => {
    calls.push(url.href);
    return url.href === website ? { url, html: `<a href="${provider}">Tickets</a>` } :
      { ...document([venue(), offer()]), html: document([venue(), offer()]).html + '<a href="https://unlisted.example/">Buy tickets</a>' };
  } });
  const first = await reader(website, { identity });assert.equal(first.ticketOffers.length, 1);
  assert.equal(first.ticketDiagnostics.pages[1].accepted, 1);assert(validTicketDiagnostics(first.ticketDiagnostics, source));
  now = 2000;
  const other = await reader(website, { identity: { ...identity, source: source + '1', wikidata: 'Q32' } });
  assert.equal(other.ticketOffers, undefined);assert(other.ticketDiagnostics.pages[1].reasons.includes('unconfirmed-place'));
  const cached = await reader(website, { identity });assert.equal(cached.checkedAt, 1000);assert.deepEqual(cached.ticketOffers, first.ticketOffers);
  assert.deepEqual(calls, [website, provider]);
});

test('new landing offers require review, preserve attribution through storage and retain the original date after provider failure', async () => {
  let now = 1000, offline = false;
  const server = createStopRefresh({ now: () => now, query: async () => [{ type: 'node', id: 31, tags: { name: 'Town Museum', website, wikidata: 'Q31', opening_hours: '24/7' } }],
    readPage: async url => { if (url.href === website) return { url, html: `<a href="${provider}">Buy tickets</a>` };
      if (offline) throw Error('provider offline');return document([venue(), offer()]); } });
  const old = { ...itineraryStop({ name: 'Town Museum', url: source, hours: '24/7' }, 'place'), duration: 30 };
  const check = stops => refreshSelectedStops(stops, 'UTC', { now: () => now,
    fetchResponse: async (_url, options) => Response.json(await server(JSON.parse(options.body))) });
  const first = await check([old]);assert.equal(old.officialInfo, undefined);assert(first.rows[0].changed);
  assert(validOfficialVisitorInfo(first.stops[0].officialInfo, source));
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }, store = itineraryStore(31, storage);
  store.add('2030-06-10', old);store.refresh('2030-06-10', first.stops, [old]);
  const saved = itineraryStore(31, storage).read('2030-06-10').stops[0];
  assert.deepEqual(saved.officialInfo.ticketOffers[0].referral, referral);
  offline = true;now = 700000;const failed = await check([saved]);
  assert.deepEqual(failed.stops[0].officialInfo, saved.officialInfo);assert.equal(failed.stops[0].officialInfo.checkedAt, 1000);
  assert.equal(failed.stops[0].ticketDiagnostics.pages[1].state, 'unavailable');
});
