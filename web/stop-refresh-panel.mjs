import { pauseVenue } from './planned-pause.mjs';
import { refreshSelectedStops } from './stop-refresh.mjs';
import { sourceBlocked } from './stop-verification.mjs';
import { placeName } from './place-name.mjs';
import { localInstant } from './opening-hours.mjs';
import { iconLabel } from './icons.mjs';
import { renderPlaceKnowledge } from './place-knowledge.mjs';
import { renderTicketDiagnostics } from './ticket-diagnostics.mjs';

const copy = {
  ru: { title: 'Актуальны ли выбранные остановки?', check: 'Проверить данные источников', cancel: 'Отменить', apply: 'Сохранить проверенные данные',
    hint: 'Проверяем только выбранные места, заведения и страницы событий. Пройденное не меняется. После сохранения часы и сеансы обновятся, порядок маршрута останется прежним.',
    checking: 'Проверяем выбранные источники…', ready: 'Сравни данные перед сохранением. Время проверки — момент получения публикации.',
    changed: 'План изменился. Повтори проверку.', cancelled: 'Проверка отменена. Сохранённые данные не изменены.', applied: 'Проверенные данные сохранены. Расписание пересчитывается; прежние предложения маршрута отменены.',
    zone: 'Для проверки нужен известный часовой пояс города.', error: 'Не удалось завершить проверку. Прежние данные сохранены.',
    unchanged: 'Без изменений в расписании', changedRow: 'Данные изменились', hours: 'Часы работы', missingHours: 'Не опубликованы', time: 'Сеанс', noTime: 'Время неизвестно',
    checked: 'Подтверждено источником', unavailable: 'Источник недоступен; прежние данные сохранены', 'not-found': 'Запись не найдена; это не подтверждает отмену', ambiguous: 'Не удалось однозначно сопоставить сеанс; прежнее время сохранено', unsupported: 'Этот источник пока не поддержан',
    availability: { available: 'По публикации доступно', cancelled: 'Событие отменено', postponed: 'Событие отложено', 'sold-out': 'Билеты распроданы', online: 'Событие онлайн', closed: 'Доступ закрыт', unknown: 'Доступность не подтверждена' },
    impact: (n, u) => `Конфликтов расписания: ${n}. Непроверенных времён и расписаний: ${u}.`,
    blocked: 'Источник сообщает о недоступной остановке. Перед пересборкой удали или измени это обязательство.', deadline: 'Обновлённый план выходит за срок окончания или возвращения.',
    duplicate: 'После обновления два сеанса совпадают. Убери лишнюю остановку и повтори проверку.', cooldown: 'Часть источников недоступна. Повтор будет доступен через минуту.' },
  en: { title: 'Are your selected stops up to date?', check: 'Check source data', cancel: 'Cancel', apply: 'Save checked data',
    hint: 'Checks only selected places, venues and event pages. Completed history stays unchanged. Saving updates hours and sessions while keeping the route order.',
    checking: 'Checking selected sources…', ready: 'Review the data before saving. Check times show when the publication was retrieved.',
    changed: 'The plan changed. Check again.', cancelled: 'Check cancelled. Saved data is unchanged.', applied: 'Checked data saved. Recalculating the schedule; previous route proposals are invalidated.',
    zone: 'A known city time zone is required.', error: 'The check could not finish. Previous data is retained.',
    unchanged: 'No schedule change', changedRow: 'Data changed', hours: 'Opening hours', missingHours: 'Not published', time: 'Session', noTime: 'Time unknown',
    checked: 'Confirmed by the source', unavailable: 'Source unavailable; previous data retained', 'not-found': 'Record not found; this does not confirm cancellation', ambiguous: 'The session cannot be matched unambiguously; previous times retained', unsupported: 'This source is not supported yet',
    availability: { available: 'Available according to publication', cancelled: 'Event cancelled', postponed: 'Event postponed', 'sold-out': 'Sold out', online: 'Online event', closed: 'Access closed', unknown: 'Availability unconfirmed' },
    impact: (n, u) => `Schedule conflicts: ${n}. Unverified times and hours: ${u}.`,
    blocked: 'A source reports an unavailable stop. Remove or change that commitment before rebuilding.', deadline: 'The updated plan exceeds its finish or return deadline.',
    duplicate: 'Two updated sessions coincide. Remove the duplicate stop and check again.', cooldown: 'Some sources are unavailable. Retry becomes available in a minute.' },
};

