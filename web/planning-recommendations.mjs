import { recommendationRequest } from './recommendation-request.mjs';
import { itineraryStop } from './itinerary.mjs';
import { diagnostic } from './diagnostics.mjs';

export async function planningRecommendations(city, context, candidates, preferences, { signal, fetchResponse = fetch } = {}) {
  const combined = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(5500)]);
  try {
    const request = recommendationRequest(city, context, candidates, preferences);
    const known = new Set([...request.places.map(item => itineraryStop(item, 'place').id), ...request.events.map(item => itineraryStop(item, 'event').id)]);
    if (!known.size) return [];
    const response = await fetchResponse('/api/plan-recommendations', { method: 'POST', signal: combined,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
    if (!response.ok) return [];
    const result = await response.json();
    signal?.throwIfAborted(); combined.throwIfAborted();
    if (result.status !== 'ok') { diagnostic('planning', 'fallback', { reason: result.reason || result.status }); return []; }
    if (!Array.isArray(result.selections) || result.selections.length > 8 || result.selections.some(item =>
      !known.has(item?.id) || !['any', 'morning', 'afternoon', 'evening'].includes(item.preferredTime))) return [];
    const ids = result.selections.map(item => item.id);
    if (new Set(ids).size !== ids.length) return [];
    diagnostic('planning', 'recommended', { count: ids.length });
    return result.selections.map(({ id, preferredTime }) => ({ id, preferredTime }));
  } catch { signal?.throwIfAborted(); diagnostic('planning', 'fallback', { reason: combined.aborted ? 'timeout' : 'unavailable' }); return []; }
}
