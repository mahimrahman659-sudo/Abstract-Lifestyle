import { Types } from 'mongoose';
import { CHECKOUT_CLAIM_STALE_MS } from '../config/checkout.js';
import { CartModel } from '../models/cart.model.js';
import { OrderModel } from '../models/order.model.js';
import { ProductModel } from '../models/product.model.js';
import { VariantModel } from '../models/variant.model.js';
import type {
  AdminAnalyticsRangeQuery,
  AdminCartAbandonmentQuery,
} from '../schemas/admin.schema.js';
import {
  QUERY_TIME_MS,
  SCAN_ROW_LIMIT,
  resolveAnalyticsRange,
  settle,
  type ResolvedRange,
  type StaleFlag,
} from './admin-analytics.service.js';

/**
 * Phase 3D — Customer Insights (admin-only aggregate reads).
 *
 * Both reports are **operational / authoritative** (server carts + orders):
 * they never read behavioral events, so they stay available while
 * `ACTIVITY_EVENTS_ENABLED` is off and carry no consent/coverage semantics.
 *
 * Design constraints honored here:
 * - read-only: nothing in this file writes to carts, checkout or inventory;
 * - integer poisha arithmetic throughout (prices and totals are integers);
 * - no new collections or snapshots — historical cart states are simply not
 *   retained, so historical abandonment trends and recovery are reported as
 *   unavailable instead of inferred;
 * - aggregate responses only: no user ids, names, phones or addresses.
 */

// ---- Cart abandonment (current server-cart snapshot) ------------------------

/** Assignment-fixed inactivity threshold: a cart idle ≥24h is abandoned. */
export const CART_INACTIVITY_HOURS = 24;
const CART_INACTIVITY_MS = CART_INACTIVITY_HOURS * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface CartAbandonmentCurrent {
  /** Nonempty server carts without an active checkout claim (any age). */
  nonemptyCarts: number;
  /** Nonempty eligible carts idle ≥24h. */
  abandonedCarts: number;
  /** Total item quantities across abandoned carts. */
  abandonedItems: number;
  /** Sum of qty × current effective price — an ESTIMATE, not lost revenue. */
  estimatedAbandonedValuePoisha: number;
}

export interface CartAgeBucket {
  bucket: '24-48h' | '48-72h' | '3-7d' | 'over-7d';
  carts: number;
  items: number;
}

export interface AbandonedProductInterest {
  productId: string;
  /** null when the product document no longer exists (deleted). */
  name: string | null;
  status: 'active' | 'draft' | 'archived' | 'unavailable';
  carts: number;
  quantity: number;
  estimatedValuePoisha: number;
}

export interface CartAbandonmentResult {
  inactivityHours: number;
  /** ISO instant this snapshot was computed (no date range applies). */
  snapshotAt: string;
  /** null only when the bounded cart scan overran its budget (stale). */
  current: CartAbandonmentCurrent | null;
  ageBuckets: CartAgeBucket[];
  products: AbandonedProductInterest[];
  /** Items that could not be valued: invalid variant / missing product. */
  unpricedItems: { invalidVariants: number; unavailableProducts: number };
  /** True when the scan hit SCAN_ROW_LIMIT (counts are a lower bound). */
  truncated: boolean;
  /** Guest carts live only in browser localStorage — never on the server. */
  guestCarts: { serverVisible: false; note: string };
  recovery: { recoveredCarts: null; recoveryRate: null; note: string };
  historicalTrends: { supported: false; note: string };
  stale: boolean;
}

const GUEST_CART_NOTE =
  'Guest carts are stored only in the browser (localStorage) and are invisible to the server; these statistics cover logged-in customer carts only.';

const RECOVERY_NOTE =
  'Recovery is not measurable from retained data: orders carry no cart link, carts keep no lifecycle history, and a customer purchasing later never proves an abandoned cart was recovered. Returning unavailable until a cart lifecycle association exists (requires separate owner approval).';

const HISTORICAL_TRENDS_NOTE =
  'Historical abandonment trends require past cart snapshots, which are not retained; only the current snapshot is reported.';

