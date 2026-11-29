import { createHash } from 'node:crypto';
import { localModelConfig, recommendCandidates, warmLocalModel } from './local-model.mjs';

export function createRecommendationService({ enabled = true, config, warm = warmLocalModel,
  recommend = recommendCandidates, now = Date.now, log = () => {} } = {}) {
  try { config ??= localModelConfig(); } catch { enabled = false; log('configuration-error'); }
  const shutdown = new AbortController(), cache = new Map();
  let warming, readyUntil = 0, retryAt = 0, busy = false;
  const fallback = reason => ({ status: 'unavailable', reason, selections: [] });
  function prewarm() {
    if (!enabled || shutdown.signal.aborted || readyUntil > now() || now() < retryAt) return;
    if (warming) return warming;
    warming = Promise.resolve().then(() => warm({ config, signal: shutdown.signal })).then(ok => {
      readyUntil = ok ? now() + 8 * 60000 : 0;
      retryAt = ok ? 0 : now() + 30000;
      log(ok ? 'ready' : 'unavailable');
    }).catch(() => { readyUntil = 0; retryAt = now() + 30000; log('unavailable'); }).finally(() => { warming = undefined; });
    return warming;
  }
  return {
    prewarm,
    async select(input, { signal } = {}) {
      signal?.throwIfAborted();
      if (!enabled || shutdown.signal.aborted) return fallback('disabled');
      const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const saved = cache.get(key);
      if (saved && saved.until > now()) return structuredClone(saved.result);
      if (readyUntil <= now()) { prewarm(); return fallback('warming'); }
      if (busy) return fallback('busy');
      busy = true;
      try {
        const result = await recommend(input, { config, timeoutMs: 4500,
          signal: AbortSignal.any([shutdown.signal, ...(signal ? [signal] : [])]) });
        signal?.throwIfAborted();
        shutdown.signal.throwIfAborted();
        if (result.status === 'ok' || result.status === 'empty') {
          readyUntil = now() + 8 * 60000;
          const publicResult = { status: result.status, selections: result.selections };
          cache.set(key, { result: publicResult, until: now() + 5 * 60000 });
          while (cache.size > 32) cache.delete(cache.keys().next().value);
          return structuredClone(publicResult);
        }
        readyUntil = 0; retryAt = now() + 30000;
        log('fallback'); return fallback(result.reason || 'unavailable');
      } catch (error) {
        if (signal?.aborted) throw error;
        readyUntil = 0; retryAt = now() + 30000; return fallback('unavailable');
      } finally { busy = false; }
    },
    close() { shutdown.abort(); cache.clear(); },
  };
}
