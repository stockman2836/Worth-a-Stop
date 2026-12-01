import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { officialCalendars } from '../src/official-calendars.mjs';
import { officialEvents } from '../src/official-events.mjs';
import { validCalendarDay } from '../src/calendar-navigation.mjs';
import { createPlaceSearch } from '../src/place-search.mjs';
import { createPlaceCache } from '../src/place-cache.mjs';
import { fileURLToPath } from 'node:url';
import { createWalkingRouter } from '../src/walking-router.mjs';
import { createNameTranslator } from '../src/name-translator.mjs';
import { createMealSearch, createPauseVenueSearch } from '../src/meal-search.mjs';
import { createStopRefresh, validRefreshRequest } from '../src/stop-refresh-source.mjs';
import { createRecommendationService } from '../src/recommendation-service.mjs';
import { validRecommendationRequest } from '../src/recommendation-request.mjs';
import { createLocalModelRuntime } from '../src/local-model-runtime.mjs';
import { selectTicketFragments } from '../src/ticket-fragment-model.mjs';

const assets = new Map([
  ['/place-knowledge.mjs', ['../web/place-knowledge.mjs', 'text/javascript']],
  ['/place-knowledge-data.mjs', ['../src/place-knowledge-data.mjs', 'text/javascript']],
  ['/visit-tip.mjs', ['../web/visit-tip.mjs', 'text/javascript']],
  ['/visit-preferences.mjs', ['../src/visit-preferences.mjs', 'text/javascript']],
  ['/planning-recommendations.mjs', ['../web/planning-recommendations.mjs', 'text/javascript']],
  ['/recommendation-request.mjs', ['../src/recommendation-request.mjs', 'text/javascript']],
  ['/stop-verification.mjs', ['../src/stop-verification.mjs', 'text/javascript']],
  ['/stop-refresh.mjs', ['../src/stop-refresh.mjs', 'text/javascript']],
  ['/official-visitor-data.mjs', ['../src/official-visitor-data.mjs', 'text/javascript']],
  ['/stop-refresh-panel.mjs', ['../web/stop-refresh-panel.mjs', 'text/javascript']],
  ['/ticket-diagnostics.mjs', ['../web/ticket-diagnostics.mjs', 'text/javascript']],
  ['/remaining-alternatives.mjs', ['../src/remaining-alternatives.mjs', 'text/javascript']],
  ['/remaining-alternatives-panel.mjs', ['../web/remaining-alternatives-panel.mjs', 'text/javascript']],
  ['/remaining-day.mjs', ['../src/remaining-day.mjs', 'text/javascript']],
  ['/remaining-day-panel.mjs', ['../web/remaining-day-panel.mjs', 'text/javascript']],
  ['/required-plan.mjs', ['../src/required-plan.mjs', 'text/javascript']],
  ['/meal-options-panel.mjs', ['../web/meal-options-panel.mjs', 'text/javascript']],
  ['/meal-options.mjs', ['../src/meal-options.mjs', 'text/javascript']],
  ['/meal-venue.mjs', ['../src/meal-venue.mjs', 'text/javascript']],
  ['/pause-controls.mjs', ['../web/pause-controls.mjs', 'text/javascript']],
  ['/planned-pause.mjs', ['../src/planned-pause.mjs', 'text/javascript']],
  ['/return-trip-panel.mjs', ['../web/return-trip-panel.mjs', 'text/javascript']],
  ['/return-trip.mjs', ['../src/return-trip.mjs', 'text/javascript']],
  ['/diagnostics.mjs', ['../web/diagnostics.mjs', 'text/javascript']],
  ['/search-area.mjs', ['../src/search-area.mjs', 'text/javascript']],
  ['/name-translations.mjs', ['../web/name-translations.mjs', 'text/javascript']],
  ['/name-translation.mjs', ['../src/name-translation.mjs', 'text/javascript']],
  ['/travel-interests.mjs', ['../src/travel-interests.mjs', 'text/javascript']],
  ['/place-name.mjs', ['../src/place-name.mjs', 'text/javascript']],
  ['/basemap.mjs', ['../web/basemap.mjs', 'text/javascript']],
  ['/map-style.mjs', ['../src/map-style.mjs', 'text/javascript']],
  ['/maplibre-gl.mjs', ['../node_modules/maplibre-gl/dist/maplibre-gl.mjs', 'text/javascript']],
  ['/maplibre-gl.mjs.map', ['../node_modules/maplibre-gl/dist/maplibre-gl.mjs.map', 'application/json']],
  ['/maplibre-gl-shared.mjs', ['../node_modules/maplibre-gl/dist/maplibre-gl-shared.mjs', 'text/javascript']],
  ['/maplibre-gl-worker.mjs', ['../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'text/javascript']],
  ['/maplibre-gl-worker.mjs.map', ['../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs.map', 'application/json']],
  ['/maplibre-gl.css', ['../node_modules/maplibre-gl/dist/maplibre-gl.css', 'text/css']],
  ['/maplibre-gl.LICENSE.txt', ['../node_modules/maplibre-gl/LICENSE.txt', 'text/plain']],
  ['/leaflet-maplibre-gl.LICENSE.txt', ['../node_modules/@maplibre/maplibre-gl-leaflet/LICENSE', 'text/plain']],
  ['/leaflet-maplibre-gl.mjs', ['../node_modules/@maplibre/maplibre-gl-leaflet/dist/leaflet-maplibre-gl.mjs', 'text/javascript']],
  ['/maplibre-layer.mjs', ['../web/maplibre-layer.mjs', 'text/javascript']],
  ['/place-reference.mjs', ['../src/place-reference.mjs', 'text/javascript']],
  ['/place-reference-view.mjs', ['../web/place-reference-view.mjs', 'text/javascript']],
  ['/territory.mjs', ['../src/territory.mjs', 'text/javascript']],
  ['/', ['../web/index.html', 'text/html']],
  ['/site.css', ['../web/site.css', 'text/css']],
  ['/appearance.js', ['../web/appearance.js', 'text/javascript']],
  ['/icons.mjs', ['../web/icons.mjs', 'text/javascript']],
  ['/map-symbols.mjs', ['../web/map-symbols.mjs', 'text/javascript']],
  ['/discovery-index.mjs', ['../src/discovery-index.mjs', 'text/javascript']],
  ['/discovery-visibility.mjs', ['../src/discovery-visibility.mjs', 'text/javascript']],
  ['/supercluster.mjs', ['../node_modules/supercluster/index.js', 'text/javascript']],
  ['/kdbush.mjs', ['../node_modules/kdbush/index.js', 'text/javascript']],
  ['/supercluster.LICENSE.txt', ['../node_modules/supercluster/LICENSE', 'text/plain']],
  ['/kdbush.LICENSE.txt', ['../node_modules/kdbush/LICENSE', 'text/plain']],
  ['/icons.svg', ['../web/icons.svg', 'image/svg+xml']],
  ['/icons.LICENSE.txt', ['../web/icons.LICENSE.txt', 'text/plain']],
  ['/site.mjs', ['../web/site.mjs', 'text/javascript']],
  ['/calendar-panel.mjs', ['../web/calendar-panel.mjs', 'text/javascript']],
  ['/day-panel.mjs', ['../web/day-panel.mjs', 'text/javascript']],
  ['/places-panel.mjs', ['../web/places-panel.mjs', 'text/javascript']],
  ['/place-list.mjs', ['../web/place-list.mjs', 'text/javascript']],
  ['/itinerary-panel.mjs', ['../web/itinerary-panel.mjs', 'text/javascript']],
  ['/itinerary.mjs', ['../src/itinerary.mjs', 'text/javascript']],
  ['/walking-legs.mjs', ['../src/walking-legs.mjs', 'text/javascript']],
  ['/walking-panel.mjs', ['../web/walking-panel.mjs', 'text/javascript']],
  ['/arrival-times.mjs', ['../src/arrival-times.mjs', 'text/javascript']],
  ['/trip-window.mjs', ['../src/trip-window.mjs', 'text/javascript']],
  ['/auto-plan.mjs', ['../src/auto-plan.mjs', 'text/javascript']],
  ['/plan-candidates.mjs', ['../src/plan-candidates.mjs', 'text/javascript']],
  ['/auto-plan-panel.mjs', ['../web/auto-plan-panel.mjs', 'text/javascript']],
  ['/city-workspace.mjs', ['../web/city-workspace.mjs', 'text/javascript']],
  ['/city-reset.mjs', ['../web/city-reset.mjs', 'text/javascript']],
  ['/city-plan-state.mjs', ['../src/city-plan-state.mjs', 'text/javascript']],
  ['/starting-point.mjs', ['../src/starting-point.mjs', 'text/javascript']],
  ['/alternatives.mjs', ['../src/alternatives.mjs', 'text/javascript']],
  ['/alternatives-panel.mjs', ['../web/alternatives-panel.mjs', 'text/javascript']],
  ['/stop-order.mjs', ['../src/stop-order.mjs', 'text/javascript']],
  ['/order-panel.mjs', ['../web/order-panel.mjs', 'text/javascript']],
  ['/alternatives.mjs', ['../src/alternatives.mjs', 'text/javascript']],
  ['/places-map.mjs', ['../web/places-map.mjs', 'text/javascript']],
  ['/opening-hours.mjs', ['../src/opening-hours.mjs', 'text/javascript']],
  ['/event-state.mjs', ['../src/event-state.mjs', 'text/javascript']],
  ['/opening-hours-lib.mjs', ['../node_modules/opening_hours/build/opening_hours.esm.mjs', 'text/javascript']],
  ['/suncalc.mjs', ['../node_modules/suncalc/index.js', 'text/javascript']],
  ['/saved-places.mjs', ['../src/saved-places.mjs', 'text/javascript']],
  ['/leaflet.mjs', ['../node_modules/leaflet/dist/leaflet-src.esm.js', 'text/javascript']],
  ['/leaflet.css', ['../node_modules/leaflet/dist/leaflet.css', 'text/css']],
  ['/day-agenda.mjs', ['../src/day-agenda.mjs', 'text/javascript']],
  ['/event-location.mjs', ['../src/event-location.mjs', 'text/javascript']],
  ['/cities.mjs', ['../src/cities.mjs', 'text/javascript']],
  ['/sources.mjs', ['../src/sources.mjs', 'text/javascript']],
  ['/guides.mjs', ['../src/guides.mjs', 'text/javascript']],
]);

const searchPlaces = createPlaceSearch({ diskCache: process.env.PLACE_CACHE_DIR === 'off' ? undefined :
  createPlaceCache(process.env.PLACE_CACHE_DIR || fileURLToPath(new URL('../.cache/places', import.meta.url))) });
const walkingRoute = createWalkingRouter();
const modelRuntime = createLocalModelRuntime({ enabled: process.env.LOCAL_AI_ENABLED !== '0',
  log: state => console.info('[Worth a Stop][planning]', state) });
const recommendations = createRecommendationService({ runtime: modelRuntime });
const refreshStops = createStopRefresh({ ...(process.env.LOCAL_AI_ENABLED !== '0' && { selectFragments: (input, options) => modelRuntime.run(
  modelOptions => selectTicketFragments(input, modelOptions), { ...options, timeoutMs: 1500 }) }) });
const searchMeals = createMealSearch({ cache: process.env.PLACE_CACHE_DIR === 'off' ? undefined :
  createPlaceCache(fileURLToPath(new URL('../.cache/meal-venues', import.meta.url)), { limit: 200 }) });
const searchRest = createPauseVenueSearch({ kind: 'rest', cache: process.env.PLACE_CACHE_DIR === 'off' ? undefined :
  createPlaceCache(fileURLToPath(new URL('../.cache/rest-venues', import.meta.url)), { limit: 200 }) });
const translateNames = createNameTranslator({ cache: process.env.PLACE_CACHE_DIR === 'off' ? undefined :
  createPlaceCache(fileURLToPath(new URL('../.cache/translations', import.meta.url)), { limit: 3000 }) });
const server = createServer(async (request, response) => {
  if (request.method === 'POST' && request.url === '/api/plan-recommendations') {
    if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json' ||
        request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) { response.writeHead(403).end(); return; }
    let input;
    try {
      let bytes = 0; const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length; if (bytes > 65536) { request.resume(); throw Error('Too large'); } chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!validRecommendationRequest(input)) throw Error('Invalid request');
    } catch { response.writeHead(400).end(); return; }
    const controller = new AbortController();
    response.once('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const result = await recommendations.select(input, { signal: controller.signal });
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    } catch {
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"status":"unavailable","selections":[]}');
    }
    return;
  }
  if (request.method === 'POST' && request.url === '/api/stop-refresh') {
    let input;
    try {
      let size = 0; const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) { size += chunk.length; if (size > 65536) { request.resume(); throw Error('Too large'); } chunks.push(chunk); }
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!validRefreshRequest(input)) throw Error('Invalid request');
    } catch { response.writeHead(400).end(); return; }
    const controller = new AbortController(); response.once('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const result = await refreshStops(input, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(55000)]) });
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    } catch {
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({
        checks: input.items.map(item => ({ key: item.key, url: item.url, state: 'unavailable', checkedAt: Date.now() })) }));
    }
    return;
  }
  if (request.method === 'GET' && /^\/api\/(meal|rest)-venues\?/.test(request.url)) {
    const params = new URL(request.url, 'http://localhost').searchParams;
    const point = { latitude: Number(params.get('lat')), longitude: Number(params.get('lon')) };
    if (!params.get('lat')?.trim() || !params.get('lon')?.trim() || !Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
        !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180) { response.writeHead(400).end(); return; }
    const controller = new AbortController();
    response.once('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const result = await (request.url.startsWith('/api/rest-') ? searchRest : searchMeals)(point, { signal: controller.signal });
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=900' }).end(JSON.stringify(result));
    } catch (error) {
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({
        status: 'unavailable', venues: [], retryAt: error.retryAt ?? Date.now() + 60000 }));
    }
    return;
  }
  if (request.method === 'POST' && request.url === '/api/name-translations') {
    let input;
    try {
      let bytes = 0; const chunks = [];
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length; if (bytes > 4096) { request.resume(); throw Error('Too large'); } chunks.push(chunk);
      }
      input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!['ru', 'en'].includes(input.target) || !Array.isArray(input.items) || !input.items.length || input.items.length > 4 ||
          input.items.some(item => !item || !['en', 'autodetect'].includes(item.source) || typeof item.text !== 'string' ||
            !item.text.trim() || item.text.length > 150 || /[\u0000-\u001f]/.test(item.text))) throw Error('Invalid names');
    } catch { response.writeHead(400).end(); return; }
    const controller = new AbortController();
    response.once('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const result = await translateNames(input.items, input.target, controller.signal);
      if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    } catch { if (!response.destroyed) response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"translations":[]}'); }
    return;
  }
  if (request.method === 'GET' && request.url.startsWith('/api/walking?')) {
    const params = new URLSearchParams(request.url.slice('/api/walking?'.length));
    const values = ['fromLat', 'fromLon', 'toLat', 'toLon'].map(key => params.get(key));
    if (values.some(value => !value?.trim()) || values.some((value, i) =>
      !Number.isFinite(Number(value)) || Math.abs(Number(value)) > (i % 2 === 0 ? 90 : 180))) {
      response.writeHead(400).end();
      return;
    }
    try {
      const [fromLat, fromLon, toLat, toLon] = values.map(Number);
      const route = await walkingRoute({ latitude: fromLat, longitude: fromLon }, { latitude: toLat, longitude: toLon });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=3600' }).end(JSON.stringify(route));
    } catch { response.writeHead(502).end(); }
    return;
  }
  if (request.method === 'GET' && request.url.startsWith('/api/places?')) {
    const params = new URLSearchParams(request.url.slice('/api/places?'.length));
    const latitude = Number(params.get('lat'));
    const longitude = Number(params.get('lon'));
    const scope = params.get('scope') ?? 'nearby';
    const id = Number(params.get('id'));
    const name = params.get('name')?.trim();
    if (!params.get('lat')?.trim() || !params.get('lon')?.trim() || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180 || !['city', 'nearby'].includes(scope) ||
        params.has('radius') && params.get('radius') !== '2' ||
        scope === 'city' && (!Number.isSafeInteger(id) || id < 1 || !name || name.length > 200)) {
      response.writeHead(400).end();
      return;
    }
    const controller = new AbortController();
    response.once('close', () => { if (!response.writableEnded) controller.abort(); });
    try {
      const places = await searchPlaces({ latitude, longitude, id, name }, { scope, signal: controller.signal });
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': places.incomplete ? 'no-store' : 'private, max-age=3600' }).end(JSON.stringify(places));
    } catch (error) {
      if (controller.signal.aborted || response.destroyed) return;
      const boundaryMissing = error.code === 'CITY_BOUNDARY_UNAVAILABLE';
      const expected = boundaryMissing || ['PLACE_SOURCE_UNAVAILABLE', 'PLACE_QUERY_TOO_LARGE'].includes(error.code) ||
        ['AbortError', 'TimeoutError'].includes(error.name);
      if (!expected) {
        console.error('Place discovery failed:', error);
        response.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ code: 'INTERNAL_ERROR' }));
        return;
      }
      const retryAt = error.retryAt ?? Date.now() + (boundaryMissing ? 300000 : 60000);
      response.writeHead(200, {
        'Content-Type': 'application/json', 'Cache-Control': 'no-store',
        'Retry-After': String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))),
      }).end(JSON.stringify({ status: boundaryMissing ? 'unsupported' : 'unavailable', retryAt,
        code: boundaryMissing ? error.code : 'PLACE_SOURCE_UNAVAILABLE' }));
    }
    return;
  }
  const lookup = /^\/api\/official-(calendars|events)\/([1-9]\d{0,9})$/.exec(request.url.split('?')[0]);
  if (lookup && request.method === 'GET') {
    try {
      const params = new URL(request.url, 'http://localhost').searchParams;
      const refresh = params.get('refresh') === '1';
      const day = params.get('date') ?? undefined;
      if (day !== undefined && !validCalendarDay(day)) { response.writeHead(400).end('Invalid calendar date'); return; }
      const data = lookup[1] === 'events' ? await officialEvents(lookup[2], { refresh, day }) : await officialCalendars(lookup[2], refresh ? {} : undefined);
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'private, max-age=600' }).end(JSON.stringify(data));
    } catch (error) {
      const retryAt = error.retryAt ?? Date.now() + 60000;
      response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
        'Retry-After': String(Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))),
      }).end(JSON.stringify({ status: 'unavailable', code: 'OFFICIAL_SOURCE_UNAVAILABLE', retryAt,
        ...(lookup[1] === 'events' && { events: [], sources: [], incomplete: true, unavailable: true }) }));
    }
    return;
  }
  const asset = assets.get(request.url.split('?')[0]);
  if (!asset) {
    response.writeHead(404).end();
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const [file, type] = asset;
  try {
    const body = await readFile(new URL(file, import.meta.url));
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }).end(body);
  } catch (error) {
    console.error(error.message);
    response.writeHead(500).end();
  }
});

server.listen(Number(process.env.PORT ?? 3000), '127.0.0.1', () => {
  console.log(`Worth a Stop: http://127.0.0.1:${server.address().port}`);
  recommendations.prewarm();
});
server.once('close', () => { recommendations.close();modelRuntime.close(); });
