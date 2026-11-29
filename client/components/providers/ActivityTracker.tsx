'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/auth/AuthProvider';
import { postTrackingEvents } from '@/lib/api/tracking';
import {
  ensureAnonymousId,
  getSessionId,
  hasTrackingConsent,
  readConsent,
  subscribeConsent,
} from '@/lib/consent/tracking-consent';
import { syncTrackingConsent } from '@/lib/consent/consent-actions';
import { resolveTrackingAvailability } from '@/lib/tracking/availability';
import {
  EventQueue,
  RecentKeyDeduper,
  classifyDevice,
  isRetryableStatus,
  isTrackedPath,
  DEDUP_WINDOW_MS,
  MAX_BATCH,
  REFRESH_DEDUP_WINDOW_MS,
  type ClientEventInput,
} from '@/lib/tracking/tracker-core';
import { ApiError } from '@/lib/api/client';

/**
 * Centralized storefront ActivityTracker (Phase 3A Task D/E).
 *
 * Invariants:
 * - NO initialization before consent: identifiers, queueing and transmission
 *   all require an explicit local grant AND tracking availability (the
 *   NEXT_PUBLIC_ACTIVITY_TRACKING=true kill switch plus the server's
 *   ACTIVITY_EVENTS_ENABLED flag via GET /api/events/config);
 * - consent re-checked before EVERY transmission (and re-checked server-side);
 * - withdrawal (local or cross-tab) clears the pending queue immediately;
 * - batches ≤20, queue ≤50, at most one retry for transient failures;
 *   sendBeacon (unload only) is retry-free by construction;
 * - failures are swallowed — customer operations never block on tracking;
 * - excluded routes (admin/account/orders/login/register) are never sent;
 * - no form, checkout or payment field content can enter the queue: only
 *   fixed `ClientEventInput` fields are accepted by the core.
 */

type Enqueue = (partial: ClientEventInput) => void;

let enqueueRef: Enqueue | null = null;

/** Non-throwing instrumentation entry used by storefront components. */
export const trackEvent = (partial: ClientEventInput): void => {
  try {
    enqueueRef?.(partial);
  } catch {
    // Tracking must never break the calling UI.
  }
};

const referrerDomainOf = (): string | undefined => {
  if (typeof document === 'undefined' || !document.referrer) {
    return undefined;
  }
  try {
    const hostname = new URL(document.referrer).hostname;
    return /^[A-Za-z0-9.-]{1,100}$/.test(hostname) ? hostname : undefined;
  } catch {
    return undefined;
  }
};

const deviceNow = (): 'mobile' | 'desktop' | 'tablet' => {
  if (typeof window === 'undefined') {
    return 'desktop';
  }
  const coarse =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return classifyDevice(window.innerWidth, coarse);
};

const dedupKey = (partial: ClientEventInput): string =>
  [partial.type, partial.path ?? '', partial.productId ?? '', partial.query ?? ''].join('|');

