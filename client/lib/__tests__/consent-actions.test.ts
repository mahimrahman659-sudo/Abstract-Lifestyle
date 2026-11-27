import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  acceptTrackingConsent,
  rejectTrackingConsent,
  syncTrackingConsent,
  type ConsentActionDeps,
} from '../consent/consent-actions.ts';
import {
  CONSENT_VERSION,
  consentNeedsSync,
  getAnonymousId,
  hasTrackingConsent,
  readConsent,
} from '../consent/tracking-consent.ts';
import type { TrackingConsentPayload } from '../api/tracking.ts';

/**
 * Phase 3A F-1 corrections — consent decision actions.
 *
 * The window/document globals model a browser: storage-backed consent lives
 * on `window.localStorage`, notifications dispatch on `document`. Each test
 * starts from a clean, undecided browser.
 */

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const makeStorage = (): StorageLike & { size(): number } => {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    size: () => map.size,
  };
};

const globals = globalThis as unknown as {
  window?: unknown;
  document?: unknown;
};

let local: ReturnType<typeof makeStorage>;
let session: ReturnType<typeof makeStorage>;
let win: EventTarget & { localStorage: StorageLike; sessionStorage: StorageLike };

const installBrowser = (): void => {
  local = makeStorage();
  session = makeStorage();
  win = Object.assign(new EventTarget(), {
    localStorage: local,
    sessionStorage: session,
  }) as EventTarget & { localStorage: StorageLike; sessionStorage: StorageLike };
  globals.window = win;
  globals.document = new EventTarget();
};

beforeEach(() => {
  installBrowser();
});

interface PostCall {
  payload: TrackingConsentPayload;
}

const okPost = (calls: PostCall[]): ConsentActionDeps['post'] => async (payload) => {
  calls.push({ payload });
  return { enabled: payload.enabled, consentVersion: payload.consentVersion ?? CONSENT_VERSION };
};

const failingPost = (calls: PostCall[]): ConsentActionDeps['post'] => async (payload) => {
  calls.push({ payload });
  throw new Error('network down');
};

describe('Phase 3A F-1 - first-visit rejection without a tracking identity', () => {
  it('first-visit reject persists locally, marks synced and sends NO consent request', async () => {
    const calls: PostCall[] = [];
    const result = await rejectTrackingConsent({ post: okPost(calls) });

    assert.deepEqual(result, { ok: true, state: 'denied' });
    assert.equal(calls.length, 0, 'no identity-less POST is ever sent (was HTTP 400)');
    const stored = readConsent();
    assert.equal(stored?.state, 'denied');
    assert.equal(stored?.synced, true, 'marked synced so mounts never retry');
    assert.equal(consentNeedsSync(), false, 'no per-mount retry loop');
    assert.equal(getAnonymousId(), null, 'rejection creates no tracking identity');
    assert.equal(hasTrackingConsent(), false, 'default-deny client side');
  });

  it('a later explicit acceptance still works after a first-visit rejection', async () => {
    await rejectTrackingConsent({ post: okPost([]) });
    const calls: PostCall[] = [];
    const result = await acceptTrackingConsent({ post: okPost(calls) });

    assert.deepEqual(result, { ok: true, state: 'granted' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.payload.enabled, true);
    assert.ok(calls[0]?.payload.anonymousId, 'accept mints the identity');
    assert.equal(getAnonymousId(), calls[0]?.payload.anonymousId);
    assert.equal(hasTrackingConsent(), true);
    assert.equal(consentNeedsSync(), false);
  });

  it('reject WITH an existing anonymous id posts the denial and clears identifiers', async () => {
    await acceptTrackingConsent({ post: okPost([]) });
    const anonId = getAnonymousId();
    assert.ok(anonId);

    const calls: PostCall[] = [];
    const result = await rejectTrackingConsent({ post: okPost(calls) });

    assert.deepEqual(result, { ok: true, state: 'denied' });
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.payload, { enabled: false, anonymousId: anonId });
    assert.equal(getAnonymousId(), null, 'identifiers removed after server ack');
    assert.equal(consentNeedsSync(), false);
  });

  it('reject while signed in (cookie identity, no anonymous id) posts the denial', async () => {
    const calls: PostCall[] = [];
    const result = await rejectTrackingConsent({ post: okPost(calls), userId: 'u-123' });

    assert.deepEqual(result, { ok: true, state: 'denied' });
    assert.equal(calls.length, 1, 'server identity exists via the login cookie');
    assert.equal(calls[0]?.payload.enabled, false);
    assert.equal(calls[0]?.payload.anonymousId, undefined, 'no identity invented');
  });

  it('a failed denial POST (with identity) stays retryable and keeps identifiers', async () => {
    await acceptTrackingConsent({ post: okPost([]) });
    const anonId = getAnonymousId();

    const calls: PostCall[] = [];
    const result = await rejectTrackingConsent({ post: failingPost(calls) });

    assert.deepEqual(result, { ok: false, state: 'denied' });
    assert.equal(calls.length, 1);
    const stored = readConsent();
    assert.equal(stored?.state, 'denied', 'local denial still stops collection');
    assert.equal(stored?.synced, false, 'failure is NOT assumed saved');
    assert.equal(consentNeedsSync(), true, 'meaningful retry (identity exists)');
    assert.equal(getAnonymousId(), anonId, 'identity kept so the denial can be re-recorded');
    assert.equal(hasTrackingConsent(), false, 'client stays inert either way');
  });

  it('sync repairs a stored identity-less denial without any request (migration)', async () => {
    // Simulate state written by the pre-F-1 flow: denied + unsynced + no id.
    const calls: PostCall[] = [];
    const first = await rejectTrackingConsent({ post: failingPost([]) });
    assert.equal(first.ok, true); // no identity -> local only, already synced

    // Force the legacy shape: unsynced denial without identity.
    const stored = readConsent();
    assert.ok(stored);
    local.setItem(
      'al_tracking_consent',
      JSON.stringify({ ...stored, synced: false }),
    );
    assert.equal(consentNeedsSync(), true);

    const result = await syncTrackingConsent({ post: okPost(calls) });
    assert.deepEqual(result, { ok: true, state: 'denied' });
    assert.equal(calls.length, 0, 'no identity-less retry POST');
    assert.equal(consentNeedsSync(), false, 'retry loop closed');
  });

  it('sync posts a pending grant with its identity (normal repair path)', async () => {
    const acceptCalls: PostCall[] = [];
    await acceptTrackingConsent({ post: failingPost(acceptCalls) });
    assert.equal(consentNeedsSync(), true, 'failed accept leaves the grant unsynced');

    const syncCalls: PostCall[] = [];
    const result = await syncTrackingConsent({ post: okPost(syncCalls) });
    assert.deepEqual(result, { ok: true, state: 'granted' });
    assert.equal(syncCalls.length, 1);
    assert.equal(syncCalls[0]?.payload.enabled, true);
    assert.ok(syncCalls[0]?.payload.anonymousId);
    assert.equal(consentNeedsSync(), false);
  });

  it('storage failure during rejection fails safe (no throw, no consent)', async () => {
    // Blocked storage: every access throws (privacy settings).
    Object.defineProperty(win, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('BLOCKED_STORAGE');
      },
    });
    const calls: PostCall[] = [];
    const result = await rejectTrackingConsent({ post: okPost(calls) });
    assert.deepEqual(result, { ok: false, state: 'denied' });
    assert.equal(calls.length, 0, 'nothing is recorded without a persisted decision');
    assert.equal(hasTrackingConsent(), false, 'fail-safe: not consented');
  });
});
