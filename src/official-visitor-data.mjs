import { validSourceUrl } from './stop-verification.mjs';

const plainText = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
export const visitorQuoteLimits = Object.freeze({ body: 2000, quote: 3000, count: 24, collection: 18000 });
export const visitorQuoteText = fact => [...(fact.context ?? []), fact.text].join(' ');
export function validVisitorQuoteText(fact) {
  return Boolean(fact && plainText(fact.text, visitorQuoteLimits.body) && fact.text.trim() &&
    (fact.context === undefined || Array.isArray(fact.context) && fact.context.length > 0 && fact.context.length <= 6 &&
      fact.context.every(value => plainText(value, 400) && value.trim())) &&
    visitorQuoteText(fact).length <= visitorQuoteLimits.quote);
}
export const ticketCheckReasons = ['unconfirmed-place', 'unconfirmed-ticket', 'unconfirmed-link', 'unsupported-price', 'unsupported-conditions', 'conflicting-conditions', 'invalid-values', 'not-admission', 'unlinked-origin'];
export function validTicketDiagnostics(value, source) {
  return Boolean(value && value.source === source && /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/.test(source) &&
    Number.isFinite(value.checkedAt) && value.checkedAt >= 0 && value.checkedAt <= Date.now() &&
    ['checked', 'no-website', 'osm-unavailable', 'not-started'].includes(value.state) &&
    (value.website === null || typeof value.website === 'string' && visitorWebsite(value.website) === value.website) &&
    typeof value.limited === 'boolean' && Array.isArray(value.pages) && value.pages.length <= 5 && value.pages.every(page =>
      page && validSourceUrl(page.url) && ['venue', 'provider'].includes(page.kind) && ['read', 'unavailable', 'blocked', 'deadline', 'not-read'].includes(page.state) &&
      Number.isFinite(page.checkedAt) && page.checkedAt >= 0 && page.checkedAt <= value.checkedAt &&
      (page.finalUrl === undefined || validSourceUrl(page.finalUrl) && new URL(page.finalUrl).origin === new URL(page.url).origin) &&
      value.website !== null && (page.kind === 'venue' ? new URL(page.url).origin === new URL(value.website).origin && page.referral === undefined :
        validTicketReferral(page.referral, value.website, page.url)) &&
      ['none', 'unusable', 'supported'].includes(page.schema) &&
      ['facts', 'tables', 'seen', 'linked', 'accepted'].every(field => Number.isInteger(page[field]) && page[field] >= 0 && page[field] <= 1000) &&
      page.facts <= visitorQuoteLimits.count && page.tables <= 2 && page.accepted <= 6 && page.accepted <= page.linked && page.linked <= page.seen &&
      Array.isArray(page.reasons) && page.reasons.length <= ticketCheckReasons.length && page.reasons.every(reason => ticketCheckReasons.includes(reason))));
}
export function ticketDiagnostics(value, source) {
  if (!validTicketDiagnostics(value, source)) return undefined;
  return { source, website: value.website, state: value.state, checkedAt: value.checkedAt, limited: value.limited,
    pages: value.pages.map(page => ({ url: page.url, kind: page.kind, state: page.state, checkedAt: page.checkedAt, schema: page.schema,
      facts: page.facts, tables: page.tables, seen: page.seen, linked: page.linked, accepted: page.accepted, reasons: [...page.reasons],
      ...(page.finalUrl && { finalUrl: page.finalUrl }), ...(page.referral && { referral: { from: page.referral.from, to: page.referral.to } }),
    })) };
}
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
    Array.isArray(value.facts) && value.facts.length <= visitorQuoteLimits.count && value.facts.every(fact =>
      validVisitorQuoteText(fact) &&
      (fact.place === undefined || fact.place === source) &&
      typeof fact.language === 'string' && /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(fact.language) &&
      validSourceUrl(fact.url) && new URL(fact.url).origin === new URL(value.website).origin) &&
    value.facts.reduce((sum, fact) => sum + visitorQuoteText(fact).length, 0) <= visitorQuoteLimits.collection &&
    (value.ticketTables === undefined || Array.isArray(value.ticketTables) && value.ticketTables.length <= 2 &&
      value.ticketTables.every(table => validTicketTable(table) && (table.place === undefined || table.place === source) && new URL(table.url).origin === new URL(value.website).origin)) &&
    (value.ticketOffers === undefined || Array.isArray(value.ticketOffers) && value.ticketOffers.length <= 6 &&
      value.ticketOffers.every(offer => validTicketOffer(offer, source) && (offer.referral === undefined ?
        new URL(offer.url).origin === new URL(value.website).origin : validTicketReferral(offer.referral, value.website, offer.url)))));
}