export function ActivityTracker() {
  const pathname = usePathname();
  const { user } = useAuth();
  const [, setConsentTick] = useState(0);
  const activeRef = useRef(false);
  // F-7: server+client tracking availability (resolved once per page load).
  // Ref keeps `isActive()` fresh for long-lived effect closures; state only
  // drives effect re-runs when availability settles.
  const availabilityRef = useRef(false);
  const [availabilityState, setAvailabilityState] = useState<'pending' | 'on' | 'off'>('pending');
  const syncedUserRef = useRef<string | null>(null);
  const attemptsRef = useRef(new Map<string, number>());
  // Lazily constructed exactly once via useState initializers (refs may not be
  // written during render). View dedup persists (sessionStorage) so a
  // same-route refresh inside the refresh window is not double-counted;
  // other events use an in-memory window.
  const [queue] = useState(() => new EventQueue());
  const [viewDeduper] = useState(
    () =>
      new RecentKeyDeduper(
        REFRESH_DEDUP_WINDOW_MS,
        typeof window !== 'undefined' ? window.sessionStorage : null,
        'al_recent_view_emits',
      ),
  );
  const [quickDeduper] = useState(() => new RecentKeyDeduper(DEDUP_WINDOW_MS, null));

  const isActive = (): boolean =>
    availabilityRef.current &&
    activeRef.current &&
    process.env.NEXT_PUBLIC_ACTIVITY_TRACKING === 'true' &&
    hasTrackingConsent();

  // ---- tracking availability (F-7: client flag + server flag) -------------
  useEffect(() => {
    let cancelled = false;
    void resolveTrackingAvailability().then((ok) => {
      if (cancelled) {
        return;
      }
      availabilityRef.current = ok;
      setAvailabilityState(ok ? 'on' : 'off');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- consent subscription (same-tab + cross-tab) -------------------------
  useEffect(() => {
    const unsubscribe = subscribeConsent(() => {
      // Mirror consent synchronously: other subscribers (e.g. the presence
      // heartbeat's start-beat) may emit DURING this notification, before
      // the render pass would refresh activeRef via the mirror effect below.
      activeRef.current = readConsent()?.state === 'granted';
      setConsentTick((tick) => tick + 1);
      if (!hasTrackingConsent()) {
        // Withdrawal / rejection: cancel everything pending, immediately
        // (identifiers themselves are removed by the consent action once the
        // server acknowledges the denial).
        queue.clear();
        attemptsRef.current.clear();
      }
    });
    return unsubscribe;
  }, [queue]);

  // ---- active state mirror (refs keep event handlers stable) --------------
  useEffect(() => {
    activeRef.current = readConsent()?.state === 'granted';
    if (!activeRef.current) {
      queue.clear();
      attemptsRef.current.clear();
    }
  });

  // ---- server consent sync when a logged-in identity appears --------------
  useEffect(() => {
    if (!user?.id || !activeRef.current || syncedUserRef.current === user.id) {
      return;
    }
    if (!availabilityRef.current || !hasTrackingConsent()) {
      return;
    }
    void syncTrackingConsent({ userId: user.id }).then((result) => {
      if (result.ok) {
        syncedUserRef.current = user.id;
      }
    });
  }, [user?.id, availabilityState]);

  // ---- enqueue bridge ------------------------------------------------------
  useEffect(() => {
    enqueueRef = (partial) => {
      if (!isActive()) {
        return;
      }
      if (!isTrackedPath(partial.path ?? pathname)) {
        return;
      }
      const isView =
        partial.type === 'page.view' ||
        partial.type === 'product.view' ||
        partial.type === 'product.impression';
      const deduper = isView ? viewDeduper : quickDeduper;
      if (deduper && !deduper.shouldEmit(dedupKey(partial))) {
        return;
      }
      const anonId = ensureAnonymousId();
      queue.push({
        ...partial,
        path: partial.path ?? pathname,
        anonymousId: anonId,
        sessionId: getSessionId(),
        device: partial.device ?? deviceNow(),
        ...(referrerDomainOf() ? { referrerDomain: referrerDomainOf() } : {}),
      });
    };
    return () => {
      enqueueRef = null;
    };
  });

  // ---- route views ---------------------------------------------------------
  useEffect(() => {
    if (!isActive() || !isTrackedPath(pathname)) {
      if (!isActive()) {
        queue.clear();
      }
      return;
    }
    trackEvent({ type: 'page.view', path: pathname });
    // availabilityState: re-run once availability settles so a consented
    // first paint still records its page.view (and an "off" answer clears).
  }, [pathname, queue, availabilityState]);

  // ---- flush loop ----------------------------------------------------------
  useEffect(() => {
    const flush = async (mode: 'fetch' | 'beacon'): Promise<void> => {
      if (!isActive() || !hasTrackingConsent()) {
        queue.clear();
        return;
      }
      if (queue.size === 0) {
        return;
      }
      const batch = queue.takeBatch(MAX_BATCH);
      if (batch.length === 0) {
        return;
      }

      if (mode === 'beacon') {
        if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') {
          // No beacon available: re-queue for the next fetch flush (one retry max).
          queue.retry(batch, attemptsRef.current);
          return;
        }
        // Beacon (unload): same-origin JSON body; cookies ride along; NO
        // custom headers possible — auth stays cookie-based, the server
        // re-verifies consent from its own records. No retry by construction.
        const accepted = navigator.sendBeacon(
          '/api/events',
          new Blob([JSON.stringify({ consent: true, events: batch })], {
            type: 'application/json',
          }),
        );
        if (!accepted) {
          queue.retry(batch, attemptsRef.current);
        }
        return;
      }

      try {
        await postTrackingEvents(batch);
        // Success: clear retry attempts for these ids.
        for (const event of batch) {
          attemptsRef.current.delete(event.eventId);
        }
      } catch (error) {
        const status = error instanceof ApiError ? error.status : undefined;
        if (isRetryableStatus(status)) {
          queue.retry(batch, attemptsRef.current);
        }
        // Terminal (4xx/429/503): dropped silently — best-effort by design.
      }
    };

    const interval = setInterval(() => void flush('fetch'), 5_000);
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        void flush('beacon');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [queue]);

  return null;
}
