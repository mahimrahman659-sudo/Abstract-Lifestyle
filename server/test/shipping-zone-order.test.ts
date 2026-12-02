/**
 * Zone-mode shipping integration (server-authoritative totals).
 *
 * Sets the approved zone environment explicitly per test — `loadShippingConfig`
 * reads process.env at call time, so legacy and zone modes can both be
 * exercised in this file. Runs against the disposable test database only.
 */
import './setup-env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { Types } from 'mongoose';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';
import { CartModel } from '../src/models/cart.model.js';
import { CategoryModel } from '../src/models/category.model.js';
import { OrderModel } from '../src/models/order.model.js';
import { ProductModel } from '../src/models/product.model.js';
import { UserModel, type UserDocument } from '../src/models/user.model.js';
import { VariantModel } from '../src/models/variant.model.js';
import { addItem, quoteShipping } from '../src/services/cart.service.js';
import { createOrder } from '../src/services/order.service.js';
import { createOrderSchema } from '../src/schemas/order.schema.js';
import { AppError } from '../src/middleware/error-handler.js';

let sequence = 0;
const unique = (prefix: string): string => {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence}`;
};

interface Fixture {
  user: UserDocument;
  variant: Types.ObjectId;
}

const ZONE_ENV_KEYS = [
  'SHIPPING_FEE_INSIDE_DHAKA',
  'SHIPPING_FEE_OUTSIDE_DHAKA',
  'SHIPPING_ZONES_MAPPING_APPROVED',
  'SHIPPING_INSIDE_DHAKA_KEYS',
] as const;

const originalEnv: Record<string, string | undefined> = {};

const setZoneEnv = (values: Partial<Record<(typeof ZONE_ENV_KEYS)[number], string>>): void => {
  for (const key of ZONE_ENV_KEYS) {
    if (values[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = values[key];
    }
  }
};

const restoreZoneEnv = (): void => {
  for (const key of ZONE_ENV_KEYS) {
    if (originalEnv[key] === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = originalEnv[key];
    }
  }
};

const makeFixture = async (): Promise<Fixture> => {
  const tag = unique('zone');
  const user = await UserModel.create({
    email: `${tag}@example.com`,
    name: 'Zone Test User',
    role: 'customer',
  });
  const category = await CategoryModel.create({ name: `Cat ${tag}`, slug: `cat-${tag}` });
  const product = await ProductModel.create({
    name: `Product ${tag}`,
    slug: `product-${tag}`,
    description: 'Zone shipping fixture.',
    category: category._id,
    basePrice: 10000,
    images: [],
    status: 'active',
  });
  const variant = await VariantModel.create({
    product: product._id,
    sku: `SKU-${tag}`,
    size: 'M',
    color: null,
    price: null,
    stock: 5,
    lowStockThreshold: 1,
    images: [],
  });
  await addItem(user._id, variant._id.toString(), 1);
  return { user, variant: variant._id };
};

const address = (city?: string) => ({
  fullName: 'Zone Customer',
  phone: '01700000000',
  line1: 'House1, Road1',
  isDefault: false,
  ...(city ? { city } : {}),
});

describe('zone-mode shipping (server-authoritative)', () => {
  before(async () => {
    for (const key of ZONE_ENV_KEYS) {
      originalEnv[key] = process.env[key];
    }
    await connectTestDatabase();
  });

  after(async () => {
    restoreZoneEnv();
    await disconnectTestDatabase();
  });

  beforeEach(async () => {
    await resetTestDatabase();
    restoreZoneEnv();
  });

  it('keeps the legacy flat-fee behavior while zone envs are unset (safe transition)', async () => {
    const fixture = await makeFixture();
    const view = await quoteShipping(fixture.user._id, address('Dhaka')).catch((error: unknown) => error);
    // Legacy mode: cart view drives checkout; direct quote still resolves the
    // flat fee for API consumers.
    assert.ok(view && typeof view === 'object' && 'mode' in (view as object));
    const quote = view as { mode: string; shippingFee: number; total: number; subtotal: number };
    assert.equal(quote.shippingFee, 0); // setup-env SHIPPING_FEE=0
    assert.equal(quote.total, quote.subtotal);
    const order = await createOrder(fixture.user, {
      checkoutId: randomUUID(),
      paymentMethod: 'cod',
      shippingAddress: address('Dhaka'),
    });
    assert.equal(order.shippingFee, 0);
    const stored = await OrderModel.findById(order.id).exec();
    assert.equal(stored?.shippingFee, 0);
  });

  it('quotes and charges8000 poisha for an approved inside-Dhaka address', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    const quote = await quoteShipping(fixture.user._id, address('Dhaka'));
    assert.equal(quote.zone, 'inside_dhaka');
    assert.equal(quote.zoneLabel, 'Inside Dhaka');
    assert.equal(quote.shippingFee, 8000);
    assert.deepEqual(quote.etaDays, { min: 1, max: 3 });
    assert.equal(quote.total, quote.subtotal + 8000);

    const order = await createOrder(fixture.user, {
      checkoutId: randomUUID(),
      paymentMethod: 'cod',
      shippingAddress: address('Dhaka'),
      expectedTotal: quote.total,
    });
    assert.equal(order.shippingFee, 8000);
    assert.equal(order.total, quote.total);
    const stored = await OrderModel.findById(order.id).exec();
    assert.equal(stored?.shippingFee, 8000);
    assert.equal(stored?.total, quote.total);
  });

  it('charges13000 poisha for a complete address outside the approved list', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    const quote = await quoteShipping(fixture.user._id, address('Chattogram'));
    assert.equal(quote.zone, 'outside_dhaka');
    assert.equal(quote.shippingFee, 13000);
    assert.equal(quote.total, quote.subtotal + 13000);
    const order = await createOrder(fixture.user, {
      checkoutId: randomUUID(),
      paymentMethod: 'cod',
      shippingAddress: address('Chattogram'),
      expectedTotal: quote.total,
    });
    assert.equal(order.shippingFee, 13000);
  });

  it('blocks quotes and orders while the inside mapping is unapproved', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'false',
      SHIPPING_INSIDE_DHAKA_KEYS: '',
    });
    const fixture = await makeFixture();
    await assert.rejects(
      () => quoteShipping(fixture.user._id, address('Dhaka')),
      (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'UNRESOLVED_DELIVERY_ZONE',
    );
    await assert.rejects(
      () =>
        createOrder(fixture.user, {
          checkoutId: randomUUID(),
          paymentMethod: 'cod',
          shippingAddress: address('Dhaka'),
        }),
      (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'UNRESOLVED_DELIVERY_ZONE',
    );
    // Nothing was ordered and stock is untouched.
    assert.equal(await OrderModel.countDocuments({ user: fixture.user._id }), 0);
    const stock = await VariantModel.findById(fixture.variant).exec();
    assert.equal(stock?.stock, 5);
  });

  it('blocks an approved-mapping address that is missing the structured city', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    await assert.rejects(
      () => quoteShipping(fixture.user._id, address(undefined)),
      (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'UNRESOLVED_DELIVERY_ZONE',
    );
  });

  it('rejects zone-mode orders without a reviewed total (stale/old frontend sessions)', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    // No expectedTotal — simulates an older cached frontend session.
    await assert.rejects(
      () =>
        createOrder(fixture.user, {
          checkoutId: randomUUID(),
          paymentMethod: 'cod',
          shippingAddress: address('Dhaka'),
        }),
      (error: unknown) =>
        error instanceof AppError && error.statusCode === 400 && error.code === 'EXPECTED_TOTAL_REQUIRED',
    );
    assert.equal(await OrderModel.countDocuments({ user: fixture.user._id }), 0);
    const stock = await VariantModel.findById(fixture.variant).exec();
    assert.equal(stock?.stock, 5);
  });

  it('rejects a stale expected total instead of charging a different amount', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    const quote = await quoteShipping(fixture.user._id, address('Dhaka'));
    const stockBefore = await VariantModel.findById(fixture.variant).exec();
    await assert.rejects(
      () =>
        createOrder(fixture.user, {
          checkoutId: randomUUID(),
          paymentMethod: 'cod',
          shippingAddress: address('Dhaka'),
          expectedTotal: quote.total - 1,
        }),
      (error: unknown) => error instanceof AppError && error.statusCode === 409 && error.code === 'SHIPPING_QUOTE_STALE',
    );
    assert.equal(await OrderModel.countDocuments({ user: fixture.user._id }), 0);
    const stockAfter = await VariantModel.findById(fixture.variant).exec();
    assert.equal(stockAfter?.stock, stockBefore?.stock);
  });

  it('fails loudly on invalid fee configuration (no silent fallback)', async () => {
    // Fixture first (legacy env from beforeEach), then break the config —
    // cart creation itself must keep working; quotes/orders must fail closed.
    const fixture = await makeFixture();
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: 'not-a-number',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    await assert.rejects(
      () => quoteShipping(fixture.user._id, address('Dhaka')),
      (error: unknown) => error instanceof AppError && error.statusCode === 503 && error.code === 'SHIPPING_CONFIG_INVALID',
    );
    await assert.rejects(
      () =>
        createOrder(fixture.user, {
          checkoutId: randomUUID(),
          paymentMethod: 'cod',
          shippingAddress: address('Dhaka'),
        }),
      (error: unknown) => error instanceof AppError && error.statusCode === 503 && error.code === 'SHIPPING_CONFIG_INVALID',
    );
  });

  it('never accepts a client-supplied shipping fee (schema strips unknown keys)', () => {
    const parsed = createOrderSchema.parse({
      checkoutId: randomUUID(),
      paymentMethod: 'cod',
      shippingAddress: address('Dhaka'),
      shippingFee: 1,
      total: 1,
      zone: 'inside_dhaka',
    });
    assert.ok(!('shippingFee' in parsed));
    assert.ok(!('total' in parsed));
    assert.ok(!('zone' in parsed));
  });

  it('keeps COD cancellation and stock rollback behavior intact in zone mode', async () => {
    setZoneEnv({
      SHIPPING_FEE_INSIDE_DHAKA: '8000',
      SHIPPING_FEE_OUTSIDE_DHAKA: '13000',
      SHIPPING_ZONES_MAPPING_APPROVED: 'true',
      SHIPPING_INSIDE_DHAKA_KEYS: 'dhaka',
    });
    const fixture = await makeFixture();
    const quote = await quoteShipping(fixture.user._id, address('Dhaka'));
    const order = await createOrder(fixture.user, {
      checkoutId: randomUUID(),
      paymentMethod: 'cod',
      shippingAddress: address('Dhaka'),
      expectedTotal: quote.total,
    });
    // Stock decremented exactly once for the single line.
    const stock = await VariantModel.findById(fixture.variant).exec();
    assert.equal(stock?.stock, 4);
    const { cancelOrder } = await import('../src/services/order.service.js');
    await cancelOrder(fixture.user, order.id);
    const stockAfterCancel = await VariantModel.findById(fixture.variant).exec();
    assert.equal(stockAfterCancel?.stock, 5);
    // The cart was emptied atomically at order creation (the document may
    // remain with zero items); cancel does not resurrect its lines.
    const cartAfter = await CartModel.findOne({ user: fixture.user._id }).exec();
    assert.ok(cartAfter === null || cartAfter.items.length === 0);
  });
});
