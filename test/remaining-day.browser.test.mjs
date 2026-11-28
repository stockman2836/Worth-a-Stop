import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('remaining-day workflow preserves history, meals, fixed events and the original return across RU/EN reloads',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async () => {
      const { itineraryPanel } = await import('/itinerary-panel.mjs');
      const { autoPlanPanel } = await import('/auto-plan-panel.mjs');
      const { remainingDayPanel } = await import('/remaining-day-panel.mjs');
      const { plannedPause } = await import('/planned-pause.mjs');
      const { localInstant } = await import('/opening-hours.mjs');
      const city = { id: 86004, name: 'Town', latitude: 47.5, longitude: 19, timezone: 'Europe/Budapest' }, day = '2026-11-28';
      const oldPoint = { latitude: 47.49, longitude: 19 }, current = { latitude: 47.501, longitude: 19.001 };
      const places = Array.from({ length: 4 }, (_, i) => ({ name: 'View ' + (i + 1), names: { ru: 'Место ' + (i + 1) },
        category: 'viewpoint', latitude: 47.5, longitude: 19 + (i + 1) / 1000, km: .1,
        hours: i === 1 ? '09:00-10:00' : '24/7', url: 'https://www.openstreetmap.org/node/' + (i + 1) }));
      const at = time => localInstant(day, time, city.timezone);
      const session = { title: 'Concert', url: 'https://events.example/concert', start: at('14:00'), end: at('15:00'), location: oldPoint };
      const venue = { name: 'Cafe', names: { ru: 'Кафе' }, category: 'cafe', latitude: 47.5, longitude: 19.005,
        hours: '11:00-14:00', url: 'https://www.openstreetmap.org/node/100' };
      const pause = plannedPause({ kind: 'meal', start: at('12:00'), end: at('13:00'), duration: 30 },
        { latitude: venue.latitude, longitude: venue.longitude }, venue);
      let controller, itinerary, auto, remaining, timeline, picking, draft, delay = false, release, walkingFailed = false, sourceCalls = 0;
      window.fetch = async input => {
        const url = String(input);
        if (url.startsWith('/api/walking?')) {
          if (delay) await new Promise(resolve => { release = resolve; });
          if (walkingFailed) return new Response(null, { status: 502 });
          const p = new URL(url, location.origin).searchParams;
          return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString',
            coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
        }
        if (url.startsWith('/api/places?')) { sourceCalls++; return Response.json({ places, boundary: { name: 'Town', url: 'https://www.openstreetmap.org/relation/1' } }); }
        if (url.startsWith('/api/official-events/')) return Response.json({ events: [], sources: [] });
        return Response.json([]);
      };
      const check = (value, message) => { if (!value) throw Error(message); };
      const wait = async predicate => { for (let i = 0; i < 250; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw Error('Remaining planner did not settle'); };
      const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); };
      function mount(language = 'en', storage = localStorage, selectedCity = city) {
        controller?.abort(); controller = new AbortController(); let activeDay = day; const listeners = [];
        timeline = { getDay: () => activeDay, setDay: value => { activeDay = value; for (const listener of listeners) listener(value); }, onDayChange: fn => listeners.push(fn),
          setOrigin() {}, setDestination() {}, cancelStartSelection() { picking = undefined; }, clearAlternative() {}, setRoute() {}, showRoute() {},
          pickStart: (pick, cancel) => { picking = { pick, cancel }; }, clearDraft() { draft = undefined; }, showDraft: (legs, stops) => { draft = { legs, stops }; } };
        itinerary = itineraryPanel(selectedCity, language, timeline, storage, controller.signal);
        auto = autoPlanPanel(selectedCity, language, itinerary, timeline, storage, controller.signal);
        remaining = remainingDayPanel(selectedCity, language, itinerary, timeline, controller.signal,
          () => ({ pace: auto.getPace(), interests: auto.getInterests(), pause: auto.getPause() }));
        for (const event of ['click', 'change']) auto.controls.addEventListener(event, remaining.invalidate);
        document.body.replaceChildren(...Object.values(itinerary.controls), auto.controls, remaining.element, auto.element, itinerary.element);
        remaining.element.open = true;
      }
      const field = name => itinerary.controls[name].querySelector('input');
      const active = title => [...itinerary.element.querySelectorAll('.itinerary-stops > li')].find(item => item.querySelector('a').textContent === title);
      const run = () => remaining.element.querySelector('.replan-remaining').click();
      const ready = () => !remaining.element.querySelector('.remaining-preview').hidden;
      const settled = () => !remaining.element.querySelector('.replan-remaining').disabled;
      const chooseCurrent = () => { remaining.element.querySelector('.pick-resume').click(); picking.pick(current); };
      mount(); change(field('start'), '09:00'); change(field('end'), '16:00');
      itinerary.element.querySelector('.choose-origin').click(); picking.pick(oldPoint);
      itinerary.controls.returnTrip.querySelector('.enable-return').click();
      itinerary.button(places[0], 'place').click(); active('View 1').querySelector('.required-stop-toggle input').click();
      active('View 1').querySelector('.complete-stop').click();
      check(itinerary.element.querySelector('.itinerary-history').textContent.includes('View 1'), 'Completed place must remain in history');
      check(!active('View 1'), 'Completed place must leave the active route');
      itinerary.button(places[1], 'place').click(); itinerary.button(places[2], 'place').click();
      active('View 3').querySelector('.required-stop-toggle input').click(); change(active('View 3').querySelector('input[type=number]'), '35');
      itinerary.button(session, 'event').click(); itinerary.button(pause, 'pause').click();
      const snapshot = JSON.stringify(itinerary.context());
      change(remaining.element.querySelector('.resume-time'), '11:00'); chooseCurrent(); run(); await wait(ready);
      check(JSON.stringify(itinerary.context()) === snapshot, 'Preview must not move the saved origin or change the itinerary');
      check(sourceCalls === 0, 'Remaining planning must reuse chosen stops without waiting for city discovery');
      check(remaining.element.querySelector('.remaining-omitted').textContent.includes('View 2'), 'Omitted optional stop must be explicit');
      check(remaining.element.querySelector('.auto-plan-stops').textContent.includes('Cafe'), 'Selected meal venue must survive');
      change(remaining.element.querySelector('.resume-time'), '11:01'); check(!ready(), 'Changing current time must invalidate a proposal');
      change(remaining.element.querySelector('.resume-time'), '11:00'); run(); await wait(ready);
      remaining.element.querySelector('.preview-remaining').click();
      check(draft.stops[0].location.latitude === current.latitude, 'Preview must start from current point');
      check(draft.stops.at(-1).location.latitude === oldPoint.latitude, 'Return must stay at the original destination');
      auto.controls.querySelector('input[value=nature]').click(); check(!ready(), 'Interest changes must invalidate the remaining proposal');
      run(); await wait(ready); remaining.element.querySelector('.apply-remaining').click();
      let saved = itinerary.context();
      check(saved.origin.latitude === current.latitude && saved.startTime === '11:00', 'Applying must update origin and time');
      check(saved.returnTrip.point.latitude === oldPoint.latitude, 'Applying must not retarget return to the new origin');
      check(saved.stops.some(stop => stop.completed && stop.title === 'View 1'), 'Applying must keep visited history');
      check(!saved.stops.some(stop => stop.title === 'View 2'), 'Reviewed optional omission must apply');
      check(saved.stops.some(stop => stop.required && stop.duration === 35), 'Pinned visit and duration must survive');
      mount('ru'); check(itinerary.element.querySelector('.itinerary-history').textContent.includes('Место 1'), 'History must survive language recreation');
      check(field('start').value === '11:00' && itinerary.context().returnTrip.point.latitude === oldPoint.latitude, 'Applied settings must survive reload');
      change(remaining.element.querySelector('.resume-time'), '14:30'); chooseCurrent(); run(); await wait(settled);
      check(!ready() && remaining.element.textContent.includes('К началу этого события'), 'Missed fixed event must block applying with explanation');
      active('Concert').querySelector('.complete-stop').click(); run(); await wait(settled);
      check(!ready() && remaining.element.textContent.includes('Пауза не помещается'), 'Expired meal must not disappear silently');
      active('Кафе').querySelector('.complete-stop').click(); auto.controls.querySelector('.enable-pause').click();
      run(); await wait(ready); check(!remaining.element.querySelector('.auto-plan-stops').textContent.includes('Кафе'), 'Completed meal must not be scheduled again');
      delay = true; release = undefined; run(); await wait(() => Boolean(release));
      const releaseOld = release; delay = false; active('Место 3').querySelector('.complete-stop').click(); releaseOld();
      await new Promise(resolve => setTimeout(resolve, 80)); check(!ready() && settled(), 'Late work cannot restore a proposal after completion changes');
      run(); await wait(ready); remaining.element.querySelector('.preview-remaining').click();
      check(draft.stops.length === 2 && draft.stops[0].type === 'origin' && draft.stops[1].type === 'return', 'A finished day still needs its checked return route');
      remaining.element.querySelector('.apply-remaining').click();
      check(itinerary.context().stops.length === 4 && itinerary.context().stops.every(stop => stop.completed), 'Return-only apply must preserve all four history records');
      await wait(() => itinerary.controls.returnTrip.querySelector('.return-trip-status').dataset.state === 'fits');
      walkingFailed = true; run(); await wait(settled);
      check(!ready() && remaining.element.textContent.includes('не удалось подтвердить'), 'Failed return routing must not become an applicable empty plan');
      walkingFailed = false;
      timeline.setDay('2026-11-29'); check(!itinerary.context().stops.length, 'Completed history must be isolated by date');
      timeline.setDay(day); check(itinerary.context().stops.every(stop => stop.completed), 'Returning to the day must restore history');
      auto.controls.querySelector('.generate-day').click(); await wait(() => !auto.element.querySelector('.itinerary-actions').hidden);
      check(!auto.element.querySelector('.auto-plan-stops').textContent.includes('Место 1') && !auto.element.querySelector('.auto-plan-stops').textContent.includes('Место 3'), 'New automatic suggestions must exclude completed places');
      auto.element.querySelector('.apply-auto-plan').click();
      check(itinerary.context().stops.filter(stop => stop.completed).length === 4, 'Normal auto-plan apply must preserve history');
      const blocked = { getItem() { throw Error('Blocked'); }, setItem() { throw Error('Blocked'); } };
      const temporaryCity = { ...city, id: 86005 };
      mount('en', blocked, temporaryCity); change(field('start'), '09:00'); change(field('end'), '16:00');
      itinerary.element.querySelector('.choose-origin').click(); picking.pick(oldPoint); itinerary.controls.returnTrip.querySelector('.enable-return').click();
      itinerary.button(places[0], 'place').click(); active('View 1').querySelector('.complete-stop').click();
      itinerary.button(places[2], 'place').click(); active('View 3').querySelector('.required-stop-toggle input').click();
      change(remaining.element.querySelector('.resume-time'), '11:00'); chooseCurrent(); run(); await wait(ready);
      remaining.element.querySelector('.apply-remaining').click();
      check(itinerary.element.textContent.includes('Could not save the plan'), 'Blocked writes must expose unsaved state');
      check(itinerary.context().origin.latitude === current.latitude && itinerary.context().returnTrip.point.latitude === oldPoint.latitude, 'Tab-local apply must keep consistent current and return points');
      mount('ru', blocked, temporaryCity);
      check(field('start').value === '11:00' && itinerary.context().stops.some(stop => stop.completed), 'Unsaved start and history must survive view recreation');
      check(itinerary.context().returnTrip.point.latitude === oldPoint.latitude, 'Unsaved original destination must survive view recreation');
      controller.abort(); return { ok: true };
    })()`);
    assert.equal(result.ok, true); assert.deepEqual(errors, []);
  });
