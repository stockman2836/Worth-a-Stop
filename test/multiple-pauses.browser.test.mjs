import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('coffee, lunch and rest have independent controls and venue choices, pins and completion survive rebuilds',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async () => {
      const { itineraryPanel } = await import('/itinerary-panel.mjs');
      const { autoPlanPanel } = await import('/auto-plan-panel.mjs');
      const { remainingDayPanel } = await import('/remaining-day-panel.mjs');
      const city = { id: 89004, name: 'Town', latitude: 47.5, longitude: 19, timezone: 'Europe/Budapest' }, day = '2026-11-29', point = { latitude: 47.5, longitude: 19 };
      const places = Array.from({length:3}, (_, i) => ({name:'View '+i,names:{},category:'viewpoint',latitude:47.5,longitude:19+(i+1)/1000,
        hours:'24/7',km:.1,url:'https://www.openstreetmap.org/node/'+(i+1)}));
      const venue = (id,name,category) => ({name,names:{ru:'RU '+name},category,latitude:47.5001,longitude:19+id/100000,hours:'09:00-18:00',url:'https://www.openstreetmap.org/node/'+id});
      const food = [venue(100,'Morning Cafe','cafe'),venue(101,'Second Cafe','cafe'),venue(102,'Lunch Spot','restaurant')], park = venue(200,'Park','park');
      let controller,itinerary,auto,remaining,timeline,picking,draft,restCalls=0,delayFood=false,releases=[];
      window.fetch=async input=>{
        const url=String(input);
        if(url.startsWith('/api/places?'))return Response.json({places,boundary:{name:'Town',url:'https://www.openstreetmap.org/relation/1'}});
        if(url.startsWith('/api/official-events/'))return Response.json({events:[],sources:[]});
        if(url.startsWith('/api/meal-venues?')){if(delayFood)await new Promise(resolve=>releases.push(resolve));return Response.json({venues:food});}
        if(url.startsWith('/api/rest-venues?')){restCalls++;return Response.json({venues:[park,{...venue(201,'Bench','bench'),hours:null}]});}
        if(url.startsWith('/api/walking?')){const p=new URL(url,location.origin).searchParams;return Response.json({status:'ok',duration:300,distance:400,geometry:{type:'LineString',coordinates:[[+p.get('fromLon'),+p.get('fromLat')],[+p.get('toLon'),+p.get('toLat')]]}});}
        return Response.json([]);
      };
      const check=(value,message)=>{if(!value)throw Error(message);};
      const wait=async predicate=>{for(let i=0;i<250;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Multiple breaks did not settle: '+auto.element.textContent);};
      const change=(input,value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));};
      function mount(language='en'){
        controller?.abort();controller=new AbortController();let activeDay=day;const listeners=[];
        timeline={getDay:()=>activeDay,setDay:value=>{activeDay=value;for(const fn of listeners)fn(value);},onDayChange:fn=>listeners.push(fn),setOrigin(){},setDestination(){},cancelStartSelection(){},clearAlternative(){},
          setRoute(){},showRoute(){},pickStart:fn=>{picking=fn;},clearDraft(){draft=undefined;},showDraft:(legs,stops)=>{draft={legs,stops};}};
        itinerary=itineraryPanel(city,language,timeline,localStorage,controller.signal);
        auto=autoPlanPanel(city,language,itinerary,timeline,localStorage,controller.signal);
        remaining=remainingDayPanel(city,language,itinerary,timeline,controller.signal,()=>({pace:auto.getPace(),interests:auto.getInterests(),pause:auto.getPause()}),localStorage);
        for(const event of ['change','click'])auto.controls.addEventListener(event,remaining.invalidate);
        document.body.replaceChildren(...Object.values(itinerary.controls),auto.controls,auto.element,remaining.element,itinerary.element);remaining.element.open=true;
      }
      const field=kind=>itinerary.controls[kind].querySelector('input'),rows=()=>[...auto.controls.querySelectorAll('.pause-row')];
      const ready=()=>!auto.element.querySelector('.itinerary-actions').hidden,choices=()=>[...auto.element.querySelectorAll('.choose-meal-venue')];
      const selectPause=name=>{const select=auto.element.querySelector('.pause-venue-select');const option=[...select.options].find(option=>option.textContent.includes(name));check(option,'Missing selector option '+name);change(select,option.value);};
      const choose=name=>{const button=choices().find(button=>button.textContent===name);check(button,'Missing venue '+name);button.click();};
      const preview=()=>[...auto.element.querySelectorAll('button')].find(button=>button.textContent==='Preview on map').click();
      mount();change(field('start'),'09:00');change(field('end'),'18:00');
      itinerary.element.querySelector('.choose-origin').click();picking(point);itinerary.controls.returnTrip.querySelector('.enable-return').click();
      auto.controls.querySelector('.enable-pause').click();change(rows()[0].querySelector('.pause-kind'),'coffee');change(rows()[0].querySelector('.pause-from'),'09:30');change(rows()[0].querySelector('.pause-to'),'11:00');change(rows()[0].querySelector('.pause-duration'),'15');
      auto.controls.querySelector('.add-pause').click();change(rows()[1].querySelector('.pause-kind'),'meal');change(rows()[1].querySelector('.pause-from'),'12:00');change(rows()[1].querySelector('.pause-to'),'14:00');change(rows()[1].querySelector('.pause-duration'),'45');
      auto.controls.querySelector('.add-pause').click();
      const keys=auto.getPause().map(row=>row.key);check(new Set(keys).size===3,'Each break must have a stable separate key');
      auto.controls.querySelector('.generate-day').click();await wait(()=>ready()&&choices().length===2);
      check(auto.element.querySelector('.pause-venue-select').options.length===3,'All breaks must be selectable');
      choose('Morning Cafe');check(itinerary.context().stops.length===0,'Venue choices must not apply the proposal');
      delayFood=true;selectPause('Meal break');await wait(()=>releases.length>0);selectPause('Rest break');await wait(()=>choices().some(button=>button.textContent==='Park'));
      delayFood=false;for(const resolve of releases.splice(0))resolve();await new Promise(resolve=>setTimeout(resolve,50));
      check(auto.element.querySelector('.meal-options h3').textContent==='Where to rest','Late food results must not overwrite the selected rest break');
      choose('Park');selectPause('Meal break');await wait(()=>choices().some(button=>button.textContent==='Lunch Spot'));choose('Lunch Spot');
      selectPause('Morning Cafe');await wait(()=>choices().length===2);choose('Second Cafe');auto.element.querySelector('.keep-meal-break').click();
      check(auto.element.querySelector('.auto-plan-stops').textContent.includes('Morning Cafe'),'Restore must affect only this break');
      choose('Second Cafe');preview();
      const pauses=draft.stops.filter(stop=>stop.type==='pause');check(pauses.length===3,'Preview must contain every break');
      check(pauses.some(stop=>stop.mealVenue?.name==='Second Cafe')&&pauses.some(stop=>stop.mealVenue?.name==='Lunch Spot')&&pauses.some(stop=>stop.restVenue?.name==='Park'),'Choosing one venue must preserve both other choices');
      auto.element.querySelector('.apply-auto-plan').click();
      const parkItem=[...itinerary.element.querySelectorAll('.itinerary-stops > li')].find(item=>item.querySelector('a').textContent==='Park');parkItem.querySelector('.pin-pause-venue').click();
      const before=restCalls;auto.controls.querySelector('.generate-day').click();await wait(ready);preview();
      check(draft.stops.filter(stop=>stop.type==='pause').length===3&&draft.stops.some(stop=>stop.venuePinned&&stop.restVenue?.name==='Park'),'Regeneration must preserve the pinned venue without duplicating its slot');
      selectPause('Park');await wait(()=>auto.element.querySelector('.meal-options').textContent.includes('pinned'));
      check(restCalls===before,'Pinned break must not trigger another venue search');
      auto.element.querySelector('.apply-auto-plan').click();mount('ru');
      check(rows().length===3&&auto.getPause().map(row=>row.key).join(',')===keys.join(','),'Settings and keys must survive RU reload');
      check(itinerary.context().stops.some(stop=>stop.venuePinned&&stop.restVenue?.url===park.url),'Pinned rest source must survive storage');
      const coffee=[...itinerary.element.querySelectorAll('.itinerary-stops > li')].find(item=>item.querySelector('a').textContent==='Пауза на кофе');coffee.querySelector('.complete-stop').click();
      change(remaining.element.querySelector('.resume-time'),'11:00');remaining.element.querySelector('.pick-resume').click();picking(point);remaining.element.querySelector('.replan-remaining').click();
      await wait(()=>!remaining.element.querySelector('.remaining-preview').hidden);remaining.element.querySelector('.preview-remaining').click();
      check(draft.stops.filter(stop=>stop.type==='pause').length===2&&!draft.stops.some(stop=>stop.pauseKey===keys[0]),'Completed coffee must not repeat; lunch and rest must remain');
      remaining.element.querySelector('.apply-remaining').click();
      auto.controls.querySelector('.add-pause').click();change(rows()[3].querySelector('.pause-kind'),'coffee');change(rows()[3].querySelector('.pause-from'),'15:00');change(rows()[3].querySelector('.pause-to'),'16:00');change(rows()[3].querySelector('.pause-duration'),'15');
      const secondKey=auto.getPause()[3].key;auto.controls.querySelector('.generate-day').click();await wait(ready);
      [...auto.element.querySelectorAll('button')].find(button=>button.textContent==='Предложение на карте').click();
      check(draft.stops.some(stop=>stop.pauseKey===secondKey)&&!draft.stops.some(stop=>stop.pauseKey===keys[0]),'A second coffee must remain eligible after the first is completed');
      controller.abort();return {ok:true};
    })()`);
    assert.equal(result.ok, true); assert.deepEqual(errors, []);
  });
