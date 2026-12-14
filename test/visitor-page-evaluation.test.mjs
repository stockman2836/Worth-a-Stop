import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assessVisitorQuotes, validVisitorPageEvaluation, loadVisitorPageSnapshots, evaluateVisitorPages } from '../src/visitor-page-evaluation.mjs';

const directory = fileURLToPath(new URL('./fixtures/visitor-pages', import.meta.url));
const suite = JSON.parse(await readFile(join(directory, 'index.json'), 'utf8'));
const sourceUrl = 'https://museum.example/', text = 'Admission is free with proof of age.';

test('reviewed context must survive in the same source quote while language is reported separately', () => {
  const expected = [{ id: 'age', text, context: ['Children under 6'], sourceUrl, language: 'en' }];
  const fact = { text, url: sourceUrl, language: 'en' };
  const missing = assessVisitorQuotes(expected, [fact], { candidates: [text], sent: [text] })[0];
  assert.equal(missing.bodyRetained, true);assert.equal(missing.retained, false);assert.equal(missing.stage, 'context-not-extracted');
  const complete = { ...fact, text: 'Children under 6 ' + text };
  assert.equal(assessVisitorQuotes(expected, [complete])[0].retained, true);
  assert.equal(assessVisitorQuotes(expected, [{ ...complete, url: 'https://unrelated.example/' }])[0].retained, false);
  const differentLanguage = assessVisitorQuotes(expected, [{ ...complete, language: 'und' }])[0];
  assert.equal(differentLanguage.retained, true);assert.equal(differentLanguage.languageMatches, false);
});

test('the audit distinguishes extraction, inference gating and model failures without treating unreviewed output as false positives', () => {
  const expected = [{ id: 'entry', text, sourceUrl, language: 'en' }];
  assert.equal(assessVisitorQuotes([{ ...expected[0], text: 'x'.repeat(2001) }], [])[0].stage, 'paragraph-too-long');
  assert.equal(assessVisitorQuotes(expected, [])[0].stage, 'not-extracted');
  assert.equal(assessVisitorQuotes(expected, [], { candidates: [text] })[0].stage, 'fallback-not-used');
  assert.equal(assessVisitorQuotes(expected, [], { candidates: [text], noModel: true })[0].stage, 'model-disabled');
  assert.equal(assessVisitorQuotes(expected, [], { candidates: [text], sent: [text] })[0].stage, 'selection-miss');
  assert.equal(assessVisitorQuotes(expected, [], { candidates: [text], sent: [text], modelUnavailable: true })[0].stage, 'model-unavailable');
});

test('real snapshots verify reviewed text, hashes and source dates and replay without model configuration or source networking', async () => {
  assert(validVisitorPageEvaluation(suite));const snapshots = await loadVisitorPageSnapshots(suite, directory);
  assert.equal(snapshots.size, 3);
  const report = await evaluateVisitorPages(suite, { snapshots, repeats: 1, noModel: true,
    config: { url: 'https://not-local.example/', model: 'not-used' }, select: () => { throw Error('Must not call'); } });
  assert.equal(report.summary.reviewedPassages, 8);assert.equal(report.summary.modelCalls, 0);assert.equal(report.summary.unrecordedRequests, 0);
  assert.equal(report.summary.invalidCitations, 0);assert.equal(report.model, null);
  for (const run of report.runs) for (const quote of run.quotes) {
    assert.equal(quote.retrievedAt, snapshots.get(run.caseId).get(quote.url).snapshot.retrievedAt);
  }
  const blocked = snapshots.get('snm-visitor-conditions').get('https://www.snm-online.sk/');assert.equal(blocked.snapshot.state, 'blocked');
});

test('unrecorded follow-up requests stay offline and are disclosed instead of counted as a complete replay', async () => {
  const snapshots = await loadVisitorPageSnapshots(suite, directory);
  snapshots.get('snm-visitor-conditions').delete('https://www.snm-online.sk/');
  const report = await evaluateVisitorPages(suite, { snapshots, repeats: 1, noModel: true });
  assert.equal(report.summary.unrecordedRequests, 1);assert.equal(report.passed, false);
  assert.deepEqual(report.runs[0].unrecordedUrls, ['https://www.snm-online.sk/']);
});

