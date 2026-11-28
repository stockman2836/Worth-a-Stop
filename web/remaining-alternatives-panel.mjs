import { findRemainingAlternatives, nextOmittedPlace } from './remaining-alternatives.mjs';
import { placeName } from './place-name.mjs';
import { diagnostic } from './diagnostics.mjs';

const copy = {
  ru: { title: 'Что посмотреть вместо пропущенного', find: 'Подобрать замену по пути', undo: 'Отменить последнюю замену',
    target: name => `Вместо: ${name}`, chosen: n => `Выбрано замен: ${n}. Сохранённый маршрут изменится после применения.`,
    loading: 'Ищем места около нескольких точек маршрута и проверяем расписание и переходы…',
    ready: 'До трёх проверенных вариантов. Выбери один для текущего предложения.',
    empty: 'Среди полученных мест нет новых вариантов. Исходное предложение доступно.',
    'no-fit': 'Проверенные варианты не помещаются в расписание, паузу или возвращение. Исходное предложение доступно.',
    unavailable: 'Источники мест или пешие переходы временно недоступны. Предложение можно применить без замены.',
    incomplete: 'Проверена только часть вариантов; подборка может быть неполной.', stale: 'Использована сохранённая подборка мест.',
    done: 'Для всех пропущенных мест выбраны замены.', retry: 'Повторить поиск',
    fits: 'Открыто на всё посещение', unknown: 'Часы требуют проверки', source: 'Источник OSM',
    walking: n => `Изменение ходьбы: ${n} мин`, finish: n => `Изменение времени завершения: ${n} мин`,
    visit: n => `Посещение ≈ ${n} мин`, match: 'По твоим интересам',
    scope: 'До трёх участков маршрута, поиск в пределах 2 км от каждой точки. Выбор ничего не бронирует.' },
  en: { title: 'What to see instead', find: 'Find a replacement along the route', undo: 'Undo the last replacement',
    target: name => `Instead of: ${name}`, chosen: n => `Replacements chosen: ${n}. Your saved itinerary changes after applying.`,
    loading: 'Finding places near sampled route points and checking schedules and walks…',
    ready: 'Up to three checked options. Choose one for the current suggestion.',
    empty: 'No new candidates among the returned places. The original suggestion remains available.',
    'no-fit': 'Checked options do not fit the schedule, break or return. The original suggestion remains available.',
    unavailable: 'Place sources or walking routes are temporarily unavailable. You can apply the suggestion without a replacement.',
    incomplete: 'Only some options could be checked; suggestions may be incomplete.', stale: 'Using saved place suggestions.',
    done: 'All omitted places have selected replacements.', retry: 'Retry search',
    fits: 'Open throughout the visit', unknown: 'Opening hours need checking', source: 'OSM source',
    walking: n => `Walking change: ${n} min`, finish: n => `Finish time change: ${n} min`,
    visit: n => `Visit ≈ ${n} min`, match: 'Matches your interests',
    scope: 'Up to three sampled route points, searching within 2 km of each. Selection does not book admission.' },
};

export function remainingAlternativesPanel(language, signal, onSelect, storage) {
  const text = copy[language], element = document.createElement('section'); element.className = 'remaining-alternatives'; element.hidden = true;
  const heading = document.createElement('h4'); heading.textContent = text.title;
  const selection = document.createElement('p'), targetNote = document.createElement('p');
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const scope = document.createElement('p'); scope.textContent = text.scope;
  const list = document.createElement('ul'); list.className = 'remaining-alternatives-list';
  const search = document.createElement('button'); search.type = 'button'; search.className = 'find-remaining-alternative'; search.textContent = text.find;
  const undo = document.createElement('button'); undo.type = 'button'; undo.className = 'undo-remaining-alternative'; undo.textContent = text.undo; undo.hidden = true;
  element.append(heading, selection, targetNote, search, undo, status, list, scope);
  let current, context, controller, retryTimer, generation = 0, history = [];
  function cancel() { generation++; controller?.abort(); controller = undefined; clearTimeout(retryTimer); status.removeAttribute('aria-busy'); }
  function clear() { cancel(); current = context = undefined; history = []; list.replaceChildren(); element.hidden = true; }
  function refresh() {
    const target = current && nextOmittedPlace(current);
    element.hidden = !target && !history.length;
    targetNote.textContent = target ? text.target(placeName(target, language)) : text.done;
    selection.textContent = history.length ? text.chosen(history.length) : '';
    search.hidden = !target; search.disabled = false; search.textContent = text.find;
    undo.hidden = !history.length; list.replaceChildren(); status.textContent = '';
  }
  function select(plan) {
    if (signal.aborted || onSelect(plan) === false) return false;
    cancel(); current = plan; refresh(); return true;
  }
  search.addEventListener('click', async () => {
    if (!current || !nextOmittedPlace(current) || signal.aborted) return;
    cancel(); const token = generation; controller = new AbortController();
    const active = () => !signal.aborted && token === generation;
    const base = current;
    search.disabled = true; status.textContent = text.loading; status.setAttribute('aria-busy', 'true'); list.replaceChildren();
    let result;
    try { result = await findRemainingAlternatives(base, context, { storage, signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60000)]) }); }
    catch { if (!active()) return; result = { state: 'unavailable', options: [], retryAt: Date.now() + 60000 }; }
    if (!active()) return;
    status.removeAttribute('aria-busy');
    status.textContent = [text[result.state] ?? text.unavailable, result.incomplete && text.incomplete, result.stale && text.stale].filter(Boolean).join(' ');
    diagnostic('remaining-alternatives', 'options', { state: result.state, count: result.options.length, incomplete: Boolean(result.incomplete), stale: Boolean(result.stale) });
    for (const option of result.options) {
      const item = document.createElement('li'), choose = document.createElement('button');
      choose.type = 'button'; choose.className = 'choose-remaining-alternative'; choose.textContent = placeName(option.stop, language);
      choose.addEventListener('click', () => { if (!active()) return; history.push(base); if (!select(option.plan)) history.pop(); });
      const reason = document.createElement('p'); reason.dataset.hours = option.hours;
      reason.textContent = [option.hours === 'fits' ? text.fits : text.unknown, option.interests.length && text.match,
        text.visit(option.stop.duration), text.walking(option.walkingDifference), text.finish(option.finishDifference)].filter(Boolean).join(' · ');
      const hours = document.createElement('p'); hours.textContent = option.stop.hours || text.unknown;
      const link = document.createElement('a'); link.href = option.stop.url; link.textContent = text.source;
      item.append(choose, reason, hours, link); list.append(item);
    }
    search.textContent = text.retry;
    search.disabled = Number.isFinite(result.retryAt) && result.retryAt > Date.now();
    if (search.disabled) retryTimer = setTimeout(() => { if (active()) search.disabled = false; }, Math.min(60000, result.retryAt - Date.now()));
  });
  undo.addEventListener('click', () => {
    if (!history.length) return;
    const previous = history.pop(); if (!select(previous)) history.push(previous);
  });
  signal.addEventListener('abort', clear, { once: true });
  return { element, clear, start(plan, options) { clear(); if (signal.aborted) return; current = plan; context = options; refresh(); } };
}
