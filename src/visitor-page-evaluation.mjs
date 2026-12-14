import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { load } from 'cheerio';
import { visitorWebsite, visitorQuoteLimits } from './official-visitor-data.mjs';
import { visitorPublication, createOfficialVisitorReader } from './official-visitor.mjs';
import { localModelConfig, warmLocalModel } from './local-model.mjs';
import { selectTicketFragments } from './ticket-fragment-model.mjs';

const normalized = text => text.replace(/\s+/g, ' ').trim();
const sourceUrl = url => typeof url === 'string' && visitorWebsite(url) === url;
const publishedText = text => typeof text === 'string' && text.length > 0 && text.length <= 12000 && normalized(text) === text;
function validReview(value, item) {
  return typeof value?.id === 'string' && /^[a-z0-9-]{1,64}$/.test(value.id) && publishedText(value.text) && sourceUrl(value.sourceUrl) &&
    new URL(value.sourceUrl).origin === new URL(item.website).origin && /^[a-z]{2,3}(?:-[a-zA-Z]{2,8})*$/.test(value.language) &&
    item.snapshots.some(snapshot => snapshot.state === 'read' && snapshot.url === value.sourceUrl) &&
    (value.context === undefined || Array.isArray(value.context) && value.context.length <= 4 && value.context.every(publishedText));
}
export function validVisitorPageEvaluation(suite) {
  return Boolean(suite?.version === 1 && typeof suite.description === 'string' && suite.description.length <= 500 &&
    Array.isArray(suite.cases) && suite.cases.length >= 1 && suite.cases.length <= 20 &&
    new Set(suite.cases.map(item => item?.id)).size === suite.cases.length && suite.cases.every(item =>
      typeof item?.id === 'string' && /^[a-z0-9-]{1,64}$/.test(item.id) && sourceUrl(item.website) && Array.isArray(item.snapshots) && item.snapshots.length >= 1 && item.snapshots.length <= 5 &&
      item.snapshots.some(snapshot => snapshot.requestedUrl === item.website && snapshot.state === 'read') &&
      new Set(item.snapshots.map(snapshot => snapshot?.requestedUrl)).size === item.snapshots.length && item.snapshots.every(snapshot =>
        sourceUrl(snapshot?.requestedUrl) && ['read', 'blocked', 'unavailable'].includes(snapshot.state) && typeof snapshot.retrievedAt === 'string' &&
        Number.isFinite(Date.parse(snapshot.retrievedAt)) && Date.parse(snapshot.retrievedAt) >= 0 && Date.parse(snapshot.retrievedAt) <= Date.now() &&
        (snapshot.state === 'read' ? sourceUrl(snapshot.url) && /^[a-f0-9]{64}$/.test(snapshot.sha256) && snapshot.file === snapshot.sha256 + '.html.gz' &&
          Number.isInteger(snapshot.bytes) && snapshot.bytes > 0 && snapshot.bytes <= 4000000 : snapshot.file === undefined)) &&
      Array.isArray(item.expected) && item.expected.length >= 1 && item.expected.length <= 20 &&
      (item.excluded === undefined || Array.isArray(item.excluded) && item.excluded.length <= 20) &&
      new Set([...item.expected, ...(item.excluded ?? [])].map(value => value?.id)).size === item.expected.length + (item.excluded?.length ?? 0) &&
      [...item.expected, ...(item.excluded ?? [])].every(value => validReview(value, item))) &&
    suite.cases.reduce((sum, item) => sum + item.snapshots.reduce((size, snapshot) => size + (snapshot.bytes || 0), 0), 0) <= 20000000);
}

function visibleText(html) {
  const $ = load(html);$('script,style,noscript,template,[hidden],[aria-hidden="true"]').remove();
  $('br').replaceWith(' ');$('p,li,div,h1,h2,h3,h4,h5,dt,dd,td,th,section').append(' ');
  return normalized($.root().text());
}

// Snapshots are never refreshed or fetched during evaluation.
export async function loadVisitorPageSnapshots(suite, directory) {
  if (!validVisitorPageEvaluation(suite)) throw Error('Invalid visitor-page fixture');
  const cases = new Map();
  for (const item of suite.cases) {
    const documents = new Map();
    for (const snapshot of item.snapshots) {
      if (snapshot.state !== 'read') { documents.set(snapshot.requestedUrl, { snapshot });continue; }
      const path = join(directory, snapshot.file);
      if ((await stat(path)).size > 4000000) throw Error('Compressed snapshot too large');
      const compressed = await readFile(path);
      const data = gunzipSync(compressed, { maxOutputLength: 4000000 });
      if (data.length !== snapshot.bytes || createHash('sha256').update(data).digest('hex') !== snapshot.sha256) throw Error('Snapshot integrity mismatch: ' + item.id);
      const html = data.toString('utf8'), language = (load(html)('html').attr('lang') || 'und').trim();
      const $ = load(html);$('script,style,noscript,template,[hidden],[aria-hidden="true"]').remove();
      $('br').replaceWith(' ');
      const headings = $('h1,h2,h3,h4,h5,h6').toArray().map(node => normalized($(node).text()));
      const entry = { snapshot, html, text: visibleText(html), headings, language: /^[a-z]{2,3}(?:-[a-zA-Z]{2,8})*$/.test(language) ? language : 'und' };
      documents.set(snapshot.requestedUrl, entry);documents.set(snapshot.url, entry);
    }
    for (const expected of [...item.expected, ...(item.excluded ?? [])]) {
      const entry = documents.get(expected.sourceUrl);
      if (!entry?.html || ![expected.text, ...(expected.context ?? [])].every(text => entry.text.includes(text)))
        throw Error('Reviewed passage or context absent from snapshot: ' + item.id + '/' + expected.id);
    }
    cases.set(item.id, documents);
  }
  return cases;
}

