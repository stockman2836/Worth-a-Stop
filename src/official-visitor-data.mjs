import { validSourceUrl } from './stop-verification.mjs';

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
      validSourceUrl(fact.url) && new URL(fact.url).origin === new URL(value.website).origin));
}
