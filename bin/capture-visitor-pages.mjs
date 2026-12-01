import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { resolve, join } from 'node:path';
import { page } from '../src/official-calendars.mjs';
import { createOfficialVisitorReader } from '../src/official-visitor.mjs';
import { visitorWebsite } from '../src/official-visitor-data.mjs';

const args = process.argv.slice(2), help = 'Usage: npm run ai:pages:capture -- <https-url> [<https-url> ...]';
if (args.length === 1 && args[0] === '--help') console.log(help);
else try {
  const websites = args.map(visitorWebsite);
  if (!args.length || args.length > 5 || websites.some(url => !url)) throw Error(help);
  const directory = resolve('.cache/visitor-pages');await mkdir(directory, { recursive: true });
  const cases = [];
  for (const website of new Set(websites)) {
    const snapshots = [];
    const reader = createOfficialVisitorReader({ readPage: async (url, redirects, options) => {
      try {
        const document = await page(url, redirects, options), data = Buffer.from(document.html, 'utf8');
        if (data.length > 4000000) throw Error('Decoded page too large');
        const sha256 = createHash('sha256').update(data).digest('hex'), file = sha256 + '.html.gz';
        await writeFile(join(directory, file), gzipSync(data));
        snapshots.push({ requestedUrl: url.href, url: document.url.href, state: 'read', retrievedAt: new Date().toISOString(),
          file, sha256, bytes: data.length });
        return document;
      } catch (error) {
        snapshots.push({ requestedUrl: url.href, state: error.code === 'UNLINKED_ORIGIN' ? 'blocked' : 'unavailable', retrievedAt: new Date().toISOString() });
        throw error;
      }
    } });
    const result = await reader(website);
    cases.push({ website, state: result.state, snapshots });
  }
  const index = { version: 1, profile: 'official-visitor-reader; anonymous; no model; decoded UTF-8 HTML', cases };
  await writeFile(join(directory, 'capture-index.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(JSON.stringify({ directory, ...index }, null, 2));
  if (cases.some(item => item.state === 'unavailable')) process.exitCode = 1;
} catch (error) { console.error(error.message);process.exitCode = 2; }
