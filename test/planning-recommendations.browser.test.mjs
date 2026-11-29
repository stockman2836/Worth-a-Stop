import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('Plan my day uses known recommendations, falls back silently and rejects late recommendations after edits',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async()=>{
      const {itineraryPanel}=await import('/itinerary-panel.mjs');
      const {autoPlanPanel}=await import('/auto-plan-panel.mjs');
      const {itineraryStop}=await import('/itinerary.mjs');
      const city={id:89101,name:'Town',timezone:'Europe/Budapest',latitude:47.5,longitude:19},day='2030-06-10';
      const places=Array.from({length:20},(_,i)=>({name:'View '+i,names:{ru:'Место '+i},category:'viewpoint',latitude:47.5,longitude:19+i/10000,
        hours:'24/7',url:'https://www.openstreetmap.org/node/'+(i+1),km:.1}));
      let mode='ok',release,calls=0;
      window.fetch=async(input,options)=>{
        const url=String(input);
        if(url.startsWith('/api/places?'))return Response.json({places,boundary:{name:'Town',url:'https://www.openstreetmap.org/relation/1'}});
        if(url.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(url==='/api/plan-recommendations'){
          calls++;const body=JSON.parse(options.body);
          if('stops'in body||'returnTrip'in body)throw Error('Saved history must not be sent to the model');
          if(mode==='delay')await new Promise(resolve=>{release=resolve;});
          if(mode==='unavailable')return Response.json({status:'unavailable',reason:'warming',selections:[]});
          if(mode==='bad')return Response.json({status:'ok',selections:[{id:'invented',preferredTime:'evening'}]});
          return Response.json({status:'ok',selections:[{id:itineraryStop(places[19],'place').id,preferredTime:'any'}]});
        }
        if(url.startsWith('/api/walking?')){const p=new URL(url,location.origin).searchParams;return Response.json({status:'ok',duration:300,distance:400,geometry:{type:'LineString',coordinates:[[+p.get('fromLon'),+p.get('fromLat')],[+p.get('toLon'),+p.get('toLat')]]}});}
        return Response.json([]);
      };
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Planning recommendation did not settle: '+auto.element.textContent);};
      const controller=new AbortController();let itinerary,auto;
      const timeline={getDay:()=>day,setDay(){},onDayChange(){},setOrigin(){},setDestination(){},cancelStartSelection(){},clearAlternative(){},clearDraft(){},setRoute(){}};
      itinerary=itineraryPanel(city,'en',timeline,localStorage,controller.signal);
      auto=autoPlanPanel(city,'en',itinerary,timeline,localStorage,controller.signal);
      document.querySelector('#results').replaceChildren(...Object.values(itinerary.controls),auto.controls,auto.element,itinerary.element);
      const field=kind=>itinerary.controls[kind].querySelector('input');
      const change=(input,value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));};
      change(field('start'),'09:00');change(field('end'),'09:25');
      const run=()=>auto.controls.querySelector('.generate-day').click(),ready=()=>!auto.element.querySelector('.itinerary-actions').hidden;
      run();await wait(ready);
      check(auto.element.querySelector('.auto-plan-stops').textContent.includes('View 19'),'The model should influence the proposed route');
      check(itinerary.context().stops.length===0,'Recommendation must not save the plan');
      mode='unavailable';run();await wait(ready);
      check(auto.element.querySelector('.auto-plan-stops').textContent.includes('View 0'),'Cold models must use the ordinary planner');
      mode='bad';run();await wait(ready);
      check(!auto.element.textContent.includes('invented'),'Unknown IDs must never enter the route');
      mode='delay';run();await wait(()=>release);
      change(field('end'),'10:00');release();await new Promise(r=>setTimeout(r,80));
      check(!ready()&&!auto.controls.querySelector('.generate-day').disabled,'An edited plan must reject late recommendations');
      mode='ok';run();await wait(ready);auto.element.querySelector('.apply-auto-plan').click();
      check(itinerary.context().stops.some(stop=>stop.url===places[19].url),'Reviewed model-influenced plans must save normally');
      controller.abort();return calls;
    })()`);
    assert.equal(result, 5);
    assert.deepEqual(errors, []);
  });
