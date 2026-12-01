import { load } from 'cheerio';
import { page } from './official-calendars.mjs';
import { ticketTables } from './ticket-tables.mjs';
import { offerGraph, ticketOffers } from './ticket-offers.mjs';
import { ticketReferrals, ticketLinkLabel, ticketPageUrl } from './ticket-referrals.mjs';
import { visitorTopic as topic, visitorPrice as price, bookingCondition as booking, visitorLinkLabel as linkLabel } from './ticket-language.mjs';
import { ticketFragmentCandidates, validFragmentSelection, validTicketFragmentInput } from './ticket-fragments.mjs';
import { visitorPassages } from './visitor-passages.mjs';
import { validVisitorQuoteText, visitorQuoteLimits, visitorQuoteText } from './official-visitor-data.mjs';
import { createVisitorScopeReader, visitorEvidenceKey, bindVisitorItem } from './visitor-place-binding.mjs';

const sameQuote = (first, second) => first.url === second.url && first.text === second.text && JSON.stringify(first.context) === JSON.stringify(second.context);
function addQuote(facts, fact) {
  if (facts.some(previous => sameQuote(previous, fact))) return 'duplicate';
  if (facts.length >= visitorQuoteLimits.count || facts.reduce((sum, previous) => sum + visitorQuoteText(previous).length, 0) + visitorQuoteText(fact).length > visitorQuoteLimits.collection) return 'limited';
  facts.push(fact);return 'added';
}

// Quotes preserve the source's conditions and currency. No inferred price,
// availability, translation or reservation requirement is generated here.
export function visitorPublication(document, { includeFragments = false } = {}) {
  const $ = load(document.html);
  const language = ($('html').attr('lang') || 'und').trim();
  const sourceLanguage = /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(language) ? language : 'und';
  const graph = offerGraph($, document, sourceLanguage);
  const schema = graph ? 'supported' : $('script[type="application/ld+json"]').length ? 'unusable' : 'none';
  $('script,style,noscript,template,[hidden],[aria-hidden="true"]').remove();
  const referrals = ticketReferrals($, document);
  const facts = [], links = new Set();let factsLimited = false;
  // Links are followed only when the site explicitly publishes a visitor label.
  for (const node of $('a[href]').toArray()) {
    const label = $(node).text().replace(/\s+/g, ' ').trim();
    if (!linkLabel.test(label) && !ticketLinkLabel.test(label)) continue;
    try {
      const target = ticketPageUrl($(node).attr('href'), document.url);
      if (target && new URL(target).origin === document.url.origin && target !== document.url.href &&
          !/\.(?:pdf|jpe?g|png|zip)$/i.test(new URL(target).pathname)) links.add(target);
    } catch { /* Unsupported link. */ }
  }
  $('nav,footer,header').remove();
  const passages = visitorPassages($), readScope = createVisitorScopeReader($), scopes = new Map();
  const rememberScope = (item, node, heading) => {
    const key = visitorEvidenceKey(item), values = scopes.get(key) ?? [];
    const ids = readScope(node, heading);
    if (!values.some(value => JSON.stringify(value) === JSON.stringify(ids))) values.push(ids);
    scopes.set(key, values);
  };
  for (const passage of passages) {
    const { text, context } = passage;
    if (!validVisitorQuoteText(passage) || text.length < 12 || !topic.test(text) || !(price.test(text) || booking.test(text))) continue;
    const result = addQuote(facts, { text, ...(context && { context }), language: sourceLanguage, url: document.url.href });
    factsLimited ||= result === 'limited';
  }
  const tables = ticketTables($, document, sourceLanguage, { onTable: (table, node) => rememberScope(table, node) });
  const candidates = includeFragments ? ticketFragmentCandidates($) : [];
  const relevant = new Set([...facts, ...candidates.map(item => ({ ...item.quote, url: document.url.href }))].map(visitorEvidenceKey));
  for (const passage of passages) {
    const item = { text: passage.text, ...(passage.context && { context: passage.context }), url: document.url.href };
    if (relevant.has(visitorEvidenceKey(item))) rememberScope(item, passage.node, passage.section);
  }
  // Graphs stay in the server reader cache, never in the browser snapshot.
  return { facts, factsLimited, scopes, schema, links: [...links].slice(0, 2), ...(includeFragments && { fragments: candidates.map(item => item.text), fragmentQuotes: candidates.map(item => item.quote), fragmentLanguage: sourceLanguage }),
    ...(tables.length && { ticketTables: tables }), ...(graph && { offerGraph: graph }),
    ...(referrals.length && { ticketReferrals: referrals }) };
}

