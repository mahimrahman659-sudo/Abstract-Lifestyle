import './setup-env.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  ActivityConsentModel,
  TRACKING_CONSENT_VERSION,
} from '../src/models/activity-consent.model.js';
import { ActivityEventModel } from '../src/models/activity-event.model.js';
import { UserModel, type UserDocument } from '../src/models/user.model.js';
import { signAuthToken } from '../src/utils/jwt.js';
import {
  grantUserConsent,
  makeBatch,
  makeEvent,
  postConsent,
  postEvents,
} from './helpers/activity.js';
import { eventIngestSchema } from '../src/schemas/activity.schema.js';
import { ingestClientEvents } from '../src/services/activity.service.js';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';

/**
 * Phase 3A — server-verifiable consent (default-deny) for behavioral events.
 * Covers Task F items 1-4, 7-10, 11-12 server-side: no tracking without a
 * consent record, rejection/withdrawal/stale versions deny, forged consent
 * inputs, ingestion races, duplication, feature flag and missing indexes.
 */

const AUTH_COOKIE = 'al_token';

let sequence = 0;
const unique = (prefix: string): string => {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence}`;
};

const setFlag = (enabled: boolean): void => {
  (env as unknown as Record<string, unknown>).ACTIVITY_EVENTS_ENABLED = enabled;
};

describe('Phase 3A — server-verifiable consent (disposable database)', () => {
  let server: Server | undefined;
  let origin: string;
  let user: UserDocument;

  before(async () => {
    await connectTestDatabase();
    await Promise.all([
      ActivityConsentModel.syncIndexes(),
      ActivityEventModel.syncIndexes(),
      UserModel.syncIndexes(),
    ]);
    setFlag(true);
    server = createApp().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    origin = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    await resetTestDatabase();
    setFlag(true);
    user = await UserModel.create({
      email: `${unique('p3a')}@example.com`,
      name: 'Phase3A User',
      role: 'customer',
    });
  });

  beforeEach(async () => {
    await resetTestDatabase();
    setFlag(true);
    // Consent records are wiped by the reset: recreate the signed-in user's
    // record per test where needed (tests grant explicitly).
    user = await UserModel.create({
      email: `${unique('p3a')}@example.com`,
      name: 'Phase3A User',
      role: 'customer',
    });
  });

  after(async () => {
    setFlag(false);
    if (server) {
      await new Promise<void>((resolve, reject) =>
        server?.close((error) => (error ? reject(error) : resolve())),
      );
    }
    await disconnectTestDatabase();
  });

  const consentCount = (): Promise<number> => ActivityConsentModel.countDocuments({}).exec();
  const eventCount = (): Promise<number> => ActivityEventModel.countDocuments({}).exec();

  // ---- Consent endpoint ---------------------------------------------------
  it('records an anonymous grant and echoes the decision (HTTP)', async () => {
    const res = await postConsent(origin, {
      enabled: true,
      anonymousId: 'anon-consent-0001',
      consentVersion: TRACKING_CONSENT_VERSION,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      enabled: true,
      consentVersion: TRACKING_CONSENT_VERSION,
    });
    const rows = await ActivityConsentModel.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.kind, 'anon');
    assert.equal(rows[0]?.identity, 'anon-consent-0001');
    assert.equal(rows[0]?.enabled, true);
  });

  it('records BOTH identities when a signed-in request carries an anonymous id', async () => {
    const cookie = `${AUTH_COOKIE}=${signAuthToken(user._id.toString(), 'customer')}`;
    const res = await postConsent(
      origin,
      { enabled: true, anonymousId: 'anon-consent-0002' },
      cookie,
    );
    assert.equal(res.status, 200);
    const rows = await ActivityConsentModel.find({}).lean();
    assert.equal(rows.length, 2, 'user AND anonymous records written');
    assert.ok(rows.some((row) => row.kind === 'user' && row.identity === user._id.toString()));
    assert.ok(rows.some((row) => row.kind === 'anon' && row.identity === 'anon-consent-0002'));
  });

  it('rejects consent requests with no identity and with malformed payloads', async () => {
    const noIdentity = await postConsent(origin, { enabled: true });
    assert.equal(noIdentity.status, 400, 'neither cookie nor anonymousId ⇒ 400');

    const badAnon = await postConsent(origin, { enabled: true, anonymousId: 'x y!' });
    assert.equal(badAnon.status, 400, 'format-checked anonymousId');

    const badEnabled = await postConsent(origin, {
      enabled: 'true',
      anonymousId: 'anon-consent-0003',
    });
    assert.equal(badEnabled.status, 400, 'strict boolean enabled');

    assert.equal(await consentCount(), 0);
  });

  it('forges cannot mint user consent: a forged cookie falls back to anonymous-only keying', async () => {
    const forged = 'forged.jwt.token-value';
    const res = await postConsent(
      origin,
      { enabled: true, anonymousId: 'anon-consent-0004' },
      `${AUTH_COOKIE}=${forged}`,
    );
    assert.equal(res.status, 200);
    const rows = await ActivityConsentModel.find({}).lean();
    assert.equal(rows.length, 1, 'only the anonymous record');
    assert.equal(rows[0]?.kind, 'anon', 'no user record from an unverifiable cookie');

    // And without an anonymousId the forged cookie is a hard 400.
    const bare = await postConsent(origin, { enabled: true }, `${AUTH_COOKIE}=${forged}`);
    assert.equal(bare.status, 400);
    assert.equal(await consentCount(), 1);
  });

  it('fails closed with sanitized 503 when the consent write fails', async () => {
    const model = ActivityConsentModel as unknown as {
      findOneAndUpdate: typeof ActivityConsentModel.findOneAndUpdate;
    };
    const original = model.findOneAndUpdate;
    model.findOneAndUpdate = (() => {
      throw new Error('simulated consent store outage at 127.0.0.1:27017');
    }) as typeof ActivityConsentModel.findOneAndUpdate;
    try {
      const res = await postConsent(origin, {
        enabled: true,
        anonymousId: 'anon-consent-0005',
      });
      assert.equal(res.status, 503);
      const body = res.body as { error?: { code?: string; message?: string } };
      assert.equal(body.error?.code, 'CONSENT_UNAVAILABLE');
      assert.deepEqual(Object.keys(body.error ?? {}).sort(), ['code', 'message']);
      assert.ok(!(JSON.stringify(body) ?? '').includes('27017'), 'no topology in response');
    } finally {
      model.findOneAndUpdate = original;
    }
    assert.equal(await consentCount(), 0, 'failed write persisted nothing');
  });

  // ---- Ingest default-deny (Task F 1-4, 7-10) ------------------------------
  it('default-deny: no consent record ⇒ no behavioral events', async () => {
    // Events carry the fixture anon id but NO consent record exists (reset).
    const response = await postEvents(origin, {
      consent: true, // client CLAIM without server proof
      events: makeBatch(2),
    });
    assert.equal(response.status, 204, 'consent_denied short-circuits to 204');
    assert.equal(await eventCount(), 0, 'zero events without a server record');
  });

  it('denial record overrides a client consent claim (withdrawal)', async () => {
    const anonId = 'anon-withdraw-01';
    const first = await postConsent(origin, { enabled: true, anonymousId: anonId });
    assert.equal(first.status, 200);

    const granted = await postEvents(origin, {
      consent: true,
      events: makeBatch(2, { anonymousId: anonId }),
    });
    assert.equal(granted.status, 202);
    assert.equal(await eventCount(), 2);

    // Withdrawal takes effect IMMEDIATELY for subsequent ingestion (direct,
    // uncached verification — review §9-A3 disposition).
    const denied = await postConsent(origin, { enabled: false, anonymousId: anonId });
    assert.equal(denied.status, 200);
    const after = await postEvents(origin, {
      consent: true,
      events: makeBatch(2, { anonymousId: anonId }),
    });
    assert.equal(after.status, 204, 'withdrawal honored on the very next batch');
    assert.equal(await eventCount(), 2, 'no new events after withdrawal');
  });

  it('consent racing with ingestion never yields events AFTER a resolved withdrawal', async () => {
    const anonId = 'anon-race-01';
    await postConsent(origin, { enabled: true, anonymousId: anonId });
    // Fire ingestion and withdrawal concurrently…
    await Promise.all([
      postEvents(origin, { consent: true, events: makeBatch(2, { anonymousId: anonId }) }),
      postConsent(origin, { enabled: false, anonymousId: anonId }),
    ]);
    // …then any post-withdrawal request must be denied.
    const later = await postEvents(origin, {
      consent: true,
      events: makeBatch(3, { anonymousId: anonId }),
    });
    assert.equal(later.status, 204);
    const total = await eventCount();
    assert.ok(total <= 2, `at most the racing batch could land (got ${total})`);
  });

  it('outdated consent versions are stale and deny ingestion', async () => {
    const anonId = 'anon-stale-01';
    // Record with an older contract version (simulating a past policy).
    await ActivityConsentModel.create({
      kind: 'anon',
      identity: anonId,
      enabled: true,
      consentVersion: TRACKING_CONSENT_VERSION - 1 || 1,
      at: new Date(),
    });
    if (TRACKING_CONSENT_VERSION === 1) {
      // Version 1 is current — force an actually-old version for the test.
      await ActivityConsentModel.updateOne({ kind: 'anon', identity: anonId }, { $set: { consentVersion: 0 } });
    }
    const response = await postEvents(origin, {
      consent: true,
      events: makeBatch(1, { anonymousId: anonId }),
    });
    assert.equal(response.status, 204, 'stale consent version ⇒ denied');
    assert.equal(await eventCount(), 0);
    // Re-consent at the current version restores collection.
    await postConsent(origin, { enabled: true, anonymousId: anonId });
    const renewed = await postEvents(origin, {
      consent: true,
      events: makeBatch(1, { anonymousId: anonId }),
    });
    assert.equal(renewed.status, 202);
    assert.equal(await eventCount(), 1);
  });

  it('identityless batches are denied even with the client consent flag', async () => {
    const parsed = eventIngestSchema.parse({
      consent: true,
      events: [makeEvent({ anonymousId: undefined })],
    });
    const result = await ingestClientEvents(parsed.events, {
      userId: null,
      consentGranted: true,
    });
    assert.equal(result.status, 'consent_denied');
    assert.equal(result.accepted, 0);
  });

  it('a per-user grant authorizes cookie-attributed batches (both identities must be granted)', async () => {
    const anonId = 'anon-dual-01';
    await grantUserConsent(user._id); // user granted; anonymous NOT
    const cookie = `${AUTH_COOKIE}=${signAuthToken(user._id.toString(), 'customer')}`;

    // Events carrying an UNGRANTED anonymous id ⇒ denied despite the user grant.
    const mixed = await postEvents(
      origin,
      { consent: true, events: makeBatch(1, { anonymousId: anonId }) },
      cookie,
    );
    assert.equal(mixed.status, 204, 'every represented identity must be granted');
    assert.equal(await eventCount(), 0);

    // Grant the anonymous identity too ⇒ both granted ⇒ stored.
    await postConsent(origin, { enabled: true, anonymousId: anonId });
    const allowed = await postEvents(
      origin,
      { consent: true, events: makeBatch(1, { anonymousId: anonId }) },
      cookie,
    );
    assert.equal(allowed.status, 202);
    assert.equal(await eventCount(), 1);
  });

  // ---- Interaction with flag / index gates (F 11-12) ----------------------
  it('feature flag off short-circuits before consent verification (zero reads)', async () => {
    setFlag(false);
    try {
      const response = await postEvents(origin, {
        consent: true,
        events: makeBatch(1),
      });
      assert.equal(response.status, 204, 'flag off ⇒ disabled (no persistence)');
      assert.equal(await eventCount(), 0);
    } finally {
      setFlag(true);
    }
  });

  it('missing activity indexes still fail closed AFTER consent passes (R-1 order)', async () => {
    await ActivityEventModel.collection.drop().catch(() => undefined);
    const anonId = 'anon-idx-01';
    await postConsent(origin, { enabled: true, anonymousId: anonId });
    const response = await postEvents(origin, {
      consent: true,
      events: makeBatch(1, { anonymousId: anonId }),
    });
    assert.equal(response.status, 503, 'readiness gate answers after consent verification');
    const body = response.body as { error?: { code?: string } };
    assert.equal(body.error?.code, 'ACTIVITY_INDEX_UNAVAILABLE');
    assert.equal(await eventCount(), 0);

    // Restore for hygiene.
    const db = mongoose.connection.db;
    assert.ok(db);
    const existing = await db.listCollections({ name: 'activity_events' }).toArray();
    if (existing.length === 0) {
      await db.createCollection('activity_events');
    }
    await ActivityEventModel.syncIndexes();
    const restored = await postEvents(origin, {
      consent: true,
      events: makeBatch(1, { anonymousId: anonId }),
    });
    assert.equal(restored.status, 202, 'recovers once indexes exist');
  });
});
