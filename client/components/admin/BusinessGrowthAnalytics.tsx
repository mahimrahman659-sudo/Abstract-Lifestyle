'use client';

import { useEffect, useState } from 'react';
import { adminApi } from '@/lib/api/admin';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Notice } from '@/components/ui/Notice';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatPoisha } from '@/lib/utils/money';
import {
  ANALYTICS_PRESET_OPTIONS,
  coverageIsNotice,
  coverageNote,
  formatBucketLabel,
  formatRate,
  scaleBar,
} from '@/lib/utils/analytics-format';
import type {
  AnalyticsPreset,
  BehavioralCoverage,
  CartAbandonmentResult,
  ConversionFunnelResult,
  CustomerSegmentsResult,
  ProductPerformanceResult,
  SearchAnalyticsResult,
  TrendsResult,
  TrafficToOrderResult,
} from '@/lib/types/admin';
import { CartAbandonmentSection, CustomerSegmentsSection } from './CustomerInsights';

/**
 * `/admin/analytics` — Business Growth Analytics (Phase 3C).
 *
 * Two strictly separated data domains:
 * - BEHAVIORAL metrics come from consented client events (presence
 *   heartbeats are excluded server-side) and show as "—" whenever tracking
 *   is disabled — never a fabricated zero;
 * - OPERATIONAL metrics (orders, revenue, units, refunds) are store-wide
 *   facts from order records and stay available regardless of tracking.
 *
 * No mock figures: every number is rendered from the API response, and
 * unavailable states are explicit.
 */

type RangeSelection =
  | { kind: 'preset'; preset: AnalyticsPreset }
  | { kind: 'custom'; from: string; to: string };

interface AnalyticsBundle {
  products: ProductPerformanceResult;
  funnel: ConversionFunnelResult;
  trends: TrendsResult;
  traffic: TrafficToOrderResult;
  search: SearchAnalyticsResult;
  insights: {
    cart: CartAbandonmentResult;
    segments: CustomerSegmentsResult;
  };
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: AnalyticsBundle };

const toRangeParams = (selection: RangeSelection): { preset?: AnalyticsPreset; from?: string; to?: string } =>
  selection.kind === 'preset'
    ? { preset: selection.preset }
    : { from: selection.from, to: selection.to };

const rangeKeyOf = (selection: RangeSelection): string =>
  selection.kind === 'preset'
    ? `preset=${selection.preset}`
    : `from=${selection.from}&to=${selection.to}`;

function StatCard({ label, value, caption }: { label: string; value: string; caption?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tracking-tight text-ink tabular-nums">{value}</p>
      {caption ? <p className="mt-1 text-xs text-muted">{caption}</p> : null}
    </div>
  );
}

