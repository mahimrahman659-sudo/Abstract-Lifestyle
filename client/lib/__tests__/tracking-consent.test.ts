import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ANON_ID_KEY,
  CONSENT_STORAGE_KEY,
  CONSENT_VERSION,
  SESSION_ID_KEY,
  clearTrackingIds,
  ensureAnonymousId,
  getAnonymousId,
  getSessionId,
  hasTrackingConsent,
  consentNeedsSync,
  markConsentSynced,
  readConsent,
  setConsentEventTarget,
  subscribeConsent,
  writeConsent,
  type ConsentStorageLike,
} from '../consent/tracking-consent.ts';

/** Minimal in-memory Storage for tests. */
const fakeStorage = (initial: Record<string, string> = {}): ConsentStorageLike & { data: Map<string, string> } => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
};

describe('Phase 3A — tracking consent store (default-deny)', () => {
  it('treats a missing record as undecided and never as consent', () => {
    const storage = fakeStorage();
    assert.equal(readConsent(storage), null, 'absent ⇒ undecided');
    assert.equal(hasTrackingConsent(storage), false, 'default-deny');
    assert.equal(consentNeedsSync(storage), false, 'nothing to sync while undecided');
  });

  it('round-trips grant/denial with version and sync state', () => {
    const storage = fakeStorage();
    const granted = writeConsent('granted', storage);
    assert.ok(granted);
    assert.equal(granted.v, CONSENT_VERSION);
    assert.equal(granted.synced, false, 'a fresh choice starts unsynced');
    assert.equal(hasTrackingConsent(storage), true);
    assert.equal(consentNeedsSync(storage), true);

    markConsentSynced(storage);
    assert.equal(readConsent(storage)?.synced, true);
    assert.equal(consentNeedsSync(storage), false);

    writeConsent('denied', storage);
    assert.equal(hasTrackingConsent(storage), false, 'denial gates the tracker');
    assert.equal(readConsent(storage)?.state, 'denied');
  });

  it('treats outdated or malformed records as undecided (stale consent)', () => {
    const storage = fakeStorage();
    // Older contract version → null (banner re-appears; server also denies).
    storage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: CONSENT_VERSION - 1, state: 'granted', synced: true, at: 'x' }),
    );
    assert.equal(readConsent(storage), null, 'outdated version ⇒ undecided');
    assert.equal(hasTrackingConsent(storage), false);

    storage.setItem(CONSENT_STORAGE_KEY, 'not-json{');
    assert.equal(readConsent(storage), null, 'malformed ⇒ undecided');

    storage.setItem(
      CONSENT_STORAGE_KEY,
      JSON.stringify({ v: CONSENT_VERSION, state: 'accepted', at: 'x' }),
    );
    assert.equal(readConsent(storage), null, 'unknown state ⇒ undecided');
  });

  it('notifies same-tab subscribers on write and re-reads cross-tab storage events', () => {
    const storage = fakeStorage();
    let changes = 0;
    const fakeDoc = new EventTarget();
    const fakeWin = new EventTarget();
    // Point the store's notifier at the same fake document the subscriber uses.
    setConsentEventTarget(fakeDoc);
    try {
      const unsubscribe = subscribeConsent(
        () => {
          changes += 1;
        },
        { win: fakeWin, doc: fakeDoc },
      );
      assert.equal(changes, 1, 'subscribers are primed with the current state');

      writeConsent('granted', storage); // dispatches the local consent event
      assert.equal(changes, 2, 'same-tab write notifies');

      fakeWin.dispatchEvent(new Event('storage')); // other-tab change
      assert.equal(changes, 3, 'cross-tab storage event notifies');

      unsubscribe();
      writeConsent('denied', storage);
      fakeWin.dispatchEvent(new Event('storage'));
      assert.equal(changes, 3, 'unsubscribe stops notifications');
    } finally {
      setConsentEventTarget(null);
    }
  });

  it('creates identifiers only on demand and clears them on reset', () => {
    const storage = fakeStorage();
    const sessionData = new Map<string, string>();
    const session: ConsentStorageLike = {
      getItem: (k) => sessionData.get(k) ?? null,
      setItem: (k, v) => void sessionData.set(k, v),
      removeItem: (k) => void sessionData.delete(k),
    };
    assert.equal(getAnonymousId(storage), null, 'no identifier before acceptance');

    const anon = ensureAnonymousId(storage);
    assert.ok(anon.length >= 8);
    assert.equal(ensureAnonymousId(storage), anon, 'stable across calls');
    assert.equal(storage.data.has(ANON_ID_KEY), true);

    const s1 = getSessionId(session, 1_000);
    const s2 = getSessionId(session, 2_000);
    assert.equal(s1, s2, 'session id stable while fresh');
    const s3 = getSessionId(session, 1_000 + 31 * 60_000);
    assert.notEqual(s3, s1, 'session id rotates after the idle window');

    clearTrackingIds(storage, session);
    assert.equal(getAnonymousId(storage), null, 'reject/reset removes identifiers');
    assert.equal(sessionData.has(SESSION_ID_KEY), false);
  });

  it('fails safe when window storage access throws (blocked cookies, F-6)', () => {
    const g = globalThis as unknown as { window?: unknown };
    const previous = g.window;
    const blocked = new EventTarget();
    const thrower = (): never => {
      throw new Error('BLOCKED_STORAGE');
    };
    Object.defineProperty(blocked, 'localStorage', { configurable: true, get: thrower });
    Object.defineProperty(blocked, 'sessionStorage', { configurable: true, get: thrower });
    g.window = blocked;
    try {
      assert.equal(readConsent(), null, 'blocked storage reads as undecided');
      assert.equal(hasTrackingConsent(), false, 'never consented');
      assert.equal(getAnonymousId(), null, 'no identifier exists');
      assert.doesNotThrow(() => ensureAnonymousId(), 'minting must not crash the app');
      assert.doesNotThrow(() => getSessionId(), 'session lookup must not crash the app');
      assert.doesNotThrow(() => clearTrackingIds(), 'clear must not crash the app');
    } finally {
      g.window = previous;
    }
  });
});
