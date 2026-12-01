import { validTicketDiagnostics } from './official-visitor-data.mjs';

const copy = {
  ru: { title: 'Проверка билетных источников', hint: 'Отсутствие извлечённой цены не означает, что билетов нет.',
    'no-website': 'В данных OSM не указан сайт места.', 'osm-unavailable': 'Не удалось подтвердить сайт по данным OSM.',
    'not-started': 'Проверка сайта не завершена.', checked: 'Результаты чтения страниц', limited: 'Достигнут лимит времени или объёма данных. Проверка неполная.',
    venue: 'Сайт места', provider: 'Билетный сервис', read: 'Страница прочитана', unavailable: 'Не удалось прочитать страницу',
    blocked: 'Перенаправление на другой домен не прочитано', deadline: 'Чтение прервано: закончился лимит времени', 'not-read': 'Страница не проверена: закончился лимит времени',
    date: 'Проверка', final: 'Открытая страница после перенаправления', from: 'Ссылка опубликована на сайте места',
    none: 'Поддерживаемые данные о билетах не найдены.', unusable: 'Структурированную разметку не удалось прочитать в поддерживаемом формате.',
    empty: 'В разметке нет поддерживаемых записей предложений билетов.',
    counts: page => `Фрагменты условий: ${page.facts}. Таблицы: ${page.tables}. Извлечено предложений: ${page.accepted}; записей в источнике: ${page.seen}.`,
    reasons: { 'unconfirmed-place': 'Место в публикации не сопоставлено с выбранным объектом.', 'unconfirmed-ticket': 'Карточка билета неоднозначна или не прошла проверку связи с местом.',
      'unconfirmed-link': 'Не подтверждена связь предложения с местом или основной страницей билета.', 'unsupported-price': 'Цена задана диапазоном или неподдерживаемой схемой.',
      'unsupported-conditions': 'Условия карточки билета пока не поддерживаются.', 'conflicting-conditions': 'В карточке расходятся цены или условия.',
      'invalid-values': 'Данные о цене или условиях неполны либо не прошли проверку.', 'not-admission': 'Не подтверждено, что это предложение входного билета.',
      'unlinked-origin': 'Ссылка выходит за пределы подтверждённого источника.' } },
  en: { title: 'Ticket source checks', hint: 'A missing price does not mean there are no tickets.',
    'no-website': 'No venue website is recorded in OSM.', 'osm-unavailable': 'The venue website could not be confirmed from OSM.',
    'not-started': 'The website check did not finish.', checked: 'Page reading results', limited: 'A time or data limit was reached. Checks are incomplete.',
    venue: 'Venue website', provider: 'Ticket provider', read: 'Page read', unavailable: 'Page could not be read',
    blocked: 'A redirect to another domain was not read', deadline: 'Reading stopped at the time limit', 'not-read': 'Page not checked: time limit reached',
    date: 'Checked', final: 'Page opened after redirect', from: 'Link published on the venue website',
    none: 'No supported ticket data found.', unusable: 'Structured data could not be read in a supported format.', empty: 'No supported ticket offer records in the structured data.',
    counts: page => `Condition passages: ${page.facts}. Tables: ${page.tables}. Extracted offers: ${page.accepted}; source records: ${page.seen}.`,
    reasons: { 'unconfirmed-place': 'The published venue could not be matched to the selected place.', 'unconfirmed-ticket': 'The ticket card is ambiguous or could not be linked to the venue.',
      'unconfirmed-link': 'The offer could not be linked to the venue or primary ticket page.', 'unsupported-price': 'The price uses a range or unsupported specification.',
      'unsupported-conditions': 'The ticket card has unsupported conditions.', 'conflicting-conditions': 'The card contains conflicting prices or conditions.',
      'invalid-values': 'Price or condition data is incomplete or failed validation.', 'not-admission': 'An admission-ticket purpose could not be confirmed.',
      'unlinked-origin': 'The link goes outside the confirmed source.' } },
};

export function renderTicketDiagnostics(value, source, language) {
  if (!validTicketDiagnostics(value, source)) return null;
  const text = copy[language], element = document.createElement('details');element.className = 'ticket-diagnostics';
  const summary = document.createElement('summary');summary.textContent = text.title;element.append(summary);
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  const paragraph = (parent, content, className) => { const p = document.createElement('p');p.textContent = content;if (className) p.className = className;parent.append(p);return p; };
  const link = (parent, url, label = url) => { const a = document.createElement('a');a.href = url;a.textContent = label;parent.append(a); };
  paragraph(element, text[value.state]);paragraph(element, text.date + ': ' + date.format(value.checkedAt), 'ticket-check-date');
  if (value.limited) paragraph(element, text.limited);
  const pages = document.createElement('ul');pages.className = 'ticket-diagnostics-list';
  for (const page of value.pages) {
    const item = document.createElement('li');item.dataset.state = page.state;
    paragraph(item, text[page.kind] + ' · ' + text[page.state]);link(item, page.url);
    if (page.finalUrl && page.finalUrl !== page.url) link(paragraph(item, text.final + ': '), page.finalUrl);
    if (page.referral) link(paragraph(item, text.from + ': '), page.referral.from);
    paragraph(item, text.date + ': ' + date.format(page.checkedAt), 'ticket-check-date');
    if (page.state === 'read') {
      paragraph(item, text.counts(page));
      if (page.schema === 'unusable') paragraph(item, text.unusable);
      else if (!page.seen && !page.facts && !page.tables) paragraph(item, page.schema === 'none' ? text.none : text.empty);
      for (const reason of new Set(page.reasons)) {
        if (page.reasons.includes('unconfirmed-place') && ['unconfirmed-link', 'unconfirmed-ticket'].includes(reason)) continue;
        paragraph(item, text.reasons[reason]);
      }
    }
    pages.append(item);
  }
  element.append(pages);paragraph(element, text.hint);return element;
}
