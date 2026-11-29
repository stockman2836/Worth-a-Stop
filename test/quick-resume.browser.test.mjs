import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('quick resume refreshes city-local time, uses an explicit selected stop and rejects abandoned point choices',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async()=>{
      const {itineraryPanel}=await import('/itinerary-panel.mjs');
      const {remainingDayPanel}=await import('/remaining-day-panel.mjs');
      const NativeDate=Date;let now=NativeDate.parse('2030-06-10T07:05:00Z');
      window.Date=class extends NativeDate {constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
      const city={id:89090,name:'Town',timezone:'Europe/Budapest'},day='2030-06-10';
      let activeDay=day,picking,delayed=false,releases=[];const dayListeners=[];
      const timeline={getDay:()=>activeDay,setDay:value=>{activeDay=value;for(const fn of dayListeners)fn(value);},onDayChange:fn=>dayListeners.push(fn),
        setOrigin(){},setDestination(){},setRoute(){},clearAlternative(){},clearDraft(){},showDraft(){},
        cancelStartSelection(){const previous=picking;picking=undefined;previous?.cancel();},pickStart:(pick,cancel)=>{picking={pick,cancel};}};
      window.fetch=async input=>{
        if(String(input).startsWith('/api/walking?')){
          if(delayed)await new Promise(resolve=>releases.push(resolve));
          const p=new URL(String(input),location.origin).searchParams;
          return Response.json({status:'ok',duration:300,distance:400,geometry:{type:'LineString',coordinates:[[+p.get('fromLon'),+p.get('fromLat')],[+p.get('toLon'),+p.get('toLat')]]}});
        }
        return Response.json([]);
      };
      const controller=new AbortController();
      const itinerary=itineraryPanel(city,'en',timeline,localStorage,controller.signal);
      const remaining=remainingDayPanel(city,'en',itinerary,timeline,controller.signal,()=>({pace:'balanced',interests:[],pause:null}),localStorage);
      document.querySelector('#results').replaceChildren(remaining.element,itinerary.element);
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async fn=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('Quick resume did not settle');};
      const change=(input,value)=>{input.value=value;input.dispatchEvent(new Event('change',{bubbles:true}));};
      for(let i=0;i<2;i++){
        itinerary.button({name:'View '+i,names:{ru:'Место '+i},latitude:47.5,longitude:19+i/1000,hours:'24/7',url:'https://www.openstreetmap.org/node/'+(i+20)},'place').click();
        const duration=itinerary.element.querySelectorAll('input[type=number]')[i];change(duration,'20');
      }
      itinerary.setTimeWindow('09:00','17:00');
      const panel=remaining.element,time=panel.querySelector('.resume-time'),settings=panel.querySelector('.resume-time-settings');
      const run=()=>panel.querySelector('.replan-remaining').click(),ready=()=>!panel.querySelector('.remaining-preview').hidden;
      const open=async()=>{panel.open=true;await new Promise(r=>setTimeout(r,30));};
      const close=async()=>{panel.open=false;await new Promise(r=>setTimeout(r,30));};
      await open();check(time.value==='09:05'&&!settings.open,'Today should show the local clock without a time form');
      now=NativeDate.parse('2030-06-10T09:15:00Z');await close();await open();
      check(time.value==='11:15','Reopening must refresh city-local time');
      const second=itinerary.context().stops[1];itinerary.selectStop(second.id);
      check(panel.querySelector('.resume-at-stop').textContent.includes('View 1'),'The shortcut should follow the selected card');
      const saved=JSON.stringify(itinerary.context());
      panel.querySelector('.resume-at-stop').click();
      check(JSON.stringify(itinerary.context())===saved,'Choosing the current point must not alter saved settings');
      now=NativeDate.parse('2030-06-10T09:20:00Z');run();await wait(ready);
      check(time.value==='11:20'&&JSON.stringify(itinerary.context())===saved,'Planning should refresh automatic time and preserve the saved route');
      panel.querySelector('.apply-remaining').click();
      check(itinerary.context().startTime==='11:20'&&itinerary.context().origin.longitude===second.location.longitude,'Applying must save the chosen point and current time');
      settings.open=true;change(time,'12:00');await close();now=NativeDate.parse('2030-06-10T09:35:00Z');await open();
      check(time.value==='12:00','An explicitly edited time should survive reopening');
      panel.querySelector('.resume-now').click();check(time.value==='11:35','Now should restore automatic time');
      panel.querySelector('.pick-resume').click();const oldPick=picking.pick;await close();await open();
      const pointNote=panel.querySelector('.resume-point').textContent;oldPick({latitude:40,longitude:10});
      check(panel.querySelector('.resume-point').textContent===pointNote,'A closed picker must not accept a late point');
      panel.querySelector('.pick-resume').click();const datePick=picking.pick;timeline.setDay('2030-06-11');datePick({latitude:40,longitude:10});
      check(settings.open&&panel.querySelector('.resume-now').disabled,'Other dates should expose exact time and disable Now');
      check(!panel.querySelector('.resume-point').textContent.includes('40'),'An old-day picker must not supply a new-day point');
      timeline.setDay(day);await open();
      panel.querySelector('.pick-resume').click();picking.pick({latitude:47.5123,longitude:19.0123});
      delayed=true;run();await wait(()=>releases.length>0);await close();delayed=false;for(const release of releases.splice(0))release();
      await new Promise(r=>setTimeout(r,60));
      check(!ready()&&!panel.querySelector('.replan-remaining').disabled,'Closing must cancel active work and reject late results');
      await open();settings.open=true;change(time,'18:00');run();await wait(()=>!panel.querySelector('.replan-remaining').disabled);
      check(!ready()&&settings.open&&document.activeElement===time,'Invalid times must reveal and focus their field');
      controller.abort();window.Date=NativeDate;
      return itinerary.context().startTime;
    })()`);
    assert.equal(result, '11:20');
    assert.deepEqual(errors, []);
  });
