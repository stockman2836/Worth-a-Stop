import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialVisitorReader, visitorPublication } from '../src/official-visitor.mjs';
import { ticketOffers } from '../src/ticket-offers.mjs';
import { validOfficialVisitorInfo } from '../src/official-visitor-data.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';

const website = 'https://museum.example/', provider = 'https://tickets.example/entry', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Museum'], wikidata: 'Q31' }, referral = { from: website, to: provider };
const document = (html, language = 'sk', url = website) => ({ url: new URL(url), html: `<html lang="${language}">${html}</html>` });
const read = (html, language) => visitorPublication(document(html, language));
const fixtures = [
  { language: 'sk', local: 'Cenník', buy: 'Kúpiť vstupenky', title: 'Vstupné', category: 'Dospelí', reduced: 'Deti do 6 rokov s dospelým',
    amount: '15 €', currency: 'EUR', free: 'zdarma', ticket: 'Vstupenka do múzea',
    quote: 'Vstupné pre dospelých je 15 €; dočasné výstavy sa platia osobitne.', booking: 'Rezervácia vstupu vopred je povinná.' },
  { language: 'cs', local: 'Ceník', buy: 'Koupit vstupenky', title: 'Vstupné', category: 'Dospělí', reduced: 'Děti do 6 let s dospělým',
    amount: '250 Kč', currency: 'CZK', free: 'bezplatně', ticket: 'Vstupenka do muzea',
    quote: 'Vstupné pro dospělé je 250 Kč; dočasné výstavy se platí zvlášť.', booking: 'Rezervace vstupu předem není nutná.' },
];
const tableHtml = fixture => `<h2>${fixture.title}</h2><table><tr><th>${fixture.language === 'sk' ? 'Kategória' : 'Kategorie'}</th><th>Cena</th></tr>
  <tr><td>${fixture.category}</td><td>${fixture.amount}</td></tr><tr><td>${fixture.reduced}</td><td>${fixture.free}</td></tr></table>`;
const graph = (fixture, extra = {}) => ({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'Museum', '@id': '#museum', sameAs: 'https://www.wikidata.org/wiki/Q31', offers: { '@id': '#offer' } },
  { '@type': 'Product', '@id': '#ticket', name: fixture.ticket, description: fixture.quote, category: fixture.reduced,
    offers: { '@id': '#offer' }, url: provider, ...extra },
  { '@type': 'Offer', '@id': '#offer', itemOffered: { '@id': '#ticket' }, name: fixture.category, price: '15.00', priceCurrency: fixture.currency },
] });
const parse = (fixture, extra) => ticketOffers(read('<script type="application/ld+json">' + JSON.stringify(graph(fixture, { url: website + 'visit', ...extra })) + '</script>', fixture.language).offerGraph,
  identity, website);

test('Slovak and Czech publications retain original prices and positive or negative reservation conditions', () => {
  for (const fixture of fixtures) {
    const data = read(`<p>${fixture.quote}</p><p>${fixture.booking}</p><p>Vstup zdarma iba pre deti do 6 rokov.</p>`, fixture.language);
    assert.deepEqual(data.facts.map(value => value.text), [fixture.quote, fixture.booking, 'Vstup zdarma iba pre deti do 6 rokov.']);
    assert(data.facts.every(value => value.language === fixture.language && value.url === website));
    assert.equal(data.ticketOffers, undefined); // Quotes never invent structured prices or requirements.
  }
  assert.equal(read('<p>Vstupné je Kč 250 pro dospělé.</p>', 'cs').facts.length, 1);
});

test('local visitor labels and public provider links use shared hints without following sponsors or transactions', () => {
  for (const fixture of fixtures) {
    const data = read(`<a href="/visit">${fixture.local}</a><a href="${provider}">${fixture.buy}</a>
      <a href="https://sponsor.example/" rel="sponsored">${fixture.buy}</a>
      <a href="https://tickets.example/cart">${fixture.buy}</a><a href="https://tickets.example/payment">${fixture.buy}</a>
      <a href="https://tickets.example/?token=private">${fixture.buy}</a><a href="https://unrelated.example/">Naši partneri</a>`, fixture.language);
    assert.deepEqual(data.links, [website + 'visit']);assert.deepEqual(data.ticketReferrals, [referral]);
  }
});

test('published Czech crowns, free categories and source-language conditions survive table extraction', () => {
  for (const fixture of fixtures) {
    const table = read(tableHtml(fixture), fixture.language).ticketTables[0];
    assert.deepEqual(table.headers, [fixture.language === 'sk' ? 'Kategória' : 'Kategorie', 'Cena']);
    assert.deepEqual(table.rows, [[fixture.category, fixture.amount], [fixture.reduced, fixture.free]]);assert.equal(table.language, fixture.language);
    assert(validOfficialVisitorInfo({ source, website, state: 'checked', checkedAt: 1000, facts: [], ticketTables: [table] }, source));
  }
  const headerless = read('<h2>Vstupné</h2><table><tr><td>Dospělí</td><td>250 Kč</td></tr><tr><td>Děti do 6 let</td><td>zdarma</td></tr></table>', 'cs');
  assert.deepEqual(headerless.ticketTables[0].rows, [['Dospělí', '250 Kč'], ['Děti do 6 let', 'zdarma']]);
});

