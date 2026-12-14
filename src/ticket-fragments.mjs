import { ticketMerchandise } from './ticket-language.mjs';
import { visitorPassages, visitorPassageText, spreadVisitorPassages } from './visitor-passages.mjs';
import { validVisitorQuoteText } from './official-visitor-data.mjs';

export const ticketFragmentTextLimit = 1000;
const cleanText = value => typeof value === 'string' && value.length >= 12 && value.length <= ticketFragmentTextLimit && !/[\u0000-\u001f\u007f]/.test(value);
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
  return Boolean(result && Object.keys(result).length === 1 && Array.isArray(result.fragmentIds) && result.fragmentIds.length <= 24 &&
    new Set(result.fragmentIds).size === result.fragmentIds.length && result.fragmentIds.every(id => input.fragments.some(fragment => fragment.id === id)));
}

// Whole visible paragraphs only: never flatten an unsupported tariff table,
// truncate a condition, resolve a footnote by guessing, or send form contents.
export function ticketFragmentCandidates($) {
  const result = [];let size = 0;
  const passages = spreadVisitorPassages(visitorPassages($));
  // Give nested prose a limited head start, then resume section coverage.
  // List items can also contain admission rules and should still get a turn.
  const priority = passage => passage.node.tagName === 'p' ? (passage.context?.length ?? 0) : 0;
  const preferred = passages.filter(passage => priority(passage) > 0)
    .sort((left, right) => priority(right) - priority(left)).slice(0, 8);
  const preferredSet = new Set(preferred);
  for (const passage of [...preferred, ...passages.filter(passage => !preferredSet.has(passage))]) {
    const text = visitorPassageText(passage);
    if (!validVisitorQuoteText(passage) || !candidateTicketText(text) || /[*†‡]/.test(text) || result.some(item => item.text === text) || size + text.length > 6000) continue;
    result.push({ text, quote: { text: passage.text, ...(passage.context && { context: passage.context }) } });
    size += text.length;if (result.length === 24) break;
  }
  return result;
}
export const ticketFragmentTexts = $ => ticketFragmentCandidates($).map(item => item.text);
