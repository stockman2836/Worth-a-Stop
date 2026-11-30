import { validTicketTable } from './official-visitor-data.mjs';

const ticketTopic = /ticket|admission|entrance|билет|вход|bigliett|billet|eintritt|entradas?/iu;
const currency = /[€$£₽¥]|\b(?:EUR|USD|GBP|RUB|JPY|AED|CHF|CZK|PLN|HUF)\b|руб|евро/iu;
const free = /\b(?:free|gratis|gratuit|kostenlos)\b|бесплатн/iu;
const textOf = ($, node) => {
  const copy = $(node).clone(); copy.find('br').replaceWith(' '); copy.find('p,li,div').append(' ');
  copy.find('sup').each((_, marker) => { $(marker).replaceWith('[' + $(marker).text().trim() + ']'); });
  return copy.text().replace(/\s+/g, ' ').trim();
};

// Preserve a complete small publication, not one guessed universal price.
// Unsupported spans, unresolved footnotes and oversized sections are omitted
// as a whole rather than silently dropping visitor categories or conditions.
export function ticketTables($, document, language) {
  const result = [];
  let heading = '';
  for (const node of $('h1,h2,h3,h4,table').toArray()) {
    if (node.tagName !== 'table') { heading = textOf($, node); continue; }
    const table = $(node);
    if (table.parents('table').length || table.find('table,del,s').length || table.find('[rowspan],[colspan]').filter((_, cell) => !$(cell).parents('tfoot').length).toArray().some(cell =>
      ['rowspan', 'colspan'].some(attribute => $(cell).attr(attribute) !== undefined && $(cell).attr(attribute) !== '1'))) continue;
    const caption = textOf($, table.children('caption'));
    const title = caption || heading;
    const allRows = table.find('tr').filter((_, row) => !$(row).parents('tfoot').length).toArray();
    if (!allRows.length || allRows.length > 25) continue;
    const header = $(allRows[0]);
    if (table.find('thead tr').length > 1) continue;
    const cells = row => $(row).children('th,td').toArray().map(cell => textOf($, cell));
    const hasHeader = header.children('th').length > 0 && !header.children('td').length;
    const headers = hasHeader ? cells(allRows[0]) : ['', ''];
    const rows = allRows.slice(hasHeader ? 1 : 0).map(cells);
    if (!hasHeader && !rows.every(row => row.length === 2 && (currency.test(row[1]) || free.test(row[1])))) continue;
    if (!ticketTopic.test([heading, caption, ...headers].join(' ')) || !rows.some(row => row.slice(1).some(value =>
      currency.test(value) || free.test(value) || currency.test(headers.join(' ')) && /\d/.test(value)))) continue;
    const notes = [];
    const addNote = node => { const text = textOf($, node); if (text && !notes.includes(text)) notes.push(text); };
    // Only contiguous note-like siblings belong to this table's local section.
    for (const direction of ['prev', 'next']) {
      let sibling = table[direction]();
      const adjacent = [];
      while (sibling.length && sibling.is('p,ul,ol,small,div') && !sibling.find('h1,h2,h3,h4,table,nav,footer').length) {
        adjacent.push(sibling); sibling = sibling[direction]();
      }
      if (direction === 'prev') adjacent.reverse();
      adjacent.forEach(addNote);
    }
    table.find('tfoot tr').each((_, row) => addNote(row));
    let unresolved = false;
    const described = (table.attr('aria-describedby') || '').split(/\s+/).filter(Boolean);
    for (const anchor of table.find('a[href^="#"]').toArray()) described.push($(anchor).attr('href').slice(1));
    for (const id of new Set(described)) {
      const note = $('[id]').toArray().find(node => $(node).attr('id') === id);
      if (!note) unresolved = true; else addNote(note);
    }
    const markers = [...new Set(table.find('sup').filter((_, node) => !$(node).find('a[href^="#"]').length).toArray().map(node => textOf($, node)).filter(Boolean))];
    for (const marker of markers) if (!notes.some(note => note.startsWith(marker) || note.startsWith('[' + marker + ']'))) unresolved = true;
    for (const marker of ['*', '†', '‡']) if (rows.some(row => row.some(value => value.includes(marker))) && !notes.some(note => note.includes(marker))) unresolved = true;
    const value = { title, headers, rows, notes, language, url: document.url.href };
    if (!unresolved && validTicketTable(value)) result.push(value);
    if (result.length === 2) break;
  }
  return result;
}
