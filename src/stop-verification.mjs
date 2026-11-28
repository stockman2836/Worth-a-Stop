const states = ['checked', 'unavailable', 'not-found', 'ambiguous', 'unsupported'];
const availability = ['available', 'cancelled', 'postponed', 'sold-out', 'online', 'closed', 'unknown'];
export function validSourceUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.port && /^[a-z\d.-]+\.[a-z]{2,}$/i.test(url.hostname); } catch { return false; }
}
export function verification(value) {
  if (!value || !states.includes(value.state) || !Number.isFinite(value.attemptedAt) || value.attemptedAt < 0 ||
      !(value.confirmedAt === null || Number.isFinite(value.confirmedAt) && value.confirmedAt >= 0) ||
      !availability.includes(value.availability) || typeof value.source !== 'string' || value.source.length > 2000) return undefined;
  try { const url = new URL(value.source); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined; } catch { return undefined; }
  return { state: value.state, attemptedAt: value.attemptedAt, confirmedAt: value.confirmedAt, availability: value.availability, source: value.source };
}
export function sourceBlocked(stop) {
  return ['cancelled', 'postponed', 'sold-out', 'online', 'closed'].includes(stop.verification?.availability);
}
