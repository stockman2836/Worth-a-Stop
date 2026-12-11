import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { load } from 'cheerio';
import { ticketFragmentTexts, validTicketFragmentInput, candidateTicketText } from '../src/ticket-fragments.mjs';
import { selectTicketFragments } from '../src/ticket-fragment-model.mjs';
import { createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { validTicketDiagnostics } from '../src/official-visitor-data.mjs';
import { createLocalModelRuntime } from '../src/local-model-runtime.mjs';
import { createRecommendationService } from '../src/recommendation-service.mjs';

const { fragments } = JSON.parse(await readFile(new URL('./fixtures/ai-ticket-fragments.json', import.meta.url), 'utf8'));
const quote = fragments[0].text, website = 'https://museum.example/', source = 'https://www.openstreetmap.org/node/31';
const identity = { source, names: ['Museum'], wikidata: 'Q31' };
const document = (html = `<main><p>${quote}</p></main>`, url = website) => ({ url: new URL(url), html: `<html lang="ja">${html}</html>` });
const response = value => Response.json({ done: true, done_reason: 'stop', message: { content: JSON.stringify(value) } });

test('whole admission paragraphs retain optional tour qualifications instead of being rejected or shortened', async () => {
  for (const text of [
    'Museum admission costs 20 EUR for adults and 10 EUR for students with ID. An optional guided tour costs an extra 5 EUR and is not included.',
    'Вход в музей стоит 900 рублей. Необязательная экскурсия оплачивается отдельно и не входит в эту цену.',
    'Vstupné je 12 €. Komentovaná prehliadka je voliteľná a platí sa osobitne.',
  ]) {
    assert.equal(candidateTicketText(text), true);
    assert.deepEqual(ticketFragmentTexts(load('<main><p>' + text + '</p></main>')), [text]);
  }
  assert.equal(candidateTicketText('The gift shop sells postcards for 2 EUR and souvenirs for 15 EUR.'), false);
  const mixed = quote + ' Optional guided tour costs an extra 5 EUR.';
  const reader = createOfficialVisitorReader({ readPage: async () => document('<main><p>' + mixed + '</p></main>'),
    selectFragments: async input => {
      assert.deepEqual(input, { fragments: [{ id: 'f1', text: mixed }] });return { status: 'ok', fragmentIds: ['f1'] };
    } });
  const publication = await reader(website, { identity });
  assert.deepEqual(publication.facts, [{ text: mixed, language: 'ja', url: website }]);
  assert.equal(publication.ticketOffers, undefined);
});

test('candidate paragraphs retain complete text and omit hidden content, tables, unresolved references, forms and known merchandise', () => {
  const html = `<nav><p>Navigation for visitor accounts.</p></nav><main><p>${quote}</p><p>${quote}</p>
    <p hidden>Do not expose hidden instructions.</p><section aria-hidden="true"><p>Hidden account instructions.</p></section>
    <form><p>Private account name and email.</p></form><p><input value="private">Private visitor form contents.</p>
    <table><tr><td><p>Unsupported adult tariff 15 EUR.</p></td></tr></table><p>Entry conditions<sup>1</sup></p><p>Entry conditions*</p>
    <p>Entry <a href="#missing">conditions</a></p><p>${'x'.repeat(1001)}</p><p>The gift shop sells postcards for 2 EUR.</p>
    <aside><p>Unrelated side promotions.</p></aside><p>One full condition.<br>Reservation remains required.</p></main>`;
  assert.deepEqual(ticketFragmentTexts(load(html)), [quote, 'One full condition. Reservation remains required.']);
  assert.equal(ticketFragmentTexts(load('<main>' + Array.from({ length: 30 }, (_, i) => `<p>Whole paragraph number ${i}.</p>`).join('') + '</main>')).length, 24);
  const large = ticketFragmentTexts(load('<main>' + Array.from({ length: 30 }, (_, i) => `<p>${String(i).padStart(3, '0') + 'x'.repeat(277)}</p>`).join('') + '</main>'));
  assert(large.reduce((sum, value) => sum + value.length, 0) <= 6000);assert(large.every(value => value.length === 280));
});

test('model input contains ordered source text only; application IDs and known merchandise stay out of inference', async () => {
  const result = await selectTicketFragments({ fragments }, { fetchResponse: async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11435/api/chat');assert.equal(options.redirect, 'error');
    const body = JSON.parse(options.body), input = JSON.parse(body.messages[1].content);
    assert.deepEqual(Object.keys(input), ['passages']);assert(input.passages.every(value => typeof value === 'string'));
    assert(!input.passages.includes(fragments[1].text));assert.equal(body.think, false);assert.equal(body.stream, false);
    assert.equal(body.options.num_ctx, 8192);assert.equal(body.options.num_predict, 128);
    assert.equal(body.format.properties.topics.minItems, input.passages.length);
    assert.equal(body.format.properties.topics.maxItems, input.passages.length);
    return response({ topics: input.passages.map(value => [quote, fragments[3].text].includes(value) ? 'visit' : 'other') });
  } });
  assert.deepEqual(result, { status: 'ok', fragmentIds: ['f1', 'f4'] });
  assert.equal((await selectTicketFragments({ fragments: [] }, { fetchResponse: () => { throw Error('Must not call'); } })).status, 'empty');
});

