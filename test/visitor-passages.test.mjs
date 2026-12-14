import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from 'cheerio';
import { visitorPassages } from '../src/visitor-passages.mjs';
import { ticketFragmentCandidates } from '../src/ticket-fragments.mjs';
import { visitorPublication, createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { validVisitorQuoteText, validOfficialVisitorInfo } from '../src/official-visitor-data.mjs';
import { itineraryStop } from '../src/itinerary.mjs';
import { placeKnowledge } from '../src/place-knowledge-data.mjs';
import { assessVisitorQuotes } from '../src/visitor-page-evaluation.mjs';

const website = 'https://museum.example/', source = 'https://www.openstreetmap.org/node/31';
const document = html => ({ html, url: new URL(website) });

test('semantic main content excludes navigation, document contents and page lists', () => {
  const $ = load(`<div role="navigation"><p>Adult admission costs 99 EUR.</p></div>
    <main><div role="doc-toc"><p>Administration and school tours.</p></div>
    <div role="doc-pagelist"><p>Continue to the next page of the publication.</p></div>
    <div role="menubar"><p>Admission and membership navigation.</p></div>
    <h1>Visit</h1><section><h2>Children under 6</h2><p>General admission is free.</p></section>
    <section><p>Adults must bring identification.</p></section><h2>Booking</h2><p>Advance admission booking is required.</p>
    <p><a href="/map">Download our visitor map here</a></p></main>
    <aside><p>Adult admission costs 88 EUR.</p></aside>`);
  const passages = visitorPassages($);
  assert.deepEqual(passages.map(({ text, context }) => ({ text, context })), [
    { text: 'General admission is free.', context: ['Visit', 'Children under 6'] },
    { text: 'Adults must bring identification.', context: ['Visit'] },
    { text: 'Advance admission booking is required.', context: ['Visit', 'Booking'] },
  ]);
});

test('nested audience conditions precede earlier directions while published eligibility lists remain eligible', () => {
  const directions = Array.from({ length: 30 }, (_, index) => `<p>Transport route number ${index} from the station.</p>`).join('');
  const html = `<section><h1>Visitor information</h1><h2>Directions</h2><ul><li>Walk from the train station.</li></ul>${directions}
    <div><h2>Admission</h2></div><div><h3>Children under 6</h3><p>General admission is free.</p></div>
    <div><h3>Adults with identification</h3><p>General admission is free.</p></div>
    <div><h3>Other visitors</h3><ul><li>Bring proof of residence.</li></ul></div></section>`;
  const candidates = ticketFragmentCandidates(load(html));
  assert.equal(candidates.length, 24);
  assert.deepEqual(candidates.slice(0, 2).map(item => item.quote), [
    { text: 'General admission is free.', context: ['Visitor information', 'Admission', 'Children under 6'] },
    { text: 'General admission is free.', context: ['Visitor information', 'Admission', 'Adults with identification'] },
  ]);
  assert(candidates.some(item => item.quote.text === 'Bring proof of residence.' && item.quote.context.includes('Other visitors')));
});

test('context never qualifies an unrelated priced body or gets truncated to fit the quote budget', () => {
  const html = '<main><h1>Admission</h1><p>Car parking costs 20 EUR per day.</p></main>';
  assert.deepEqual(visitorPublication(document(html)).facts, []);
  const long = `<main><h1>${'Heading '.repeat(80)}</h1><p>General admission is free.</p></main>`;
  assert.deepEqual(visitorPublication(document(long)).facts, []);
  assert.deepEqual(ticketFragmentCandidates(load(long)), []);
  assert.equal(validVisitorQuoteText({ text: 'x'.repeat(270), context: ['Children under 6'] }), true);
  assert.equal(validVisitorQuoteText({ text: 'x'.repeat(2000), context: Array(3).fill('h'.repeat(400)) }), false);
  for (const context of [[], [''], ['x\n'], Array(7).fill('Age')])
    assert.equal(validVisitorQuoteText({ text: 'General admission is free.', context }), false);
});

test('a long published heading can be saved intact without widening the model input budget', () => {
  const heading = 'Published audience eligibility '.repeat(12).trim();
  const html = `<main><h1>${heading}</h1><h2>${heading}</h2><h3>${heading}</h3><p>General admission is free.</p></main>`;
  assert.deepEqual(visitorPublication(document(html)).facts[0].context, [heading, heading, heading]);
  assert.deepEqual(ticketFragmentCandidates(load(html)), []);
});

test('a heading in an empty venue card does not become context for a later sibling paragraph', () => {
  const passages = visitorPassages(load('<main><h1>Tickets</h1><div><h2>Other venue</h2><div>Address in another city</div></div><p>General admission is free.</p></main>'));
  assert.deepEqual(passages[0].context, ['Tickets']);
});

test('model-selected text maps back to the original body and heading path through storage and source display', async () => {
  const body = 'Published condition for this audience.', context = ['Visitor information', 'Children under 6'];
  const html = `<main><h1>${context[0]}</h1><h2>${context[1]}</h2><p>${body}</p></main>`;
  const reader = createOfficialVisitorReader({ readPage: async () => document(html), selectFragments: async input => {
    assert.deepEqual(input.fragments, [{ id: 'f1', text: [...context, body].join(' ') }]);
    return { status: 'ok', fragmentIds: ['f1'] };
  } });
  const info = { ...await reader(website), source };
  assert.deepEqual(info.facts, [{ text: body, context, language: 'und', url: website }]);
  assert.equal(validOfficialVisitorInfo(info, source), true);
  const stop = itineraryStop({ name: 'Museum', url: source, latitude: 0, longitude: 0, officialInfo: info }, 'place');
  assert.deepEqual(stop.officialInfo.facts, info.facts);
  assert.notEqual(stop.officialInfo.facts[0].context, info.facts[0].context);
  const entry = placeKnowledge(stop, 'ru').find(entry => entry.kind === 'official');
  assert.deepEqual(entry.context, context);assert.equal(entry.text, `«${body}»`);
  const expected = [{ text: body, context: [context[1]], sourceUrl: website, language: 'und' }];
  assert.equal(assessVisitorQuotes(expected, info.facts)[0].retained, true);
  assert.equal(assessVisitorQuotes(expected, [{ text: body, language: 'und', url: website }])[0].retained, false);
});
