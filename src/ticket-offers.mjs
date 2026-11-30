import { validTicketOffer, ticketOfferFields, ticketAvailability, validTicketDate, validTicketReferral, visitorWebsite } from './official-visitor-data.mjs';

const list = value => value === undefined ? [] : Array.isArray(value) ? value : [value];
const type = (node, name) => list(node?.['@type']).some(value => value === name || value === 'https://schema.org/' + name || value === 'http://schema.org/' + name);
const text = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : undefined;
const key = (value, base) => { try { return new URL(value, base).href; } catch { return null; } };
const canonical = value => {
  const address = visitorWebsite(value);if (!address) return null;
  const url = new URL(address);url.pathname = url.pathname.replace(/\/$/, '') || '/';return url.href;
};
const placeTypes = ['Museum', 'TouristAttraction', 'LandmarksOrHistoricalBuildings', 'CivicStructure', 'Place', 'Park', 'Zoo', 'Aquarium', 'ArtGallery'];
const admission = /ticket|admission|entrance|билет|вход|bigliett|billet|eintritt|entradas?/iu;
const entryPurpose = /\badmission\b|\bentrance\b|\bentry\s+ticket|входн|вход\s+в|bigliett.*ingresso|billet.*entr[eé]e|eintritt|entradas?/iu;
const otherPurpose = /souvenir|merchandise|ticket[ -]*holder|gift[ -]*shop|\b(?:guidebook|postcard|poster|magnet)\b|guided[ -]*tour|walking[ -]*tour|сувенир|держател|экскурс|путеводител|открытк|плакат|магнит|visita guidata|visite guidée|führung|visita guiada/iu;
const unsupportedTerms = ['addOn', 'eligibleCustomerType', 'eligibleDuration', 'eligibleQuantity', 'eligibleRegion', 'ineligibleRegion', 'eligibleTransactionVolume', 'advanceBookingRequirement',
  'referenceQuantity', 'billingDuration', 'billingIncrement', 'unitCode', 'unitText', 'priceComponentType', 'priceType', 'minPrice', 'maxPrice', 'lowPrice', 'highPrice',
  'additionalProperty', 'audience', 'typicalAgeRange', 'termsOfService', 'hasMerchantReturnPolicy'];

function schemaContext(value) {
  return ['https://schema.org', 'https://schema.org/', 'http://schema.org', 'http://schema.org/'].includes(value) ||
    value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && schemaContext(value['@vocab']);
}

// Read data only. Remote contexts, executable scripts and aliased vocabularies
// are unsupported; traversal and script sizes are bounded independently of HTML.
export function offerGraph($, document, language) {
  const nodes = [];let bytes = 0;
  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 12 || nodes.length >= 1000) return;
    if (Array.isArray(value)) { value.forEach(item => visit(item, depth + 1));return; }
    if (value['@context'] !== undefined && !schemaContext(value['@context'])) return;
    nodes.push(value);
    for (const [field, child] of Object.entries(value)) if (field !== '@context') visit(child, depth + 1);
  }
  for (const script of $('script[type="application/ld+json"]').toArray().slice(0, 32)) {
    const raw = $(script).text();bytes += raw.length;
    if (bytes > 128000) break;
    try { const data = JSON.parse(raw);for (const root of list(data)) if (schemaContext(root?.['@context'])) visit(root); } catch { /* Invalid JSON is not evidence. */ }
  }
  return nodes.length ? { nodes, url: document.url.href, language } : null;
}

