import type { ActivityEventType } from '../types';

/**
 * Pure storefront tracking queue core (Phase 3A Task D) — no DOM, no fetch:
 * the React tracker injects transport; tests drive time and storage.
 *
 * Limits & policies (review-aligned):
 * - batch ≤ 20 events (server contract), queue ≤ 50 (overflow drops OLDEST);
 * - event ids: UUID v4 assigned at enqueue (client-side, unique per event);
 * - retry: at most ONE re-queue per event for retryable failures
 *   (network errors / 5xx except 503); 4xx, 429 and 503 are terminal drops;
 *   beacon deliveries cannot be retried at all (documented loss);
 * - dedup: recent-key window suppresses React double-effect/StrictMode and
 *   rapid re-navigation inflation; view events additionally use a persisted
 *   (sessionStorage) window so a same-route refresh inside the window is not
 *   double-counted;
 * - path filter excludes account/admin/auth/order routes from behavioral
 *   instrumentation;
 * - never any form/checkout/payment field content: only the fixed
 *   `ClientEventInput` shape exists.
 */

export const MAX_BATCH = 20;
export const MAX_QUEUE = 50;
/** In-memory duplicate suppression window (effects/re-renders). */
export const DEDUP_WINDOW_MS = 2_000;
/** Persisted (sessionStorage) window for view events across refreshes. */
export const REFRESH_DEDUP_WINDOW_MS = 30_000;
export const MAX_DEDUP_KEYS = 20;

export interface ClientEventInput {
  eventId?: string;
  type: ActivityEventType;
  ts?: string;
  anonymousId?: string;
  sessionId?: string;
  path?: string;
  productId?: string;
  variantId?: string;
  query?: string;
  quantity?: number;
  referrerDomain?: string;
  device?: 'mobile' | 'desktop' | 'tablet';
}

interface QueueItem {
  event: ClientEventInput & { eventId: string; ts: string };
  attempts: number;
}

export interface EnqueueResult {
  queued: boolean;
  reason?: 'queue_full';
}

export class EventQueue {
  private readonly maxQueue: number;
  private items: QueueItem[] = [];

  constructor(maxQueue: number = MAX_QUEUE) {
    this.maxQueue = maxQueue;
  }

  get size(): number {
    return this.items.length;
  }

  push(event: ClientEventInput, now: number = Date.now()): EnqueueResult {
    // Unique event id at enqueue time (UUID v4 where available).
    const eventId =
      event.eventId ??
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : '');
    if (!eventId) {
      return { queued: false, reason: 'queue_full' };
    }
    if (this.items.length >= this.maxQueue) {
      // Bounded queue: drop the OLDEST event, keep the freshest signals.
      this.items.shift();
      this.items.push({ event: { ...event, eventId, ts: event.ts ?? new Date(now).toISOString() }, attempts: 0 });
      return { queued: true, reason: 'queue_full' };
    }
    this.items.push({ event: { ...event, eventId, ts: event.ts ?? new Date(now).toISOString() }, attempts: 0 });
    return { queued: true };
  }

  /** Removes and returns up to `max` items in FIFO order. */
  takeBatch(max: number = MAX_BATCH): (ClientEventInput & { eventId: string; ts: string })[] {
    const size = Math.max(0, Math.min(max, this.maxQueue));
    const batch = this.items.splice(0, size);
    return batch.map((item) => item.event);
  }

  /**
   * Controlled retry: an event is re-queued AT MOST ONCE (attempts < 1 → 1).
   * Everything else is dropped — no unbounded retry amplification.
   * Re-queued items go to the FRONT to preserve ordering; the queue bound is
   * re-enforced (dropping oldest on overflow).
   */
  retry(
    batch: (ClientEventInput & { eventId: string; ts: string })[],
    attemptsById: Map<string, number> = new Map(),
  ): number {
    let requeued = 0;
    for (const event of batch) {
      const attempts = (attemptsById.get(event.eventId) ?? 0) + 1;
      attemptsById.set(event.eventId, attempts);
      if (attempts > 1) {
        continue; // second failure ⇒ drop
      }
      this.items.unshift({ event, attempts });
      requeued += 1;
      while (this.items.length > this.maxQueue) {
        this.items.pop();
      }
    }
    return requeued;
  }

  clear(): void {
    this.items = [];
  }
}

/**
 * Recent-key deduper: suppresses duplicate emissions inside a time window.
 * `storage` (optional) persists timestamps so a same-route refresh inside
 * the REFRESH window is not double-counted (amendment: refresh duplication).
 */
export class RecentKeyDeduper {
  private readonly windowMs: number;
  private readonly storage: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  } | null;
  private readonly storageKey: string;
  private readonly maxKeys: number;
  private readonly recent = new Map<string, number>();

  constructor(
    windowMs: number,
    storage: {
      getItem(key: string): string | null;
      setItem(key: string, value: string): void;
    } | null = null,
    storageKey = 'al_recent_emits',
    maxKeys: number = MAX_DEDUP_KEYS,
  ) {
    this.windowMs = windowMs;
    this.storage = storage;
    this.storageKey = storageKey;
    this.maxKeys = maxKeys;
  }

  private load(storageNow: number): Record<string, number> {
    if (!this.storage) {
      return {};
    }
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) {
        return {};
      }
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const valid: Record<string, number> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'number' && storageNow - value < this.windowMs) {
          valid[key] = value;
        }
      }
      return valid;
    } catch {
      return {};
    }
  }

  /** Returns true when this key has NOT been emitted inside the window. */
  shouldEmit(key: string, now: number = Date.now()): boolean {
    const stored = this.load(now);
    if (stored[key] !== undefined && now - stored[key] < this.windowMs) {
      return false;
    }
    if (this.recent.has(key) && now - (this.recent.get(key) ?? 0) < this.windowMs) {
      return false;
    }
    // Persist a compact view (memory + optional sessionStorage).
    this.recent.set(key, now);
    if (this.recent.size > this.maxKeys) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) {
        this.recent.delete(oldest);
      }
    }
    if (this.storage) {
      const view: Record<string, number> = { ...stored, [key]: now };
      try {
        this.storage.setItem(this.storageKey, JSON.stringify(view));
      } catch {
        // Storage quota/availability issues must never break tracking control.
      }
    }
    return true;
  }
}

/** Routes excluded from behavioral instrumentation (Task E). */
const EXCLUDED_PREFIXES = ['/admin', '/account', '/orders', '/login', '/register'] as const;

export const isTrackedPath = (path: string): boolean => {
  if (!path.startsWith('/')) {
    return false;
  }
  return !EXCLUDED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
};

/** Retryable = network-level (no status) or 5xx EXCEPT 503 (fail-closed states are terminal). */
export const isRetryableStatus = (status: number | undefined): boolean =>
  status === undefined || (status >= 500 && status <= 599 && status !== 503);

/** Pure device classification from observable signals (enum only is transmitted). */
export const classifyDevice = (
  width: number,
  coarsePointer: boolean,
): 'mobile' | 'desktop' | 'tablet' => {
  if (width < 768) {
    return 'mobile';
  }
  if (coarsePointer && width < 1200) {
    return 'tablet';
  }
  return 'desktop';
};
