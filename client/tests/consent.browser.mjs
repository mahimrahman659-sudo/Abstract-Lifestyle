import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const base = new URL(process.env.CONSENT_TEST_BASE_URL ?? 'http://localhost:3033');
assert.ok(['localhost', '127.0.0.1'].includes(base.hostname), 'Use a local test client only');
assert.ok(process.env.PLAYWRIGHT_MODULE_PATH, 'Set PLAYWRIGHT_MODULE_PATH to an existing installation');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE_PATH);

const PRODUCT_ID = '333333333333333333333333';
const CATEGORY_ID = '444444444444444444444444';
const product = {
  id: PRODUCT_ID,
  slug: 'rendering-fixture',
  name: 'Rendering fixture',
  description: 'Synthetic catalog fixture.',
  category: { id: CATEGORY_ID, name: 'Fixture category', slug: 'fixture-category' },
  basePrice: 10000,
  compareAtPrice: null,
  discountPercent: 0,
  images: [],
  createdAt: '2020-01-01T00:00:00.000Z',
};
const variants = ['M', 'L'].map((size, index) => ({
  id: `55555555555555555555555${index}`,
  sku: `FIXTURE-${size}`,
  size,
  color: null,
  price: 10000,
  compareAtPrice: null,
  discountPercent: 0,
  stock: 3,
  inStock: true,
  lowStock: false,
  images: [],
}));
const category = { id: CATEGORY_ID, name: 'Fixture category', slug: 'fixture-category', sortOrder: 0, children: [] };

const APPROVED_TYPES = new Set([
  'page.view',
  'product.view',
  'product.impression',
  'search.performed',
  'filter.applied',
  'sort.changed',
  'cart.checkout_clicked',
  'checkout.viewed',
  'session.presence',
]);

let browser;
// SSR fixture API (same pattern as catalog.browser.mjs): the product page is
// server-rendered and fetches API_URL directly, outside Playwright's routes.
// Start the local client with API_URL=http://127.0.0.1:4084.
let ssrApi;

const ssrResponse = (request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1:4084').pathname;
  if (request.method !== 'GET') {
    response.writeHead(405, { 'Content-Type': 'application/json' }).end('{}');
    return;
  }
  let status = 200;
  let body;
  if (path === '/api/categories') body = { items: [category] };
  else if (path === '/api/products') body = { items: [product], page: 1, limit: 12, total: 1, totalPages: 1 };
  else if (path === `/api/products/${product.slug}`) body = { product, variants, sizeGuideKey: null };
  else if (path === '/api/site-images') body = { items: [] };
  else {
    status = 404;
    body = { error: { code: 'NOT_FOUND', message: 'not found' } };
  }
  response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
};

/**
 * API fixtures that MIRROR the real server contracts (Phase 3A):
 * - GET  /api/events/config  → 200 {trackingEnabled} or 404 (legacy backend)
 * - POST /api/events/consent → 400 without a server identity (cookie or
 *   anonymousId), otherwise 200 — the exact validation the real endpoint
 *   performs (covered server-side by activity-consent.test.ts)
 * - POST /api/events         → 202 with counts
 * Requests are recorded so tests can assert EXACTLY what the page sent.
 */
const fixture = async (test, options = {}) => {
  const api = { configMode: options.configMode ?? 'on', consent: [], events: [] };

  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  test.after(() => context.close());
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base.origin) return route.continue();
    return route.abort();
  });
  await context.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path === '/api/events/config') {
      if (api.configMode === 'legacy') {
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'legacy backend' } } });
      }
      return route.fulfill({
        status: 200,
        json: { trackingEnabled: api.configMode === 'on' },
      });
    }

    if (path === '/api/events/consent' && request.method() === 'POST') {
      const body = request.postDataJSON() ?? {};
      const hasCookie = (request.headers()['cookie'] ?? '').includes('al_token=');
      api.consent.push({ body, hasCookie });
      if (!body.anonymousId && !hasCookie) {
        // Mirrors the real endpoint (activity-consent.test.ts): identity required.
        return route.fulfill({
          status: 400,
          json: {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'A signed-in session or an anonymous identifier is required.',
            },
          },
        });
      }
      return route.fulfill({ status: 200, json: { enabled: body.enabled === true, consentVersion: 1 } });
    }

    if (path === '/api/events' && request.method() === 'POST') {
      const body = request.postDataJSON() ?? {};
      api.events.push(body);
      return route.fulfill({ status: 202, json: { accepted: (body.events ?? []).length, deduped: 0 } });
    }

    if (request.method() !== 'GET') return route.continue();
    if (path === '/api/categories') return route.fulfill({ status: 200, json: { items: [category] } });
    if (path === '/api/products') {
      return route.fulfill({ status: 200, json: { items: [product], page: 1, limit: 12, total: 1, totalPages: 1 } });
    }
    if (path === `/api/products/${product.slug}`) {
      return route.fulfill({ status: 200, json: { product, variants, sizeGuideKey: null } });
    }
    if (path === '/api/site-images') return route.fulfill({ status: 200, json: { items: [] } });
    if (path === '/api/auth/me') {
      return route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED', message: 'no session' } } });
    }
    if (path === '/api/cart') {
      return route.fulfill({ status: 200, json: { items: [], subtotal: 0, shippingFee: 0, total: 0 } });
    }
    return route.continue();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error.message ?? error)));
  const storage = () =>
    page.evaluate(() => ({
      consent: localStorage.getItem('al_tracking_consent'),
      anon: localStorage.getItem('al_anon_id'),
      session: sessionStorage.getItem('al_session_id'),
    }));
  return { context, page, api, storage, pageErrors };
};

