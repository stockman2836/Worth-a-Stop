import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { evaluateTicketFragments, validTicketEvaluation } from '../src/ticket-evaluation.mjs';

const fragments = [
  { id: 'f1', text: 'General admission costs 20 EUR for adults.' },
  { id: 'f2', text: 'Students pay 10 EUR with valid student ID.' },
  { id: 'f3', text: 'Parking costs 3 EUR per hour until closing.' },
];
const suite = { version: 1, description: 'Synthetic unit evaluation.', cases: [
  { id: 'positive', language: 'en', fragments, expectedIds: ['f1', 'f2'] },
  { id: 'negative', language: 'en', fragments: [fragments[2]], expectedIds: [] },
] };

test('evaluation counts extras and misses, measures successful latency and separates repeatability from correctness', async () => {
  const original = structuredClone(suite), predictions = [['f1', 'f3'], [], ['f1', 'f2'], ['f3']], order = [];
  let time = 0, at = 0;
  const report = await evaluateTicketFragments(suite, { repeats: 2, clock: () => time, warm: async () => { time += 5;return true; },
    select: async input => {
      assert.deepEqual(Object.keys(input), ['fragments']);order.push(input.fragments.length);
      input.fragments[0].text = 'Changed by a fake selector';time += [10, 20, 30, 40][at];
      return { status: 'ok', fragmentIds: predictions[at++] };
    } });
  assert.deepEqual(order, [3, 1, 3, 1]);assert.deepEqual(suite, original);assert.equal(report.warmup.elapsedMs, 5);
  assert.equal(report.passed, false);assert.equal(report.summary.truePositives, 3);assert.equal(report.summary.falsePositives, 2);
  assert.equal(report.summary.falseNegatives, 1);assert.equal(report.summary.precision, .6);assert.equal(report.summary.recall, .75);
  assert.equal(report.summary.effectiveRecall, .75);assert.equal(report.summary.exactMatchRate, .5);assert.equal(report.summary.availability, 1);
  assert.deepEqual(report.summary.latencyMs.successful, { samples: 4, p50: 20, p95: 40, max: 40 });
  assert(report.summary.cases.every(item => item.repeatable === false));
  assert.equal(report.runs[0].missingIds[0], 'f2');assert.equal(report.runs[0].extraIds[0], 'f3');
});

test('outages are never correct empty selections and do not inflate classification precision or recall', async () => {
  let at = 0;
  const report = await evaluateTicketFragments(suite, { repeats: 1, warmup: false,
    select: async () => ++at === 1 ? { status: 'unavailable', reason: 'timeout', fragmentIds: [] } : { status: 'empty', fragmentIds: [] } });
  assert.equal(report.summary.availability, .5);assert.equal(report.summary.exactMatches, 1);assert.equal(report.summary.exactMatchRate, .5);
  assert.equal(report.summary.precision, null);assert.equal(report.summary.recall, null);assert.equal(report.summary.effectiveRecall, 0);
  assert.equal(report.runs[0].selectedIds, null);assert.equal(report.runs[0].reason, 'timeout');
  assert(report.summary.cases.every(item => item.repeatable === null));
  const outage = await evaluateTicketFragments(suite, { repeats: 1, warmup: false, select: async () => ({ status: 'unavailable', fragmentIds: [] }) });
  assert.equal(outage.summary.exactMatches, 0);assert.equal(outage.summary.availability, 0);assert.equal(outage.passed, false);
});

test('stable wrong selections are reported as repeatable while failing quality', async () => {
  const report = await evaluateTicketFragments(suite, { repeats: 2, warmup: false, select: async () => ({ status: 'empty', fragmentIds: [] }) });
  assert(report.summary.cases.every(item => item.repeatable === true));assert.equal(report.summary.cases[0].exactMatches, 0);assert.equal(report.passed, false);
});

test('late, invalid and thrown selections are unavailable even when they resemble an empty answer', async () => {
  for (const result of [{ status: 'ok', fragmentIds: ['unknown'] }, { status: 'ok', fragmentIds: ['f1', 'f1'] },
    { status: 'empty', fragmentIds: ['f1'] }]) {
    const report = await evaluateTicketFragments(suite, { repeats: 1, warmup: false, select: async () => result });
    assert.equal(report.summary.successful, 0);assert.equal(report.runs[0].reason, 'invalid-response');
  }
  let time = 0;
  const late = await evaluateTicketFragments(suite, { repeats: 1, timeoutMs: 5, warmup: false, clock: () => time,
    select: async () => { time += 6;return { status: 'empty', fragmentIds: [] }; } });
  assert.equal(late.summary.successful, 0);assert(late.runs.every(run => run.reason === 'timeout'));
  const thrown = await evaluateTicketFragments(suite, { repeats: 1, warmup: false, select: async () => { throw Error('Private provider error'); } });
  assert.equal(thrown.runs[0].reason, 'selection-error');assert(!JSON.stringify(thrown).includes('Private provider error'));
});

test('warm-up failure stops inference and cancellation preserves completed attempts without classifying unfinished cases', async () => {
  const failed = await evaluateTicketFragments(suite, { warm: async () => false, select: () => { throw Error('Must not call'); } });
  assert.equal(failed.status, 'unavailable');assert.equal(failed.runs.length, 0);assert.equal(failed.summary.precision, null);
  const controller = new AbortController();let calls = 0;
  const cancelled = await evaluateTicketFragments(suite, { repeats: 3, warmup: false, signal: controller.signal,
    select: async () => { calls++;return { status: 'ok', fragmentIds: ['f1', 'f2'] }; },
    onProgress: () => controller.abort() });
  assert.equal(cancelled.status, 'cancelled');assert.equal(cancelled.runs.length, 1);assert.equal(calls, 1);assert.equal(cancelled.summary.plannedAttempts, 6);
  assert.equal(cancelled.summary.cases[0].repeatable, null);assert.equal(cancelled.passed, false);
});

test('fixtures reject duplicate identities, invalid labels and oversized or excessive inputs before any model work', async () => {
  for (const invalid of [{ ...suite, cases: [] }, { ...suite, cases: [suite.cases[0], suite.cases[0]] },
    { ...suite, cases: [{ ...suite.cases[0], expectedIds: ['unknown'] }] },
    { ...suite, cases: [{ ...suite.cases[0], expectedIds: ['f1', 'f1'] }] },
    { ...suite, cases: [{ ...suite.cases[0], fragments: [{ id: 'f1', text: 'x'.repeat(281) }] }] }]) {
    assert.equal(validTicketEvaluation(invalid), false);
    await assert.rejects(evaluateTicketFragments(invalid, { warm: () => { throw Error('Must not warm'); } }), /Invalid evaluation/);
  }
  for (const repeats of [0, 11, 1.5]) await assert.rejects(evaluateTicketFragments(suite, { repeats }), /Invalid evaluation/);
  const benchmark = JSON.parse(await readFile(new URL('./fixtures/ai-ticket-evaluation.json', import.meta.url), 'utf8'));
  assert(validTicketEvaluation(benchmark));assert.equal(benchmark.cases.length, 14);assert.equal(new Set(benchmark.cases.map(item => item.language)).size, 10);
  const additional = JSON.parse(await readFile(new URL('./fixtures/ai-ticket-evaluation-additional.json', import.meta.url), 'utf8'));
  assert(validTicketEvaluation(additional));assert.equal(additional.cases.length, 8);
});
