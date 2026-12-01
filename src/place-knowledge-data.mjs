import { validPlaceReference } from './place-reference.mjs';
import { validOfficialVisitorInfo } from './official-visitor-data.mjs';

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
  if (validOfficialVisitorInfo(place.officialInfo, place.url)) {
    const info = place.officialInfo;
    const publisher = language === 'ru' ? 'Сайт из OSM' : 'Website listed in OSM';
    for (const table of info.ticketTables ?? []) result.push({ kind: 'ticket-table', table, language: table.language, general: table.place !== place.url,
      source: table.url, publisher, checkedAt: info.checkedAt });
    const labels = language === 'ru' ? { price: 'Цена', category: 'Категория', validFrom: 'Начало действия предложения', validThrough: 'Окончание действия предложения',
      priceValidUntil: 'Цена действует до (по публикации)', availabilityStarts: 'Начало доступности предложения', availabilityEnds: 'Окончание доступности предложения',
      availability: 'Доступность по публикации', valueAddedTaxIncluded: 'Налог включён (по публикации)' } :
      { price: 'Price', category: 'Category', validFrom: 'Offer valid from', validThrough: 'Offer valid through', priceValidUntil: 'Price valid until',
        availabilityStarts: 'Offer availability starts', availabilityEnds: 'Offer availability ends', availability: 'Published availability', valueAddedTaxIncluded: 'Tax included (as published)' };
    const stock = language === 'ru' ? { InStock: 'В наличии', SoldOut: 'Распродано', OutOfStock: 'Нет в наличии', LimitedAvailability: 'Ограниченная доступность',
      PreOrder: 'Предзаказ', PreSale: 'Предварительная продажа', Discontinued: 'Продажа прекращена', InStoreOnly: 'Только на месте', OnlineOnly: 'Только онлайн', BackOrder: 'Заказ с ожиданием', Reserved: 'Зарезервировано' } :
      { InStock: 'In stock', SoldOut: 'Sold out', OutOfStock: 'Out of stock', LimitedAvailability: 'Limited availability', PreOrder: 'Pre-order', PreSale: 'Pre-sale',
        Discontinued: 'Discontinued', InStoreOnly: 'In store only', OnlineOnly: 'Online only', BackOrder: 'Back order', Reserved: 'Reserved' };
    const conditionText = condition => condition.field === 'availability' ? stock[condition.value] ?? condition.value : condition.field === 'valueAddedTaxIncluded' ?
      (condition.value === 'true' ? language === 'ru' ? 'Да' : 'Yes' : language === 'ru' ? 'Нет' : 'No') : condition.value;
    for (const offer of info.ticketOffers ?? []) result.push({ kind: 'ticket-table', labelsLanguage: language,
      valueLanguages: [offer.language, ...offer.conditions.map(condition => ['availability', 'valueAddedTaxIncluded'].includes(condition.field) ? language : offer.language)],
      table: { title: offer.name, headers: language === 'ru' ? ['Параметр', 'По публикации'] : ['Field', 'As published'],
        rows: [[labels.price, offer.price + ' ' + offer.currency], ...offer.conditions.map(condition => [labels[condition.field], conditionText(condition)])],
        notes: offer.description ? [offer.description] : [] },
      language: offer.language, source: offer.url,
      publisher: offer.referral ? (language === 'ru' ? 'Билетный сервис' : 'Ticket provider') + ' · ' + new URL(offer.url).hostname : publisher,
      ...(offer.referral && { referral: offer.referral }), checkedAt: info.checkedAt });
    for (const fact of info.facts) result.push({ kind: 'official', text: `«${fact.text}»`, ...(fact.context && { context: [...fact.context] }), language: fact.language, general: fact.place !== place.url,
      source: fact.url, publisher, checkedAt: info.checkedAt });
    const partial = info.state === 'incomplete' ? language === 'ru' ? 'Проверка сайта неполная. ' : 'Website check is incomplete. ' : '';
    const explanation = info.ticketOffers?.length ? language === 'ru' ?
      'Цены и условия билетов опубликованы на сайте. Применимость сроков и доступности к дате поездки не подтверждена.' :
      'Ticket prices and conditions are published on the website. Applicability of dates and availability to your trip is unconfirmed.' : info.ticketTables?.length ? language === 'ru' ?
      'Показаны отдельные опубликованные таблицы тарифов на языке источника. Полные условия — по ссылке.' :
      'Selected ticket tables are shown in their published language. Follow the source link for the full conditions.' :
      language === 'ru' ? (info.facts.length ? 'Условия цитируются на языке публикации.' : 'В прочитанных страницах не найдены поддерживаемые сведения о билетах и бронировании.') :
      (info.facts.length ? 'Conditions are quoted in their published language.' : 'No supported ticket or booking information found in the pages read.');
    result.push({ kind: 'official-status', text: partial + explanation,
      language, source: info.website, publisher, checkedAt: info.checkedAt });
  }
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
