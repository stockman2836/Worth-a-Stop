import { getTimes } from 'suncalc';
import { localInstant, visitOpeningState } from './opening-hours.mjs';
import { sourceBlocked } from './stop-verification.mjs';

export const visitPeriods = ['morning', 'afternoon', 'evening'];
const sunsets = new Map();
const futureHours = new Map();

export function calculatedSunset(day, timeZone, location) {
  if (!location || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90 ||
      !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180) return null;
  const key = JSON.stringify([day, timeZone, location]);
  if (sunsets.has(key)) return sunsets.get(key);
  const noon = localInstant(day, '12:00', timeZone);
  if (!Number.isFinite(noon)) return null;
  const offset = (Date.parse(day + 'T12:00:00Z') - noon) / 60000;
  const value = getTimes(new Date(noon), location.latitude, location.longitude, 0, offset).sunset;
  const instant = value?.getTime();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const result = Number.isFinite(instant) && date.format(instant) === day ? instant : null;
  sunsets.set(key, result);
  while (sunsets.size > 300) sunsets.delete(sunsets.keys().next().value);
  return result;
}

export function visitPreferenceWindow(stop, { day, timeZone }) {
  const preference = stop.type === 'place' && stop.visitPreference;
  if (!preference || !visitPeriods.includes(preference.period)) return null;
  if (preference.period === 'evening' && preference.category === 'viewpoint') {
    const sunset = calculatedSunset(day, timeZone, stop.location);
    if (sunset !== null) return { start: sunset - 45 * 60000, end: sunset + 15 * 60000 };
  }
  const [from, to] = { morning: ['06:00', '12:00'], afternoon: ['12:00', '18:00'], evening: ['18:00', '23:59'] }[preference.period];
  const start = localInstant(day, from, timeZone), end = localInstant(day, to, timeZone);
  return Number.isFinite(start) && Number.isFinite(end) ? { start, end: end + (to === '23:59' ? 60000 : 0) } : null;
}

export function visitPreferenceScore(stop, visitStart, context) {
  if (!Number.isFinite(visitStart)) return 0;
  const window = visitPreferenceWindow(stop, context);
  if (!window || window.start >= context.end || window.end <= context.start) return 0;
  if (visitStart >= window.start && visitStart < window.end) return 6;
  if (visitStart < window.start) {
    // A model preference must not defer an open place past its published closure.
    const duration = stop.duration || 30;
    const key = JSON.stringify([stop.hours, window.start, duration, context.timeZone]);
    if (!futureHours.has(key)) {
      futureHours.set(key, visitOpeningState(stop.hours, window.start, window.start + duration * 60000, context.timeZone).state);
      while (futureHours.size > 300) futureHours.delete(futureHours.keys().next().value);
    }
    if (['closed-arrival', 'closes-during', 'break'].includes(futureHours.get(key))) return 0;
    return -8;
  }
  return -4;
}

export function visitTip(stop, timing, { day, timeZone, language, hours }) {
  if (stop.type !== 'place' || sourceBlocked(stop) || hours !== 'fits' || timing.reason || !Number.isFinite(timing.visitStart) ||
      !Number.isFinite(timing.departure) || timing.departure <= timing.visitStart || !stop.visitPreference) return null;
  const window = visitPreferenceWindow(stop, { day, timeZone });
  if (!window || timing.visitStart < window.start || timing.visitStart >= window.end) return null;
  if (stop.visitPreference.period === 'evening' && stop.visitPreference.category === 'viewpoint') {
    const sunset = calculatedSunset(day, timeZone, stop.location);
    if (sunset === null || timing.visitStart > sunset || timing.departure < sunset) return null;
    const time = new Intl.DateTimeFormat(language, { timeZone, hour: '2-digit', minute: '2-digit' }).format(sunset);
    return { kind: 'sunset', text: language === 'ru' ? `Можно застать закат: расчётное время ≈ ${time}. Учитывай погоду и обзор.` :
      `Your visit includes sunset, calculated at ≈ ${time}. Check the weather and the view.`, source: 'https://github.com/mourner/suncalc' };
  }
  const labels = language === 'ru' ? { morning: 'Оставили на утро.', afternoon: 'Оставили на вторую половину дня.', evening: 'Оставили на вечер.' } :
    { morning: 'Planned for the morning.', afternoon: 'Planned for the afternoon.', evening: 'Planned for the evening.' };
  return { kind: 'period', text: labels[stop.visitPreference.period] };
}
