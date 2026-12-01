import test from 'node:test';
import assert from 'node:assert/strict';
import { createOfficialVisitorReader, visitorPublication } from '../src/official-visitor.mjs';
import { validOfficialVisitorInfo, validTicketReferral } from '../src/official-visitor-data.mjs';
import { ticketOffers } from '../src/ticket-offers.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { page } from '../src/official-calendars.mjs';

const website = 'https://museum.example/', provider = 'https://tickets.example/museum', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Town Museum'], wikidata: 'Q31' };
const referral = { from: website, to: provider };
const document = (html, url = website) => ({ url: new URL(url), html });
const ticketData = (qid = 'Q31') => ({ '@context': 'https://schema.org', '@graph': [
  { '@id': '#museum', '@type': 'Museum', name: 'Town Museum', sameAs: 'https://www.wikidata.org/wiki/' + qid, url: website },
  { '@id': provider, '@type': 'ItemPage', about: { '@id': '#museum' }, mainEntity: { '@id': '#ticket' } },
  { '@id': '#ticket', '@type': 'Product', name: 'Museum admission ticket', offers: { '@id': '#adult' }, url: provider,
    description: 'Adults aged 18+. Temporary exhibitions cost extra.' },
  { '@id': '#adult', '@type': 'Offer', name: 'Adult', price: '25.00', priceCurrency: 'EUR', itemOffered: { '@id': '#ticket' } },
] });
const externalPage = (data = ticketData(), url = provider) => document('<html lang="en"><script type="application/ld+json">' + JSON.stringify(data) + '</script></html>', url);

test('discovers explicit public ticket links without sponsors, transactions, fragments or invented destinations', () => {
  const data = visitorPublication(document(`<a href="${provider}">Buy tickets</a><a href="${provider}">Tickets</a>
    <a href="https://ad.example/" rel="sponsored">Tickets</a><a href="https://shop.example/cart">Buy tickets</a>
    <a href="https://shop.example/tickets?add-to-cart=1">Tickets</a><a href="https://shop.example/#/ticket">Tickets</a>
    <a href="javascript:alert(1)">Tickets</a><a href="https://other.example/">Partner</a>
    <a href="https://second.example/tickets">Купить билеты</a><a href="https://third.example/">Tickets</a>`));
  assert.deepEqual(data.ticketReferrals, [referral, { from: website, to: 'https://second.example/tickets' }]);
});

test('external graphs need a venue referral and mapped identity; page metadata cannot be bypassed by an unbound Product', () => {
  const graph = visitorPublication(externalPage()).offerGraph;
  assert.deepEqual(ticketOffers(graph, identity, website), []);
  const offers = ticketOffers(graph, identity, website, { referral });assert.equal(offers.length, 1);
  assert.equal(offers[0].url, provider);assert.deepEqual(offers[0].referral, referral);
  assert.deepEqual(ticketOffers(visitorPublication(externalPage(ticketData('Q32'))).offerGraph, identity, website, { referral }), []);
  const unrelated = ticketData();unrelated['@graph'][1].mainEntity = { '@id': '#shopProduct' };
  unrelated['@graph'].push({ '@id': '#shopProduct', '@type': 'Product', name: 'Shop souvenir' });
  assert.deepEqual(ticketOffers(visitorPublication(externalPage(unrelated)).offerGraph, identity, website, { referral }), []);
  const noPrimary = ticketData();noPrimary['@graph'] = noPrimary['@graph'].filter(node => node['@type'] !== 'ItemPage');
  assert.deepEqual(ticketOffers(visitorPublication(externalPage(noPrimary)).offerGraph, identity, website, { referral }), []);
  const recommendations = ticketData();recommendations['@graph'].push(
    { '@id': '#otherMuseum', '@type': 'Museum', sameAs: 'https://www.wikidata.org/wiki/Q32' },
    { '@id': provider + '/other', '@type': 'ItemPage', about: { '@id': '#otherMuseum' }, mainEntity: { '@id': '#otherTicket' } },
    { '@id': '#otherTicket', '@type': 'Product', name: 'Other museum admission ticket', offers: { '@id': '#otherOffer' } },
    { '@id': '#otherOffer', '@type': 'Offer', name: 'Other admission ticket', price: 99, priceCurrency: 'EUR', itemOffered: { '@id': '#otherTicket' } });
  assert.deepEqual(ticketOffers(visitorPublication(externalPage(recommendations)).offerGraph, { source: source + '1', names: [], wikidata: 'Q32' }, website, { referral }), []);
});

