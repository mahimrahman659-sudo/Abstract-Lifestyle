import './setup-env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  ActivityEventModel,
  type ActivityEvent,
} from '../src/models/activity-event.model.js';
import {
  ActivityConsentModel,
  TRACKING_CONSENT_VERSION,
} from '../src/models/activity-consent.model.js';
import { UserModel, type UserDocument } from '../src/models/user.model.js';
import { signAuthToken } from '../src/utils/jwt.js';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';

/**
 * Phase 3B - presence heartbeat ingestion and live-visitor accuracy
 * (Task F): heartbeat refresh, idle ageing, guest/authenticated distinctions,
 * multi-tab sessions, withdrawal, disabled tracking, genuine-zero vs
 * unavailable, and isolation from commerce KPIs. The panel keeps its
 * approximate-consented-sessions contract; no new transport or collection.
 */

const setFlag = (enabled: boolean): void => {
  (env as unknown as Record<string, unknown>).ACTIVITY_EVENTS_ENABLED = enabled;
};

const ANON = 'anon-presence-01';

interface LiveBody {
  trackingEnabled: boolean;
  visitors5m: number;
  cartsWithItems: number;
  openCheckouts: number;
  sessions: Array<{ identity: string; userId?: string; path?: string; events: number }>;
  stale: boolean;
}

