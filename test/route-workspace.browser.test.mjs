import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';

test('route cards and markers share selection, skipping is reversible, and completion advances the remaining route',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(async()=>{
      const {cityWorkspace}=await import('/city-workspace.mjs');
      const city={id:89088,name:'Budapest',latitude:47.5,longitude:19,timezone:'Europe/Budapest'};
      const places=Array.from({length:3},(_,i)=>({name:'View '+i,names:{ru:'Место '+i},category:'viewpoint',latitude:47.5,longitude:19+(i+1)/1000,
        hours:'24/7',km:.1,url:'https://www.openstreetmap.org/node/'+(i+1)}));
      const nativeFetch=window.fetch;
      window.fetch=async(input,options)=>{
        const url=String(input);
        if(url.startsWith('/api/places?'))return Response.json({places,boundary:{name:'Budapest',url:'https://www.openstreetmap.org/relation/1'}});
        if(url.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(url.startsWith('/api/walking?')){const p=new URL(url,location.origin).searchParams;return Response.json({status:'ok',duration:300,distance:400,geometry:{type:'LineString',coordinates:[[+p.get('fromLon'),+p.get('fromLat')],[+p.get('toLon'),+p.get('toLat')]]}});}
        if(url.startsWith('/api/'))return Response.json([]);
        if(url.startsWith('https://tiles.openfreemap.org/styles/'))return Response.json({version:8,sources:{},layers:[{id:'background',type:'background'}]});
        return nativeFetch(input,options);
      };
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Route interaction did not settle');};
      let controller,workspace;
      function mount(language='en',selection={date:'2030-06-10'}){
        controller?.abort();controller=new AbortController();
        workspace=cityWorkspace(city,language,{day:'Events',calendars:'Sources'},localStorage,controller.signal,selection,()=>{},()=>{});
        document.querySelector('#results').replaceChildren(workspace.element);document.body.classList.add('workspace-active');
      }
      mount();
      const root=()=>workspace.element, cards=()=>[...root().querySelectorAll('.itinerary-stops > li')];
      const selected=()=>root().querySelector('.selected-stop'),marker=()=>root().querySelector('.selected-route-stop');
      root().querySelector('.generate-day').click();
      await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);
      root().querySelector('.apply-auto-plan').click();
      await wait(()=>cards().length===3&&marker()&&cards()[1].querySelector('.stop-walk').textContent.includes('5'));
      const ids=cards().map(card=>card.dataset.stopId);
      check(selected()===cards()[0]&&selected().getAttribute('aria-current')==='step','First remaining stop should be selected');
      check(selected().querySelector('.stop-selection-label').textContent==='Next on your route','The next stop should be labelled');
      check(selected().querySelector('.stop-visit').textContent.includes('20'),'Visit duration should be visible');
      cards()[2].querySelector('.select-plan-stop').click();
      check(selected()===cards()[2]&&marker().title===selected().querySelector('.select-plan-stop').textContent,'Card selection must highlight its map marker');
      check(JSON.stringify(cards().map(card=>card.dataset.stopId))===JSON.stringify(ids),'Selecting a later stop must preserve route order');
      const secondName=cards()[1].querySelector('.select-plan-stop').textContent;
      const secondMarker=[...root().querySelectorAll('.route-stop:not(.draft-stop)')].find(marker=>marker.title===secondName);
      secondMarker.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      check(selected()===cards()[1]&&document.activeElement===selected(),'Marker selection should focus the matching card');
      check(selected().querySelector('.go-to-stop').checkVisibility(),'Selected card actions should be visible');
      selected().querySelector('.skip-stop').click();
      check(cards().length===2&&!root().querySelector('.undo-skip').hidden,'Skipping should offer undo');
      check(root().querySelector('.itinerary-history').hidden,'Skipping must not mark a place visited');
      root().querySelector('.undo-skip').click();
      check(JSON.stringify(cards().map(card=>card.dataset.stopId))===JSON.stringify(ids),'Undo should restore the original order');
      await wait(()=>cards()[1].querySelector('.stop-walk').textContent.includes('5'));
      selected().querySelector('.replace-plan-stop').click();
      check(selected().querySelector('.stop-editor').open&&selected().querySelector('.alternatives').open,'Replacement should open the existing checked picker');
      selected().querySelector('.skip-stop').click();
      selected().querySelector('.stop-editor').open=true;
      const duration=selected().querySelector('input[type=number]');duration.value='30';duration.dispatchEvent(new Event('change',{bubbles:true}));
      check(root().querySelector('.undo-skip').hidden,'Another edit must invalidate undo rather than restore stale stops');
      mount();cards()[0].querySelector('.select-plan-stop').click();
      selected().querySelector('.complete-stop').click();
      check(cards().length===1&&!root().querySelector('.itinerary-history').hidden,'Completion should preserve visited history');
      check(selected()===cards()[0]&&selected().querySelector('.stop-selection-label').textContent==='Next on your route','Completion should advance to the next remaining stop');
      const selection=workspace.selection();mount('ru',selection);
      await wait(()=>marker());
      check(workspace.selection().stopId===selection.stopId,'Language changes should preserve selection');
      check(selected().querySelector('.select-plan-stop').textContent.startsWith('Место'),'Selected titles should use localized names');
      check(selected().querySelector('.stop-selection-label').textContent==='Дальше по плану','Walking actions should be translated');
      root().querySelector('.itinerary-history').open=true;
      root().querySelector('.restore-completed').click();
      check(cards().length===2,'Visited history should still restore stops');
      selected().querySelector('.go-to-stop').click();
      await wait(()=>marker()&&root().querySelector('.places-map').dataset.basemap==='vector');
      const resume=root().querySelector('.remaining-day');
      check(!resume.closest('.walk-tools'),'Continue should be directly accessible beside the plan');
      resume.open=true;await new Promise(r=>setTimeout(r,30));
      check(resume.querySelector('.resume-at-stop').textContent.includes(selected().querySelector('.select-plan-stop').textContent),'The resume shortcut should name the selected stop');
      resume.querySelector('.resume-at-stop').click();
      changeTime(resume.querySelector('.resume-time'),'11:00');
      resume.querySelector('.replan-remaining').click();
      await wait(()=>!resume.querySelector('.remaining-preview').hidden);
      function changeTime(input,value){input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));}
      window.routeWorkspaceController=controller;
      window.scrollTo(0,root().querySelector('.workspace-grid').getBoundingClientRect().top+scrollY-20);
      return cards().length;
    })()`);
    assert.equal(result, 2);
    await mkdir('.cache', { recursive: true });
    const screenshot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile('.cache/route-workspace.png', Buffer.from(screenshot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
    await evaluate('window.routeWorkspaceController.abort()');
    assert.deepEqual(errors, []);
  });

test('stops without coordinates remain actionable and a skipped final pin can be restored',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async()=>{
      const {itineraryPanel}=await import('/itinerary-panel.mjs');
      const city={id:89089,name:'Town',timezone:'Europe/Budapest'},day='2030-06-10';
      const timeline={getDay:()=>day,onDayChange(){},setOrigin(){},setDestination(){},cancelStartSelection(){},clearAlternative(){},setRoute(){}};
      const controller=new AbortController();
      const panel=itineraryPanel(city,'en',timeline,localStorage,controller.signal);
      document.querySelector('#results').replaceChildren(panel.element);
      const stop={name:'Saved stop without coordinates',url:'https://www.openstreetmap.org/node/92',hours:'24/7',required:true};
      panel.button(stop,'place').click();
      panel.setTimeWindow('09:00','13:00');
      const card=()=>panel.element.querySelector('.itinerary-stops > li');
      card().querySelector('.select-plan-stop').click();
      if(!card().querySelector('.go-to-stop').disabled)throw Error('Missing locations must not offer map navigation');
      if(card().querySelector('.skip-stop').disabled)throw Error('Missing locations must still allow skipping');
      card().querySelector('.skip-stop').click();
      if(card()||!panel.element.querySelector('.itinerary-history').hidden)throw Error('Skipping the final stop must leave an empty active day without history');
      panel.element.querySelector('.undo-skip').click();
      if(!card()||!panel.context().stops[0].required)throw Error('Undo must restore the skipped pin');
      if(panel.element.querySelector('.undo-skip').checkVisibility())throw Error('Used undo should be hidden');
      controller.abort();return panel.context().stops.length;
    })()`);
    assert.equal(result, 1);
    assert.deepEqual(errors, []);
  });
