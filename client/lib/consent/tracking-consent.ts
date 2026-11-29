/**
 * Client-side tracking consent store (Phase 3A).
 *
 * Default-deny: absence of a valid record means NOT consented — the tracker
 * never initializes, queues or transmits anything before an explicit grant.
 *
 * - Versioned records (`CONSENT_VERSION`): outdated versions read as null →
 *   the banner re-appears and the server independently rejects stale
 *   versions (defence in depth).
 * - Cross-tab synchronization: writes notify same-tab listeners via a
 *   document CustomEvent and other tabs via the native `storage` event; the
 *   tracker reacts to BOTH (review §9 amendment).
 * - No tracking identifiers exist before a grant: `al_anon_id` /
 *   `al_session_id` are created only on accept and removed on a completed
 *   reject (see consent-actions).
 * - Storage is injectable for tests (no window dependency at module load).
 */

export const CONSENT_VERSION = 1;
export const CONSENT_STORAGE_KEY = 'al_tracking_consent';
export const ANON_ID_KEY = 'al_anon_id';
export const SESSION_ID_KEY = 'al_session_id';
/** Session id rotates when older than this (plan: 30 minutes). */
export const SESSION_ROTATE_MS = 30 * 60 * 1000;

export const CONSENT_CHANGED_EVENT = 'al:consent-changed';

export type ConsentState = 'granted' | 'denied';

export interface StoredConsent {
  v: number;
  state: ConsentState;
  /** True once the server has acknowledged this decision (sync status). */
  synced: boolean;
  at: string;
}

export interface ConsentStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * F-6 (consent-side hardening): reading a storage property can THROW when
 * cookies/storage are blocked by privacy settings. Convert that into the
 * fail-safe `null` (undecided / inert) instead of propagating — tracking
 * availability must never be "established" from a broken storage.
 */
const safeWindowStorage = (which: 'localStorage' | 'sessionStorage'): ConsentStorageLike | null => {
  try {
    return typeof window !== 'undefined' && window[which] ? window[which] : null;
  } catch {
    return null;
  }
};

const defaultStorage = (): ConsentStorageLike | null => safeWindowStorage('localStorage');

const defaultSessionStorage = (): ConsentStorageLike | null => safeWindowStorage('sessionStorage');

const parseStored = (raw: string | null): StoredConsent | null => {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<StoredConsent>;
    if (
      parsed.v !== CONSENT_VERSION ||
      (parsed.state !== 'granted' && parsed.state !== 'denied') ||
      typeof parsed.at !== 'string'
    ) {
      // Unknown, malformed or OUTDATED consent ⇒ treated as undecided.
      return null;
    }
    return { v: parsed.v, state: parsed.state, synced: parsed.synced === true, at: parsed.at };
  } catch {
    return null;
  }
};

/** null ⇒ undecided (banner shows, tracking stays off). */
export const readConsent = (storage: ConsentStorageLike | null = defaultStorage()): StoredConsent | null =>
  storage ? parseStored(storage.getItem(CONSENT_STORAGE_KEY)) : null;

export const writeConsent = (
  state: ConsentState,
  storage: ConsentStorageLike | null = defaultStorage(),
): StoredConsent | null => {
  if (!storage) {
    return null;
  }
  const record: StoredConsent = {
    v: CONSENT_VERSION,
    state,
    synced: false,
    at: new Date().toISOString(),
  };
  storage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(record));
  notifyConsentChanged();
  return record;
};

export const markConsentSynced = (storage: ConsentStorageLike | null = defaultStorage()): void => {
  const current = readConsent(storage);
  if (!current) {
    return;
  }
  storage?.setItem(
    CONSENT_STORAGE_KEY,
    JSON.stringify({ ...current, synced: true } satisfies StoredConsent),
  );
};

/** The only client transmission gate: explicit, current-versioned grant. */
export const hasTrackingConsent = (storage: ConsentStorageLike | null = defaultStorage()): boolean =>
  readConsent(storage)?.state === 'granted';

/** True when the local grant has not yet been acknowledged by the server. */
export const consentNeedsSync = (storage: ConsentStorageLike | null = defaultStorage()): boolean => {
  const current = readConsent(storage);
  return current !== null && !current.synced;
};

