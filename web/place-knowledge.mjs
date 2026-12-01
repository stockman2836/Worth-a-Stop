import { placeKnowledge } from './place-knowledge-data.mjs';
import { renderTicketDiagnostics } from './ticket-diagnostics.mjs';

export function renderPlaceKnowledge(element, place, language, { diagnostics = true } = {}) {
  const open = element.open, entries = placeKnowledge(place, language);
  const moreOpen = Boolean(element.querySelector('.place-knowledge-more')?.open);
  const generalOpen = Boolean(element.querySelector('.place-knowledge-general')?.open);
  const report = diagnostics ? renderTicketDiagnostics(place.ticketDiagnostics, place.url, language) : null;
  if (report) report.open = Boolean(element.querySelector('.ticket-diagnostics')?.open);
  element.className = 'place-knowledge'; element.hidden = !entries.length && !report; element.replaceChildren();
  if (element.hidden) return;
  const summary = document.createElement('summary'); summary.textContent = language === 'ru' ? 'О месте' : 'About this place';
  element.append(summary); element.open = open;
  const extraCount = entries.filter(entry => entry.kind === 'official' && !entry.general).length - 3;
  const generalCount = entries.filter(entry => entry.general).length;
  let officialCount = 0, more, general;
  for (const entry of entries) {
    let target = element;
    if (entry.general) {
      if (!general) {
        general = document.createElement('details'); general.className = 'place-knowledge-general'; general.open = generalOpen;
        const label = document.createElement('summary'); label.lang = language;
        label.textContent = language === 'ru' ? `Общая публикация сайта (${generalCount})` : `General website publication (${generalCount})`;
        const note = document.createElement('p'); note.lang = language;
        note.textContent = language === 'ru' ? 'Связь этих условий с выбранным местом не подтверждена. Проверьте филиал по ссылке на источник.' :
          'These conditions are not confirmed for this place. Check the branch in the linked source.';
        general.append(label, note); element.append(general);
      }
      target = general;
    }
    const paragraph = document.createElement('p'); paragraph.className = 'place-knowledge-fact';
    paragraph.lang = entry.language;
    if (entry.kind === 'ticket-table') {
      const figure = document.createElement('figure'); figure.className = 'ticket-publication'; figure.lang = entry.language;
      const scroll = document.createElement('div'); scroll.className = 'ticket-table-scroll'; scroll.tabIndex = 0; scroll.lang = language;
      scroll.setAttribute('role', 'region'); scroll.setAttribute('aria-label', language === 'ru' ? 'Цены из источника' : 'Published ticket prices');
      const table = document.createElement('table'); table.lang = entry.language;
      const caption = document.createElement('caption'); caption.textContent = entry.table.title; table.append(caption);
      const head = document.createElement('thead'), heading = document.createElement('tr');
      const fallbackHeaders = language === 'ru' ? ['Категория посетителей', 'Цена из публикации'] : ['Visitor category', 'Published price'];
      const noSourceHeaders = entry.table.headers.every(header => !header);
      entry.table.headers.forEach((value, index) => { const cell = document.createElement('th'); cell.scope = 'col';
        if (entry.labelsLanguage || noSourceHeaders) cell.lang = entry.labelsLanguage || language;
        cell.textContent = value || (noSourceHeaders ? fallbackHeaders[index] : ''); heading.append(cell); });
      head.append(heading); table.append(head);
      const body = document.createElement('tbody');
      for (const [rowIndex, row] of entry.table.rows.entries()) {
        const line = document.createElement('tr');
        row.forEach((value, index) => { const cell = document.createElement(index ? 'td' : 'th'); if (!index) { cell.scope = 'row'; if (entry.labelsLanguage) cell.lang = entry.labelsLanguage; }
          else if (entry.valueLanguages?.[rowIndex]) cell.lang = entry.valueLanguages[rowIndex]; cell.textContent = value; line.append(cell); });
        body.append(line);
      }
      table.append(body); scroll.append(table); figure.append(scroll);
      for (const note of entry.table.notes) { const text = document.createElement('p'); text.className = 'ticket-table-note'; text.textContent = note; figure.append(text); }
      target.append(figure);
    } else if (entry.context) {
      const context = document.createElement('span'); context.className = 'place-knowledge-context'; context.textContent = entry.context.join(' / ');
      const quote = document.createElement('span'); quote.className = 'place-knowledge-quote'; quote.textContent = entry.text;
      paragraph.append(context, quote);
    } else paragraph.textContent = entry.text;
    const source = document.createElement('a'); source.href = entry.source;
    source.lang = language;
    source.textContent = entry.publisher + (entry.language !== language ? ` (${entry.language.toUpperCase()})` : '');
    paragraph.append(' ', source);
    if (entry.referral) {
      const venue = document.createElement('a'); venue.href = entry.referral.from; venue.lang = language;
      venue.textContent = language === 'ru' ? 'По ссылке с сайта места' : 'Linked from the venue website';
      paragraph.append(' · ', venue);
    }
    if (entry.kind === 'official' && !entry.general && ++officialCount > 3) {
      if (!more) {
        more = document.createElement('details'); more.className = 'place-knowledge-more'; more.open = moreOpen;
        const label = document.createElement('summary'); label.lang = language;
        label.textContent = language === 'ru' ? `Ещё условия с сайта (${extraCount})` : `More website conditions (${extraCount})`;
        more.append(label); element.append(more);
      }
      more.append(paragraph);
    } else target.append(paragraph);
  }
  const dates = [...new Map(entries.map(entry => [entry.publisher, entry])).values()];
  const note = document.createElement('p'); note.className = 'place-knowledge-date';
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  note.textContent = dates.map(entry => entry.publisher + ': ' + (entry.checkedAt === null ?
    (language === 'ru' ? 'дата получения не указана' : 'retrieval date unavailable') :
    (language === 'ru' ? 'получено ' : 'retrieved ') + date.format(entry.checkedAt))).join(' · ');
  if (dates.length) element.append(note);
  if (report) element.append(report);
}