test('a line break in a published heading keeps its space during citation verification', async t => {
  const temporaryRoot = resolve(tmpdir()), temporary = await mkdtemp(join(temporaryRoot, 'worth-page-heading-'));
  assert.equal(dirname(resolve(temporary)), temporaryRoot);
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const body = 'General admission is free for children with an adult.';
  const data = Buffer.from(`<html lang="en"><main><h1>Admission<br>conditions</h1><p>${body}</p></main>`);
  const sha256 = createHash('sha256').update(data).digest('hex'), file = sha256 + '.html.gz';
  await writeFile(join(temporary, file), gzipSync(data));
  const reviewed = { version: 1, description: 'Heading line break regression', cases: [{
    id: 'line-break', website: sourceUrl, snapshots: [{ requestedUrl: sourceUrl, url: sourceUrl, state: 'read',
      retrievedAt: '2025-01-01T00:00:00Z', file, sha256, bytes: data.length }],
    expected: [{ id: 'children', text: body, language: 'en', sourceUrl, context: ['Admission conditions'] }],
  }] };
  const snapshots = await loadVisitorPageSnapshots(reviewed, temporary);
  const report = await evaluateVisitorPages(reviewed, { snapshots, repeats: 1, noModel: true });
  assert.equal(report.passed, true);
  assert.deepEqual(report.runs[0].quotes[0].context, ['Admission conditions']);
});

test('a reduced audit batch identifies omitted eligibility conditions before model selection', async () => {
  const snapshots = await loadVisitorPageSnapshots(suite, directory);
  const report = await evaluateVisitorPages(suite, {
    snapshots, repeats: 1, warmup: false, maxPassages: 1,
    select: async input => {
      assert.equal(input.fragments.length, 1);
      return { status: 'ok', fragmentIds: input.fragments.map(fragment => fragment.id) };
    },
  });
  const tokyo = report.runs.find(run => run.caseId === 'tnm-entry-eligibility');
  assert.equal(report.settings.maxPassages, 1);
  assert.equal(tokyo.modelCalls[0].passages, 1);
  assert.equal(tokyo.modelCalls[0].omittedPassages, 23);
  assert.deepEqual(tokyo.reviewed.filter(item => item.stage === 'batch-limit').map(item => item.id),
    ['online-ticket-validity', 'age-eligibility', 'disability-eligibility']);
  assert(report.summary.reviewedOmittedByBatchLimit >= 3);
});

test('a thrown optional model call is recorded as unavailable and its private error is not published', async () => {
  const snapshots = await loadVisitorPageSnapshots(suite, directory);
  const report = await evaluateVisitorPages(suite, { snapshots, repeats: 1, warmup: false,
    select: async () => { throw Error('private-provider-error'); } });
  const calls = report.runs.flatMap(run => run.modelCalls);
  assert(calls.length > 0);assert(calls.every(call => call.status === 'unavailable'));
  assert(!JSON.stringify(report).includes('private-provider-error'));
});

test('quote repeatability reports source selection drift separately from reviewed retention', async () => {
  const snapshots = await loadVisitorPageSnapshots(suite, directory);let calls = 0;
  const changing = await evaluateVisitorPages(suite, { snapshots, repeats: 2, warmup: false,
    select: async input => ++calls <= suite.cases.length ? { status: 'ok', fragmentIds: [input.fragments[0].id] } : { status: 'empty', fragmentIds: [] } });
  assert.equal(changing.summary.unstableQuoteCases, 3);
  assert(changing.quoteRepeatability.every(item => item.attempts === 2 && item.distinctQuoteSets === 2 && item.repeatable === false));
  const stable = await evaluateVisitorPages(suite, { snapshots, repeats: 2, noModel: true });
  assert.equal(stable.summary.unstableQuoteCases, 0);
  assert(stable.quoteRepeatability.every(item => item.distinctQuoteSets === 1 && item.repeatable === true));
  assert.equal(stable.passed, false); // Repeatable omissions are still failed reviews.
});

test('invalid manifests, changed HTML and invented reviewed text are rejected before evaluation', async t => {
  for (const change of [item => { delete item.id; }, item => { item.snapshots[0].file = '../outside.html.gz'; },
    item => { item.expected[0].sourceUrl = 'https://unrelated.example/'; }]) {
    const invalid = structuredClone(suite);change(invalid.cases[0]);assert.equal(validVisitorPageEvaluation(invalid), false);
  }
  const invented = structuredClone(suite);invented.cases[0].expected[0].text += ' Invented qualification.';
  await assert.rejects(loadVisitorPageSnapshots(invented, directory), /absent from snapshot/);
  const temporaryRoot = resolve(tmpdir()), temporary = await mkdtemp(join(temporaryRoot, 'worth-page-integrity-'));
  assert.equal(dirname(resolve(temporary)), temporaryRoot);t.after(() => rm(temporary, { recursive: true, force: true }));
  const one = structuredClone(suite);one.cases = [one.cases[0]];
  const snapshot = one.cases[0].snapshots[0];
  await writeFile(join(temporary, snapshot.file), gzipSync(Buffer.from('Changed source HTML')));
  await assert.rejects(loadVisitorPageSnapshots(one, temporary), /integrity mismatch/);
  await writeFile(join(temporary, snapshot.file), gzipSync(Buffer.alloc(4000001)));
  await assert.rejects(loadVisitorPageSnapshots(one, temporary), /larger than|too large|Cannot create/i);
});
