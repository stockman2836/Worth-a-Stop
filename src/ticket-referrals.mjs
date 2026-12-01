import { visitorWebsite } from './official-visitor-data.mjs';
import { ticketLinkLabel } from './ticket-language.mjs';
export { ticketLinkLabel } from './ticket-language.mjs';

export function ticketPageUrl(value, base) {
  try {
    const target = new URL(value, base), address = visitorWebsite(target.href);
    if (!address || target.hash || /\.(?:pdf|jpe?g|png|webp|zip|ics|json|js)$/i.test(target.pathname) ||
        /(?:^|\/)(?:cart|checkout|payment|orders?)(?:\/|$)/i.test(target.pathname) ||
        [...target.searchParams.keys()].some(name => /^(?:action|add[-_]to[-_]cart|session(?:id)?|token)$/i.test(name))) return null;
    return address;
  } catch { return null; }
}

// Published public HTML links only: no guessed provider URLs, sessions, carts,
// form submissions, iframe execution or referrals found on the provider itself.
export function ticketReferrals($, document) {
  const referrals = [], seen = new Set();
  for (const anchor of $('a[href]').toArray()) {
    const element = $(anchor), label = element.text().replace(/\s+/g, ' ').trim();
    if (!ticketLinkLabel.test(label) || /\b(?:sponsored|ugc)\b/i.test(element.attr('rel') || '')) continue;
    const address = ticketPageUrl(element.attr('href'), document.url);
    if (!address || new URL(address).origin === document.url.origin || seen.has(address)) continue;
    seen.add(address);referrals.push({ from: document.url.href, to: address });
    if (referrals.length === 2) break;
  }
  return referrals;
}
