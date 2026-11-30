import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorPublication } from '../src/official-visitor.mjs';
import { ticketOffers } from '../src/ticket-offers.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';

const website = 'https://museum.example/', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Town Museum'], wikidata: 'Q31' };
const venue = (more = {}) => ({ '@type': 'Museum', '@id': '#museum', name: 'Town Museum', sameAs: 'https://www.wikidata.org/wiki/Q31', url: website, ...more });
const product = (more = {}) => ({ '@type': 'Product', '@id': '#ticket', name: 'Museum admission ticket', description: 'Permanent collection only. Special exhibitions cost extra.',
  category: 'Admission', url: website + 'tickets', offers: { '@id': '#offer' }, ...more });
const offer = (more = {}) => ({ '@type': 'Offer', '@id': '#offer', name: 'Children', price: '5.00', priceCurrency: 'EUR', itemOffered: { '@id': '#ticket' }, ...more });
const page = (more = {}) => ({ '@type': 'ItemPage', '@id': website + 'tickets', about: { '@id': '#museum' }, mainEntity: { '@id': '#ticket' }, ...more });
const document = nodes => ({ url: new URL(website + 'tickets'), html: '<html lang="en"><script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }) + '</script></html>' });
const parse = nodes => ticketOffers(visitorPublication(document(nodes)).offerGraph, identity, website);

test('a ticket product needs a primary page explicitly about the mapped place and preserves parent/offer conditions', () => {
  const found = parse([venue(), page(), product({ validThrough: '2030-03-31' }), offer({ category: 'Children aged 6–17 with ID', description: 'Adult supervision required.' })]);
  assert.equal(found.length, 1);assert.equal(found[0].name, 'Museum admission ticket — Children');assert.equal(found[0].price, '5.00');
  assert.equal(found[0].url, website + 'tickets');assert(found[0].description.includes('Special exhibitions cost extra.'));
  assert(found[0].description.includes('Adult supervision required.'));
  assert(found[0].conditions.some(condition => condition.field === 'category' && condition.value === 'Admission · Children aged 6–17 with ID'));
  assert(found[0].conditions.some(condition => condition.field === 'validThrough' && condition.value === '2030-03-31'));
  const inverse = parse([venue(), page({ '@type': 'WebPage', mainEntity: undefined }), product({ mainEntityOfPage: { '@id': website + 'tickets' } }), offer()]);
  assert.equal(inverse.length, 1);
  assert.equal(parse([venue(), page({ mainEntity: undefined }), product({ mainEntityOfPage: website + 'tickets' }), offer()]).length, 1);
});

test('direct venue offers can identify a ticket product without a page or provider heuristic', () => {
  assert.equal(parse([venue({ offers: { '@id': '#offer' } }), product(), offer()]).length, 1);
  assert.deepEqual(parse([venue(), product(), offer()]), []);
  assert.deepEqual(parse([venue(), product({ brand: { '@id': '#museum' }, manufacturer: { '@id': '#museum' } }), offer()]), []);
});

test('an admission service requires an exact mapped provider; a broad area or sales channel is insufficient', () => {
  const service = product({ '@type': 'Service', name: 'Day ticket', serviceType: 'Museum admission — evening entry', provider: { '@id': '#museum' } });
  const found = parse([venue(), service, offer()]);assert.equal(found.length, 1);assert(found[0].description.includes('evening entry'));
  assert.equal(parse([venue({ '@type': 'Organization' }), service, offer()]).length, 1);
  assert.deepEqual(parse([venue({ '@type': 'Organization', sameAs: undefined }), service, offer()]), []);
  for (const fields of [{ provider: undefined, areaServed: { '@id': '#museum' } }, { provider: undefined, availableChannel: { serviceLocation: { '@id': '#museum' } } },
    { provider: { '@id': '#other' } }, { areaServed: 'Whole city' }, { areaServed: { '@id': '#other' } }])
    assert.deepEqual(parse([venue(), venue({ '@id': '#other', name: 'Other Museum', sameAs: 'https://www.wikidata.org/wiki/Q32' }), { ...service, ...fields }, offer()]), []);
});

test('merchandise, tours, unrelated venues, ambiguous pages and external products are excluded despite ticket keywords', () => {
  for (const fields of [{ name: 'Admission ticket holder souvenir' }, { name: 'Museum admission ticket guidebook' },
    { name: 'Admission guided tour ticket' }, { '@type': ['Product', 'TouristTrip'] }, { url: 'https://reseller.example/tickets' },
    { audience: { suggestedMinAge: 18 } }]) assert.deepEqual(parse([venue(), page(), product(fields), offer()]), [], JSON.stringify(fields));
  const other = venue({ '@id': '#other', name: 'Other Museum', sameAs: 'https://www.wikidata.org/wiki/Q32' });
  for (const fields of [{ about: { '@id': '#other' } }, { about: [{ '@id': '#museum' }, { '@id': '#other' }] },
    { mainEntity: [{ '@id': '#ticket' }, { '@id': '#other' }] }, { '@id': 'https://unrelated.example/tickets' }])
    assert.deepEqual(parse([venue(), other, page(fields), product(), offer()]), []);
});

test('parent restrictions cannot be bypassed through itemOffered, multiple owners or a direct venue offer', () => {
  for (const fields of [{ audience: { suggestedMinAge: 18 } }, { termsOfService: website + 'terms' }, { description: 'x'.repeat(401) }, { name: 'x'.repeat(161) }])
    assert.deepEqual(parse([venue({ offers: { '@id': '#offer' } }), page(), product(fields), offer({ itemOffered: { '@id': '#museum' } })]), []);
  assert.deepEqual(parse([venue(), page(), product({ priceCurrency: 'USD' }), offer()]), []);
  assert.deepEqual(parse([venue(), page(), product({ validThrough: '2030-03-31' }), offer({ validThrough: '2030-04-30' })]), []);
  assert.deepEqual(parse([venue(), page(), product(), product({ '@id': '#otherTicket', name: 'Other admission ticket' }), offer()]), []);
  assert.deepEqual(parse([venue({ offers: { '@id': '#offer' } }), venue({ '@id': '#other', sameAs: 'https://www.wikidata.org/wiki/Q32', offers: { '@id': '#offer' } }), product(), offer()]), []);
});

test('standalone offers targeting a linked product inherit its missing title, conditions and source URL', () => {
  const found = parse([venue(), page(), product({ offers: undefined }), offer({ name: undefined })]);
  assert.equal(found.length, 1);assert.equal(found[0].name, 'Museum admission ticket');assert.equal(found[0].url, website + 'tickets');
  assert.deepEqual(parse([venue(), page(), product(), offer({ itemOffered: { '@id': '#other' } })]), []);
});

test('shared website caches keep products isolated by museum and reviewed snapshots retain parent eligibility', async () => {
  let calls = 0;
  const html = document([venue(), page(), product({ description: 'Children aged 6–17 must show ID.' }), offer(),
    venue({ '@id': '#other', sameAs: 'https://www.wikidata.org/wiki/Q32' })]);
  const server = createStopRefresh({ query: async () => [31,32].map(id => ({ type: 'node', id, tags: { name: 'Town Museum', website, wikidata: 'Q' + id, opening_hours: '24/7' } })),
    readPage: async () => { calls++;return html; } });
  const response = await server({ timeZone: 'UTC', items: [31,32].map((id,i) => ({ key: String(i), type: 'osm', url: source.replace('31', String(id)) })) });
  assert.equal(calls, 1);assert.equal(response.checks[0].officialInfo.ticketOffers.length, 1);assert.equal(response.checks[1].officialInfo.ticketOffers, undefined);
  const old = { ...itineraryStop({ name: 'Town Museum', url: source, hours: '24/7' }, 'place'), duration: 30 };
  const checked = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [response.checks[0]] }) });
  assert.equal(old.officialInfo, undefined);assert.equal(checked.rows[0].changed, true);
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key,value) => values.set(key,value) }, store = itineraryStore(89114, storage);
  store.add('2030-06-10',old);store.refresh('2030-06-10',checked.stops,[old]);
  assert.equal(itineraryStore(89114, storage).read('2030-06-10').stops[0].officialInfo.ticketOffers[0].description, 'Children aged 6–17 must show ID.');
});