const AGE_BUCKETS: Array<{ bucket: CartAgeBucket['bucket']; minMs: number; maxMs: number }> = [
  { bucket: '24-48h', minMs: CART_INACTIVITY_MS, maxMs: 48 * HOUR_MS },
  { bucket: '48-72h', minMs: 48 * HOUR_MS, maxMs: 72 * HOUR_MS },
  { bucket: '3-7d', minMs: 72 * HOUR_MS, maxMs: 7 * DAY_MS },
  { bucket: 'over-7d', minMs: 7 * DAY_MS, maxMs: Number.POSITIVE_INFINITY },
];

export const getCartAbandonment = async (
  query: AdminCartAbandonmentQuery,
): Promise<CartAbandonmentResult> => {
  const flag: StaleFlag = { stale: false };
  const now = Date.now();
  const staleClaimCutoff = new Date(now - CHECKOUT_CLAIM_STALE_MS);
  const abandonedCutoff = new Date(now - CART_INACTIVITY_MS);

  // One bounded read of eligible server carts: nonempty and not mid-checkout
  // (an active <60s claim is an unfinished checkout attempt, not abandonment;
  // a stale claim crashed and the cart is idle again — same rule the cart
  // service itself uses to re-claim carts).
  const carts = await settle(
    CartModel.find({
      'items.0': { $exists: true },
      $or: [{ checkoutInProgress: null }, { checkoutInProgress: { $lt: staleClaimCutoff } }],
    })
      .select({ items: 1, updatedAt: 1 })
      .limit(SCAN_ROW_LIMIT)
      .maxTimeMS(QUERY_TIME_MS)
      .lean()
      .exec(),
    flag,
  );

  const base = {
    inactivityHours: CART_INACTIVITY_HOURS,
    snapshotAt: new Date(now).toISOString(),
    guestCarts: { serverVisible: false as const, note: GUEST_CART_NOTE },
    recovery: { recoveredCarts: null, recoveryRate: null, note: RECOVERY_NOTE },
    historicalTrends: { supported: false as const, note: HISTORICAL_TRENDS_NOTE },
    stale: flag.stale,
  };

  if (carts === undefined) {
    // Budget overrun: never fabricate zeros for a snapshot we could not read.
    return {
      ...base,
      current: null,
      ageBuckets: AGE_BUCKETS.map((bucket) => ({ bucket: bucket.bucket, carts: 0, items: 0 })),
      products: [],
      unpricedItems: { invalidVariants: 0, unavailableProducts: 0 },
      truncated: false,
    };
  }

  const truncated = carts.length >= SCAN_ROW_LIMIT;
  const abandoned = carts.filter((cart) => cart.updatedAt.getTime() <= abandonedCutoff.getTime());

  const ageBuckets: CartAgeBucket[] = AGE_BUCKETS.map(({ bucket, minMs, maxMs }) => {
    let bucketCarts = 0;
    let bucketItems = 0;
    for (const cart of abandoned) {
      const age = now - cart.updatedAt.getTime();
      if (age >= minMs && age < maxMs) {
        bucketCarts += 1;
        bucketItems += cart.items.reduce((sum, item) => sum + item.quantity, 0);
      }
    }
    return { bucket, carts: bucketCarts, items: bucketItems };
  });

  // Valuation inputs: every distinct variant referenced by abandoned carts.
  const variantIds = new Set<string>();
  let abandonedItems = 0;
  for (const cart of abandoned) {
    for (const item of cart.items) {
      abandonedItems += item.quantity;
      variantIds.add(item.variant.toString());
    }
  }
  const variantIdList = [...variantIds].slice(0, SCAN_ROW_LIMIT);
  const variants = variantIdList.length
    ? await settle(
        VariantModel.find({ _id: { $in: variantIdList.map((id) => new Types.ObjectId(id)) } })
          .select({ product: 1, price: 1 })
          .maxTimeMS(QUERY_TIME_MS)
          .lean()
          .exec(),
        flag,
      )
    : [];
  if (variants === undefined) {
    return {
      ...base,
      stale: true,
      current: {
        nonemptyCarts: carts.length,
        abandonedCarts: abandoned.length,
        abandonedItems,
        estimatedAbandonedValuePoisha: 0,
      },
      ageBuckets,
      products: [],
      unpricedItems: { invalidVariants: 0, unavailableProducts: 0 },
      truncated,
    };
  }

  const variantById = new Map(variants.map((variant) => [variant._id.toString(), variant]));
  const productIds = new Set<string>();
  for (const variant of variants) {
    if (variant.product) productIds.add(variant.product.toString());
  }
  const products = productIds.size
    ? await settle(
        ProductModel.find({ _id: { $in: [...productIds].map((id) => new Types.ObjectId(id)) } })
          .select({ name: 1, status: 1, basePrice: 1 })
          .maxTimeMS(QUERY_TIME_MS)
          .lean()
          .exec(),
        flag,
      )
    : [];
  if (products === undefined) {
    return {
      ...base,
      stale: true,
      current: {
        nonemptyCarts: carts.length,
        abandonedCarts: abandoned.length,
        abandonedItems,
        estimatedAbandonedValuePoisha: 0,
      },
      ageBuckets,
      products: [],
      unpricedItems: { invalidVariants: 0, unavailableProducts: 0 },
      truncated,
    };
  }
  const productById = new Map(products.map((product) => [product._id.toString(), product]));

  interface Interest {
    quantity: number;
    carts: Set<string>;
    value: number;
    name: string | null;
    status: AbandonedProductInterest['status'];
  }
  const interest = new Map<string, Interest>();
  let invalidVariants = 0;
  let unavailableProducts = 0;
  let estimatedValue = 0;

  for (const cart of abandoned) {
    const cartKey = cart._id.toString();
    for (const item of cart.items) {
      const variant = variantById.get(item.variant.toString());
      if (!variant) {
        // Invalid variant reference: never valued, counted separately.
        invalidVariants += 1;
        continue;
      }
      let unitPrice: number;
      let status: AbandonedProductInterest['status'];
      let name: string | null = null;
      const productId = variant.product ? variant.product.toString() : '';
      const product = productId ? productById.get(productId) : undefined;

      if (variant.price !== null && variant.price !== undefined) {
        // Variant carries its own price — value even without the product doc.
        unitPrice = variant.price;
        if (product) {
          name = product.name;
          status = product.status;
        } else {
          status = 'unavailable';
        }
      } else if (product) {
        unitPrice = product.basePrice;
        name = product.name;
        status = product.status;
      } else {
        // No variant price and no product: unpriceable — counted, never valued.
        unavailableProducts += 1;
        continue;
      }

      const lineValue = unitPrice * item.quantity; // integer poisha × integer qty
      estimatedValue += lineValue;

      if (!productId) continue;
      let entry = interest.get(productId);
      if (!entry) {
        entry = { quantity: 0, carts: new Set(), value: 0, name, status };
        interest.set(productId, entry);
      }
      entry.quantity += item.quantity;
      entry.carts.add(cartKey);
      entry.value += lineValue;
      if (entry.name === null && name !== null) entry.name = name;
    }
  }

  const productRows: AbandonedProductInterest[] = [...interest.entries()]
    .map(([productId, entry]) => ({
      productId,
      name: entry.name,
      status: entry.status,
      carts: entry.carts.size,
      quantity: entry.quantity,
      estimatedValuePoisha: entry.value,
    }))
    .sort(
      (a, b) =>
        b.estimatedValuePoisha - a.estimatedValuePoisha ||
        b.carts - a.carts ||
        a.productId.localeCompare(b.productId),
    )
    .slice(0, query.limit);

  return {
    ...base,
    current: {
      nonemptyCarts: carts.length,
      abandonedCarts: abandoned.length,
      abandonedItems,
      estimatedAbandonedValuePoisha: estimatedValue,
    },
    ageBuckets,
    products: productRows,
    unpricedItems: { invalidVariants, unavailableProducts },
    truncated,
  };
};

