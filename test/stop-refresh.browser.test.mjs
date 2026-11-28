import test from 'node:test';
import assert from 'node:assert/strict';
import { browserHarness } from '../test-support/browser.mjs';

test('source updates are reviewed before saving, show schedule impact, preserve history and block cancelled commitments',
  { skip: !process.env.CHROME_BIN, timeout: 30000 }, async t => {
    const { evaluate, errors } = await browserHarness(t);
    const result = await evaluate(`(async () => {
      const { itineraryPanel } = await import('/itinerary-panel.mjs');
      const { stopRefreshPanel } = await import('/stop-refresh-panel.mjs');
      const { remainingDayPanel } = await import('/remaining-day-panel.mjs');
      const { plannedPause } = await import('/planned-pause.mjs');
      const { localInstant } = await import('/opening-hours.mjs');
      const city = { id: 88002, name: 'Town', latitude: 47.5, longitude: 19, timezone: 'Europe/Budapest' }, day = '2026-11-28';
      const at = time => localInstant(day, time, city.timezone), point = { latitude: 47.5, longitude: 19 };
      const place = id => ({ name: 'Place ' + id, names: { ru: 'Место ' + id }, hours: '24/7', latitude: 47.5, longitude: 19 + id / 1000, url: 'https://www.openstreetmap.org/node/' + id });
      const session = { title: 'Concert', url: 'https://events.example/concert', start: at('12:30'), end: at('13:00'), location: point };
      const venue = { ...place(2), name: 'Cafe', category: 'cafe' };
      const meal = plannedPause({ kind: 'meal', start: at('13:00'), end: at('14:00'), duration: 30 }, { latitude: venue.latitude, longitude: venue.longitude }, venue);
      let mode = 'changed', delay = false, release, lastItems = [], controller, itinerary, refresh, remaining, picking;
      const stamp = Date.now() - 1000;
      window.fetch = async (input, options) => {
        const url = String(input);
        if (url === '/api/stop-refresh') {
          lastItems = JSON.parse(options.body).items;
          if (delay) await new Promise(resolve => { release = resolve; });
          return Response.json({ checks: lastItems.map(item => ({ key: item.key, url: item.url, checkedAt: stamp,
            ...(mode === 'unavailable' ? { state: 'unavailable' } : item.type === 'osm' ? { state: 'checked', availability: 'available',
              hours: item.url.endsWith('/1') ? '10:00-11:00' : '12:00-13:15' } : { state: 'checked', availability: mode === 'cancelled' ? 'cancelled' : 'available', start: at('13:30'), end: at('14:00') }) })) });
        }
        if (url.startsWith('/api/walking?')) {
          const p = new URL(url, location.origin).searchParams;
          return Response.json({ status: 'ok', duration: 300, distance: 400, geometry: { type: 'LineString', coordinates: [[+p.get('fromLon'), +p.get('fromLat')], [+p.get('toLon'), +p.get('toLat')]] } });
        }
        return Response.json([]);
      };
      const check = (value, message) => { if (!value) throw Error(message); };
      const wait = async predicate => { for (let i = 0; i < 250; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw Error('Source refresh did not settle'); };
      const change = (input, value) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); };
      function mount(language = 'en') {
        controller?.abort(); controller = new AbortController(); let currentDay = day; const listeners = [];
        const timeline = { getDay: () => currentDay, setDay: value => { currentDay = value; for (const listener of listeners) listener(value); }, onDayChange: listener => listeners.push(listener),
          setOrigin() {}, setDestination() {}, cancelStartSelection() {}, clearAlternative() {}, setRoute() {}, showRoute() {}, clearDraft() {}, showDraft() {}, pickStart: select => { picking = select; } };
        itinerary = itineraryPanel(city, language, timeline, localStorage, controller.signal);
        refresh = stopRefreshPanel(city, language, itinerary, controller.signal);
        remaining = remainingDayPanel(city, language, itinerary, timeline, controller.signal, () => ({ pace: 'balanced', interests: [], pause: null }));
        document.body.replaceChildren(...Object.values(itinerary.controls), refresh.element, remaining.element, itinerary.element);
        refresh.element.open = remaining.element.open = true;
      }
      const field = kind => itinerary.controls[kind].querySelector('input');
      const active = title => [...itinerary.element.querySelectorAll('.itinerary-stops > li')].find(item => item.querySelector('a').textContent === title);
      const run = () => refresh.element.querySelector('.check-stop-sources').click();
      const ready = () => !refresh.element.querySelector('.apply-stop-refresh').hidden;
      mount(); change(field('start'), '11:00'); change(field('end'), '14:00');
      itinerary.button(place(1), 'place').click(); active('Place 1').querySelector('.required-stop-toggle input').click();
      change(active('Place 1').querySelector('input[type=number]'), '30');
      itinerary.button(session, 'event').click(); itinerary.button(meal, 'pause').click(); itinerary.button(place(3), 'place').click();
      active('Place 3').querySelector('.complete-stop').click();
      await wait(() => !itinerary.element.querySelector('.stop-timing[data-reason=walking-leg]'));
      const original = JSON.stringify(itinerary.context()), history = JSON.stringify(itinerary.context().stops.find(stop => stop.completed));
      run(); await wait(ready);
      check(lastItems.length === 3 && !lastItems.some(item => item.url.endsWith('/3')), 'Refresh must skip completed history and fetch selected records only');
      check(JSON.stringify(itinerary.context()) === original, 'Checking must not apply source data');
      check(refresh.element.textContent.includes('10:00-11:00') && refresh.element.textContent.includes('12:00-13:15'), 'Preview must compare updated place and cafe hours');
      check(refresh.element.querySelector('.refresh-impact').textContent.includes('exceeds its finish'), 'New finish conflict must appear before saving');
      refresh.element.querySelector('.apply-stop-refresh').click();
      const saved = itinerary.context().stops;
      check(saved.find(stop => stop.required).hours === '10:00-11:00' && saved.find(stop => stop.required).duration === 30, 'Applying must preserve pin and duration');
      check(saved.find(stop => stop.type === 'event').start === at('13:30'), 'Rescheduled event time and identity must update');
      check(saved.find(stop => stop.mealVenue).mealVenue.hours === '12:00-13:15', 'Selected meal source hours must persist');
      check(JSON.stringify(saved.find(stop => stop.completed)) === history, 'History must be untouched');
      mode = 'cancelled'; run(); await wait(ready); check(refresh.element.textContent.includes('Event cancelled'), 'Cancellation must be reviewed explicitly');
      refresh.element.querySelector('.apply-stop-refresh').click();
      change(remaining.element.querySelector('.resume-time'), '11:00'); remaining.element.querySelector('.pick-resume').click(); picking(point);
      remaining.element.querySelector('.replan-remaining').click();
      await wait(() => !remaining.element.querySelector('.replan-remaining').disabled);
      check(remaining.element.querySelector('.remaining-preview').hidden && remaining.element.textContent.includes('reports a cancellation'), 'Cancelled commitment must block route application');
      mount('ru'); check(itinerary.element.textContent.includes('Событие отменено'), 'Status and source time must survive RU reload');
      const confirmedAt = itinerary.context().stops.find(stop => stop.type === 'event').verification.confirmedAt;
      mode = 'unavailable'; run(); await wait(ready);
      check(refresh.element.textContent.includes('прежние данные сохранены'), 'Unavailable sources must be explicit');
      check(refresh.element.querySelector('.check-stop-sources').disabled, 'Failures must throttle repeated checks');
      refresh.element.querySelector('.apply-stop-refresh').click();
      const old = itinerary.context().stops.find(stop => stop.type === 'event');
      check(old.verification.confirmedAt === confirmedAt && old.verification.availability === 'cancelled', 'Failed rechecks must retain last confirmation and cancellation');
      mount('ru'); mode = 'changed'; delay = true; release = undefined; run(); await wait(() => Boolean(release));
      change(field('start'), '11:01'); delay = false; release(); await new Promise(resolve => setTimeout(resolve, 80));
      check(!ready() && refresh.element.querySelectorAll('.stop-refresh-results li').length === 0, 'Late results must not restore stale review');
      run(); await wait(ready);
      delay = true; release = undefined; run(); await wait(() => Boolean(release)); controller.abort(); delay = false; release();
      await new Promise(resolve => setTimeout(resolve, 50)); check(!ready(), 'Closed view must discard pending source checks');
      return { ok: true };
    })()`);
    assert.equal(result.ok, true); assert.deepEqual(errors, []);
  });
