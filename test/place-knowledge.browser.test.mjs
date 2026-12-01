import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';

test('sourced facts stay collapsed, survive RU/EN saves and update only after review without stale catalogue overwrites',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(async()=>{
      const {cityWorkspace}=await import('/city-workspace.mjs');
      const city={id:89108,name:'Town',latitude:47.5,longitude:19,timezone:'Europe/Budapest'},day='2030-06-10',stamp=Date.now()-2000;
      const url='https://www.openstreetmap.org/node/8101';
      const source={name:'Gallery',names:{ru:'Галерея'},category:'gallery',prominence:'highlight',latitude:47.5,longitude:19.001,km:.1,hours:'24/7',url,wikidata:'Q8101',
        reference:{url:'https://www.wikidata.org/wiki/Q8101',wikipediaLanguages:20,checkedAt:stamp,descriptions:{en:'Historic gallery <img src=x onerror="window.injected=true">'}},
        visitorInfo:{source:url,checkedAt:stamp,fee:'yes',reservation:'yes'}};
      const nativeFetch=window.fetch;let mode='free',controller,workspace;
      window.fetch=async(input,options)=>{
        const address=String(input);
        if(address.startsWith('/api/places?'))return Response.json({places:[source],boundary:{name:'Town',url:'https://www.openstreetmap.org/relation/1'}});
        if(address.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(address==='/api/plan-recommendations')return Response.json({status:'unavailable',selections:[]});
        if(address==='/api/stop-refresh')return Response.json({checks:JSON.parse(options.body).items.map(item=>({key:item.key,url:item.url,state:'checked',
          checkedAt:Date.now()-100,hours:'24/7',availability:'available',visitorInfo:mode==='clear'?null:{source:item.url,checkedAt:Date.now()-100,fee:'no',reservation:'required'},
          officialInfo:mode==='clear'?null:{source:item.url,website:'https://gallery.example/',checkedAt:Date.now()-100,state:mode==='fail'?'unavailable':'checked',
            facts:mode==='fail'?[]:[{text:'Admission tickets cost €25; advance booking is required.',context:['General admission','Adults aged 18+'],language:'en',url:'https://gallery.example/tickets'}],
            ticketOffers:mode==='fail'?[]:[{place:item.url,name:'Adult admission ticket',description:'Adults aged 18+. Special exhibitions cost extra.',price:'20.00',currency:'EUR',
              conditions:[{field:'availability',value:'SoldOut'},{field:'valueAddedTaxIncluded',value:'false'}],language:'en',url:'https://gallery.example/tickets#adult'}],
            ticketTables:mode==='fail'?[]:[{title:'Admission tickets — 2030',headers:['Visitor','Online (€)','At the door (€)'],rows:[['Adults 18+','20','25'],['Children under 6','Free','Free']],
              notes:['Valid on the booked day only. Temporary exhibitions cost extra.'],language:'en',url:'https://gallery.example/tickets'}]}}))});
        if(address.startsWith('https://tiles.openfreemap.org/styles/'))return Response.json({version:8,sources:{},layers:[{id:'background',type:'background'}]});
        if(address.startsWith('/api/'))return Response.json([]);
        return nativeFetch(input,options);
      };
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Place knowledge did not settle');};
      function mount(language='en'){
        const selection=workspace?.selection()??{date:day};controller?.abort();controller=new AbortController();
        workspace=cityWorkspace(city,language,{day:'Events',calendars:'Sources'},localStorage,controller.signal,selection,()=>{},()=>{});
        document.querySelector('#results').replaceChildren(workspace.element);document.body.classList.add('workspace-active');
      }
      mount();const root=()=>workspace.element,knowledge=()=>root().querySelector('.itinerary .place-knowledge');
      root().querySelector('.generate-day').click();await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);
      const preview=root().querySelector('.auto-plan-preview .place-knowledge');
      check(preview&&!preview.open,'Extra source details should start collapsed');
      check(preview.textContent.includes('admission fee')&&preview.textContent.includes('reservation option'),'Explicit OSM facts should be visible on expansion');
      preview.open=true;check(!document.querySelector('img[src=x]')&&!window.injected,'Source text must never become HTML');
      root().querySelector('.apply-auto-plan').click();check(knowledge().textContent.includes('Historic gallery'),'Applying should save source descriptions');
      mount('ru');await wait(()=>knowledge()?.textContent.includes('Historic gallery'));
      knowledge().open=true;
      check(knowledge().querySelector('p[lang=en]')&&knowledge().textContent.includes('Wikidata (EN)'),'English fallback should be explicit in Russian');
      check(knowledge().textContent.includes('указан платный')&&knowledge().textContent.includes('возможность'),'Russian facts should distinguish optional booking');
      const tools=root().querySelector('.walk-tools');tools.open=true;
      const refresh=root().querySelector('.stop-refresh');refresh.open=true;
      const run=()=>refresh.querySelector('button').click();
      run();await wait(()=>!refresh.querySelector('.apply-stop-refresh').hidden);
      check(knowledge().textContent.includes('указан платный'),'Source checks must not apply changes before review');
      check(refresh.textContent.includes('бесплатный')&&refresh.textContent.includes('обязательное'),'Reviewed changes should include fee and booking facts');
      check(refresh.textContent.includes('€25')&&!knowledge().textContent.includes('€25'),'Official website quotes must be reviewed before saving');
      check(refresh.querySelector('table')&&refresh.textContent.includes('Children under 6'),'The source review must show complete visitor pricing rows');
      check(refresh.textContent.includes('20.00 EUR')&&refresh.textContent.includes('Распродано'),'Structured offers should be reviewed with their published price and status');
      refresh.querySelector('.apply-stop-refresh').click();check(knowledge().textContent.includes('бесплатный'),'Saving should update visitor facts');
      mount('ru');await wait(()=>knowledge()?.textContent.includes('бесплатный'));
      check(!knowledge().textContent.includes('указан платный вход.'),'An older city catalogue must not overwrite a newer confirmed fact');
      check(knowledge().textContent.includes('€25')&&knowledge().querySelector('a[href="https://gallery.example/tickets"]'),'Official quotes and exact source links should survive RU reload');
      check(knowledge().querySelector('.place-knowledge-context')?.textContent==='General admission / Adults aged 18+','Published audience headings must survive RU reload');
      check(knowledge().querySelector('.place-knowledge-quote')?.textContent==='«Admission tickets cost €25; advance booking is required.»','Source body must remain a separate unchanged quote');
      check(knowledge().querySelector('tbody tr:nth-child(2)').textContent.includes('Children under 6')&&knowledge().textContent.includes('Temporary exhibitions cost extra'),'Tables must retain child eligibility and admission qualifications across reloads');
      check(knowledge().textContent.includes('20.00 EUR')&&knowledge().textContent.includes('Распродано'),'Structured ticket snapshots must survive RU reload');
      mount('en');await wait(()=>knowledge()?.textContent.includes('€25'));
      check(knowledge().querySelector('.place-knowledge-context')?.textContent==='General admission / Adults aged 18+','Published headings must survive EN reload');
      check(knowledge().textContent.includes('Website listed in OSM'),'English attribution should explain how the website was selected');
      root().querySelector('.walk-tools').open=true;let failedRefresh=root().querySelector('.stop-refresh');failedRefresh.open=true;mode='fail';
      failedRefresh.querySelector('button').click();await wait(()=>!failedRefresh.querySelector('.apply-stop-refresh').hidden);
      check(failedRefresh.textContent.includes('could not be fully read'),'Website failures should be visible in the review');
      failedRefresh.querySelector('.apply-stop-refresh').click();check(knowledge().textContent.includes('€25'),'A failed website must retain earlier quotes');
      mount('ru');await wait(()=>knowledge()?.textContent.includes('€25'));
      root().querySelector('.walk-tools').open=true;const nextRefresh=root().querySelector('.stop-refresh');nextRefresh.open=true;mode='clear';
      nextRefresh.querySelector('button').click();await wait(()=>!nextRefresh.querySelector('.apply-stop-refresh').hidden);
      nextRefresh.querySelector('.apply-stop-refresh').click();
      check(!knowledge().textContent.includes('OpenStreetMap'),'Confirmed absence of tags must remove old visitor facts');
      check(!knowledge().textContent.includes('€25'),'A successful check without a mapped website must remove old official quotes');
      check(!knowledge().querySelector('table'),'Removing a mapped website must remove its saved ticket tables');
      check(knowledge().textContent.includes('Historic gallery'),'Removing OSM facts must retain the independent description');
      knowledge().open=true;root().querySelector('.itinerary').scrollIntoView({block:'start'});
      window.knowledgeController=controller;return knowledge().textContent;
    })()`);
    assert.match(result, /Wikidata \(EN\)/);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/place-knowledge.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`([...document.querySelectorAll('.place-knowledge')].filter(node=>!node.hidden).every(node=>node.getBoundingClientRect().right<=innerWidth&&node.scrollWidth<=node.clientWidth))`), true);
    await evaluate('window.knowledgeController.abort()');
    assert.deepEqual(errors, []);
  });
