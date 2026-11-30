import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';

test('sunset tips reflect actual visits, survive RU/EN reload and disappear after time or hours changes',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(async()=>{
      const {cityWorkspace}=await import('/city-workspace.mjs');
      const {calculatedSunset}=await import('/visit-preferences.mjs');
      const {itineraryStop}=await import('/itinerary.mjs');
      const {localClock}=await import('/opening-hours.mjs');
      const city={id:89105,name:'Budapest',latitude:47.5,longitude:19,timezone:'Europe/Budapest'},day='2030-06-10';
      const place={name:'Riverside lookout',names:{ru:'Смотровая у реки'},category:'viewpoint',latitude:47.5,longitude:19.001,
        hours:'24/7',km:.1,url:'https://www.openstreetmap.org/node/7999'};
      const sunset=calculatedSunset(day,city.timezone,place);
      const start=localClock(city.timezone,new Date(sunset-10*60000)),end=localClock(city.timezone,new Date(sunset+60*60000));
      const nativeFetch=window.fetch;
      window.fetch=async(input,options)=>{
        const url=String(input);
        if(url.startsWith('/api/places?'))return Response.json({places:[place],boundary:{name:'Town',url:'https://www.openstreetmap.org/relation/1'}});
        if(url.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(url==='/api/plan-recommendations')return Response.json({status:'ok',selections:[{id:itineraryStop(place,'place').id,preferredTime:'evening'}]});
        if(url.startsWith('https://tiles.openfreemap.org/styles/'))return Response.json({version:8,sources:{},layers:[{id:'background',type:'background'}]});
        if(url.startsWith('/api/'))return Response.json([]);
        return nativeFetch(input,options);
      };
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Visit tips did not settle');};
      const change=(input,value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));};
      let controller,workspace;
      function mount(language='en'){
        const selection=workspace?.selection()??{date:day};controller?.abort();controller=new AbortController();
        workspace=cityWorkspace(city,language,{day:'Events',calendars:'Sources'},localStorage,controller.signal,selection,()=>{},()=>{});
        document.querySelector('#results').replaceChildren(workspace.element);document.body.classList.add('workspace-active');
      }
      mount();const root=()=>workspace.element,field=kind=>root().querySelector('.itinerary-'+kind+' input');
      change(field('start'),start);change(field('end'),end);
      root().querySelector('.generate-day').click();await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);
      check(root().querySelector('.auto-plan-preview .visit-tip').textContent.includes('calculated'),'Proposal should show a calculated sunset tip');
      check(root().querySelector('.auto-plan-preview .visit-tip a').href==='https://github.com/mourner/suncalc','Calculation should have a source');
      root().querySelector('.apply-auto-plan').click();
      check(root().querySelector('.itinerary .visit-tip').textContent.includes('calculated'),'Applying should preserve the visit intent');
      mount('ru');await wait(()=>root().querySelector('.itinerary .visit-tip')?.textContent.includes('расчётное время'));
      change(field('start'),'14:00');check(root().querySelector('.itinerary .visit-tip').hidden,'Earlier visits must remove a stale sunset tip');
      change(field('start'),start);check(!root().querySelector('.itinerary .visit-tip').hidden,'Restoring the time should recalculate the tip');
      change(field('end'),localClock(city.timezone,new Date(sunset-5*60000)));
      check(root().querySelector('.itinerary .visit-tip').hidden,'A missed finish deadline must suppress tips');
      change(field('end'),end);check(!root().querySelector('.itinerary .visit-tip').hidden,'A feasible finish should restore tips');
      const key='worth-a-stop.itinerary.v1.'+city.id+'.'+day;
      const stored=JSON.parse(localStorage.getItem(key));stored[0].hours='off';localStorage.setItem(key,JSON.stringify(stored));
      window.dispatchEvent(new StorageEvent('storage',{key}));
      check(root().querySelector('.itinerary .visit-tip').hidden,'A closure must remove a saved sunset tip');
      stored[0].hours='24/7';localStorage.setItem(key,JSON.stringify(stored));window.dispatchEvent(new StorageEvent('storage',{key}));
      check(!root().querySelector('.itinerary .visit-tip').hidden,'A confirmed open visit should regain its computed tip');
      root().querySelector('.itinerary').scrollIntoView({block:'start'});window.visitTipsController=controller;
      return root().querySelector('.itinerary .visit-tip').textContent;
    })()`);
    assert.match(result, /расчётное время/);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/visit-tips.png', Buffer.from(screenshot.data, 'base64'));
    await evaluate('window.visitTipsController.abort()');
    assert.deepEqual(errors, []);
  });
