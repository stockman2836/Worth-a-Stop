import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorPublication, createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { validOfficialVisitorInfo, validTicketDiagnostics, visitorQuoteText } from '../src/official-visitor-data.mjs';
import { validTicketFragmentInput } from '../src/ticket-fragments.mjs';
import { selectTicketFragments } from '../src/ticket-fragment-model.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { recommendationRequest } from '../src/recommendation-request.mjs';

const website = 'https://museum.example/', source = 'https://www.openstreetmap.org/node/31';
const document = html => ({ html: `<html lang="en"><main>${html}</main></html>`, url: new URL(website) });
const prices = Array.from({ length: 5 }, (_, i) => `Admission for visitor category ${i} costs ${10 + i} EUR.`);
const long = 'General admission costs 20 EUR. ' + 'Keep the original ticket throughout the visit. '.repeat(9) + 'This excludes special exhibitions; children under 6 enter free only with an accompanying adult.';
const other = 'Visitors younger than fifteen must remain with their accompanying adult.';
const html = [...prices, long, other].map(text => `<p>${text}</p>`).join('');

test('long conditions and more than three ordinary quotes survive; enrichment sees only new whole passages', async () => {
  let reads = 0, selections = 0;
  const reader = createOfficialVisitorReader({ readPage: async () => { reads++;return document(html); }, selectFragments: async input => {
    selections++;assert.deepEqual(input, { fragments: [{ id: 'f1', text: other }] });
    return { status: 'ok', fragmentIds: ['f1'] };
  } });
  const result = await reader(website, { identity: { source, names: ['Museum'] } });
  assert.equal(result.state, 'checked');assert.deepEqual(result.facts.map(fact => fact.text), [...prices, long, other]);
  assert.equal(validOfficialVisitorInfo({ ...result, source }, source), true);
  assert.equal(result.ticketDiagnostics.pages[0].facts, 7);assert(validTicketDiagnostics(result.ticketDiagnostics, source));
  assert.deepEqual(await reader(website), { website: result.website, state: result.state, checkedAt: result.checkedAt, facts: result.facts });
  assert.equal(reads, 1);assert.equal(selections, 1);
});

test('all selected conditions merge without duplicates and a failed enrichment preserves an earlier complete saved snapshot', async () => {
  const old = { ...itineraryStop({ name: 'Museum', url: source, latitude: 0, longitude: 0, hours: '24/7', officialInfo: {
    source, website, state: 'checked', checkedAt: 1000, facts: [...prices, long, other].map(text => ({ text, language: 'en', url: website })),
  } }, 'place'), duration: 30 };
  for (const selectFragments of [async () => ({ status: 'unavailable' }), async () => ({ status: 'ok', fragmentIds: ['invented'] })]) {
    const reader = createOfficialVisitorReader({ readPage: async () => document(html), selectFragments });
    const incomplete = await reader(website);assert.equal(incomplete.state, 'incomplete');
    assert.deepEqual(incomplete.facts.map(fact => fact.text), [...prices, long]);
    const refreshed = await refreshSelectedStops([old], 'UTC', { fetchResponse: async () => Response.json({ checks: [{
      key: '0', url: source, state: 'checked', checkedAt: Date.now(), hours: '24/7', officialInfo: { ...incomplete, source },
    }] }) });
    assert.deepEqual(refreshed.stops[0].officialInfo, old.officialInfo);
  }
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = itineraryStore(31, storage);store.add('2030-06-10', old);
  assert.deepEqual(itineraryStore(31, storage).read('2030-06-10').stops[0].officialInfo, old.officialInfo);
});

test('enrichment adds whole first-party prose beside a supported table without turning it into a structured offer', async () => {
  const reader = createOfficialVisitorReader({ readPage: async () => document('<h2>Admission tickets</h2><table><tr><td>Adult</td><td>15 EUR</td></tr></table><p>' + other + '</p>'),
    selectFragments: async input => { assert(input.fragments[0].text.includes(other));return { status: 'ok', fragmentIds: ['f1'] }; } });
  const result = await reader(website);assert.equal(result.ticketTables.length, 1);
  assert.equal(result.facts[0].text, other);assert.equal(result.ticketOffers, undefined);
});

test('collection bounds are explicit, validated and reported as incomplete instead of silently appearing complete', async () => {
  const paragraphs = Array.from({ length: 30 }, (_, i) => `<p>Admission category ${i} costs ${i + 1} EUR.</p>`).join('');
  const reader = createOfficialVisitorReader({ readPage: async () => document(paragraphs) });
  const result = await reader(website, { identity: { source, names: ['Museum'] } });
  assert.equal(result.facts.length, 24);assert.equal(result.state, 'incomplete');assert.equal(result.ticketDiagnostics.limited, true);
  assert(validOfficialVisitorInfo({ ...result, source }, source));assert(validTicketDiagnostics(result.ticketDiagnostics, source));
  assert.equal(validOfficialVisitorInfo({ ...result, source, facts: [...result.facts, result.facts[0]] }, source), false);
  const huge = Array.from({ length: 15 }, (_, i) => ({ text: `Admission ${i}: ` + 'x'.repeat(1900), language: 'en', url: website }));
  assert.equal(validOfficialVisitorInfo({ ...result, source, facts: huge }, source), false);
  const extracted = visitorPublication(document(huge.map(fact => `<p>${fact.text} Admission costs 15 EUR.</p>`).join('')));
  assert(extracted.facts.reduce((sum, fact) => sum + visitorQuoteText(fact).length, 0) <= 18000);assert(extracted.factsLimited);
  assert.equal(visitorPublication(document(`<p>Admission costs 15 EUR. ${'x'.repeat(2000)} Except children.</p>`)).facts.length, 0);
});

test('every passage near the UTF-8 input limit reaches classification without losing a final decision to ID overhead', async () => {
  const input = { fragments: Array.from({ length: 6 }, (_, index) => ({ id: 'f' + (index + 1), text: 'x'.repeat(970) })) };
  assert(new TextEncoder().encode(JSON.stringify(input)).length <= 6000);
  assert.equal(validTicketFragmentInput(input), true);
  const result = await selectTicketFragments(input, { fetchResponse: async (_url, options) => {
    const catalogue = JSON.parse(JSON.parse(options.body).messages[1].content);
    assert(new TextEncoder().encode(JSON.stringify(catalogue)).length <= 6000);
    assert.deepEqual(catalogue.passages, input.fragments.map(fragment => fragment.text));
    return Response.json({ done: true, message: { content: JSON.stringify({ topics: catalogue.passages.map(() => 'visit') }) } });
  } });
  assert.deepEqual(result.fragmentIds, input.fragments.map(fragment => fragment.id));
});

test('planner requests keep the full stored publication on device and send one complete fitting condition', () => {
  const facts = [long, ...prices, other].map(text => ({ text, language: 'en', url: website, place: source }));
  const officialInfo = { source, website, state: 'checked', checkedAt: 1000, facts };
  const request = recommendationRequest({ id: 1, name: 'Town', timezone: 'UTC', latitude: 0, longitude: 0 },
    { day: '2030-06-10', startTime: '09:00', endTime: '17:00', origin: { latitude: 0, longitude: 0 } },
    { places: [{ name: 'Museum', url: source, latitude: 0, longitude: 0, officialInfo }], events: [] },
    { language: 'en', pace: 'balanced', interests: [] });
  assert.deepEqual(request.places[0].officialInfo.facts, [facts[1]]);
  assert.equal(officialInfo.facts.length, 7);assert.equal(officialInfo.facts[0].text, long);
});