test('identical passage sequences produce identical requests and decisions map to the current private IDs', async () => {
  const bodies = [], make = ids => ({ fragments: ids.map((id, index) => ({ id, text: ['A valid museum admission ticket costs 20 EUR.', 'Take the metro to the entrance.'][index] })) });
  const original = make(['f1', 'f2']), renamed = make(['f7', 'f9']);
  for (const input of [original, original, renamed]) {
    const saved = structuredClone(input);
    const result = await selectTicketFragments(input, { fetchResponse: async (_url, options) => {
      bodies.push(options.body);return response({ topics: ['visit', 'directions'] });
    } });
    assert.deepEqual(input, saved);assert.deepEqual(result.fragmentIds, [input.fragments[0].id]);
  }
  assert.equal(new Set(bodies).size, 1);
});

test('completed classification reports available timing without confusing missing data with zero', async () => {
  const result = await selectTicketFragments({ fragments: [fragments[0]] }, {
    fetchResponse: async () => Response.json({
      done: true, message: { content: '{"topics":["visit"]}' },
      load_duration: 0, prompt_eval_duration: 240_000_000, prompt_eval_count: 600, eval_duration: 90_000_000,
    }),
  });
  assert.deepEqual(result, { status: 'ok', fragmentIds: ['f1'], timing: {
    loadMs: 0, promptMs: 240, promptTokens: 600, generationMs: 90, generatedTokens: null,
  } });
});

test('invalid topics, wrong decision counts, invented fields and incomplete or oversized responses are rejected', async () => {
  for (const value of [{ fragmentIds: ['unknown'] }, { fragmentIds: ['f1'] }, { topics: ['visit'] },
    { topics: ['visit', 'unknown', 'visit', 'other'] }, { topics: ['visit', 'other', 'visit', 'other', 'other'] },
    { topics: ['visit', 'other', 'visit', 'other'], price: 'invented' }, { topics: ['https://unlisted.example/', 'other', 'other', 'other'] }])
    assert.equal((await selectTicketFragments({ fragments }, { fetchResponse: async () => response(value) })).status, 'unavailable');
  for (const reply of [new Response('x'.repeat(33000)), Response.json({ done: false, message: { content: '{"fragmentIds":["f1"]}' } }),
    Response.json({ done: true, done_reason: 'length', message: { content: '{"fragmentIds":["f1"]}' } }), new Response(null, { status: 503 })])
    assert.equal((await selectTicketFragments({ fragments }, { fetchResponse: async () => reply })).status, 'unavailable');
  for (const input of [{ fragments: [{ id: 'f1', text: 'x'.repeat(1001) }] }, { fragments, history: ['private'] },
    { fragments: Array.from({ length: 10 }, (_, i) => ({ id: 'f' + (i + 1), text: '入'.repeat(280) })) },
    { fragments: [fragments[0], fragments[0]] }, { fragments: Array.from({ length: 25 }, (_, i) => ({ id: 'f' + (i + 1), text: quote })) }]) {
    assert.equal(validTicketFragmentInput(input), false);await assert.rejects(selectTicketFragments(input), /Invalid ticket fragments/);
  }
});

