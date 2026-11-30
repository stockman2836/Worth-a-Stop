import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';

test('accepted plans check place sources without blocking, review before saving and cancel stale work across edits and cities',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(async()=>{
      const {cityWorkspace}=await import('/city-workspace.mjs');
      const city={id:89110,name:'Town',latitude:47.5,longitude:19,timezone:'Europe/Budapest'},day='2030-06-10';
      const place={name:'Gallery',names:{ru:'Галерея'},category:'gallery',prominence:'highlight',latitude:47.5,longitude:19.001,km:.1,hours:'24/7',url:'https://www.openstreetmap.org/node/8101'};
      const nativeFetch=window.fetch,pending=[];let controller,workspace,unavailable=false;
      window.fetch=async(input,options)=>{
        const address=String(input);
        if(address.startsWith('/api/places?'))return Response.json({places:[place],boundary:{name:'Town',url:'https://www.openstreetmap.org/relation/1'}});
        if(address.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(address==='/api/plan-recommendations')return Response.json({status:'unavailable',selections:[]});
        if(address.startsWith('/api/walking?')){const p=new URL(address,location.origin).searchParams;return Response.json({status:'ok',duration:60,distance:80,geometry:{type:'LineString',coordinates:[[+p.get('fromLon'),+p.get('fromLat')],[+p.get('toLon'),+p.get('toLat')]]}});}
        if(address==='/api/stop-refresh'){
          const items=JSON.parse(options.body).items;
          // Deliberately ignore abort until release, to test late-response guards.
          await new Promise(resolve=>pending.push({items,signal:options.signal,release:resolve}));
          return Response.json({checks:items.map(item=>({key:item.key,url:item.url,state:unavailable?'unavailable':'checked',checkedAt:Date.now()-10,hours:'24/7',availability:'available',
            officialInfo:{source:item.url,website:'https://gallery.example/',checkedAt:Date.now()-10,state:'checked',facts:[
              {text:'Admission tickets cost €20; advance booking is recommended.',language:'en',url:'https://gallery.example/tickets'}]}}))});
        }
        if(address.startsWith('https://tiles.openfreemap.org/styles/'))return Response.json({version:8,sources:{},layers:[{id:'background',type:'background'}]});
        if(address.startsWith('/api/'))return Response.json([]);
        return nativeFetch(input,options);
      };
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Background source check did not settle: '+workspace.element.querySelector('.auto-plan-preview').textContent);};
      const tick=()=>new Promise(r=>setTimeout(r,50));
      function mount(language='en',id=city.id){
        const selection=workspace?.selection()??{date:day};controller?.abort();controller=new AbortController();
        workspace=cityWorkspace({...city,id},language,{day:'Events',calendars:'Sources'},localStorage,controller.signal,selection,()=>{},()=>{});
        document.querySelector('#results').replaceChildren(workspace.element);document.body.classList.add('workspace-active');
      }
      const root=()=>workspace.element,banner=()=>root().querySelector('.background-source-check'),
        refresh=()=>root().querySelector('.stop-refresh'),knowledge=()=>root().querySelector('.itinerary .place-knowledge');
      const propose=async()=>{root().querySelector('.generate-day').click();await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);};
      const apply=()=>root().querySelector('.apply-auto-plan').click();
      mount();await propose();check(pending.length===0,'City opening and rejected proposals must not crawl websites');
      apply();check(root().querySelector('.itinerary-stops > li'),'The accepted plan must render before websites finish');
      await wait(()=>pending.length===1);check(!banner().hidden&&banner().textContent.includes('Your plan is ready'),'A compact status must explain the background check');
      check(pending[0].items.length===1&&pending[0].items[0].type==='osm','Only accepted mapped places should be checked');
      check(!refresh().open&&!root().querySelector('.walk-tools').open,'Background work must not open extra controls');
      pending[0].release();await wait(()=>banner().textContent.includes('Review information'));
      check(!knowledge().textContent.includes('€20'),'Background data must not save itself');
      banner().querySelector('button').click();check(refresh().open&&root().querySelector('.walk-tools').open,'Review should reveal its containing tools');
      check(refresh().textContent.includes('€20')&&refresh().querySelector('a[href="https://gallery.example/tickets"]'),'Review should contain exact quotes and citations');
      refresh().querySelector('.apply-stop-refresh').click();check(knowledge().textContent.includes('€20'),'Explicit saving should apply the reviewed quote');
      check(banner().hidden&&pending.length===1,'Saving checked data must not start another background loop');
      mount('ru');await wait(()=>knowledge()?.textContent.includes('€20'));check(pending.length===1,'Reloading and changing language must not restart the check');
      await propose();apply();await wait(()=>pending.length===2);
      check(!banner().hidden&&banner().textContent.includes('Проверяем'),'Russian background status should be translated');
      const date=root().querySelector('input[type=date]');date.value='2030-06-11';date.dispatchEvent(new Event('change',{bubbles:true}));
      check(pending[1].signal.aborted&&banner().hidden,'Changing the day must cancel the active check');
      pending[1].release();await tick();check(banner().hidden&&refresh().querySelector('.apply-stop-refresh').hidden,'Late results must not replace a changed plan');
      await propose();apply();await wait(()=>pending.length===3);
      banner().querySelector('button').click();check(pending[2].signal.aborted&&banner().hidden,'The background check should be cancellable');
      pending[2].release();await tick();
      await propose();apply();await wait(()=>pending.length===4);
      mount('en',89111);check(pending[3].signal.aborted,'Changing cities must cancel the previous city request');
      pending[3].release();await tick();check(banner().hidden,'The old city must not surface a review in the new workspace');
      unavailable=true;await propose();apply();await wait(()=>pending.length===5);
      pending[4].release();await wait(()=>banner().textContent.includes('incomplete'));
      check(!knowledge().textContent.includes('€20'),'Unavailable sources must not publish or save new quotes');
      await tick();check(pending.length===5,'Unavailable sources must not trigger automatic retries');
      banner().scrollIntoView({block:'start'});window.backgroundController=controller;return pending.length;
    })()`);
    assert.equal(result, 5);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/background-sources.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate(`(()=>{const node=document.querySelector('.background-source-check');return node.getBoundingClientRect().right<=innerWidth&&node.scrollWidth<=node.clientWidth;})()`), true);
    await evaluate('window.backgroundController.abort()');
    assert.deepEqual(errors, []);
  });
