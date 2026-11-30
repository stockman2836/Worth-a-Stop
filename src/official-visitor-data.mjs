import { validSourceUrl } from './stop-verification.mjs';

const plainText = (value, limit) => typeof value === 'string' && value.length <= limit && !/[\u0000-\u001f\u007f]/.test(value);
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

export function validOfficialVisitorInfo(value, source) {
  return Boolean(value && /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/.test(source) && value.source === source &&
    typeof value.website === 'string' && visitorWebsite(value.website) === value.website && ['checked', 'incomplete'].includes(value.state) &&
    Number.isFinite(value.checkedAt) && value.checkedAt >= 0 && value.checkedAt <= Date.now() &&
    Array.isArray(value.facts) && value.facts.length <= 3 && value.facts.every(fact =>
      fact && typeof fact.text === 'string' && fact.text.trim() && fact.text.length <= 280 && !/[\u0000-\u001f\u007f]/.test(fact.text) &&
      typeof fact.language === 'string' && /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(fact.language) &&
      validSourceUrl(fact.url) && new URL(fact.url).origin === new URL(value.website).origin) &&
    (value.ticketTables === undefined || Array.isArray(value.ticketTables) && value.ticketTables.length <= 2 &&
      value.ticketTables.every(table => validTicketTable(table) && new URL(table.url).origin === new URL(value.website).origin)));
}
