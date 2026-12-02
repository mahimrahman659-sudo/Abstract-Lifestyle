import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { site } from '../../config/site.ts';

it('production storefront configuration carries the genuine support channel and no placeholder values', () => {
  assert.doesNotMatch(JSON.stringify(site), /example\.com|OWNER:|placeholder|"href":"#"/i);
  // The official support address must be a well-formed, non-placeholder email.
  assert.match(site.contact.email, /^[^@\s]+@[^@\s]+\.[^@\s]+$/);
  assert.ok(!/example\.com|placeholder/i.test(site.contact.email));
  // Owner-approved support hours are published (daily10:00–22:00 Bangladesh time).
  assert.match(site.contact.hours, /10:00\s*AM/i);
  assert.match(site.contact.hours, /10:00\s*PM/i);
  assert.match(site.contact.hours, /Bangladesh/i);
  assert.equal(site.socials.length, 0);
  // The internal refund target must never be published as customer copy.
  assert.ok(!JSON.stringify(site).includes('3–5 business days'));
  const shippingReturns = readFileSync(
    new URL('../../app/shipping-returns/page.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(!shippingReturns.includes('3–5 business days'));
  // Approved shipping/delivery/returns content is published, with prices
  // rendered from the live backend configuration only while zone pricing is
  // active (never advertising inactive rates).
  assert.ok(shippingReturns.includes('We deliver across Bangladesh.'));
  assert.ok(shippingReturns.includes('pricingActive'));
  assert.ok(shippingReturns.includes('formatPoisha(shipping.insideFee)'));
  assert.ok(shippingReturns.includes('formatPoisha(shipping.outsideFee)'));
  assert.ok(shippingReturns.includes('shown at checkout'));
  assert.ok(shippingReturns.includes('estimates, not guaranteed delivery dates'));
  assert.match(shippingReturns, /within7 days of\s+delivery/);
  // Support contact is wired to the shared config (functional mailto at runtime).
  assert.ok(shippingReturns.includes('mailto:${site.contact.email}'));
  // No courier partner or guaranteed delivery claim is published.
  assert.ok(!/courier (partner|logo)/i.test(shippingReturns));
  // Approved confirmation wording is live; the old call-only wording is gone.
  assert.match(site.checkout.callConfirmation, /phone or WhatsApp/);
  assert.ok(!site.checkout.callConfirmation.includes('{phone}'));
});
it('public information pages contain no internal setup instructions', () => {
  for (const page of ['about', 'contact', 'privacy', 'shipping-returns']) {
    const source = readFileSync(new URL(`../../app/${page}/page.tsx`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /hello@example|placeholder|OWNER:|replace this|edit this page/i);
  }
});
it('customer cancellation UI includes processing but excludes shipped orders', () => {
  const source = readFileSync(new URL('../../components/orders/OrderDetailClient.tsx', import.meta.url), 'utf8');
  assert.match(source, /order.status === 'pending' \|\| order.status === 'processing'/);
});
