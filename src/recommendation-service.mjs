import { createHash } from 'node:crypto';
import { recommendCandidates } from './local-model.mjs';
import { createLocalModelRuntime } from './local-model-runtime.mjs';

export function createRecommendationService({ enabled = true, config, warm, runtime,
  recommend = recommendCandidates, now = Date.now, log = () => {} } = {}) {
  const ownsRuntime = !runtime;
  runtime ??= createLocalModelRuntime({ enabled, config, warm, now, log });
  const cache = new Map();let closed = false;
  const fallback = reason => ({ status: 'unavailable', reason, selections: [] });
  return {
    prewarm: runtime.prewarm,
    async select(input, { signal } = {}) {
      signal?.throwIfAborted();
      if (closed || !enabled) return fallback('disabled');
      const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const saved = cache.get(key);
      if (saved && saved.until > now()) return structuredClone(saved.result);
      const result = await runtime.run(options => recommend(input, options), { signal, timeoutMs: 4500 });
      if (closed) return fallback('disabled');
      if (result.status === 'ok' || result.status === 'empty') {
        const publicResult = { status: result.status, selections: result.selections };
        cache.set(key, { result: publicResult, until: now() + 5 * 60000 });
        while (cache.size > 32) cache.delete(cache.keys().next().value);
        return structuredClone(publicResult);
      }
      return fallback(result.reason || 'unavailable');
    },
    close() { closed = true;cache.clear();if (ownsRuntime) runtime.close(); },
  };
}