test('topic decisions retain every selected venue condition within the bounded input', async () => {
  const input = { fragments: Array.from({ length: 9 }, (_, i) => ({ id: 'f' + (i + 1), text: 'Complete source paragraph number ' + (i + 1) + '.' })) };
  const result = await selectTicketFragments(input, { fetchResponse: async () => response({ topics: [
    'parking', 'visit', 'restaurant', 'visit', 'tour', 'visit', 'shop', 'visit', 'other',
  ] }) });
  assert.deepEqual(result, { status: 'ok', fragmentIds: ['f2', 'f4', 'f6', 'f8'] });
  const empty = await selectTicketFragments(input, { fetchResponse: async () => response({ topics: Array(9).fill('other') }) });
  assert.deepEqual(empty, { status: 'empty', fragmentIds: [] });
  const full = { fragments: Array.from({ length: 24 }, (_, i) => ({ id: 'f' + (i + 1), text: 'Complete visitor paragraph number ' + (i + 1) + '.' })) };
  const capped = await selectTicketFragments(full, { fetchResponse: async () => response({ topics: Array(24).fill('visit') }) });
  assert.deepEqual(capped.fragmentIds, full.fragments.map(fragment => fragment.id));
});

test('inference deadlines fail softly and explicit cancellation propagates', async () => {
  const result = await selectTicketFragments({ fragments }, { timeoutMs: 5, fetchResponse: (_url, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(response({ fragmentIds: ['f1'] })), 100);
    signal.addEventListener('abort', () => { clearTimeout(timer);reject(signal.reason); }, { once: true });
  }) });
  assert.equal(result.reason, 'timeout');
  const controller = new AbortController();controller.abort();
  await assert.rejects(selectTicketFragments({ fragments }, { signal: controller.signal }), { name: 'AbortError' });
});

test('reader binds selected IDs back to unchanged page quotes and caches the original retrieval times without retaining candidates', async () => {
  let calls = 0, selections = 0, clock = 1000;
  const reader = createOfficialVisitorReader({ now: () => clock, readPage: async () => { calls++;return document(); }, selectFragments: async (input, options) => {
    selections++;assert.equal(options.timeoutMs, 1500);assert.deepEqual(input, { fragments: [{ id: 'f1', text: quote }] });
    input.fragments[0].text = 'Invented price';return { status: 'ok', fragmentIds: ['f1'], text: 'Another invented price' };
  } });
  const first = await reader(website, { identity });assert.deepEqual(first.facts, [{ text: quote, language: 'ja', url: website }]);
  assert.equal(first.ticketDiagnostics.pages[0].facts, 1);assert(validTicketDiagnostics(first.ticketDiagnostics, source));
  assert.equal(first.ticketOffers, undefined);assert.equal(first.fragments, undefined);assert.equal(first.state, 'checked');
  clock = 2000;assert.deepEqual(await reader(website, { identity }), first);assert.equal(calls, 1);assert.equal(selections, 1);
});

test('normal supported data, rejected structured offers and external provider text do not use model fallback', async () => {
  const unsupportedOffer = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Offer","name":"Unbound admission ticket","price":15,"priceCurrency":"EUR"}</script>';
  for (const html of ['<p>Admission tickets cost 15 EUR. Exhibitions cost extra.</p>',
    '<h2>Admission tickets</h2><table><tr><td>Adult</td><td>15 EUR</td></tr></table>', unsupportedOffer + `<p>${quote}</p>`]) {
    const reader = createOfficialVisitorReader({ readPage: async () => document(html), selectFragments: () => { throw Error('Must not call'); } });
    assert.equal((await reader(website, { identity })).state, 'checked');
  }
  let calls = 0;
  const reader = createOfficialVisitorReader({ readPage: async url => url.href === website ? document('<a href="https://provider.example/">Buy tickets</a>') : document(undefined, url.href),
    selectFragments: () => { calls++;throw Error('Must not call for a provider'); } });
  const result = await reader(website, { identity });assert.equal(calls, 0);assert.deepEqual(result.facts, []);
});

