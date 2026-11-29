import { EmptyState } from '@/components/ui/EmptyState';
import { Notice } from '@/components/ui/Notice';
import { formatBucketLabel, formatRate, scaleBar } from '@/lib/utils/analytics-format';
import { formatPoisha } from '@/lib/utils/money';
import type { CartAbandonmentResult, CustomerSegmentsResult } from '@/lib/types/admin';

/**
 * Phase 3D — Customer Insights sections for the Business Growth Analytics
 * page. Both sections are **operational** (server carts + authoritative
 * orders): they never depend on behavioral consent/coverage and stay
 * available while tracking is disabled. Conventions follow Phase 3C:
 * em dash for unavailable, honest captions for estimates vs revenue, and
 * explicit guest/recovery/historical limitations in muted notes.
 */

function InsightCard({
  label,
  value,
  caption,
}: {
  label: string;
  value: string;
  caption?: string;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold tracking-tight text-ink tabular-nums">{value}</p>
      {caption ? <p className="mt-1 text-xs text-muted">{caption}</p> : null}
    </div>
  );
}

function BarRows({
  rows,
  label,
}: {
  rows: Array<{ key: string; value: number; caption?: string }>;
  label: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <div className="space-y-2" role="list" aria-label={label}>
      {rows.map((row) => (
        <div key={row.key} role="listitem" className="flex items-center gap-3 text-sm">
          <span className="w-24 shrink-0 text-muted">{row.key}</span>
          <div className="h-3 flex-1 overflow-hidden rounded-full bg-tile" aria-hidden="true">
            <div
              className="h-3 rounded-full bg-accent"
              style={{ height: `${scaleBar(row.value, max, 12)}px` }}
            />
          </div>
          <span className="w-16 shrink-0 text-right tabular-nums text-ink">{row.value}</span>
          {row.caption ? (
            <span className="hidden w-40 shrink-0 text-xs text-muted sm:block">{row.caption}</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function SplitBar({
  leftLabel,
  rightLabel,
  left,
  right,
  leftRate,
  rightRate,
}: {
  leftLabel: string;
  rightLabel: string;
  left: number;
  right: number;
  leftRate: number | null;
  rightRate: number | null;
}) {
  const total = left + right;
  const leftPct = total > 0 ? (left / total) * 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex h-3 overflow-hidden rounded-full bg-tile" aria-hidden="true">
        <div className="h-3 bg-accent" style={{ width: `${leftPct}%` }} />
        <div className="h-3 bg-line" style={{ width: `${100 - leftPct}%` }} />
      </div>
      <div className="flex justify-between gap-3 text-xs">
        <span className="text-ink">
          {leftLabel}: <span className="tabular-nums">{left}</span>{' '}
          <span className="text-muted">({formatRate(leftRate)})</span>
        </span>
        <span className="text-ink">
          {rightLabel}: <span className="tabular-nums">{right}</span>{' '}
          <span className="text-muted">({formatRate(rightRate)})</span>
        </span>
      </div>
      {total === 0 ? (
        <p className="text-xs text-muted">No qualifying purchases in this range — rates unavailable.</p>
      ) : null}
    </div>
  );
}

const STATUS_CHIP: Record<string, string> = {
  active: 'bg-success/10 text-success',
  draft: 'bg-tile text-muted',
  archived: 'bg-tile text-muted',
  unavailable: 'bg-danger/10 text-danger',
};

export function CartAbandonmentSection({ data }: { data: CartAbandonmentResult }) {
  const current = data.current;

  return (
    <section aria-labelledby="insights-cart-heading" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="insights-cart-heading" className="text-lg font-semibold text-ink">
          Cart abandonment
        </h2>
        <p className="text-xs text-muted">
          Current server-cart snapshot · {data.inactivityHours}-hour inactivity · not date-ranged
        </p>
      </div>

      {current === null ? (
        <Notice tone="info">
          The cart snapshot is unavailable — the bounded scan exceeded its query budget. This is
          not a zero; retry shortly.
        </Notice>
      ) : (
        <>
          <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <InsightCard
              label="Nonempty eligible carts"
              value={String(current.nonemptyCarts)}
              caption="logged-in server carts, no active checkout"
            />
            <InsightCard
              label={`Abandoned (${data.inactivityHours}h+)`}
              value={String(current.abandonedCarts)}
              caption="idle past threshold; empty carts excluded"
            />
            <InsightCard label="Abandoned items" value={String(current.abandonedItems)} />
            <InsightCard
              label="Est. abandoned value"
              value={formatPoisha(current.estimatedAbandonedValuePoisha)}
              caption="estimate at current prices — not guaranteed lost revenue"
            />
          </div>

          <div className="rounded-2xl border border-line bg-surface p-4">
            <h3 className="mb-3 text-sm font-medium text-ink">Inactivity age distribution</h3>
            <BarRows
              label="Abandoned carts by age"
              rows={data.ageBuckets.map((bucket) => ({
                key: bucket.bucket,
                value: bucket.carts,
                caption: `${bucket.items} item${bucket.items === 1 ? '' : 's'}`,
              }))}
            />
          </div>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            {data.products.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  title="No abandoned cart interest"
                  description="No priceable product references in abandoned carts right now."
                />
              </div>
            ) : (
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">
                  Products referenced by abandoned carts with estimated value at current prices.
                </caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-3 font-medium">Product</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Carts</th>
                    <th scope="col" className="px-4 py-3 font-medium">Items</th>
                    <th scope="col" className="px-4 py-3 font-medium">Est. value</th>
                  </tr>
                </thead>
                <tbody>
                  {data.products.map((row) => (
                    <tr key={row.productId} className="border-b border-line last:border-0">
                      <td className="px-4 py-3 font-medium text-ink">
                        {row.name ?? (
                          <span className="text-muted">Unavailable product …{row.productId.slice(-6)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_CHIP[row.status] ?? 'bg-tile text-muted'}`}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 tabular-nums">{row.carts}</td>
                      <td className="px-4 py-3 tabular-nums">{row.quantity}</td>
                      <td className="px-4 py-3 tabular-nums">{formatPoisha(row.estimatedValuePoisha)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {data.unpricedItems.invalidVariants > 0 || data.unpricedItems.unavailableProducts > 0 ? (
            <p className="text-xs text-muted">
              Excluded from the estimate:{' '}
              {data.unpricedItems.invalidVariants} invalid variant reference
              {data.unpricedItems.invalidVariants === 1 ? '' : 's'},{' '}
              {data.unpricedItems.unavailableProducts} unavailable product
              {data.unpricedItems.unavailableProducts === 1 ? '' : 's'} without a price.
            </p>
          ) : null}
          {data.truncated ? (
            <p className="text-xs text-muted">
              The bounded scan hit its row limit — counts above are a lower bound.
            </p>
          ) : null}
        </>
      )}

      <div className="space-y-1 text-xs text-muted">
        <p>{data.recovery.note}</p>
        <p>{data.historicalTrends.note}</p>
        <p>{data.guestCarts.note}</p>
      </div>
    </section>
  );
}

export function CustomerSegmentsSection({ data }: { data: CustomerSegmentsResult }) {
  const rangeLabel = `${formatBucketLabel(data.from.slice(0, 10))} – ${formatBucketLabel(data.to.slice(0, 10))}`;
  const noCohort = data.purchasingCustomers === 0;

  return (
    <section aria-labelledby="insights-segments-heading" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="insights-segments-heading" className="text-lg font-semibold text-ink">
          Customer segmentation
        </h2>
        <p className="text-xs text-muted">
          Authoritative order history · {rangeLabel} · operational (consent-free)
        </p>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <InsightCard
          label="Purchasing customers"
          value={String(data.purchasingCustomers)}
          caption="≥1 qualifying order in range"
        />
        <InsightCard label="Period orders" value={String(data.periodOrders)} caption="cancelled excluded" />
        <InsightCard
          label="Recorded order value"
          value={formatPoisha(data.periodRecordedValuePoisha)}
          caption="order totals in range — not revenue"
        />
        <InsightCard
          label="Collected revenue"
          value={formatPoisha(data.periodCollectedRevenuePoisha)}
          caption="payment status paid only"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <h3 className="mb-3 text-sm font-medium text-ink">New vs returning (in range)</h3>
          <SplitBar
            leftLabel="New"
            rightLabel="Returning"
            left={data.newCustomers}
            right={data.returningCustomers}
            leftRate={data.newCustomerRate}
            rightRate={data.returningCustomerRate}
          />
          <p className="mt-2 text-xs text-muted">
            New = first-ever qualifying purchase falls inside the range (looked up beyond the range).
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <h3 className="mb-3 text-sm font-medium text-ink">One-time vs repeat (lifetime)</h3>
          <SplitBar
            leftLabel="One-time"
            rightLabel="Repeat"
            left={data.oneTimePurchasers}
            right={data.repeatPurchasers}
            leftRate={data.oneTimeRate}
            rightRate={data.repeatPurchaseRate}
          />
          <p className="mt-2 text-xs text-muted">
            Lifetime qualifying orders: exactly1 vs2+.
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <h3 className="mb-3 text-sm font-medium text-ink">Active vs inactive (lifetime)</h3>
          <SplitBar
            leftLabel="Active in range"
            rightLabel="Inactive"
            left={data.activeInRange}
            right={data.inactiveCustomers}
            leftRate={noCohort ? null : data.activeInRange / Math.max(1, data.lifetimePurchasers)}
            rightRate={data.inactiveRate}
          />
          <p className="mt-2 text-xs text-muted">
            Of {data.lifetimePurchasers} lifetime purchaser
            {data.lifetimePurchasers === 1 ? '' : 's'}.
          </p>
        </div>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <InsightCard
          label="Avg orders / purchasing customer"
          value={data.avgOrdersPerCustomer !== null ? data.avgOrdersPerCustomer.toFixed(2) : '—'}
          caption="period orders ÷ cohort"
        />
        <InsightCard
          label="Repeat purchase rate"
          value={formatRate(data.repeatPurchaseRate)}
          caption="lifetime2+ ÷ cohort"
        />
        <InsightCard
          label="Cohort lifetime recorded value"
          value={formatPoisha(data.cohortLifetimeRecordedValuePoisha)}
          caption="all-time order totals of in-range buyers — not revenue"
        />
      </div>

      <div className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="mb-3 text-sm font-medium text-ink">Purchase recency (as of range end)</h3>
        <BarRows
          label="Cohort customers by days since last qualifying order"
          rows={data.recencyBuckets.map((bucket) => ({
            key: bucket.bucket,
            value: bucket.customers,
          }))}
        />
      </div>

      {noCohort ? (
        <p className="text-xs text-muted">
          No qualifying purchases in this range — zeros above are observed counts, not unavailable
          data (rates stay em dash on a zero denominator).
        </p>
      ) : null}
    </section>
  );
}
