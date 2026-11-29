import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { recommendationRequest } from '../src/recommendation-request.mjs';

test('the recommendation API warms in the background, validates requests and caches source snapshots', async t => {
  const script = `
    let calls=0;
    globalThis.fetch=async(url,options)=>{
      if(!String(url).endsWith('/api/chat'))throw Error('Unexpected external fetch');
      const body=JSON.parse(options.body);
      if(!body.format){await new Promise(r=>setTimeout(r,150));return Response.json({done:true,message:{content:'OK'}});}
      calls++;console.log('MODEL_CALL',calls);
      return Response.json({done:true,done_reason:'stop',message:{content:JSON.stringify({selections:[{id:'c1',preferredTime:'any'}]})}});
    };
    await import('./bin/site.mjs');
  `;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: new URL('../', import.meta.url), env: { ...process.env, PORT: process.env.BROWSER_TEST_PORT || '0', PLACE_CACHE_DIR: 'off',
      LOCAL_AI_ENABLED: '1', LOCAL_AI_URL: 'http://127.0.0.1:11435', LOCAL_AI_MODEL: 'qwen3:4b' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; });
  t.after(async () => { child.kill(); if (child.exitCode === null && child.signalCode === null) await once(child, 'exit'); });
  const address = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Server failed to start: ' + output)), 5000);
    child.stdout.on('data', chunk => { const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/); if (match) { clearTimeout(timer); resolve(match[0]); } });
    child.once('error', error => { clearTimeout(timer); reject(error); });
  });
  const fixture = JSON.parse(await readFile(new URL('fixtures/ai-city-catalogue.json', import.meta.url)));
  const input = recommendationRequest(fixture.city, { ...fixture, origin: null }, fixture, { language: 'ru', pace: 'balanced', interests: fixture.interests });
  const post = (body, headers = {}) => fetch(address + '/api/plan-recommendations', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const early = await post(input);
  assert.equal(early.status, 200);
  const earlyResult = await early.json();
  assert(['ok', 'unavailable'].includes(earlyResult.status));
  for (let i = 0; i < 100 && !output.includes('[planning] ready'); i++) await new Promise(r => setTimeout(r,10));
  const result = await post(input);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal((await result.json()).status, 'ok');
  await post(input); assert.equal((output.match(/MODEL_CALL/g) || []).length, 1);
  input.places[0].hours = '10:00-12:00'; await post(input);
  assert.equal((output.match(/MODEL_CALL/g) || []).length, 2);
  assert.equal((await post(input, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await post({ ...input, stops: [] })).status, 400);
  assert.equal((await post({ ...input, places: Array(25).fill(input.places[0]) })).status, 400);
  assert.equal((await post({ text: 'x'.repeat(65537) })).status, 400);
  assert.equal((await fetch(address + '/local-model.mjs')).status, 404);
});