function TrendBars({
  buckets,
  behavioral,
  granularity = 'day',
}: {
  buckets: TrendsResult['buckets'];
  behavioral: boolean;
  granularity?: 'day' | 'week';
}) {
  const maxEvents = Math.max(1, ...buckets.map((bucket) => bucket.events ?? 0));
  const maxOrders = Math.max(1, ...buckets.map((bucket) => bucket.orders));
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 8));
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface p-4">
      <div className="flex h-32 min-w-full items-end gap-[3px]" aria-hidden="true">
        {buckets.map((bucket) => (
          <div
            key={bucket.bucket}
            className="flex min-w-[10px] flex-1 items-end justify-center gap-[2px]"
            title={`${formatBucketLabel(bucket.bucket, granularity)}: ${
              behavioral && bucket.events !== null ? `${bucket.events} events` : 'events n/a'
            }, ${bucket.orders} orders, ${formatPoisha(bucket.orderedValuePoisha)} ordered`}
          >
            {behavioral && bucket.events !== null ? (
              <div
                className="w-1/2 rounded-t bg-accent"
                style={{ height: `${scaleBar(bucket.events, maxEvents, 112)}px` }}
              />
            ) : null}
            <div
              className="w-1/2 rounded-t bg-line"
              style={{ height: `${scaleBar(bucket.orders, maxOrders, 112)}px` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex min-w-full gap-[3px]" aria-hidden="true">
        {buckets.map((bucket, index) => (
          <div key={bucket.bucket} className="min-w-[10px] flex-1 text-center text-[9px] text-muted">
            {index % labelEvery === 0 ? formatBucketLabel(bucket.bucket, granularity) : ''}
          </div>
        ))}
      </div>
      <p className="sr-only">
        Trend summary: {buckets.length} buckets.{' '}
        {behavioral
          ? `Peak events ${maxEvents}.`
          : 'Behavioral series unavailable while tracking is disabled.'}{' '}
        Peak orders {maxOrders}.
      </p>
    </div>
  );
}

/**
 * One coverage line for the shared behavioral store: an informational Notice
 * when data is missing/expired/partial, a muted line when the range is fully
 * covered, nothing while tracking is off (F-COV).
 */
function CoverageLine({ coverage }: { coverage: BehavioralCoverage }) {
  const note = coverageNote(coverage);
  if (note === null) return null;
  if (coverageIsNotice(coverage.status)) {
    return <Notice tone="info">{note}</Notice>;
  }
  return <p className="text-xs text-muted">{note}</p>;
}

function FunnelPanel({ funnel }: { funnel: ConversionFunnelResult }) {
  if (funnel.stages === null) {
    return (
      <Notice tone="info">
        {funnel.coverage.status === 'unavailable'
          ? 'The conversion funnel is unavailable while optional analytics tracking is disabled. Store-wide order facts below remain accurate.'
          : `The conversion funnel is unavailable for this range. ${funnel.coverage.note} Store-wide order facts below remain accurate.`}
      </Notice>
    );
  }
  const maxIdentities = Math.max(1, ...funnel.stages.map((stage) => stage.identities));
  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
        {funnel.stages.map((stage, index) => (
          <div key={stage.key} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-ink">
                {index + 1}. {stage.label}
              </span>
              <span className="tabular-nums text-muted">
                {stage.identities}{' '}
                {stage.stepRate !== null ? (
                  <span className="text-xs">({formatRate(stage.stepRate)} of previous)</span>
                ) : (
                  <span className="text-xs">(entry)</span>
                )}
              </span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-tile">
              <div
                className="h-3 rounded-full bg-accent"
                style={{ width: `${Math.max(stage.identities > 0 ? 2 : 0, Math.round((stage.identities / maxIdentities) * 100))}%` }}
              />
            </div>
          </div>
        ))}
        <div className="flex items-baseline justify-between border-t border-line pt-3 text-sm">
          <span className="font-medium text-ink">Overall conversion</span>
          <span className="font-semibold tabular-nums text-ink">
            {funnel.overallRate !== null ? formatRate(funnel.overallRate) : '—'}
          </span>
        </div>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Store-wide orders"
          value={String(funnel.storeWide.orders)}
          caption="order records, independent of tracking"
        />
        <StatCard
          label="Ordered value"
          value={formatPoisha(funnel.storeWide.orderedValuePoisha)}
          caption="excludes cancelled orders"
        />
        <StatCard
          label="Paid value"
          value={formatPoisha(funnel.storeWide.paidValuePoisha)}
          caption="paymentStatus = paid"
        />
        <StatCard
          label="Cancelled / refunded"
          value={`${funnel.storeWide.cancelledOrders} / ${formatPoisha(funnel.storeWide.refundedValuePoisha)}`}
          caption="cancelled orders / refunded value"
        />
      </div>

      {funnel.attributed ? (
        <p className="text-xs text-muted">
          Attributed orders in window: {funnel.attributed.orders} (
          {formatPoisha(funnel.attributed.orderedValuePoisha)} ordered,{' '}
          {formatPoisha(funnel.attributed.paidValuePoisha)} paid,{' '}
          {funnel.attributed.cancelledOrders} cancelled,{' '}
          {funnel.attributed.refundedOrders} refunded).
        </p>
      ) : null}

      <p className="text-xs text-muted">
        Progression uses each identity&apos;s earliest event per stage with a{' '}
        {funnel.attributionWindowDays}-day window and never merges anonymous with authenticated
        identities. Store-wide orders are never divided by consented-only traffic; guest sessions
        cannot progress past browsing because server cart and checkout events are user-keyed.
        Presence heartbeats are excluded from every stage.
      </p>
    </div>
  );
}

function ProductTable({ products }: { products: ProductPerformanceResult }) {
  if (products.items.length === 0) {
    return (
      <EmptyState
        title="No products in this range"
        description="No product activity or orders were recorded for the selected dates."
      />
    );
  }
  const behavioralOn = products.trackingEnabled && products.items.some((row) => row.behavioral !== null);
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[860px] text-sm">
          <caption className="sr-only">
            Product performance: interest, cart additions and authoritative order metrics for the
            selected date range.
          </caption>
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th scope="col" className="px-4 py-3 font-medium">Product</th>
              <th scope="col" className="px-4 py-3 font-medium">Impressions</th>
              <th scope="col" className="px-4 py-3 font-medium">Detail views</th>
              <th scope="col" className="px-4 py-3 font-medium">Cart adds</th>
              <th scope="col" className="px-4 py-3 font-medium">Units ordered</th>
              <th scope="col" className="px-4 py-3 font-medium">Attributed units</th>
              <th scope="col" className="px-4 py-3 font-medium">Ordered value</th>
              <th scope="col" className="px-4 py-3 font-medium">Paid value</th>
              <th scope="col" className="px-4 py-3 font-medium">Interest</th>
            </tr>
          </thead>
          <tbody>
            {products.items.map((row) => (
              <tr key={row.productId} className="border-b border-line last:border-0">
                <td className="px-4 py-3">
                  <span className="font-medium text-ink">{row.name}</span>
                  {row.status === 'deleted' ? (
                    <span className="ml-2 rounded bg-tile px-1.5 py-0.5 text-[10px] text-muted">
                      deleted (snapshot)
                    </span>
                  ) : row.status === 'archived' ? (
                    <span className="ml-2 rounded bg-tile px-1.5 py-0.5 text-[10px] text-muted">
                      archived
                    </span>
                  ) : null}
                  <span className="ml-2 text-xs text-muted">…{row.productId.slice(-6)}</span>
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.behavioral ? row.behavioral.impressions : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.behavioral ? row.behavioral.detailViews : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.behavioral ? row.behavioral.cartAdds : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.operational ? row.operational.unitsOrdered : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.operational ? row.operational.attributedUnits : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.operational ? formatPoisha(row.operational.valueOrderedPoisha) : '—'}
                </td>
                <td className="px-4 py-3 tabular-nums">
                  {row.operational ? formatPoisha(row.operational.valuePaidPoisha) : '—'}
                </td>
                <td className="px-4 py-3">
                  {row.behavioral && row.behavioral.interest.length > 0 ? (
                    <span className="flex h-6 items-end gap-[2px]" aria-hidden="true">
                      {(() => {
                        const max = Math.max(
                          1,
                          ...row.behavioral.interest.map(
                            (point) => point.impressions + point.detailViews,
                          ),
                        );
                        return row.behavioral.interest.map((point) => (
                          <span
                            key={point.day}
                            className="w-1.5 rounded-t bg-accent"
                            style={{
                              height: `${scaleBar(point.impressions + point.detailViews, max, 24)}px`,
                            }}
                            title={`${formatBucketLabel(point.day)}: ${point.impressions} impressions, ${point.detailViews} views`}
                          />
                        ));
                      })()}
                    </span>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        {behavioralOn
          ? 'Behavioral columns count consented activity only (rendered impressions, not viewport-visible) and exclude presence heartbeats.'
          : 'Behavioral columns are unavailable while tracking is disabled; order columns remain store-wide facts.'}
      </p>
    </div>
  );
}

function SearchPanel({ search }: { search: SearchAnalyticsResult }) {
  if (search.behavioral === null) {
    return (
      <Notice tone="info">
        {search.coverage.status === 'unavailable'
          ? 'Search analytics are unavailable while optional analytics tracking is disabled.'
          : `Search analytics are unavailable for this range. ${search.coverage.note}`}
      </Notice>
    );
  }
  const data = search.behavioral;
  const maxSearches = Math.max(1, ...data.buckets.map((bucket) => bucket.searches ?? 0));
  const labelEvery = Math.max(1, Math.ceil(data.buckets.length / 8));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Searches" value={String(data.totalSearches)} />
        <StatCard label="Unique queries" value={String(data.totalUniqueQueries)} caption="count only — terms are never reported" />
        <StatCard label="Searchers" value={String(data.searchers)} caption="consented identities" />
        <StatCard
          label="Repeat searchers"
          value={data.repeatSearcherRate !== null ? formatRate(data.repeatSearcherRate) : '—'}
          caption="searched 2+ times"
        />
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface p-4">
        <div className="flex h-24 min-w-full items-end gap-[3px]" aria-hidden="true">
          {data.buckets.map((bucket) =>
            bucket.searches !== null ? (
              <div
                key={bucket.bucket}
                className="min-w-[10px] flex-1 rounded-t bg-accent"
                style={{ height: `${scaleBar(bucket.searches, maxSearches, 96)}px` }}
                title={`${formatBucketLabel(bucket.bucket)}: ${bucket.searches} searches`}
              />
            ) : (
              <div
                key={bucket.bucket}
                className="min-w-[10px] flex-1"
                title={`${formatBucketLabel(bucket.bucket)}: searches n/a (outside retained coverage)`}
              />
            ),
          )}
        </div>
        <div className="mt-1 flex min-w-full gap-[3px]" aria-hidden="true">
          {data.buckets.map((bucket, index) => (
            <div key={bucket.bucket} className="min-w-[10px] flex-1 text-center text-[9px] text-muted">
              {index % labelEvery === 0 ? formatBucketLabel(bucket.bucket) : ''}
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-1 text-xs text-muted">
        <p>{data.zeroResults.note}.</p>
        <p>Popular-keyword reporting is deferred: {data.keywordReport.reason}.</p>
      </div>
    </div>
  );
}

export function BusinessGrowthAnalytics() {
  const [selection, setSelection] = useState<RangeSelection>({ kind: 'preset', preset: '30d' });
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [granularity, setGranularity] = useState<'day' | 'week'>('day');
  const [productPage, setProductPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  const rangeKey = rangeKeyOf(selection);

  useEffect(() => {
    let cancelled = false;
    const range = toRangeParams(selection);
    Promise.all([
      adminApi.getProductPerformance({ ...range, page: productPage, limit: 10 }),
      adminApi.getConversionFunnel(range),
      adminApi.getTrends({ ...range, granularity }),
      adminApi.getTrafficToOrder(range),
      adminApi.getSearchAnalytics(range),
      adminApi.getCartAbandonment(),
      adminApi.getCustomerSegments(range),
    ])
      .then(([products, funnel, trends, traffic, search, cart, segments]) => {
        if (!cancelled) {
          setState({
            status: 'ready',
            data: { products, funnel, trends, traffic, search, insights: { cart, segments } },
          });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            status: 'error',
            message: error instanceof Error ? error.message : 'Could not load analytics.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
    // rangeKey captures selection; productPage/granularity are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, granularity, productPage, reloadKey]);

  const applyPreset = (preset: AnalyticsPreset): void => {
    setState({ status: 'loading' });
    setSelection({ kind: 'preset', preset });
    setShowCustom(false);
    setProductPage(1);
  };

  const applyCustom = (): void => {
    if (!customFrom || !customTo) return;
    setState({ status: 'loading' });
    const from = new Date(`${customFrom}T00:00:00`).toISOString();
    const to = new Date(`${customTo}T23:59:59.999`).toISOString();
    setSelection({ kind: 'custom', from, to });
    setProductPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Business Growth Analytics</h1>
        <p className="text-sm text-muted">Product, funnel, traffic, search and customer insights</p>
      </div>

      {state.status === 'loading' ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-full" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : state.status === 'error' ? (
        <ErrorState
          title="Could not load analytics"
          description={state.message}
          onRetry={() => {
            setState({ status: 'loading' });
            setReloadKey((key) => key + 1);
          }}
        />
      ) : (
        <AnalyticsReady
          data={state.data}
          selection={selection}
          granularity={granularity}
          productPage={productPage}
          showCustom={showCustom}
          customFrom={customFrom}
          customTo={customTo}
          onPreset={applyPreset}
          onToggleCustom={() => setShowCustom((value) => !value)}
          onCustomFrom={setCustomFrom}
          onCustomTo={setCustomTo}
          onApplyCustom={applyCustom}
          onGranularity={(value) => {
            setState({ status: 'loading' });
            setGranularity(value);
          }}
          onProductPage={(page) => {
            setState({ status: 'loading' });
            setProductPage(page);
          }}
        />
      )}
    </div>
  );
}

interface ReadyProps {
  data: AnalyticsBundle;
  selection: RangeSelection;
  granularity: 'day' | 'week';
  productPage: number;
  showCustom: boolean;
  customFrom: string;
  customTo: string;
  onPreset: (preset: AnalyticsPreset) => void;
  onToggleCustom: () => void;
  onCustomFrom: (value: string) => void;
  onCustomTo: (value: string) => void;
  onApplyCustom: () => void;
  onGranularity: (value: 'day' | 'week') => void;
  onProductPage: (page: number) => void;
}

function AnalyticsReady(props: ReadyProps) {
  const { data } = props;
  const { products, funnel, trends, traffic, search, insights } = data;
  const trackingOn = trends.trackingEnabled;
  const stale =
    trends.stale ||
    funnel.stale ||
    traffic.stale ||
    search.stale ||
    products.stale ||
    data.insights.cart.stale ||
    data.insights.segments.stale;

  return (
    <div className="space-y-5">
      {!trackingOn ? (
        <Notice tone="info">
          Optional analytics tracking is off — behavioral metrics (sessions, engagement, funnel,
          traffic conversion, search) are unavailable. Operational metrics below are store-wide
          order facts and stay accurate.
        </Notice>
      ) : null}
      {stale ? (
        <Notice tone="error">
          Data may be stale — a query exceeded its time budget. Showing the last complete result
          available.
        </Notice>
      ) : null}
      <CoverageLine coverage={trends.coverage} />

      {/* Controls */}
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="analytics-preset" className="mb-1 block text-xs text-muted">
            Date range
          </label>
          <select
            id="analytics-preset"
            className="h-10 rounded-full border border-line bg-surface px-4 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            value={props.selection.kind === 'preset' ? props.selection.preset : 'custom'}
            onChange={(event) => {
              const value = event.target.value;
              if (value === 'custom') {
                props.onToggleCustom();
              } else {
                props.onPreset(value as AnalyticsPreset);
              }
            }}
          >
            {ANALYTICS_PRESET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            <option value="custom">Custom range…</option>
          </select>
        </div>

        {props.showCustom || props.selection.kind === 'custom' ? (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="analytics-from" className="mb-1 block text-xs text-muted">
                From
              </label>
              <input
                id="analytics-from"
                type="date"
                value={props.customFrom}
                onChange={(event) => props.onCustomFrom(event.target.value)}
                className="h-10 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <div>
              <label htmlFor="analytics-to" className="mb-1 block text-xs text-muted">
                To
              </label>
              <input
                id="analytics-to"
                type="date"
                value={props.customTo}
                onChange={(event) => props.onCustomTo(event.target.value)}
                className="h-10 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <Button type="button" size="sm" onClick={props.onApplyCustom}>
              Apply custom
            </Button>
          </div>
        ) : null}

        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-muted">Bucket</span>
          <div className="inline-flex rounded-full border border-line p-1">
            {(['day', 'week'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={props.granularity === value}
                onClick={() => props.onGranularity(value)}
                className={`rounded-full px-3 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  props.granularity === value ? 'bg-accent text-white' : 'text-muted hover:text-ink'
                }`}
              >
                {value === 'day' ? 'Daily' : 'Weekly'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Consented sessions"
          value={trends.totals.sessions !== null ? String(trends.totals.sessions) : '—'}
          caption={trackingOn ? 'behavioral, last window' : 'unavailable while tracking is off'}
        />
        <StatCard
          label="Engagement events"
          value={trends.totals.events !== null ? String(trends.totals.events) : '—'}
          caption={trackingOn ? 'excludes presence heartbeats' : 'unavailable while tracking is off'}
        />
        <StatCard label="Orders" value={String(trends.totals.orders)} caption="store-wide order records" />
        <StatCard
          label="Ordered value"
          value={formatPoisha(trends.totals.orderedValuePoisha)}
          caption="excludes cancelled orders"
        />
        <StatCard label="Paid value" value={formatPoisha(trends.totals.paidValuePoisha)} />
        <StatCard label="Cancelled orders" value={String(trends.totals.cancelledOrders)} />
        <StatCard label="Refunded value" value={formatPoisha(trends.totals.refundedValuePoisha)} />
        <StatCard
          label="Traffic conversion"
          value={
            traffic.totals.denominatorZero || traffic.totals.conversionRate === null
              ? '—'
              : formatRate(traffic.totals.conversionRate)
          }
          caption={
            traffic.totals.identities === null
              ? 'behavioral population unavailable — see coverage notice'
              : traffic.totals.denominatorZero
                ? 'no consented traffic in range'
                : 'attributed orders / consented identities'
          }
        />
      </div>

      {/* Trends */}
      <section aria-labelledby="analytics-trends-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="analytics-trends-heading" className="text-lg font-semibold text-ink">
            Activity trends ({props.granularity === 'day' ? 'daily' : 'weekly'}, Asia/Dhaka)
          </h2>
          <p className="text-xs text-muted">
            {formatBucketLabel(trends.buckets[0]?.bucket ?? '', props.granularity)} –{' '}
            {formatBucketLabel(
              trends.buckets[trends.buckets.length - 1]?.bucket ?? '',
              props.granularity,
            )}
          </p>
        </div>
        <TrendBars buckets={trends.buckets} behavioral={trackingOn} granularity={props.granularity} />
        <div className="flex flex-wrap gap-4 text-xs text-muted">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-accent" aria-hidden="true" />
            Engagement events (consented, presence excluded)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-line" aria-hidden="true" />
            Orders (store-wide)
          </span>
        </div>
      </section>

      {/* Conversion funnel */}
      <section aria-labelledby="analytics-funnel-heading" className="space-y-3">
        <h2 id="analytics-funnel-heading" className="text-lg font-semibold text-ink">
          Conversion funnel
        </h2>
        <FunnelPanel funnel={funnel} />
      </section>

      {/* Product performance */}
      <section aria-labelledby="analytics-products-heading" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="analytics-products-heading" className="text-lg font-semibold text-ink">
            Product performance
          </h2>
          <p className="text-xs text-muted">
            {products.total} product{products.total === 1 ? '' : 's'} in range
          </p>
        </div>
        <ProductTable products={products} />
        {products.totalPages > 1 ? (
          <div className="flex justify-end">
            <Pagination
              page={products.page}
              totalPages={products.totalPages}
              onPageChange={props.onProductPage}
            />
          </div>
        ) : null}
      </section>

      {/* Search analytics */}
      <section aria-labelledby="analytics-search-heading" className="space-y-3">
        <h2 id="analytics-search-heading" className="text-lg font-semibold text-ink">
          Search analytics
        </h2>
        <SearchPanel search={search} />
      </section>

      {/* Traffic-to-order detail */}
      <section aria-labelledby="analytics-traffic-heading" className="space-y-3">
        <h2 id="analytics-traffic-heading" className="text-lg font-semibold text-ink">
          Traffic to order
        </h2>
        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Consented sessions"
            value={traffic.totals.sessions !== null ? String(traffic.totals.sessions) : '—'}
          />
          <StatCard
            label="Consented identities"
            value={traffic.totals.identities !== null ? String(traffic.totals.identities) : '—'}
          />
          <StatCard
            label="Attributed orders"
            value={traffic.totals.attributedOrders !== null ? String(traffic.totals.attributedOrders) : '—'}
            caption="consented-linked only"
          />
          <StatCard label="Store-wide orders" value={String(traffic.totals.storeWideOrders)} caption="never divided by consented traffic" />
        </div>
        <TrendBars
          buckets={traffic.buckets.map((bucket) => ({
            bucket: bucket.bucket,
            sessions: bucket.sessions,
            events: bucket.identitiesWithOrder,
            orders: bucket.storeWideOrders,
            unitsOrdered: 0,
            orderedValuePoisha: 0,
            paidValuePoisha: 0,
            cancelledOrders: 0,
            refundedValuePoisha: 0,
          }))}
          behavioral={trackingOn}
        />
        <p className="text-xs text-muted">
          Conversion is attributed identities with an order divided by consented identities in the
          same window (zero denominators render as —). Store-wide orders are reported alongside,
          never as a ratio over consented traffic.
        </p>
      </section>

      {/* Phase 3D — Customer Insights (operational: carts + orders) */}
      <CartAbandonmentSection data={insights.cart} />
      <CustomerSegmentsSection data={insights.segments} />
    </div>
  );
}
