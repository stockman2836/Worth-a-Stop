import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { validOfficialVisitorInfo } from '../src/official-visitor-data.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';
import { recommendCandidates } from '../src/local-model.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { placeKnowledge } from '../src/place-knowledge-data.mjs';

const website = 'https://network.example/', north = 'https://www.openstreetmap.org/node/101', south = 'https://www.openstreetmap.org/node/202';
const html = await readFile(new URL('./fixtures/visitor-shared-website.html', import.meta.url), 'utf8');
const identity = (source, wikidata) => ({ source, wikidata, names: ['Twin Museum'] });
const northIdentity = identity(north, 'Q101'), southIdentity = identity(south, 'Q202');
const stop = officialInfo => itineraryStop({ name: 'Twin Museum', url: north, hours: '24/7', latitude: 0, longitude: 0, officialInfo }, 'place');
const modelResponse = Response.json({ done: true, message: { content: '{"selections":[]}' } });

test('one shared website read and classification are rebound to each venue, including nested scopes and duplicate source bodies', async () => {
  let reads = 0, selections = 0;
  const reader = createOfficialVisitorReader({ now: () => 1000, readPage: async url => { reads++;return { url, html }; },
    selectFragments: async input => { selections++;return { status: 'ok', fragmentIds: input.fragments.filter(item => item.text.includes('northern audience')).map(item => item.id) }; } });
  const first = await reader(website, { identities: [northIdentity, southIdentity] });
  const a = first.publicationsBySource.get(north), b = first.publicationsBySource.get(south);
  assert(a.facts.some(fact => fact.text.includes('11 EUR') && fact.place === north));
  assert(a.facts.some(fact => fact.text.includes('northern audience') && fact.place === north));
  assert(!a.facts.some(fact => /22 EUR|23 EUR|999 EUR/.test(fact.text)));
  assert(b.facts.some(fact => fact.text.includes('22 EUR') && fact.place === south));
  assert(b.facts.some(fact => fact.text.includes('23 EUR') && fact.place === south));
  assert(!b.facts.some(fact => /11 EUR|999 EUR|northern audience/.test(fact.text)));
  for (const [source, publication] of [[north, a], [south, b]]) {
    assert(publication.facts.some(fact => fact.text.includes('children under six') && fact.place === source));
    assert(publication.facts.some(fact => fact.text.includes('selected branch') && fact.place === undefined));
    assert(publication.facts.some(fact => fact.text.includes('name-only') && fact.place === undefined));
    assert.equal(publication.ticketTables.length, 1);assert.equal(publication.ticketTables[0].place, source);
    assert(validOfficialVisitorInfo({ ...publication, source }, source));
    assert(!Object.hasOwn(publication, 'scopes'));
  }
  assert.deepEqual(await reader(website, { identity: northIdentity }), a);
  assert.deepEqual(await reader(website, { identity: southIdentity }), b);
  assert.equal(reads, 1);assert.equal(selections, 1);
});

test('heading IDs bind only their own active section; names, sibling headings and paragraph links cannot prove applicability', async () => {
  const content = `<main><h2><a href="${north}">Twin Museum</a></h2><p>Admission costs 10 EUR.</p>
    <p>Admission at <a href="https://www.wikidata.org/wiki/Q202">another venue</a> costs 99 EUR.</p>
    <h2>Twin Museum</h2><p>Admission costs 20 EUR.</p></main>`;
  const reader = createOfficialVisitorReader({ readPage: async url => ({ url, html: content }) });
  const a = await reader(website, { identity: northIdentity });
  assert.equal(a.facts.find(fact => fact.text.includes('10 EUR')).place, north);
  assert.equal(a.facts.find(fact => fact.text.includes('20 EUR')).place, undefined);
  assert(!a.facts.some(fact => fact.text.includes('99 EUR')));
  const b = await reader(website, { identity: southIdentity });
  assert(!b.facts.some(fact => /10 EUR|99 EUR/.test(fact.text)));
  const noHeading = createOfficialVisitorReader({ readPage: async url => ({ url, html: `<main><a href="${north}">Museum map</a><p>Admission costs 30 EUR.</p></main>` }) });
  assert.equal((await noHeading(website, { identity: northIdentity })).facts[0].place, undefined);
});

test('OSM refresh keeps per-venue projections out of the shared snapshot and saves exact binding through reload and review', async () => {
  let reads = 0;
  const refresh = createStopRefresh({ now: () => 1000, query: async () => [101, 202].map(id => ({ type: 'node', id,
    tags: { name: 'Twin Museum', website, wikidata: 'Q' + id, opening_hours: '24/7' } })),
    readPage: async url => { reads++;return { url, html }; } });
  const items = [north, south].map((url, index) => ({ key: String(index), type: 'osm', url }));
  const payload = await refresh({ timeZone: 'UTC', items });
  const a = payload.checks.find(check => check.url === north).officialInfo, b = payload.checks.find(check => check.url === south).officialInfo;
  assert(!a.facts.some(fact => fact.text.includes('22 EUR')));assert(!b.facts.some(fact => fact.text.includes('11 EUR')));
  assert(!/publicationsBySource|ticketOffersBySource|scopes/.test(JSON.stringify(payload)));
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = itineraryStore(101, storage);store.add('2030-06-10', stop(a));
  const saved = itineraryStore(101, storage).read('2030-06-10').stops[0];
  assert.deepEqual(saved.officialInfo, a);
  assert(saved.officialInfo.ticketTables[0].place === north);
  const legacy = structuredClone(saved);legacy.officialInfo.facts.forEach(fact => { delete fact.place; });
  const reviewed = await refreshSelectedStops([legacy], 'UTC', { fetchResponse: async () => Response.json({ checks: [payload.checks[0]] }) });
  assert.equal(reviewed.rows[0].changed, true);assert(saved.officialInfo.facts.some(fact => fact.place === north));
  await refresh({ timeZone: 'UTC', items: [...items].reverse() });assert.equal(reads, 1);
});

test('unbound legacy facts stay readable as general publications and never enter either planner boundary', async () => {
  const facts = [{ text: 'Adult admission costs 11 EUR.', language: 'en', url: website }];
  const info = { source: north, website, state: 'checked', checkedAt: 1000, facts };
  const saved = stop(info), entries = placeKnowledge(saved, 'ru');
  assert.equal(entries.find(entry => entry.kind === 'official').general, true);
  const request = recommendationRequest({ id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 },
    { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: { latitude: 0, longitude: 0 } },
    { places: [saved], events: [] }, { language: 'en', pace: 'balanced', interests: [] });
  assert.deepEqual(request.places[0].officialInfo.facts, []);
  request.places[0].officialInfo.facts = facts;let candidate;
  await recommendCandidates(request, { fetchResponse: async (_url, options) => {
    candidate = JSON.parse(JSON.parse(options.body).messages[1].content).candidates[0];return modelResponse.clone();
  } });
  assert(candidate);assert.equal(candidate.publishedVisitorConditions, undefined);
  assert.equal(validOfficialVisitorInfo({ ...info, facts: [{ ...facts[0], place: south }] }, north), false);
  assert.equal(validOfficialVisitorInfo({ ...info, ticketTables: [{ title: 'Admission', headers: ['Visitor', 'EUR'], rows: [['Adult', '11 EUR']], notes: [], language: 'en', url: website, place: south }] }, north), false);
});
