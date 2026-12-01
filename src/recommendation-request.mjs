import { shortlistPlaces, normalizeInterests } from './travel-interests.mjs';
import { placeName } from './place-name.mjs';
import { localInstant } from './opening-hours.mjs';
import { itineraryStop } from './itinerary.mjs';
import { paces } from './auto-plan.mjs';
import { validPlaceReference } from './place-reference.mjs';
import { validVisitorInfo } from './place-knowledge-data.mjs';
import { validOfficialVisitorInfo, visitorQuoteText } from './official-visitor-data.mjs';

export function recommendationRequest(city, context, candidates, { language, pace, interests }) {
  const chosen = shortlistPlaces(candidates.places, interests, context.origin), urls = new Set(chosen.map(item => item.url));
  for (const place of candidates.places) {
    if (chosen.length >= 24) break;
    if (!urls.has(place.url)) { chosen.push(place); urls.add(place.url); }
  }
  const start = localInstant(context.day, context.startTime, city.timezone), end = localInstant(context.day, context.endTime, city.timezone);
  const events = candidates.events.filter(item => Number.isFinite(item.start) && Number.isFinite(item.end) &&
    item.end > item.start && item.start >= start && item.end <= end && ![3, 4, 5, 6].includes(item.status)).slice(0, 8);
  const record = item => ({ title: placeName(item, language).slice(0, 160), url: item.url, category: String(item.category || '').slice(0, 60),
    ...(item.location ? { location: item.location } : { latitude: item.latitude, longitude: item.longitude }),
    hours: typeof item.hours === 'string' ? item.hours.slice(0, 2000) : null,
    start: item.start ?? null, end: item.end ?? null, status: item.status ?? null, ...(item.verification && { verification: item.verification }),
    ...(validPlaceReference(item.reference, item.wikidata) && { wikidata: item.wikidata, reference: {
      url: item.reference.url, wikipediaLanguages: item.reference.wikipediaLanguages, checkedAt: item.reference.checkedAt,
      ...(item.reference.descriptions && { descriptions: item.reference.descriptions }),
    } }),
    ...(validVisitorInfo(item.visitorInfo, item.url) && { visitorInfo: item.visitorInfo }),
    ...(validOfficialVisitorInfo(item.officialInfo, item.url) && { officialInfo: {
      source: item.officialInfo.source, website: item.officialInfo.website, state: item.officialInfo.state,
      checkedAt: item.officialInfo.checkedAt, facts: item.officialInfo.facts.filter(fact => fact.place === item.url && visitorQuoteText(fact).length <= 280).slice(0, 1),
    } }) });
  return { city: { id: city.id, name: city.name, timezone: city.timezone, latitude: city.latitude, longitude: city.longitude },
    day: context.day, startTime: context.startTime, endTime: context.endTime, origin: context.origin,
    language, pace, interests: normalizeInterests(interests), places: chosen.map(record), events: events.map(record) };
}

export function validRecommendationRequest(input) {
  if (!input || typeof input.city?.name !== 'string' || input.city.name.length > 200 || !['ru', 'en'].includes(input.language) ||
      !Object.hasOwn(paces, input.pace) || !Array.isArray(input.interests) || input.interests.length > 5 ||
      !Array.isArray(input.places) || input.places.length > 24 || !Array.isArray(input.events) || input.events.length > 8 ||
      Object.keys(input).some(key => !['city', 'day', 'startTime', 'endTime', 'origin', 'language', 'pace', 'interests', 'places', 'events'].includes(key))) return false;
  const start = localInstant(input.day, input.startTime, input.city.timezone), end = localInstant(input.day, input.endTime, input.city.timezone);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return false;
  try {
    for (const [items, type] of [[input.places, 'place'], [input.events, 'event']]) for (const item of items) {
      if (typeof item.title !== 'string' || item.title.length > 160 || typeof item.url !== 'string' || item.url.length > 2048 ||
          item.hours !== null && (typeof item.hours !== 'string' || item.hours.length > 2000) ||
          item.officialInfo !== undefined && !validOfficialVisitorInfo(item.officialInfo, item.url) ||
          item.reference !== undefined && !validPlaceReference(item.reference, item.wikidata) ||
          item.visitorInfo !== undefined && !validVisitorInfo(item.visitorInfo, item.url)) return false;
      itineraryStop(item, type);
    }
    return true;
  } catch { return false; }
}