test('external pages are read once without following their navigation, and cached proof retains its retrieval time', async () => {
  const calls = [];let now = 1000;
  const read = createOfficialVisitorReader({ now: () => now, readPage: async (url, redirects, options) => {
    calls.push(url.href);assert.deepEqual(options.allowedOrigins, [url.origin]);
    return url.href === website ? document(`<a href="${provider}">Buy tickets</a>`) :
      { ...externalPage(), html: externalPage().html + '<a href="https://unlisted.example/">Tickets</a><p>Admission tickets cost €999.</p>' };
  } });
  const first = await read(website, { identity });assert.equal(first.ticketOffers.length, 1);assert.deepEqual(first.facts, []);
  now = 2000;const saved = await read(website, { identity });assert.equal(saved.checkedAt, 1000);assert.deepEqual(saved.ticketOffers, first.ticketOffers);
  assert.deepEqual(calls, [website, provider]);
});

test('referrals found on a local visitor page retain that page as their provenance', async () => {
  const read = createOfficialVisitorReader({ readPage: async url => url.href === website ? document('<a href="/visit">Buy tickets</a>') :
    url.origin === new URL(website).origin ? document(`<a href="${provider}">Buy online</a>`, url.href) : externalPage() });
  assert.equal((await read(website, { identity })).ticketOffers[0].referral.from, website + 'visit');
});

test('unlinked redirect origins are refused before DNS or HTTP and provider redirect results are rejected', async () => {
  await assert.rejects(page(new URL('https://unlisted.example/'), 0, { allowedOrigins: ['https://tickets.example'] }), /Unlinked portal origin/);
  const read = createOfficialVisitorReader({ readPage: async url => url.href === website ? document(`<a href="${provider}">Tickets</a>`) :
    externalPage(ticketData(), 'https://unlisted.example/museum') });
  const result = await read(website, { identity });assert.equal(result.state, 'incomplete');assert.equal(result.ticketOffers, undefined);
});

test('failed or cancelled providers keep earlier reviewed offers and do not cache cancellation as failure', async () => {
  const read = createOfficialVisitorReader({ readPage: async url => { if (url.href !== website) throw Error('down');return document(`<a href="${provider}">Tickets</a>`); } });
  assert.equal((await read(website, { identity })).state, 'incomplete');
  const oldInfo = { source, website, state: 'checked', checkedAt: 1000, facts: [], ticketOffers: ticketOffers(visitorPublication(externalPage()).offerGraph, identity, website, { referral }) };
  const old = { ...itineraryStop({ name: 'Museum', url: source, officialInfo: oldInfo, hours: '24/7' }, 'place'), duration: 30 };
  const failed = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [{ key: '0', url: source, state: 'checked', checkedAt: 2000,
    hours: '24/7', availability: 'available', officialInfo: { source, ...(await read(website, { identity })) } }] }) });
  assert.deepEqual(failed.stops[0].officialInfo, oldInfo);
  const controller = new AbortController();let calls = 0;
  const cancelled = createOfficialVisitorReader({ readPage: async url => {
    calls++;if (url.href === website) return document(`<a href="${provider}">Tickets</a>`);
    if (calls === 2) controller.abort();return externalPage();
  } });
  await assert.rejects(cancelled(website, { signal: controller.signal, identity }), { name: 'AbortError' });
  assert.equal((await cancelled(website, { identity })).ticketOffers.length, 1);assert.equal(calls, 4);
});

test('cross-domain offers require a valid referral chain and survive review and route storage', async () => {
  const server = createStopRefresh({ query: async () => [{ type: 'node', id: 31, tags: { name: 'Town Museum', website, wikidata: 'Q31', opening_hours: '24/7' } }],
    readPage: async url => url.href === website ? document(`<a href="${provider}">Tickets</a>`) : externalPage() });
  const old = { ...itineraryStop({ name: 'Town Museum', url: source, hours: '24/7' }, 'place'), duration: 30 };
  const result = await refreshSelectedStops([old], 'UTC', { fetchResponse: async (_url, options) => Response.json(await server(JSON.parse(options.body))) });
  assert.equal(old.officialInfo, undefined);assert.equal(result.rows[0].changed, true);
  const info = result.stops[0].officialInfo;assert.equal(validOfficialVisitorInfo(info, source), true);
  for (const bad of [undefined, { from: 'https://unrelated.example/', to: provider }, { from: website, to: 'https://unrelated.example/' }]) {
    assert.equal(validOfficialVisitorInfo({ ...info, ticketOffers: [{ ...info.ticketOffers[0], referral: bad }] }, source), false);
  }
  assert.equal(validTicketReferral(referral, 'broken', provider), false);
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key,value) => values.set(key,value) }, store = itineraryStore(89115, storage);
  store.add('2030-06-10',old);store.refresh('2030-06-10',result.stops,[old]);
  assert.deepEqual(itineraryStore(89115, storage).read('2030-06-10').stops[0].officialInfo.ticketOffers[0].referral, referral);
});
