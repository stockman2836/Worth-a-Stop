import { placesPanel } from './places-panel.mjs';
import { calendarsPanel } from './calendar-panel.mjs';
import { itineraryPanel } from './itinerary-panel.mjs';
import { autoPlanPanel } from './auto-plan-panel.mjs';
import { remainingDayPanel } from './remaining-day-panel.mjs';
import { stopRefreshPanel } from './stop-refresh-panel.mjs';
import { cityReset } from './city-reset.mjs';
import { iconLabel } from './icons.mjs';

const copy = {
  ru: { eyebrow: 'ТВОЙ ДЕНЬ В ГОРОДЕ', change: 'Сменить город', trip: 'Когда гуляем?',
    map: 'Исследуй город', mapHint: 'Выбирай места и события, добавляй остановки в план.',
    places: 'Места', events: 'События', discover: 'Что посмотреть и чем заняться',
    preview: 'Время и фильтры на карте', start: 'Начать в', zone: 'Часовой пояс',
    date: 'Дата', hint: 'План сохраняется на этом устройстве. Время указано для часового пояса в форме.' },
  en: { eyebrow: 'YOUR DAY IN THE CITY', change: 'Change city', trip: 'When are we exploring?',
    map: 'Explore the city', mapHint: 'Find places and events, then add stops to your day.',
    places: 'Places', events: 'Events', discover: 'Things to see and do',
    preview: 'Map time and filters', start: 'Start at', zone: 'Time zone',
    date: 'Date', hint: 'Your plan is saved on this device. Times use the time zone shown above.' },
};

