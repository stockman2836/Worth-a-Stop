import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('route replacements stay optional, support multiple choices and undo, persist on Apply and reject stale searches',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async () => {
      const { itineraryPanel } = await import('/itinerary-panel.mjs');
      const { remainingDayPanel } = await import('/remaining-day-panel.mjs');
      const city = { id: 87002, name: 'Town', latitude: 47.5, longitude: 19, timezone: 'Europe/Budapest' }, day = '2026-11-28';
      const origin = { latitude: 47.49, longitude: 19 }, current = { latitude: 47.5, longitude: 19 };
      const place = (id, name, category = 'viewpoint', hours = '24/7') => ({ name, names: { ru: 'RU ' + name }, category, hours, km: .1,
        latitude: 47.5, longitude: 19 + id / 1000, url: 'https://www.openstreetmap.org/node/' + id });
      const old = [place(1, 'Omitted A', 'museum', 'off'), place(2, 'Omitted B', 'museum', 'off'), place(3, 'Pinned'), place(4, 'Visited')];
      const nearby = [place(10, 'Garden', 'park'), place(11, 'Gallery', 'gallery'), place(12, 'Unknown hours', 'garden', null), place(13, 'Closed', 'park', 'off')];
      let controller, itinerary, remaining, timeline, picking, draft, delay = true, releases = [], fail = false, calls = 0;
      window.fetch = async input => {
        const url = String(input);
        if (url.startsWith('/api/places?')) {
          calls++; if (delay) await new Promise(resolve => releases.push(resolve));
          return fail ? new Response(null, { status: 502 }) : Response.json([...nearby, old[3]]);
        }
        if (url.startsWith('/api/walking?')) {
          const p = new URL(url, location.origin).searchParams;
          return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString',
            coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
        }
        return Response.json([]);
      };
      const check = (value, message) => { if (!value) throw Error(message); };
      const wait = async predicate => { for (let i = 0; i < 250; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw Error('Replacement search did not settle'); };
      const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); };
      const preferences = { pace: 'balanced', interests: ['nature'], pause: null };
      function mount(language = 'en') {
        controller?.abort(); controller = new AbortController(); let activeDay = day; const listeners = [];
        timeline = { getDay: () => activeDay, setDay: value => { activeDay = value; for (const listener of listeners) listener(value); }, onDayChange: fn => listeners.push(fn),
          setOrigin() {}, setDestination() {}, cancelStartSelection() {}, clearAlternative() {}, setRoute() {}, showRoute() {}, pickStart: pick => { picking = pick; },
          clearDraft() { draft = undefined; }, showDraft: (legs, stops) => { draft = { legs, stops }; } };
        itinerary = itineraryPanel(city, language, timeline, localStorage, controller.signal);
        remaining = remainingDayPanel(city, language, itinerary, timeline, controller.signal, () => preferences, localStorage);
        document.body.replaceChildren(...Object.values(itinerary.controls), remaining.element, itinerary.element); remaining.element.open = true;
      }
      const field = kind => itinerary.controls[kind].querySelector('input');
      const item = title => [...itinerary.element.querySelectorAll('.itinerary-stops > li')].find(item => item.querySelector('a').textContent === title);
      const ready = () => !remaining.element.querySelector('.remaining-preview').hidden;
      const find = () => remaining.element.querySelector('.find-remaining-alternative');
      const choices = () => [...remaining.element.querySelectorAll('.choose-remaining-alternative')];
      const run = () => remaining.element.querySelector('.replan-remaining').click();
      const release = () => { delay = false; for (const resolve of releases.splice(0)) resolve(); };
      mount(); change(field('start'), '09:00'); change(field('end'), '16:00');
      itinerary.element.querySelector('.choose-origin').click(); picking(origin); itinerary.controls.returnTrip.querySelector('.enable-return').click();
      for (const value of old) itinerary.button(value, 'place').click();
      item('Pinned').querySelector('.required-stop-toggle input').click(); item('Visited').querySelector('.complete-stop').click();
      change(remaining.element.querySelector('.resume-time'), '11:00'); remaining.element.querySelector('.pick-resume').click(); picking(current);
      const snapshot = JSON.stringify(itinerary.context());
      run(); await wait(ready); check(calls === 0, 'Replacement sources must be optional and requested explicitly');
      find().click(); await wait(() => releases.length > 0);
      check(ready() && !remaining.element.querySelector('.apply-remaining').disabled, 'Base proposal must stay applicable during source loading');
      check(JSON.stringify(itinerary.context()) === snapshot, 'Search must not mutate the saved itinerary');
      release(); await wait(() => choices().length === 3);
      check(choices()[0].textContent === 'Garden', 'Feasible matching park must rank first');
      check(!choices().some(button => button.textContent === 'Closed' || button.textContent === 'Visited'), 'Closed and visited places must not be offered');
      check(remaining.element.querySelector('.remaining-alternatives [data-hours=unknown]'), 'Unknown hours must be explicit');
      choices()[0].click(); check(JSON.stringify(itinerary.context()) === snapshot, 'Selecting must change only the proposal');
      check(remaining.element.querySelector('.auto-plan-stops').textContent.includes('Garden'), 'Selection must appear in the route');
      check(remaining.element.querySelector('.remaining-omitted').textContent.includes('Omitted A → Garden'), 'Preview must map the omission to its replacement');
      remaining.element.querySelector('.preview-remaining').click();
      check(draft.stops.some(stop => stop.url === nearby[0].url), 'Map preview must contain selected source coordinates');
      check(draft.stops.at(-1).location.latitude === origin.latitude, 'Return destination must stay unchanged');
      remaining.element.querySelector('.undo-remaining-alternative').click();
      check(!remaining.element.querySelector('.auto-plan-stops').textContent.includes('Garden'), 'Undo must restore the proposal before insertion');
      find().click(); await wait(() => choices().length === 3); choices()[0].click();
      find().click(); await wait(() => choices().length === 2);
      check(!choices().some(button => button.textContent === 'Garden'), 'Subsequent searches must exclude already selected replacements');
      choices().find(button => button.textContent === 'Gallery').click(); check(find().hidden, 'Every omission can have a separate replacement');
      remaining.element.querySelector('.undo-remaining-alternative').click();
      check(remaining.element.querySelector('.auto-plan-stops').textContent.includes('Garden') && !remaining.element.querySelector('.auto-plan-stops').textContent.includes('Gallery'), 'Undo last must preserve earlier selections');
      find().click(); await wait(() => choices().length === 2); choices().find(button => button.textContent === 'Unknown hours').click();
      remaining.element.querySelector('.apply-remaining').click();
      const applied = itinerary.context().stops;
      check(applied.some(stop => stop.title === 'Garden') && applied.some(stop => stop.title === 'Unknown hours'), 'Applying must persist both choices');
      check(applied.some(stop => stop.required) && applied.some(stop => stop.completed), 'Applying must preserve pins and history');
      check(!applied.some(stop => stop.title.startsWith('Omitted')), 'Reviewed omissions must be removed');
      mount('ru'); check(itinerary.element.textContent.includes('RU Garden') && itinerary.element.textContent.includes('RU Unknown hours'), 'Selected metadata must survive RU reload');
      itinerary.button(place(5, 'Omitted C', 'museum', 'off'), 'place').click();
      change(remaining.element.querySelector('.resume-time'), '11:00'); remaining.element.querySelector('.pick-resume').click(); picking(current);
      run(); await wait(ready); fail = true; find().click();
      await wait(() => remaining.element.querySelector('.remaining-alternatives').textContent.includes('сохранённая подборка'));
      check(ready(), 'Cached source fallback must keep the base proposal available');
      // Simulate an independent first-load outage without cached nearby results.
      for (const key of Object.keys(localStorage)) if (key.startsWith('worth-a-stop.places.v7.nearby.')) localStorage.removeItem(key);
      run(); await wait(ready); find().click();
      await wait(() => remaining.element.querySelector('.remaining-alternatives').textContent.includes('временно недоступны'));
      check(ready() && find().disabled, 'Failure must retain the applicable base and throttle retries');
      const failedCalls = calls; await new Promise(resolve => setTimeout(resolve, 80)); check(calls === failedCalls, 'Failure must not cause an automatic retry loop');
      // A fresh fetch function gives this independent mocked recovery a new source cooldown.
      const fetchBefore = window.fetch; window.fetch = (...args) => fetchBefore(...args);
      fail = false; delay = true; releases = []; run(); await wait(ready); find().click(); await wait(() => releases.length > 0);
      change(remaining.element.querySelector('.resume-time'), '11:01'); release(); await new Promise(resolve => setTimeout(resolve, 80));
      check(!ready() && choices().length === 0, 'Late results must not restore a stale proposal after a time change');
      run(); await wait(ready); delay = true; releases = []; find().click(); await wait(() => releases.length > 0);
      controller.abort(); release(); await new Promise(resolve => setTimeout(resolve, 50));
      check(!ready() && choices().length === 0, 'Closing the view must discard pending options');
      return { ok: true };
    })()`);
    assert.equal(result.ok, true); assert.deepEqual(errors, []);
  });
