import { Types } from 'mongoose';
import { AppError } from '../middleware/error-handler.js';
import { env } from '../config/env.js';
import { ActivityEventModel } from '../models/activity-event.model.js';
import { OrderModel } from '../models/order.model.js';
import { ProductModel } from '../models/product.model.js';
import type {
  AdminAnalyticsProductsQuery,
  AdminAnalyticsRangeQuery,
  AdminAnalyticsTrendsQuery,
} from '../schemas/admin.schema.js';

/**
 * Business Growth Analytics (Phase 3C) — admin-only read side.
 *
 * Separation of domains (binding, review §6):
 * - BEHAVIORAL series come from `activity_events` and are only available
 *   while `ACTIVITY_EVENTS_ENABLED=true` (the Phase 2B-C decoupling rule:
 *   while the flag is off, previously collected behavioral data is NOT read
 *   — fields are `null`/unavailable, never a misleading zero).
 * - OPERATIONAL series (orders, revenue, units, refunds) come from
 *   `OrderModel` — store-wide, authoritative and completely independent of
 *   tracking consent.
 * - `session.presence` is excluded from every behavioral metric by a CLOSED
 *   event-type allowlist (liveness never inflates business metrics).
 *
 * Conventions: every aggregation is time-boxed (`maxTimeMS` 2 s); a budget
 * overrun returns partial data with `stale: true` instead of blocking the
 * dashboard (plan §8). Ranges are capped, buckets use Asia/Dhaka reporting
 * boundaries over UTC storage timestamps, and no identifiable customer data
 * (emails, phones, addresses, raw search terms) is ever returned.
 */

export const QUERY_TIME_MS = 2000;
const MAX_RANGE_DAYS = 366;
const MAX_CUSTOM_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
/** Fixed offset: Bangladesh observes no DST. */
const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
/** Reviewed attribution window (plan §5.7). */
const ATTRIBUTION_WINDOW_DAYS = 7;
const ATTRIBUTION_WINDOW_MS = ATTRIBUTION_WINDOW_DAYS * DAY_MS;
export const SCAN_ROW_LIMIT = 20_000;
const GROUP_LIMIT = 500;

/**
 * CLOSED allowlist: the eight consented client event types. `session.presence`
 * is deliberately absent — presence may only feed live-session monitoring.
 */
const CLIENT_COMMERCIAL_TYPES = [
  'page.view',
  'product.view',
  'product.impression',
  'search.performed',
  'filter.applied',
  'sort.changed',
  'cart.checkout_clicked',
  'checkout.viewed',
] as const;

const isMaxTimeError = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { code?: unknown }).code === 50 ||
    (error as { codeName?: unknown }).codeName === 'MaxTimeMSExpired');

export interface StaleFlag {
  stale: boolean;
}

/** Runs a query, converting a budget overrun into `stale` + undefined. */
export const settle = async <T>(query: Promise<T>, flag: StaleFlag): Promise<T | undefined> => {
  try {
    return await query;
  } catch (error) {
    if (isMaxTimeError(error)) {
      flag.stale = true;
      return undefined;
    }
    throw error;
  }
};

// ---- Range resolution (Asia/Dhaka reporting boundaries) --------------------

export interface ResolvedRange {
  from: Date;
  to: Date;
  preset: string;
}

const dhakaDayStartMs = (timeMs: number): number =>
  Math.floor((timeMs + DHAKA_OFFSET_MS) / DAY_MS) * DAY_MS - DHAKA_OFFSET_MS;

const dhakaWeekStartMs = (timeMs: number): number => {
  const dayStart = dhakaDayStartMs(timeMs);
  const dow = new Date(dayStart + DHAKA_OFFSET_MS).getUTCDay(); // 0=Sun..6=Sat (Dhaka wall clock)
  return dayStart - dow * DAY_MS; // Sunday-start week (matches $dateTrunc unit:'week')
};

const dhakaMonthStartMs = (timeMs: number): number => {
  const wall = new Date(timeMs + DHAKA_OFFSET_MS);
  return Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), 1) - DHAKA_OFFSET_MS;
};

