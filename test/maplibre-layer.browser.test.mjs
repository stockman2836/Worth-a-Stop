import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('vector transition work is cancelled on removal and stale frames or move events cannot affect a reattached layer',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    await evaluate(`(async()=>{
      const L=await import('/leaflet.mjs');
      const gl=await import('/maplibre-gl.mjs');gl.setWorkerUrl('/maplibre-gl-worker.mjs');
      const {maplibreGL}=await import('/maplibre-layer.mjs');
      const check=(ok,message)=>{if(!ok)throw Error(message);};
      const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('Local vector layer did not load');};
      const box=document.createElement('div');box.style.cssText='width:640px;height:400px';document.body.append(box);
      const map=L.map(box,{zoomAnimation:true,trackResize:false}).setView([47.5,19],12);
      const layer=maplibreGL({style:{version:8,sources:{},layers:[{id:'background',type:'background'}]}}).addTo(map);
      const request=L.Util.requestAnimFrame,cancel=L.Util.cancelAnimFrame;
      const frames=new Map();let sequence=0,removed=false;
      try{
        await wait(()=>layer.getMaplibreMap()?.isStyleLoaded());
        L.Util.requestAnimFrame=(callback,context)=>{const id=++sequence;frames.set(id,()=>callback.call(context));return id;};
        L.Util.cancelAnimFrame=id=>{frames.delete(id);};
        layer._transitionEnd();check(frames.size===1,'A transition must queue one frame');
        const staleFrame=[...frames.values()][0];
        map.removeLayer(layer);
        check(frames.size===0,'Removing the vector layer must cancel its queued transition frame');
        staleFrame();check(!layer.getMaplibreMap(),'A frame delivered after cancellation must not touch the removed map');

        layer.addTo(map);await wait(()=>layer.getMaplibreMap()?.isStyleLoaded());
        const vector=layer.getMaplibreMap(),jump=vector.jumpTo,zoomEnd=layer._zoomEnd;
        let jumps=0,finished=0,camera;vector.jumpTo=function(options){jumps++;camera=options;return this;};
        layer._zoomEnd=function(){finished++;return zoomEnd.call(this);};
        staleFrame();check(jumps===0,'An old frame must not act on a newly attached map');
        const flush=()=>{const pending=[...frames.values()];frames.clear();for(const callback of pending)callback();};
        layer._transitionEnd();const supersededFrame=[...frames.values()][0];layer._transitionEnd();
        check(frames.size===1,'Repeated transition events must coalesce into one live frame');
        supersededFrame();check(jumps===0&&frames.size===1,'A superseded frame must not clear or execute newer work');
        flush();check(jumps===1,'A live transition must still synchronize the vector camera');
        check(camera.zoom===map.getZoom()-1&&camera.center.lat===map.getCenter().lat&&camera.center.lng===map.getCenter().lng,'Live synchronization must retain the adapter camera convention');
        vector.fire('moveend');check(finished===1,'An attached layer must finish its live transition');

        let pendingMove;
        const once=vector.once,off=vector.off;
        vector.once=function(name,callback,...args){if(name==='moveend')pendingMove=callback;return once.call(this,name,callback,...args);};
        let detached=false;
        vector.off=function(name,callback,...args){if(name==='moveend'&&callback===pendingMove)detached=true;return off.call(this,name,callback,...args);};
        layer._transitionEnd();flush();check(typeof pendingMove==='function','A transition should await its vector move completion');
        const staleMove=pendingMove,oldFinished=finished;
        layer._transitionEnd();check(detached,'Superseding a transition must detach its previous completion listener');
        staleMove();check(finished===oldFinished,'A superseded move completion must not finish the newer transition');
        flush();detached=false;
        const removedMove=pendingMove;layer._zoomStart();map.removeLayer(layer);
        check(detached,'Removing a layer must detach its pending move completion listener');
        removedMove();check(finished===oldFinished,'A removed vector must ignore late move completion');
        vector.jumpTo=jump;

        layer.addTo(map);await wait(()=>layer.getMaplibreMap()?.isStyleLoaded());
        check(!layer._zooming,'Reattaching after removal during zoom must not leave the layer stuck in a zoom transition');
        removedMove();check(finished===oldFinished,'A previous vector must not finish a reattached layer transition');
        layer._transitionEnd();const finalFrame=[...frames.values()][0];
        map.remove();removed=true;
        check(frames.size===0,'Removing the entire map must also cancel vector frames');finalFrame();
        layer._zoomEnd=zoomEnd;
      }finally{
        if(!removed)map.remove();L.Util.requestAnimFrame=request;L.Util.cancelAnimFrame=cancel;box.remove();
      }
    })()`);
    assert.deepEqual(errors, []);
  });
