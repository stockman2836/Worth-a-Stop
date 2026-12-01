import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorPublication, createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { validOfficialVisitorInfo, visitorWebsite } from '../src/official-visitor-data.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { unvisitedCandidates } from '../src/remaining-day.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';
import { recommendCandidates } from '../src/local-model.mjs';

const website = 'https://museum.example/', source = 'https://www.openstreetmap.org/node/31';
const document = (html, url = website) => ({ url: new URL(url), html });
const ticket = 'Adult admission tickets cost €25, excluding temporary exhibitions.';
const booking = 'Advance booking is required for timed admission tickets.';
const publication = (more = {}) => ({ source, website, state: 'checked', checkedAt: 1000,
  facts: [{ text: ticket, language: 'en', url: website + 'tickets' }], ...more });
const place = () => ({ ...itineraryStop({ name: 'Museum', url: source, hours: '24/7', latitude: 0, longitude: 0, officialInfo: publication() }, 'place'), duration: 30 });

test('extracts bounded verbatim visitor quotes, preserving currency, qualifications and language', () => {
  const data = visitorPublication(document(`<html lang="it"><nav><p>Admission tickets €99</p></nav><script>Admission tickets €99</script>
    <p>${ticket}</p><p>${booking}</p><p>Il biglietto di ingresso costa 12 EUR per adulti.</p><p>Admission tickets €100</p>
    <p hidden>Admission tickets €88</p><p>${'Admission tickets cost €45. '.repeat(20)}</p></html>`));
  assert.equal(data.facts.length, 5);assert.equal(data.facts[0].text, ticket);assert.equal(data.facts[0].language, 'it');
  assert.equal(data.facts[1].text, booking);assert(data.facts.every(fact => !fact.text.includes('€99')));
  assert.equal(visitorPublication(document('<p>Souvenir prices €25.</p><p>The museum has a gift shop.</p><p>Open 9–5.</p>')).facts.length, 0);
  const free = 'The gallery is free to visit. Some exhibitions have an admission charge.';
  assert.equal(visitorPublication(document(`<p>${free}</p><p>General admission free. Donations welcome.</p>`)).facts[0].text, free);
});

test('follows published local visitor and external booking links and retains cached retrieval times', async () => {
  let clock = 1000;const calls = [];
  const read = createOfficialVisitorReader({ now: () => clock, readPage: async url => {
    calls.push(url.href);
    return document(url.pathname === '/' ? '<nav><a href="/tickets">Tickets</a></nav><a href="https://reseller.example/">Booking</a><a href="/guess">Other</a>' : `<html lang="en"><p>${ticket}</p></html>`, url.href);
  } });
  const first = await read(website);assert.deepEqual(calls, [website, website + 'tickets', 'https://reseller.example/']);assert.equal(first.facts[0].url, website + 'tickets');
  clock += 100;assert.deepEqual(await read(website), first);assert.equal(calls.length, 3);
  assert.equal(validOfficialVisitorInfo({ ...first, source }, source), true);
});

test('failed, partial, redirected and cancelled reads remain distinct from supported empty publications', async () => {
  const unavailable = createOfficialVisitorReader({ readPage: async () => { throw Error('down'); } });
  assert.equal((await unavailable(website)).state, 'unavailable');
  const partial = createOfficialVisitorReader({ readPage: async url => {
    if (url.pathname !== '/') throw Error('down');
    return document(`<p>${ticket}</p><a href="/tickets">Tickets</a>`);
  } });
  assert.equal((await partial(website)).state, 'incomplete');assert.equal((await partial(website)).facts.length, 1);
  const redirected = createOfficialVisitorReader({ readPage: async () => document(`<p>${ticket}</p>`, 'https://unrelated.example/') });
  assert.equal((await redirected(website)).state, 'unavailable');
  const empty = createOfficialVisitorReader({ readPage: async () => document('<p>No supported details here</p>') });
  assert.equal((await empty(website)).state, 'checked');assert.deepEqual((await empty(website)).facts, []);
  const controller = new AbortController();controller.abort();
  await assert.rejects(createOfficialVisitorReader()(website, { signal: controller.signal }), { name: 'AbortError' });
  const active = new AbortController();let attempts = 0;
  const cancelled = createOfficialVisitorReader({ readPage: async () => {
    if (++attempts === 1) active.abort();
    return document(`<p>${ticket}</p>`);
  } });
  await assert.rejects(cancelled(website, { signal: active.signal }), { name: 'AbortError' });
  assert.equal((await cancelled(website)).state, 'checked');assert.equal(attempts, 2);
});

