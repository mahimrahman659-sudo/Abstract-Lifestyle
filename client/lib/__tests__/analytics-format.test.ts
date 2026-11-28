import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ANALYTICS_PRESET_OPTIONS,
  coverageIsNotice,
  coverageNote,
  formatBucketLabel,
  formatRate,
  formatStepRate,
  scaleBar,
} from '../utils/analytics-format.ts';
import type { BehavioralCoverage } from '../types/admin.ts';

describe('Phase 3C - analytics formatting helpers', () => {
  it('formatRate renders null/unavailable as an em dash, never NaN or 0%', () => {
    assert.equal(formatRate(null), '—');
    assert.equal(formatRate(Number.NaN), '—');
    assert.equal(formatRate(Number.POSITIVE_INFINITY), '—');
    assert.equal(formatRate(0), '0.0%', 'a real zero is a real zero');
    assert.equal(formatRate(0.25), '25.0%');
    assert.equal(formatRate(1), '100.0%');
  });

  it('formatStepRate guards zero denominators', () => {
    assert.equal(formatStepRate(3, 0), '—', 'zero denominator → unavailable, not Infinity');
    assert.equal(formatStepRate(0, 0), '—');
    assert.equal(formatStepRate(1, 4), '25.0%');
    assert.equal(formatStepRate(0, 4), '0.0%');
  });

  it('scaleBar scales to the visible maximum with a1px floor', () => {
    assert.equal(scaleBar(0, 10, 100), 0, 'zero renders no bar');
    assert.equal(scaleBar(10, 10, 100), 100);
    assert.equal(scaleBar(5, 10, 100), 50);
    assert.equal(scaleBar(1, 1000, 100), 1, 'tiny non-zero values stay visible');
    assert.equal(scaleBar(5, 0, 100), 0, 'zero maximum cannot divide');
  });

  it('formatBucketLabel formats Dhaka day keys without timezone shifting', () => {
    //2026-06-11 is the Dhaka day key; parsing via Date could flip the day.
    assert.equal(formatBucketLabel('2026-06-11'), '11 Jun');
    assert.equal(formatBucketLabel('2026-01-05'), '5 Jan');
    assert.equal(formatBucketLabel('not-a-date'), 'not-a-date', 'passthrough for unknown shapes');
  });

  it('formatBucketLabel renders weekly buckets as week spans, not single days (F-W1)', () => {
    // Sunday-start examples (the keys the server actually emits — D-1 fixed):
    // Same month: start–end.
    assert.equal(formatBucketLabel('2026-06-14', 'week'), '14–20 Jun');
    // Cross-month span (2026-11-29 is the Sunday; the report example now cites it).
    assert.equal(formatBucketLabel('2026-11-29', 'week'), '29 Nov – 5 Dec');
    // Cross-year span carries both years (2026-12-27 is the Sunday).
    assert.equal(formatBucketLabel('2026-12-27', 'week'), '27 Dec 2026 – 2 Jan 2027');
    // Formatting itself accepts any day key (the server only emits Sundays):
    assert.equal(formatBucketLabel('2026-11-30', 'week'), '30 Nov – 6 Dec');
    // Day granularity is unchanged.
    assert.equal(formatBucketLabel('2026-06-14', 'day'), '14 Jun');
    assert.equal(formatBucketLabel('2026-06-14'), '14 Jun', 'default granularity is day');
    // Unknown shapes pass through in both modes.
    assert.equal(formatBucketLabel('not-a-date', 'week'), 'not-a-date');
  });

  it('coverageNote/coverageIsNotice keep coverage honesty explicit (F-COV)', () => {
    const base = {
      retentionDays: 90,
      rangeFrom: '2026-06-01T00:00:00.000Z',
      rangeTo: '2026-06-30T00:00:00.000Z',
    };
    const coverage = (status: BehavioralCoverage['status'], note: string): BehavioralCoverage => ({
      ...base,
      status,
      observedSince: null,
      coveredFrom: null,
      coveredTo: null,
      note,
    });

    // Tracking off: no duplicate notice — the dashboard already shows it.
    assert.equal(coverageNote(coverage('unavailable', 'tracking off')), null);
    assert.equal(coverageIsNotice('unavailable'), false);

    // Observed: muted supporting text, not a warning.
    assert.equal(coverageNote(coverage('observed', 'covers full range')), 'covers full range');
    assert.equal(coverageIsNotice('observed'), false);

    // Missing / expired / partial: rendered as a visible notice.
    for (const status of ['unknown', 'expired', 'partial'] as const) {
      const text = coverageNote(coverage(status, `note for ${status}`));
      assert.equal(text, `note for ${status}`);
      assert.equal(coverageIsNotice(status), true, `${status} must be surfaced`);
    }
  });

  it('preset options cover the server contract', () => {
    const values = ANALYTICS_PRESET_OPTIONS.map((option) => option.value);
    assert.deepEqual(values, [
      'today',
      '7d',
      '30d',
      '90d',
      'this_week',
      'last_week',
      'this_month',
    ]);
    for (const option of ANALYTICS_PRESET_OPTIONS) {
      assert.ok(option.label.length > 0);
    }
  });
});
