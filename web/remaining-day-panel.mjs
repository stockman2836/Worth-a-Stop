import { replanRemainingDay } from './remaining-day.mjs';
import { localClock } from './opening-hours.mjs';
import { todayIn } from './day-agenda.mjs';
import { placeName } from './place-name.mjs';
import { withTripEndpoints } from './return-trip.mjs';
import { iconLabel } from './icons.mjs';
import { remainingAlternativesPanel } from './remaining-alternatives-panel.mjs';
import { renderVisitTip } from './visit-tip.mjs';
import { renderPlaceKnowledge } from './place-knowledge.mjs';

const copy = {
  ru: { title: 'Планы изменились? Пересобрать остаток дня', time: 'Продолжить с (местное время)', now: 'Сейчас', pick: 'Где я сейчас — выбрать на карте',
    point: 'Новая точка старта', missing: 'Выбери текущую точку на карте.', picking: 'Нажми на карту. Сохранённый старт пока не изменится.',
    hint: 'Отметь пройденные остановки кнопкой «Выполнено». Обязательные места, непройденные события, сохранённые паузы и срок возвращения сохранятся. Необязательные места могут не войти в предложение.',
    run: 'Пересобрать остаток дня', cancel: 'Отменить', checking: 'Проверяю оставшиеся остановки и переходы…',
    changed: 'План или условия изменились. Повтори пересчёт.', cancelled: 'Пересчёт отменён. Текущий план сохранён.',
    error: 'Не удалось проверить оставшийся день. Попробуй ещё раз.', timeout: 'Проверка заняла слишком много времени. Попробуй ещё раз.',
    conflict: 'Не удалось подтвердить оставшийся маршрут. Текущий план сохранён.',
    reasons: { 'source-status': 'Источник сообщил об отмене, переносе или недоступности остановки. Проверь статус и убери или измени обязательство.', 'time-zone': 'Нужен известный часовой пояс города.', 'time-window': 'Укажи время не раньше сохранённого старта и до окончания прогулки в выбранную дату. Неоднозначное время при переводе часов не принимается.',
      'current-point': 'Выбери текущую точку на карте.', settings: 'Проверь темп прогулки и настройки возвращения.',
      'event-missed': 'К началу этого события уже не успеть или его время неизвестно. Удали его из оставшегося плана либо отметь выполненным, если уже посетил.',
      location: 'У остановки нет координат. Добавь её повторно из подборки.', route: 'Пеший переход не удалось подтвердить. Попробуй позже или измени текущую точку.',
      'walk-limit': 'Переход превышает лимит выбранного темпа.', return: 'Не успеть к сроку возвращения с учётом запаса. Измени время или точку возвращения.',
      pause: 'Пауза не помещается в своё окно. Если уже отдохнул или пообедал — отметь её выполненной; иначе измени или убери её.',
      'closed-arrival': 'В проверенном варианте место закрыто к прибытию.', 'closes-during': 'В проверенном варианте место закрывается до ухода.',
      break: 'Посещение пересекает перерыв в работе.', 'unknown-time': 'Не удалось проверить время посещения.', time: 'В проверенном варианте не хватает времени на все обязательные остановки.',
      'search-limit': 'Достигнут лимит проверок. Это не означает, что маршрут невозможен; попробуй другие условия.' },
    suggestion: 'Оставшийся день — предложение', apply: 'Применить оставшийся маршрут', map: 'Показать предложение на карте',
    applied: 'Оставшийся маршрут применён. Старт и время обновлены, пройденное сохранено в истории.',
    note: 'Использованы сохранённые данные выбранных остановок; переходы проверены заново. Исходный план изменится после применения.',
    replacementNote: 'Добавленные замены взяты из подборки OSM; их часы работы и все последующие остановки проверены заново.',
    replacementStale: 'Для замен использована сохранённая подборка мест.',
    unknown: 'У некоторых остановок часы работы требуют проверки по источнику.', fits: 'Открыто на всё посещение', partial: 'Проверены не все варианты или переходы.',
    removed: 'Не вошли в предложение', removedNote: 'Эти необязательные остановки будут убраны из оставшегося плана только после применения.',
    returnTitle: 'Возвращение', origin: 'Текущая точка', required: 'Обязательно', event: 'Событие', pause: 'Пауза',
    wait: n => `Ожидание: ${n} мин`, walk: n => `Пешком: ${n} мин`,
    summary: (n, t) => `Осталось остановок: ${n} · Завершение: ${t}`,
    returned: (t, by) => `Возвращение: ${t} · Прибыть не позже ${by}`, finished: 'Посещений больше нет. Проверь дорогу обратно, если возвращение включено.' },
  en: { title: 'Plans changed? Rebuild the remaining day', time: 'Continue from (local time)', now: 'Now', pick: 'Choose my current point on the map',
    point: 'New starting point', missing: 'Choose your current point on the map.', picking: 'Click the map. Your saved start stays unchanged for now.',
    hint: 'Mark visited stops Completed. Must-visit places, remaining events, saved breaks and the return deadline are preserved. Optional places may be omitted from the suggestion.',
    run: 'Rebuild the remaining day', cancel: 'Cancel', checking: 'Checking remaining stops and walking routes…',
    changed: 'The plan or settings changed. Recalculate the suggestion.', cancelled: 'Replanning cancelled. Your current itinerary is preserved.',
    error: 'Could not check the remaining day. Try again.', timeout: 'The check took too long. Try again.',
    conflict: 'The remaining route could not be confirmed. Your current itinerary is preserved.',
    reasons: { 'source-status': 'The source reports a cancellation, postponement or unavailable stop. Review the status and remove or change the commitment.', 'time-zone': 'A known city time zone is needed.', 'time-window': 'Choose a time no earlier than the saved start and before the finish on the selected date. Ambiguous daylight-saving times are rejected.',
      'current-point': 'Choose your current point on the map.', settings: 'Check the walking pace and return settings.',
      'event-missed': 'The session has already started or its times are unknown. Remove it from the remaining plan, or mark it completed if you attended.',
      location: 'A stop has no coordinates. Add it again from the suggestions.', route: 'A walking route could not be verified. Try later or change your current point.',
      'walk-limit': 'A walk exceeds the selected pace limit.', return: 'The return would miss its deadline including the buffer. Change the return time or point.',
      pause: 'The break no longer fits its window. Mark it completed if already taken; otherwise change or remove it.',
      'closed-arrival': 'A place is closed on arrival in the checked option.', 'closes-during': 'A place closes before departure in the checked option.',
      break: 'A visit crosses a closure.', 'unknown-time': 'The visit time could not be checked.', time: 'The checked option leaves too little time for all commitments.',
      'search-limit': 'The search reached its check limit. This does not prove the route impossible; try different settings.' },
    suggestion: 'Remaining day — suggestion', apply: 'Apply remaining route', map: 'Preview remaining route on map',
    applied: 'Remaining route applied. Start and time updated; completed stops kept in history.',
    note: 'Uses saved data for your chosen stops; walking routes are checked again. Your itinerary changes only after applying.',
    replacementNote: 'Added replacements come from OSM suggestions; their hours and all later stops have been checked again.',
    replacementStale: 'Replacements use saved place suggestions.',
    unknown: 'Some opening hours need checking with the source.', fits: 'Open throughout the visit', partial: 'Some options or routes could not be checked.',
    removed: 'Omitted from the suggestion', removedNote: 'These optional stops are removed from the remaining itinerary only after applying.',
    returnTitle: 'Return', origin: 'Current point', required: 'Must visit', event: 'Event', pause: 'Break',
    wait: n => `Waiting: ${n} min`, walk: n => `Walking: ${n} min`,
    summary: (n, t) => `Remaining stops: ${n} · Finish: ${t}`,
    returned: (t, by) => `Return: ${t} · Arrive no later than ${by}`, finished: 'No visits remain. Check the walk back if return is enabled.' },
};

