import { visitorQuoteText } from './official-visitor-data.mjs';

const excluded = 'table,nav,header,footer,aside,form,address,script,style,noscript,template,[contenteditable],[hidden],[aria-hidden="true"],[role="navigation"],[role="banner"],[role="contentinfo"],[role="menu"],[role="complementary"],[role="menubar"],[role="doc-toc"],[role="doc-pagelist"]';
const paragraphs = 'p,li,dd';
const headings = 'h1,h2,h3,h4,h5,h6';
const normalize = value => value.replace(/\s+/g, ' ').trim();
function textOf($, node) {
  const copy = $(node).clone();copy.find('br').replaceWith(' ');return normalize(copy.text());
}
function headingWrapper($, node) {
  if ($(node).is('section,article,main,[role="main"]')) return false;
  const copy = $(node).clone();copy.find(headings).remove();
  return !normalize(copy.text());
}
function usable($, node) {
  const element = $(node);
  if (element.closest(excluded).length || element.find(paragraphs + ',table,input,textarea,select,button,sup,a[href^="#"],[hidden],[aria-hidden="true"]').length) return false;
  const text = textOf($, node), links = element.find('a').text().replace(/\s+/g, ' ').trim();
  return Boolean(text && (!links || links.length < text.length * .8));
}
export const visitorPassageText = visitorQuoteText;

// Select by document structure, never by venue IDs, CSS names or language.
export function visitorPassages($) {
  const score = node => $(node).find(paragraphs).toArray().filter(node => usable($, node)).reduce((sum, node) => sum + textOf($, node).length, 0);
  const largest = nodes => nodes.filter(node => !$(node).closest(excluded).length).map(node => ({ node, score: score(node) }))
    .filter(item => item.score > 0).sort((a, b) => b.score - a.score)[0]?.node;
  let scope = largest($('main,[role="main"]').toArray());
  scope ??= largest($('article').toArray());
  scope ??= largest($('section').filter((_, node) => $(node).find(headings).length).toArray());
  const root = scope ? $(scope) : $.root(), stack = [], result = [];
  for (const node of root.find(headings + ',' + paragraphs).toArray()) {
    if ($(node).closest(excluded).length) continue;
    if (/^h[1-6]$/.test(node.tagName)) {
      const level = Number(node.tagName[1]);
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      let boundary = node.parent;
      while (boundary && !$(boundary).find(paragraphs).length && boundary !== scope && headingWrapper($, boundary)) boundary = boundary.parent;
      stack.push({ level, node, boundary, text: textOf($, node) });continue;
    }
    if (!usable($, node)) continue;
    const active = stack.filter(heading => heading.boundary && $(node).parents().toArray().includes(heading.boundary));
    const context = active.map(heading => heading.text).filter(Boolean);
    result.push({ text: textOf($, node), ...(context.length && { context }), node, section: active.at(-1)?.node ?? scope ?? null });
  }
  return result;
}

// One passage from each heading group precedes second passages from a group.
export function spreadVisitorPassages(passages) {
  const groups = new Map();
  for (const passage of passages) { if (!groups.has(passage.section)) groups.set(passage.section, []);groups.get(passage.section).push(passage); }
  const result = [];
  for (let index = 0; result.length < passages.length; index++) for (const group of groups.values()) if (group[index]) result.push(group[index]);
  return result;
}