/** Dhaka calendar day key (YYYY-MM-DD) for a UTC instant. */
export const dhakaDayKey = (timeMs: number): string =>
  new Date(timeMs + DHAKA_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Resolves a validated preset/custom query into an bounded absolute range.
 * Custom ranges are capped at MAX_RANGE_DAYS and may not extend more than
 * one day into the future; presets are computed from `now` in Asia/Dhaka.
 */
export const resolveAnalyticsRange = (
  query: AdminAnalyticsRangeQuery,
  now: number = Date.now(),
): ResolvedRange => {
  if (query.from !== undefined && query.to !== undefined) {
    const from = query.from.getTime();
    const to = query.to.getTime();
    if (to < from) {
      throw new AppError(400, 'VALIDATION_ERROR', 'range end precedes range start');
    }
    if (to - from > MAX_RANGE_DAYS * DAY_MS) {
      throw new AppError(400, 'VALIDATION_ERROR', 'range exceeds the366-day cap');
    }
    if (to > now + MAX_CUSTOM_FUTURE_SKEW_MS) {
      throw new AppError(400, 'VALIDATION_ERROR', 'range end is too far in the future');
    }
    return { from: new Date(from), to: new Date(to), preset: 'custom' };
  }

  const preset = query.preset ?? '30d';
  let fromMs: number;
  switch (preset) {
    case 'today':
      fromMs = dhakaDayStartMs(now);
      break;
    case '7d':
      fromMs = now - 7 * DAY_MS;
      break;
    case '90d':
      fromMs = now - 90 * DAY_MS;
      break;
    case 'this_week':
      fromMs = dhakaWeekStartMs(now);
      break;
    case 'last_week':
      fromMs = dhakaWeekStartMs(now) - 7 * DAY_MS;
      break;
    case 'this_month':
      fromMs = dhakaMonthStartMs(now);
      break;
    case '30d':
    default:
      fromMs = now - 30 * DAY_MS;
      break;
  }
  // last_week covers the complete previous Sunday-start week (exclusive of
  // the new week, so the trailing boundary is Saturday23:59:59.999 Dhaka).
  const toMs = preset === 'last_week' ? dhakaWeekStartMs(now) - 1 : now;
  if (toMs <= fromMs) {
    // Degenerate window (e.g. Monday00:00 for last_week boundary edge) —
    // fall back to a single instant at the boundary start.
    return { from: new Date(fromMs), to: new Date(fromMs), preset };
  }
  return { from: new Date(fromMs), to: new Date(toMs), preset };
};

const tsRange = (range: ResolvedRange): { $gte: Date; $lte: Date } => ({
  $gte: range.from,
  $lte: range.to,
});

/**
 * Aggregation expression for the funnel/traffic identity key:
 * `u:<userId>` when present, else `s:<sessionId>`, else '' (dropped in JS).
 * Anonymous and authenticated identities are NEVER merged (plan §5.2).
 */
const identityExpr = {
  $cond: [
    { $ifNull: ['$userId', false] },
    { $concat: ['u:', { $toString: '$userId' }] },
    { $cond: [{ $ifNull: ['$sessionId', false] }, { $concat: ['s:', '$sessionId'] }, ''] },
  ],
};

const dayBucketExpr = (dateField: string, granularity: 'day' | 'week') => ({
  $dateTrunc: { date: `\$${dateField}`, unit: granularity, timezone: 'Asia/Dhaka' },
});

// ---- Behavioral data coverage (F-COV) --------------------------------------

/** Mirrors the activity_events TTL (90 days); asserted by tests. */
export const BEHAVIORAL_RETENTION_DAYS = 90;
const BEHAVIORAL_RETENTION_MS = BEHAVIORAL_RETENTION_DAYS * DAY_MS;

/**
 * Historical coverage of the behavioral store inside a requested range.
 *
 * Conservative by construction — stored observations are always separated
 * from periods the store cannot vouch for:
 * - `unavailable` — tracking flag off; behavioral data is not read at all.
 * - `unknown`     — flag on but NOTHING has ever been stored (observedSince
 *                   stays null; no activation history is invented).
 * - `expired`     — part or all of the range predates the retention TTL.
 * - `partial`     — the range starts before the earliest retained event.
 * - `observed`    — the range sits inside retention and at/after the earliest
 *                   retained event. This is NOT verified continuity: tracking
 *                   interruptions cannot be detected from stored events.
 * `observedSince` is the earliest RETAINED event — never an activation date
 * and never proof of uninterrupted collection (F-COV §1.1).
 * `coveredFrom/coveredTo` bound retained data inside the range (null when
 * none). Behavioral buckets outside them are unavailable (null); in-window
 * zeros mean "no stored events", not confirmed zero activity.
 * Operational (order) data is NOT covered here — it is authoritative and
 * retention-free.
 */
export interface BehavioralCoverage {
  status: 'unavailable' | 'unknown' | 'expired' | 'partial' | 'observed';
  retentionDays: number;
  /** ISO instant of the earliest RETAINED event (factual; not an activation date). */
  observedSince: string | null;
  /** Retained-data window inside the range; null when no day is covered. */
  coveredFrom: string | null;
  coveredTo: string | null;
  rangeFrom: string;
  rangeTo: string;
  note: string;
}

const buildCoverage = async (
  range: ResolvedRange,
  trackingEnabled: boolean,
  flag: StaleFlag,
): Promise<BehavioralCoverage> => {
  const retentionFloor = Date.now() - BEHAVIORAL_RETENTION_MS;
  const base = {
    retentionDays: BEHAVIORAL_RETENTION_DAYS,
    rangeFrom: range.from.toISOString(),
    rangeTo: range.to.toISOString(),
  };

  if (!trackingEnabled) {
    return {
      ...base,
      status: 'unavailable',
      observedSince: null,
      coveredFrom: null,
      coveredTo: null,
      note: 'Optional analytics tracking is disabled; behavioral data is not read.',
    };
  }

  const earliest = await settle(
    ActivityEventModel.findOne({})
      .sort({ ts: 1 })
      .select({ ts: 1 })
      .maxTimeMS(QUERY_TIME_MS)
      .lean()
      .exec(),
    flag,
  );
  if (earliest === undefined) {
    // observedSince probe overran the budget — coverage itself is unknown.
    return {
      ...base,
      status: 'partial',
      observedSince: null,
      coveredFrom: null,
      coveredTo: null,
      note: 'Behavioral coverage could not be determined within the query budget.',
    };
  }
  if (earliest === null) {
    return {
      ...base,
      status: 'unknown',
      observedSince: null,
      coveredFrom: null,
      coveredTo: null,
      note: `No behavioral activity has ever been stored; behavioral metrics are unavailable — "no data collected", not confirmed zero activity.`,
    };
  }

  const observedMs = earliest.ts.getTime();
  const observedSince = earliest.ts.toISOString();
  const coveredFromMs = Math.max(range.from.getTime(), retentionFloor, observedMs);
  const coveredToMs = range.to.getTime();
  const hasCoverage = coveredFromMs <= coveredToMs;
  const coveredFrom = hasCoverage ? new Date(coveredFromMs).toISOString() : null;
  const coveredTo = hasCoverage ? new Date(coveredToMs).toISOString() : null;

  // Notes never claim a collection start or uninterrupted tracking: the
  // earliest retained event is evidence of data, not of activation, and a
  // stored zero only means nothing was stored for that bucket (F-COV §1.1).
  const continuity = `Tracking continuity cannot be verified from stored events alone — zeros mean no stored events, not confirmed zero activity.`;
  let status: BehavioralCoverage['status'];
  let note: string;
  if (range.from.getTime() < retentionFloor) {
    status = 'expired';
    note = hasCoverage
      ? `Part of this range predates the ${BEHAVIORAL_RETENTION_DAYS}-day behavioral retention window; days without retained data are shown as unavailable.`
      : `This range lies outside the ${BEHAVIORAL_RETENTION_DAYS}-day behavioral retention window; behavioral metrics have been purged and are unavailable.`;
  } else if (range.from.getTime() < observedMs) {
    status = 'partial';
    note = `Earliest retained event: ${dhakaDayKey(observedMs)} (Asia/Dhaka); days in this range before it are unavailable. ${continuity}`;
  } else {
    status = 'observed';
    note = `Earliest retained event: ${dhakaDayKey(observedMs)} (Asia/Dhaka); the range sits within the ${BEHAVIORAL_RETENTION_DAYS}-day retention window. ${continuity}`;
  }
  return { ...base, status, observedSince, coveredFrom, coveredTo, note };
};

/** True when any day of the range carries retained behavioral coverage. */
const hasBehavioralCoverage = (coverage: BehavioralCoverage): boolean =>
  coverage.coveredFrom !== null && coverage.coveredTo !== null;

/**
 * A filled bucket whose whole window lies outside the covered window holds
 * no retained data — report it as unavailable (null), never as a zero.
 * Keys are Asia/Dhaka calendar dates (week keys are the Sunday start).
 */
const bucketHasNoCoverage = (
  bucketKey: string,
  coverage: BehavioralCoverage,
  granularity: 'day' | 'week',
): boolean => {
  if (coverage.coveredFrom === null || coverage.coveredTo === null) return true;
  const startMs = new Date(`${bucketKey}T00:00:00+06:00`).getTime();
  const endMs = startMs + (granularity === 'week' ? 7 : 1) * DAY_MS;
  const coveredFromMs = new Date(coverage.coveredFrom).getTime();
  const coveredToMs = new Date(coverage.coveredTo).getTime();
  return endMs <= coveredFromMs || startMs > coveredToMs;
};

// ---- DTOs ------------------------------------------------------------------

export interface AnalyticsBehavioralFlag {
  trackingEnabled: boolean;
  stale: boolean;
  /** Historical coverage of the behavioral store within the range (F-COV). */
  coverage: BehavioralCoverage;
}

export interface ProductInterestPoint {
  day: string;
  impressions: number;
  detailViews: number;
}

export interface ProductPerformanceRow {
  productId: string;
  name: string;
  status: 'active' | 'archived' | 'deleted';
  /** null while tracking is disabled or the behavioral query overran. */
  behavioral: {
    impressions: number;
    detailViews: number;
    cartAdds: number;
    interest: ProductInterestPoint[];
  } | null;
  /** null when the authoritative order scan overran (never a zero-fake). */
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
}

export interface ProductPerformanceResult extends AnalyticsBehavioralFlag {
  items: ProductPerformanceRow[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface FunnelStage {
  key: 'browsing' | 'product_views' | 'cart_adds' | 'checkout_starts' | 'attributed_orders';
  label: string;
  identities: number;
  /** Share of the previous stage; null when the denominator is zero. */
  stepRate: number | null;
}

export interface ConversionFunnelResult extends AnalyticsBehavioralFlag {
  /** null while tracking is disabled or a stage query overran. */
  stages: FunnelStage[] | null;
  overallRate: number | null;
  attributionWindowDays: number;
  /** Store-wide, tracking-independent order facts (no ratio is derived). */
  storeWide: {
    orders: number;
    orderedValuePoisha: number;
    paidValuePoisha: number;
    cancelledOrders: number;
    cancelledValuePoisha: number;
    refundedOrders: number;
    refundedValuePoisha: number;
  };
  /** Values restricted to the orders attributed to funnel identities. */
  attributed:
    | {
        orders: number;
        orderedValuePoisha: number;
        paidValuePoisha: number;
        cancelledOrders: number;
        refundedOrders: number;
        refundedValuePoisha: number;
      }
    | null;
}

export interface TrendBucket {
  bucket: string;
  sessions: number | null;
  events: number | null;
  orders: number;
  unitsOrdered: number;
  orderedValuePoisha: number;
  paidValuePoisha: number;
  cancelledOrders: number;
  refundedValuePoisha: number;
}

export interface TrendsResult extends AnalyticsBehavioralFlag {
  granularity: 'day' | 'week';
  from: Date;
  to: Date;
  preset: string;
  buckets: TrendBucket[];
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
}

export interface TrafficBucket {
  bucket: string;
  sessions: number | null;
  identities: number | null;
  identitiesWithOrder: number | null;
  /** identitiesWithOrder / identities; null on a zero denominator. */
  conversionRate: number | null;
  attributedOrders: number | null;
  storeWideOrders: number;
}

export interface TrafficToOrderResult extends AnalyticsBehavioralFlag {
  from: Date;
  to: Date;
  preset: string;
  buckets: TrafficBucket[];
  totals: {
    sessions: number | null;
    identities: number | null;
    identitiesWithOrder: number | null;
    conversionRate: number | null;
    denominatorZero: boolean;
    attributedOrders: number | null;
    storeWideOrders: number;
  };
}

export interface SearchBucket {
  bucket: string;
  /** null when the day sits outside the retained coverage window (F-COV). */
  searches: number | null;
  uniqueQueries: number | null;
}

export interface SearchAnalyticsResult extends AnalyticsBehavioralFlag {
  from: Date;
  to: Date;
  preset: string;
  /** null while tracking is disabled or the query overran. */
  behavioral: {
    totalSearches: number;
    totalUniqueQueries: number;
    searchers: number;
    repeatSearcherRate: number | null;
    buckets: SearchBucket[];
    zeroResults: { supported: false; count: null; note: string };
    keywordReport: { supported: false; reason: string };
  } | null;
}

// ---- Shared order aggregation ---------------------------------------------

interface OrderProductBucket {
  _id: unknown;
  unitsAll: number;
  valueAll: number;
  unitsCancelled: number;
  valueCancelled: number;
  unitsPaid: number;
  valuePaid: number;
  unitsRefunded: number;
  valueRefunded: number;
  orders: unknown[];
}

const orderProductPipeline = (range: ResolvedRange) => [
  { $match: { createdAt: tsRange(range) } },
  { $unwind: '$items' },
  {
    $group: {
      _id: '$items.product',
      unitsAll: { $sum: '$items.quantity' },
      valueAll: { $sum: '$items.lineTotal' },
      unitsCancelled: {
        $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, '$items.quantity', 0] },
      },
      valueCancelled: {
        $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, '$items.lineTotal', 0] },
      },
      unitsPaid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$items.quantity', 0] } },
      valuePaid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$items.lineTotal', 0] } },
      unitsRefunded: {
        $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$items.quantity', 0] },
      },
      valueRefunded: {
        $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$items.lineTotal', 0] },
      },
      orders: { $addToSet: '$_id' },
    },
  },
  { $limit: GROUP_LIMIT },
];

