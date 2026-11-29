import './setup-env.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Types } from 'mongoose';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { CartModel } from '../src/models/cart.model.js';
import { CategoryModel } from '../src/models/category.model.js';
import { OrderModel } from '../src/models/order.model.js';
import { ProductModel } from '../src/models/product.model.js';
import { UserModel, type UserDocument } from '../src/models/user.model.js';
import { VariantModel } from '../src/models/variant.model.js';
import { signAuthToken } from '../src/utils/jwt.js';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';

/**
 * Phase 3D — Customer Insights focused tests (Task H items1-19; item20 is
 * covered by the full checkout/payment regression suites). Deterministic
 * fixtures, hand-computed expectations, disposable replica set.
 *
 * Both reports are operational (server carts + orders): they must stay
 * accurate with behavioral tracking disabled and never expose PII.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3600_000;
const MINUTE_MS = 60_000;

const setFlag = (enabled: boolean): void => {
  (env as unknown as Record<string, unknown>).ACTIVITY_EVENTS_ENABLED = enabled;
};

const dhakaIso = (date: string, time = '00:00:00.000'): string =>
  new Date(`${date}T${time}+06:00`).toISOString();

const maxTimeError = (): Error =>
  Object.assign(new Error('query budget exhausted'), {
    code: 50,
    codeName: 'MaxTimeMSExpired',
  });

interface SeedOrder {
  orderNumber: string;
  user: Types.ObjectId;
  createdAt: Date;
  total: number;
  status?: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  paymentStatus?:
    | 'unpaid'
    | 'awaiting_payment'
    | 'pending_verification'
    | 'paid'
    | 'rejected'
    | 'refund_pending'
    | 'refunded'
    | 'cancelled';
}

describe('Phase 3D — customer insights (disposable database)', () => {
  let server: Server | undefined;
  let origin = '';
  let admin: UserDocument;
  let customer: UserDocument;
  let category: Types.ObjectId;
  // Products/variants: PA uses product price (null variant price), PB has its
  // own variant price + archived product, PC has its own price.
  const PA = new Types.ObjectId('65a10000000000000000000a');
  const PB = new Types.ObjectId('65a10000000000000000000b');
  const PC = new Types.ObjectId('65a10000000000000000000c');
  const VA = new Types.ObjectId('65a10000000000000000001a');
  const VB = new Types.ObjectId('65a10000000000000000001b');
  const VC = new Types.ObjectId('65a10000000000000000001c');

  const get = async (path: string, cookie?: string): Promise<Response> =>
    fetch(`${origin}/api${path}`, { headers: cookie ? { Cookie: cookie } : {} });
  const adminCookie = (): string => `al_token=${signAuthToken(admin._id.toString(), 'admin')}`;
  const customerCookie = (): string =>
    `al_token=${signAuthToken(customer._id.toString(), 'customer')}`;

  const getJson = async (path: string, cookie?: string): Promise<Record<string, unknown>> => {
    const response = await get(path, cookie ?? adminCookie());
    assert.equal(response.status, 200, `GET ${path} -> ${response.status}`);
    return (await response.json()) as Record<string, unknown>;
  };

  const seedOrder = (input: SeedOrder): Promise<{ _id: Types.ObjectId }> =>
    OrderModel.create({
      orderNumber: input.orderNumber,
      user: input.user,
      items: [
        {
          product: PA,
          variant: VA,
          name: 'Review product',
          sku: `SKU-${input.orderNumber}`,
          size: null,
          color: null,
          image: null,
          unitPrice: input.total,
          quantity: 1,
          lineTotal: input.total,
        },
      ],
      shippingAddress: { fullName: 'Insights Fixture', phone: '01700000000', line1: 'Fixture road' },
      paymentMethod: 'cod',
      paymentStatus: input.paymentStatus ?? 'paid',
      subtotal: input.total,
      shippingFee: 0,
      total: input.total,
      status: input.status ?? 'delivered',
      statusHistory: [],
      stockRestored: false,
      createdAt: input.createdAt,
      updatedAt: input.createdAt,
    }) as Promise<{ _id: Types.ObjectId }>;

  const seedCart = async (
    user: Types.ObjectId,
    items: Array<{ variant: Types.ObjectId; quantity: number }>,
    updatedAt: Date,
    checkoutInProgress: Date | null = null,
  ): Promise<Types.ObjectId> => {
    const cart = await CartModel.create({ user, items, checkoutInProgress, version: 0 });
    // Backdate updatedAt without touching the document again (timestamps off).
    await CartModel.updateOne(
      { _id: cart._id },
      { $set: { updatedAt } },
      { timestamps: false },
    ).exec();
    return cart._id as Types.ObjectId;
  };

  before(async () => {
    await connectTestDatabase();
    await Promise.all([
      CartModel.syncIndexes(),
      OrderModel.syncIndexes(),
      ProductModel.syncIndexes(),
      CategoryModel.syncIndexes(),
      VariantModel.syncIndexes(),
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
      email: `p3d-admin-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      name: 'Phase3D Admin',
      role: 'admin',
    });
    customer = await UserModel.create({
      email: `p3d-cust-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`,
      name: 'Phase3D Customer',
      role: 'customer',
    });
    category = (await CategoryModel.create({
      name: 'Insights',
      slug: 'insights',
      sortOrder: 0,
    }))._id as Types.ObjectId;

    await ProductModel.create({
      _id: PA,
      name: 'Alpha planter',
      slug: 'alpha-planter',
      description: 'a',
      category,
      basePrice: 1000,
      status: 'active',
    });
    await ProductModel.create({
      _id: PB,
      name: 'Beta bench',
      slug: 'beta-bench',
      description: 'b',
      category,
      basePrice: 2000,
      status: 'archived',
    });
    await ProductModel.create({
      _id: PC,
      name: 'Gamma glider',
      slug: 'gamma-glider',
      description: 'c',
      category,
      basePrice: 500,
      status: 'active',
    });

    await VariantModel.create({ _id: VA, product: PA, sku: 'SKU-A', size: 'M', price: null, stock: 5 });
    await VariantModel.create({ _id: VB, product: PB, sku: 'SKU-B', size: 'L', price: 500, stock: 3 });
    await VariantModel.create({ _id: VC, product: PC, sku: 'SKU-C', size: 'S', price: 300, stock: 9 });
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

  // ---- Cart abandonment (Task H1-H8) ---------------------------------------

  it('H1: cart inactivity immediately below, at and above24 hours', async () => {
    const now = Date.now();
    const uBelow = new Types.ObjectId();
    const uAt = new Types.ObjectId();
    const uAbove = new Types.ObjectId();
    const uActive = new Types.ObjectId();
    await seedCart(uBelow, [{ variant: VA, quantity: 1 }], new Date(now - 24 * HOUR_MS + 2 * MINUTE_MS));
    await seedCart(uAt, [{ variant: VA, quantity: 1 }], new Date(now - 24 * HOUR_MS));
    await seedCart(uAbove, [{ variant: VA, quantity: 1 }], new Date(now - 25 * HOUR_MS));
    // Unfinished checkout attempt (active <60s claim): never abandoned.
    await seedCart(uActive, [{ variant: VA, quantity: 1 }], new Date(now - 30 * HOUR_MS), new Date(now));

    const body = await getJson('/admin/activity/analytics/cart-abandonment');
    const current = body.current as {
      nonemptyCarts: number;
      abandonedCarts: number;
      abandonedItems: number;
      estimatedAbandonedValuePoisha: number;
    };
    const ageBuckets = body.ageBuckets as Array<{ bucket: string; carts: number; items: number }>;

    assert.equal(current.nonemptyCarts, 3, 'active-checkout cart excluded from eligible');
    assert.equal(current.abandonedCarts, 2, 'at-threshold and above are abandoned; below is not');
    assert.equal(current.abandonedItems, 2, 'one item per abandoned cart');
    assert.equal(
      current.estimatedAbandonedValuePoisha,
      2000,
      'two abandoned carts × (variant price null → product basePrice1000)',
    );
    assert.ok(Number.isInteger(current.estimatedAbandonedValuePoisha), 'integer poisha');
    const first = ageBuckets.find((bucket) => bucket.bucket === '24-48h');
    assert.equal(first?.carts, 2, 'both abandoned carts are24-48h old');
    assert.equal(first?.items, 2);
    assert.equal(body.inactivityHours, 24);
  });

  it('H2: empty carts are excluded from every cart metric', async () => {
    await seedCart(new Types.ObjectId(), [], new Date(Date.now() - 40 * HOUR_MS));
    const body = await getJson('/admin/activity/analytics/cart-abandonment');
    const current = body.current as { nonemptyCarts: number; abandonedCarts: number };
    assert.equal(current.nonemptyCarts, 0, 'empty cart never counted');
    assert.equal(current.abandonedCarts, 0);
    assert.equal(
      (body.ageBuckets as Array<{ carts: number }>).reduce((sum, bucket) => sum + bucket.carts, 0),
      0,
    );
  });

  it('H3: guest carts are excluded and the limitation is disclosed', async () => {
    // Guest carts exist only in browser localStorage — no server record can be
    // seeded; the report must say so explicitly.
    const body = await getJson('/admin/activity/analytics/cart-abandonment');
    const guest = body.guestCarts as { serverVisible: boolean; note: string };
    assert.equal(guest.serverVisible, false);
    assert.ok(guest.note.includes('localStorage'), guest.note);
    assert.ok(guest.note.includes('logged-in'), guest.note);
  });

  it('H4: a cart updated after inactivity is no longer abandoned', async () => {
    const cartId = await seedCart(
      new Types.ObjectId(),
      [{ variant: VA, quantity: 2 }],
      new Date(Date.now() - 40 * HOUR_MS),
    );
    const before = (await getJson('/admin/activity/analytics/cart-abandonment')).current as {
      abandonedCarts: number;
    };
    assert.equal(before.abandonedCarts, 1);

    // Simulate the cart service mutating the cart now (bumps updatedAt).
    await CartModel.updateOne(
      { _id: cartId },
      { $set: { updatedAt: new Date() } },
      { timestamps: false },
    ).exec();

    const afterBody = (await getJson('/admin/activity/analytics/cart-abandonment')).current as {
      abandonedCarts: number;
      abandonedItems: number;
    };
    assert.equal(afterBody.abandonedCarts, 0, 'fresh update clears abandonment');
    assert.equal(afterBody.abandonedItems, 0);
  });

  it('H5/H6: recovery is never inferred from a later purchase and stays unavailable', async () => {
    const shopper = new Types.ObjectId();
    await seedCart(shopper, [{ variant: VA, quantity: 1 }], new Date(Date.now() - 50 * HOUR_MS));
    // Same customer buys something AFTER abandoning — must NOT count as recovery.
    await seedOrder({
      orderNumber: 'P3D-REC-1',
      user: shopper,
      createdAt: new Date(),
      total: 999,
      paymentStatus: 'paid',
    });

    const body = await getJson('/admin/activity/analytics/cart-abandonment');
    const recovery = body.recovery as { recoveredCarts: null; recoveryRate: null; note: string };
    assert.equal(recovery.recoveredCarts, null, 'no lifecycle association → unavailable');
    assert.equal(recovery.recoveryRate, null);
    assert.ok(recovery.note.includes('cart link'), recovery.note);
    assert.ok(recovery.note.includes('never proves'), recovery.note);
    const trends = body.historicalTrends as { supported: false; note: string };
    assert.equal(trends.supported, false, 'H6: no snapshots → historical trends unavailable');
    assert.ok(trends.note.includes('snapshots'), trends.note);
    // The abandoned cart itself is still reported honestly.
    assert.equal((body.current as { abandonedCarts: number }).abandonedCarts, 1);
  });

  it('H7/H8: invalid variants and unavailable products are distinguished and unpriced', async () => {
    const now = Date.now();
    // Cart1: valid archived product with its own variant price (valued500).
    await seedCart(new Types.ObjectId(), [{ variant: VB, quantity: 2 }], new Date(now - 30 * HOUR_MS));
    // Cart2: invalid variant reference (never valued).
    await seedCart(
      new Types.ObjectId(),
      [{ variant: new Types.ObjectId('65a10000000000000000dead'), quantity: 1 }],
      new Date(now - 30 * HOUR_MS),
    );
    // Cart3: variant whose product document is gone but variant price exists
    // (valued700, status unavailable, name null).
    const orphanVariant = await VariantModel.create({
      product: new Types.ObjectId('65a10000000000000000beef'),
      sku: 'SKU-ORPHAN',
      size: 'XL',
      price: 700,
      stock: 2,
    });
    await seedCart(new Types.ObjectId(), [{ variant: orphanVariant._id as Types.ObjectId, quantity: 1 }], new Date(now - 30 * HOUR_MS));
    // Cart4: variant with no price and no product → unpriceable.
    const deadVariant = await VariantModel.create({
      product: new Types.ObjectId('65a10000000000000000f00d'),
      sku: 'SKU-DEAD',
      size: 'XL',
      price: null,
      stock: 1,
    });
    await seedCart(new Types.ObjectId(), [{ variant: deadVariant._id as Types.ObjectId, quantity: 1 }], new Date(now - 30 * HOUR_MS));

    const body = await getJson('/admin/activity/analytics/cart-abandonment?limit=10');
    const current = body.current as { abandonedCarts: number; estimatedAbandonedValuePoisha: number };
    const unpriced = body.unpricedItems as { invalidVariants: number; unavailableProducts: number };
    const products = body.products as Array<{
      productId: string;
      name: string | null;
      status: string;
      quantity: number;
      estimatedValuePoisha: number;
    }>;

    assert.equal(current.abandonedCarts, 4);
    assert.equal(current.estimatedAbandonedValuePoisha, 500 * 2 + 700, 'only priceable items valued');
    assert.equal(unpriced.invalidVariants, 1, 'invalid variant counted, never valued');
    assert.equal(unpriced.unavailableProducts, 1, 'missing product without price counted, never valued');

    const beta = products.find((row) => row.productId === PB.toString());
    assert.ok(beta, 'archived product still valued and listed');
    assert.equal(beta!.status, 'archived');
    assert.equal(beta!.estimatedValuePoisha, 1000);
    const orphan = products.find((row) => row.name === null);
    assert.ok(orphan, 'product-less variant row present');
    assert.equal(orphan!.status, 'unavailable');
    assert.equal(orphan!.estimatedValuePoisha, 700);
    assert.ok(Number.isInteger(current.estimatedAbandonedValuePoisha), 'H8 integer poisha');
  });

  // ---- Customer segmentation (Task H9-H14) ---------------------------------

  it('H9-H13: segments classify new/returning, one-time/repeat, cancellations, refunds and recency', async () => {
    const rangeFrom = dhakaIso('2026-10-01', '00:00:00');
    const rangeTo = dhakaIso('2026-10-30', '23:59:59.999');
    const from = new Date(rangeFrom).getTime();
    const to = new Date(rangeTo).getTime();
    const day = (offsetDays: number): Date => new Date(to - offsetDays * DAY_MS);

    const u1 = new Types.ObjectId(); // returning + repeat (first order before range)
    const u2 = new Types.ObjectId(); // new + one-time
    const u3 = new Types.ObjectId(); // new + repeat (two in-range orders)
    const u4 = new Types.ObjectId(); // inactive (order before range only)
    const u5 = new Types.ObjectId(); // inactive; cancelled in-range order excluded
    const u6 = new Types.ObjectId(); // new + one-time; refunded (recorded≠collected)
    const u7 = new Types.ObjectId(); // boundary: order at from-1ms (excluded)
    const u8 = new Types.ObjectId(); // boundary: order at exactly from (included)

    // U1: lifetime first BEFORE the range, one in-range purchase.
    await seedOrder({ orderNumber: 'P3D-U1A', user: u1, createdAt: new Date(from - 10 * DAY_MS), total: 1000 });
    await seedOrder({ orderNumber: 'P3D-U1B', user: u1, createdAt: day(5), total: 2000 });
    // U2: first-ever purchase inside the range.
    await seedOrder({ orderNumber: 'P3D-U2', user: u2, createdAt: day(28), total: 1500 });
    // U3: two in-range purchases (new + repeat).
    await seedOrder({ orderNumber: 'P3D-U3A', user: u3, createdAt: day(2), total: 500 });
    await seedOrder({ orderNumber: 'P3D-U3B', user: u3, createdAt: day(2), total: 500, paymentStatus: 'unpaid' });
    // U4: only a pre-range purchase → inactive for this window.
    await seedOrder({ orderNumber: 'P3D-U4', user: u4, createdAt: new Date(from - 30 * DAY_MS), total: 4000 });
    // U5: pre-range purchase + CANCELLED in-range order (excluded everywhere).
    await seedOrder({ orderNumber: 'P3D-U5A', user: u5, createdAt: new Date(from - 20 * DAY_MS), total: 600 });
    await seedOrder({
      orderNumber: 'P3D-U5B',
      user: u5,
      createdAt: day(3),
      total: 99999,
      status: 'cancelled',
      paymentStatus: 'cancelled',
    });
    // U6: refunded in-range purchase — qualifies, recorded5000, collected0.
    await seedOrder({
      orderNumber: 'P3D-U6',
      user: u6,
      createdAt: day(10),
      total: 5000,
      paymentStatus: 'refunded',
    });
    // U7: exactly1ms BEFORE range start — excluded from the period.
    await seedOrder({ orderNumber: 'P3D-U7', user: u7, createdAt: new Date(from - 1), total: 700 });
    // U8: exactly AT range start — included (and its first-ever → new).
    await seedOrder({ orderNumber: 'P3D-U8', user: u8, createdAt: new Date(from), total: 800, paymentStatus: 'unpaid' });

    const body = await getJson(
      `/admin/activity/analytics/customer-segments?from=${rangeFrom}&to=${rangeTo}`,
    );

    assert.equal(body.preset, 'custom');
    assert.equal(body.purchasingCustomers, 5, 'U1,U2,U3,U6,U8 (cancelled + pre-range-only excluded)');
    assert.equal(body.newCustomers, 4, 'U2,U3,U6,U8 — first-ever inside the range');
    assert.equal(body.returningCustomers, 1, 'U1 — first-ever BEFORE the range (looked beyond it)');
    assert.equal(body.newCustomerRate, 4 / 5);
    assert.equal(body.returningCustomerRate, 1 / 5);
    assert.equal(
      (body.newCustomers as number) + (body.returningCustomers as number),
      body.purchasingCustomers,
      'mutually exclusive: new + returning = cohort',
    );

    assert.equal(body.oneTimePurchasers, 3, 'U2,U6,U8 lifetime1');
    assert.equal(body.repeatPurchasers, 2, 'U1 (lifetime2), U3 (lifetime2)');
    assert.equal(body.repeatPurchaseRate, 2 / 5);
    assert.equal(body.oneTimeRate, 3 / 5);
    assert.equal(
      (body.oneTimePurchasers as number) + (body.repeatPurchasers as number),
      body.purchasingCustomers,
      'mutually exclusive: one-time + repeat = cohort',
    );

    assert.equal(body.periodOrders, 6, 'U1:1 + U2:1 + U3:2 + U6:1 + U8:1');
    assert.equal(body.periodRecordedValuePoisha, 2000 + 1500 + 1000 + 5000 + 800, 'H10 recorded value');
    assert.equal(
      body.periodCollectedRevenuePoisha,
      2000 + 1500 + 500,
      'H11 paid only — U12000 + U2 1500 + U3A 500; refunded (U6) and unpaid (U3B/U8) never count',
    );
    assert.notEqual(
      body.periodRecordedValuePoisha,
      body.periodCollectedRevenuePoisha,
      'recorded order value is distinguished from collected revenue',
    );
    assert.equal(body.avgOrdersPerCustomer, 6 / 5);
    assert.equal(body.lifetimePurchasers, 8, 'U1..U8 all have a lifetime qualifying order');
    assert.equal(body.activeInRange, 5);
    assert.equal(body.inactiveCustomers, 3, 'U4,U5,U7 — no qualifying order inside the range');
    assert.equal(body.inactiveRate, 3 / 8);
    assert.equal(
      (body.activeInRange as number) + (body.inactiveCustomers as number),
      body.lifetimePurchasers,
      'mutually exclusive: active + inactive = lifetime purchasers',
    );
    assert.equal(
      body.cohortLifetimeRecordedValuePoisha,
      3000 + 1500 + 1000 + 5000 + 800,
      'U1 lifetime3000 + U2 1500 + U3 1000 + U6 5000 + U8 800',
    );

    const recency = body.recencyBuckets as Array<{ bucket: string; customers: number }>;
    assert.equal(
      recency.reduce((sum, bucket) => sum + bucket.customers, 0),
      body.purchasingCustomers,
      'recency buckets are mutually exclusive over the cohort',
    );
    // Ages as of range end: U1(5d)/U3(2d) →0-7d; U2(28d)/U6(10d)/U8(~29.99d) →8-30d.
    assert.equal(recency.find((bucket) => bucket.bucket === '0-7d')?.customers, 2);
    assert.equal(recency.find((bucket) => bucket.bucket === '8-30d')?.customers, 3);
    assert.equal(recency.find((bucket) => bucket.bucket === '31-90d')?.customers, 0);
    assert.equal(recency.find((bucket) => bucket.bucket === 'over-180d')?.customers, 0);
  });

  it('H13/H14: zero denominators return null rates; range boundaries are exact', async () => {
    // Empty range: no orders at all → genuine zeros + null rates.
    const empty = await getJson(
      `/admin/activity/analytics/customer-segments?from=${dhakaIso('2026-09-01')}&to=${dhakaIso('2026-09-05', '23:59:59.999')}`,
    );
    assert.equal(empty.purchasingCustomers, 0);
    assert.equal(empty.periodOrders, 0);
    assert.equal(empty.repeatPurchaseRate, null, 'zero denominator → null, never NaN/Infinity');
    assert.equal(empty.newCustomerRate, null);
    assert.equal(empty.avgOrdersPerCustomer, null);
    assert.equal(empty.inactiveRate, null, 'no lifetime purchasers → null');
    assert.ok(JSON.stringify(empty).includes('null'), 'serializes cleanly');

    // Boundaries: from-1ms excluded, from included (seeded in H9 fixture style).
    const from = new Date(dhakaIso('2026-10-01', '00:00:00')).getTime();
    const boundaryUser = new Types.ObjectId();
    await seedOrder({
      orderNumber: 'P3D-EDGE-MISS',
      user: boundaryUser,
      createdAt: new Date(from - 1),
      total: 111,
    });
    const miss = await getJson(
      `/admin/activity/analytics/customer-segments?from=${dhakaIso('2026-10-01')}&to=${dhakaIso('2026-10-30', '23:59:59.999')}`,
    );
    assert.equal(miss.purchasingCustomers, 0, 'from-1ms order excluded');
    await seedOrder({
      orderNumber: 'P3D-EDGE-HIT',
      user: boundaryUser,
      createdAt: new Date(from),
      total: 222,
    });
    const hit = await getJson(
      `/admin/activity/analytics/customer-segments?from=${dhakaIso('2026-10-01')}&to=${dhakaIso('2026-10-30', '23:59:59.999')}`,
    );
    assert.equal(hit.purchasingCustomers, 1, 'order AT from included');
    assert.equal(hit.periodRecordedValuePoisha, 222);
    // The same user's first-ever order is1ms BEFORE the range → returning,
    // proving the classification looks beyond the selected period.
    assert.equal(hit.newCustomerRate, 0, 'first-ever precedes the range → not new');
    assert.equal(hit.returningCustomerRate, 1);
  });

  // ---- Flags, coverage, authz, privacy, staleness (H15-H19) ---------------

  it('H15/H16: insights stay available with tracking disabled and with unknown coverage', async () => {
    await seedCart(new Types.ObjectId(), [{ variant: VA, quantity: 1 }], new Date(Date.now() - 40 * HOUR_MS));
    await seedOrder({
      orderNumber: 'P3D-FLAG-1',
      user: customer._id,
      createdAt: new Date(),
      total: 1200,
    });
    const rangeQ = `from=${dhakaIso('2026-10-01')}&to=${dhakaIso('2026-10-30', '23:59:59.999')}`;

    setFlag(false);
    const cartOff = await getJson('/admin/activity/analytics/cart-abandonment');
    assert.equal((cartOff.current as { abandonedCarts: number }).abandonedCarts, 1, 'operational snapshot unaffected by the flag');
    const segOff = await getJson(`/admin/activity/analytics/customer-segments?${rangeQ}`);
    assert.equal(segOff.purchasingCustomers, 0, 'order segments unaffected by the flag');
    // Behavioral coverage reports unavailable while disabled.
    const trendsOff = await getJson(`/admin/activity/analytics/trends?${rangeQ}`);
    assert.equal((trendsOff.coverage as { status: string }).status, 'unavailable');
    setFlag(true);

    // Unknown behavioral coverage (empty event store) must not affect insights.
    const { ActivityEventModel } = await import('../src/models/activity-event.model.js');
    await ActivityEventModel.deleteMany({});
    const cartUnknown = await getJson('/admin/activity/analytics/cart-abandonment');
    assert.equal((cartUnknown.current as { abandonedCarts: number }).abandonedCarts, 1);
    const trendsUnknown = await getJson(`/admin/activity/analytics/trends?${rangeQ}`);
    assert.equal((trendsUnknown.coverage as { status: string }).status, 'unknown');
    const segUnknown = await getJson(`/admin/activity/analytics/customer-segments?${rangeQ}`);
    assert.equal(segUnknown.purchasingCustomers, 0, 'segments are operational, not coverage-gated');
  });

  it('H17: new endpoints enforce anonymous401 / customer403 / admin200', async () => {
    const routes = ['/analytics/cart-abandonment', '/analytics/customer-segments'];
    for (const route of routes) {
      const anon = await get(`/admin/activity${route}`);
      assert.equal(anon.status, 401, `${route} anonymous`);
      const cust = await get(`/admin/activity${route}`, customerCookie());
      assert.equal(cust.status, 403, `${route} customer`);
      const adm = await get(`/admin/activity${route}`, adminCookie());
      assert.equal(adm.status, 200, `${route} admin`);
    }
    // No public mount.
    const publicAttempt = await get('/analytics/cart-abandonment');
    assert.ok(publicAttempt.status === 404 || publicAttempt.status === 401, 'no public analytics surface');
    // Zod validation: out-of-bounds limit and mixed range inputs →400.
    const badLimit = await get('/admin/activity/analytics/cart-abandonment?limit=51', adminCookie());
    assert.equal(badLimit.status, 400, 'limit>50 rejected');
    const mixed = await get(
      '/admin/activity/analytics/customer-segments?preset=7d&from=2026-10-01T00:00:00.000Z&to=2026-10-30T00:00:00.000Z',
      adminCookie(),
    );
    assert.equal(mixed.status, 400, 'preset+custom mix rejected');
  });

  it('H18: aggregate responses never expose customer identifiers or PII', async () => {
    const u1 = new Types.ObjectId();
    await seedOrder({ orderNumber: 'P3D-PII-1', user: u1, createdAt: new Date(), total: 1000 });
    await seedCart(u1, [{ variant: VA, quantity: 1 }], new Date(Date.now() - 40 * HOUR_MS));

    const segments = JSON.stringify(
      await getJson(
        `/admin/activity/analytics/customer-segments?from=${dhakaIso('2026-10-01')}&to=${dhakaIso('2026-10-30', '23:59:59.999')}`,
      ),
    );
    const cart = JSON.stringify(await getJson('/admin/activity/analytics/cart-abandonment'));

    for (const raw of [segments, cart]) {
      assert.equal(raw.includes(u1.toHexString()), false, 'no user ids');
      assert.equal(raw.includes(admin.email), false, 'no emails');
      assert.equal(raw.includes(customer.email), false, 'no emails');
      assert.equal(raw.includes('01700000000'), false, 'no phone numbers');
      assert.equal(raw.includes('Insights Fixture'), false, 'no names/addresses');
      assert.equal(raw.includes('@example'), false, 'no email domains');
    }
  });

  it('H19: query budget overruns degrade to stale+unavailable, hard errors sanitize to500', async () => {
    const orderAggregate = (OrderModel as unknown as { aggregate: unknown }).aggregate;
    const cartFind = (CartModel as unknown as { find: unknown }).find;
    const chain = {
      select: () => chain,
      limit: () => chain,
      maxTimeMS: () => chain,
      lean: () => chain,
      exec: () => Promise.reject(maxTimeError()),
    };
    try {
      (OrderModel as unknown as { aggregate: unknown }).aggregate = () => ({
        option: () => ({ exec: () => Promise.reject(maxTimeError()) }),
      });
      (CartModel as unknown as { find: unknown }).find = () => chain;

      const cart = await get('/admin/activity/analytics/cart-abandonment', adminCookie());
      assert.equal(cart.status, 200, 'overrun degrades, never500');
      const cartBody = (await cart.json()) as { stale: boolean; current: unknown };
      assert.equal(cartBody.stale, true);
      assert.equal(cartBody.current, null, 'snapshot unavailable — never fabricated zeros');

      const segments = await get(
        '/admin/activity/analytics/customer-segments?preset=30d',
        adminCookie(),
      );
      assert.equal(segments.status, 200);
      const segBody = (await segments.json()) as { stale: boolean; purchasingCustomers: number; repeatPurchaseRate: number | null };
      assert.equal(segBody.stale, true);
      assert.equal(segBody.purchasingCustomers, 0, 'counts fall back to0 with stale flag');
      assert.equal(segBody.repeatPurchaseRate, null, 'rates unavailable while stale');

      // Hard failure → sanitized500.
      (OrderModel as unknown as { aggregate: unknown }).aggregate = () => ({
        option: () => ({ exec: () => Promise.reject(new Error('injected aggregate outage')) }),
      });
      const hard = await get('/admin/activity/analytics/customer-segments?preset=30d', adminCookie());
      assert.equal(hard.status, 500);
      const hardBody = (await hard.json()) as { error?: { code?: string } };
      assert.equal(hardBody.error?.code, 'SERVER_ERROR');
      assert.equal(JSON.stringify(hardBody).includes('injected aggregate outage'), false);
    } finally {
      (OrderModel as unknown as { aggregate: unknown }).aggregate = orderAggregate;
      (CartModel as unknown as { find: unknown }).find = cartFind;
    }
  });
});