export function stopRefreshPanel(city, language, itinerary, signal) {
  const text = copy[language], element = document.createElement('details'); element.className = 'stop-refresh';
  const summary = document.createElement('summary'); summary.textContent = text.title;
  element.id = `stop-source-review-${city.id}-${language}`;
  const background = document.createElement('div'); background.className = 'background-source-check'; background.hidden = true;
  const backgroundStatus = document.createElement('p'); backgroundStatus.setAttribute('role', 'status');
  const backgroundAction = document.createElement('button'); backgroundAction.type = 'button'; backgroundAction.setAttribute('aria-controls', element.id);
  background.append(backgroundStatus, backgroundAction);
  const hint = document.createElement('p'); hint.textContent = text.hint;
  const run = document.createElement('button'); run.type = 'button'; run.className = 'check-stop-sources'; iconLabel(run, 'undo-2', text.check);
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = text.cancel; cancel.hidden = true;
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const impact = document.createElement('p'); impact.className = 'refresh-impact';
  const list = document.createElement('ul'); list.className = 'stop-refresh-results';
  const apply = document.createElement('button'); apply.type = 'button'; apply.className = 'apply-stop-refresh'; apply.textContent = text.apply; apply.hidden = true;
  element.append(summary, hint, run, cancel, status, impact, list, apply);
  const format = new Intl.DateTimeFormat(language, { timeZone: city.timezone || 'UTC', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  let active, expected, result, signature, timer, inBackground = false;
  const fingerprint = () => JSON.stringify(itinerary.context());
  function clear() { active?.abort(); active = expected = result = signature = undefined; clearTimeout(timer); list.replaceChildren(); impact.textContent = ''; apply.hidden = true; run.disabled = false; cancel.hidden = true; status.removeAttribute('aria-busy'); background.hidden = true; inBackground = false; }
  function refresh() {
    element.hidden = !itinerary.context().stops.some(stop => !stop.completed && (stop.type !== 'pause' || pauseVenue(stop)));
    if (signature && signature !== fingerprint()) { clear(); status.textContent = text.changed; }
  }
  async function checkSources(automatically = false) {
    clear(); if (signal.aborted) return;
    if (!city.timezone) { status.textContent = text.zone; return; }
    if (automatically && !itinerary.context().stops.some(stop => stop.type === 'place' && !stop.completed)) return;
    inBackground = automatically;
    if (automatically) {
      background.hidden = false;
      backgroundStatus.textContent = language === 'ru' ? 'План готов. Проверяем сайты и данные выбранных мест…' : 'Your plan is ready. Checking websites and data for its places…';
      backgroundAction.textContent = text.cancel;
    }
    expected = itinerary.context(); signature = fingerprint();
    const controller = new AbortController(); active = controller;
    run.disabled = true; cancel.hidden = false; status.textContent = text.checking; status.setAttribute('aria-busy', 'true');
    try {
      const checked = await refreshSelectedStops(expected.stops, city.timezone, { placesOnly: automatically,
        signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60000)]) });
      if (active !== controller || signal.aborted) return;
      if (fingerprint() !== signature) { refresh(); return; }
      result = checked;
      for (const row of result.rows) {
        const item = document.createElement('li'); item.dataset.state = row.state;
        const link = document.createElement('a'); link.href = row.after.verification.source; link.textContent = placeName(row.before, language);
        const state = document.createElement('p'); state.textContent = [text[row.state], text.availability[row.after.verification.availability], row.changed ? text.changedRow : text.unchanged].join(' · ');
        const old = row.before, next = row.after;
        const data = document.createElement('p');
        const session = stop => Number.isFinite(stop.start) && Number.isFinite(stop.end) ? format.format(stop.start) + ' – ' + format.format(stop.end) : text.noTime;
        data.textContent = old.type === 'event' ? `${text.time}: ${session(old)} → ${session(next)}` : `${text.hours}: ${old.hours || text.missingHours} → ${next.hours || text.missingHours}`;
        const time = document.createElement('p'); time.textContent = next.verification.confirmedAt === null ? '' : text.checked + ': ' + format.format(next.verification.confirmedAt);
        item.append(link, state, data, time); list.append(item);
        if (old.visitorInfo?.fee !== next.visitorInfo?.fee || old.visitorInfo?.reservation !== next.visitorInfo?.reservation ||
            JSON.stringify(old.officialInfo) !== JSON.stringify(next.officialInfo)) {
          for (const [stop, caption] of [[old, language === 'ru' ? 'Было' : 'Before'], [next, language === 'ru' ? 'Стало' : 'After']]) {
            const title = document.createElement('p'); title.textContent = caption;
            const knowledge = document.createElement('details'); renderPlaceKnowledge(knowledge, { ...stop, reference: undefined }, language, { diagnostics: false });
            knowledge.open = true;
            if (knowledge.hidden) title.textContent += language === 'ru' ? ': сведения не указаны' : ': not specified';
            item.append(title, knowledge);
          }
        }
        const diagnostics = old.type === 'place' && renderTicketDiagnostics(row.ticketDiagnostics, old.url, language);
        if (diagnostics) item.append(diagnostics);
        if (['unavailable', 'incomplete'].includes(row.officialState)) {
          const note = document.createElement('p');
          note.textContent = language === 'ru' ? 'Сайт места прочитан не полностью. Прежние сведения не удаляются из-за недоступности страницы.' :
            'The place website could not be fully read. Page failures do not remove earlier information.';
          item.append(note);
        }
      }
      const assessment = itinerary.previewRefresh(result.stops);
      const blocked = result.stops.some(stop => !stop.completed && sourceBlocked(stop));
      const end = localInstant(expected.day, expected.endTime, city.timezone);
      const overrun = Number.isFinite(end) && Number.isFinite(assessment.finish) && assessment.finish > end - (expected.returnTrip?.bufferMinutes ?? 0) * 60000;
      impact.dataset.state = blocked || overrun || assessment.conflicts || result.duplicate ? 'conflict' : assessment.unknown ? 'unknown' : 'fits';
      impact.textContent = [text.impact(assessment.conflicts, assessment.unknown), blocked && text.blocked,
        overrun && text.deadline,
        result.duplicate && text.duplicate].filter(Boolean).join(' ');
      apply.hidden = !result.rows.length || result.duplicate;
      status.textContent = text.ready;
      if (automatically) {
        const unavailable = result.rows.some(row => row.state !== 'checked' || ['unavailable', 'incomplete'].includes(row.officialState));
        backgroundStatus.textContent = language === 'ru' ?
          (unavailable ? 'Проверка мест завершена частично. Сохранённый план не изменён.' : 'Данные мест проверены. Посмотри результат перед сохранением изменений.') :
          (unavailable ? 'Place checks are incomplete. Your saved plan is unchanged.' : 'Place data checked. Review the results before saving changes.');
        backgroundAction.textContent = language === 'ru' ? 'Посмотреть сведения' : 'Review information';
      }
      if (result.rows.some(row => row.state === 'unavailable')) { status.textContent += ' ' + text.cooldown; timer = setTimeout(() => { if (!signal.aborted) run.disabled = false; }, 60000); }
      else run.disabled = false;
    } catch { if (active === controller && !signal.aborted) {
      status.textContent = text.error;
      if (automatically) { backgroundStatus.textContent = text.error; backgroundAction.textContent = language === 'ru' ? 'Открыть проверку' : 'Open source checks'; }
    } }
    finally { if (active === controller) { active = undefined; cancel.hidden = true; status.removeAttribute('aria-busy'); if (!result) run.disabled = false; } }
  }
  run.addEventListener('click', () => { void checkSources(); });
  backgroundAction.addEventListener('click', () => {
    if (active && inBackground) { clear(); status.textContent = text.cancelled; return; }
    for (let parent = element; parent; parent = parent.parentElement) if (parent.tagName === 'DETAILS') parent.open = true;
    summary.focus(); element.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  });
  cancel.addEventListener('click', () => { clear(); status.textContent = text.cancelled; });
  apply.addEventListener('click', () => {
    if (!result || signature !== fingerprint()) { refresh(); return; }
    try { itinerary.applyRefresh(result.stops, expected); clear(); status.textContent = text.applied; }
    catch { clear(); status.textContent = text.changed; }
  });
  itinerary.onChange(refresh); signal.addEventListener('abort', clear, { once: true }); refresh();
  itinerary.onPlanApplied?.(() => { void checkSources(true); });
  return { element, background };
}