export function assessVisitorQuotes(expected, facts, { candidates = [], sent = [], omitted = [], noModel = false, modelUnavailable = false } = {}) {
  return expected.map(item => {
    const body = facts.filter(fact => fact.url === item.sourceUrl && normalized(fact.text).includes(item.text));
    const retained = body.some(fact => (item.context ?? []).every(text => normalized([...(fact.context ?? []), fact.text].join(' ')).includes(text)));
    const matches = text => [item.text, ...(item.context ?? [])].every(value => text.includes(value));
    const candidate = candidates.some(text => text.includes(item.text)), sentToModel = sent.some(matches);
    const omittedByBatchLimit = !sentToModel && omitted.some(matches);
    let stage = null;
    if (!retained) {
      if (item.text.length > visitorQuoteLimits.body && !body.length) stage = 'paragraph-too-long';
      else if (item.context?.length && !candidates.some(text => [item.text, ...item.context].every(value => text.includes(value)))) stage = 'context-not-extracted';
      else if (!candidate && !body.length) stage = 'not-extracted';
      else if (omittedByBatchLimit) stage = 'batch-limit';
      else if (!sentToModel) stage = noModel ? 'model-disabled' : 'fallback-not-used';
      else stage = modelUnavailable ? 'model-unavailable' : 'selection-miss';
    }
    return { id: item.id, sourceUrl: item.sourceUrl, bodyRetained: body.length > 0, retained,
      languageMatches: body.some(fact => fact.language === item.language), candidate, sentToModel, omittedByBatchLimit, stage };
  });
}