const orderTotalsPipeline = (range: ResolvedRange) => [
  { $match: { createdAt: tsRange(range) } },
  {
    $group: {
      _id: null,
      orders: { $sum: 1 },
      orderedValue: {
        $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, '$total', 0] },
      },
      paidValue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$total', 0] } },
      cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
      cancelledValue: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, '$total', 0] } },
      refundedOrders: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, 1, 0] } },
      refundedValue: {
        $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$total', 0] },
      },
    },
  },
];

const emptyOrderTotals = () => ({
  orders: 0,
  orderedValuePoisha: 0,
  paidValuePoisha: 0,
  cancelledOrders: 0,
  cancelledValuePoisha: 0,
  refundedOrders: 0,
  refundedValuePoisha: 0,
});

interface OrderTotalsRow {
  orders: number;
  orderedValue: number;
  paidValue: number;
  cancelledOrders: number;
  cancelledValue: number;
  refundedOrders: number;
  refundedValue: number;
}

const toOrderTotals = (row: OrderTotalsRow | undefined) =>
  row
    ? {
        orders: row.orders,
        orderedValuePoisha: row.orderedValue,
        paidValuePoisha: row.paidValue,
        cancelledOrders: row.cancelledOrders,
        cancelledValuePoisha: row.cancelledValue,
        refundedOrders: row.refundedOrders,
        refundedValuePoisha: row.refundedValue,
      }
    : emptyOrderTotals();

// ---- 1. Product performance -----------------------------------------------

