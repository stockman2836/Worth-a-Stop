import test from 'node:test';
import assert from 'node:assert/strict';
import { enrichPlaceReferences } from '../src/place-references.mjs';
import { visitorInfoFromTags, placeKnowledge, validVisitorInfo } from '../src/place-knowledge-data.mjs';
import { itineraryStop, itineraryStore } from '../src/itinerary.mjs';
import { nearbyPlaces } from '../src/places.mjs';
import { createStopRefresh } from '../src/stop-refresh-source.mjs';
import { refreshSelectedStops } from '../src/stop-refresh.mjs';
import { recommendCandidates } from '../src/local-model.mjs';

const url = 'https://www.openstreetmap.org/node/31';
const place = { name: 'Gallery', names: {}, wikidata: 'Q31', category: 'gallery', latitude: 0, longitude: .001, km: .1, url, hours: '24/7' };
const reference = { url: 'https://www.wikidata.org/wiki/Q31', wikipediaLanguages: 10, checkedAt: 1000,
  descriptions: { ru: 'Художественная галерея в городе', en: 'Art gallery in a city' } };

test('exact-identity descriptions keep their language and retrieval date through caching and offline restoration', async () => {
  const cache = new Map();let calls = 0;
  const options = { now: () => 1000, queryCache: { get: async key => cache.get(key), set: async (key, value) => cache.set(key, value) },
    fetchResponse: async request => {
      calls++;assert(request.searchParams.get('props').includes('descriptions'));
      return Response.json({ entities: { Q31: { id: 'Q31', sitelinks: {}, descriptions: {
        ru: { language: 'ru', value: reference.descriptions.ru }, en: { language: 'en', value: reference.descriptions.en },
      } } } });
    } };
  const first = await enrichPlaceReferences({ places: [place] }, options);
  const cached = await enrichPlaceReferences({ places: [place] }, { ...options, now: () => 2000 });
  assert.equal(calls, 1);assert.equal(cached.places[0].reference.checkedAt, 1000);
  assert.equal(placeKnowledge(first.places[0], 'ru')[0].text, reference.descriptions.ru);
  const data = new Map(), storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
  itineraryStore(89106, storage).add('2030-06-10', itineraryStop(first.places[0], 'place'));
  const saved = itineraryStore(89106, storage).read('2030-06-10').stops[0];
  assert.equal(placeKnowledge(saved, 'en')[0].text, reference.descriptions.en);
});

test('missing and mismatched entities, languages and source links cannot manufacture a description', async () => {
  const result = await enrichPlaceReferences({ places: [place] }, { fetchResponse: async () => Response.json({ entities: {
    Q31: { id: 'Q999', sitelinks: {}, descriptions: { ru: { language: 'ru', value: 'Wrong entity' } } },
  } }) });
  assert.equal(placeKnowledge(result.places[0], 'ru').length, 0);
  const output = await enrichPlaceReferences({ places: [place] }, { fetchResponse: async () => Response.json({ entities: {
    Q31: { id: 'Q31', sitelinks: {}, descriptions: { ru: { language: 'en', value: 'Wrong language' }, en: { language: 'en', value: 'Published English' } } },
  } }) });
  const fallback = placeKnowledge(output.places[0], 'ru')[0];
  assert.equal(fallback.language, 'en');assert.equal(fallback.text, 'Published English');
  assert.deepEqual(placeKnowledge({ ...place, reference: { ...reference, url: 'https://www.wikidata.org/wiki/Q999' } }, 'en'), []);
});

test('OSM facts use explicit supported values, keep reservation possible distinct from required and record retrieval dates', async () => {
  assert.equal(visitorInfoFromTags({ fee: 'conditional', reservation: 'maybe' }, url), null);
  assert.equal(validVisitorInfo({ source: 'https://other.example', checkedAt: 0, fee: 'yes' }, url), false);
  assert.match(placeKnowledge({ url, visitorInfo: visitorInfoFromTags({ reservation: 'yes' }, url) }, 'ru')[0].text, /возможность/);
  assert.match(placeKnowledge({ url, visitorInfo: visitorInfoFromTags({ reservation: 'required' }, url) }, 'ru')[0].text, /обязательное/);
  const entries = new Map(), queryCache = { get: async key => entries.get(key), set: async (key, value) => entries.set(key, value) };
  const options = { queryCache, fetchResponse: async () => Response.json({ elements: [{ type: 'node', id: 31, lat: 0, lon: .001,
    tags: { name: 'Gallery', tourism: 'gallery', fee: 'yes', reservation: 'required' } }] }) };
  const first = await nearbyPlaces({ latitude: 0, longitude: 0 }, options);
  assert.equal(first[0].visitorInfo.fee, 'yes');assert(Number.isFinite(first[0].visitorInfo.checkedAt));
});

test('selected-source refresh reviews changed fees and removes unsupported facts only after a confirmed check', async () => {
  const old = { ...itineraryStop({ ...place, reference, visitorInfo: visitorInfoFromTags({ fee: 'yes' }, url, 1000) }, 'place'), duration: 30 };
  const source = createStopRefresh({ now: () => 2000, query: async () => [{ type: 'node', id: 31, tags: { opening_hours: '24/7', fee: 'no', reservation: 'required' } }] });
  const checked = await refreshSelectedStops([old], 'UTC', { now: () => 3000, fetchResponse: async (endpoint, options) => Response.json(await source(JSON.parse(options.body))) });
  assert.equal(checked.rows[0].changed, true);assert.equal(old.visitorInfo.fee, 'yes');
  const data = new Map(), storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }, store = itineraryStore(89107, storage);
  store.add('2030-06-10', old);
  store.refresh('2030-06-10', checked.stops, [old]);
  assert.equal(store.read('2030-06-10').stops[0].visitorInfo.fee, 'no');
  const removed = await refreshSelectedStops(checked.stops, 'UTC', { fetchResponse: async () => Response.json({ checks: [{ key: '0', url, state: 'checked', checkedAt: 4000, hours: '24/7', availability: 'available', visitorInfo: null }] }) });
  assert.equal(removed.stops[0].visitorInfo, undefined);
});

test('the model receives only identity-checked short source descriptions, and source text remains data', async () => {
  await recommendCandidates({ city: { name: 'Town', timezone: 'UTC' }, day: '2030-06-10', startTime: '09:00', endTime: '17:00', language: 'en',
    places: [{ ...place, reference }], events: [], interests: [] }, { fetchResponse: async (endpoint, options) => {
    const body = JSON.parse(options.body), candidate = JSON.parse(body.messages[1].content).candidates[0];
    assert.equal(candidate.description.text, reference.descriptions.en);
    assert.equal(candidate.description.source, reference.url);
    assert.equal(body.messages.length, 2);
    return Response.json({ done: true, message: { content: '{"selections":[]}' } });
  } });
});
