import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  recordConsent,
} from '../../src/services/activity-consent.service.js';
import { TRACKING_CONSENT_VERSION } from '../../src/models/activity-consent.model.js';

/**
 * Fixtures for Customer Activity Center tests.
 * Deterministic UUIDs (v4), closed-enum types, clamped timestamps,
 * consent helpers for the Phase 3A default-deny ingest gate.
 */

/** Default anonymous identity carried by fixture events (grant via helpers). */
export const DEFAULT_TEST_ANON_ID = 'anon-test-consent1';

export interface TestEventInput {
  eventId?: string;
  type?: string;
  ts?: unknown;
  anonymousId?: string;
  sessionId?: string;
  path?: string;
  productId?: string;
  variantId?: string;
  query?: string;
  quantity?: number;
  referrerDomain?: string;
  device?: string;
  [key: string]: unknown;
}

export interface TestEvent {
  eventId: string;
  type: string;
  ts: unknown;
  [key: string]: unknown;
}

export const makeEvent = (overrides: TestEventInput = {}): TestEvent =>
  ({
    eventId: randomUUID(),
    type: 'page.view',
    ts: new Date().toISOString(),
    // Phase 3A: every fixture event carries an identity so the server-side
    // default-deny consent check has something to verify.
    anonymousId: DEFAULT_TEST_ANON_ID,
    ...overrides,
  }) as TestEvent;

/** `count` distinct events; overrides are applied to every event except eventId. */
export const makeBatch = (
  count: number,
  overrides: TestEventInput = {},
): TestEvent[] => Array.from({ length: count }, () => makeEvent(overrides));

// ---- Consent helpers (server-side records; invalidate nothing — no cache) ----

export const grantUserConsent = (userId: Types.ObjectId | string): Promise<unknown> =>
  recordConsent({
    userId: typeof userId === 'string' ? new Types.ObjectId(userId) : userId,
    enabled: true,
    consentVersion: TRACKING_CONSENT_VERSION,
  });

export const denyUserConsent = (userId: Types.ObjectId | string): Promise<unknown> =>
  recordConsent({
    userId: typeof userId === 'string' ? new Types.ObjectId(userId) : userId,
    enabled: false,
    consentVersion: TRACKING_CONSENT_VERSION,
  });

export const grantAnonConsent = (anonymousId: string): Promise<unknown> =>
  recordConsent({ anonymousId, enabled: true, consentVersion: TRACKING_CONSENT_VERSION });

export const revokeAnonConsent = (anonymousId: string): Promise<unknown> =>
  recordConsent({ anonymousId, enabled: false, consentVersion: TRACKING_CONSENT_VERSION });

/** Grants consent for the default fixture identity (call after DB connect). */
export const grantDefaultConsent = (): Promise<unknown> =>
  grantAnonConsent(DEFAULT_TEST_ANON_ID);

export interface PostEventsResponse {
  status: number;
  body: unknown;
}

export const postEvents = async (
  origin: string,
  payload: unknown,
  cookie?: string,
): Promise<PostEventsResponse> => {
  const response = await fetch(`${origin}/api/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body: unknown = undefined;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
};

export const postConsent = async (
  origin: string,
  payload: unknown,
  cookie?: string,
): Promise<PostEventsResponse> => {
  const response = await fetch(`${origin}/api/events/consent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body: unknown = undefined;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, body };
};