test('mapped websites are resolved server-side once, with bounded concurrency, independently from OSM hours', async () => {
  let reads = 0, active = 0, peak = 0;
  const server = createStopRefresh({ now: () => 1000, query: async () => [31,32,33].map(id => ({ type: 'node', id,
    tags: { website: id === 33 ? 'https://other.example/' : website, opening_hours: '10:00-18:00' } })), readPage: async url => {
    reads++;peak = Math.max(peak, ++active);await new Promise(resolve => setTimeout(resolve, 5));active--;
    if (url.hostname === 'other.example') throw Error('down');
    return document(`<html lang="en"><p>${ticket}</p></html>`);
  } });
  const request = { timeZone: 'UTC', items: [31,32,33].map((id, i) => ({ key: String(i), type: 'osm', url: source.replace('31', String(id)) })) };
  const { checks } = await server(request);assert.equal(reads, 2);assert(peak <= 2);
  assert(checks.every(check => check.state === 'checked' && check.hours === '10:00-18:00'));
  assert.equal(checks[0].officialInfo.source, source);assert.equal(checks[1].officialInfo.source, source.replace('31', '32'));
  assert.equal(checks[2].officialInfo.state, 'unavailable');await server(request);assert.equal(reads, 2);
});

test('official snapshots require exact OSM binding, safe source URLs, bounded plain text and same-origin citations', () => {
  assert.equal(visitorWebsite('http://museum.example/#top'), website);
  assert.equal(visitorWebsite('javascript:alert(1)'), null);assert.equal(visitorWebsite('https://a:b@museum.example/'), null);
  for (const bad of [{ website: null }, { source: source + '1' }, { facts: [null] }, { facts: [{ text: ticket, language: 'en', url: 'https://reseller.example/' }] },
    { facts: [{ text: 'x'.repeat(2001), language: 'en', url: website }] }]) assert.equal(validOfficialVisitorInfo(publication(bad), source), false);
});

test('review and storage preserve older facts on failure or partial reads, and remove them only after successful checks', async () => {
  const old = place();
  const check = async officialInfo => refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [
    { key: '0', url: source, state: 'checked', checkedAt: 2000, hours: '24/7', availability: 'available', officialInfo },
  ] }) });
  for (const state of ['unavailable', 'incomplete']) {
    const result = await check(publication({ state, checkedAt: 2000, facts: [] }));
    assert.deepEqual(result.stops[0].officialInfo, old.officialInfo);assert.equal(result.rows[0].officialState, state);
  }
  const updated = await check(publication({ checkedAt: 2000, facts: [{ text: booking, language: 'en', url: website }] }));
  assert.equal(old.officialInfo.facts[0].text, ticket);assert.equal(updated.rows[0].changed, true);
  const data = new Map(), storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  const store = itineraryStore(89109, storage);store.add('2030-06-10', old);store.refresh('2030-06-10', updated.stops, [old]);
  assert.equal(itineraryStore(89109, storage).read('2030-06-10').stops[0].officialInfo.facts[0].text, booking);
  const empty = await check(publication({ checkedAt: 2000, facts: [] }));assert.deepEqual(empty.stops[0].officialInfo.facts, []);
  assert.equal((await check(null)).stops[0].officialInfo, undefined);
});

test('reviewed quotes reach candidate preparation and the local model as bounded source data', async () => {
  const confirmed = place();confirmed.officialInfo.facts[0].place = source;
  const input = unvisitedCandidates({ places: [{ name: 'Museum', url: source, latitude: 0, longitude: 0, category: 'museum', hours: '24/7' }], events: [] }, [confirmed]);
  assert.equal(input.places[0].officialInfo.facts[0].text, ticket);
  const city = { id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 };
  const request = recommendationRequest(city, { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: { latitude: 0, longitude: 0 } }, input,
    { language: 'en', pace: 'balanced', interests: [] });
  await recommendCandidates(request, { fetchResponse: async (_url, options) => {
    const candidate = JSON.parse(JSON.parse(options.body).messages[1].content).candidates[0];
    assert.deepEqual(candidate.publishedVisitorConditions, confirmed.officialInfo.facts);
    return Response.json({ done: true, message: { content: '{"selections":[]}' } });
  } });
  for (const context of [['Children under 6'], ['Published audience eligibility '.repeat(10).trim()]]) {
    request.places[0].officialInfo.facts[0].context = context;
    await recommendCandidates(request, { fetchResponse: async (_url, options) => {
      const candidate = JSON.parse(JSON.parse(options.body).messages[1].content).candidates[0];
      if (context[0].length > 280) assert.equal(candidate.publishedVisitorConditions, undefined);
      else assert.deepEqual(candidate.publishedVisitorConditions[0].context, context);
      return Response.json({ done: true, message: { content: '{"selections":[]}' } });
    } });
  }
});