const banner = (page) => page.getByRole('region', { name: 'Privacy preferences' });

before(async () => {
  ssrApi = createServer(ssrResponse).listen(4084, '127.0.0.1');
  await once(ssrApi, 'listening');
  browser = await chromium.launch({
    headless: true,
    ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}),
  });
});
after(async () => {
  await browser?.close();
  if (ssrApi) {
    await new Promise((resolve) => ssrApi.close(() => resolve()));
  }
});

describe('Phase 3A consent browser regressions (F-1 / F-7)', () => {
  it('F-1: first-visit rejection sends NO consent request, shows no error, survives reload', async (t) => {
    const { page, api, storage, pageErrors } = await fixture(t);
    await page.goto(new URL('/products', base).href);
    await banner(page).waitFor({ state: 'visible' });

    await banner(page).getByRole('button', { name: 'Reject optional analytics' }).click();
    await banner(page).waitFor({ state: 'hidden' });

    // The pre-F-1 client POSTed {enabled:false} with no identity here and
    // received 400, then re-attempted on every mount. Now: zero requests.
    assert.equal(api.consent.length, 0, 'no identity-less consent POST is sent');
    assert.equal(await page.getByText(/could not be saved/i).count(), 0, 'no error notice');

    let stored = await storage();
    assert.equal(JSON.parse(stored.consent).state, 'denied', 'local denial persisted');
    assert.equal(JSON.parse(stored.consent).synced, true, 'marked synced (no retry loop)');
    assert.equal(stored.anon, null, 'rejection creates no tracking identity');

    // Browsing keeps working and stays silent.
    await page.goto(new URL('/products?search=shirt', base).href);
    await page.getByRole('heading', { name: /Results for/ }).waitFor();
    await page.goto(new URL('/products/rendering-fixture', base).href);
    await page.getByRole('heading', { name: 'Rendering fixture', exact: true }).waitFor();
    await page.goto(new URL('/cart', base).href);
    await new Promise((resolve) => setTimeout(resolve, 6000));
    assert.equal(api.events.length, 0, 'zero behavioral events after rejection');
    assert.equal(api.consent.length, 0, 'still zero consent requests after navigation');

    // Reload: denial persists, banner stays hidden, no per-mount retry.
    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(await banner(page).count(), 0, 'no banner after reload');
    assert.equal(api.consent.length, 0, 'no sync retry on mount (the original 6x400 loop)');
    assert.equal(await page.getByText(/could not be saved/i).count(), 0, 'still no error notice');
    assert.deepEqual(pageErrors, [], 'no page errors');
  });

  it('F-1: later explicit acceptance works and events resume', async (t) => {
    const { page, api, storage, pageErrors } = await fixture(t);
    await page.goto(new URL('/products', base).href);
    await banner(page).waitFor({ state: 'visible' });
    await banner(page).getByRole('button', { name: 'Reject optional analytics' }).click();
    await banner(page).waitFor({ state: 'hidden' });
    assert.equal(api.consent.length, 0);

    // Explicit change of mind via the preferences page.
    await page.goto(new URL('/privacy/preferences', base).href);
    await page.locator('#main-content').getByRole('button', { name: 'Accept optional analytics' }).click();
    await page.getByText(/Saved — optional analytics are now allowed/).waitFor();

    assert.equal(api.consent.length, 1, 'exactly one acceptance request');
    assert.equal(api.consent[0].body.enabled, true);
    assert.ok(api.consent[0].body.anonymousId, 'acceptance mints the identity');

    const stored = await storage();
    assert.equal(JSON.parse(stored.consent).state, 'granted');
    assert.ok(stored.anon, 'identity persisted after acceptance');

    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 6000));
    assert.ok(api.events.length > 0, 'events flow after acceptance');
    const after = await storage();
    assert.ok(after.session, 'session id appears with the first event');
    for (const batch of api.events) {
      assert.equal(batch.consent, true);
      for (const event of batch.events) {
        assert.ok(APPROVED_TYPES.has(event.type), `approved type only: ${event.type}`);
        assert.ok(event.anonymousId, 'events carry the identity');
      }
    }
    assert.deepEqual(pageErrors, [], 'no page errors');
  });

  it('F-1: withdrawal with an identity posts once, clears ids and stops events', async (t) => {
    const { page, api, storage, pageErrors } = await fixture(t);
    await page.goto(new URL('/privacy/preferences', base).href);
    await page.locator('#main-content').getByRole('button', { name: 'Accept optional analytics' }).click();
    await page.getByText(/Saved — optional analytics are now allowed/).waitFor();
    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const before = api.events.length;
    assert.ok(before > 0, 'events before withdrawal');

    await page.goto(new URL('/privacy/preferences', base).href);
    await page.locator('#main-content').getByRole('button', { name: 'Reject optional analytics' }).click();
    await page.getByText(/Saved — optional analytics are now blocked/).waitFor();
    assert.equal(api.consent.length, 2, 'accept then withdraw');
    assert.equal(api.consent[1].body.enabled, false);
    assert.ok(api.consent[1].body.anonymousId, 'withdrawal targets the stored identity');
    const stored = await storage();
    assert.equal(stored.anon, null, 'identifiers removed after server ack');

    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 6000));
    assert.equal(api.events.length, before, 'no events after withdrawal');
    assert.deepEqual(pageErrors, [], 'no page errors');
  });

  it('cross-tab: acceptance hides the banner in another open tab without reload', async (t) => {
    const { context, page, api } = await fixture(t);
    const pageB = await context.newPage();
    await page.goto(new URL('/products', base).href);
    await pageB.goto(new URL('/products', base).href);
    await banner(page).waitFor({ state: 'visible' });
    await banner(pageB).waitFor({ state: 'visible' });

    await banner(page).getByRole('button', { name: 'Accept optional analytics' }).click();
    await banner(page).waitFor({ state: 'hidden' });
    await banner(pageB).waitFor({ state: 'hidden', timeout: 10000 });
    assert.equal(pageB.url().includes('reload'), false, 'no reload needed');
    assert.equal(api.consent.length, 1);
  });

  it('F-7: server flag off → no prompt, no identifiers, no events, truthful preferences', async (t) => {
    const { page, api, storage, pageErrors } = await fixture(t, { configMode: 'off' });
    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal(await banner(page).count(), 0, 'no consent prompt while tracking is off');
    assert.equal(api.consent.length, 0, 'no consent requests');
    assert.equal(api.events.length, 0, 'no events');
    const stored = await storage();
    assert.equal(stored.consent, null, 'no consent record');
    assert.equal(stored.anon, null, 'no identifiers created');
    assert.equal(stored.session, null, 'no session identifiers created');

    await page.goto(new URL('/privacy/preferences', base).href);
    await page.getByText(/currently unavailable on this store/).waitFor();
    assert.equal(
      await page.getByRole('button', { name: 'Accept optional analytics' }).count(),
      0,
      'no accept action while unavailable',
    );
    assert.equal(
      await page.getByRole('button', { name: 'Reject optional analytics' }).count(),
      0,
      'no reject action while unavailable',
    );
    assert.equal(api.consent.length, 0, 'preferences page sends nothing');
    assert.deepEqual(pageErrors, [], 'no page errors');
  });

  it('F-7: older backend (config 404) defaults to tracking disabled', async (t) => {
    const { page, api, storage, pageErrors } = await fixture(t, { configMode: 'legacy' });
    await page.goto(new URL('/products', base).href);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.equal(await banner(page).count(), 0, '404 config ⇒ disabled ⇒ no prompt');
    assert.equal(api.consent.length, 0);
    assert.equal(api.events.length, 0);
    const stored = await storage();
    assert.equal(stored.consent, null);
    assert.equal(stored.anon, null);
    assert.deepEqual(pageErrors, [], 'no page errors');
  });

  it('control: with tracking on the first visit offers the banner (and only then)', async (t) => {
    const { page, api } = await fixture(t, { configMode: 'on' });
    await page.goto(new URL('/products', base).href);
    await banner(page).waitFor({ state: 'visible' });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(api.consent.length, 0, 'prompt alone sends nothing');
    assert.equal(api.events.length, 0, 'undecided first visit is silent');
  });
});
