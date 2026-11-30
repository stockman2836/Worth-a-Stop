import { validPlaceReference } from './place-reference.mjs';

const osm = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/;
const reservations = ['required', 'recommended', 'yes', 'no'];

export function visitorInfoFromTags(tags, source, checkedAt = null) {
  if (!osm.test(source) || !tags || typeof tags !== 'object') return null;
  const fee = ['yes', 'no'].includes(tags.fee) ? tags.fee : undefined;
  const reservation = reservations.includes(tags.reservation) ? tags.reservation : undefined;
  if (!fee && !reservation) return null;
  return { source, checkedAt, ...(fee && { fee }), ...(reservation && { reservation }) };
}

export function validVisitorInfo(value, source) {
  return Boolean(value && osm.test(source) && value.source === source &&
    (value.checkedAt === null || Number.isFinite(value.checkedAt) && value.checkedAt >= 0 && value.checkedAt <= Date.now()) &&
    (value.fee === undefined || ['yes', 'no'].includes(value.fee)) &&
    (value.reservation === undefined || reservations.includes(value.reservation)) && Boolean(value.fee || value.reservation));
}

export function placeKnowledge(place, language) {
  const result = [];
  if (validPlaceReference(place.reference, place.wikidata)) {
    const descriptions = place.reference.descriptions ?? {};
    const sourceLanguage = descriptions[language] ? language : language === 'ru' && descriptions.en ? 'en' : null;
    if (sourceLanguage) result.push({ kind: 'description', text: descriptions[sourceLanguage], language: sourceLanguage,
      source: place.reference.url, publisher: 'Wikidata', checkedAt: place.reference.checkedAt });
  }
  if (validVisitorInfo(place.visitorInfo, place.url)) {
    const info = place.visitorInfo;
    const fee = language === 'ru' ? { yes: 'В карте указан платный вход.', no: 'В карте указан бесплатный вход.' } :
      { yes: 'The map records an admission fee.', no: 'The map records free admission.' };
    const reservation = language === 'ru' ? { required: 'В карте указано обязательное бронирование.', recommended: 'В карте рекомендуется бронирование.',
      yes: 'В карте указана возможность бронирования.', no: 'В карте бронирование не предусмотрено.' } :
      { required: 'The map records a reservation requirement.', recommended: 'The map recommends reserving.',
        yes: 'The map records a reservation option.', no: 'The map records no reservation option.' };
    for (const text of [fee[info.fee], reservation[info.reservation]].filter(Boolean)) result.push({ kind: 'visitor', text, language,
      source: info.source, publisher: 'OpenStreetMap', checkedAt: info.checkedAt });
  }
  return result;
}
