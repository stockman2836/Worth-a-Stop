import { placeKnowledge } from './place-knowledge-data.mjs';

export function renderPlaceKnowledge(element, place, language) {
  const open = element.open, entries = placeKnowledge(place, language);
  element.className = 'place-knowledge'; element.hidden = !entries.length; element.replaceChildren();
  if (!entries.length) return;
  const summary = document.createElement('summary'); summary.textContent = language === 'ru' ? 'О месте' : 'About this place';
  element.append(summary); element.open = open;
  for (const entry of entries) {
    const paragraph = document.createElement('p'); paragraph.className = 'place-knowledge-fact';
    paragraph.lang = entry.language; paragraph.textContent = entry.text;
    const source = document.createElement('a'); source.href = entry.source;
    source.textContent = entry.publisher + (entry.language !== language ? ` (${entry.language.toUpperCase()})` : '');
    paragraph.append(' ', source); element.append(paragraph);
  }
  const dates = [...new Map(entries.map(entry => [entry.publisher, entry])).values()];
  const note = document.createElement('p'); note.className = 'place-knowledge-date';
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium' });
  note.textContent = dates.map(entry => entry.publisher + ': ' + (entry.checkedAt === null ?
    (language === 'ru' ? 'дата получения не указана' : 'retrieval date unavailable') :
    (language === 'ru' ? 'получено ' : 'retrieved ') + date.format(entry.checkedAt))).join(' · ');
  element.append(note);
}
