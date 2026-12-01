import { createHash } from 'node:crypto';
import { localModelConfig, warmLocalModel } from './local-model.mjs';
import { selectTicketFragments } from './ticket-fragment-model.mjs';
import { validTicketFragmentInput, validFragmentSelection, candidateTicketText } from './ticket-fragments.mjs';

export function validTicketEvaluation(suite) {
  return Boolean(suite && suite.version === 1 && typeof suite.description === 'string' && suite.description.length <= 500 &&
    Array.isArray(suite.cases) && suite.cases.length >= 1 && suite.cases.length <= 40 &&
    new Set(suite.cases.map(item => item?.id)).size === suite.cases.length && suite.cases.every(item =>
      item && typeof item.id === 'string' && /^[a-z0-9-]{1,64}$/.test(item.id) && typeof item.language === 'string' && /^[a-z]{2,3}$/.test(item.language) &&
      validTicketFragmentInput({ fragments: item.fragments }) && validFragmentSelection({ fragmentIds: item.expectedIds }, { fragments: item.fragments })));
}

const ratio = (count, total) => total ? count / total : null;
function latency(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const percentile = value => sorted.length ? sorted[Math.ceil(sorted.length * value) - 1] : null;
  return { samples: sorted.length, p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1) ?? null };
}

export function summarizeTicketEvaluation(suite, runs, repeats) {
  const successful = runs.filter(run => run.available), unavailable = runs.filter(run => !run.available);
  const total = field => successful.reduce((sum, run) => sum + run[field].length, 0);
  const truePositives = total('matchedIds'), falsePositives = total('extraIds'), falseNegatives = total('missingIds');
  const exactMatches = successful.filter(run => run.exact).length;
  const expectedAcrossAttempts = runs.reduce((sum, run) => sum + suite.cases.find(item => item.id === run.caseId).expectedIds.length, 0);
  const cases = suite.cases.map(item => {
    const attempts = runs.filter(run => run.caseId === item.id), valid = attempts.filter(run => run.available);
    const distinctSelections = new Set(valid.map(run => JSON.stringify(run.selectedIds.slice().sort()))).size;
    const lexicalExcludedIds = item.fragments.filter(fragment => !candidateTicketText(fragment.text)).map(fragment => fragment.id);
    return { id: item.id, language: item.language, attempts: attempts.length, successful: valid.length,
      exactMatches: valid.filter(run => run.exact).length, distinctSelections, lexicalExcludedIds,
      lexicalExcludedExpectedIds: item.expectedIds.filter(id => lexicalExcludedIds.includes(id)),
      repeatable: repeats >= 2 && valid.length === repeats ? distinctSelections === 1 : null };
  });
  return { attempts: runs.length, plannedAttempts: suite.cases.length * repeats, successful: successful.length, unavailable: unavailable.length,
    availability: ratio(successful.length, runs.length), exactMatches, exactMatchRate: ratio(exactMatches, runs.length),
    truePositives, falsePositives, falseNegatives, precision: ratio(truePositives, truePositives + falsePositives),
    recall: ratio(truePositives, truePositives + falseNegatives), effectiveRecall: ratio(truePositives, expectedAcrossAttempts),
    latencyMs: { successful: latency(successful.map(run => run.elapsedMs)), unavailable: latency(unavailable.map(run => run.elapsedMs)) }, cases };
}

// Diagnostic only. Expected labels and case metadata never reach the selector.
export async function evaluateTicketFragments(suite, { config = localModelConfig(), repeats = 3, timeoutMs = 1500,
  warmup = true, warm = warmLocalModel, select = selectTicketFragments, signal, clock = () => performance.now(),
  onProgress = () => {} } = {}) {
  if (!validTicketEvaluation(suite) || !Number.isInteger(repeats) || repeats < 1 || repeats > 10 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 20000) throw Error('Invalid evaluation settings or fixture');
  config = localModelConfig({ LOCAL_AI_URL: config.url, LOCAL_AI_MODEL: config.model });
  const startedAt = new Date().toISOString(), runs = [];
  let status = 'complete', warmupResult = { status: 'skipped', elapsedMs: 0 };
  if (signal?.aborted) status = 'cancelled';
  else if (warmup) {
    onProgress({ stage: 'warmup' });const started = clock();
    try { warmupResult = { status: await warm({ config, signal }) ? 'ready' : 'unavailable', elapsedMs: Math.max(0, clock() - started) }; }
    catch { warmupResult = { status: 'unavailable', elapsedMs: Math.max(0, clock() - started) }; }
    if (signal?.aborted) status = 'cancelled';
    else if (warmupResult.status !== 'ready') status = 'unavailable';
  }
  rounds: for (let round = 1; round <= repeats && status === 'complete'; round++) {
    for (const item of suite.cases) {
      if (signal?.aborted) { status = 'cancelled';break rounds; }
      const started = clock();let result;
      try { result = await select({ fragments: structuredClone(item.fragments) }, { config, signal, timeoutMs }); }
      catch { if (signal?.aborted) { status = 'cancelled';break rounds; } result = { status: 'unavailable', reason: 'selection-error' }; }
      if (signal?.aborted) { status = 'cancelled';break rounds; }
      const elapsedMs = Math.max(0, clock() - started);
      let reason = 'invalid-response';
      let available = ['ok', 'empty'].includes(result?.status) && validFragmentSelection({ fragmentIds: result.fragmentIds }, { fragments: item.fragments }) &&
        (result.status !== 'empty' || result.fragmentIds.length === 0);
      if (elapsedMs >= timeoutMs) { available = false;reason = 'timeout'; }
      else if (result?.status === 'unavailable' && ['timeout', 'unavailable', 'invalid-response', 'selection-error'].includes(result.reason)) reason = result.reason;
      const selectedIds = available ? result.fragmentIds.slice() : null;
      const run = { caseId: item.id, language: item.language, round, available, elapsedMs,
        ...(available ? { selectedIds, matchedIds: selectedIds.filter(id => item.expectedIds.includes(id)),
          extraIds: selectedIds.filter(id => !item.expectedIds.includes(id)), missingIds: item.expectedIds.filter(id => !selectedIds.includes(id)),
          exact: selectedIds.length === item.expectedIds.length && selectedIds.every(id => item.expectedIds.includes(id)) } : { selectedIds: null, reason, exact: false }) };
      runs.push(run);onProgress({ stage: 'run', ...run });
    }
  }
  const summary = summarizeTicketEvaluation(suite, runs, repeats);
  return { version: 1, status, passed: status === 'complete' && runs.length === summary.plannedAttempts && summary.exactMatches === runs.length,
    startedAt, finishedAt: new Date().toISOString(), model: config.model,
    dataset: { sha256: createHash('sha256').update(JSON.stringify(suite)).digest('hex'), description: suite.description, cases: suite.cases.length },
    settings: { repeats, timeoutMs, warmup, order: 'fixture-order-per-round', scope: 'fragment-selector' }, warmup: warmupResult, summary, runs };
}
