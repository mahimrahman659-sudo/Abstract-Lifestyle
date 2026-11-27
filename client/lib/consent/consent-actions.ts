/**
 * Consent decision actions (Phase 3A) — shared by the first-visit banner and
 * the privacy-preferences page.
 *
 * Order of operations (review amendments):
 * - ACCEPT: create the anonymous id FIRST (identifiers only exist post-grant),
 *   persist the local grant, notify tabs, then persist server-side.
 * - REJECT: persist the local denial FIRST (immediate client-side stop +
 *   cross-tab propagation), notify (the tracker clears its queue on this
 *   event), then record the server-side denial; only after the server
 *   acknowledges are tracking identifiers removed.
 * - Failures never throw to the UI: callers receive a result and may retry.
 * - The local flag is never treated as server proof (default-deny ingest).
 *
 * F-1 (first-visit rejection): a browser with NO tracking identity and NO
 * signed-in session has nothing the server could record — default-deny
 * already covers it (a grant is impossible without an identity). Such a
 * rejection is persisted locally and marked synced, so no identity-less POST
 * is ever sent (the endpoint correctly answers 400 for it) and no per-mount
 * retry loop can start. A denial IS posted whenever any server identity
 * exists (anonymous id and/or logged-in cookie), so an existing grant is
 * always overridden server-side.
 */

import {
  CONSENT_VERSION,
  clearTrackingIds,
  ensureAnonymousId,
  getAnonymousId,
  markConsentSynced,
  notifyConsentChanged,
  readConsent,
  writeConsent,
  type ConsentState,
} from './tracking-consent.ts';
import { postTrackingConsent, type TrackingConsentPayload } from '../api/tracking.ts';

export interface ConsentDecisionResult {
  ok: boolean;
  state: ConsentState;
}

export interface ConsentActionDeps {
  post?: (payload: TrackingConsentPayload) => Promise<{ enabled: boolean; consentVersion: number }>;
  /**
   * Server identity available for the record (verified login cookie via
   * `useAuth`). With neither this nor an anonymous id there is no server
   * identity to write — see the F-1 note above.
   */
  userId?: string;
}

/** True when at least one server-side identity could carry the decision. */
const hasServerIdentity = (deps: ConsentActionDeps, anonymousId: string | null): boolean =>
  anonymousId !== null || Boolean(deps.userId);

export const acceptTrackingConsent = async (
  deps: ConsentActionDeps = {},
): Promise<ConsentDecisionResult> => {
  const post = deps.post ?? postTrackingConsent;
  // Identifiers are created only now — never before a grant.
  const anonymousId = ensureAnonymousId();
  const record = writeConsent('granted');
  if (!record) {
    return { ok: false, state: 'granted' };
  }
  try {
    await post({ enabled: true, anonymousId, consentVersion: CONSENT_VERSION });
    markConsentSynced();
    notifyConsentChanged();
    return { ok: true, state: 'granted' };
  } catch {
    // Local grant stands; ingest stays default-deny until the server record
    // exists, so a failed sync cannot leak events — retry via preferences or
    // the next mount.
    return { ok: false, state: 'granted' };
  }
};

export const rejectTrackingConsent = async (
  deps: ConsentActionDeps = {},
): Promise<ConsentDecisionResult> => {
  const post = deps.post ?? postTrackingConsent;
  // Deny locally FIRST: the tracker halts and clears its queue immediately.
  const record = writeConsent('denied');
  if (!record) {
    return { ok: false, state: 'denied' };
  }
  const anonymousId = getAnonymousId();
  if (!hasServerIdentity(deps, anonymousId)) {
    // F-1: nothing to record server-side (absence already denies) — mark
    // synced so mounts never retry an identity-less POST (400), and drop any
    // stray identifiers defensively.
    markConsentSynced();
    clearTrackingIds();
    return { ok: true, state: 'denied' };
  }
  try {
    await post({ enabled: false, anonymousId: anonymousId ?? undefined });
    markConsentSynced();
    notifyConsentChanged();
    // Server has acknowledged the withdrawal — drop the identifiers too.
    clearTrackingIds();
    return { ok: true, state: 'denied' };
  } catch {
    // Local denial still stops all client collection; identifiers are kept so
    // the denial can be re-recorded server-side on retry.
    return { ok: false, state: 'denied' };
  }
};

/** Re-posts the current decision (used on mount when `synced` is false). */
export const syncTrackingConsent = async (
  deps: ConsentActionDeps = {},
): Promise<ConsentDecisionResult> => {
  const post = deps.post ?? postTrackingConsent;
  const current = readConsent();
  if (!current) {
    return { ok: false, state: 'granted' };
  }
  const anonymousId = getAnonymousId();
  if (current.state === 'denied' && !hasServerIdentity(deps, anonymousId)) {
    // Migration/repair path for a denial stored without any identity (the
    // pre-F-1 flow): nothing to sync — mark synced to stop the per-mount
    // retry loop. Default-deny already enforces this decision server-side.
    markConsentSynced();
    return { ok: true, state: 'denied' };
  }
  try {
    await post({
      enabled: current.state === 'granted',
      anonymousId: anonymousId ?? undefined,
      consentVersion: CONSENT_VERSION,
    });
    markConsentSynced();
    notifyConsentChanged();
    return { ok: true, state: current.state };
  } catch {
    return { ok: false, state: current.state };
  }
};