export async function evaluateVisitorPages(suite, { snapshots, config, repeats = 3, timeoutMs = 1500, maxPassages = 24,
  noModel = false, warmup = true, warm = warmLocalModel, select = selectTicketFragments, signal, onProgress = () => {} } = {}) {
  if (!validVisitorPageEvaluation(suite) || !(snapshots instanceof Map) || !Number.isInteger(repeats) || repeats < 1 || repeats > 10 ||
      timeoutMs !== 1500) throw Error('Invalid page evaluation settings; the production reader uses 1500 ms');
  if (!Number.isInteger(maxPassages) || maxPassages < 1 || maxPassages > 24 || noModel && maxPassages !== 24) {
    throw Error('Invalid page evaluation passage limit');
  }
  if (!noModel) config = config ? localModelConfig({ LOCAL_AI_URL: config.url, LOCAL_AI_MODEL: config.model }) : localModelConfig();
  const startedAt = new Date().toISOString(), runs = [];
  let warmupResult = { status: 'skipped', elapsedMs: 0 }, status = 'complete';
  if (!noModel && warmup && !signal?.aborted) {
    onProgress({ stage: 'warmup' });const started = performance.now();let ready = false;
    try { ready = await warm({ config, signal }); } catch { /* Continue deterministic reading with unavailable inference. */ }
    warmupResult = { status: ready ? 'ready' : 'unavailable', elapsedMs: performance.now() - started };
  }
  rounds: for (let round = 1; round <= repeats; round++) for (const item of suite.cases) {
    if (signal?.aborted) { status = 'cancelled';break rounds; }
    const documents = snapshots.get(item.id), sent = [], omitted = [], modelCalls = [], unknown = new Set(), candidates = [];
    for (const entry of new Set(documents.values())) if (entry.html) candidates.push(...visitorPublication({ url: new URL(entry.snapshot.url), html: entry.html }, { includeFragments: true }).fragments);
    const stamp = Math.max(...item.snapshots.map(snapshot => Date.parse(snapshot.retrievedAt))), started = performance.now();
    const reader = createOfficialVisitorReader({ now: () => stamp, readPage: async url => {
      signal?.throwIfAborted();const entry = documents.get(url.href);
      if (!entry) { unknown.add(url.href);throw Error('Uncaptured source URL'); }
      if (entry.snapshot.state !== 'read') throw Object.assign(Error('Recorded read failure'), entry.snapshot.state === 'blocked' ? { code: 'UNLINKED_ORIGIN' } : {});
      return { url: new URL(entry.snapshot.url), html: entry.html };
    }, ...(!noModel && { selectFragments: async (input, options) => {
      const batch = { fragments: input.fragments.slice(0, maxPassages) };
      sent.push(...batch.fragments.map(fragment => fragment.text));
      omitted.push(...input.fragments.slice(maxPassages).map(fragment => fragment.text));
      const began = performance.now();
      let result;
      try {
        result = warmupResult.status === 'unavailable' ? { status: 'unavailable', reason: 'warmup', fragmentIds: [] } : await select(batch, { ...options, config });
        return result;
      } finally {
        const elapsedMs = performance.now() - began;
        const completed = ['ok', 'empty'].includes(result?.status);
        const timedOut = options.signal?.reason?.name === 'TimeoutError' || elapsedMs >= options.timeoutMs || result?.reason === 'timeout';
        const reason = timedOut ? 'timeout' : ['warmup', 'invalid-response'].includes(result?.reason) ? result.reason : 'unavailable';
        modelCalls.push({
          status: completed && !timedOut ? result.status : 'unavailable',
          elapsedMs,
          passages: batch.fragments.length,
          omittedPassages: input.fragments.length - batch.fragments.length,
          ...(completed && !timedOut ? (result.timing && { timing: result.timing }) : { reason }),
        });
      }
    } }) });
    let result;
    try { result = await reader(item.website, { signal }); }
    catch (error) { if (signal?.aborted) { status = 'cancelled';break rounds; }throw error; }
    const quotes = result.facts.map(fact => ({ ...fact, retrievedAt: documents.get(fact.url)?.snapshot.retrievedAt ?? null }));
    const citationsValid = quotes.every(fact => documents.get(fact.url)?.text.includes(normalized(fact.text)) &&
      (fact.context ?? []).every(text => documents.get(fact.url)?.headings.includes(text)) &&
      documents.get(fact.url)?.language === fact.language && fact.retrievedAt);
    const reviewed = assessVisitorQuotes(item.expected, quotes, { candidates, sent, omitted, noModel, modelUnavailable: modelCalls.some(call => call.status === 'unavailable') });
    const unwanted = assessVisitorQuotes(item.excluded ?? [], quotes).filter(value => value.retained).map(value => value.id);
    const run = { caseId: item.id, round, available: !unknown.size, readerState: result.state, elapsedMs: performance.now() - started,
      reviewComplete: reviewed.every(value => value.retained) && !unwanted.length && citationsValid && !unknown.size,
      reviewed, unwanted, quotes, citationsValid: Boolean(citationsValid), unrecordedUrls: [...unknown], modelCalls };
    runs.push(run);onProgress({ stage: 'run', ...run });
  }
  const reviewed = runs.flatMap(run => run.reviewed), retained = reviewed.filter(value => value.retained).length;
  const quoteRepeatability = suite.cases.map(item => {
    const attempts = runs.filter(run => run.caseId === item.id);
    const distinctQuoteSets = new Set(attempts.map(run => JSON.stringify(run.quotes.map(({ text, context, language, url }) =>
      ({ text, ...(context && { context }), language, url }))))).size;
    return { caseId: item.id, attempts: attempts.length, distinctQuoteSets,
      repeatable: repeats >= 2 && attempts.length === repeats ? distinctQuoteSets === 1 : null };
  });
  return { version: 1, status, passed: status === 'complete' && runs.length === suite.cases.length * repeats && runs.every(run => run.reviewComplete),
    startedAt, finishedAt: new Date().toISOString(), model: noModel ? null : config.model,
    dataset: { sha256: createHash('sha256').update(JSON.stringify(suite)).digest('hex'), description: suite.description, cases: suite.cases.length },
    settings: { scope: 'captured-html-quote-reader', repeats, timeoutMs, maxPassages, noModel, warmup }, warmup: warmupResult,
    sources: suite.cases.map(({ id, website, snapshots: records }) => ({ id, website, snapshots: records })),
    summary: { attempts: runs.length, plannedAttempts: suite.cases.length * repeats, reviewedPassages: reviewed.length, retained, missing: reviewed.length - retained,
      reviewRetention: reviewed.length ? retained / reviewed.length : null, completeReviews: runs.filter(run => run.reviewComplete).length,
      reviewedOmittedByBatchLimit: reviewed.filter(item => item.omittedByBatchLimit && !item.retained).length,
      invalidCitations: runs.filter(run => !run.citationsValid).length, unrecordedRequests: runs.reduce((sum, run) => sum + run.unrecordedUrls.length, 0),
      unwantedSelections: runs.reduce((sum, run) => sum + run.unwanted.length, 0), unknownLanguageQuotes: runs.reduce((sum, run) => sum + run.quotes.filter(quote => quote.language === 'und').length, 0),
      modelCalls: runs.reduce((sum, run) => sum + run.modelCalls.length, 0), unstableQuoteCases: quoteRepeatability.filter(item => item.repeatable === false).length },
    quoteRepeatability, runs };
}
