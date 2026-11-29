import { findMealOptions } from './meal-options.mjs';
import { placeName } from './place-name.mjs';
import { diagnostic } from './diagnostics.mjs';
import { pauseVenue } from './planned-pause.mjs';

const copy = {
  ru: { title: 'Где пообедать', loading: 'Подбираем места в пределах 1 км от паузы и проверяем переходы…',
    restTitle: 'Где отдохнуть', coffeeTitle: 'Где выпить кофе', select: 'Для какой паузы', pinned: 'Место закреплено. Чтобы заменить его, сначала сними закрепление в плане дня.', keepCurrent: 'Вернуть паузу до этого подбора',
    ready: 'Выбери вариант для предложения. Сохранённый план изменится только после применения.',
    empty: 'В источнике не найдено подходящих мест рядом с паузой. Можно оставить обычную паузу.',
    noFit: 'Проверенные варианты не вписываются в расписание или возвращение. Обычная пауза сохранена.',
    unavailable: 'Источник заведений или переходы временно недоступны. Обычная пауза сохранена.',
    partial: 'Проверена только часть вариантов. Подборка может быть неполной.',
    source: 'Источник OSM', open: 'Открыто на всё время паузы', unknown: 'Часы требуют проверки', noHours: 'Часы работы не опубликованы',
    onWay: 'По пути', least: 'Минимальный крюк', extra: n => `Дополнительно пешком: ${n} мин`,
    keep: 'Оставить паузу без заведения', retry: 'Повторить подбор' },
  en: { title: 'Where to eat', loading: 'Finding venues within 1 km of the break and checking walking legs…',
    restTitle: 'Where to rest', coffeeTitle: 'Where to have coffee', select: 'Choose a break', pinned: 'This venue is pinned. Unpin it in the daily itinerary before replacing it.', keepCurrent: 'Restore the break before this search',
    ready: 'Choose a venue for this suggestion. Your saved itinerary changes only after applying.',
    empty: 'No suitable venues were found near the break in the source. You can keep the ordinary break.',
    noFit: 'The checked venues do not fit the schedule or return deadline. The ordinary break is retained.',
    unavailable: 'Venue sources or walking routes are temporarily unavailable. The ordinary break is retained.',
    partial: 'Only some options could be checked. Suggestions may be incomplete.',
    source: 'OSM source', open: 'Open throughout the break', unknown: 'Opening hours need checking', noHours: 'Opening hours not published',
    onWay: 'On the way', least: 'Smallest detour', extra: n => `Extra walking: ${n} min`,
    keep: 'Keep the break without a venue', retry: 'Retry venue search' },
};

