/**
 * Tracking availability (Phase 3A F-7 / Task B).
 *
 * Two independent switches must BOTH say "on" before the storefront may
 * prompt for consent, initialize the tracker, mint identifiers or emit any
 * event (including presence heartbeats):
 *
 * 1. the client build flag `NEXT_PUBLIC_ACTIVITY_TRACKING` (instant kill
 *    switch, inlined at build time), and
 * 2. the server flag `ACTIVITY_EVENTS_ENABLED`, read once per page load from
 *    the public `GET /api/events/config`.
 *
 * Fail-safe default: any failure — older backend (404), network error,
 * malformed body, SSR — resolves to `false` (disabled). The promise is
 * memoized per page load so every consumer (banner, tracker, heartbeat,
 * preferences) shares a single request.
 */

import { getTrackingConfig } from '../api/tracking';

export const isClientTrackingFlagEnabled = (): boolean =>
  process.env.NEXT_PUBLIC_ACTIVITY_TRACKING === 'true';

let inflight: Promise<boolean> | null = null;

/** Resolves once per page load; every caller receives the same answer. */
export const resolveTrackingAvailability = (): Promise<boolean> => {
  if (!isClientTrackingFlagEnabled()) {
    return Promise.resolve(false);
  }
  if (!inflight) {
    inflight = getTrackingConfig()
      .then((config) => config.trackingEnabled === true)
      .catch(() => false);
  }
  return inflight;
};

/** Test seam: clears the memoized answer (no production caller). */
export const resetTrackingAvailability = (): void => {
  inflight = null;
};
