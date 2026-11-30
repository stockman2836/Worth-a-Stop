import { validSourceUrl } from './stop-verification.mjs';

const plainText = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
export const ticketOfferFields = ['category', 'validFrom', 'validThrough', 'priceValidUntil', 'availabilityStarts', 'availabilityEnds', 'availability', 'valueAddedTaxIncluded'];
export const ticketAvailability = ['InStock', 'SoldOut', 'OutOfStock', 'LimitedAvailability', 'PreOrder', 'PreSale', 'Discontinued', 'InStoreOnly', 'OnlineOnly', 'BackOrder', 'Reserved'];
export function validTicketDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))?)?$/.test(value)) return false;
  const day = value.slice(0, 10), date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
export function validTicketOffer(offer, source) {
  return Boolean(offer && offer.place === source && plainText(offer.name, 160) && offer.name.trim() &&
    typeof offer.price === 'string' && /^\d{1,9}(?:\.\d{1,4})?$/.test(offer.price) && /^[A-Z]{3}$/.test(offer.currency) &&
    plainText(offer.description, 400) && validSourceUrl(offer.url) &&
    typeof offer.language === 'string' && /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(offer.language) &&
    Array.isArray(offer.conditions) && offer.conditions.length <= ticketOfferFields.length &&
    new Set(offer.conditions.map(condition => condition?.field)).size === offer.conditions.length &&
    offer.conditions.every(condition => condition && ticketOfferFields.includes(condition.field) && plainText(condition.value, 400) && condition.value.trim() &&
      (condition.field === 'category' || condition.field === 'availability' && ticketAvailability.includes(condition.value) ||
       condition.field === 'valueAddedTaxIncluded' && ['true', 'false'].includes(condition.value) ||
       !['category', 'availability', 'valueAddedTaxIncluded'].includes(condition.field) && validTicketDate(condition.value))));
}
export function validTicketTable(table) {
  return Boolean(table && plainText(table.title, 200) && table.title.trim() &&
    Array.isArray(table.headers) && table.headers.length >= 2 && table.headers.length <= 6 && table.headers.every(value => plainText(value, 160)) &&
    Array.isArray(table.rows) && table.rows.length > 0 && table.rows.length <= 24 && table.rows.every(row =>
      Array.isArray(row) && row.length === table.headers.length && row.every(value => plainText(value, 160)) && row[0].trim()) &&
    Array.isArray(table.notes) && table.notes.length <= 8 && table.notes.every(value => plainText(value, 400) && value.trim()) &&
    JSON.stringify([table.title, table.headers, table.rows, table.notes]).length <= 6000 &&
    typeof table.language === 'string' && /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(table.language) && validSourceUrl(table.url));
}

export function visitorWebsite(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    url.hash = '';
    return validSourceUrl(url.href) ? url.href : null;
  } catch { return null; }
}

export function validTicketReferral(referral, website, destination) {
  return Boolean(referral && validSourceUrl(website) && validSourceUrl(referral.from) && validSourceUrl(referral.to) && validSourceUrl(destination) &&
    visitorWebsite(referral.to) === referral.to &&
    new URL(referral.from).origin === new URL(website).origin && new URL(referral.to).origin !== new URL(website).origin &&
    new URL(destination).origin === new URL(referral.to).origin);
}

export function validOfficialVisitorInfo(value, source) {
  return Boolean(value && /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/.test(source) && value.source === source &&
    typeof value.website === 'string' && visitorWebsite(value.website) === value.website && ['checked', 'incomplete'].includes(value.state) &&
    Number.isFinite(value.checkedAt) && value.checkedAt >= 0 && value.checkedAt <= Date.now() &&
    Array.isArray(value.facts) && value.facts.length <= 3 && value.facts.every(fact =>
      fact && typeof fact.text === 'string' && fact.text.trim() && fact.text.length <= 280 && !/[\u0000-\u001f\u007f]/.test(fact.text) &&
      typeof fact.language === 'string' && /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(fact.language) &&
      validSourceUrl(fact.url) && new URL(fact.url).origin === new URL(value.website).origin) &&
    (value.ticketTables === undefined || Array.isArray(value.ticketTables) && value.ticketTables.length <= 2 &&
      value.ticketTables.every(table => validTicketTable(table) && new URL(table.url).origin === new URL(value.website).origin)) &&
    (value.ticketOffers === undefined || Array.isArray(value.ticketOffers) && value.ticketOffers.length <= 6 &&
      value.ticketOffers.every(offer => validTicketOffer(offer, source) && (offer.referral === undefined ?
        new URL(offer.url).origin === new URL(value.website).origin : validTicketReferral(offer.referral, value.website, offer.url)))));
}