// ---- Customer segmentation (authoritative order history) -------------------

/**
 * A qualifying purchase is a standing order record: fulfilment status is NOT
 * `cancelled` (pending/processing/shipped/delivered). Cancellations are
 * excluded exactly like Phase 3C ordered-value metrics; refunded orders still
 * qualify as purchases (the sale happened) but never count as collected
 * revenue (paymentStatus must be `paid` — Phase 3C paidValue convention).
 */
const QUALIFYING_ORDER_STATUSES = ['pending', 'processing', 'shipped', 'delivered'] as const;

const RECENCY_BUCKETS = [
  { bucket: '0-7d', maxDays: 7 },
  { bucket: '8-30d', maxDays: 30 },
  { bucket: '31-90d', maxDays: 90 },
  { bucket: '91-180d', maxDays: 180 },
  { bucket: 'over-180d', maxDays: Number.POSITIVE_INFINITY },
] as const;

export interface CustomerSegmentsResult {
  from: string;
  to: string;
  preset: string;
  /** Customers with ≥1 qualifying purchase inside the range. */
  purchasingCustomers: number;
  /** Mutually exclusive split of `purchasingCustomers` (sums to it). */
  newCustomers: number;
  returningCustomers: number;
  newCustomerRate: number | null;
  returningCustomerRate: number | null;
  /** Mutually exclusive split of `purchasingCustomers` (sums to it). */
  oneTimePurchasers: number;
  repeatPurchasers: number;
  oneTimeRate: number | null;
  repeatPurchaseRate: number | null;
  /** Selected-period aggregates. */
  periodOrders: number;
  periodRecordedValuePoisha: number;
  /** Collected revenue: paymentStatus `paid` only — never recorded value. */
  periodCollectedRevenuePoisha: number;
  avgOrdersPerCustomer: number | null;
  /** Lifetime purchase status of everyone who has ever purchased. */
  lifetimePurchasers: number;
  activeInRange: number;
  inactiveCustomers: number;
  inactiveRate: number | null;
  /** Lifetime recorded value of the selected-period cohort. */
  cohortLifetimeRecordedValuePoisha: number;
  /** Recency of the selected-period cohort as of range end (mutually exclusive). */
  recencyBuckets: Array<{ bucket: string; customers: number }>;
  stale: boolean;
}

