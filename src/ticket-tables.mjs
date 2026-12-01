import { validTicketTable } from './official-visitor-data.mjs';

const ticketTopic = /ticket|admission|entrance|билет|вход|bigliett|billet|eintritt|entradas?/iu;
const currency = /[€$£₽¥]|\b(?:EUR|USD|GBP|RUB|JPY|AED|CHF|CZK|PLN|HUF)\b|руб|евро/iu;
const free = /\b(?:free|gratis|gratuit|kostenlos)\b|бесплатн/iu;
const textOf = ($, node) => {
  const copy = $(node).clone(); copy.find('br').replaceWith(' '); copy.find('p,li,div').append(' ');
  copy.find('sup').each((_, marker) => { $(marker).replaceWith('[' + $(marker).text().trim() + ']'); });
  return copy.text().replace(/\s+/g, ' ').trim();
};

// Resolve only a complete rectangular header. Keep every level of each
// column's published label; a spanning cell contributes once per column.
function columnHeaders($, rows) {
  if (!rows.length || rows.length > 4) return null;
  const grid = rows.map(() => []);
  for (const [rowIndex, row] of rows.entries()) {
    let column = 0;
    for (const cell of $(row).children('th').toArray()) {
      while (grid[rowIndex][column]) column++;
      const span = attribute => {
        const value = $(cell).attr(attribute) ?? '1';
        return /^[1-6]$/.test(value) ? Number(value) : 0;
      };
      const height = span('rowspan'), width = span('colspan');
      if (!height || !width || rowIndex + height > rows.length || column + width > 6 ||
          ['row', 'rowgroup'].includes($(cell).attr('scope'))) return null;
      for (let r = rowIndex; r < rowIndex + height; r++) for (let c = column; c < column + width; c++) {
        if (grid[r][c]) return null;
        grid[r][c] = cell;
      }
      column += width;
    }
  }
  const width = grid[0].length;
  if (width < 2 || grid.some(row => row.length !== width || Array.from({ length: width }, (_, index) => !row[index]).some(Boolean))) return null;
  return Array.from({ length: width }, (_, column) => [...new Set(grid.map(row => row[column]))]
    .map(cell => textOf($, cell)).filter(Boolean).join(' / '));
}

// Preserve a complete small publication, not one guessed universal price.
// Unsupported body spans, unresolved footnotes and oversized sections are omitted
// as a whole rather than silently dropping visitor categories or conditions.
export function ticketTables($, document, language) {
  const result = [];
  let heading = '';
  for (const node of $('h1,h2,h3,h4,table').toArray()) {
    if (node.tagName !== 'table') { heading = textOf($, node); continue; }
    const table = $(node);
    if (table.parents('table').length || table.find('table,del,s').length) continue;
    const caption = textOf($, table.children('caption'));
    const title = caption || heading;
    const allRows = table.find('tr').filter((_, row) => !$(row).parents('tfoot').length).toArray();
    if (!allRows.length || allRows.length > 28) continue;
    const cells = row => $(row).children('th,td').toArray().map(cell => textOf($, cell));
    const declaredHeaders = table.find('thead tr').toArray();
    const headerRows = [];
    for (const row of allRows) {
      if (declaredHeaders.length && !declaredHeaders.includes(row)) break;
      if (!$(row).children('th').length || $(row).children('td').length) break;
      headerRows.push(row);
    }
    // A declared header containing data cells or appearing after body rows
    // cannot safely be reinterpreted as a visitor category.
    if (declaredHeaders.some(row => !headerRows.includes(row))) continue;
    const hasHeader = headerRows.length > 0;
    const headers = hasHeader ? columnHeaders($, headerRows) : ['', ''];
    const bodyRows = allRows.slice(headerRows.length);
    if (!headers || bodyRows.some(row => $(row).children('th,td').toArray().some(cell =>
      ['rowspan', 'colspan'].some(attribute => $(cell).attr(attribute) !== undefined && $(cell).attr(attribute) !== '1')))) continue;
    const rows = bodyRows.map(cells);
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