export function ticketOffers(graph, identity, website, { referral } = {}) {
  if (!graph || !/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/.test(identity?.source)) return [];
  const sourceOrigin = new URL(website).origin, publicationOrigin = new URL(graph.url).origin;
  if (referral === undefined ? publicationOrigin !== sourceOrigin : !validTicketReferral(referral, website, graph.url)) return [];
  const index = new Map(), base = graph.url;
  for (const node of graph.nodes) if (typeof node['@id'] === 'string' && Object.keys(node).some(field => !['@id', '@context'].includes(field))) {
    const id = key(node['@id'], base);
    if (id) index.set(id, index.has(id) && JSON.stringify(index.get(id)) !== JSON.stringify(node) ? null : node);
  }
  function resolve(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    if (value['@context'] !== undefined && !schemaContext(value['@context'])) return null;
    if (typeof value['@id'] === 'string' && index.has(key(value['@id'], base))) return index.get(key(value['@id'], base));
    return value;
  }
  const names = new Set((identity.names ?? []).map(name => name.normalize('NFKC').toLowerCase().trim()));
  function matches(value) {
    const node = resolve(value);
    const isPlace = node && placeTypes.some(name => type(node, name));
    if (!node || !(isPlace || type(node, 'Organization')) || ['Product', 'Event', 'Service', 'Trip'].some(name => type(node, name))) return false;
    const same = list(node.sameAs).map(value => typeof value === 'string' ? value : value && typeof value === 'object' && Object.keys(value).length === 1 ? value['@id'] : null)
      .filter(value => typeof value === 'string');
    if (same.some(value => /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/[1-9]\d*$/.test(value) && value !== identity.source)) return false;
    const qids = same.map(value => /^https?:\/\/(?:www\.)?wikidata\.org\/(?:wiki|entity)\/(Q[1-9]\d*)$/.exec(value)?.[1]).filter(Boolean);
    if (identity.wikidata && qids.some(id => id !== identity.wikidata)) return false;
    if (same.includes(identity.source) || identity.wikidata && qids.includes(identity.wikidata)) return true;
    // Organizations can represent a museum operator, but require an explicit
    // mapped ID. A brand name and shared home page do not identify a venue.
    return isPlace && typeof node.name === 'string' && names.has(node.name.normalize('NFKC').toLowerCase().trim()) &&
      [node.url, node['@id']].some(value => typeof value === 'string' && canonical(key(value, base)) === canonical(website));
  }
  const placeNodes = graph.nodes.filter(node => (placeTypes.some(name => type(node, name)) || type(node, 'Organization')) && !['Product', 'Service', 'Event', 'Trip'].some(name => type(node, name)));
  const attached = new Set(placeNodes.filter(matches).flatMap(node => list(node.offers).map(resolve).filter(Boolean)));
  const wrapperCache = new Map();
  const sameNode = (left, right) => { const node = resolve(left);return Boolean(node && node === resolve(right)); };
  const pageReference = (value, page) => typeof value === 'string' ? key(value, base) === key(page['@id'] ?? page.url ?? base, base) : sameNode(value, page);
  const landingPages = referral ? graph.nodes.filter(node => (type(node, 'WebPage') || type(node, 'ItemPage')) &&
    canonical(key(node.url ?? node['@id'] ?? base, base)) === canonical(base)) : [];
  function externalScope(offer, wrapper) {
    if (!referral) return true;
    // Do not mine recommendation widgets or unrelated products in a shop graph.
    return landingPages.length > 0 && landingPages.every(page => {
      const about = list(page.about), primary = list(page.mainEntity);
      if (about.length && (about.length !== 1 || !matches(about[0]))) return false;
      return primary.length === 1 && (sameNode(primary[0], offer) || wrapper && sameNode(primary[0], wrapper) || matches(primary[0]));
    });
  }
  function supportedWrapper(value) {
    const node = resolve(value);
    if (!node) return null;
    if (wrapperCache.has(node)) return wrapperCache.get(node) ? node : null;
    wrapperCache.set(node, false);
    if (!(type(node, 'Product') || type(node, 'Service')) || ['Event', 'Trip', 'TouristTrip', 'ProductGroup'].some(name => type(node, name)) ||
        [...unsupportedTerms, 'price', 'priceCurrency', 'priceSpecification', 'businessFunction'].some(field => node[field] !== undefined)) return null;
    const purpose = [node.name, node.description, node.category, node.serviceType].filter(value => typeof value === 'string').join(' ');
    if (!text(node.name) || !entryPurpose.test(purpose) || otherPurpose.test(purpose)) return null;
    if (node.serviceType !== undefined && typeof node.serviceType !== 'string') return null;
    if (node.url !== undefined && (typeof node.url !== 'string' || !visitorWebsite(key(node.url, base)) ||
        new URL(key(node.url, base)).protocol !== 'https:' || new URL(key(node.url, base)).origin !== publicationOrigin)) return null;
    // A provider or area referring elsewhere contradicts a page-level match.
    if (type(node, 'Service') && ['provider', 'areaServed'].some(field => node[field] !== undefined &&
        (list(node[field]).length !== 1 || !matches(list(node[field])[0])))) return null;
    const owners = placeNodes.filter(place => list(place.offers).some(value => sameNode(resolve(value)?.itemOffered, node)));
    if (owners.some(place => !matches(place))) return null;
    let linked = owners.length > 0 || type(node, 'Service') && node.provider !== undefined;
    const pages = graph.nodes.filter(page => (type(page, 'WebPage') || type(page, 'ItemPage')) &&
      (list(page.mainEntity).some(value => sameNode(value, node)) || list(node.mainEntityOfPage).some(value => pageReference(value, page))));
    for (const page of pages) {
      const about = list(page.about), main = list(page.mainEntity);
      const address = key(page.url ?? page['@id'] ?? base, base);
      if (!address || !visitorWebsite(address) || new URL(address).origin !== publicationOrigin ||
          main.length > 1 || main.length === 1 && !sameNode(main[0], node) || about.length !== 1 || !matches(about[0])) return null;
      linked = true;
    }
    wrapperCache.set(node, Boolean(linked));return linked ? node : null;
  }
  function parse(value, wrapper = null) {
    const offer = resolve(value);
    if (!offer || !type(offer, 'Offer') || type(offer, 'AggregateOffer') || unsupportedTerms.some(field => offer[field] !== undefined)) return null;
    if (!externalScope(offer, wrapper)) return null;
    if (offer.itemOffered !== undefined && (Array.isArray(offer.itemOffered) ||
        !(matches(offer.itemOffered) || wrapper && sameNode(offer.itemOffered, wrapper)))) return null;
    if (offer.businessFunction !== undefined && !['http://purl.org/goodrelations/v1#Sell', 'https://purl.org/goodrelations/v1#Sell'].includes(offer.businessFunction)) return null;
    const specs = list(offer.priceSpecification);
    if (specs.length > 1) return null;
    const spec = specs.length ? resolve(specs[0]) : null;
    if (specs.length && (!spec || !type(spec, 'PriceSpecification') || type(spec, 'UnitPriceSpecification') ||
        unsupportedTerms.some(field => spec[field] !== undefined))) return null;
    const price = offer.price ?? spec?.price, currency = offer.priceCurrency ?? spec?.priceCurrency;
    if (spec && (offer.price !== undefined && String(offer.price) !== String(spec.price) ||
        offer.priceCurrency !== undefined && offer.priceCurrency !== spec.priceCurrency)) return null;
    const titles = [...new Set([wrapper?.name, offer.name].filter(value => value !== undefined).map(text))];
    const descriptions = [...new Set([wrapper?.description, wrapper?.serviceType, offer.description].filter(value => value !== undefined).map(text))];
    if (titles.some(value => value === undefined) || descriptions.some(value => value === undefined)) return null;
    const name = titles.join(' — '), description = descriptions.join(' ');
    if (wrapper && otherPurpose.test([name, description, offer.category].filter(value => typeof value === 'string').join(' '))) return null;
    if (!admission.test([name, description, offer.category].filter(value => typeof value === 'string').join(' '))) return null;
    const conditions = [];
    for (const field of ticketOfferFields) {
      const values = [...new Set([wrapper?.[field], spec?.[field], offer[field]].filter(value => value !== undefined))];
      if (values.length > 1 && field !== 'category') return null;
      if (field === 'category' && values.some(value => typeof value !== 'string')) return null;
      let value = field === 'category' && values.length ? values.join(' · ') : values[0];
      if (value === undefined) continue;
      if (field === 'valueAddedTaxIncluded') { if (typeof value !== 'boolean') return null; value = String(value); }
      else if (field === 'availability') {
        if (value && typeof value === 'object' && Object.keys(value).length === 1) value = value['@id'];
        value = typeof value === 'string' ? value.replace(/^https?:\/\/schema\.org\//, '') : null; if (!ticketAvailability.includes(value)) return null;
      }
      else if (field !== 'category' && !validTicketDate(value)) return null;
      if (typeof value !== 'string') return null;
      conditions.push({ field, value: text(value) });
    }
    const url = offer.url === undefined ? wrapper?.url === undefined ? base : key(wrapper.url, base) : key(offer.url, base);
    if (!url || !visitorWebsite(url) || new URL(url).protocol !== 'https:' || new URL(url).origin !== publicationOrigin) return null;
    const result = { place: identity.source, name, description, price: typeof price === 'number' || typeof price === 'string' ? String(price) : null,
      currency, conditions, language: graph.language, url, ...(referral && { referral: { from: referral.from, to: referral.to } }) };
    return validTicketOffer(result, identity.source) ? result : null;
  }
  const result = [], seen = new Set();
  const wrapperOwners = new Map();
  for (const node of graph.nodes.filter(node => type(node, 'Product') || type(node, 'Service'))) for (const value of list(node.offers)) {
    const offer = resolve(value);if (!offer) continue;
    if (!wrapperOwners.has(offer)) wrapperOwners.set(offer, new Set());wrapperOwners.get(offer).add(node);
  }
  for (const node of graph.nodes) {
    if (!type(node, 'Offer')) continue;
    const wrappers = new Set(wrapperOwners.get(node) ?? []), item = resolve(node.itemOffered);
    if (item && (type(item, 'Product') || type(item, 'Service'))) wrappers.add(item);
    if (wrappers.size > 1) continue;
    const wrapper = wrappers.size ? supportedWrapper([...wrappers][0]) : null;
    if (wrappers.size && !wrapper || !wrapper && !attached.has(node) && !matches(node.itemOffered)) continue;
    const offer = parse(node, wrapper), id = JSON.stringify(offer);
    if (offer && !seen.has(id) && result.length < 6) { seen.add(id);result.push(offer); }
  }
  return result;
}
