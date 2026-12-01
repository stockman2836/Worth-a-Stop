import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';

test('source diagnostics stay collapsed, review and persist in RU/EN while a failed check keeps the earlier price date',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const source = 'https://www.openstreetmap.org/node/31', website = 'https://museum.example/', provider = 'https://tickets.example/museum';
    const stamps = [Date.now() - 1200000, Date.now() - 600000];
    const payloads = [];
    for (let phase = 0; phase < 2; phase++) {
      const schema = qid => JSON.stringify({ '@context': 'https://schema.org', '@graph': [
        { '@type': 'Museum', sameAs: 'https://www.wikidata.org/wiki/' + qid, offers: { '@type': 'Offer', name: 'Adult admission ticket', price: 20, priceCurrency: 'EUR' } },
      ] });
      const server = createStopRefresh({ now: () => stamps[phase], query: async () => [{ type: 'node', id: 31, tags: { name: 'Museum', wikidata: 'Q31', website, opening_hours: '24/7' } }],
        readPage: async url => {
          if (url.href !== website && phase) throw Error('provider offline');
          return { url, html: '<html lang="en"><script type="application/ld+json">' + schema(url.href === website ? 'Q31' : 'Q99') + '</script>' +
            (url.href === website ? '<a href="' + provider + '">Tickets</a>' : '') + '</html>' };
        } });
      payloads.push(await server({ timeZone: 'UTC', items: [{ key: '0', type: 'osm', url: source }] }));
    }
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
    await evaluate(`(async()=>{
      const {itineraryPanel}=await import('/itinerary-panel.mjs'),{stopRefreshPanel}=await import('/stop-refresh-panel.mjs');
      const city={id:89117,name:'Town',timezone:'UTC',latitude:0,longitude:0},day='2030-06-10',responses=${JSON.stringify(payloads)},stamps=${JSON.stringify(stamps)};
      let controller,itinerary,refresh,calls=0;
      window.fetch=async input=>String(input)==='/api/stop-refresh'?Response.json(responses[Math.min(calls++,1)]):Response.json([]);
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Diagnostic review did not settle');};
      function mount(language){
        controller?.abort();controller=new AbortController();
        const timeline={getDay:()=>day,setDay(){},onDayChange(){},setOrigin(){},setDestination(){},cancelStartSelection(){},clearAlternative(){},setRoute(){},clearDraft(){}};
        itinerary=itineraryPanel(city,language,timeline,localStorage,controller.signal);refresh=stopRefreshPanel(city,language,itinerary,controller.signal);
        const host=document.createElement('section');host.className='city-workspace';host.style.maxWidth='26rem';host.append(refresh.element,itinerary.element);
        document.querySelector('#results').replaceChildren(host);document.body.classList.add('workspace-active');refresh.element.open=true;
      }
      const run=()=>refresh.element.querySelector('.check-stop-sources').click(),ready=()=>!refresh.element.querySelector('.apply-stop-refresh').hidden;
      const knowledge=()=>itinerary.element.querySelector('.place-knowledge');
      mount('ru');itinerary.button({name:'Museum',url:${JSON.stringify(source)},hours:'24/7',latitude:0,longitude:0},'place').click();
      run();await wait(ready);
      const report=refresh.element.querySelector('.ticket-diagnostics');
      check(report&&!report.open,'Diagnostic details must start collapsed');report.open=true;
      check(report.querySelectorAll('.ticket-diagnostics-list > li').length===2,'Both venue and provider pages should be listed');
      check(report.textContent.includes('не сопоставлено')&&report.textContent.includes('не означает, что билетов нет'),'Rejection and absence must be explained without declaring no tickets');
      check(!itinerary.context().stops[0].ticketDiagnostics,'Checking must not save auxiliary data automatically');
      refresh.element.querySelector('.apply-stop-refresh').click();check(itinerary.context().stops[0].ticketDiagnostics.checkedAt===stamps[0],'Explicit saving should retain diagnostics');
      mount('en');check(calls===1,'Reloading must not refetch sources');
      check(knowledge().querySelector('.ticket-diagnostics summary').textContent==='Ticket source checks','Saved diagnostic labels must switch to English');
      run();await wait(ready);
      check(refresh.element.querySelector('[data-state=unavailable]'),'A provider failure should identify its page');
      check(itinerary.context().stops[0].ticketDiagnostics.checkedAt===stamps[0],'Latest attempt must wait for review');
      refresh.element.querySelector('.apply-stop-refresh').click();
      check(itinerary.context().stops[0].officialInfo.checkedAt===stamps[0]&&itinerary.context().stops[0].ticketDiagnostics.checkedAt===stamps[1],'A failed attempt must not relabel an older price');
      mount('ru');knowledge().open=true;let saved=knowledge().querySelector('.ticket-diagnostics');saved.open=true;
      check(saved.textContent.includes('Не удалось прочитать страницу')&&knowledge().textContent.includes('20 EUR'),'Old prices and the latest failure should remain available together');
      check(saved.querySelector('a[href="https://tickets.example/museum"]')&&saved.querySelector('a[href="https://museum.example/"]'),'Provider and originating venue links must survive storage');
      itinerary.setPlaceNames([{url:${JSON.stringify(source)},names:{ru:'Музей'}}]);
      check(knowledge().querySelector('.ticket-diagnostics').open,'A name update must preserve an opened report');
      knowledge().scrollIntoView({block:'start'});window.diagnosticController=controller;
    })()`);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/ticket-diagnostics.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(()=>{const node=document.querySelector('.place-knowledge');return node.getBoundingClientRect().right<=innerWidth&&node.scrollWidth<=node.clientWidth;})()`), true);
    await evaluate('window.diagnosticController.abort()');assert.deepEqual(errors, []);
  });