export function mealOptionsPanel(language, signal, onSelect) {
  const text = copy[language], element = document.createElement('section'); element.className = 'meal-options'; element.hidden = true;
  const heading = document.createElement('h3'); heading.textContent = text.title;
  const label = document.createElement('label'); label.className = 'day-picker';
  const selector = document.createElement('select'); selector.className = 'pause-venue-select'; label.append(text.select, selector);
  const status = document.createElement('p'); status.setAttribute('role', 'status');
  const list = document.createElement('ul'); list.className = 'meal-options-list';
  const keep = document.createElement('button'); keep.type = 'button'; keep.className = 'keep-meal-break'; keep.textContent = text.keep;
  const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = text.retry; retry.hidden = true;
  element.append(heading, label, status, list, keep, retry);
  let controller, retryTimer, generation = 0, base, searchBase, context;
  function clear() {
    generation++; controller?.abort(); clearTimeout(retryTimer); base = searchBase = context = undefined;
    list.replaceChildren(); status.textContent = ''; status.removeAttribute('aria-busy'); element.hidden = true;
  }
  function select(plan, button) {
    if (signal.aborted || onSelect(plan) === false) return;
    base = plan;
    const clock = new Intl.DateTimeFormat(language, { timeZone: context.timeZone, hour: '2-digit', minute: '2-digit' });
    for (const option of selector.options) { const stop = base.stops[Number(option.value)]; option.textContent = clock.format(stop.start) + ' · ' + placeName(stop, language); }
    for (const item of element.querySelectorAll('[aria-pressed]')) item.setAttribute('aria-pressed', String(item === button));
  }
  async function search() {
    if (!base || signal.aborted) return;
    generation++; controller?.abort(); clearTimeout(retryTimer);
    searchBase = base;
    const pause = base.stops[Number(selector.value)];
    if (!pause || pause.type !== 'pause') return;
    heading.textContent = pause.pauseKind === 'rest' ? text.restTitle : pause.pauseKind === 'coffee' ? text.coffeeTitle : text.title;
    keep.textContent = pauseVenue(pause) ? text.keepCurrent : text.keep;
    keep.hidden = Boolean(pause.venuePinned); list.replaceChildren();
    const current = generation; controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60000)]);
    const active = () => !signal.aborted && generation === current;
    element.hidden = false; status.textContent = text.loading; status.setAttribute('aria-busy', 'true');
    keep.setAttribute('aria-pressed', 'true'); retry.hidden = true;
    let result;
    try { result = await findMealOptions(searchBase, { ...context, pauseId: pause.id }, { signal: combined }); }
    catch { if (!active()) return; result = { state: 'unavailable', options: [], retryAt: Date.now() + 60000 }; }
    if (!active()) return;
    diagnostic('meals', 'options', { state: result.state, count: result.options.length, incomplete: Boolean(result.incomplete), retryAt: result.retryAt });
    status.removeAttribute('aria-busy');
    status.textContent = [text[result.state] || text.unavailable, result.incomplete && text.partial].filter(Boolean).join(' ');
    for (const option of result.options) {
      const item = document.createElement('li'), choose = document.createElement('button');
      choose.type = 'button'; choose.className = 'choose-meal-venue'; choose.textContent = placeName(option.venue, language); choose.setAttribute('aria-pressed', 'false');
      choose.addEventListener('click', () => { if (active()) select(option.plan, choose); });
      const reason = document.createElement('p'); reason.className = 'meal-option-reasons'; reason.dataset.hours = option.hours;
      reason.textContent = [option.hours === 'fits' ? text.open : text.unknown, option.onWay && text.onWay, option.leastDetour && text.least,
        text.extra(option.extraWalkingMinutes)].filter(Boolean).join(' · ');
      const hours = document.createElement('p'); hours.textContent = option.venue.hours || text.noHours;
      const source = document.createElement('a'); source.href = option.venue.url; source.textContent = text.source;
      item.append(choose, reason, hours, source); list.append(item);
    }
    retry.hidden = result.state !== 'unavailable' && !result.incomplete;
    retry.disabled = Number.isFinite(result.retryAt) && result.retryAt > Date.now();
    if (retry.disabled) retryTimer = setTimeout(() => { if (active()) retry.disabled = false; }, Math.min(60000, result.retryAt - Date.now()));
  }
  async function start(plan, options) {
    clear();
    const pauses = plan.stops.flatMap((stop, index) => stop.type === 'pause' ? [{ stop, index }] : []);
    if (signal.aborted || !pauses.length) return;
    base = plan; context = options; selector.replaceChildren();
    const clock = new Intl.DateTimeFormat(language, { timeZone: options.timeZone, hour: '2-digit', minute: '2-digit' });
    for (const { stop, index } of pauses) {
      const option = document.createElement('option'); option.value = String(index);
      option.textContent = clock.format(stop.start) + ' · ' + placeName(stop, language); selector.append(option);
    }
    selector.value = String((pauses.find(value => !value.stop.venuePinned) ?? pauses[0]).index);
    label.hidden = pauses.length < 2;
    await search();
  }
  selector.addEventListener('change', search);
  keep.addEventListener('click', () => { if (searchBase) select(searchBase, keep); });
  retry.addEventListener('click', search);
  signal.addEventListener('abort', clear, { once: true });
  return { element, clear, start };
}
