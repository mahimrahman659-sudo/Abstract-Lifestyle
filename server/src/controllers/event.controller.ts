import type { RequestHandler } from 'express';
import { env } from '../config/env.js';
import {
  eventConsentSchema,
  eventIngestSchema,
  type EventIngestInput,
} from '../schemas/activity.schema.js';
import {
  ingestClientEvents,
  resolveEventIdentity,
} from '../services/activity.service.js';
import { recordConsent } from '../services/activity-consent.service.js';
import { TRACKING_CONSENT_VERSION } from '../models/activity-consent.model.js';

/**
 * POST /api/events/consent — record a consent decision (Phase 3A).
 *
 * Identities: the verified cookie (server-resolved) and/or the format-checked
 * anonymous id from the body; a request with neither is rejected (400).
 * The write is awaited — if it fails the choice is NOT assumed saved
 * (sanitized 503 CONSENT_UNAVAILABLE). This endpoint is the only writer of
 * `activity_consent` records; ingest verifies them directly on every batch.
 */
export const setTrackingConsentHandler: RequestHandler = async (req, res) => {
  const parsed = eventConsentSchema.parse(req.body);
  const { userId } = resolveEventIdentity(req);

  if (!userId && !parsed.anonymousId) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'A signed-in session or an anonymous identifier is required.',
      },
    });
    return;
  }

  const consentVersion = parsed.consentVersion ?? TRACKING_CONSENT_VERSION;
  try {
    await recordConsent({
      userId,
      anonymousId: parsed.anonymousId,
      enabled: parsed.enabled,
      consentVersion,
    });
    res.status(200).json({ enabled: parsed.enabled, consentVersion });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'unknown error';
    console.error(`[activity-consent] record failed: ${message}`);
    res.status(503).json({
      error: {
        code: 'CONSENT_UNAVAILABLE',
        message: 'Your privacy choice could not be saved. Please try again.',
      },
    });
  }
};

/**
 * GET /api/events/config — public tracking availability (Phase 3A F-7).
 *
 * The storefront must not prompt for optional analytics (or initialize any
 * tracking, identifiers or heartbeats) while ACTIVITY_EVENTS_ENABLED is off.
 * This endpoint exposes ONLY that boolean: no identity, no counts, no config
 * details. `no-store` so a stale answer cannot keep the banner alive across
 * an operator flag change within a page session; older backends answer 404,
 * which the client treats exactly like "disabled" (fail-safe default).
 */
export const getTrackingConfigHandler: RequestHandler = (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.status(200).json({ trackingEnabled: env.ACTIVITY_EVENTS_ENABLED });
};

/**
 * POST /api/events — client event ingestion (Phase 1A).
 *
 * Contract:
 * - 202 `{ accepted, deduped }` when the batch was processed (including
 *   storage failures: events are best-effort and never fail the request;
 *   `accepted` only counts server-confirmed inserts — D-2);
 * - 204 no body when the feature flag is off or consent was not granted —
 *   nothing is persisted;
 * - 503 `ACTIVITY_INDEX_UNAVAILABLE` when enabled but the required indexes
 *   are missing/mismatched (R-1 fail-closed; also enforced at startup);
 * - 400/429 come from `validateBody` / `eventRateLimiter`.
 *
 * Identity is resolved exclusively from the verified auth cookie; any
 * identity fields inside the payload were already stripped by Zod.
 * Phase 3A: persistence additionally requires server-side consent records
 * for every identity in the batch (default-deny; `consent: true` alone is
 * no longer sufficient). `ingestClientEvents` never throws, so this handler
 * always answers.
 */
export const createEventsHandler: RequestHandler = async (req, res) => {
  const parsed = eventIngestSchema.parse(req.body) as EventIngestInput;
  const { userId } = resolveEventIdentity(req);

  try {
    const result = await ingestClientEvents(parsed.events, {
      userId,
      consentGranted: parsed.consent,
    });
    if (result.status === 'disabled' || result.status === 'consent_denied') {
      res.status(204).end();
      return;
    }
    if (result.status === 'index_not_ready') {
      res.status(503).json({
        error: {
          code: 'ACTIVITY_INDEX_UNAVAILABLE',
          message: 'Activity tracking is temporarily unavailable. Please try again later.',
        },
      });
      return;
    }
    // `stored` and `failed` both answer 202 with actual counts; storage
    // failures are logged inside the service without payloads.
    res.status(202).json({ accepted: result.accepted, deduped: result.deduped });
  } catch (error) {
    // ingestClientEvents is documented never to throw; defensive parity so a
    // future regression still cannot surface as a 500 on this endpoint.
    // D-1: diagnostics are message-only — never bodies, ids or payloads.
    const message =
      error instanceof Error ? error.message.slice(0, 300) : 'unknown handler error';
    console.error(`[activity] event handler failed: ${message}`);
    res.status(202).json({ accepted: 0, deduped: 0 });
  }
};
