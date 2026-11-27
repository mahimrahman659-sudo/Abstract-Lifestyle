import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEDUP_WINDOW_MS,
  EventQueue,
  MAX_BATCH,
  REFRESH_DEDUP_WINDOW_MS,
  RecentKeyDeduper,
  classifyDevice,
  isRetryableStatus,
  isTrackedPath,
  type ClientEventInput,
} from '../tracking/tracker-core.ts';

const event = (over: Partial<ClientEventInput> = {}): ClientEventInput => ({
  type: 'page.view',
  path: '/products/linen',
  ...over,
});

describe('Phase 3A — bounded event queue (Task D)', () => {
  it('assigns unique event ids and batches at most 20 (server contract)', () => {
    const queue = new EventQueue();
    for (let i = 0; i < 25; i += 1) {
      const result = queue.push(event());
      assert.equal(result.queued, true);
    }
    assert.equal(queue.size, 25);
    const batch = queue.takeBatch(MAX_BATCH);
    assert.equal(batch.length, 20);
    assert.equal(queue.size, 5);
    const ids = batch.map((item) => item.eventId);
    assert.equal(new Set(ids).size, ids.length, 'every event id is unique');
    assert.ok(ids.every((id) => id.length === 36));
    const second = queue.takeBatch(MAX_BATCH);
    assert.equal(second.length, 5, 'remainder on the next flush');
    assert.equal(queue.size, 0);
  });

  it('bounds the queue and drops the OLDEST on overflow', () => {
    const queue = new EventQueue(5); // small bound for the test
    for (let i = 0; i < 8; i += 1) {
      queue.push(event({ path: `/p/${i}` }));
    }
    assert.equal(queue.size, 5, 'never exceeds the bound');
    const batch = queue.takeBatch(10);
    assert.equal(batch.length, 5);
    assert.equal(batch[0]?.path, '/p/3', 'oldest entries were dropped first');
    assert.equal(batch[4]?.path, '/p/7', 'freshest entry retained');
  });

  it('retries at most once, then drops (controlled retry, no amplification)', () => {
    const queue = new EventQueue();
    queue.push(event());
    queue.push(event());
    const batch = queue.takeBatch(MAX_BATCH);
    assert.equal(batch.length, 2);

    const attempts = new Map<string, number>();
    const requeuedOnce = queue.retry(batch, attempts);
    assert.equal(requeuedOnce, 2, 'first failure re-queues both');
    assert.equal(queue.size, 2, 'preserved at the front');
    assert.equal(queue.takeBatch(MAX_BATCH).length, 2);

    // Second failure for the same events ⇒ dropped entirely.
    const requeuedTwice = queue.retry(batch, attempts);
    assert.equal(requeuedTwice, 0, 'no second retry');
    assert.equal(queue.size, 0);

    // clear() is used on withdrawal — drops everything pending.
    queue.push(event());
    queue.clear();
    assert.equal(queue.size, 0, 'withdrawal clears queued events');
  });
});

describe('Phase 3A — recent-key deduplication (refresh/effect inflation)', () => {
  it('suppresses duplicates inside the window and re-allows after it', () => {
    const deduper = new RecentKeyDeduper(DEDUP_WINDOW_MS, null);
    assert.equal(deduper.shouldEmit('page.view|/cart', 1_000), true);
    assert.equal(deduper.shouldEmit('page.view|/cart', 1_000 + DEDUP_WINDOW_MS - 1), false, 'same window suppressed');
    assert.equal(deduper.shouldEmit('page.view|/cart', 1_000 + DEDUP_WINDOW_MS + 1), true, 'window elapsed ⇒ allowed');
    assert.equal(deduper.shouldEmit('page.view|/other', 1_000), true, 'different key unaffected');
  });

  it('persists view keys across refreshes via injected storage (30s window)', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    // "First page load": emit within the REFRESH window.
    const firstLoad = new RecentKeyDeduper(REFRESH_DEDUP_WINDOW_MS, storage);
    assert.equal(firstLoad.shouldEmit('page.view|/products/x', 10_000), true);
    // "Refresh" (new instance, same storage): suppressed inside the window.
    const refreshed = new RecentKeyDeduper(REFRESH_DEDUP_WINDOW_MS, storage);
    assert.equal(refreshed.shouldEmit('page.view|/products/x', 10_000 + 5_000), false);
    // After the window a refresh counts again.
    const later = new RecentKeyDeduper(REFRESH_DEDUP_WINDOW_MS, storage);
    assert.equal(
      later.shouldEmit('page.view|/products/x', 10_000 + REFRESH_DEDUP_WINDOW_MS + 1),
      true,
    );
  });

  it('survives corrupted storage payloads without throwing', () => {
    const data = new Map<string, string>([['al_recent_emits', '{{{not json']]);
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
    const deduper = new RecentKeyDeduper(2_000, storage);
    assert.equal(deduper.shouldEmit('page.view|/x'), true);
  });
});

describe('Phase 3A — route exclusion and helpers (Task E)', () => {
  it('excludes account, admin, auth and order-history routes', () => {
    for (const path of [
      '/admin',
      '/admin/orders',
      '/account',
      '/account/addresses',
      '/orders',
      '/orders/AL-20261124-ABC2',
      '/login',
      '/register',
    ]) {
      assert.equal(isTrackedPath(path), false, `excluded: ${path}`);
    }
    for (const path of ['/', '/products', '/products/linen-shirt', '/cart', '/checkout', '/about']) {
      assert.equal(isTrackedPath(path), true, `tracked: ${path}`);
    }
    assert.equal(isTrackedPath('products'), false, 'non-absolute paths are ignored');
    assert.equal(isTrackedPath('/adminx'), true, 'prefix must match route boundaries');
  });

  it('classifies devices from coarse signals (enum-only transmission)', () => {
    assert.equal(classifyDevice(375, false), 'mobile');
    assert.equal(classifyDevice(800, false), 'desktop');
    assert.equal(classifyDevice(900, true), 'tablet');
    assert.equal(classifyDevice(1400, true), 'desktop', 'large screens stay desktop');
  });

  it('treats only transient server/network failures as retryable', () => {
    assert.equal(isRetryableStatus(undefined), true, 'network error ⇒ one retry');
    assert.equal(isRetryableStatus(502), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), false, 'fail-closed 503 is terminal');
    assert.equal(isRetryableStatus(429), false, 'rate limits are terminal');
    assert.equal(isRetryableStatus(400), false, 'validation is terminal');
    assert.equal(isRetryableStatus(404), false);
  });
});
