// Page body saves, one queue per node: at most one request in flight per node, so the
// server never applies an older body after a newer one, and only the reply to the newest
// body is applied locally. A failed save keeps the text and retries with backoff (or
// immediately on the next edit), so typed text is never rolled back.

export interface BodySaveQueueOptions<T> {
  /** Called with the server reply for the newest body of a key. */
  onSaved: (key: string, result: T) => void;
  /** Called after each failed attempt; the body stays queued for a retry. */
  onError: (key: string, err: unknown, attempt: number) => void;
  /** Called once a key that had failed saves successfully again. */
  onRecovered?: (key: string) => void;
  /** Return false to drop a failed body instead of retrying (e.g. the page was deleted). */
  shouldRetry?: (key: string) => boolean;
  /** Called right before a failed entry is dropped when `shouldRetry` returns false. */
  onDrop?: (key: string, body: string, err: unknown) => void;
  retryDelaysMs?: number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

interface QueueEntry<T> {
  pending: { body: string; send: (body: string) => Promise<T>; resolve: (r: T | null) => void } | null;
  inflight: boolean;
  inflightBody: string;
  failures: number;
  timer: unknown;
}

export interface BodySaveQueue<T> {
  /**
   * Queues `body` for `key`. Resolves with the server reply once this body is saved, or
   * with null when a newer body for the same key replaced it first.
   */
  save: (key: string, body: string, send: (body: string) => Promise<T>) => Promise<T | null>;
  /** True while `key` has unsent, in-flight or failed text. */
  isDirty: (key: string) => boolean;
  /** The newest body queued or in flight for `key`, or undefined when it is clean. */
  latestBody: (key: string) => string | undefined;
  /** Resolves once `key` is clean: nothing queued, in flight or waiting to retry. */
  settled: (key: string) => Promise<void>;
  /** Synchronously returns all dirty entries (pending, in-flight, or waiting to retry). */
  dirtyEntries: () => Array<{ key: string; body: string }>;
  /** Immediately retries any failed/backed-off pending saves; returns how many were kicked off. */
  retryAllNow: () => number;
}

const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];

export function createBodySaveQueue<T>(opts: BodySaveQueueOptions<T>): BodySaveQueue<T> {
  const delays = opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const entries = new Map<string, QueueEntry<T>>();
  const idleWaiters = new Map<string, (() => void)[]>();

  function forget(key: string) {
    entries.delete(key);
    const waiters = idleWaiters.get(key);
    idleWaiters.delete(key);
    for (const w of waiters ?? []) w();
  }

  function entryFor(key: string): QueueEntry<T> {
    let e = entries.get(key);
    if (!e) {
      e = { pending: null, inflight: false, inflightBody: "", failures: 0, timer: undefined };
      entries.set(key, e);
    }
    return e;
  }

  async function pump(key: string) {
    const e = entries.get(key);
    if (!e || e.inflight || !e.pending || e.timer !== undefined) return;
    const job = e.pending;
    e.pending = null;
    e.inflight = true;
    e.inflightBody = job.body;
    try {
      const result = await job.send(job.body);
      e.inflight = false;
      const recovered = e.failures > 0;
      e.failures = 0;
      if (recovered) opts.onRecovered?.(key);
      // A newer body is queued: this reply is already stale, so don't apply it.
      if (!e.pending) opts.onSaved(key, result);
      job.resolve(result);
    } catch (err) {
      e.inflight = false;
      e.failures += 1;
      const hadNewer = e.pending !== null;
      // Keep the failed text unless the user typed something newer meanwhile.
      if (!hadNewer) e.pending = job;
      else job.resolve(null);
      opts.onError(key, err, e.failures);
      if (opts.shouldRetry && !opts.shouldRetry(key)) {
        const droppedBody = e.pending ? e.pending.body : e.inflightBody;
        opts.onDrop?.(key, droppedBody, err);
        e.pending?.resolve(null);
        forget(key);
        return;
      }
      if (hadNewer) {
        // Newer text arrived while the failed request was in flight: send it immediately instead of sleeping.
        void pump(key);
        return;
      }
      const delay = delays[Math.min(e.failures - 1, delays.length - 1)];
      e.timer = setTimer(() => {
        e.timer = undefined;
        void pump(key);
      }, delay);
      return;
    }
    if (e.pending) void pump(key);
    else if (!e.inflight && e.timer === undefined) forget(key);
  }

  return {
    save(key, body, send) {
      return new Promise<T | null>((resolve) => {
        const e = entryFor(key);
        e.pending?.resolve(null);
        e.pending = { body, send, resolve };
        // A new edit retries a failed save right away instead of waiting out the backoff.
        if (e.timer !== undefined) {
          clearTimer(e.timer);
          e.timer = undefined;
        }
        void pump(key);
      });
    },
    isDirty(key) {
      const e = entries.get(key);
      return !!e && (e.inflight || !!e.pending || e.timer !== undefined);
    },
    settled(key) {
      if (!entries.has(key)) return Promise.resolve();
      return new Promise<void>((resolve) => {
        idleWaiters.set(key, [...(idleWaiters.get(key) ?? []), resolve]);
      });
    },
    latestBody(key) {
      const e = entries.get(key);
      if (!e) return undefined;
      if (e.pending) return e.pending.body;
      return e.inflight ? e.inflightBody : undefined;
    },
    dirtyEntries() {
      const out: Array<{ key: string; body: string }> = [];
      for (const [key, e] of entries.entries()) {
        if (e.pending) {
          out.push({ key, body: e.pending.body });
        } else if (e.inflight) {
          out.push({ key, body: e.inflightBody });
        }
      }
      return out;
    },
    retryAllNow() {
      let retried = 0;
      for (const [key, e] of entries.entries()) {
        if (e.timer !== undefined) {
          clearTimer(e.timer);
          e.timer = undefined;
        }
        if (e.pending && !e.inflight) {
          retried += 1;
          void pump(key);
        }
      }
      return retried;
    },
  };
}
