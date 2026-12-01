const mappedId = value => {
  if (typeof value !== 'string') return null;
  const osm = /^https?:\/\/www\.openstreetmap\.org\/(node|way|relation)\/([1-9]\d*)\/?$/.exec(value);
  if (osm) return `https://www.openstreetmap.org/${osm[1]}/${osm[2]}`;
  const wikidata = /^https?:\/\/(?:www\.)?wikidata\.org\/(?:wiki|entity)\/(Q[1-9]\d*)\/?$/.exec(value);
  return wikidata ? 'https://www.wikidata.org/wiki/' + wikidata[1] : null;
};
const placeType = /^(?:https?:\/\/schema\.org\/)(?:Place|Museum|TouristAttraction|LandmarksOrHistoricalBuildings|CivicStructure|Park|Zoo|Aquarium|ArtGallery)$/;
export const visitorEvidenceKey = item => JSON.stringify([item.url, item.text ?? null, item.context ?? null,
  item.text === undefined ? [item.title, item.headers, item.rows, item.notes] : null]);

// Only explicit source identifiers in a local semantic scope identify a venue.
// Names, shared origins, page-wide menus and model classifications do not.
export function createVisitorScopeReader($) {
  const cache = new Map();
  const links = node => $(node).find('a[href]').toArray().map(link => mappedId($(link).attr('href'))).filter(Boolean);
  return (node, heading) => {
    const scope = $(node).closest('[itemscope]')[0];
    const key = scope ?? heading;
    if (!cache.has(key)) {
      let ids = [];
      if (scope && ($(scope).attr('itemtype') || '').split(/\s+/).some(value => placeType.test(value))) {
        ids = [mappedId($(scope).attr('itemid')), ...$(scope).find('[itemprop~="sameAs"]').toArray()
          .filter(item => $(item).closest('[itemscope]')[0] === scope)
          .map(item => mappedId($(item).attr('href') || $(item).attr('content')))].filter(Boolean);
      } else if (!scope && /^h[1-6]$/.test(heading?.tagName)) ids = links(heading);
      cache.set(key, [...new Set(ids)]);
    }
    const ids = cache.get(key);
    return ids.length ? [...new Set([...ids, ...links(node)])] : [];
  };
}

export function bindVisitorItem(item, scopes, identity) {
  if (!identity) return item;
  const states = (scopes ?? [[]]).map(ids => {
    const conflict = ids.some(id => id.startsWith('https://www.openstreetmap.org/') ? id !== identity.source :
      identity.wikidata && id !== 'https://www.wikidata.org/wiki/' + identity.wikidata);
    if (conflict) return 'foreign';
    return ids.includes(identity.source) || identity.wikidata && ids.includes('https://www.wikidata.org/wiki/' + identity.wikidata) ? 'matched' : 'unknown';
  });
  if (states.includes('matched')) return { ...item, place: identity.source };
  return states.includes('unknown') ? { ...item } : null;
}