describe('Phase 3B - presence heartbeat and live visitor accuracy (disposable database)', () => {
  let server: Server | undefined;
  let origin = '';
  let admin: UserDocument;
  let customer: UserDocument;

  const get = async (path: string, cookie?: string): Promise<Response> =>
    fetch(`${origin}/api${path}`, { headers: cookie ? { Cookie: cookie } : {} });

  const post = async (path: string, payload: unknown, cookie?: string): Promise<Response> =>
    fetch(`${origin}/api${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify(payload),
    });

  const adminCookie = (): string => `al_token=${signAuthToken(admin._id.toString(), 'admin')}`;

  const grantAnon = async (identity: string): Promise<void> => {
    await ActivityConsentModel.create({
      kind: 'anon',
      identity,
      enabled: true,
      consentVersion: TRACKING_CONSENT_VERSION,
      at: new Date(),
    });
  };

  const presenceEvent = (overrides: Partial<ActivityEvent> = {}): Record<string, unknown> => ({
    eventId: randomUUID(),
    type: 'session.presence',
    source: 'client',
    ts: new Date(),
    createdAt: new Date(),
    anonymousId: ANON,
    ...overrides,
  });

  const seed = (fields: Partial<ActivityEvent> = {}): Promise<unknown> =>
    ActivityEventModel.create(presenceEvent(fields));

  const live = async (): Promise<LiveBody> => {
    const response = await get('/admin/activity/live', adminCookie());
    assert.equal(response.status, 200);
    return (await response.json()) as LiveBody;
  };

  before(async () => {
    await connectTestDatabase();
    await Promise.all([
      ActivityEventModel.syncIndexes(),
      ActivityConsentModel.syncIndexes(),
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
    admin = await UserModel.create({
      email: `p3b-admin-${Date.now()}@example.com`,
      name: 'Phase3B Admin',
      role: 'admin',
    });
    customer = await UserModel.create({
      email: `p3b-cust-${Date.now()}@example.com`,
      name: 'Phase3B Customer',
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

  // ---- taxonomy -----------------------------------------------------------

  it('accepts session.presence through the client ingest path (consent-gated)', async () => {
    await grantAnon(ANON);
    const response = await post('/events', {
      consent: true,
      events: [
        {
          eventId: randomUUID(),
          type: 'session.presence',
          ts: new Date().toISOString(),
          anonymousId: ANON,
          sessionId: 'sess-presence-01',
          path: '/products',
        },
      ],
    });
    assert.equal(response.status, 202, 'dedicated presence type is client-accepted');
    const doc = await ActivityEventModel.findOne({ type: 'session.presence' }).lean();
    assert.ok(doc);
    assert.equal(doc.source, 'client');
    assert.equal(doc.sessionId, 'sess-presence-01');
    assert.equal(doc.path, '/products');
  });

  it('rejects no presence data beyond the whitelist (no ip/user-agent/PII fields)', async () => {
    await grantAnon(ANON);
    await post('/events', {
      consent: true,
      events: [
        {
          eventId: randomUUID(),
          type: 'session.presence',
          ts: new Date().toISOString(),
          anonymousId: ANON,
          ip: '203.0.113.9',
          userAgent: 'Mozilla/5.0',
          email: 'someone@example.test',
        },
      ],
    });
    const doc = await ActivityEventModel.findOne({ type: 'session.presence' }).lean();
    assert.ok(doc);
    for (const forbidden of ['ip', 'userAgent', 'email']) {
      assert.ok(!(forbidden in doc), `${forbidden} must not persist`);
    }
  });

  // ---- live accuracy (Task F) --------------------------------------------

  it('presence heartbeat refresh keeps a stationary session inside the 5-minute window', async () => {
    const now = Date.now();
    await seed({ sessionId: 'sess-active', ts: new Date(now - 4.5 * 60_000), path: '/products' });
    await seed({ sessionId: 'sess-active', ts: new Date(now - 30_000), path: '/products' });

    const body = await live();
    assert.equal(body.trackingEnabled, true);
    assert.equal(body.visitors5m, 1, 'heartbeat refresh keeps one active session');
    const session = body.sessions[0];
    assert.equal(session?.identity, 's:sess-active');
    assert.ok((session?.events ?? 0) >= 2, 'both beats counted');
    assert.equal(body.stale, false, 'genuine answer, not a stale one');
  });

  it('an idle session with no beats for over 5 minutes ages out (genuine zero)', async () => {
    await seed({ sessionId: 'sess-idle', ts: new Date(Date.now() - 6 * 60_000) });

    const body = await live();
    assert.equal(body.visitors5m, 0, 'idle session not counted');
    assert.equal(body.sessions.length, 0);
    assert.equal(body.stale, false, 'zero sessions is a genuine zero, not unavailable data');
    assert.equal(body.trackingEnabled, true);
  });

  it('distinguishes guest, authenticated and anonymous-bucket sessions', async () => {
    const now = Date.now();
    await seed({ sessionId: 'sess-user', userId: customer._id, ts: new Date(now - 10_000) });
    await seed({ sessionId: 'sess-guest', ts: new Date(now - 10_000) });
    await seed({ ts: new Date(now - 10_000) }); // neither sessionId nor userId

    const body = await live();
    assert.equal(body.visitors5m, 3, 'three distinct identities');
    const byIdentity = new Map(body.sessions.map((s) => [s.identity, s]));
    const userSession = byIdentity.get('s:sess-user');
    assert.equal(userSession?.userId, customer._id.toString(), 'authenticated session carries userId');
    const guest = byIdentity.get('s:sess-guest');
    assert.ok(guest);
    assert.equal(guest.userId, undefined, 'guest session stays unattributed');
    const anonBucket = byIdentity.get('anon');
    assert.ok(anonBucket, 'events without sessionId fall into the anon bucket');
    assert.equal(anonBucket.userId, undefined);
  });

  it('counts each tab (session id) separately without merging identities', async () => {
    const now = Date.now();
    // Same browser (anonymousId), two tabs -> two tab-scoped session ids.
    await seed({ sessionId: 'sess-tab-1', anonymousId: ANON, ts: new Date(now - 5_000) });
    await seed({ sessionId: 'sess-tab-2', anonymousId: ANON, ts: new Date(now - 5_000) });

    const body = await live();
    assert.equal(body.visitors5m, 2, 'two tabs are two approximate sessions (documented)');
    const identities = body.sessions.map((s) => s.identity).sort();
    assert.deepEqual(identities, ['s:sess-tab-1', 's:sess-tab-2']);
    for (const session of body.sessions) {
      assert.equal(session.userId, undefined, 'no retroactive attribution');
    }
  });

  it('consent withdrawal stops presence ingestion and freezes the live count', async () => {
    const now = Date.now();
    await grantAnon(ANON);
    await seed({ sessionId: 'sess-withdraw', ts: new Date(now - 5_000) });
    assert.equal((await live()).visitors5m, 1);

    const deny = await post('/events/consent', { enabled: false, anonymousId: ANON });
    assert.equal(deny.status, 200, 'withdrawal recorded');

    const ingest = await post('/events', {
      consent: true,
      events: [
        {
          eventId: randomUUID(),
          type: 'session.presence',
          ts: new Date().toISOString(),
          anonymousId: ANON,
          sessionId: 'sess-withdraw',
        },
      ],
    });
    assert.equal(ingest.status, 204, 'presence after withdrawal is refused');
    const body = await live();
    assert.equal(body.visitors5m, 1, 'count unchanged — no new beat persisted');
    assert.equal(await ActivityEventModel.countDocuments({ sessionId: 'sess-withdraw' }), 1);
  });

  it('reports trackingEnabled=false while the flag is off (panel contract)', async () => {
    setFlag(false);
    const body = await live();
    assert.equal(body.trackingEnabled, false);
    assert.equal(body.visitors5m, 0, 'no collection while disabled');
    setFlag(true);
  });

  it('presence beats never create commerce KPIs (carts/checkout counts untouched)', async () => {
    await seed({ sessionId: 'sess-kpi', ts: new Date() });
    await seed({ sessionId: 'sess-kpi', ts: new Date() });
    const body = await live();
    assert.equal(body.visitors5m, 1);
    assert.equal(body.cartsWithItems, 0, 'presence does not fabricate carts');
    assert.equal(body.openCheckouts, 0, 'presence does not fabricate checkouts');
  });

  it('the recent feed surfaces session.presence as a client event', async () => {
    await seed({ sessionId: 'sess-feed', path: '/products', ts: new Date() });
    const response = await get('/admin/activity/recent', adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as { items: ActivityEvent[] };
    const presence = body.items.find((item) => item.type === 'session.presence');
    assert.ok(presence, 'presence beat visible to admins');
    assert.equal(presence.source, 'client');
  });
});
