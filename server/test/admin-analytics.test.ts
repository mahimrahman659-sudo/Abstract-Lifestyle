import './setup-env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Types } from 'mongoose';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { ActivityEventModel, type ActivityEventType } from '../src/models/activity-event.model.js';
import { CategoryModel } from '../src/models/category.model.js';
import { OrderModel } from '../src/models/order.model.js';
import { ProductModel } from '../src/models/product.model.js';
import { UserModel, type UserDocument } from '../src/models/user.model.js';
import { signAuthToken } from '../src/utils/jwt.js';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';

/**
 * Phase 3C — business growth analytics (deterministic fixtures).
 *
 * Covers: metric formulas and denominators, ordered funnel progression and
 * out-of-order rejection, identity dedupe, multi-session counting, missing
 * attribution, zero denominators, Dhaka date boundaries, presence-exclusion
 * (a300-event flood), cancelled/refunded/deleted-product handling, disabled
 * tracking, authorization, validation caps, stale budgets and error paths.
 */

const DAY_MS = 86_400_000;
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

const setFlag = (enabled: boolean): void => {
  (env as unknown as Record<string, unknown>).ACTIVITY_EVENTS_ENABLED = enabled;
};

const dhakaDayStartMs = (timeMs: number): number =>
  Math.floor((timeMs + DHAKA_OFFSET_MS) / DAY_MS) * DAY_MS - DHAKA_OFFSET_MS;

/** Sunday-start week boundary in Asia/Dhaka (matches server + $dateTrunc). */
const dhakaWeekStartMs = (timeMs: number): number => {
  const dayStart = dhakaDayStartMs(timeMs);
  const dow = new Date(dayStart + DHAKA_OFFSET_MS).getUTCDay(); // 0=Sun
  return dayStart - dow * DAY_MS;
};

const dhakaDayKey = (timeMs: number): string =>
  new Date(timeMs + DHAKA_OFFSET_MS).toISOString().slice(0, 10);

/** A Dhaka range that always crosses two Sunday-start weeks with a partial
 * first week (Tuesday start .. now), independent of the current weekday. */
const twoWeekRange = (): { fromMs: number; toMs: number; weekStart: number } => {
  const weekStart = dhakaWeekStartMs(Date.now());
  const fromMs = weekStart - 5 * DAY_MS; // Tuesday of the previous week
  const toMs = Math.max(Date.now(), fromMs + DAY_MS);
  return { fromMs, toMs, weekStart };
};


/** Fixed window: Dhaka midnight30 days ago .. +24h (well within the cap). */
const BASE = dhakaDayStartMs(Date.now()) - 30 * DAY_MS;
const RANGE_FROM = new Date(BASE);
const RANGE_TO = new Date(BASE + DAY_MS - 1000);
const rangeQuery = `from=${RANGE_FROM.toISOString()}&to=${RANGE_TO.toISOString()}`;

// Deterministic identities ----------------------------------------------------
const C1 = new Types.ObjectId('6550000000000000000000c1');
const C2 = new Types.ObjectId('6550000000000000000000c2');
const P1 = new Types.ObjectId('6550000000000000000000b1');
const P2 = new Types.ObjectId('6550000000000000000000b2');
const P3 = new Types.ObjectId('6550000000000000000000b3');
const PX = new Types.ObjectId('6550000000000000000000bf'); // deleted product
const V1 = new Types.ObjectId('6550000000000000000000ef');

interface SeedEvent {
  type: ActivityEventType;
  ts: Date;
  source?: 'client' | 'server';
  sessionId?: string;
  userId?: Types.ObjectId;
  productId?: Types.ObjectId;
  orderId?: Types.ObjectId;
  query?: string;
  path?: string;
}

const seedEvent = (event: SeedEvent): Promise<unknown> =>
  ActivityEventModel.create({
    eventId: randomUUID(),
    type: event.type,
    source: event.source ?? 'client',
    ts: event.ts,
    createdAt: new Date(),
    ...(event.sessionId ? { sessionId: event.sessionId } : {}),
    ...(event.userId ? { userId: event.userId } : {}),
    ...(event.productId ? { productId: event.productId } : {}),
    ...(event.orderId ? { orderId: event.orderId } : {}),
    ...(event.query !== undefined ? { query: event.query } : {}),
    ...(event.path !== undefined ? { path: event.path } : {}),
  });

interface SeedOrderInput {
  orderNumber: string;
  user: Types.ObjectId;
  items: Array<{ product: Types.ObjectId; name: string; quantity: number; lineTotal: number }>;
  status: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus: 'unpaid' | 'paid' | 'refunded' | 'pending_verification' | 'refund_pending' | 'rejected' | 'awaiting_payment' | 'cancelled';
  createdAt: Date;
}

const seedOrder = (input: SeedOrderInput): Promise<{ _id: Types.ObjectId }> =>
  OrderModel.create({
    orderNumber: input.orderNumber,
    user: input.user,
    items: input.items.map((item, index) => ({
      product: item.product,
      variant: V1,
      name: item.name,
      sku: `SKU-${input.orderNumber}-${index}`,
      unitPrice: Math.round(item.lineTotal / item.quantity),
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    })),
    shippingAddress: { fullName: 'Analytics Fixture', phone: '01700000000', line1: 'Fixture road' },
    paymentMethod: 'cod',
    paymentStatus: input.paymentStatus,
    subtotal: input.items.reduce((sum, item) => sum + item.lineTotal, 0),
    shippingFee: 0,
    total: input.items.reduce((sum, item) => sum + item.lineTotal, 0),
    status: input.status,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  }) as Promise<{ _id: Types.ObjectId }>;

