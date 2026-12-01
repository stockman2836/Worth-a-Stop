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

export function ticketOffers(graph, identity, website, { referral, diagnostics } = {}) {
  const reject = reason => { if (diagnostics && !diagnostics.reasons.includes(reason)) diagnostics.reasons.push(reason);return null; };
  if (diagnostics) Object.assign(diagnostics, { seen: 0, linked: 0, accepted: 0, limited: false, reasons: [] });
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
  if (diagnostics) {
    diagnostics.seen = graph.nodes.filter(node => type(node, 'Offer') || type(node, 'AggregateOffer')).length;
    if (diagnostics.seen && !placeNodes.some(matches)) reject('unconfirmed-place');
    if (graph.nodes.some(node => type(node, 'AggregateOffer'))) reject('unsupported-price');
  }
  const attached = new Set(placeNodes.filter(matches).flatMap(node => list(node.offers).map(resolve).filter(Boolean)));
  const wrapperCache = new Map();
  const wrapperReasons = new Map();
  const sameNode = (left, right) => { const node = resolve(left);return Boolean(node && node === resolve(right)); };
  const pageReference = (value, page) => typeof value === 'string' ? key(value, base) === key(page['@id'] ?? page.url ?? base, base) : sameNode(value, page);
  const landingPages = referral ? graph.nodes.filter(node => (type(node, 'WebPage') || type(node, 'ItemPage')) &&
    canonical(key(node.url ?? node['@id'] ?? base, base)) === canonical(base)) : [];
  const landingUrl = value => {
    if (typeof value !== 'string' || !value.trim()) return false;
    const address = key(value, base);
    return Boolean(address && visitorWebsite(address) && !new URL(address).hash && canonical(address) === canonical(base));
  };
  function externalScope(offer, wrapper) {
    if (!referral) return true;
    // Do not mine recommendation widgets or unrelated products in a shop graph.
    if (landingPages.length) return landingPages.every(page => {
      const about = list(page.about), primary = list(page.mainEntity);
      if (about.length && (about.length !== 1 || !matches(about[0]))) return false;
      return primary.length === 1 && (sameNode(primary[0], offer) || wrapper && sameNode(primary[0], wrapper) || matches(primary[0]));
    });
    // Without page metadata, require the bound ticket itself to identify this
    // exact landing URL. An @id fragment or a shared provider domain is not proof.
    const entity = wrapper ?? offer;
    if (!landingUrl(entity.url) || [offer, ...(wrapper ? [wrapper] : [])].some(node => list(node.mainEntityOfPage).some(value =>
      !landingUrl(typeof value === 'string' ? value : resolve(value)?.url ?? resolve(value)?.['@id'])))) return false;
    if (!wrapper) {
      const purpose = [offer.name, offer.description, offer.category].filter(value => typeof value === 'string').join(' ');
      if (!entryPurpose.test(purpose) || otherPurpose.test(purpose) ||
          ['Product', 'Service', 'Event', 'Trip', 'TouristTrip', 'ProductGroup'].some(name => type(offer, name))) return false;
    }
    return placeNodes.filter(place => list(place.offers).some(value => sameNode(value, offer))).every(matches);
  }
  function supportedWrapper(value) {
    const node = resolve(value);
    if (!node) return null;
    if (wrapperCache.has(node)) return wrapperCache.get(node) ? node : null;
    wrapperCache.set(node, false);
    const invalid = reason => { wrapperReasons.set(node, reason);return null; };
    if (!(type(node, 'Product') || type(node, 'Service')) || ['Event', 'Trip', 'TouristTrip', 'ProductGroup'].some(name => type(node, name))) return invalid('not-admission');
    if ([...unsupportedTerms, 'price', 'priceCurrency', 'priceSpecification', 'businessFunction'].some(field => node[field] !== undefined)) return invalid('unsupported-conditions');
    const purpose = [node.name, node.description, node.category, node.serviceType].filter(value => typeof value === 'string').join(' ');
    if (!text(node.name) || !entryPurpose.test(purpose) || otherPurpose.test(purpose)) return invalid('not-admission');
    if (node.serviceType !== undefined && typeof node.serviceType !== 'string') return invalid('invalid-values');
    if (node.url !== undefined && (typeof node.url !== 'string' || !visitorWebsite(key(node.url, base)) ||
        new URL(key(node.url, base)).protocol !== 'https:' || new URL(key(node.url, base)).origin !== publicationOrigin)) return invalid('unlinked-origin');
    // A provider or area referring elsewhere contradicts a page-level match.
    if (type(node, 'Service') && ['provider', 'areaServed'].some(field => node[field] !== undefined &&
        (list(node[field]).length !== 1 || !matches(list(node[field])[0])))) return invalid('unconfirmed-link');
    const owners = placeNodes.filter(place => list(place.offers).some(value => sameNode(resolve(value)?.itemOffered, node)));
    if (owners.some(place => !matches(place))) return invalid('unconfirmed-link');
    let linked = owners.length > 0 || type(node, 'Service') && node.provider !== undefined;
    const pages = graph.nodes.filter(page => (type(page, 'WebPage') || type(page, 'ItemPage')) &&
      (list(page.mainEntity).some(value => sameNode(value, node)) || list(node.mainEntityOfPage).some(value => pageReference(value, page))));
    for (const page of pages) {
      const about = list(page.about), main = list(page.mainEntity);
      const address = key(page.url ?? page['@id'] ?? base, base);
      if (!address || !visitorWebsite(address) || new URL(address).origin !== publicationOrigin ||
          main.length > 1 || main.length === 1 && !sameNode(main[0], node) || about.length !== 1 || !matches(about[0])) return invalid('unconfirmed-link');
      linked = true;
    }
    wrapperCache.set(node, Boolean(linked));return linked ? node : invalid('unconfirmed-link');
  }
  function parse(value, wrapper = null) {
    const offer = resolve(value);
    if (!offer || !type(offer, 'Offer') || type(offer, 'AggregateOffer')) return reject('unsupported-price');
    if (unsupportedTerms.some(field => offer[field] !== undefined)) return reject('unsupported-conditions');
    if (!externalScope(offer, wrapper)) return reject('unconfirmed-link');
    if (offer.itemOffered !== undefined && (Array.isArray(offer.itemOffered) ||
        !(matches(offer.itemOffered) || wrapper && sameNode(offer.itemOffered, wrapper)))) return reject('unconfirmed-link');
    if (offer.businessFunction !== undefined && !['http://purl.org/goodrelations/v1#Sell', 'https://purl.org/goodrelations/v1#Sell'].includes(offer.businessFunction)) return reject('unsupported-conditions');
    const specs = list(offer.priceSpecification);
    if (specs.length > 1) return reject('unsupported-price');
    const spec = specs.length ? resolve(specs[0]) : null;
    if (specs.length && (!spec || !type(spec, 'PriceSpecification') || type(spec, 'UnitPriceSpecification') ||
        unsupportedTerms.some(field => spec[field] !== undefined))) return reject('unsupported-price');
    const price = offer.price ?? spec?.price, currency = offer.priceCurrency ?? spec?.priceCurrency;
    if (spec && (offer.price !== undefined && String(offer.price) !== String(spec.price) ||
        offer.priceCurrency !== undefined && offer.priceCurrency !== spec.priceCurrency)) return reject('conflicting-conditions');
    const titles = [...new Set([wrapper?.name, offer.name].filter(value => value !== undefined).map(text))];
    const descriptions = [...new Set([wrapper?.description, wrapper?.serviceType, offer.description].filter(value => value !== undefined).map(text))];
    if (titles.some(value => value === undefined) || descriptions.some(value => value === undefined)) return reject('invalid-values');
    const name = titles.join(' — '), description = descriptions.join(' ');
    if (wrapper && otherPurpose.test([name, description, offer.category].filter(value => typeof value === 'string').join(' '))) return reject('not-admission');
    if (!admission.test([name, description, offer.category].filter(value => typeof value === 'string').join(' '))) return reject('not-admission');
    const conditions = [];
    for (const field of ticketOfferFields) {
      const values = [...new Set([wrapper?.[field], spec?.[field], offer[field]].filter(value => value !== undefined))];
      if (values.length > 1 && field !== 'category') return reject('conflicting-conditions');
      if (field === 'category' && values.some(value => typeof value !== 'string')) return reject('invalid-values');
      let value = field === 'category' && values.length ? values.join(' · ') : values[0];
      if (value === undefined) continue;
      if (field === 'valueAddedTaxIncluded') { if (typeof value !== 'boolean') return reject('invalid-values'); value = String(value); }
      else if (field === 'availability') {
        if (value && typeof value === 'object' && Object.keys(value).length === 1) value = value['@id'];
        value = typeof value === 'string' ? value.replace(/^https?:\/\/schema\.org\//, '') : null; if (!ticketAvailability.includes(value)) return reject('invalid-values');
      }
      else if (field !== 'category' && !validTicketDate(value)) return reject('invalid-values');
      if (typeof value !== 'string') return reject('invalid-values');
      conditions.push({ field, value: text(value) });
    }
    const url = offer.url === undefined ? wrapper?.url === undefined ? base : key(wrapper.url, base) : key(offer.url, base);
    if (!url || !visitorWebsite(url) || new URL(url).protocol !== 'https:' || new URL(url).origin !== publicationOrigin) return reject('unlinked-origin');
    const result = { place: identity.source, name, description, price: typeof price === 'number' || typeof price === 'string' ? String(price) : null,
      currency, conditions, language: graph.language, url, ...(referral && { referral: { from: referral.from, to: referral.to } }) };
    return validTicketOffer(result, identity.source) ? result : reject('invalid-values');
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
    if (wrappers.size > 1) { reject('unconfirmed-ticket');continue; }
    const wrapper = wrappers.size ? supportedWrapper([...wrappers][0]) : null;
    if (wrappers.size && !wrapper) { reject(wrapperReasons.get(resolve([...wrappers][0])) ?? 'unconfirmed-ticket');continue; }
    if (!wrapper && !attached.has(node) && !matches(node.itemOffered)) { reject('unconfirmed-link');continue; }
    if (diagnostics) diagnostics.linked++;
    const offer = parse(node, wrapper), id = JSON.stringify(offer);
    if (offer && !seen.has(id)) { seen.add(id);if (result.length < 6) result.push(offer);else if (diagnostics) diagnostics.limited = true; }
  }
  if (diagnostics) diagnostics.accepted = result.length;
  return result;
}
