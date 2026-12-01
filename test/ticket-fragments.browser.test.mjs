import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';

test('fallback source quotes remain collapsed, require review and retain their original text and language through RU/EN saves',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { fragments } = JSON.parse(await readFile(new URL('./fixtures/ai-ticket-fragments.json', import.meta.url), 'utf8'));
    const quote = fragments[0].text + ' Please retain this document during the visit.'.repeat(7) + ' Optional guided tour costs an extra 5 EUR.', source = 'https://www.openstreetmap.org/node/31', website = 'https://museum.example/';
    const ordinary = Array.from({ length: 4 }, (_, index) => `<p>Admission for category ${index} costs ${index + 10} EUR.</p>`).join('');
    const refresh = createStopRefresh({ query: async () => [{ type: 'node', id: 31, tags: { name: 'Museum', website, wikidata: 'Q31', opening_hours: '24/7' } }],
      readPage: async url => ({ url, html: `<html lang="ja"><main itemscope itemtype="https://schema.org/Museum"><link itemprop="sameAs" href="${source}">${ordinary}<p>${quote}</p></main></html>` }),
      selectFragments: async () => ({ status: 'ok', fragmentIds: ['f1'] }) });
    const payload = await refresh({ timeZone: 'UTC', items: [{ key: '0', type: 'osm', url: source }] });
    const { evaluate, errors } = await browserHarness(t);
    await evaluate(`(async()=>{
      const {itineraryStop,itineraryStore}=await import('/itinerary.mjs');
      const {refreshSelectedStops}=await import('/stop-refresh.mjs');
      const {renderPlaceKnowledge}=await import('/place-knowledge.mjs');
      const source=${JSON.stringify(source)},quote=${JSON.stringify(quote)};
      const old=itineraryStop({name:'Museum',url:source,hours:'24/7'},'place');
      const result=await refreshSelectedStops([old],'UTC',{fetchResponse:async()=>Response.json(${JSON.stringify(payload)})});
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      check(!old.officialInfo&&result.rows[0].changed,'A selected source quote must require explicit review');
      const store=itineraryStore(89116,localStorage);store.add('2030-06-10',old);
      check(!store.read('2030-06-10').stops[0].officialInfo,'Checking sources must not save a quote');
      store.refresh('2030-06-10',result.stops,[old]);
      for(const language of ['ru','en']){
        const saved=itineraryStore(89116,localStorage).read('2030-06-10').stops[0];
        check(saved.officialInfo.facts.length===5,'All ordinary and model-selected conditions must survive saving');
        const details=document.createElement('details');renderPlaceKnowledge(details,saved,language);
        document.querySelector('#results').replaceChildren(details);
        check(!details.open,'Extra visitor information should remain collapsed');details.open=true;
        const more=details.querySelector('.place-knowledge-more');
        check(more&&!more.open,'Additional conditions should remain accessible without expanding the initial source panel');more.open=true;
        check(more.querySelectorAll('p[lang=ja]').length===2,'Conditions beyond the first three must stay available');
        check([...more.querySelectorAll('p[lang=ja]')].some(node=>node.firstChild.textContent==='«'+quote+'»'),'The entire long source quote and original language must survive UI language changes');
        check(more.querySelector('summary').textContent===(language==='ru'?'Ещё условия с сайта (2)':'More website conditions (2)'),'Additional conditions must have a localized disclosure');
        renderPlaceKnowledge(details,saved,language);check(details.querySelector('.place-knowledge-more').open,'Rerendering must preserve an opened conditions section');
        check(details.querySelector('a[href="https://museum.example/"]'),'The original source must remain linked');
        check(details.textContent.includes('(JA)'),'The source language must be labelled');
        check(!details.querySelector('table')&&!details.textContent.includes('qwen'),'An excerpt must not become a universal structured price or model UI');
        const legacy=structuredClone(saved);for(const fact of legacy.officialInfo.facts)delete fact.place;
        renderPlaceKnowledge(details,legacy,language);
        const general=details.querySelector('.place-knowledge-general');
        check(general&&!general.open&&!details.querySelector('.place-knowledge-more'),'Unbound legacy quotes must be grouped as a general publication');
        check(general.querySelector('summary').textContent===(language==='ru'?'Общая публикация сайта (5)':'General website publication (5)'),'General publications must have a localized disclosure');
        check(general.textContent.includes(language==='ru'?'не подтверждена':'not confirmed'),'Missing venue applicability must be explicit');
        general.open=true;renderPlaceKnowledge(details,legacy,language);
        check(details.querySelector('.place-knowledge-general').open,'Rerendering must preserve an opened general publication');
      }
    })()`);
    assert.deepEqual(errors, []);
  });
