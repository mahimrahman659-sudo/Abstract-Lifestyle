import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/**
 * Server-verifiable TRACKING CONSENT state (Phase 3A).
 *
 * Security model:
 * - default-deny: a client batch of behavioral events is accepted ONLY when
 *   a stored record proves current, granted consent for every identity the
 *   batch represents (`userId` from the verified cookie and/or the batch's
 *   `anonymousId`); missing records, explicit denials and outdated consent
 *   versions all deny;
 * - consent records are written exclusively by `activity-consent.service`
 *   from the consent endpoint (identity server-resolved where a cookie
 *   exists) — the tracker's local flag alone never grants server-side;
 * - user identities and anonymous identities have SEPARATE records: login
 *   never rewrites or merges pre-login records (no retroactive association);
 * - records contain only: identity key, enabled, consent version and
 *   timestamps — no behavioral data, no contact data, no IP/user agent.
 *
 * Retention: consent records persist until changed (they ARE the standing
 * authorization) — independent of the 90-day activity TTL and of the
 * admin-access-audit retention policy (separate stores, separate policies).
 *
 * Indexes: unique {kind, identity} is designed for disposable-test creation
 * (same rollout policy as other net-new collections). Degraded operation
 * without it stays safe: writes upsert and reads take the LATEST record
 * (`at` desc), so duplicate rows can never shadow a newer decision.
 */

export type ConsentKind = 'user' | 'anon';

/** Bump when the consent contract changes — outdated records re-prompt. */
export const TRACKING_CONSENT_VERSION = 1;

export interface ActivityConsent {
  kind: ConsentKind;
  /** userId hex (kind 'user') or anonymous browser id (kind 'anon'). */
  identity: string;
  enabled: boolean;
  consentVersion: number;
  /** Last consent decision time (server clock). */
  at: Date;
}

export type ActivityConsentDocument = HydratedDocument<ActivityConsent>;

const activityConsentSchema = new Schema<ActivityConsent>(
  {
    kind: { type: String, enum: ['user', 'anon'], required: true },
    identity: { type: String, required: true, minlength: 8, maxlength: 64 },
    enabled: { type: Boolean, required: true },
    consentVersion: { type: Number, required: true, min: 1 },
    at: { type: Date, required: true },
  },
  { timestamps: false, versionKey: false },
);

activityConsentSchema.index(
  { kind: 1, identity: 1 },
  { unique: true, name: 'consent_kind_identity_unique' },
);

export const ActivityConsentModel = model<ActivityConsent>(
  'ActivityConsent',
  activityConsentSchema,
  'activity_consent',
);

/** Convenience builders keeping identity formats consistent. */
export const userConsentKey = (userId: Types.ObjectId | string): { kind: ConsentKind; identity: string } => ({
  kind: 'user',
  identity: userId.toString(),
});

export const anonConsentKey = (anonymousId: string): { kind: ConsentKind; identity: string } => ({
  kind: 'anon',
  identity: anonymousId,
});