interface ConsentEventTarget {
  dispatchEvent(event: Event): boolean;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/**
 * Same-tab notification target. Defaults to `document` in browsers; tests
 * inject an EventTarget so write→notify→subscribe is verifiable headlessly.
 */
let consentEventTarget: ConsentEventTarget | null = null;

const resolveConsentTarget = (): ConsentEventTarget | null =>
  consentEventTarget ?? (typeof document !== 'undefined' ? document : null);

export const setConsentEventTarget = (target: ConsentEventTarget | null): void => {
  consentEventTarget = target;
};

export const notifyConsentChanged = (): void => {
  resolveConsentTarget()?.dispatchEvent(new Event(CONSENT_CHANGED_EVENT));
};

export interface ConsentSubscribeTargets {
  win?: {
    addEventListener(type: string, listener: (event: Event) => void): void;
    removeEventListener(type: string, listener: (event: Event) => void): void;
  } | null;
  doc?: {
    addEventListener(type: string, listener: (event: Event) => void): void;
    removeEventListener(type: string, listener: (event: Event) => void): void;
  } | null;
}

/**
 * Cross-tab + same-tab consent subscription. The handlers simply re-read the
 * store (a harmless extra read on unrelated storage changes) so tests can
 * drive them with any EventTarget-shaped object.
 */
export const subscribeConsent = (
  onChange: () => void,
  targets?: ConsentSubscribeTargets,
): (() => void) => {
  const onStorage = (): void => {
    onChange();
  };
  const onLocal = (): void => {
    onChange();
  };
  const win =
    targets && 'win' in targets ? targets.win : typeof window !== 'undefined' ? window : null;
  const doc = targets && 'doc' in targets ? targets.doc : resolveConsentTarget();
  win?.addEventListener('storage', onStorage);
  doc?.addEventListener(CONSENT_CHANGED_EVENT, onLocal);
  // Prime the subscriber once so consumers adopt the stored state immediately.
  onChange();
  return () => {
    win?.removeEventListener('storage', onStorage);
    doc?.removeEventListener(CONSENT_CHANGED_EVENT, onLocal);
  };
};

// ---- Identifiers (created ONLY after a grant; removed on reject) ----------

interface SessionRecord {
  id: string;
  at: number;
}

const randomId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  throw new Error('secure random UUID generation is unavailable');
};

export const ensureAnonymousId = (
  storage: ConsentStorageLike | null = defaultStorage(),
): string => {
  const existing = storage?.getItem(ANON_ID_KEY);
  if (existing && existing.length >= 8) {
    return existing;
  }
  const created = randomId();
  storage?.setItem(ANON_ID_KEY, created);
  return created;
};

export const getAnonymousId = (storage: ConsentStorageLike | null = defaultStorage()): string | null =>
  storage?.getItem(ANON_ID_KEY) ?? null;

/** Session id: sessionStorage-backed, rotates after SESSION_ROTATE_MS idle. */
export const getSessionId = (
  session: ConsentStorageLike | null = defaultSessionStorage(),
  now: number = Date.now(),
): string => {
  const raw = session?.getItem(SESSION_ID_KEY);
  if (raw) {
    try {
      const record = JSON.parse(raw) as SessionRecord;
      if (
        typeof record.id === 'string' &&
        record.id.length >= 8 &&
        typeof record.at === 'number' &&
        now - record.at < SESSION_ROTATE_MS
      ) {
        // Refresh the activity stamp while keeping the same session id.
        session?.setItem(SESSION_ID_KEY, JSON.stringify({ id: record.id, at: now }));
        return record.id;
      }
    } catch {
      // fall through → rotate
    }
  }
  const created = randomId();
  session?.setItem(SESSION_ID_KEY, JSON.stringify({ id: created, at: now }));
  return created;
};

/** Removes every tracking identifier (completed reject / reset). */
export const clearTrackingIds = (
  storage: ConsentStorageLike | null = defaultStorage(),
  session: ConsentStorageLike | null = defaultSessionStorage(),
): void => {
  storage?.removeItem(ANON_ID_KEY);
  session?.removeItem(SESSION_ID_KEY);
};