test('language hints do not require a matching lang attribute and cannot create evidence for missing currencies or identities', () => {
  assert.equal(read('<p>Vstupné pro dospělé je 250 Kč.</p>', 'en').facts[0].language, 'en');
  assert.equal(read('<p>Vstupné pre dospelých je 15.</p>', 'sk').facts.length, 0);
  assert.equal(read('<h2>Vstupné</h2><table><tr><td>Dospelí</td><td>15</td></tr></table>').ticketTables, undefined);
  assert.equal(read('<h2>Obchod</h2><table><tr><td>Pohľadnice</td><td>5 €</td></tr></table>').ticketTables, undefined);
  const data = graph(fixtures[0]);data['@graph'][0].sameAs = 'https://www.wikidata.org/wiki/Q32';
  const publication = read('<script type="application/ld+json">' + JSON.stringify(data) + '</script>');
  assert.deepEqual(ticketOffers(publication.offerGraph, identity, website), []);
});

test('Slovak and Czech admission products keep qualifications but exclude ticket holders, souvenirs and guided tours', () => {
  for (const fixture of fixtures) {
    const found = parse(fixture);assert.equal(found.length, 1);assert(found[0].description.includes(fixture.quote));
    assert(found[0].conditions.some(condition => condition.value === fixture.reduced));
    const publication = visitorPublication(document('<script type="application/ld+json">' + JSON.stringify(graph(fixture)) + '</script>', fixture.language, provider));
    assert.equal(ticketOffers(publication.offerGraph, identity, website, { referral }).length, 1);
  }
  for (const name of ['Obal na vstupenky', 'Pouzdro na vstupenky', 'Držiak na vstupenky', 'Vstupenka a suvenír',
    'Vstupenka a pohlednice', 'Vstupenka na komentovanou prohlídku', 'Vstupenka na prehliadku so sprievodcom', 'Vstupenka na prohlídku s průvodcem'])
    assert.deepEqual(parse(fixtures[0], { name }), [], name);
});

test('Czech and Slovak source discovery follows published links within existing bounds and keeps cache dates', async () => {
  for (const fixture of fixtures) {
    let now = 1000;const calls = [];
    const reader = createOfficialVisitorReader({ now: () => now, readPage: async url => {
      calls.push(url.href);
      if (url.href === website) return document(`<a href="/visit">${fixture.local}</a>`, fixture.language);
      if (url.origin === new URL(website).origin) return document(`<p>${fixture.quote}</p><a href="${provider}">${fixture.buy}</a>`, fixture.language, url.href);
      return document('<script type="application/ld+json">' + JSON.stringify(graph(fixture)) + '</script>', fixture.language, provider);
    } });
    const first = await reader(website, { identity });assert.equal(first.ticketOffers.length, 1);assert.equal(first.facts[0].text, fixture.quote);
    assert.deepEqual(first.ticketOffers[0].referral, { from: website + 'visit', to: provider });
    now = 2000;assert.deepEqual(await reader(website, { identity }), first);
    assert.deepEqual(calls, [website, website + 'visit', provider]);assert.equal(first.checkedAt, 1000);
  }
});

test('new-language source data is reviewed before saving and full tariffs stay out of model requests', async () => {
  const fixture = fixtures[1], data = read(`<p>${fixture.quote}</p>${tableHtml(fixture)}`, fixture.language);
  const info = { source, website, state: 'checked', checkedAt: 1000, facts: data.facts, ticketTables: data.ticketTables };
  const old = { ...itineraryStop({ name: 'Museum', url: source, latitude: 0, longitude: 0, hours: '24/7' }, 'place'), duration: 30 };
  const checked = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [
    { key: '0', url: source, state: 'checked', checkedAt: 1000, availability: 'available', hours: '24/7', officialInfo: info },
  ] }) });
  assert.equal(old.officialInfo, undefined);assert(checked.rows[0].changed);
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }, store = itineraryStore(31, storage);
  store.add('2030-06-10', old);store.refresh('2030-06-10', checked.stops, [old]);
  const saved = itineraryStore(31, storage).read('2030-06-10').stops[0];assert.deepEqual(saved.officialInfo, info);
  const request = recommendationRequest({ id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 },
    { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: null }, { places: [saved], events: [] },
    { language: 'ru', pace: 'balanced', interests: [] });
  assert.equal(request.places[0].officialInfo.ticketTables, undefined);assert.equal(request.places[0].price, undefined);
});
