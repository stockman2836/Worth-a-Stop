import { pauseSettingsStore, validPauseSettings, validPauseList, maxPauses, pauseKinds } from './planned-pause.mjs';

const copy = {
  ru: { title: 'Паузы в автоплане', enable: 'Выделить время на еду, кофе или отдых', kind: 'Для чего', meal: 'Обед', coffee: 'Кофе', rest: 'Отдых',
    from: 'Начать не раньше', to: 'Закончить не позже', duration: 'Длительность, мин', add: 'Добавить паузу', remove: 'Убрать паузу', row: 'Пауза',
    hint: 'У каждой паузы своё окно времени. После расчёта можно подобрать место для еды, кофе или отдыха. До 8 пауз в день.',
    invalid: 'Проверь окна времени и длительность каждой паузы от 5 до 180 минут.', unsaved: 'Настройки доступны в этой вкладке; сохранить их не удалось.' },
  en: { title: 'Breaks in the auto plan', enable: 'Allow time for food, coffee or rest', kind: 'Purpose', meal: 'Meal', coffee: 'Coffee', rest: 'Rest',
    from: 'Start no earlier than', to: 'Finish no later than', duration: 'Duration, min', add: 'Add a break', remove: 'Remove break', row: 'Break',
    hint: 'Each break has its own time window. After planning, choose places for food, coffee or rest. Up to 8 breaks per day.',
    invalid: 'Check each time window and duration from 5 to 180 minutes.', unsaved: 'Settings are available in this tab but could not be saved.' },
};

export function pauseControls(city, language, storage, signal, getDay, onChange) {
  const text = copy[language], store = pauseSettingsStore(city.id, storage);
  const element = document.createElement('fieldset'); element.className = 'return-trip-controls pause-controls';
  const legend = document.createElement('legend'); legend.textContent = text.title;
  const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.className = 'enable-pause';
  const toggle = document.createElement('label'); toggle.className = 'return-toggle'; toggle.append(enabled, text.enable);
  const fields = document.createElement('div'); fields.className = 'pause-rows';
  const add = document.createElement('button'); add.type = 'button'; add.className = 'add-pause'; add.textContent = text.add;
  const note = document.createElement('p'); note.className = 'interest-hint pause-hint'; note.setAttribute('role', 'status');
  element.append(legend, toggle, fields, add, note);
  let activeDay, rows = [], invalid = false;
  const storedValue = () => rows.length === 1 && !rows[0].key ? rows[0] : rows;
  function showNote() {
    enabled.checked = rows.some(row => row.enabled); fields.hidden = !enabled.checked;
    add.disabled = rows.length >= maxPauses;
    note.textContent = [enabled.checked && (invalid ? text.invalid : text.hint), enabled.checked && !store.read(activeDay).saved && text.unsaved].filter(Boolean).join(' ');
  }
  function save() {
    invalid = !validPauseSettings(storedValue()) && !validPauseList(storedValue());
    if (!invalid) store.set(activeDay, storedValue());
    showNote(); onChange();
  }
  function render() {
    fields.replaceChildren();
    for (const [index, row] of rows.entries()) {
      const group = document.createElement('fieldset'); group.className = 'pause-row';
      const title = document.createElement('legend'); title.textContent = text.row + ' ' + (index + 1);
      const inputs = document.createElement('div'); inputs.className = 'return-trip-fields';
      const kind = document.createElement('select'); kind.className = 'pause-kind';
      for (const value of pauseKinds) { const option = document.createElement('option'); option.value = value; option.textContent = text[value]; kind.append(option); }
      kind.value = row.kind;
      const from = document.createElement('input'), to = document.createElement('input'), duration = document.createElement('input');
      from.type = to.type = 'time'; from.step = to.step = '60'; from.className = 'pause-from'; to.className = 'pause-to';
      duration.type = 'number'; duration.min = '5'; duration.max = '180'; duration.step = '1'; duration.className = 'pause-duration';
      from.value = row.from; to.value = row.to; duration.value = Number.isFinite(row.duration) ? row.duration : '';
      for (const [input, caption] of [[kind, text.kind], [from, text.from], [to, text.to], [duration, text.duration]]) {
        const label = document.createElement('label'); label.className = 'day-picker'; label.append(caption, input); inputs.append(label);
        input.addEventListener('change', () => { Object.assign(row, { kind: kind.value, from: from.value, to: to.value, duration: duration.value ? Number(duration.value) : NaN }); save(); });
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-pause'; remove.textContent = text.remove; remove.disabled = rows.length === 1;
      remove.addEventListener('click', () => { rows.splice(index, 1); render(); save(); fields.querySelector('select')?.focus(); });
      group.append(title, inputs, remove); fields.append(group);
    }
    showNote();
  }
  function refresh() {
    activeDay = getDay(); invalid = false;
    const saved = store.read(activeDay).settings;
    rows = structuredClone(Array.isArray(saved) ? saved : [saved]); render();
  }
  function value() {
    if (getDay() !== activeDay) refresh();
    const active = rows.filter(row => row.enabled).map(({ enabled, ...row }) => ({ ...row }));
    return active.length ? rows.length === 1 && !rows[0].key ? active[0] : active : null;
  }
  enabled.addEventListener('change', () => {
    if (!enabled.checked && invalid) { const saved = store.read(activeDay).settings; rows = structuredClone(Array.isArray(saved) ? saved : [saved]); }
    for (const row of rows) row.enabled = enabled.checked;
    render(); save();
  });
  add.addEventListener('click', () => {
    for (const row of rows) { row.key ??= crypto.randomUUID(); row.enabled = true; }
    rows.push({ key: crypto.randomUUID(), enabled: true, kind: 'rest', from: '16:00', to: '18:00', duration: 20 });
    render(); save(); fields.lastElementChild.querySelector('select').focus();
  });
  window.addEventListener('storage', event => {
    if (event.key !== null && event.key !== 'worth-a-stop.auto-plan.pause.v1.' + city.id + '.' + getDay()) return;
    refresh(); onChange();
  }, { signal });
  refresh();
  return { element, value, refreshDay() { if (getDay() !== activeDay) refresh(); }, focus() { fields.querySelector('input:invalid, .pause-from')?.focus(); } };
}
