import { apiFetch } from './client.ts';
import type { ClientEventInput } from '../tracking/tracker-core';

/**
 * Activity Center client API (Phase 3A). Same-origin via the Next rewrite;
 * cookies ride along (httpOnly `al_token` — never touched by JS).
 */

export interface TrackingConsentPayload {
  enabled: boolean;
  anonymousId?: string;
  consentVersion?: number;
}

/** POST /api/events — a single batch (≤20), always declaring the consent flag. */
export const postTrackingEvents = (
  batch: ClientEventInput[],
): Promise<{ accepted: number; deduped: number } | undefined> =>
  apiFetch<{ accepted: number; deduped: number } | undefined>('/events', {
    method: 'POST',
    body: { consent: true, events: batch },
  });

/** POST /api/events/consent — record a consent decision server-side. */
export const postTrackingConsent = (
  payload: TrackingConsentPayload,
): Promise<{ enabled: boolean; consentVersion: number }> =>
  apiFetch<{ enabled: boolean; consentVersion: number }>('/events/consent', {
    method: 'POST',
    body: payload,
  });

/**
 * GET /api/events/config — whether the server currently persists behavioral
 * events (ACTIVITY_EVENTS_ENABLED). Older backends answer 404 and transient
 * failures reject; callers must treat BOTH as "tracking unavailable".
 */
export const getTrackingConfig = (): Promise<{ trackingEnabled: boolean }> =>
  apiFetch<{ trackingEnabled: boolean }>('/events/config');
