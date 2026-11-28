/**
 * Pure formatting/scaling helpers for the Business Growth Analytics
 * dashboard (Phase 3C). No fetching, no side effects — unit-tested.
 *
 * Honesty rules encoded here:
 * - a null rate (zero denominator or unavailable data) renders as an em dash,
 *   never as "0%" or "NaN";
 * - bar heights scale against the visible maximum with a floor of1px for
 *   non-zero values so tiny series stay visible without lying about scale.
 */

import type { AnalyticsPreset, BehavioralCoverage } from '../types/admin';

/** '—' for null/unavailable; otherwise a one-decimal percentage. */
export const formatRate = (rate: number | null): string => {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `${(rate * 100).toFixed(1)}%`;
};

/** Step conversion from raw counts; null denominator → '—'. */
export const formatStepRate = (numerator: number, denominator: number): string =>
  denominator > 0 ? formatRate(numerator / denominator) : '—';

/** Scales a value to a pixel height (0..maxPx). Non-zero values get ≥1px. */
export const scaleBar = (value: number, max: number, maxPx: number): number => {
  if (!(value > 0) || !(max > 0) || !(maxPx > 0)) return 0;
  return Math.max(1, Math.round((value / max) * maxPx));
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats a bucket key (YYYY-MM-DD in Asia/Dhaka) without Date parsing —
 * parsing would shift the calendar day in negative-offset timezones.
 *
 * Daily: `14 Jun`. Weekly (bucket = week START, a Dhaka Sunday — the only
 * key the server emits): span label of the whole week so a partial week
 * never reads as a single day — `14–20 Jun`, `29 Nov – 5 Dec`,
 * `27 Dec 2026 – 2 Jan 2027`. Week length is fixed at7 days (server fill
 * steps by7 from the Dhaka Sunday start).
 */
export const formatBucketLabel = (bucket: string, granularity: 'day' | 'week' = 'day'): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(bucket);
  if (!match) return bucket;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const monthName = MONTHS[month - 1] ?? match[2];
  if (granularity === 'day') return `${day} ${monthName}`;

  // Week span end = start +6 days, via UTC calendar math (no TZ shifts).
  const end = new Date(Date.UTC(year, month - 1, day + 6));
  const endDay = end.getUTCDate();
  const endMonth = MONTHS[end.getUTCMonth()] ?? match[2];
  const endYear = end.getUTCFullYear();
  if (endYear !== year) return `${day} ${monthName} ${year} – ${endDay} ${endMonth} ${endYear}`;
  if (end.getUTCMonth() + 1 !== month) return `${day} ${monthName} – ${endDay} ${endMonth}`;
  return `${day}–${endDay} ${monthName}`;
};

/**
 * Honest copy for the behavioral coverage of a range.
 * Returns `null` when coverage should NOT be rendered (`unavailable` — the
 * dashboard already shows the tracking-off notice instead of a duplicate).
 * Callers render `unknown`/`expired`/`partial` as a Notice and `observed`
 * as muted supporting text.
 */
export const coverageNote = (coverage: BehavioralCoverage): string | null =>
  coverage.status === 'unavailable' ? null : coverage.note;

/** True when coverage warrants a visible Notice (not just muted text). */
export const coverageIsNotice = (status: BehavioralCoverage['status']): boolean =>
  status === 'unknown' || status === 'expired' || status === 'partial';

export const ANALYTICS_PRESET_OPTIONS: Array<{ value: AnalyticsPreset; label: string }> = [
  { value: 'today', label: 'Today (Dhaka)' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'this_week', label: 'This week' },
  { value: 'last_week', label: 'Last week' },
  { value: 'this_month', label: 'This month' },
];