export function remainingDayPanel(city, language, itinerary, timeline, signal, getPreferences, storage) {
  const text = copy[language];
  const quick = language === 'ru' ? {
    title: 'Продолжить прогулку', hint: 'Укажи, где ты сейчас. Подберём оставшийся маршрут с учётом времени.',
    atStop: name => `Я у «${name}»`, editTime: 'Изменить время', details: 'Что сохранится при пересчёте',
    map: 'Другая точка на карте', today: 'Сегодня',
  } : {
    title: 'Continue your walk', hint: 'Choose where you are now. We’ll check what still fits your day.',
    atStop: name => `I’m at ${name}`, editTime: 'Change time', details: 'What replanning preserves',
    map: 'Another point on the map', today: 'Today',
  };
  const element = document.createElement('details'); element.className = 'remaining-day';
  const summary = document.createElement('summary'); iconLabel(summary, 'undo-2', quick.title);
  const hint = document.createElement('p'); hint.textContent = quick.hint;
  const explanation = document.createElement('details'); explanation.className = 'resume-explanation';
  const explanationTitle = document.createElement('summary'); explanationTitle.textContent = quick.details;
  const explanationText = document.createElement('p'); explanationText.textContent = text.hint;
  explanation.append(explanationTitle, explanationText);
  const fields = document.createElement('div'); fields.className = 'remaining-day-fields';
  const timeNote = document.createElement('p'); timeNote.className = 'resume-clock';
  const timeSettings = document.createElement('details'); timeSettings.className = 'resume-time-settings';
  const timeTitle = document.createElement('summary'); timeTitle.textContent = quick.editTime;
  const label = document.createElement('label'); label.className = 'day-picker';
  const time = document.createElement('input'); time.type = 'time'; time.step = '60'; time.className = 'resume-time'; label.append(text.time, time);
  const now = button(text.now, () => { manualTime = false; syncClock(true); invalidate(); }); now.className = 'resume-now';
  timeSettings.append(timeTitle, label, now);
  const pointNote = document.createElement('p'); pointNote.className = 'resume-point'; pointNote.setAttribute('role', 'status');
  const useStop = button('', () => {
    const stop = selectedStop();
    if (!stop?.location) return;
    cancelPointPick();
    point = { ...stop.location }; pointTitle = placeName(stop, language); showPoint(); invalidate();
  }); useStop.className = 'resume-at-stop';
  const pick = button(quick.map, () => {
    const revision = ++pickRevision, selectedDay = itinerary.context().day;
    picking = true;
    pointNote.textContent = text.picking;
    timeline.pickStart(value => {
      if (signal.aborted || revision !== pickRevision || selectedDay !== itinerary.context().day) return;
      picking = false;
      point = { ...value }; pointTitle = ''; showPoint(); invalidate();
      element.scrollIntoView({ block: 'nearest', behavior: 'auto' }); run.focus({ preventScroll: true });
    }, () => { if (revision === pickRevision) { picking = false; showPoint(); } }, 'resume');
  }); pick.className = 'pick-resume'; iconLabel(pick, 'map-pin', quick.map);
  const run = button(text.run, generate); run.className = 'replan-remaining'; iconLabel(run, 'route', text.run);
  const cancel = button(text.cancel, () => { clear(); message.textContent = text.cancelled; }); cancel.hidden = true;
  const message = document.createElement('p'); message.className = 'remaining-status'; message.setAttribute('role', 'status');
  const preview = document.createElement('section'); preview.className = 'remaining-preview auto-plan-preview'; preview.hidden = true;
  const title = document.createElement('h3'); title.textContent = text.suggestion;
  const note = document.createElement('p');
  const list = document.createElement('ol'); list.className = 'auto-plan-stops'; list.tabIndex = 0; list.setAttribute('aria-label', text.suggestion);
  const omitted = document.createElement('div'); omitted.className = 'remaining-omitted';
  const actions = document.createElement('div'); actions.className = 'itinerary-actions';
  const apply = button(text.apply, () => {
    if (!proposal || fingerprint() !== signature) { invalidate(); return; }
    try { itinerary.applyRemaining(proposal, expected); clear(); message.textContent = text.applied; }
    catch { clear(); message.textContent = text.changed; }
  }); apply.className = 'apply-remaining apply-auto-plan';
  const map = button(text.map, () => {
    if (!proposal || fingerprint() !== signature) { invalidate(); return; }
    timeline.showDraft(proposal.legs, withTripEndpoints(proposal.stops, point, expected.returnTrip, {
      originTitle: text.origin, returnTitle: text.returnTitle, deadline: proposal.returnTrip?.deadline, returnWhenEmpty: true }));
  }); map.className = 'preview-remaining';
  actions.append(apply, map); preview.append(title, list, omitted, actions, note);
  const pointChoices = document.createElement('div'); pointChoices.className = 'resume-point-choices'; pointChoices.append(useStop, pick);
  fields.append(timeNote, timeSettings, pointChoices, pointNote, run, cancel); element.append(summary, hint, fields, message, preview, explanation);
  const clock = new Intl.DateTimeFormat(language, { timeZone: city.timezone || 'UTC', hour: '2-digit', minute: '2-digit' });
  const coordinate = new Intl.NumberFormat(language, { maximumFractionDigits: 5 });
  const calendarDate = new Intl.DateTimeFormat(language, { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' });
  let day, point = null, pointTitle = '', active, expected, proposal, signature, manualTime = false, pickRevision = 0, picking = false;
  const replacements = remainingAlternativesPanel(language, signal, result => {
    if (!proposal || fingerprint() !== signature) { invalidate(); return false; }
    timeline.clearDraft(); renderProposal(result); return true;
  }, storage);
  omitted.after(replacements.element);
  function button(label, action) { const value = document.createElement('button'); value.type = 'button'; value.textContent = label; value.addEventListener('click', action); return value; }
  const fingerprint = () => JSON.stringify([itinerary.context(), time.value, point, getPreferences()]);
  function showPoint() { pointNote.textContent = point ? `${text.point}: ${pointTitle ? pointTitle + ' · ' : ''}${coordinate.format(point.latitude)} · ${coordinate.format(point.longitude)}` : text.missing; }
  function cancelPointPick() {
    ++pickRevision;
    const wasPicking = picking; picking = false;
    if (wasPicking) timeline.cancelStartSelection?.();
    showPoint();
  }
  function selectedStop() { return itinerary.context().stops.find(stop => !stop.completed && stop.id === itinerary.getSelectedStop?.()); }
  function syncStop() {
    const stop = selectedStop(); useStop.hidden = !stop?.location;
    useStop.textContent = stop ? quick.atStop(placeName(stop, language)) : '';
  }
  function syncClock(update = false) {
    const today = city.timezone && itinerary.context().day === todayIn(city.timezone);
    now.disabled = !today;
    if (update && today) time.value = localClock(city.timezone);
    timeNote.textContent = [today ? quick.today : calendarDate.format(new Date(day + 'T12:00:00Z')), time.value, city.timezone || 'UTC'].filter(Boolean).join(' · ');
  }
  function clear() {
    active?.abort(); active = proposal = expected = signature = undefined;
    replacements.clear();
    preview.hidden = true; list.replaceChildren(); omitted.replaceChildren(); run.disabled = false; cancel.hidden = true;
    message.removeAttribute('aria-busy'); timeline.clearDraft();
  }
  function invalidate() {
    if (!signature || fingerprint() === signature) return;
    clear(); message.textContent = text.changed;
  }
  function refresh() {
    const context = itinerary.context(); element.hidden = !context.stops.length;
    if (day !== context.day) {
      clear(); cancelPointPick();
      day = context.day; point = null; pointTitle = ''; manualTime = false;
      time.value = city.timezone && day === todayIn(city.timezone) ? localClock(city.timezone) : context.startTime;
      timeSettings.open = !city.timezone || day !== todayIn(city.timezone);
      showPoint(); message.textContent = '';
    }
    syncClock(); syncStop();
    invalidate();
  }
  function renderProposal(result) {
    proposal = result; list.replaceChildren(); omitted.replaceChildren();
    message.textContent = text.summary(result.stops.length, clock.format(result.finish));
    note.textContent = [text.note, result.replacements?.length && text.replacementNote, result.replacementStale && text.replacementStale,
      !result.stops.length && text.finished, result.unverifiedHours > 0 && text.unknown,
      (result.limited || result.failedRoutes || result.replacementIncomplete) && text.partial,
      result.returnTrip && text.returned(clock.format(result.returnTrip.arrival), clock.format(result.returnTrip.deadline))].filter(Boolean).join(' ');
    for (const entry of result.entries) {
      const item = document.createElement('li'); const when = document.createElement('span'); when.className = 'event-time';
      when.textContent = clock.format(entry.visitStart) + '–' + clock.format(entry.departure);
      const link = document.createElement('a'); link.href = entry.stop.url; link.textContent = placeName(entry.stop, language);
      const detail = document.createElement('p'); detail.dataset.hours = entry.hours;
      detail.textContent = [entry.stop.required && text.required, entry.stop.type === 'event' && text.event,
        entry.stop.type === 'pause' && text.pause, text.walk(entry.walkingMinutes), entry.waiting > 0 && text.wait(entry.waiting),
        (entry.hours === 'fits' || entry.venueHours === 'fits') && text.fits,
        (entry.hours === 'unknown' || entry.venueHours === 'unknown') && text.unknown].filter(Boolean).join(' · ');
      const tip = document.createElement('p');
      renderVisitTip(tip, entry.stop, entry, { day, timeZone: city.timezone, language, hours: entry.hours });
      item.append(when, link, detail); if (!tip.hidden) item.append(tip); list.append(item);
      const knowledge = document.createElement('details'); renderPlaceKnowledge(knowledge, entry.stop, language);
      if (!knowledge.hidden) item.append(knowledge);
    }
    if (result.removed.length) {
      const heading = document.createElement('h4'); heading.textContent = text.removed;
      const explanation = document.createElement('p'); explanation.textContent = text.removedNote;
      const removed = document.createElement('ul');
      for (const stop of result.removed) {
        const item = document.createElement('li'), link = document.createElement('a'); link.href = stop.url; link.textContent = placeName(stop, language); item.append(link);
        const replacement = result.replacements?.find(value => value.removedId === stop.id);
        const chosen = replacement && result.stops.find(value => value.id === replacement.stopId);
        if (chosen) { const added = document.createElement('a'); added.href = chosen.url; added.textContent = placeName(chosen, language); item.append(' → ', added); }
        removed.append(item);
      }
      omitted.append(heading, explanation, removed);
    }
    preview.hidden = false;
  }
  async function generate() {
    syncClock(!manualTime);
    if (picking) { message.textContent = text.missing; return; }
    if (!point) { message.textContent = text.missing; (useStop.hidden ? pick : useStop).focus(); return; }
    clear(); expected = itinerary.context(); signature = fingerprint();
    const controller = new AbortController(); active = controller;
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(90000)]);
    run.disabled = true; cancel.hidden = false; message.textContent = text.checking; message.setAttribute('aria-busy', 'true');
    try {
      const result = await replanRemainingDay(expected, { time: time.value, point }, { ...getPreferences(), timeZone: city.timezone }, { signal: combined });
      if (active !== controller || signal.aborted) return;
      if (fingerprint() !== signature) { invalidate(); return; }
      if (result.remainingConflict) {
        const { code, stop } = result.remainingConflict;
        message.textContent = [text.conflict, stop && (stop.type === 'return' ? text.returnTitle : placeName(stop, language)), text.reasons[code]].filter(Boolean).join(' ');
        if (code === 'time-window') { timeSettings.open = true; time.focus(); }
        return;
      }
      renderProposal(result);
      replacements.start(result, { ...getPreferences(), timeZone: city.timezone, savedStops: expected.stops });
    } catch (error) {
      if (active !== controller || signal.aborted) return;
      message.textContent = error.name === 'TimeoutError' ? text.timeout : text.error;
    } finally { if (active === controller) { active = undefined; run.disabled = false; cancel.hidden = true; message.removeAttribute('aria-busy'); } }
  }
  for (const name of ['input', 'change']) time.addEventListener(name, () => { manualTime = true; syncClock(); invalidate(); });
  element.addEventListener('toggle', () => {
    if (signal.aborted) return;
    if (element.open) { syncClock(!manualTime); syncStop(); invalidate(); }
    else {
      cancelPointPick();
      clear(); message.textContent = '';
    }
  });
  itinerary.onSelectionChange?.(syncStop);
  itinerary.onChange(refresh); signal.addEventListener('abort', clear, { once: true }); refresh();
  return { element, invalidate };
}