export function createOfficialVisitorReader({ readPage = page, now = Date.now, timeout = 9000, selectFragments } = {}) {
  const cache = new Map();
  function bind(entry, identity, website) {
    const pages = entry.pages.map(page => ({ ...page, reasons: [] }));let limited = entry.limited;
    const found = entry.graphs.flatMap(({ graph, referral, pageIndex }) => {
      const diagnostics = {}, offers = ticketOffers(graph, identity, website, { referral, diagnostics });
      if (identity) Object.assign(pages[pageIndex], { seen: diagnostics.seen, linked: diagnostics.linked, accepted: diagnostics.accepted, reasons: diagnostics.reasons });
      limited ||= Boolean(diagnostics.limited);return offers;
    });
    const unique = [...new Map(found.map(offer => [JSON.stringify(offer), offer])).values()], offers = unique.slice(0, 6);
    const scoped = values => values.map(item => bindVisitorItem(item, entry.scopes.get(visitorEvidenceKey(item)), identity)).filter(Boolean);
    return { ...entry.value, facts: scoped(entry.value.facts),
      ...(entry.value.ticketTables && { ticketTables: scoped(entry.value.ticketTables) }),
      ...(offers.length && { ticketOffers: offers }), ...(identity && { ticketDiagnostics: {
      source: identity.source, website, state: 'checked', checkedAt: entry.value.checkedAt, limited: limited || unique.length > 6, pages,
    } }) };
  }
  function project(entry, website, identity, identities) {
    if (!identities) return bind(entry, identity, website);
    const values = identities.map(identity => [identity.source, bind(entry, identity, website)]);
    return { ...entry.value, publicationsBySource: new Map(values), ticketOffersBySource: new Map(values.map(([source, value]) => [source, value.ticketOffers ?? []])),
      ticketDiagnosticsBySource: new Map(values.map(([source, value]) => [source, value.ticketDiagnostics])) };
  }
  return async (website, { signal, identity, identities } = {}) => {
    signal?.throwIfAborted();
    const saved = cache.get(website);
    if (saved?.expires > now()) return project(saved, website, identity, identities);
    const deadline = performance.now() + Math.min(timeout, 9000);
    const taskSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(Math.min(timeout, 9000))]);
    const facts = [], tables = [], graphs = [], pages = [], referrals = [], seen = new Set([website]);
    const fragmentPages = [], scopes = new Map();
    const record = (url, kind, state, document, publication, referral) => {
      const index = pages.length;
      pages.push({ url, kind, state, checkedAt: now(), schema: publication?.schema ?? 'none',
        facts: kind === 'venue' ? publication?.facts.length ?? 0 : 0, tables: kind === 'venue' ? publication?.ticketTables?.length ?? 0 : 0,
        seen: 0, linked: 0, accepted: 0, reasons: [], ...(document && { finalUrl: document.url.href }), ...(referral && { referral }) });
      return index;
    };
    const failure = error => taskSignal.aborted ? 'deadline' : error?.code === 'UNLINKED_ORIGIN' ? 'blocked' : 'unavailable';
    let failed = false, read = false, quoteLimited = false;
    const queue = [website];
    while (queue.length && !taskSignal.aborted) {
      const url = queue.shift();
      try {
        const document = await readPage(new URL(url), 0, { signal: taskSignal, allowedOrigins: [new URL(website).origin] });
        taskSignal.throwIfAborted();
        if (document.url.origin !== new URL(website).origin) throw Object.assign(Error('Website redirected outside source'), { code: 'UNLINKED_ORIGIN' });
        read = true;
        const publication = visitorPublication(document, { includeFragments: Boolean(selectFragments) });
        for (const [key, values] of publication.scopes) scopes.set(key, [...(scopes.get(key) ?? []), ...values]);
        const pageIndex = record(url, 'venue', 'read', document, publication);
        if (publication.fragments?.length) fragmentPages.push({ texts: publication.fragments, quotes: publication.fragmentQuotes, url: document.url.href,
          language: publication.fragmentLanguage, pageIndex });
        if (publication.offerGraph) graphs.push({ graph: publication.offerGraph, pageIndex });
        for (const referral of publication.ticketReferrals ?? []) if (referrals.length < 2 && !referrals.some(previous => previous.to === referral.to)) referrals.push(referral);
        quoteLimited ||= publication.factsLimited;
        for (const fact of publication.facts) { const result = addQuote(facts, fact);quoteLimited ||= result === 'limited'; }
        for (const table of publication.ticketTables ?? []) if (tables.length < 2 && !tables.some(previous =>
          JSON.stringify([previous.title, previous.headers, previous.rows, previous.notes]) === JSON.stringify([table.title, table.headers, table.rows, table.notes]))) tables.push(table);
        if (url === website) for (const link of publication.links) if (!seen.has(link)) { seen.add(link); queue.push(link); }
      } catch (error) { signal?.throwIfAborted(); failed = true;record(url, 'venue', failure(error)); }
    }
    for (const url of queue) record(url, 'venue', 'not-read');
    for (const referral of referrals) {
      if (taskSignal.aborted) { failed = true;record(referral.to, 'provider', 'not-read', undefined, undefined, referral);continue; }
      try {
        const origin = new URL(referral.to).origin;
        const document = await readPage(new URL(referral.to), 0, { signal: taskSignal, allowedOrigins: [origin] });
        taskSignal.throwIfAborted();
        if (document.url.origin !== origin) throw Object.assign(Error('Unlinked ticket-provider redirect'), { code: 'UNLINKED_ORIGIN' });
        const publication = visitorPublication(document);
        const pageIndex = record(referral.to, 'provider', 'read', document, publication, referral);
        if (publication.offerGraph) graphs.push({ graph: publication.offerGraph, referral, pageIndex });
      } catch (error) { signal?.throwIfAborted(); failed = true;record(referral.to, 'provider', failure(error), undefined, undefined, referral); }
    }
    signal?.throwIfAborted();
    // Enrich first-party prose even when ordinary quotes already exist.
    // Tables stay excluded and rejected Offer graphs cannot be bypassed.
    const hasOffers = graphs.some(({ graph }) => graph.nodes.some(node => [].concat(node['@type'] || []).some(value =>
      typeof value === 'string' && /(?:^|\/)(?:Offer|AggregateOffer)$/.test(value))));
    const pendingPages = fragmentPages.map(publication => ({ ...publication,
      candidates: publication.texts.map((text, index) => ({ text, quote: publication.quotes[index] }))
        .filter(candidate => !facts.some(fact => sameQuote(fact, { ...candidate.quote, url: publication.url }))) }));
    let fragmentIncomplete = Boolean(selectFragments && !hasOffers && pendingPages.some(publication => publication.candidates.length) && !quoteLimited);
    if (fragmentIncomplete && deadline - performance.now() >= 1600) {
      const fragments = [];let size = 0;
      // Published visitor pages precede generic home-page paragraphs.
      for (const publication of pendingPages.reverse()) for (const { text, quote } of publication.candidates) {
        if (fragments.length >= 24 || size + text.length > 6000 || fragments.some(fragment => fragment.text === text)) continue;
        const id = 'f' + (fragments.length + 1);
        if (!validTicketFragmentInput({ fragments: [...fragments.map(({ id, text }) => ({ id, text })), { id, text }] })) continue;
        fragments.push({ id, text, quote, url: publication.url, language: publication.language, pageIndex: publication.pageIndex });size += text.length;
      }
      if (fragments.length) {
        const input = { fragments: fragments.map(({ id, text }) => ({ id, text })) };
        const selectionSignal = AbortSignal.any([taskSignal, AbortSignal.timeout(1500)]), started = performance.now();
        try {
          const result = await selectFragments(structuredClone(input), { signal: selectionSignal, timeoutMs: 1500 });
          const selection = { fragmentIds: result?.fragmentIds };
          if (['ok', 'empty'].includes(result?.status) && !selectionSignal.aborted && performance.now() - started < 1500 && validFragmentSelection(selection, input) &&
              (result.status !== 'empty' || !selection.fragmentIds.length)) {
            fragmentIncomplete = false;
            for (const id of selection.fragmentIds) {
              const fragment = fragments.find(fragment => fragment.id === id);
              const language = /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(fragment.language) ? fragment.language : 'und';
              const added = addQuote(facts, { ...fragment.quote, language, url: fragment.url });
              if (added === 'added') pages[fragment.pageIndex].facts++;
              quoteLimited ||= added === 'limited';
            }
          }
        } catch { signal?.throwIfAborted(); /* Optional inference cannot erase a successfully read website. */ }
      }
    }
    signal?.throwIfAborted();
    const value = { website, state: !read ? 'unavailable' : failed || taskSignal.aborted || fragmentIncomplete || quoteLimited ? 'incomplete' : 'checked', checkedAt: now(), facts,
      ...(tables.length && { ticketTables: tables }) };
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    const entry = { value, graphs, pages, scopes, limited: quoteLimited || taskSignal.aborted || pages.some(page => page.state === 'not-read'), expires: now() + (value.state === 'checked' ? 600000 : 60000) };
    cache.set(website, entry);
    return project(entry, website, identity, identities);
  };
}
