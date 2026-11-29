export function localizedMapStyle(style, language) {
  if (!['ru', 'en'].includes(language)) throw Error('Unsupported map language');
  if (style?.version !== 8 || !Array.isArray(style.layers) || !style.sources) throw Error('Invalid map style');
  const result = structuredClone(style);
  // Legacy name_en can contain the local script when no translation exists.
  // Prefer the provider's explicit Latin label before that legacy fallback.
  const fields = ['name:en', 'name:latin', 'name_en', 'name'];
  let name = fields.reduceRight((fallback, field) => {
    const value = ['get', field];
    return ['case', ['!=', ['coalesce', value, ''], ''], value, fallback];
  }, '');
  const translated = ['coalesce', ['get', name, ['coalesce', ['global-state', 'translatedNames'], ['literal', {}]]], name];
  if (language === 'ru') {
    const local = ['coalesce', ['get', 'name'], ''];
    const first = ['slice', local, 0, 1];
    const russian = ['get', 'name:ru'];
    // Keep readable local Cyrillic names instead of romanizing Russian cities.
    name = ['case', ['!=', ['coalesce', russian, ''], ''], russian,
      ['all', ['>=', first, '\u0400'], ['<=', first, '\u052f']], local, translated];
  } else name = ['case', ['!=', ['coalesce', ['get', 'name:en'], ''], ''], ['get', 'name:en'], translated];
  result.state = { ...result.state, translatedNames: { default: {} } };
  for (const layer of result.layers) {
    const field = layer.layout?.['text-field'];
    // Numeric shields, runway references and other non-name labels stay intact.
    if (field !== undefined && /(?:"name(?::|_|"))|\{name(?::|_|\})/.test(JSON.stringify(field))) layer.layout['text-field'] = name;
  }
  return result;
}

// Keep the provider's geometry, zoom rules and label placement; only change ink.
export function themedMapStyle(style, theme) {
  const result = structuredClone(style);
  if (theme !== 'dark') return result;
  const ground = '#303e49', water = '#234457', park = '#3a514b';
  for (const layer of result.layers) {
    const source = layer['source-layer'];
    const paint = layer.paint ??= {};
    if (layer.type === 'background') paint['background-color'] = ground;
    if (layer.type === 'fill') {
      paint['fill-color'] = source === 'water' ? water : ['park', 'landcover'].includes(source) ? park :
        source === 'building' ? '#40505b' : '#35444f';
      if (source === 'building') paint['fill-outline-color'] = '#4b5c67';
    }
    if (layer.type === 'line') {
      paint['line-color'] = source === 'waterway' ? water : source === 'boundary' ? '#71818d' :
        /casing/.test(layer.id) ? '#293741' : /railway/.test(layer.id) ? '#596b76' :
        /major_inner|motorway.*inner/.test(layer.id) ? '#94a1a8' : '#6c7f89';
    }
    if (layer.type === 'symbol' && layer.layout?.['text-field'] !== undefined && !/shield/.test(layer.id)) {
      paint['text-color'] = ['water_name', 'waterway'].includes(source) ? '#a6c8d8' : source === 'transportation_name' ? '#d0dadd' : '#eef1ed';
      paint['text-halo-color'] = ground;
      paint['text-halo-width'] = 1.4;
      paint['text-halo-blur'] = .5;
    }
  }
  return result;
}