describe('Phase 3C — business growth analytics (disposable database)', () => {
  let server: Server | undefined;
  let origin = '';
  let admin: UserDocument;
  let customer: UserDocument;
  let order1: { _id: Types.ObjectId };

  const get = async (path: string, cookie?: string): Promise<Response> =>
    fetch(`${origin}/api${path}`, { headers: cookie ? { Cookie: cookie } : {} });

  const adminCookie = (): string => `al_token=${signAuthToken(admin._id.toString(), 'admin')}`;

  before(async () => {
    await connectTestDatabase();
    await Promise.all([
      ActivityEventModel.syncIndexes(),
      OrderModel.syncIndexes(),
      ProductModel.syncIndexes(),
      CategoryModel.syncIndexes(),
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
      email: `p3c-admin-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      name: 'Phase3C Admin',
      role: 'admin',
    });
    customer = await UserModel.create({
      email: `p3c-cust-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      name: 'Phase3C Customer',
      role: 'customer',
    });

    // Catalog (PX intentionally never created → deleted product).
    const category = await CategoryModel.create({
      name: 'Analytics fixture',
      slug: 'analytics-fixture',
      sortOrder: 0,
    });
    for (const [id, name, slug] of [
      [P1, 'Linen shirt', 'linen-shirt'],
      [P2, 'Canvas tote', 'canvas-tote'],
      [P3, 'Silent scarf', 'silent-scarf'],
    ] as const) {
      await ProductModel.create({
        _id: id,
        name,
        slug,
        description: 'Analytics fixture product.',
        category: category._id,
        basePrice: 1000,
        status: 'active',
      });
    }

    // Authoritative orders (all inside the fixture range).
    order1 = await seedOrder({
      orderNumber: 'AL-P3C-001',
      user: C1,
      items: [{ product: P1, name: 'Linen shirt', quantity: 2, lineTotal: 25000 }],
      status: 'delivered',
      paymentStatus: 'paid',
      createdAt: new Date(BASE + 4 * 3600_000),
    });
    await seedOrder({
      orderNumber: 'AL-P3C-002',
      user: C2,
      items: [{ product: P2, name: 'Canvas tote', quantity: 1, lineTotal: 10000 }],
      status: 'cancelled',
      paymentStatus: 'unpaid',
      createdAt: new Date(BASE + 5 * 3600_000),
    });
    await seedOrder({
      orderNumber: 'AL-P3C-003',
      user: C2,
      items: [
        { product: P1, name: 'Linen shirt', quantity: 1, lineTotal: 12000 },
        { product: PX, name: 'Ghost garment', quantity: 3, lineTotal: 9000 },
      ],
      status: 'processing',
      paymentStatus: 'refunded',
      createdAt: new Date(BASE + 6 * 3600_000),
    });
    await seedOrder({
      orderNumber: 'AL-P3C-004',
      user: C1,
      items: [{ product: PX, name: 'Ghost garment', quantity: 2, lineTotal: 8000 }],
      status: 'delivered',
      paymentStatus: 'paid',
      createdAt: new Date(BASE + 7 * 3600_000),
    });

    // Behavioral fixtures ------------------------------------------------
    // Presence flood:300 liveness events carrying a productId on purpose —
    // they must never inflate impressions, views, sessions or the funnel.
    await ActivityEventModel.insertMany(
      Array.from({ length: 300 }, (_, index) => ({
        eventId: randomUUID(),
        type: 'session.presence',
        source: 'client',
        ts: new Date(BASE + 2 * 3600_000 + index),
        createdAt: new Date(),
        sessionId: 'sess-presence',
        productId: P1,
        path: '/products',
      })),
    );

    // Product interest (client).
    for (let i = 0; i < 3; i += 1) {
      await seedEvent({
        type: 'product.impression',
        ts: new Date(BASE + 30 * 60_000 + i),
        sessionId: 'sess-browse',
        productId: P1,
      });
    }
    await seedEvent({
      type: 'product.impression',
      ts: new Date(BASE + 31 * 60_000),
      sessionId: 'sess-browse',
      productId: P2,
    });
    for (let i = 0; i < 2; i += 1) {
      await seedEvent({
        type: 'product.impression',
        ts: new Date(BASE + 32 * 60_000 + i),
        sessionId: 'sess-browse',
        productId: P3,
      });
    }

    // Funnel fixtures — c1 completes the chain; c2 is out of order.
    for (let i = 0; i < 2; i += 1) {
      await seedEvent({
        type: 'product.view',
        ts: new Date(BASE + 3600_000 + i),
        sessionId: 'sess-c01',
        userId: C1,
        productId: P1,
      });
    }
    await seedEvent({
      type: 'product.view',
      ts: new Date(BASE + 3600_000),
      sessionId: 'sess-c02',
      userId: C2,
      productId: P2,
    });
    // Guest view (session identity only) and searches.
    await seedEvent({
      type: 'product.view',
      ts: new Date(BASE + 3600_000),
      sessionId: 'sess-g01',
      productId: P1,
    });
    await seedEvent({
      type: 'search.performed',
      ts: new Date(BASE + 40 * 60_000),
      sessionId: 'sess-s01',
      query: 'shirt',
    });
    await seedEvent({
      type: 'search.performed',
      ts: new Date(BASE + 41 * 60_000),
      sessionId: 'sess-s01',
      query: 'shirt',
    });
    await seedEvent({
      type: 'search.performed',
      ts: new Date(BASE + 42 * 60_000),
      sessionId: 'sess-g01',
      query: 'shoes',
    });

    // Server commerce facts.
    await seedEvent({
      type: 'cart.add',
      source: 'server',
      ts: new Date(BASE + 3600_000 + 1800_000), // after c1's view, within window
      userId: C1,
      productId: P1,
    });
    await seedEvent({
      type: 'cart.add',
      source: 'server',
      ts: new Date(BASE + 1800_000), // BEFORE c2's view → out of order
      userId: C2,
      productId: P1,
    });
    await seedEvent({
      type: 'checkout.started',
      source: 'server',
      ts: new Date(BASE + 3 * 3600_000),
      userId: C1,
    });
    await seedEvent({
      type: 'order.purchased',
      source: 'server',
      ts: new Date(BASE + 4 * 3600_000),
      userId: C1,
      orderId: order1._id,
    });

    // Dhaka day-boundary searches (today's preset only).
    const todayStart = dhakaDayStartMs(Date.now());
    await seedEvent({
      type: 'search.performed',
      ts: new Date(todayStart + 60_000),
      sessionId: 'sess-bound-late',
      query: 'later',
    });
    await seedEvent({
      type: 'search.performed',
      ts: new Date(todayStart - 1000),
      sessionId: 'sess-bound-early',
      query: 'earlier',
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

  // ---- Authorization -------------------------------------------------------

  it('authz: every analytics route is 401 anonymous, 403 customer, 200 admin', async () => {
    for (const path of [
      '/admin/activity/analytics/products',
      '/admin/activity/analytics/funnel',
      '/admin/activity/analytics/trends',
      '/admin/activity/analytics/traffic',
      '/admin/activity/analytics/search',
    ]) {
      assert.equal((await get(path)).status, 401, `anon ${path}`);
      assert.equal(
        (await get(path, `al_token=${signAuthToken(customer._id.toString(), 'customer')}`)).status,
        403,
        `customer ${path}`,
      );
      assert.equal((await get(path, adminCookie())).status, 200, `admin ${path}`);
    }
  });

  // ---- Validation caps -----------------------------------------------------

  it('validation: range spans, mixed inputs, limits and presets are rejected with 400', async () => {
    const adminC = adminCookie();

    // Span over the366-day cap.
    const tooWide = await get(
      `/admin/activity/analytics/products?from=${new Date(BASE - 400 * DAY_MS).toISOString()}&to=${new Date(BASE).toISOString()}`,
      adminC,
    );
    assert.equal(tooWide.status, 400);

    // preset mixed with custom range.
    const mixed = await get(
      `/admin/activity/analytics/funnel?preset=7d&from=${RANGE_FROM.toISOString()}&to=${RANGE_TO.toISOString()}`,
      adminC,
    );
    assert.equal(mixed.status, 400);

    // Half of a custom range.
    const half = await get(
      `/admin/activity/analytics/search?from=${RANGE_FROM.toISOString()}`,
      adminC,
    );
    assert.equal(half.status, 400);

    // Unknown preset.
    const badPreset = await get('/admin/activity/analytics/traffic?preset=forever', adminC);
    assert.equal(badPreset.status, 400);

    // Limit cap.
    const badLimit = await get(`/admin/activity/analytics/products?${rangeQuery}&limit=51`, adminC);
    assert.equal(badLimit.status, 400);

    // Bad granularity.
    const badGran = await get(`/admin/activity/analytics/trends?${rangeQuery}&granularity=hour`, adminC);
    assert.equal(badGran.status, 400);

    // End before start.
    const inverted = await get(
      `/admin/activity/analytics/trends?from=${RANGE_TO.toISOString()}&to=${RANGE_FROM.toISOString()}`,
      adminC,
    );
    assert.equal(inverted.status, 400);
  });

  // ---- Product performance (Task D) ---------------------------------------

  it('products: impressions/views/cart-adds exclude presence; orders split by state; deleted product uses snapshot', async () => {
    const response = await get(`/admin/activity/analytics/products?${rangeQuery}&limit=50`, adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      trackingEnabled: boolean;
      stale: boolean;
      total: number;
      totalPages: number;
      items: Array<{
        productId: string;
        name: string;
        status: string;
        behavioral: { impressions: number; detailViews: number; cartAdds: number; interest: Array<{ day: string; impressions: number; detailViews: number }> } | null;
        operational: {
          ordersCount: number;
          unitsOrdered: number;
          unitsCancelled: number;
          unitsPaid: number;
          unitsRefunded: number;
          valueOrderedPoisha: number;
          valuePaidPoisha: number;
          valueRefundedPoisha: number;
          attributedUnits: number;
          attributedValuePoisha: number;
        } | null;
      }>;
    };
    assert.equal(body.trackingEnabled, true);
    assert.equal(body.stale, false);
    assert.equal(body.total, 4, 'P1..P3 plus the deleted PX (via order snapshots)');
    assert.equal(body.totalPages, 1);

    const byId = new Map(body.items.map((row) => [row.productId, row]));
    const p1 = byId.get(P1.toString());
    assert.ok(p1);
    // The300 presence events with productId P1 must not appear anywhere:
    assert.equal(p1.behavioral?.impressions, 3, 'presence flood excluded from impressions');
    assert.equal(p1.behavioral?.detailViews, 3, 'presence flood excluded from views (c1 x2 + guest x1 only)');
    assert.equal(p1.behavioral?.cartAdds, 2, 'both cart.add events (c1 in-window, c2 out-of-order)');
    assert.equal(p1.behavioral?.interest.length, 1, 'single Dhaka day bucket');
    assert.equal(p1.behavioral?.interest[0]?.impressions, 3);
    assert.equal(p1.behavioral?.interest[0]?.detailViews, 3);
    assert.equal(p1.operational?.ordersCount, 2, 'O1 + O3 touch P1');
    assert.equal(p1.operational?.unitsOrdered, 3, '2 (O1) + 1 (O3), none cancelled');
    assert.equal(p1.operational?.unitsPaid, 2, 'O1 paid');
    assert.equal(p1.operational?.unitsRefunded, 1, 'O3 refunded');
    assert.equal(p1.operational?.valueOrderedPoisha, 37000, '25000 + 12000 (cancelled excluded: none)');
    assert.equal(p1.operational?.valuePaidPoisha, 25000);
    assert.equal(p1.operational?.valueRefundedPoisha, 12000);
    assert.equal(p1.operational?.attributedUnits, 2, 'only O1: c1 viewed P1 before purchasing');
    assert.equal(p1.operational?.attributedValuePoisha, 25000);

    const p2 = byId.get(P2.toString());
    assert.ok(p2);
    assert.equal(p2.behavioral?.impressions, 1);
    assert.equal(p2.behavioral?.detailViews, 1);
    assert.equal(p2.behavioral?.cartAdds, 0);
    assert.equal(p2.operational?.ordersCount, 1);
    assert.equal(p2.operational?.unitsOrdered, 0, 'its only order is cancelled');
    assert.equal(p2.operational?.unitsCancelled, 1);
    assert.equal(p2.operational?.attributedUnits, 0, 'cancelled orders never attribute');

    const p3 = byId.get(P3.toString());
    assert.ok(p3);
    assert.equal(p3.behavioral?.impressions, 2);
    assert.equal(p3.behavioral?.detailViews, 0, 'true zero, not null');
    assert.equal(p3.operational?.ordersCount, 0, 'true zero, not null');
    assert.equal(p3.operational?.unitsOrdered, 0);

    const px = byId.get(PX.toString());
    assert.ok(px, 'deleted product still reported via order snapshots');
    assert.equal(px.name, 'Ghost garment', 'name recovered from the order snapshot');
    assert.equal(px.status, 'deleted');
    assert.equal(px.behavioral?.impressions, 0, 'true zero (available), not null');
    assert.equal(px.behavioral?.detailViews, 0);
    assert.equal(px.operational?.ordersCount, 2, 'O3 + O4');
    assert.equal(px.operational?.unitsOrdered, 5, '3 + 2, none cancelled');
    assert.equal(px.operational?.unitsPaid, 2, 'O4 paid');
    assert.equal(px.operational?.unitsRefunded, 3, 'O3 refunded');
    assert.equal(px.operational?.valueOrderedPoisha, 17000, '9000 + 8000');
    assert.equal(px.operational?.attributedUnits, 0, 'nobody viewed PX before ordering it');

    // Sort: unitsOrdered desc → PX(5), P1(3), then views → P2, P3.
    assert.deepEqual(
      body.items.map((row) => row.productId),
      [PX.toString(), P1.toString(), P2.toString(), P3.toString()],
    );
  });

  it('products: pagination slices deterministically', async () => {
    const page1 = (await (
      await get(`/admin/activity/analytics/products?${rangeQuery}&limit=2&page=1`, adminCookie())
    ).json()) as { items: Array<{ productId: string }>; totalPages: number; page: number };
    const page2 = (await (
      await get(`/admin/activity/analytics/products?${rangeQuery}&limit=2&page=2`, adminCookie())
    ).json()) as { items: Array<{ productId: string }>; totalPages: number; page: number };
    assert.equal(page1.totalPages, 2);
    assert.equal(page1.page, 1);
    assert.equal(page1.items.length, 2);
    assert.equal(page2.items.length, 2);
    assert.notEqual(page1.items[0]?.productId, page2.items[0]?.productId);
    // Out-of-range page clamps to the last page instead of erroring.
    const page9 = (await (
      await get(`/admin/activity/analytics/products?${rangeQuery}&limit=2&page=9`, adminCookie())
    ).json()) as { page: number; items: unknown[] };
    assert.equal(page9.page, 2, 'page clamped into range');
    assert.equal(page9.items.length, 2);
  });

  // ---- Conversion funnel (Task E) -----------------------------------------

  it('funnel: ordered progression, out-of-order rejection, dedupe, presence exclusion', async () => {
    const response = await get(`/admin/activity/analytics/funnel?${rangeQuery}`, adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      trackingEnabled: boolean;
      stale: boolean;
      attributionWindowDays: number;
      stages: Array<{ key: string; identities: number; stepRate: number | null }> | null;
      overallRate: number | null;
      storeWide: Record<string, number>;
      attributed: { orders: number; orderedValuePoisha: number; paidValuePoisha: number; cancelledOrders: number; refundedOrders: number; refundedValuePoisha: number } | null;
    };
    assert.equal(body.trackingEnabled, true);
    assert.equal(body.attributionWindowDays, 7);
    assert.ok(body.stages, 'stages available while tracking is on');

    const stage = (key: string) => body.stages!.find((s) => s.key === key);
    const browsing = stage('browsing');
    const views = stage('product_views');
    const adds = stage('cart_adds');
    const starts = stage('checkout_starts');
    const orders = stage('attributed_orders');

    // Identities: u:c1, u:c2, s:sess-browse (impressions), s:sess-g01, s:sess-s01.
    // The presence-only session (sess-presence) is EXCLUDED.
    assert.equal(browsing?.identities, 5, 'presence session never counts as eligible browsing');
    assert.equal(views?.identities, 3, 'u:c1, u:c2, s:sess-g01 viewed a product');
    assert.equal(views?.stepRate, 3 / 5);
    // c2 added to cart BEFORE its view (out of order) → progression stops.
    assert.equal(adds?.identities, 1, 'only c1 has an in-window add after a view');
    assert.equal(adds?.stepRate, 1 / 3);
    assert.equal(starts?.identities, 1);
    assert.equal(starts?.stepRate, 1);
    assert.equal(orders?.identities, 1, 'c1 attributed via ordered progression');
    assert.equal(orders?.stepRate, 1);
    assert.equal(body.overallRate, 1 / 5);

    // Store-wide facts are reported but never divided by consented traffic.
    assert.equal(body.storeWide.orders, 4, 'all four fixture orders (store-wide)');
    assert.ok((body.storeWide.orderedValuePoisha ?? 0) > 0);
    assert.ok((body.storeWide.paidValuePoisha ?? 0) > 0);
    assert.equal(body.storeWide.cancelledOrders, 1);
    assert.ok((body.storeWide.refundedValuePoisha ?? 0) > 0);

    // Attributed subset: only c1's paid O1.
    assert.equal(body.attributed?.orders, 1);
    assert.equal(body.attributed?.orderedValuePoisha, 25000);
    assert.equal(body.attributed?.paidValuePoisha, 25000);
    assert.equal(body.attributed?.cancelledOrders, 0, 'cancelled orders never attribute');
    assert.equal(body.attributed?.refundedOrders, 0);
  });

  it('funnel: zero-denominator ranges return null rates, never NaN or Infinity', async () => {
    // Covered range (at/after the earliest retained event) with no behavioral
    // events: stages are genuine observed zeros with null step rates.
    const emptyFrom = new Date(BASE + 5 * DAY_MS);
    const emptyTo = new Date(BASE + 6 * DAY_MS);
    const response = await get(
      `/admin/activity/analytics/funnel?from=${emptyFrom.toISOString()}&to=${emptyTo.toISOString()}`,
      adminCookie(),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      stages: Array<{ identities: number; stepRate: number | null }> | null;
      overallRate: number | null;
    };
    assert.ok(body.stages);
    for (const stageRow of body.stages) {
      assert.equal(stageRow.identities, 0);
      if (stageRow.stepRate !== null) {
        assert.ok(Number.isFinite(stageRow.stepRate), 'rate must be finite');
      }
    }
    assert.equal(body.overallRate, null, 'zero denominator → null, not 0/Infinity');
    assert.ok(JSON.stringify(body).includes('null'), 'serializes cleanly');
  });

  // ---- Trends (Task F) -----------------------------------------------------

  it('trends: Dhaka daily buckets, presence excluded, order values by state', async () => {
    const response = await get(
      `/admin/activity/analytics/trends?${rangeQuery}&granularity=day`,
      adminCookie(),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      granularity: string;
      trackingEnabled: boolean;
      buckets: Array<{
        bucket: string;
        sessions: number | null;
        events: number | null;
        orders: number;
        unitsOrdered: number;
        orderedValuePoisha: number;
        paidValuePoisha: number;
        cancelledOrders: number;
        refundedValuePoisha: number;
      }>;
      totals: {
        sessions: number | null;
        events: number | null;
        orders: number;
        unitsOrdered: number;
        orderedValuePoisha: number;
        paidValuePoisha: number;
        cancelledOrders: number;
        refundedValuePoisha: number;
      };
    };
    assert.equal(body.granularity, 'day');
    assert.equal(body.buckets.length, 1, 'single Dhaka day in the fixture range');
    const bucket = body.buckets[0]!;
    assert.equal(bucket.bucket, new Date(BASE + DHAKA_OFFSET_MS).toISOString().slice(0, 10));

    // Presence exclusion:300 presence events exist, but events = commercial only.
    assert.equal(bucket.events, 13, 'exactly the13 commercial client events (presence excluded)');
    assert.equal(bucket.sessions, 5, 'sess-browse, sess-c01, sess-c02, sess-g01, sess-s01');

    assert.equal(bucket.orders, 4);
    assert.equal(bucket.unitsOrdered, 8, 'O1:2 + O3:4 + O4:2 (cancelled O2 contributes0)');
    assert.equal(bucket.orderedValuePoisha, 54000, '25000 + 21000 + 8000');
    assert.equal(bucket.paidValuePoisha, 33000, 'O1 + O4');
    assert.equal(bucket.cancelledOrders, 1);
    assert.equal(bucket.refundedValuePoisha, 21000, 'O3');

    assert.equal(body.totals.events, 13);
    assert.equal(body.totals.sessions, 5);
    assert.equal(body.totals.orders, 4);
  });

  it('trends: week granularity fills Sunday-start Dhaka keys and matches daily totals (F-W1)', async () => {
    const getTrends = async (range: string, granularity: 'day' | 'week') => {
      const response = await get(
        `/admin/activity/analytics/trends?${range}&granularity=${granularity}`,
        adminCookie(),
      );
      assert.equal(response.status, 200);
      return (await response.json()) as {
        granularity: string;
        from: string;
        to: string;
        buckets: Array<{
          bucket: string;
          sessions: number | null;
          events: number | null;
          orders: number;
          unitsOrdered: number;
          orderedValuePoisha: number;
        }>;
        totals: { events: number | null; sessions: number | null; orders: number; unitsOrdered: number; orderedValuePoisha: number };
        coverage: { status: string };
      };
    };

    // --- Single-day fixture: one Sunday key carrying the daily totals. ---
    const daily = await getTrends(rangeQuery, 'day');
    const weekly = await getTrends(rangeQuery, 'week');
    assert.equal(weekly.granularity, 'week');
    assert.equal(weekly.buckets.length, 1, 'the fixture day sits inside exactly one Dhaka week');
    const key = weekly.buckets[0]!.bucket;
    assert.equal(new Date(`${key}T00:00:00.000Z`).getUTCDay(), 0, 'bucket keys are Dhaka Sundays');
    assert.equal(key, dhakaDayKey(dhakaWeekStartMs(BASE)), 'the Sunday containing the fixture day');
    const db = daily.buckets[0]!;
    const wb = weekly.buckets[0]!;
    assert.equal(wb.events, db.events, 'weekly events must equal daily events (no key-mismatch loss)');
    assert.equal(wb.sessions, db.sessions);
    assert.equal(wb.orders, db.orders);
    assert.equal(wb.unitsOrdered, db.unitsOrdered);
    assert.equal(wb.orderedValuePoisha, db.orderedValuePoisha);
    assert.equal(weekly.totals.events, 13, 'presence excluded; all13 commercial events survive');
    assert.equal(weekly.totals.sessions, 5);
    assert.equal(weekly.totals.orders, 4);

    // --- Two-week partial range: Tuesday .. now crosses exactly2 Sundays. ---
    const { fromMs, toMs, weekStart } = twoWeekRange();
    const range = `from=${new Date(fromMs).toISOString()}&to=${new Date(toMs).toISOString()}`;
    await seedEvent({ type: 'product.view', ts: new Date(fromMs + 2 * 3600_000), sessionId: 'sess-w01', productId: P1 });
    await seedEvent({ type: 'product.view', ts: new Date(fromMs + 2 * DAY_MS + 3 * 3600_000), sessionId: 'sess-w02', productId: P1 });
    await seedEvent({ type: 'product.view', ts: new Date(fromMs + 7 * DAY_MS + 3 * 3600_000), sessionId: 'sess-w03', productId: P1 });

    const multiDaily = await getTrends(range, 'day');
    const multiWeekly = await getTrends(range, 'week');
    const wKeys = multiWeekly.buckets.map((b) => b.bucket);
    assert.deepEqual(
      wKeys,
      [dhakaDayKey(weekStart - 7 * DAY_MS), dhakaDayKey(weekStart)],
      'exactly two Sunday-start buckets: the partial previous week and this week',
    );
    for (const wKey of wKeys) {
      assert.equal(new Date(`${wKey}T00:00:00.000Z`).getUTCDay(), 0, `weekly key ${wKey} is a Sunday`);
    }
    assert.ok(
      wKeys[0]! < dhakaDayKey(fromMs),
      `first week starts before the Tuesday range start (partial first week): ${wKeys[0]} vs ${dhakaDayKey(fromMs)}`,
    );
    const weeklyEvents = multiWeekly.buckets.reduce((sum, b) => sum + (b.events ?? 0), 0);
    const dailyEvents = multiDaily.buckets.reduce((sum, b) => sum + (b.events ?? 0), 0);
    assert.ok(dailyEvents >= 2, `daily sees the seeded events (${dailyEvents})`);
    assert.equal(
      weeklyEvents,
      dailyEvents,
      'weekly bucket sum equals daily bucket sum (F-W1: no data loss)',
    );
    assert.ok(weeklyEvents >= 2, `weekly totals keep the seeded events (${weeklyEvents})`);
    assert.equal(
      multiWeekly.totals.events,
      multiDaily.totals.events,
      'weekly totals header matches daily (F-W1)',
    );
  });

  it('trends: this_week/last_week presets resolve to Dhaka Sunday boundaries (F-W1)', async () => {
    const now = Date.now();
    const weekStart = dhakaWeekStartMs(now);
    const fetchPreset = async (preset: string) => {
      const response = await get(
        `/admin/activity/analytics/trends?preset=${preset}&granularity=week`,
        adminCookie(),
      );
      assert.equal(response.status, 200);
      return (await response.json()) as { from: string; to: string; buckets: Array<{ bucket: string }> };
    };

    const thisWeek = await fetchPreset('this_week');
    assert.equal(thisWeek.from, new Date(weekStart).toISOString(), 'this week starts on the Dhaka Sunday');
    const thisWeekEnd = new Date(thisWeek.to).getTime();
    assert.ok(thisWeekEnd >= now - 60_000 && thisWeekEnd <= weekStart + 7 * DAY_MS, 'this week ends at/after now, inside the week');

    const lastWeek = await fetchPreset('last_week');
    assert.equal(lastWeek.from, new Date(weekStart - 7 * DAY_MS).toISOString(), 'last week starts on the previous Sunday');
    assert.equal(
      lastWeek.to,
      new Date(weekStart - 1).toISOString(),
      'last week ends Saturday23:59:59.999 Dhaka (exclusive of the new week)',
    );
    assert.ok(new Date(lastWeek.to).getTime() < weekStart, 'last week never overlaps this week');
    assert.equal(lastWeek.buckets.length, 1, 'a full week is exactly one bucket');
    assert.equal(lastWeek.buckets[0]!.bucket, dhakaDayKey(weekStart - 7 * DAY_MS));
    for (const b of thisWeek.buckets) {
      assert.equal(new Date(`${b.bucket}T00:00:00.000Z`).getUTCDay(), 0);
    }
  });

  // ---- Traffic-to-order (Task E/C) ----------------------------------------

  it('traffic: converts consented identities to ATTRIBUTED orders only', async () => {
    const response = await get(`/admin/activity/analytics/traffic?${rangeQuery}`, adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      buckets: Array<{
        sessions: number;
        identities: number;
        identitiesWithOrder: number;
        conversionRate: number | null;
        attributedOrders: number;
        storeWideOrders: number;
      }>;
      totals: {
        sessions: number;
        identities: number;
        identitiesWithOrder: number;
        conversionRate: number | null;
        denominatorZero: boolean;
        attributedOrders: number;
        storeWideOrders: number;
      };
    };
    assert.equal(body.totals.identities, 5, 'same consented population as the funnel stage1');
    assert.equal(body.totals.sessions, 5);
    assert.equal(body.totals.identitiesWithOrder, 1, 'only c1 both browsed consented and ordered');
    assert.equal(body.totals.conversionRate, 1 / 5, 'attributed conversion, not store-wide');
    assert.equal(body.totals.denominatorZero, false);
    assert.equal(body.totals.attributedOrders, 1, 'O1 only (consented-linked)');
    assert.equal(body.totals.storeWideOrders, 4, 'store-wide reported separately, no ratio applied');
    // The rate must NOT be store-wide orders / sessions (4/5 =0.8):
    assert.notEqual(body.totals.conversionRate, 4 / 5, 'never divides store-wide orders by sessions');
    assert.equal(body.buckets.length, 1);
    assert.equal(body.buckets[0]?.storeWideOrders, 4);
  });

  it('traffic: zero-denominator range reports denominatorZero with a null rate', async () => {
    // Covered range with no consented traffic: population is a genuine zero.
    const from = new Date(BASE + 5 * DAY_MS);
    const to = new Date(BASE + 6 * DAY_MS);
    const body = (await (
      await get(`/admin/activity/analytics/traffic?from=${from.toISOString()}&to=${to.toISOString()}`, adminCookie())
    ).json()) as { totals: { conversionRate: number | null; denominatorZero: boolean; identities: number; storeWideOrders: number } };
    assert.equal(body.totals.identities, 0, 'covered but empty → observed zero population');
    assert.equal(body.totals.conversionRate, null);
    assert.equal(body.totals.denominatorZero, true);
    assert.equal(body.totals.storeWideOrders, 0);
  });

  it('traffic: totals are range-distinct, never the sum of daily distincts (F-TR1)', async () => {
    const dayA = BASE + DAY_MS; // day after the single-day fixture
    const dayB = BASE + 2 * DAY_MS;
    const from = new Date(dayA);
    const to = new Date(dayB + DAY_MS - 1000);
    const rangeQ = `from=${from.toISOString()}&to=${to.toISOString()}`;

    // sess-x01 active on BOTH days; sess-y01 only on dayA.
    await seedEvent({ type: 'product.view', ts: new Date(dayA + 3600_000), sessionId: 'sess-x01', productId: P1 });
    await seedEvent({ type: 'product.view', ts: new Date(dayA + 2 * 3600_000), sessionId: 'sess-y01', productId: P2 });
    await seedEvent({ type: 'product.view', ts: new Date(dayB + 3600_000), sessionId: 'sess-x01', productId: P1 });

    const response = await get(`/admin/activity/analytics/traffic?${rangeQ}`, adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      buckets: Array<{ bucket: string; identities: number | null; sessions: number | null }>;
      totals: {
        identities: number | null;
        sessions: number | null;
        identitiesWithOrder: number | null;
        attributedOrders: number | null;
        conversionRate: number | null;
        storeWideOrders: number;
      };
      coverage: { status: string; coveredFrom: string | null };
    };

    // Daily distincts would sum to3 (2 + 1); range-distinct counts x01 once.
    assert.equal(body.totals.identities, 2, 'range-distinct: sess-x01 counted once across both days');
    assert.equal(body.totals.sessions, 2, 'range-distinct sessions');
    assert.equal(body.buckets.length, 2, 'two Dhaka day buckets');
    assert.equal(body.buckets[0]?.identities, 2, 'dayA: x01 + y01');
    assert.equal(body.buckets[1]?.identities, 1, 'dayB: x01 only');
    assert.equal(body.totals.identitiesWithOrder, 0);
    assert.equal(body.totals.conversionRate, 0, 'real zero with a positive denominator, not null');
    assert.equal(body.totals.attributedOrders, 0);
    assert.equal(body.totals.storeWideOrders, 0, 'fixture orders sit on BASE day, outside this range');
    // This range starts after the first-ever stored event → fully observed.
    assert.equal(body.coverage.status, 'observed');
    assert.equal(body.coverage.coveredFrom, from.toISOString());
  });

  // ---- Behavioral coverage metadata (F-COV) --------------------------------

  it('coverage: all five endpoints report honest behavioral coverage metadata (F-COV)', async () => {
    const routes = ['trends', 'funnel', 'traffic', 'search', `products?${rangeQuery}&limit=5`];
    for (const route of routes) {
      const url = route.startsWith('products')
        ? `/admin/activity/analytics/${route}`
        : `/admin/activity/analytics/${route}?${rangeQuery}`;
      const body = (await (await get(url, adminCookie())).json()) as Record<string, unknown>;
      const coverage = body.coverage as
        | {
            status: string;
            retentionDays: number;
            observedSince: string | null;
            coveredFrom: string | null;
            coveredTo: string | null;
            rangeFrom: string;
            rangeTo: string;
            note: string;
          }
        | undefined;
      assert.ok(coverage, `${route} carries coverage metadata`);
      assert.equal(coverage.retentionDays, 90, route);
      assert.ok(
        ['unavailable', 'unknown', 'expired', 'partial', 'observed'].includes(coverage.status),
        `${route} status=${coverage.status}`,
      );
      assert.equal(coverage.rangeFrom, RANGE_FROM.toISOString(), route);
      assert.equal(coverage.rangeTo, RANGE_TO.toISOString(), route);
      assert.ok(coverage.note.length > 0, route);
      assert.ok(
        !/collected since|covers this full range|predate collection/.test(coverage.note),
        `${route}: notes never claim a collection start or continuity: "${coverage.note}"`,
      );
    }

    // Fixture range: first stored event is30min after range start, so the
    // unobserved gap is disclosed (partial) instead of claimed as covered.
    const trends = (await (
      await get(`/admin/activity/analytics/trends?${rangeQuery}`, adminCookie())
    ).json()) as {
      coverage: {
        status: string;
        observedSince: string | null;
        coveredFrom: string | null;
        coveredTo: string | null;
        note: string;
      };
    };
    assert.equal(trends.coverage.status, 'partial');
    assert.ok(trends.coverage.observedSince !== null);
    assert.ok(
      new Date(trends.coverage.coveredFrom!).getTime() >= RANGE_FROM.getTime(),
      'coveredFrom never precedes the requested range',
    );
    assert.ok(
      new Date(trends.coverage.coveredFrom!).getTime() > RANGE_FROM.getTime(),
      'the pre-first-event gap is excluded from coverage',
    );
    assert.equal(trends.coverage.coveredTo, RANGE_TO.toISOString());
    assert.ok(
      trends.coverage.note.startsWith('Earliest retained event: '),
      `observedSince phrased as retained-event evidence, not activation: "${trends.coverage.note}"`,
    );
    assert.ok(
      trends.coverage.note.includes('continuity cannot be verified') &&
        trends.coverage.note.includes('not confirmed zero activity'),
      'continuity disclaimer present',
    );
  });

  it('coverage: expired beyond the90-day retention — behavioral unavailable, operational intact', async () => {
    const from = new Date(Date.now() - 200 * DAY_MS);
    const to = new Date(Date.now() - 190 * DAY_MS);
    const body = (await (
      await get(
        `/admin/activity/analytics/trends?from=${from.toISOString()}&to=${to.toISOString()}`,
        adminCookie(),
      )
    ).json()) as {
      totals: { events: number | null; sessions: number | null; orders: number };
      buckets: Array<{ events: number | null; orders: number }>;
      coverage: { status: string; coveredFrom: string | null; coveredTo: string | null; note: string; observedSince: string | null };
    };
    assert.equal(body.coverage.status, 'expired');
    assert.equal(body.coverage.coveredFrom, null, 'no behavioral coverage exists that far back');
    assert.equal(body.coverage.coveredTo, null);
    assert.ok(body.coverage.note.includes('90-day'), 'note names the retention window');
    assert.ok(
      body.coverage.note.includes('outside the 90-day'),
      `fully expired ranges are labeled unavailable: "${body.coverage.note}"`,
    );
    assert.ok(body.coverage.observedSince !== null, 'earliest retained event is still reported as fact');
    assert.equal(body.totals.events, null, 'fully expired behavioral is unavailable, never0');
    assert.equal(body.totals.sessions, null);
    assert.ok(
      body.buckets.every((bucket) => bucket.events === null),
      'every expired behavioral bucket is null, never a fabricated zero',
    );
    assert.equal(body.totals.orders, 0, 'operational facts stay available');
  });

  it('coverage: unknown when no behavioral events have ever been stored — unavailable not zero', async () => {
    await ActivityEventModel.deleteMany({});
    const body = (await (
      await get(`/admin/activity/analytics/trends?${rangeQuery}`, adminCookie())
    ).json()) as {
      coverage: { status: string; observedSince: string | null; coveredFrom: string | null; note: string };
      totals: { events: number | null };
      buckets: Array<{ events: number | null }>;
    };
    assert.equal(body.coverage.status, 'unknown', 'no fabricated activation history');
    assert.equal(body.coverage.observedSince, null);
    assert.equal(body.coverage.coveredFrom, null);
    assert.ok(body.coverage.note.includes('no data collected'), 'note distinguishes no-data from zero');
    assert.equal(body.totals.events, null, 'unknown coverage never presents confirmed zeros');
    assert.ok(body.buckets.every((bucket) => bucket.events === null), 'all unknown buckets unavailable');
  });

  it('coverage: range without retained overlap returns unavailable behavioral values (not zeros)', async () => {
    // Entirely before the earliest retained event (within retention): no
    // covered day exists → behavioral unavailable across endpoints, while
    // store-wide operational facts remain authoritative.
    const from = new Date(BASE - 5 * DAY_MS);
    const to = new Date(BASE - 4 * DAY_MS);
    const rangeQ = `from=${from.toISOString()}&to=${to.toISOString()}`;

    const trends = (await (
      await get(`/admin/activity/analytics/trends?${rangeQ}`, adminCookie())
    ).json()) as {
      coverage: { status: string; coveredFrom: string | null };
      totals: { events: number | null; sessions: number | null; orders: number };
      buckets: Array<{ events: number | null }>;
    };
    assert.equal(trends.coverage.status, 'partial', 'starts before the earliest retained event');
    assert.equal(trends.coverage.coveredFrom, null, 'no overlap with the retained window');
    assert.equal(trends.totals.events, null);
    assert.equal(trends.totals.sessions, null);
    assert.ok(trends.buckets.every((bucket) => bucket.events === null));

    const traffic = (await (
      await get(`/admin/activity/analytics/traffic?${rangeQ}`, adminCookie())
    ).json()) as {
      totals: {
        identities: number | null;
        sessions: number | null;
        conversionRate: number | null;
        denominatorZero: boolean;
        attributedOrders: number | null;
        storeWideOrders: number;
      };
    };
    assert.equal(traffic.totals.identities, null, 'population unavailable, not a fabricated zero');
    assert.equal(traffic.totals.sessions, null);
    assert.equal(traffic.totals.conversionRate, null, 'rate unavailable without its population');
    assert.equal(traffic.totals.denominatorZero, true);
    assert.equal(traffic.totals.attributedOrders, null);
    assert.equal(traffic.totals.storeWideOrders, 0, 'operational stays numeric');

    const funnel = (await (
      await get(`/admin/activity/analytics/funnel?${rangeQ}`, adminCookie())
    ).json()) as {
      stages: unknown;
      overallRate: unknown;
      attributed: unknown;
      storeWide: { orders: number };
    };
    assert.equal(funnel.stages, null, 'funnel unavailable without retained behavioral data');
    assert.equal(funnel.overallRate, null);
    assert.equal(funnel.attributed, null);
    assert.equal(funnel.storeWide.orders, 0, 'operational stays numeric');

    const search = (await (
      await get(`/admin/activity/analytics/search?${rangeQ}`, adminCookie())
    ).json()) as { behavioral: unknown };
    assert.equal(search.behavioral, null);

    const products = (await (
      await get(`/admin/activity/analytics/products?${rangeQ}&limit=5`, adminCookie())
    ).json()) as { items: Array<{ behavioral: unknown }> };
    assert.ok(products.items.every((row) => row.behavioral === null), 'products behavioral unavailable');
  });

  it('coverage: partial range — pre-coverage days null, covered days keep real counts', async () => {
    // Range starts5 days before the fixture day (before the earliest stored
    // event): those days are unavailable (null), the fixture day keeps its
    // genuine counts, and totals count only retained observations.
    const from = new Date(BASE - 5 * DAY_MS);
    const to = new Date(BASE + DAY_MS - 1000);
    const body = (await (
      await get(
        `/admin/activity/analytics/trends?from=${from.toISOString()}&to=${to.toISOString()}&granularity=day`,
        adminCookie(),
      )
    ).json()) as {
      coverage: { status: string; coveredFrom: string | null; coveredTo: string | null };
      buckets: Array<{ bucket: string; events: number | null; sessions: number | null }>;
      totals: { events: number | null; sessions: number | null; orders: number };
    };
    assert.equal(body.coverage.status, 'partial');
    assert.ok(body.coverage.coveredFrom !== null);
    assert.ok(
      new Date(body.coverage.coveredFrom).getTime() > from.getTime(),
      'coveredFrom excludes the pre-evidence days',
    );
    assert.equal(body.coverage.coveredTo, to.toISOString());

    assert.equal(body.buckets.length, 6, 'BASE-5d .. BASE day');
    const before = body.buckets.slice(0, 5);
    const fixtureBucket = body.buckets[5]!;
    assert.ok(
      before.every((bucket) => bucket.events === null && bucket.sessions === null),
      'pre-coverage buckets are unavailable, never zeros',
    );
    assert.equal(fixtureBucket.bucket, new Date(BASE + DHAKA_OFFSET_MS).toISOString().slice(0, 10));
    assert.equal(fixtureBucket.events, 13, 'covered day keeps its genuine observed count');
    assert.equal(fixtureBucket.sessions, 5);
    assert.equal(body.totals.events, 13, 'totals count only retained observations');
    assert.equal(body.totals.sessions, 5);
    assert.equal(body.totals.orders, 4, 'operational totals unaffected');
  });

  it('coverage: unavailable while tracking is off, across all five endpoints', async () => {
    setFlag(false);
    const routes = ['trends', 'funnel', 'traffic', 'search', `products?${rangeQuery}&limit=5`];
    for (const route of routes) {
      const url = route.startsWith('products')
        ? `/admin/activity/analytics/${route}`
        : `/admin/activity/analytics/${route}?${rangeQuery}`;
      const body = (await (await get(url, adminCookie())).json()) as Record<string, unknown>;
      const coverage = body.coverage as { status: string; observedSince: string | null; coveredFrom: string | null };
      assert.equal(coverage.status, 'unavailable', route);
      assert.equal(coverage.observedSince, null, `${route}: no query runs while disabled`);
      assert.equal(coverage.coveredFrom, null, route);
    }
  });

  // ---- Search analytics (Task F) ------------------------------------------

  it('search: counts and trends without exposing raw terms; zero-results deferred', async () => {
    const response = await get(`/admin/activity/analytics/search?${rangeQuery}`, adminCookie());
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      trackingEnabled: boolean;
      behavioral: {
        totalSearches: number;
        totalUniqueQueries: number;
        searchers: number;
        repeatSearcherRate: number | null;
        buckets: Array<{ bucket: string; searches: number; uniqueQueries: number }>;
        zeroResults: { supported: boolean; count: number | null };
        keywordReport: { supported: boolean; reason: string };
      } | null;
    };
    assert.equal(body.trackingEnabled, true);
    assert.ok(body.behavioral);
    assert.equal(body.behavioral.totalSearches, 3, 'shirt ×2 + shoes');
    assert.equal(body.behavioral.totalUniqueQueries, 2, 'shirt, shoes');
    assert.equal(body.behavioral.searchers, 2, 'sess-s01 and sess-g01');
    assert.equal(body.behavioral.repeatSearcherRate, 0.5, 'one of two searchers repeated');
    assert.equal(body.behavioral.buckets.length, 1);
    assert.equal(body.behavioral.buckets[0]?.searches, 3);
    assert.equal(body.behavioral.zeroResults.supported, false, 'deferred — no resultCount captured');
    assert.equal(body.behavioral.zeroResults.count, null);
    assert.equal(body.behavioral.keywordReport.supported, false, 'raw terms never reported');
    // The response must not contain the raw search terms.
    const raw = JSON.stringify(body);
    assert.equal(raw.includes('shirt'), false, 'no raw search terms in the payload');
    assert.equal(raw.includes('shoes'), false, 'no raw search terms in the payload');
  });

  it('search: Dhaka today preset counts only today (date boundary)', async () => {
    const body = (await (
      await get('/admin/activity/analytics/search?preset=today', adminCookie())
    ).json()) as { behavioral: { totalSearches: number } | null; preset: string };
    assert.equal(body.preset, 'today');
    assert.equal(body.behavioral?.totalSearches, 1, 'only the post-midnight search; pre-midnight excluded');
  });

  // ---- Disabled tracking (availability separation) -------------------------

  it('disabled tracking: behavioral unavailable, operational metrics stay available', async () => {
    setFlag(false);
    const adminC = adminCookie();

    const products = (await (
      await get(`/admin/activity/analytics/products?${rangeQuery}&limit=50`, adminC)
    ).json()) as { trackingEnabled: boolean; items: Array<{ behavioral: unknown; operational: unknown; productId: string }> };
    assert.equal(products.trackingEnabled, false);
    for (const row of products.items) {
      assert.equal(row.behavioral, null, 'behavioral reads are disabled, not zero');
    }
    const p1Row = products.items.find((row) => row.productId === P1.toString());
    assert.ok(p1Row?.operational, 'operational order metrics still available');

    const funnel = (await (await get(`/admin/activity/analytics/funnel?${rangeQuery}`, adminC)).json()) as {
      stages: unknown;
      storeWide: { orders: number };
      attributed: unknown;
    };
    assert.equal(funnel.stages, null, 'funnel unavailable while disabled');
    assert.equal(funnel.attributed, null);
    assert.equal(funnel.storeWide.orders, 4, 'store-wide orders unaffected by the flag');

    const trends = (await (await get(`/admin/activity/analytics/trends?${rangeQuery}`, adminC)).json()) as {
      trackingEnabled: boolean;
      buckets: Array<{ events: number | null; sessions: number | null; orders: number }>;
    };
    assert.equal(trends.trackingEnabled, false);
    assert.equal(trends.buckets[0]?.events, null, 'unavailable, never a fake zero');
    assert.equal(trends.buckets[0]?.sessions, null);
    assert.equal(trends.buckets[0]?.orders, 4, 'operational series intact');

    const traffic = (await (await get(`/admin/activity/analytics/traffic?${rangeQuery}`, adminC)).json()) as {
      totals: { conversionRate: number | null; storeWideOrders: number; denominatorZero: boolean };
    };
    assert.equal(traffic.totals.conversionRate, null);
    assert.equal(traffic.totals.denominatorZero, true);
    assert.equal(traffic.totals.storeWideOrders, 4);

    const search = (await (await get(`/admin/activity/analytics/search?${rangeQuery}`, adminC)).json()) as {
      behavioral: unknown;
    };
    assert.equal(search.behavioral, null, 'search analytics unavailable while disabled');

    setFlag(true);
  });

  // ---- Failure injection (stale budgets + errors) --------------------------

  it('database failure: budget overruns degrade to stale partial data; hard errors fail closed with 500', async () => {
    const aggregate = (ActivityEventModel as unknown as { aggregate: unknown }).aggregate;

    try {
      // Budget overrun on the behavioral side → stale:true, operational intact.
      (ActivityEventModel as unknown as { aggregate: unknown }).aggregate = () => ({
        option: () => ({
          exec: () =>
            Promise.reject(
              Object.assign(new Error('query budget exhausted'), {
                code: 50,
                codeName: 'MaxTimeMSExpired',
              }),
            ),
        }),
      });

      const trends = await get(`/admin/activity/analytics/trends?${rangeQuery}`, adminCookie());
      assert.equal(trends.status, 200, 'budget overrun degrades, never500');
      const trendsBody = (await trends.json()) as {
        stale: boolean;
        trackingEnabled: boolean;
        buckets: Array<{ events: number | null; orders: number }>;
      };
      assert.equal(trendsBody.stale, true, 'partial result flagged stale');
      assert.equal(trendsBody.trackingEnabled, true);
      assert.equal(trendsBody.buckets[0]?.events, null, 'behavioral unavailable, not zero');
      assert.ok((trendsBody.buckets[0]?.orders ?? 0) >= 0, 'operational side still answered');

      const funnel = await get(`/admin/activity/analytics/funnel?${rangeQuery}`, adminCookie());
      assert.equal(funnel.status, 200);
      const funnelBody = (await funnel.json()) as { stale: boolean; stages: unknown; storeWide: { orders: number } };
      assert.equal(funnelBody.stale, true);
      assert.equal(funnelBody.stages, null, 'partial chain reported unavailable');
      assert.equal(funnelBody.storeWide.orders, 4);

      // Hard failure → sanitized500 via the shared error handler.
      (ActivityEventModel as unknown as { aggregate: unknown }).aggregate = () => ({
        option: () => ({
          exec: () => Promise.reject(new Error('injected aggregate outage')),
        }),
      });
      const hard = await get(`/admin/activity/analytics/funnel?${rangeQuery}`, adminCookie());
      assert.equal(hard.status, 500);
      const hardBody = (await hard.json()) as { error?: { code?: string } };
      assert.equal(hardBody.error?.code, 'SERVER_ERROR', 'sanitized, no internals leaked');
    } finally {
      (ActivityEventModel as unknown as { aggregate: unknown }).aggregate = aggregate;
    }
  });

  // ---- Regression guard: presence flood cannot touch other suites' metrics --

  it('presence flood guard: no endpoint reports inflated engagement', async () => {
    const adminC = adminCookie();
    const trends = (await (await get(`/admin/activity/analytics/trends?${rangeQuery}`, adminC)).json()) as {
      totals: { events: number | null };
    };
    //300 presence events exist in the window; commercial total is13.
    assert.equal(trends.totals.events, 13);
    assert.notEqual(trends.totals.events, 313, 'presence never inflates engagement trends');

    const products = (await (
      await get(`/admin/activity/analytics/products?${rangeQuery}&limit=50`, adminC)
    ).json()) as { items: Array<{ behavioral: { impressions: number } | null; productId: string }> };
    const p1 = products.items.find((row) => row.productId === P1.toString());
    assert.equal(p1?.behavioral?.impressions, 3, 'impressions stay at the fixture count');
  });
});
