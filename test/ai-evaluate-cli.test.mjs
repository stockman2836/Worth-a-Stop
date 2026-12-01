import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const execute = promisify(execFile), root = fileURLToPath(new URL('..', import.meta.url));
test('evaluation CLI writes reproducible reports and distinguishes matches, quality failures, outages and invalid settings without real Ollama', async t => {
  const temporaryRoot = resolve(tmpdir()), directory = await mkdtemp(join(temporaryRoot, 'worth-ticket-evaluation-'));
  assert.equal(dirname(resolve(directory)), temporaryRoot);
  t.after(() => rm(directory, { recursive: true, force: true }));
  let mode = 'match', calls = 0;
  const server = createServer(async (request, response) => {
    calls++;response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/tags') { response.end(JSON.stringify({ models: [{ name: 'fake:1', digest: 'a'.repeat(64) }] }));return; }
    if (request.url === '/api/version') { response.end(JSON.stringify({ version: '0.0.0-test' }));return; }
    const chunks = [];for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (mode === 'unavailable') { response.writeHead(503).end('{}');return; }
    if (!body.format) { response.end(JSON.stringify({ done: true, message: { content: 'OK' } }));return; }
    const input = JSON.parse(body.messages[1].content);
    assert.deepEqual(Object.keys(input), ['fragments']);
    const topics = input.fragments.map(fragment => mode !== 'wrong' && fragment.text.startsWith('General admission') ? 'visit' : 'other');
    response.end(JSON.stringify({ done: true, done_reason: 'stop', message: { content: JSON.stringify({ topics }) } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { ...process.env, LOCAL_AI_URL: 'http://127.0.0.1:' + server.address().port, LOCAL_AI_MODEL: 'fake:1' };
  const fixture = join(directory, 'fixture.json'), report = join(directory, 'report.json');
  const suite = { version: 1, description: 'Synthetic CLI fixture.', cases: [
    { id: 'positive', language: 'en', expectedIds: ['f1'], fragments: [{ id: 'f1', text: 'General admission costs 20 EUR for adults.' }] },
    { id: 'negative', language: 'en', expectedIds: [], fragments: [{ id: 'f1', text: 'Parking costs 3 EUR per hour until closing.' }] },
  ] };
  const data = JSON.stringify(suite);await writeFile(fixture, data);
  const run = async args => {
    try { return { code: 0, ...await execute(process.execPath, ['bin/ai-evaluate.mjs', ...args], { cwd: root, env, windowsHide: true, timeout: 20000 }) }; }
    catch (error) { return { code: error.code, stdout: error.stdout, stderr: error.stderr }; }
  };
  const args = ['--fixture', fixture, '--report', report, '--repeats', '2'];
  const success = await run(args);assert.equal(success.code, 0, success.stderr);
  const summary = JSON.parse(success.stdout), saved = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(summary.passed, true);assert.equal(saved.summary.attempts, 4);assert.equal(saved.summary.exactMatches, 4);
  assert.equal(saved.reproducibility.metadataVerified, true);assert.equal(saved.reproducibility.modelDigest, 'a'.repeat(64));
  assert.equal(saved.reproducibility.fixtureFileSha256, createHash('sha256').update(data).digest('hex'));
  assert.match(saved.reproducibility.codeSha256, /^[a-f0-9]{64}$/);assert(!JSON.stringify(saved).includes('General admission costs'));
  mode = 'wrong';const wrong = await run(args);assert.equal(wrong.code, 1);
  const quality = JSON.parse(await readFile(report, 'utf8'));assert.equal(quality.status, 'complete');assert.equal(quality.summary.falseNegatives, 2);
  mode = 'unavailable';const outage = await run(args);assert.equal(outage.code, 1);
  const unavailable = JSON.parse(await readFile(report, 'utf8'));assert.equal(unavailable.status, 'unavailable');assert.equal(unavailable.runs.length, 0);
  const count = calls;
  assert.equal((await run(['--fixture', fixture, '--report', report, '--repeats', '0'])).code, 2);assert.equal(calls, count);
  assert.equal((await run([...args, '--repeats', '2'])).code, 2);assert.equal(calls, count);
  assert.equal((await run(['--fixture', fixture, '--report', fixture])).code, 2);assert.equal(await readFile(fixture, 'utf8'), data);
  await writeFile(fixture, '{"version":1,"cases":[]}');
  assert.equal((await run(args)).code, 2);assert.equal(calls, count);
  const html = '<html lang="en"><p>General admission costs 20 EUR for adults.</p></html>', bytes = Buffer.from(html);
  const sha256 = createHash('sha256').update(bytes).digest('hex');await writeFile(join(directory, sha256 + '.html.gz'), gzipSync(bytes));
  await writeFile(fixture, JSON.stringify({ version: 1, description: 'Synthetic page CLI fixture.', cases: [{ id: 'page', website: 'https://museum.example/',
    snapshots: [{ state: 'read', requestedUrl: 'https://museum.example/', url: 'https://museum.example/', retrievedAt: '2020-01-01T00:00:00Z',
      bytes: bytes.length, sha256, file: sha256 + '.html.gz' }], expected: [{ id: 'entry', sourceUrl: 'https://museum.example/', language: 'en', text: 'General admission costs 20 EUR for adults.' }] }] }));
  env.LOCAL_AI_URL = 'https://invalid-model.example/';
  const offline = await run(['--pages', '--no-model', '--fixture', fixture, '--report', report, '--repeats', '1']);
  assert.equal(offline.code, 0, offline.stderr);assert.equal(calls, count);
  assert.equal(JSON.parse(offline.stdout).summary.retained, 1);
});
