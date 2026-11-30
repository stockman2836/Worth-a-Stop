import { visitTip } from './visit-preferences.mjs';

export function renderVisitTip(element, stop, timing, context) {
  const tip = visitTip(stop, timing, context);
  element.className = 'visit-tip'; element.hidden = !tip; element.replaceChildren();
  if (!tip) return;
  element.textContent = tip.text;
  if (tip.source) {
    const source = document.createElement('a'); source.href = tip.source;
    source.textContent = context.language === 'ru' ? 'Расчёт' : 'Calculation';
    element.append(' ', source);
  }
}
