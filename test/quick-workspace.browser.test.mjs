import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { browserHarness } from '../test-support/browser.mjs';

test('quick day planning needs no time entry, preserves saved days and reveals invalid optional settings',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, call, errors } = await browserHarness(t);
    await call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    const result = await evaluate(`(async()=>{
      const {cityWorkspace}=await import('/city-workspace.mjs');
      const city={id:89087,name:'Budapest',country:'Hungary',latitude:47.5,longitude:19,timezone:'Europe/Budapest'};
      const places=Array.from({length:3},(_,i)=>({name:'View '+i,names:{},category:'viewpoint',latitude:47.5,longitude:19+(i+1)/1000,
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
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Quick planner did not settle');};
      const change=(input,value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));};
      const calendar={day:'Events',calendars:'Sources'};
      let controller,workspace;
      function mount(language='en'){
        controller?.abort();controller=new AbortController();
        workspace=cityWorkspace(city,language,calendar,localStorage,controller.signal,{date:'2030-06-10'},()=>{},()=>{});
        document.querySelector('#results').replaceChildren(workspace.element);document.body.classList.add('workspace-active');
      }
      mount();
      const root=()=>workspace.element, settings=()=>root().querySelector('.quick-plan-settings');
      const start=()=>settings().querySelector('input[type=time]'),end=()=>settings().querySelectorAll('input[type=time]')[1];
      check(!settings().open,'Advanced settings should start collapsed');
      check(start().value==='09:00'&&end().value==='13:00','A new day should be ready without typing');
      check(root().querySelector('.walk-tools').hidden,'Empty plans should not show walking tools');
      check(!start().checkVisibility()&&root().querySelector('.generate-day').checkVisibility(),'Only quick decisions should be visible');
      root().querySelector('.generate-day').click();
      await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);
      check(!root().querySelector('.itinerary-stops').children.length,'A suggestion must not overwrite the plan');
      root().querySelector('.apply-auto-plan').click();
      check(root().querySelector('.itinerary-stops').children.length>0,'One click should produce an applicable plan');
      check(!root().querySelector('.walk-tools').hidden,'A saved plan should expose walking tools');
      check(root().querySelector('.auto-plan-stops').compareDocumentPosition(root().querySelector('.auto-plan-note'))&Node.DOCUMENT_POSITION_FOLLOWING,'The route should come before the explanation');
      const editor=root().querySelector('.stop-editor');
      check(!editor.open&&!editor.querySelector('input[type=number]').checkVisibility(),'Stop editing should be optional');
      editor.open=true;change(editor.querySelector('input[type=number]'),'25');
      check(root().querySelector('.stop-editor').open,'Editing must preserve the expanded stop');
      settings().open=true;change(start(),'10:15');change(end(),'15:45');settings().open=false;
      const date=root().querySelector('.quick-plan-timing input[type=date]');
      change(date,'2030-06-11');check(start().value==='09:00'&&end().value==='13:00','New dates should get defaults');
      change(date,'2030-06-10');check(start().value==='10:15'&&end().value==='15:45','Saved times must survive changing dates');
      mount('ru');check(start().value==='10:15'&&end().value==='15:45','Language changes must preserve saved times');
      root().querySelectorAll('.quick-plan-durations button')[0].click();
      check(end().value==='12:15','Duration presets should use the existing start');
      settings().open=true;change(end(),'09:00');settings().open=false;
      root().querySelector('.generate-day').click();
      check(settings().open&&document.activeElement===end(),'Invalid hidden times must be revealed and focused');
      change(end(),'14:15');settings().open=false;
      root().querySelector('.generate-day').click();
      await wait(()=>!root().querySelector('.apply-auto-plan').parentElement.hidden);
      check(document.documentElement.scrollWidth<=innerWidth,'Desktop must not overflow');
      window.scrollTo(0,0);
      window.quickWorkspaceController=controller;
      return root().querySelector('.quick-plan-intro h2').textContent;
    })()`);
    assert.equal(result, 'Твой день — без лишних настроек');
    await mkdir('.cache', { recursive: true });
    const shot = await call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile('.cache/quick-workspace.png', Buffer.from(shot.data, 'base64'));
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'), true, 'Narrow screens must not overflow');
    await evaluate('window.quickWorkspaceController.abort()');
    assert.deepEqual(errors, []);
  });