export const getProductPerformance = async (
  query: AdminAnalyticsProductsQuery,
): Promise<ProductPerformanceResult> => {
  const range = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };
  const trackingEnabled = env.ACTIVITY_EVENTS_ENABLED;
  const coverage = await buildCoverage(range, trackingEnabled, flag);

  // Behavioral (closed allowlist; skipped entirely while the flag is off or
  // when the range carries no retained behavioral coverage — in both cases
  // unread, not zero: Phase 2B-C decoupling + F-COV conservative semantics).
  let behavioralBuckets:
    | Array<{ _id: unknown; impressions: number; detailViews: number; cartAdds: number }>
    | undefined;
  if (trackingEnabled && hasBehavioralCoverage(coverage)) {
    behavioralBuckets = await settle(
      ActivityEventModel.aggregate([
        {
          $match: {
            ts: tsRange(range),
            type: { $in: ['product.impression', 'product.view', 'cart.add'] },
            productId: { $exists: true },
          },
        },
        {
          $group: {
            _id: '$productId',
            impressions: {
              $sum: { $cond: [{ $eq: ['$type', 'product.impression'] }, 1, 0] },
            },
            detailViews: { $sum: { $cond: [{ $eq: ['$type', 'product.view'] }, 1, 0] } },
            cartAdds: { $sum: { $cond: [{ $eq: ['$type', 'cart.add'] }, 1, 0] } },
          },
        },
        { $limit: GROUP_LIMIT },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
      flag,
    );
  }

  // Authoritative operational rollup per product (always).
  const orderBuckets = await settle<OrderProductBucket[]>(
    OrderModel.aggregate(orderProductPipeline(range)).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  );

  const behavioralById = new Map<string, { impressions: number; detailViews: number; cartAdds: number }>();
  for (const row of behavioralBuckets ?? []) {
    if (row._id == null) continue;
    behavioralById.set(String(row._id), {
      impressions: row.impressions,
      detailViews: row.detailViews,
      cartAdds: row.cartAdds,
    });
  }
  const operationalById = new Map<
    string,
    { ordersCount: number; unitsOrdered: number; unitsCancelled: number; unitsPaid: number; unitsRefunded: number; valueOrderedPoisha: number; valuePaidPoisha: number; valueRefundedPoisha: number }
  >();
  const candidateIds = new Set<string>([...behavioralById.keys()]);
  for (const row of orderBuckets ?? []) {
    if (row._id == null) continue;
    const id = String(row._id);
    candidateIds.add(id);
    operationalById.set(id, {
      ordersCount: row.orders.length,
      unitsOrdered: row.unitsAll - row.unitsCancelled,
      unitsCancelled: row.unitsCancelled,
      unitsPaid: row.unitsPaid,
      unitsRefunded: row.unitsRefunded,
      valueOrderedPoisha: row.valueAll - row.valueCancelled,
      valuePaidPoisha: row.valuePaid,
      valueRefundedPoisha: row.valueRefunded,
    });
  }

  // Product attribution: view BEFORE purchase, same product, same user.
  const attributedById = new Map<string, { units: number; value: number }>();
  if (trackingEnabled && candidateIds.size > 0 && orderBuckets !== undefined) {
    const idList = [...candidateIds]
      .filter((id) => /^[0-9a-fA-F]{24}$/.test(id))
      .map((id) => new Types.ObjectId(id));
    const viewerRows = await settle(
      ActivityEventModel.aggregate([
        {
          $match: {
            ts: tsRange(range),
            type: 'product.view',
            productId: { $in: idList },
            userId: { $exists: true },
          },
        },
        { $group: { _id: { p: '$productId', u: '$userId' }, first: { $min: '$ts' } } },
        { $limit: SCAN_ROW_LIMIT },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
      flag,
    );
    const viewers = new Map<string, Map<string, Date>>();
    for (const row of viewerRows ?? []) {
      const productId = String((row._id as { p: unknown }).p);
      const userId = String((row._id as { u: unknown }).u);
      let byUser = viewers.get(productId);
      if (!byUser) {
        byUser = new Map();
        viewers.set(productId, byUser);
      }
      byUser.set(userId, row.first as Date);
    }
    const attributedOrders = await OrderModel.find({
      createdAt: tsRange(range),
      'items.product': { $in: idList },
    })
      .select({ status: 1, paymentStatus: 1, user: 1, items: 1, createdAt: 1 })
      .limit(SCAN_ROW_LIMIT)
      .maxTimeMS(QUERY_TIME_MS)
      .lean()
      .exec();
    for (const order of attributedOrders) {
      const userKey = order.user.toString();
      for (const item of order.items) {
        const productId = item.product.toString();
        const viewTs = viewers.get(productId)?.get(userKey);
        if (!viewTs || viewTs.getTime() > order.createdAt.getTime()) continue;
        if (order.status === 'cancelled') continue;
        const bucket = attributedById.get(productId) ?? { units: 0, value: 0 };
        bucket.units += item.quantity;
        bucket.value += item.lineTotal;
        attributedById.set(productId, bucket);
      }
    }
  }

  // Product documents + order-snapshot fallbacks for deleted products.
  const ids = [...candidateIds].map((id) => id).slice(0, GROUP_LIMIT * 2);
  const objectIds = ids
    .filter((id) => /^[0-9a-fA-F]{24}$/.test(id))
    .map((id) => new Types.ObjectId(id));
  const productDocs = objectIds.length
    ? await ProductModel.find({ _id: { $in: objectIds } })
        .select({ name: 1, slug: 1, status: 1 })
        .maxTimeMS(QUERY_TIME_MS)
        .lean()
        .exec()
    : [];
  const productById = new Map(productDocs.map((doc) => [doc._id.toString(), doc]));

  const snapshotNames = new Map<string, string>();
  if (orderBuckets !== undefined) {
    const withNames = await OrderModel.find({
      createdAt: tsRange(range),
      'items.product': { $in: ids },
    })
      .select({ items: 1 })
      .limit(SCAN_ROW_LIMIT)
      .maxTimeMS(QUERY_TIME_MS)
      .lean()
      .exec();
    for (const order of withNames) {
      for (const item of order.items) {
        snapshotNames.set(item.product.toString(), item.name);
      }
    }
  }

  // Interest trend for the page that will actually be returned (sorted first
  // on the full candidate set, then sliced, then trend-scoped to the page).
  const ZERO_BEHAVIORAL = { impressions: 0, detailViews: 0, cartAdds: 0, interest: [] as ProductInterestPoint[] };
  const ZERO_OPERATIONAL = {
    ordersCount: 0,
    unitsOrdered: 0,
    unitsCancelled: 0,
    unitsPaid: 0,
    unitsRefunded: 0,
    valueOrderedPoisha: 0,
    valuePaidPoisha: 0,
    valueRefundedPoisha: 0,
  };
  // `null` means "unavailable" (flag off or query overrun); a missing bucket
  // for a real product means a TRUE zero.
  const behavioralAvailable = trackingEnabled && behavioralBuckets !== undefined;
  const sorted = [...candidateIds].map((productId) => {
    const behavioral = behavioralAvailable ? (behavioralById.get(productId) ?? ZERO_BEHAVIORAL) : null;
    const operational =
      orderBuckets !== undefined ? (operationalById.get(productId) ?? ZERO_OPERATIONAL) : null;
    const attributed = attributedById.get(productId);
    const product = productById.get(productId);
    const row: ProductPerformanceRow = {
      productId,
      name:
        product?.name ??
        snapshotNames.get(productId) ??
        `Deleted product …${productId.slice(-6)}`,
      status: product ? (product.status === 'active' ? 'active' : 'archived') : 'deleted',
      behavioral: behavioral ? { ...behavioral, interest: [] } : null,
      operational: operational
        ? {
            ...operational,
            attributedUnits: attributed?.units ?? 0,
            attributedValuePoisha: attributed?.value ?? 0,
          }
        : null,
    };
    return row;
  });

  sorted.sort((a, b) => {
    const aUnits = a.operational?.unitsOrdered ?? -1;
    const bUnits = b.operational?.unitsOrdered ?? -1;
    if (bUnits !== aUnits) return bUnits - aUnits;
    const aViews = a.behavioral?.detailViews ?? -1;
    const bViews = b.behavioral?.detailViews ?? -1;
    if (bViews !== aViews) return bViews - aViews;
    const aImp = a.behavioral?.impressions ?? -1;
    const bImp = b.behavioral?.impressions ?? -1;
    if (bImp !== aImp) return bImp - aImp;
    return a.name.localeCompare(b.name);
  });

  const total = sorted.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);
  const page = Math.min(query.page, Math.max(totalPages, 1));
  const slice = sorted.slice((page - 1) * query.limit, page * query.limit);

  if (behavioralAvailable) {
    const pageIds = slice
      .map((row) => row.productId)
      .filter((id) => /^[0-9a-fA-F]{24}$/.test(id))
      .map((id) => new Types.ObjectId(id));
    const interest = pageIds.length
      ? await settle(
          ActivityEventModel.aggregate([
            {
              $match: {
                ts: tsRange(range),
                type: { $in: ['product.impression', 'product.view'] },
                productId: { $in: pageIds },
              },
            },
            {
              $group: {
                _id: { p: '$productId', d: dayBucketExpr('ts', 'day') },
                impressions: {
                  $sum: { $cond: [{ $eq: ['$type', 'product.impression'] }, 1, 0] },
                },
                detailViews: { $sum: { $cond: [{ $eq: ['$type', 'product.view'] }, 1, 0] } },
              },
            },
            { $limit: SCAN_ROW_LIMIT },
          ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
          flag,
        )
      : [];
    const interestByProduct = new Map<string, ProductInterestPoint[]>();
    for (const row of interest ?? []) {
      const productId = String((row._id as { p: unknown }).p);
      const day = dhakaDayKey((row._id as { d: Date }).d.getTime());
      const list = interestByProduct.get(productId) ?? [];
      list.push({ day, impressions: row.impressions, detailViews: row.detailViews });
      interestByProduct.set(productId, list);
    }
    for (const row of slice) {
      if (row.behavioral) {
        row.behavioral.interest = (interestByProduct.get(row.productId) ?? []).sort((a, b) =>
          a.day.localeCompare(b.day),
        );
      }
    }
  }

  return {
    trackingEnabled,
    stale: flag.stale,
    items: slice,
    coverage,
    page,
    limit: query.limit,
    total,
    totalPages,
  };
};

// ---- 2. Conversion funnel --------------------------------------------------

const identityFirstTs = async (
  match: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<Map<string, { first: Date; orderIds: string[] }>> => {
  const rows = await ActivityEventModel.aggregate([
    { $match: match },
    {
      $group: {
        _id: identityExpr,
        first: { $min: '$ts' },
        ...(extra.orderIds ? { orderIds: { $addToSet: '$orderId' } } : {}),
      },
    },
    { $limit: SCAN_ROW_LIMIT },
  ]).option({ maxTimeMS: QUERY_TIME_MS }).exec();
  const map = new Map<string, { first: Date; orderIds: string[] }>();
  for (const row of rows) {
    const key = String(row._id ?? '');
    if (!key) continue; // identityless events are never attributed
    map.set(key, {
      first: row.first as Date,
      orderIds: (row.orderIds ?? []).filter((value: unknown) => value != null).map(String),
    });
  }
  return map;
};

export const getConversionFunnel = async (
  query: AdminAnalyticsRangeQuery,
): Promise<ConversionFunnelResult> => {
  const range = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };
  const trackingEnabled = env.ACTIVITY_EVENTS_ENABLED;
  const coverage = await buildCoverage(range, trackingEnabled, flag);

  const totalsRow = await settle(
    OrderModel.aggregate(orderTotalsPipeline(range)).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  );
  const storeWide = toOrderTotals((totalsRow as OrderTotalsRow[] | undefined)?.[0]);

  if (!trackingEnabled) {
    return {
      trackingEnabled,
      stale: flag.stale,
      stages: null,
      coverage,
      overallRate: null,
      attributionWindowDays: ATTRIBUTION_WINDOW_DAYS,
      storeWide,
      attributed: null,
    };
  }

  if (!hasBehavioralCoverage(coverage)) {
    // Nothing retained in this range (expired/unknown/no overlap with the
    // retained window): stages are unavailable — zeros here would be
    // fabricated facts. Store-wide order facts stay authoritative (F-COV).
    return {
      trackingEnabled,
      stale: flag.stale,
      stages: null,
      coverage,
      overallRate: null,
      attributionWindowDays: ATTRIBUTION_WINDOW_DAYS,
      storeWide,
      attributed: null,
    };
  }

  const base = { ts: tsRange(range) };
  const browsing = await identityFirstTs({ ...base, type: { $in: [...CLIENT_COMMERCIAL_TYPES] } }).catch(
    (error: unknown) => {
      if (isMaxTimeError(error)) {
        flag.stale = true;
        return new Map<string, { first: Date; orderIds: string[] }>();
      }
      throw error;
    },
  );
  const views = await identityFirstTs({ ...base, type: 'product.view' }).catch(
    (error: unknown) => {
      if (isMaxTimeError(error)) {
        flag.stale = true;
        return new Map<string, { first: Date; orderIds: string[] }>();
      }
      throw error;
    },
  );
  const adds = await identityFirstTs({ ...base, type: 'cart.add' }).catch((error: unknown) => {
    if (isMaxTimeError(error)) {
      flag.stale = true;
      return new Map<string, { first: Date; orderIds: string[] }>();
    }
    throw error;
  });
  const starts = await identityFirstTs({ ...base, type: 'checkout.started' }).catch(
    (error: unknown) => {
      if (isMaxTimeError(error)) {
        flag.stale = true;
        return new Map<string, { first: Date; orderIds: string[] }>();
      }
      throw error;
    },
  );
  const purchases = await identityFirstTs(
    { ...base, type: 'order.purchased' },
    { orderIds: true },
  ).catch((error: unknown) => {
    if (isMaxTimeError(error)) {
      flag.stale = true;
      return new Map<string, { first: Date; orderIds: string[] }>();
    }
    throw error;
  });

  if (flag.stale) {
    // A partial chain would misrepresent progression — report unavailable.
    return {
      trackingEnabled,
      stale: true,
      stages: null,
      coverage,
      overallRate: null,
      attributionWindowDays: ATTRIBUTION_WINDOW_DAYS,
      storeWide,
      attributed: null,
    };
  }

  // Ordered progression with earliest-per-stage timestamps and7-day windows.
  const stage2 = new Set<string>();
  for (const key of browsing.keys()) if (views.has(key)) stage2.add(key);

  const stage3 = new Set<string>();
  for (const key of stage2) {
    const viewTs = views.get(key)!.first.getTime();
    const addTs = adds.get(key)?.first.getTime();
    if (addTs !== undefined && addTs >= viewTs && addTs <= viewTs + ATTRIBUTION_WINDOW_MS) {
      stage3.add(key);
    }
  }

  const stage4 = new Set<string>();
  for (const key of stage3) {
    const addTs = adds.get(key)!.first.getTime();
    const startTs = starts.get(key)?.first.getTime();
    if (startTs !== undefined && startTs >= addTs && startTs <= addTs + ATTRIBUTION_WINDOW_MS) {
      stage4.add(key);
    }
  }

  const stage5 = new Set<string>();
  const attributedOrderIds = new Set<string>();
  for (const key of stage4) {
    const startTs = starts.get(key)!.first.getTime();
    const purchase = purchases.get(key);
    if (
      purchase &&
      purchase.first.getTime() >= startTs &&
      purchase.first.getTime() <= startTs + ATTRIBUTION_WINDOW_MS
    ) {
      stage5.add(key);
      for (const orderId of purchase.orderIds) attributedOrderIds.add(orderId);
    }
  }

  const rate = (numerator: number, denominator: number): number | null =>
    denominator > 0 ? numerator / denominator : null;

  const stages: FunnelStage[] = [
    { key: 'browsing', label: 'Eligible browsing sessions', identities: browsing.size, stepRate: null },
    {
      key: 'product_views',
      label: 'Product-detail views',
      identities: stage2.size,
      stepRate: rate(stage2.size, browsing.size),
    },
    {
      key: 'cart_adds',
      label: 'Successful cart additions',
      identities: stage3.size,
      stepRate: rate(stage3.size, stage2.size),
    },
    {
      key: 'checkout_starts',
      label: 'Checkout starts',
      identities: stage4.size,
      stepRate: rate(stage4.size, stage3.size),
    },
    {
      key: 'attributed_orders',
      label: 'Attributed orders',
      identities: stage5.size,
      stepRate: rate(stage5.size, stage4.size),
    },
  ];

  let attributed: ConversionFunnelResult['attributed'] = null;
  if (attributedOrderIds.size > 0) {
    const orderDocs = await OrderModel.find({ _id: { $in: [...attributedOrderIds] } })
      .select({ status: 1, paymentStatus: 1, total: 1 })
      .limit(SCAN_ROW_LIMIT)
      .maxTimeMS(QUERY_TIME_MS)
      .lean()
      .exec();
    attributed = {
      orders: orderDocs.length,
      orderedValuePoisha: orderDocs
        .filter((doc) => doc.status !== 'cancelled')
        .reduce((sum, doc) => sum + doc.total, 0),
      paidValuePoisha: orderDocs
        .filter((doc) => doc.paymentStatus === 'paid')
        .reduce((sum, doc) => sum + doc.total, 0),
      cancelledOrders: orderDocs.filter((doc) => doc.status === 'cancelled').length,
      refundedOrders: orderDocs.filter((doc) => doc.paymentStatus === 'refunded').length,
      refundedValuePoisha: orderDocs
        .filter((doc) => doc.paymentStatus === 'refunded')
        .reduce((sum, doc) => sum + doc.total, 0),
    };
  }

  return {
    trackingEnabled,
    stale: flag.stale,
    stages,
    coverage,
    overallRate: rate(stage5.size, browsing.size),
    attributionWindowDays: ATTRIBUTION_WINDOW_DAYS,
    storeWide,
    attributed,
  };
};

// ---- 3. Daily / weekly trends ---------------------------------------------

export const getTrends = async (query: AdminAnalyticsTrendsQuery): Promise<TrendsResult> => {
  const range = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };
  const trackingEnabled = env.ACTIVITY_EVENTS_ENABLED;
  const coverage = await buildCoverage(range, trackingEnabled, flag);

  interface OrderBucketRow {
    _id: Date;
    orders: number;
    unitsOrdered: number;
    orderedValue: number;
    paidValue: number;
    cancelledOrders: number;
    refundedValue: number;
  }

  const orderRows = (await settle(
    OrderModel.aggregate([
      { $match: { createdAt: tsRange(range) } },
      {
        $group: {
          _id: dayBucketExpr('createdAt', query.granularity),
          orders: { $sum: 1 },
          unitsOrdered: {
            $sum: {
              $cond: [{ $ne: ['$status', 'cancelled'] }, { $sum: '$items.quantity' }, 0],
            },
          },
          orderedValue: {
            $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, '$total', 0] },
          },
          paidValue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$total', 0] } },
          cancelledOrders: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          refundedValue: {
            $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, '$total', 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 400 },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as OrderBucketRow[] | undefined;

  interface BehaviorBucketRow {
    _id: Date;
    events: number;
    sessions: string[];
  }

  let behaviorRows: BehaviorBucketRow[] | undefined;
  let totalSessions: number | null = null;
  if (trackingEnabled && hasBehavioralCoverage(coverage)) {
    behaviorRows = (await settle(
      ActivityEventModel.aggregate([
        { $match: { ts: tsRange(range), type: { $in: [...CLIENT_COMMERCIAL_TYPES] } } },
        {
          $group: {
            _id: dayBucketExpr('ts', query.granularity),
            events: { $sum: 1 },
            sessions: { $addToSet: '$sessionId' },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 400 },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
      flag,
    )) as BehaviorBucketRow[] | undefined;

    if (behaviorRows !== undefined) {
      const distinctSessions = await ActivityEventModel.aggregate([
        { $match: { ts: tsRange(range), type: { $in: [...CLIENT_COMMERCIAL_TYPES] } } },
        { $group: { _id: '$sessionId' } },
        { $limit: SCAN_ROW_LIMIT },
        { $count: 'sessions' },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec();
      totalSessions = (distinctSessions as Array<{ sessions: number }>)[0]?.sessions ?? 0;
    }
  }

  // Merge on Dhaka bucket keys; fill every bucket in the resolved range so
  // charts render continuous series (bounded by the366-day cap). Weekly
  // granularity steps by WEEK from the week start (Sunday, Asia/Dhaka) so the
  // fill keys match the `$dateTrunc unit:'week'` rows exactly — partial first
  // and last weeks are included, which is what keeps early-range week rows
  // from being dropped (F-W1).
  const bucketKeys: string[] = [];
  if (query.granularity === 'day') {
    for (let t = dhakaDayStartMs(range.from.getTime()); t <= range.to.getTime(); t += DAY_MS) {
      bucketKeys.push(dhakaDayKey(t));
    }
  } else {
    for (
      let t = dhakaWeekStartMs(range.from.getTime());
      t <= range.to.getTime();
      t += 7 * DAY_MS
    ) {
      bucketKeys.push(dhakaDayKey(t));
    }
  }
  if (bucketKeys.length === 0) bucketKeys.push(dhakaDayKey(range.from.getTime()));

  const behaviorByKey = new Map<string, { events: number; sessions: number }>();
  for (const row of behaviorRows ?? []) {
    behaviorByKey.set(dhakaDayKey((row._id as Date).getTime()), {
      events: row.events,
      sessions: row.sessions.filter(Boolean).length,
    });
  }
  const ordersByKey = new Map<string, OrderBucketRow>();
  for (const row of orderRows ?? []) {
    ordersByKey.set(dhakaDayKey((row._id as Date).getTime()), row);
  }

  const behavioralAvailable = trackingEnabled && behaviorRows !== undefined;
  const buckets: TrendBucket[] = bucketKeys.map((key) => {
    const behavior = behaviorByKey.get(key);
    const orders = ordersByKey.get(key);
    const covered = behavioralAvailable && !bucketHasNoCoverage(key, coverage, query.granularity);
    return {
      bucket: key,
      sessions: covered ? (behavior?.sessions ?? 0) : null,
      events: covered ? (behavior?.events ?? 0) : null,
      orders: orders?.orders ?? 0,
      unitsOrdered: orders?.unitsOrdered ?? 0,
      orderedValuePoisha: orders?.orderedValue ?? 0,
      paidValuePoisha: orders?.paidValue ?? 0,
      cancelledOrders: orders?.cancelledOrders ?? 0,
      refundedValuePoisha: orders?.refundedValue ?? 0,
    };
  });

  const totals = buckets.reduce(
    (acc, bucket) => ({
      orders: acc.orders + bucket.orders,
      unitsOrdered: acc.unitsOrdered + bucket.unitsOrdered,
      orderedValuePoisha: acc.orderedValuePoisha + bucket.orderedValuePoisha,
      paidValuePoisha: acc.paidValuePoisha + bucket.paidValuePoisha,
      cancelledOrders: acc.cancelledOrders + bucket.cancelledOrders,
      refundedValuePoisha: acc.refundedValuePoisha + bucket.refundedValuePoisha,
    }),
    {
      orders: 0,
      unitsOrdered: 0,
      orderedValuePoisha: 0,
      paidValuePoisha: 0,
      cancelledOrders: 0,
      refundedValuePoisha: 0,
    },
  );

  const totalEvents = behavioralAvailable
    ? buckets.reduce((sum, bucket) => sum + (bucket.events ?? 0), 0)
    : null;

  return {
    trackingEnabled,
    stale: flag.stale,
    granularity: query.granularity,
    coverage,
    from: range.from,
    to: range.to,
    preset: range.preset,
    buckets,
    totals: {
      sessions: behavioralAvailable ? (totalSessions ?? 0) : null,
      events: totalEvents,
      ...totals,
    },
  };
};

// ---- 4. Traffic-to-order conversion ---------------------------------------

export const getTrafficToOrder = async (
  query: AdminAnalyticsRangeQuery,
): Promise<TrafficToOrderResult> => {
  const range = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };
  const trackingEnabled = env.ACTIVITY_EVENTS_ENABLED;
  const coverage = await buildCoverage(range, trackingEnabled, flag);

  interface IdentityBucketRow {
    _id: { id: string; sid: string; b: Date };
  }
  interface PurchaseBucketRow {
    _id: { uid: string; b: Date };
    orders: string[];
  }
  interface OrderBucketRow {
    _id: Date;
    orders: number;
  }

  let identityRows: IdentityBucketRow[] | undefined;
  let purchaseRows: PurchaseBucketRow[] | undefined;
  if (trackingEnabled && hasBehavioralCoverage(coverage)) {
    identityRows = (await settle(
      ActivityEventModel.aggregate([
        { $match: { ts: tsRange(range), type: { $in: [...CLIENT_COMMERCIAL_TYPES] } } },
        {
          $group: {
            _id: { id: identityExpr, sid: '$sessionId', b: dayBucketExpr('ts', 'day') },
          },
        },
        { $limit: SCAN_ROW_LIMIT },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
      flag,
    )) as IdentityBucketRow[] | undefined;

    purchaseRows = (await settle(
      ActivityEventModel.aggregate([
        { $match: { ts: tsRange(range), type: 'order.purchased', userId: { $exists: true } } },
        {
          $group: {
            _id: { uid: { $concat: ['u:', { $toString: '$userId' }] }, b: dayBucketExpr('ts', 'day') },
            orders: { $addToSet: '$orderId' },
          },
        },
        { $limit: SCAN_ROW_LIMIT },
      ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
      flag,
    )) as PurchaseBucketRow[] | undefined;
  }

  const orderRows = (await settle(
    OrderModel.aggregate([
      { $match: { createdAt: tsRange(range) } },
      { $group: { _id: dayBucketExpr('createdAt', 'day'), orders: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $limit: 400 },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as OrderBucketRow[] | undefined;

  const behavioralAvailable = trackingEnabled && identityRows !== undefined && purchaseRows !== undefined;

  // Buckets: every Dhaka day in range.
  const bucketKeys: string[] = [];
  for (let t = dhakaDayStartMs(range.from.getTime()); t <= range.to.getTime(); t += DAY_MS) {
    bucketKeys.push(dhakaDayKey(t));
  }
  if (bucketKeys.length === 0) bucketKeys.push(dhakaDayKey(range.from.getTime()));

  interface BucketAccum {
    identities: Set<string>;
    sessions: Set<string>;
    identitiesWithOrder: Set<string>;
    attributedOrders: number;
  }
  const accum = new Map<string, BucketAccum>();
  const globalIdentities = new Set<string>();
  const globalSessions = new Set<string>();
  const globalWithOrder = new Set<string>();

  if (behavioralAvailable) {
    for (const row of identityRows ?? []) {
      const key = String(row._id?.id ?? '');
      const sid = String(row._id?.sid ?? '');
      const bucket = dhakaDayKey((row._id?.b as Date).getTime());
      if (!key) continue;
      globalIdentities.add(key);
      if (sid) globalSessions.add(sid);
      let acc = accum.get(bucket);
      if (!acc) {
        acc = { identities: new Set(), sessions: new Set(), identitiesWithOrder: new Set(), attributedOrders: 0 };
        accum.set(bucket, acc);
      }
      acc.identities.add(key);
      if (sid) acc.sessions.add(sid);
    }
    for (const row of purchaseRows ?? []) {
      const uidKey = String(row._id?.uid ?? '');
      const bucket = dhakaDayKey((row._id?.b as Date).getTime());
      if (!uidKey || !globalIdentities.has(uidKey)) continue; // consented-linked only
      const orderCount = (row.orders ?? []).filter(Boolean).length;
      globalWithOrder.add(uidKey);
      let acc = accum.get(bucket);
      if (!acc) {
        acc = { identities: new Set(), sessions: new Set(), identitiesWithOrder: new Set(), attributedOrders: 0 };
        accum.set(bucket, acc);
      }
      acc.attributedOrders += orderCount;
      acc.identitiesWithOrder.add(uidKey);
    }
  }

  const storeWideByKey = new Map<string, number>();
  for (const row of orderRows ?? []) {
    storeWideByKey.set(dhakaDayKey((row._id as Date).getTime()), row.orders);
  }

  const rate = (numerator: number, denominator: number): number | null =>
    denominator > 0 ? numerator / denominator : null;

  const buckets: TrafficBucket[] = bucketKeys.map((key) => {
    const acc = accum.get(key);
    const covered = behavioralAvailable && !bucketHasNoCoverage(key, coverage, 'day');
    return {
      bucket: key,
      sessions: covered ? (acc?.sessions.size ?? 0) : null,
      identities: covered ? (acc?.identities.size ?? 0) : null,
      identitiesWithOrder: covered ? (acc?.identitiesWithOrder.size ?? 0) : null,
      conversionRate: covered
        ? rate(acc?.identitiesWithOrder.size ?? 0, acc?.identities.size ?? 0)
        : null,
      attributedOrders: covered ? (acc?.attributedOrders ?? 0) : null,
      storeWideOrders: storeWideByKey.get(key) ?? 0,
    };
  });

  const sumAttributedOrders = buckets.reduce((sum, bucket) => sum + (bucket.attributedOrders ?? 0), 0);
  const sumStoreWideOrders = buckets.reduce((sum, bucket) => sum + bucket.storeWideOrders, 0);

  // F-TR1: TOTALS are RANGE-DISTINCT (one count per identity/session over the
  // whole window), never the sum of daily distincts — a browser active on N
  // days counts once. The numerator (identitiesWithOrder) is built from the
  // same eligible population (purchase identities filtered by membership in
  // globalIdentities), so conversionRate is population-consistent.
  const totals: TrafficToOrderResult['totals'] = behavioralAvailable
    ? {
        sessions: globalSessions.size,
        identities: globalIdentities.size,
        identitiesWithOrder: globalWithOrder.size,
        attributedOrders: sumAttributedOrders,
        storeWideOrders: sumStoreWideOrders,
        conversionRate: rate(globalWithOrder.size, globalIdentities.size),
        denominatorZero: globalIdentities.size === 0,
      }
    : {
        sessions: null,
        identities: null,
        identitiesWithOrder: null,
        attributedOrders: null,
        storeWideOrders: sumStoreWideOrders,
        conversionRate: null,
        denominatorZero: true,
      };

  return {
    trackingEnabled,
    stale: flag.stale,
    from: range.from,
    to: range.to,
    preset: range.preset,
    buckets,
    totals,
    coverage,
  };
};

// ---- 5. Search analytics ---------------------------------------------------

export const getSearchAnalytics = async (
  query: AdminAnalyticsRangeQuery,
): Promise<SearchAnalyticsResult> => {
  const range = resolveAnalyticsRange(query);
  const flag: StaleFlag = { stale: false };
  const trackingEnabled = env.ACTIVITY_EVENTS_ENABLED;
  const coverage = await buildCoverage(range, trackingEnabled, flag);

  if (!trackingEnabled) {
    return {
      trackingEnabled,
      stale: false,
      from: range.from,
      coverage,
      to: range.to,
      preset: range.preset,
      behavioral: null,
    };
  }

  if (!hasBehavioralCoverage(coverage)) {
    // Nothing retained in range (expired/unknown/no overlap): search
    // metrics are unavailable — zeros would fabricate activity facts.
    return {
      trackingEnabled,
      stale: flag.stale,
      from: range.from,
      coverage,
      to: range.to,
      preset: range.preset,
      behavioral: null,
    };
  }

  interface SearchBucketRow {
    _id: Date;
    searches: number;
    uniqueQueries: string[];
  }
  const bucketRows = (await settle(
    ActivityEventModel.aggregate([
      { $match: { ts: tsRange(range), type: 'search.performed' } },
      {
        $group: {
          _id: dayBucketExpr('ts', 'day'),
          searches: { $sum: 1 },
          uniqueQueries: { $addToSet: '$query' },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 400 },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as SearchBucketRow[] | undefined;

  interface SearcherRow {
    _id: unknown;
    searches: number;
  }
  const searcherRows = (await settle(
    ActivityEventModel.aggregate([
      { $match: { ts: tsRange(range), type: 'search.performed' } },
      { $group: { _id: identityExpr, searches: { $sum: 1 } } },
      { $limit: SCAN_ROW_LIMIT },
    ]).option({ maxTimeMS: QUERY_TIME_MS }).exec(),
    flag,
  )) as SearcherRow[] | undefined;

  if (bucketRows === undefined || searcherRows === undefined) {
    return {
      trackingEnabled,
      stale: true,
      from: range.from,
      coverage,
      to: range.to,
      preset: range.preset,
      behavioral: null,
    };
  }

  const globalQueries = new Set<string>();
  let totalSearches = 0;
  for (const row of bucketRows) {
    totalSearches += row.searches;
    for (const queryTerm of row.uniqueQueries) {
      if (typeof queryTerm === 'string') globalQueries.add(queryTerm);
    }
  }
  const searchers = searcherRows.filter((row) => row._id != null && String(row._id) !== '').length;
  const repeatSearchers = searcherRows.filter(
    (row) => row._id != null && String(row._id) !== '' && row.searches >= 2,
  ).length;

  const bucketKeys: string[] = [];
  for (let t = dhakaDayStartMs(range.from.getTime()); t <= range.to.getTime(); t += DAY_MS) {
    bucketKeys.push(dhakaDayKey(t));
  }
  if (bucketKeys.length === 0) bucketKeys.push(dhakaDayKey(range.from.getTime()));
  const byKey = new Map<string, SearchBucketRow>();
  for (const row of bucketRows) byKey.set(dhakaDayKey((row._id as Date).getTime()), row);

  return {
    trackingEnabled,
    stale: flag.stale,
    from: range.from,
    to: range.to,
    preset: range.preset,
    behavioral: {
      totalSearches,
      totalUniqueQueries: globalQueries.size,
      searchers,
      repeatSearcherRate: searchers > 0 ? repeatSearchers / searchers : null,
      buckets: bucketKeys.map((key) => {
        const row = byKey.get(key);
        const covered = !bucketHasNoCoverage(key, coverage, 'day');
        return {
          bucket: key,
          searches: covered ? (row?.searches ?? 0) : null,
          uniqueQueries: covered
            ? row
              ? row.uniqueQueries.filter((value) => typeof value === 'string').length
              : 0
            : null,
        };
      }),
      zeroResults: {
        supported: false,
        count: null,
        note: 'search.performed does not capture result counts; zero-result reporting is deferred',
      },
      keywordReport: {
        supported: false,
        reason:
          'raw search terms are stored only for analytics of the searcher and are never exposed in reports',
      },
    },
    coverage,
  };
};