interface UserTotals {
  orders: number;
  value: number;
  firstAt: Date;
  lastAt: Date;
}
interface UserPeriodTotals {
  orders: number;
  value: number;
  collected: number;
}

export const getCustomerSegments = async (
  query: AdminAnalyticsRangeQuery,
): Promise<CustomerSegmentsResult> => {
  const range: ResolvedRange = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };

  const statusMatch = { status: { $in: [...QUALIFYING_ORDER_STATUSES] } };

  // Lifetime per user (ALL qualifying orders — first-ever purchase must look
  // beyond the selected range to classify new vs returning honestly).
  const lifetimeRows = (await settle(
    OrderModel.aggregate([
      { $match: statusMatch },
      {
        $group: {
          _id: '$user',
          orders: { $sum: 1 },
          value: { $sum: '$total' },
          firstAt: { $min: '$createdAt' },
          lastAt: { $max: '$createdAt' },
        },
      },
      { $limit: SCAN_ROW_LIMIT },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as Array<{ _id: unknown; orders: number; value: number; firstAt: Date; lastAt: Date }> | undefined;

  // Selected-period per user (same qualifying statuses, ranged on createdAt).
  const periodRows = (await settle(
    OrderModel.aggregate([
      { $match: { ...statusMatch, createdAt: { $gte: range.from, $lte: range.to } } },
      {
        $group: {
          _id: '$user',
          orders: { $sum: 1 },
          value: { $sum: '$total' },
          collected: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$total', 0] },
          },
        },
      },
      { $limit: SCAN_ROW_LIMIT },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as Array<{ _id: unknown; orders: number; value: number; collected: number }> | undefined;

  const base = {
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    preset: range.preset,
    stale: flag.stale,
  };

  if (lifetimeRows === undefined || periodRows === undefined) {
    // Budget overrun: aggregates are unavailable — never fabricated zeros.
    const empty: Omit<
      CustomerSegmentsResult,
      'from' | 'to' | 'preset' | 'stale' | 'recencyBuckets'
    > = {
      purchasingCustomers: 0,
      newCustomers: 0,
      returningCustomers: 0,
      newCustomerRate: null,
      returningCustomerRate: null,
      oneTimePurchasers: 0,
      repeatPurchasers: 0,
      oneTimeRate: null,
      repeatPurchaseRate: null,
      periodOrders: 0,
      periodRecordedValuePoisha: 0,
      periodCollectedRevenuePoisha: 0,
      avgOrdersPerCustomer: null,
      lifetimePurchasers: 0,
      activeInRange: 0,
      inactiveCustomers: 0,
      inactiveRate: null,
      cohortLifetimeRecordedValuePoisha: 0,
    };
    return {
      ...base,
      stale: true,
      ...empty,
      recencyBuckets: RECENCY_BUCKETS.map((bucket) => ({ bucket: bucket.bucket, customers: 0 })),
    };
  }

  const lifetime = new Map<string, UserTotals>();
  for (const row of lifetimeRows) {
    lifetime.set(String(row._id), {
      orders: row.orders,
      value: row.value,
      firstAt: row.firstAt,
      lastAt: row.lastAt,
    });
  }
  const period = new Map<string, UserPeriodTotals>();
  for (const row of periodRows) {
    period.set(String(row._id), {
      orders: row.orders,
      value: row.value,
      collected: row.collected,
    });
  }

  const rate = (numerator: number, denominator: number): number | null =>
    denominator > 0 ? numerator / denominator : null;

  let periodOrders = 0;
  let periodValue = 0;
  let periodCollected = 0;
  let newCustomers = 0;
  let oneTime = 0;
  let repeat = 0;
  let cohortLifetimeValue = 0;
  const recency = RECENCY_BUCKETS.map((bucket) => ({ bucket: bucket.bucket, customers: 0 }));
  const toMs = range.to.getTime();

  for (const [userId, totals] of period) {
    periodOrders += totals.orders;
    periodValue += totals.value;
    periodCollected += totals.collected;

    const lifetimeTotals = lifetime.get(userId);
    if (lifetimeTotals) {
      if (lifetimeTotals.firstAt.getTime() >= range.from.getTime()) newCustomers += 1;
      if (lifetimeTotals.orders === 1) oneTime += 1;
      else repeat += 1;
      cohortLifetimeValue += lifetimeTotals.value;

      const ageDays = Math.max(0, Math.floor((toMs - lifetimeTotals.lastAt.getTime()) / DAY_MS));
      const index = RECENCY_BUCKETS.findIndex((bucket) => ageDays < bucket.maxDays);
      recency[index === -1 ? recency.length - 1 : index]!.customers += 1;
    } else {
      // Period order exists but lifetime query missed it (limit) — classify
      // conservatively as returning/new-unknown: treat as returning (firstAt
      // unknown cannot prove "new") and one-time is unknown too.
      repeat += 1;
      recency[0]!.customers += 1;
    }
  }

  const purchasingCustomers = period.size;
  const lifetimePurchasers = lifetime.size;
  const activeInRange = purchasingCustomers;
  const inactiveCustomers = Math.max(0, lifetimePurchasers - activeInRange);

  return {
    ...base,
    purchasingCustomers,
    newCustomers,
    returningCustomers: purchasingCustomers - newCustomers,
    newCustomerRate: rate(newCustomers, purchasingCustomers),
    returningCustomerRate: rate(purchasingCustomers - newCustomers, purchasingCustomers),
    oneTimePurchasers: oneTime,
    repeatPurchasers: repeat,
    oneTimeRate: rate(oneTime, purchasingCustomers),
    repeatPurchaseRate: rate(repeat, purchasingCustomers),
    periodOrders,
    periodRecordedValuePoisha: periodValue,
    periodCollectedRevenuePoisha: periodCollected,
    avgOrdersPerCustomer: rate(periodOrders, purchasingCustomers),
    lifetimePurchasers,
    activeInRange,
    inactiveCustomers,
    inactiveRate: rate(inactiveCustomers, lifetimePurchasers),
    cohortLifetimeRecordedValuePoisha: cohortLifetimeValue,
    recencyBuckets: recency,
    stale: flag.stale,
  };
};
