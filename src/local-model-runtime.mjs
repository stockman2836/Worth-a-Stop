import { localModelConfig, warmLocalModel } from './local-model.mjs';

// One readiness/cooldown and one inference slot for all local model tasks.
export function createLocalModelRuntime({ enabled = true, config, warm = warmLocalModel, now = Date.now, log = () => {} } = {}) {
  try { config ??= localModelConfig(); } catch { enabled = false; log('configuration-error'); }
  const shutdown = new AbortController();
  let warming, readyUntil = 0, retryAt = 0, busy = false;
  const fallback = reason => ({ status: 'unavailable', reason });
  function prewarm() {
    if (!enabled || shutdown.signal.aborted || busy || readyUntil > now() || now() < retryAt) return;
    if (warming) return warming;
    warming = Promise.resolve().then(() => warm({ config, signal: shutdown.signal })).then(ok => {
      readyUntil = ok ? now() + 8 * 60000 : 0;retryAt = ok ? 0 : now() + 30000;
      log(ok ? 'ready' : 'unavailable');
    }).catch(() => { readyUntil = 0;retryAt = now() + 30000;log('unavailable'); }).finally(() => { warming = undefined; });
    return warming;
  }
  return {
    prewarm,
    async run(execute, { signal, timeoutMs = 4500 } = {}) {
      signal?.throwIfAborted();
      if (!enabled || shutdown.signal.aborted) return fallback('disabled');
      if (busy) return fallback('busy');
      if (readyUntil <= now()) { prewarm();return fallback('warming'); }
      const combined = AbortSignal.any([shutdown.signal, ...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]);
      busy = true;
      const started = performance.now();
      try {
        const result = await execute({ config, signal: combined, timeoutMs });
        signal?.throwIfAborted();shutdown.signal.throwIfAborted();combined.throwIfAborted();
        if (performance.now() - started >= timeoutMs) throw Error('Model deadline exceeded');
        if (result.status === 'ok' || result.status === 'empty') { readyUntil = now() + 8 * 60000;return result; }
        readyUntil = 0;retryAt = now() + 30000;log('fallback');return fallback(result.reason || 'unavailable');
      } catch (error) {
        if (signal?.aborted) throw error;
        readyUntil = 0;retryAt = now() + 30000;return fallback('unavailable');
      } finally { busy = false; }
    },
    close() { shutdown.abort(); },
  };
}
