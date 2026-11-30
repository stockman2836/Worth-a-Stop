import { load } from 'cheerio';
import { page } from './official-calendars.mjs';
import { ticketTables } from './ticket-tables.mjs';
import { offerGraph, ticketOffers } from './ticket-offers.mjs';
import { ticketReferrals, ticketLinkLabel, ticketPageUrl } from './ticket-referrals.mjs';

// Quotes preserve the source's conditions and currency. No inferred price,
// availability, translation or reservation requirement is generated here.
const topic = /ticket|admission|entrance|booking|reservation|free to visit|билет|вход|бронир|bigliett|prenotazion|billet|réserv|eintritt|reservier|entradas?/iu;
const price = /(?:\d[\d.,\s]*\s*(?:€|\$|£|₽|¥|EUR\b|USD\b|GBP\b|RUB\b|JPY\b|AED\b|руб|евро)|[€$£¥]\s*\d|\bfree (?:(?:general )?admission|entry|tickets?|to visit)\b|(?:admission|entry) (?:is )?free\b|бесплатн|ingresso gratuito|entrée gratuite)/iu;
const booking = /(?:book|reserv|брони|prenot|réserv).{0,65}(?:required|mandatory|recommend|advance|online|обязат|заранее|рекоменду|obbligatori|consigli|nécessaire|obligatoire|erforderlich)|(?:required|mandatory|advance|online).{0,45}(?:book|reserv)/iu;
const linkLabel = /^(?:tickets?(?: and prices)?|admission(?: and prices)?|prices?|booking|reservations?|plan your visit|visitor information|билеты(?: и цены)?|цены|правила посещения|бронирование|biglietti|tariffe|prenotazioni|billetterie|tarifs|réservations|eintrittspreise|tickets und preise|entradas|precios)$/iu;

export function visitorPublication(document) {
  const $ = load(document.html);
  const language = ($('html').attr('lang') || 'und').trim();
  const sourceLanguage = /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(language) ? language : 'und';
  const graph = offerGraph($, document, sourceLanguage);
  $('script,style,noscript,template,[hidden],[aria-hidden="true"]').remove();
  const referrals = ticketReferrals($, document);
  const facts = [], links = new Set();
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
  for (const node of $('p,li,td,dd').toArray()) {
    const el = $(node);
    if (el.parents('table').length) continue;
    if (el.find('p,li,td,dd').length) continue;
    const text = el.text().replace(/\s+/g, ' ').trim();
    if (text.length < 12 || text.length > 280 || !topic.test(text) || !(price.test(text) || booking.test(text))) continue;
    if (!facts.some(fact => fact.text === text)) facts.push({ text, language: /^(?:[a-z]{2,3})(?:-[a-zA-Z]{2,8})*$/.test(language) ? language : 'und', url: document.url.href });
    if (facts.length === 3) break;
  }
  const tables = ticketTables($, document, sourceLanguage);
  // Graphs stay in the server reader cache, never in the browser snapshot.
  return { facts, links: [...links].slice(0, 2), ...(tables.length && { ticketTables: tables }), ...(graph && { offerGraph: graph }),
    ...(referrals.length && { ticketReferrals: referrals }) };
}

export function createOfficialVisitorReader({ readPage = page, now = Date.now } = {}) {
  const cache = new Map();
  function bind(entry, identity, website) {
    const offers = [...new Map(entry.graphs.flatMap(({ graph, referral }) => ticketOffers(graph, identity, website, { referral })).map(offer => [JSON.stringify(offer), offer])).values()].slice(0, 6);
    return { ...entry.value, ...(offers.length && { ticketOffers: offers }) };
  }
  function project(entry, website, identity, identities) {
    if (!identities) return bind(entry, identity, website);
    return { ...entry.value, ticketOffersBySource: new Map(identities.map(identity => [identity.source, bind(entry, identity, website).ticketOffers ?? []])) };
  }
  return async (website, { signal, identity, identities } = {}) => {
    signal?.throwIfAborted();
    const saved = cache.get(website);
    if (saved?.expires > now()) return project(saved, website, identity, identities);
    const taskSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(9000)]);
    const facts = [], tables = [], graphs = [], referrals = [], seen = new Set([website]);
    let failed = false, read = false;
    const queue = [website];
    while (queue.length && !taskSignal.aborted) {
      const url = queue.shift();
      try {
        const document = await readPage(new URL(url), 0, { signal: taskSignal, allowedOrigins: [new URL(website).origin] });
        taskSignal.throwIfAborted();
        if (document.url.origin !== new URL(website).origin) throw Error('Website redirected outside source');
        read = true;
        const publication = visitorPublication(document);
        if (publication.offerGraph) graphs.push({ graph: publication.offerGraph });
        for (const referral of publication.ticketReferrals ?? []) if (referrals.length < 2 && !referrals.some(previous => previous.to === referral.to)) referrals.push(referral);
        for (const fact of publication.facts) if (!facts.some(previous => previous.text === fact.text) && facts.length < 3) facts.push(fact);
        for (const table of publication.ticketTables ?? []) if (tables.length < 2 && !tables.some(previous =>
          JSON.stringify([previous.title, previous.headers, previous.rows, previous.notes]) === JSON.stringify([table.title, table.headers, table.rows, table.notes]))) tables.push(table);
        if (url === website) for (const link of publication.links) if (!seen.has(link)) { seen.add(link); queue.push(link); }
      } catch { signal?.throwIfAborted(); failed = true; }
    }
    for (const referral of referrals) {
      if (taskSignal.aborted) { failed = true;break; }
      try {
        const origin = new URL(referral.to).origin;
        const document = await readPage(new URL(referral.to), 0, { signal: taskSignal, allowedOrigins: [origin] });
        taskSignal.throwIfAborted();
        if (document.url.origin !== origin) throw Error('Unlinked ticket-provider redirect');
        const publication = visitorPublication(document);
        if (publication.offerGraph) graphs.push({ graph: publication.offerGraph, referral });
      } catch { signal?.throwIfAborted(); failed = true; }
    }
    signal?.throwIfAborted();
    const value = { website, state: !read ? 'unavailable' : failed || taskSignal.aborted ? 'incomplete' : 'checked', checkedAt: now(), facts,
      ...(tables.length && { ticketTables: tables }) };
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    const entry = { value, graphs, expires: now() + (value.state === 'checked' ? 600000 : 60000) };
    cache.set(website, entry);
    return project(entry, website, identity, identities);
  };
}
