import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localModelConfig, boundedModelJSON } from '../src/local-model.mjs';
import { evaluateTicketFragments, validTicketEvaluation } from '../src/ticket-evaluation.mjs';

const help = 'Usage: npm run ai:evaluate -- [--fixture file.json] [--repeats 1..10] [--timeout-ms 1..20000] [--report file.json] [--no-warmup]';
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') console.log(help);
else {
  const controller = new AbortController(), stop = () => controller.abort();
  process.once('SIGINT', stop);process.once('SIGTERM', stop);
  try {
    const options = { fixture: fileURLToPath(new URL('../test/fixtures/ai-ticket-evaluation.json', import.meta.url)),
      report: '.cache/ai/ticket-evaluation.json', repeats: 3, timeoutMs: 1500, warmup: true };
    const seen = new Set();
    for (let at = 0; at < args.length; at++) {
      const name = args[at];
      if (seen.has(name)) throw Error('Duplicate option: ' + name);seen.add(name);
      if (name === '--no-warmup') { options.warmup = false;continue; }
      const field = { '--fixture': 'fixture', '--report': 'report', '--repeats': 'repeats', '--timeout-ms': 'timeoutMs' }[name];
      if (!field || !args[at + 1] || args[at + 1].startsWith('--')) throw Error(help);
      const value = args[++at];options[field] = ['repeats', 'timeoutMs'].includes(field) ? Number(value) : value;
    }
    if (!Number.isInteger(options.repeats) || options.repeats < 1 || options.repeats > 10 ||
        !Number.isInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 20000) throw Error('Invalid repeat count or deadline');
    const fixturePath = resolve(options.fixture), reportPath = resolve(options.report);
    if (fixturePath.toLowerCase() === reportPath.toLowerCase()) throw Error('The report must not overwrite the fixture');
    const data = await readFile(fixturePath);
    if (data.length > 256000) throw Error('Evaluation fixture exceeds 256 KB');
    const suite = JSON.parse(data.toString('utf8')), config = localModelConfig();
    if (!validTicketEvaluation(suite)) throw Error('Invalid evaluation fixture');
    const files = ['../src/ticket-fragment-model.mjs', '../src/ticket-fragments.mjs', '../src/ticket-language.mjs', '../src/local-model.mjs',
      '../src/ticket-evaluation.mjs', './ai-evaluate.mjs'];
    const sources = await Promise.all(files.map(file => readFile(new URL(file, import.meta.url))));
    const codeSha256 = createHash('sha256');sources.forEach((source, index) => codeSha256.update(files[index]).update('\0').update(source).update('\0'));
    const metadata = await Promise.all(['/api/tags', '/api/version'].map(async path => {
      try { const response = await fetch(config.url + path, { redirect: 'error', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1500)]) });
        return response.ok ? await boundedModelJSON(response) : null; } catch { return null; }
    }));
    const model = Array.isArray(metadata[0]?.models) ? metadata[0].models.find(item => item.name === config.model || item.model === config.model) : undefined;
    const digest = typeof model?.digest === 'string' ? model.digest.replace(/^sha256:/, '') : '';
    const modelDigest = /^[a-f0-9]{64}$/.test(digest) ? digest : null;
    const runtimeVersion = typeof metadata[1]?.version === 'string' && /^[a-zA-Z0-9.+-]{1,60}$/.test(metadata[1].version) ? metadata[1].version : null;
    const report = await evaluateTicketFragments(suite, { config, repeats: options.repeats, timeoutMs: options.timeoutMs,
      warmup: options.warmup, signal: controller.signal, onProgress: run => console.error(run.stage === 'warmup' ? '[ai:evaluate] Warming local model' :
        `[ai:evaluate] ${run.round}/${options.repeats} ${run.caseId}: ${run.available ? run.exact ? 'match' : 'mismatch' : run.reason} (${Math.round(run.elapsedMs)} ms)`) });
    report.reproducibility = { codeSha256: codeSha256.digest('hex'), fixtureFileSha256: createHash('sha256').update(data).digest('hex'),
      runtimeVersion, modelDigest, metadataVerified: Boolean(runtimeVersion && modelDigest) };
    await mkdir(dirname(reportPath), { recursive: true });
    const temporary = reportPath + '.tmp-' + process.pid;
    await writeFile(temporary, JSON.stringify(report, null, 2) + '\n');await rename(temporary, reportPath);
    console.log(JSON.stringify({ status: report.status, passed: report.passed, model: report.model, report: reportPath,
      reproducibility: report.reproducibility, summary: report.summary }, null, 2));
    process.exitCode = report.status === 'cancelled' ? 130 : report.passed ? 0 : 1;
  } catch (error) { console.error(error.message);process.exitCode = 2; }
  finally { process.removeListener('SIGINT', stop);process.removeListener('SIGTERM', stop); }
}
