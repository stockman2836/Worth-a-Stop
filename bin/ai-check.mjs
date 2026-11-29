import { readFile } from 'node:fs/promises';
import { recommendCandidates } from '../src/local-model.mjs';

if (!process.argv[2] || process.argv[2] === '--help') {
  console.log('Usage: node bin/ai-check.mjs <catalogue.json>');
} else {
  try {
    const input = JSON.parse(await readFile(process.argv[2], 'utf8'));
    const start = performance.now();
    const result = await recommendCandidates(input);
    console.log(JSON.stringify({ ...result, elapsedMs: Math.round(performance.now() - start) }, null, 2));
    if (result.status === 'unavailable') process.exitCode = 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
