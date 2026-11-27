import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  ActivityConsentModel,
  TRACKING_CONSENT_VERSION,
  anonConsentKey,
  userConsentKey,
  type ConsentKind,
} from '../models/activity-consent.model.js';

/**
 * Server-verifiable consent for behavioral tracking (Phase 3A).
 *
 * Design decisions (dispositions from the Phase 2C independent review §9):
 * - **No consent cache.** Verification is a direct, unique-key lookup per
 *   ingest batch, so withdrawal takes effect IMMEDIATELY and in every
 *   process — stronger than the cache+invalidation proposal (A3). Volume is
 *   bounded by the existing event rate limits, so the extra indexed read is
 *   negligible.
 * - **Default-deny:** no record, disabled record, or an outdated
 *   `consentVersion` ⇒ denied. Identityless batches are always denied.
 * - Writes come only from the consent endpoint (identities validated there),
 *   are idempotent upserts, and invalidate nothing because nothing is cached.
 * - Throws on persistence failure → the consent endpoint fails closed with a
 *   sanitized 503 (a choice that cannot be recorded must not be assumed).
 */

export interface ConsentIdentityInput {
  /** Server-resolved from the verified cookie (never a payload claim). */
  userId?: Types.ObjectId | null;
  /** Format-checked client anonymous id (device-local, pre-login only). */
  anonymousId?: string;
}

export interface RecordConsentInput extends ConsentIdentityInput {
  enabled: boolean;
  consentVersion: number;
}

export interface RecordedConsent {
  recorded: Array<{ kind: ConsentKind; identity: string }>;
  correlationId: string;
}

/** Records consent for EVERY provided identity (user and/or anonymous). */
export const recordConsent = async (input: RecordConsentInput): Promise<RecordedConsent> => {
  const correlationId = randomUUID();
  const keys: Array<{ kind: ConsentKind; identity: string }> = [];
  if (input.userId) {
    keys.push(userConsentKey(input.userId));
  }
  if (input.anonymousId) {
    keys.push(anonConsentKey(input.anonymousId));
  }
  if (keys.length === 0) {
    throw new Error('consent record requires at least one identity');
  }

  const at = new Date();
  for (const key of keys) {
    // Idempotent upsert. Degraded (no unique index): a concurrent race can
    // create duplicates — readers take the LATEST `at`, so a newer decision
    // always wins.
    await ActivityConsentModel.findOneAndUpdate(
      { kind: key.kind, identity: key.identity },
      {
        $set: {
          enabled: input.enabled,
          consentVersion: input.consentVersion,
          at,
        },
        $setOnInsert: { kind: key.kind, identity: key.identity },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).exec();
  }

  return { recorded: keys, correlationId };
};

export interface ConsentVerdict {
  granted: boolean;
  reason:
    | 'granted'
    | 'no_identity'
    | 'no_record'
    | 'denied'
    | 'stale_version'
    | 'error';
}

const latestRecord = (kind: ConsentKind, identity: string) =>
  ActivityConsentModel.findOne({ kind, identity }).sort({ at: -1 }).lean().exec();

/**
 * Direct (uncached) server-side verification for one ingest batch: EVERY
 * identity represented must have current granted consent.
 */
export const verifyConsentForIngest = async (
  input: ConsentIdentityInput & { anonymousIds?: readonly string[] },
): Promise<ConsentVerdict> => {
  const checks: Array<{ kind: ConsentKind; identity: string }> = [];
  if (input.userId) {
    checks.push(userConsentKey(input.userId));
  }
  for (const anonymousId of input.anonymousIds ?? []) {
    checks.push(anonConsentKey(anonymousId));
  }
  if (checks.length === 0) {
    return { granted: false, reason: 'no_identity' };
  }

  try {
    for (const check of checks) {
      const record = await latestRecord(check.kind, check.identity);
      if (!record) {
        return { granted: false, reason: 'no_record' };
      }
      if (record.enabled !== true) {
        return { granted: false, reason: 'denied' };
      }
      if (record.consentVersion !== TRACKING_CONSENT_VERSION) {
        return { granted: false, reason: 'stale_version' };
      }
    }
    return { granted: true, reason: 'granted' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[activity-consent] verification failed: ${message.slice(0, 300)}`);
    return { granted: false, reason: 'error' };
  }
};