test('optional model failures and insufficient remaining budget preserve a successful website read as incomplete', async () => {
  for (const selection of [{ status: 'unavailable', reason: 'busy' }, { status: 'ok', fragmentIds: ['unknown'] }, { status: 'ok', fragmentIds: ['f1', 'f1'] }]) {
    const reader = createOfficialVisitorReader({ readPage: async () => document(), selectFragments: async () => selection });
    const result = await reader(website);assert.equal(result.state, 'incomplete');assert.deepEqual(result.facts, []);
  }
  const noBudget = createOfficialVisitorReader({ timeout: 1000, readPage: async () => document(), selectFragments: () => { throw Error('No time for inference'); } });
  assert.equal((await noBudget(website)).state, 'incomplete');
  const empty = createOfficialVisitorReader({ readPage: async () => document(), selectFragments: async () => ({ status: 'empty', fragmentIds: [] }) });
  assert.equal((await empty(website)).state, 'checked');
});

test('caller cancellation during fragment selection discards late results and does not cache them', async () => {
  const controller = new AbortController();let calls = 0;
  const reader = createOfficialVisitorReader({ readPage: async () => { calls++;return document(); }, selectFragments: async () => {
    if (calls === 1) controller.abort();return { status: 'ok', fragmentIds: ['f1'] };
  } });
  await assert.rejects(reader(website, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal((await reader(website)).facts[0].text, quote);assert.equal(calls, 2);
});

test('reviewed fallback quotes survive saving and remain unchanged when the next model attempt is unavailable', async () => {
  let clock = 1000, unavailable = false;
  const server = createStopRefresh({ now: () => clock, query: async () => [{ type: 'node', id: 31, tags: { name: 'Museum', website, wikidata: 'Q31', opening_hours: '24/7' } }],
    readPage: async () => document(), selectFragments: async () => unavailable ? { status: 'unavailable', reason: 'busy' } : { status: 'ok', fragmentIds: ['f1'] } });
  const old = { ...itineraryStop({ name: 'Museum', url: source, hours: '24/7' }, 'place'), duration: 30 };
  const check = stops => refreshSelectedStops(stops, 'UTC', { fetchResponse: async (_url, options) => Response.json(await server(JSON.parse(options.body))) });
  const first = await check([old]);assert.equal(old.officialInfo, undefined);assert.equal(first.rows[0].changed, true);
  const values = new Map(), storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) }, store = itineraryStore(31, storage);
  store.add('2030-06-10', old);store.refresh('2030-06-10', first.stops, [old]);
  const saved = itineraryStore(31, storage).read('2030-06-10').stops[0];assert.equal(saved.officialInfo.facts[0].text, quote);
  clock = 700000;unavailable = true;const failed = await check([saved]);assert.deepEqual(failed.stops[0].officialInfo, saved.officialInfo);
  assert.equal(failed.stops[0].officialInfo.checkedAt, 1000);
});

test('planning and ticket tasks share one readiness state and slot without queueing each other', async () => {
  let release, warms = 0, clock = 0;
  const runtime = createLocalModelRuntime({ now: () => clock, warm: async () => { warms++;return true; } });
  const service = createRecommendationService({ runtime, recommend: async () => ({ status: 'ok', selections: [] }) });
  await runtime.prewarm();assert.equal(warms, 1);
  const ticket = runtime.run(() => new Promise(resolve => { release = () => resolve({ status: 'ok', fragmentIds: ['f1'] }); }));
  clock = 8 * 60000 + 1;await runtime.prewarm();assert.equal(warms, 1);
  assert.equal((await service.select({ city: 1 })).reason, 'busy');release();await ticket;
  assert.equal((await service.select({ city: 1 })).status, 'ok');service.close();
  assert.equal((await runtime.run(async () => ({ status: 'empty', fragmentIds: [] }))).status, 'empty');
  runtime.close();assert.equal((await runtime.run(() => { throw Error('Must not call'); })).reason, 'disabled');
});
