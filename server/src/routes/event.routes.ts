import { Router } from 'express';
import { validateBody } from '../middleware/validate.js';
import { eventRateLimiter } from '../middleware/rate-limit.js';
import {
  createEventsHandler,
  getTrackingConfigHandler,
  setTrackingConsentHandler,
} from '../controllers/event.controller.js';
import { eventConsentSchema, eventIngestSchema } from '../schemas/activity.schema.js';

/**
 * Public, optional-auth event ingestion. Mount path: `/events`
 * (routes: GET /api/events/config, POST /api/events, POST /api/events/consent).
 *
 * Order matters: rate limit first (cheap, IP/user keyed), then Zod
 * validation, then the handler. No `requireAuth` — anonymous browse events
 * and pre-login consent decisions are legitimate; authenticated identity is
 * attributed opportunistically from the verified cookie inside the handlers.
 * Consent is re-verified server-side per ingest batch (default-deny).
 * GET /config is a static env read (no limiter, no identity, no-store).
 */
export const eventRouter: Router = Router();

eventRouter.get('/config', getTrackingConfigHandler);

eventRouter.post(
  '/',
  eventRateLimiter,
  validateBody(eventIngestSchema),
  createEventsHandler,
);

eventRouter.post(
  '/consent',
  eventRateLimiter,
  validateBody(eventConsentSchema),
  setTrackingConsentHandler,
);