export function cityWorkspace(city, language, calendarCopy, storage, signal, selection, onChangeCity, onReset) {
  const text = copy[language];
  const quickText = language === 'ru' ? {
    title: 'Твой день — без лишних настроек', hint: 'Выбери дату и составь прогулку. Места и переходы подберём сами.',
    adjust: 'Настроить под себя', duration: 'Сколько времени есть?', hours: n => `${n} ч`,
    explore: 'Сначала посмотреть карту', tools: 'Во время прогулки',
  } : {
    title: 'Your day, without the homework', hint: 'Pick a date and build a walk. We’ll find the stops and walking routes.',
    adjust: 'Make it yours', duration: 'How much time do you have?', hours: n => `${n} hr`,
    explore: 'Explore the map first', tools: 'During your walk',
  };
  const element = document.createElement('section');
  element.className = 'city-workspace';
  const heading = document.createElement('div');
  heading.className = 'workspace-heading';
  const identity = document.createElement('div');
  const eyebrow = document.createElement('p');
  eyebrow.className = 'eyebrow';
  eyebrow.textContent = text.eyebrow;
  const title = document.createElement('h1');
  title.textContent = city.name;
  const area = document.createElement('p');
  area.className = 'city-area';
  area.textContent = [city.region, city.country || city.countryCode].filter(Boolean).join(' · ');
  identity.append(eyebrow, title, area);
  const change = document.createElement('button');
  change.type = 'button';
  change.className = 'change-city';
  iconLabel(change, 'arrow-left', text.change);
  change.addEventListener('click', onChangeCity);
  const headingActions = document.createElement('div'); headingActions.className = 'workspace-actions';
  const reset = cityReset(city, language, storage, signal, onReset);
  headingActions.append(change, reset.button);
  heading.append(identity, headingActions);

  const places = placesPanel(city, language, signal, true, selection);
  const itinerary = itineraryPanel(city, language, places, storage, signal, () => {
    selectTab(0);
    discovery.scrollIntoView({ block: 'start', behavior: 'auto' });
    tabButtons[0].focus({ preventScroll: true });
  }, selection?.stopId);
  places.setItinerary(itinerary);
  const events = calendarsPanel(city, true, language, calendarCopy, storage, places.getDay(), signal, places);
  const trip = document.createElement('form');
  trip.className = 'trip-form';
  trip.setAttribute('aria-label', text.trip);
  trip.addEventListener('submit', event => event.preventDefault());
  const dateCaption = itinerary.controls.date.querySelector('span');
  dateCaption.textContent = text.date;
  itinerary.controls.start.firstChild.textContent = text.start;
  const zone = document.createElement('div');
  zone.className = 'trip-zone';
  const zoneTitle = document.createElement('span');
  zoneTitle.textContent = text.zone;
  const zoneValue = document.createElement('strong');
  zoneValue.textContent = city.timezone || 'UTC';
  zone.append(zoneTitle, zoneValue);
  const autoPlan = autoPlanPanel(city, language, itinerary, places, storage, signal, selection?.pace, selection?.interests);
  const intro = document.createElement('div'); intro.className = 'quick-plan-intro';
  const quickTitle = document.createElement('h2'); quickTitle.textContent = quickText.title;
  const quickHint = document.createElement('p'); quickHint.textContent = quickText.hint;
  intro.append(quickTitle, quickHint);
  const timing = document.createElement('div'); timing.className = 'quick-plan-timing';
  const windowHint = document.createElement('p'); windowHint.className = 'quick-plan-window';
  timing.append(itinerary.controls.date, windowHint);
  const durations = document.createElement('div'); durations.className = 'quick-plan-durations';
  durations.setAttribute('role', 'group'); durations.setAttribute('aria-label', quickText.duration);
  const durationCaption = document.createElement('span'); durationCaption.textContent = quickText.duration;
  durations.append(durationCaption);
  const durationButtons = [2, 4, 8].map(hours => {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = quickText.hours(hours);
    button.addEventListener('click', () => {
      const start = itinerary.context().startTime;
      if (!start) { advanced.open = true; itinerary.controls.start.querySelector('input').focus(); return; }
      const minutes = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
      itinerary.setTimeWindow(start, clockTime(Math.min(1439, minutes + hours * 60)));
      syncPreview();
    });
    durations.append(button); return button;
  });
  const advanced = document.createElement('details'); advanced.className = 'quick-plan-settings';
  const advancedTitle = document.createElement('summary'); advancedTitle.textContent = quickText.adjust;
  const exactTimes = document.createElement('div'); exactTimes.className = 'quick-plan-exact-times';
  exactTimes.append(itinerary.controls.start, itinerary.controls.end, zone);
  advanced.append(advancedTitle, exactTimes, itinerary.controls.returnTrip);
  const settings = document.createElement('div'); settings.className = 'quick-plan-settings-body';
  settings.append(...autoPlan.settings);
  advanced.append(settings);
  const actions = document.createElement('div'); actions.className = 'quick-plan-actions';
  actions.append(...autoPlan.buttons);
  const exploreButton = document.createElement('button'); exploreButton.type = 'button'; exploreButton.className = 'quick-plan-explore';
  exploreButton.textContent = quickText.explore;
  exploreButton.addEventListener('click', () => {
    map.scrollIntoView({ block: 'start', behavior: 'auto' }); tabButtons[0].focus({ preventScroll: true });
  });
  actions.append(exploreButton);
  autoPlan.controls.append(intro, timing, durations, actions, advanced);
  trip.append(autoPlan.controls);
  // Validation may focus an optional field; reveal its containing details first.
  advanced.addEventListener('focusin', () => { advanced.open = true; });
  actions.querySelector('.generate-day').addEventListener('click', () => {
    autoPlan.element.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  });
  const remaining = remainingDayPanel(city, language, itinerary, places, signal,
    () => ({ pace: autoPlan.getPace(), interests: autoPlan.getInterests(), pause: autoPlan.getPause() }), storage);
  const refreshSources = stopRefreshPanel(city, language, itinerary, signal);
  for (const event of ['change', 'click']) autoPlan.controls.addEventListener(event, remaining.invalidate, { signal });

  const grid = document.createElement('div');
  grid.className = 'workspace-grid';
  const explore = document.createElement('div');
  explore.className = 'explore-column';
  const map = document.createElement('section');
  map.className = 'map-surface';
  const mapHeader = document.createElement('div');
  mapHeader.className = 'map-heading';
  const mapTitle = document.createElement('h2');
  mapTitle.textContent = text.map;
  mapHeader.append(mapTitle, itinerary.mapButton);
  const preview = document.createElement('details');
  preview.className = 'map-preview';
  const previewTitle = document.createElement('summary');
  previewTitle.textContent = text.preview;
  preview.append(previewTitle, ...Object.values(places.previewElements));
  map.append(mapHeader, places.mapElements.notice, places.mapElements.controls, places.mapElements.canvas, places.mapElements.picker, preview, places.mapElements.legend, places.mapElements.credit);

  const discovery = document.createElement('section');
  discovery.className = 'discovery';
  const discoveryTitle = document.createElement('h2');
  discoveryTitle.textContent = text.discover;
  const hint = document.createElement('p');
  hint.className = 'section-hint';
  hint.textContent = text.mapHint;
  const tabs = document.createElement('div');
  tabs.className = 'discovery-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', text.discover);
  const panels = [places.element, events].map(content => {
    const panel = document.createElement('div');
    panel.append(content);
    return panel;
  });
  const tabButtons = [text.places, text.events].map((label, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `city-${city.id}-tab-${index}`;
    iconLabel(tab, index === 0 ? 'map-pin' : 'calendar-days', label);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `city-${city.id}-panel-${index}`);
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const next = event.key === 'ArrowRight' ? (index + 1) % panels.length :
        event.key === 'ArrowLeft' ? (index + panels.length - 1) % panels.length :
        event.key === 'Home' ? 0 : event.key === 'End' ? panels.length - 1 : undefined;
      if (next === undefined) return;
      event.preventDefault();
      selectTab(next);
      tabButtons[next].focus();
    });
    const panel = panels[index];
    panel.id = `city-${city.id}-panel-${index}`;
    panel.classList.add('discovery-panel');
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.tabIndex = 0;
    return tab;
  });
  function selectTab(index) {
    for (const [i, tab] of tabButtons.entries()) {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    }
  }
  tabs.append(...tabButtons);
  discovery.append(discoveryTitle, hint, tabs, ...panels);
  selectTab(selection?.tab === 'events' ? 1 : 0);
  explore.append(map, discovery);
  const plan = document.createElement('div'); plan.className = 'plan-column';
  const walkTools = document.createElement('details'); walkTools.className = 'walk-tools';
  const toolsTitle = document.createElement('summary'); toolsTitle.textContent = quickText.tools;
  walkTools.append(toolsTitle, refreshSources.element);
  plan.append(autoPlan.element, remaining.element, refreshSources.background, itinerary.element, walkTools);
  const syncTools = () => { walkTools.hidden = !itinerary.context().stops.length; };
  itinerary.onChange(syncTools); syncTools();
  grid.append(explore, plan);
  const footnote = document.createElement('p');
  footnote.className = 'workspace-note';
  footnote.textContent = text.hint;
  const resetStatus = document.createElement('p'); resetStatus.className = 'city-reset-status'; resetStatus.setAttribute('role', 'status');
  element.append(heading, resetStatus, trip, grid, footnote, reset.dialog);
  const startInput = itinerary.controls.start.querySelector('input');
  const syncPreview = () => { if (startInput.value) places.setTime(startInput.value); };
  function clockTime(minutes) { return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; }
  function defaultTimes() {
    const context = itinerary.context();
    // Saved/manual time windows belong to the traveller, including incomplete ones.
    if (context.startTime || context.endTime || context.stops.length) return;
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: city.timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date()).map(part => [part.type, part.value]));
    const today = `${parts.year}-${parts.month}-${parts.day}`;
    const now = Number(parts.hour) * 60 + Number(parts.minute);
    if (context.day === today && now >= 1439) return;
    const minutes = context.day === today ? Math.min(1438, Math.ceil(now / 15) * 15) : 540;
    itinerary.setTimeWindow(clockTime(minutes), clockTime(Math.min(1439, minutes + 240)));
  }
  const syncDuration = () => {
    const { startTime, endTime } = itinerary.context();
    windowHint.textContent = [startTime && endTime ? `${startTime} – ${endTime}` : '', city.timezone || 'UTC'].filter(Boolean).join(' · ');
    const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
    for (const [i, button] of durationButtons.entries()) button.setAttribute('aria-pressed', String(minutes(endTime) - minutes(startTime) === [2, 4, 8][i] * 60));
  };
  itinerary.onChange(syncDuration);
  startInput.addEventListener('change', syncPreview);
  places.onDayChange(() => { defaultTimes(); syncPreview(); });
  defaultTimes(); syncDuration();
  if (!selection?.time) syncPreview();
  return {
    element,
    announceReset(message) { resetStatus.textContent = message; },
    selection() { return { ...places.selection(), stopId: itinerary.getSelectedStop(), tab: panels[1].hidden ? 'places' : 'events', pace: autoPlan.getPace(), interests: autoPlan.getInterests() }; },
  };
}
