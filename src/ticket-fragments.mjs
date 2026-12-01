import { ticketMerchandise } from './ticket-language.mjs';

const cleanText = value => typeof value === 'string' && value.length >= 12 && value.length <= 280 && !/[\u0000-\u001f\u007f]/.test(value);
// Whole paragraphs can describe admission and an optional tour surcharge.
// Tour-product restrictions belong to structured offers, not paragraph gating.
export const candidateTicketText = text => cleanText(text) && !ticketMerchandise.test(text);
export function validTicketFragmentInput(input) {
  return Boolean(input && Object.keys(input).length === 1 && Array.isArray(input.fragments) && input.fragments.length <= 24 &&
    new Set(input.fragments.map(fragment => fragment?.id)).size === input.fragments.length &&
    input.fragments.every(fragment => fragment && Object.keys(fragment).length === 2 && typeof fragment.id === 'string' && /^f(?:[1-9]|1\d|2[0-4])$/.test(fragment.id) && cleanText(fragment.text)) &&
    new TextEncoder().encode(JSON.stringify(input)).length <= 6000);
}
export function validFragmentSelection(result, input) {
  return Boolean(result && Object.keys(result).length === 1 && Array.isArray(result.fragmentIds) && result.fragmentIds.length <= 3 &&
    new Set(result.fragmentIds).size === result.fragmentIds.length && result.fragmentIds.every(id => input.fragments.some(fragment => fragment.id === id)));
}

// Whole visible paragraphs only: never flatten an unsupported tariff table,
// truncate a condition, resolve a footnote by guessing, or send form contents.
export function ticketFragmentTexts($) {
  const texts = [];let size = 0;
  const scope = $('main').length ? $('main') : $.root();
  for (const node of scope.find('p,li,dd').toArray()) {
    const element = $(node);
    if (element.closest('table,nav,header,footer,aside,form,address,script,style,noscript,template,[contenteditable],[hidden],[aria-hidden="true"]').length ||
        element.find('p,li,dd,table,script,style,input,textarea,select,button,sup,a[href^="#"],[hidden],[aria-hidden="true"]').length) continue;
    const copy = element.clone();copy.find('br').replaceWith(' ');
    const text = copy.text().replace(/\s+/g, ' ').trim();
    if (!candidateTicketText(text) || /[*†‡]/.test(text) || texts.includes(text) || size + text.length > 6000) continue;
    texts.push(text);size += text.length;if (texts.length === 24) break;
  }
  return texts;
}
