import './setup-env.js';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DELIVERY_ETA_DAYS,
  DELIVERY_ZONE_LABELS,
  buildShippingConfigView,
  isZonePricingActive,
  loadShippingConfig,
  normalizeGeoKey,
  parseShippingConfig,
  resolveDeliveryZone,
  shippingFeeForZone,
} from '../src/config/shipping-zones.js';

describe('shipping zones — configuration parsing', () => {
  it('stays in legacy flat-fee mode while neither zone fee is configured (safe transition)', () => {
    const config = parseShippingConfig({
      insideFee: undefined,
      outsideFee: undefined,
      legacyFee: '0',
      mappingApproved: false,
      insideKeysCsv: '',
    });
    assert.equal(config.mode, 'legacy');
    assert.equal(config.legacyFee, 0);
    assert.equal(config.error, null);
  });

  it('enters zone mode when both approved fees are valid integers', () => {
    const config = parseShippingConfig({
      insideFee: '8000',
      outsideFee: '13000',
      legacyFee: '0',
      mappingApproved: true,
      insideKeysCsv: 'Dhaka, Dhaka City',
    });
    assert.equal(config.mode, 'zone');
    assert.equal(config.insideFee, 8000);
    assert.equal(config.outsideFee, 13000);
    assert.equal(config.mapping.approved, true);
    assert.ok(config.mapping.insideKeys.has('dhaka'));
    assert.ok(config.mapping.insideKeys.has('dhaka city'));
  });

  it('rejects a present-but-invalid fee with a hard error (never a silent fallback)', () => {
    const config = parseShippingConfig({
      insideFee: '8000',
      outsideFee: 'not-a-number',
      legacyFee: '0',
      mappingApproved: true,
      insideKeysCsv: 'dhaka',
    });
    assert.equal(config.mode, 'invalid');
    assert.match(config.error ?? '', /invalid/i);
  });

  it('errors when no fee configuration exists at all', () => {
    const config = parseShippingConfig({
      insideFee: undefined,
      outsideFee: undefined,
      legacyFee: undefined,
      mappingApproved: false,
      insideKeysCsv: '',
    });
    assert.equal(config.mode, 'invalid');
    assert.match(config.error ?? '', /missing/i);
  });

  it('mapping approval requires both the flag and at least one key', () => {
    const flagOnly = parseShippingConfig({
      insideFee: '8000',
      outsideFee: '13000',
      legacyFee: '0',
      mappingApproved: true,
      insideKeysCsv: '  , ',
    });
    assert.equal(flagOnly.mapping.approved, false);
    const keysOnly = parseShippingConfig({
      insideFee: '8000',
      outsideFee: '13000',
      legacyFee: '0',
      mappingApproved: false,
      insideKeysCsv: 'dhaka',
    });
    assert.equal(keysOnly.mapping.approved, false);
  });
});

describe('shipping zones — delivery zone resolution', () => {
  const approved = { approved: true, insideKeys: new Set(['dhaka']) };

  it('blocks every address while the inside mapping is unapproved (pending owner approval)', () => {
    const result = resolveDeliveryZone({ city: 'Dhaka' }, { approved: false, insideKeys: new Set() });
    assert.equal(result.zone, 'unresolved');
    assert.ok(result.reason.length > 0);
  });

  it('requires the structured city field — never free-text guessing', () => {
    const result = resolveDeliveryZone({}, approved);
    assert.equal(result.zone, 'unresolved');
    assert.match(result.reason, /city/i);
    const blank = resolveDeliveryZone({ city: '   ' }, approved);
    assert.equal(blank.zone, 'unresolved');
  });

  it('resolves approved inside keys case/whitespace-insensitively to inside_dhaka', () => {
    const result = resolveDeliveryZone({ city: '  Dhaka ' }, approved);
    assert.equal(result.zone, 'inside_dhaka');
  });

  it('sends complete addresses outside the approved list to outside_dhaka (never the cheaper fee)', () => {
    for (const city of ['Chattogram', 'Sylhet', 'unknown-city']) {
      const result = resolveDeliveryZone({ city }, approved);
      assert.equal(result.zone, 'outside_dhaka', city);
    }
  });
});

describe('shipping zones — fees, labels and estimates (owner-approved values)', () => {
  const zoneConfig = parseShippingConfig({
    insideFee: '8000',
    outsideFee: '13000',
    legacyFee: '0',
    mappingApproved: true,
    insideKeysCsv: 'dhaka',
  });

  it('charges8000 poisha inside Dhaka and13000 poisha outside', () => {
    assert.equal(shippingFeeForZone('inside_dhaka', zoneConfig), 8000);
    assert.equal(shippingFeeForZone('outside_dhaka', zoneConfig), 13000);
  });

  it('publishes the approved zone labels and estimate windows', () => {
    assert.equal(DELIVERY_ZONE_LABELS.inside_dhaka, 'Inside Dhaka');
    assert.equal(DELIVERY_ZONE_LABELS.outside_dhaka, 'Outside Dhaka');
    assert.deepEqual(DELIVERY_ETA_DAYS.inside_dhaka, { min: 1, max: 3 });
    assert.deepEqual(DELIVERY_ETA_DAYS.outside_dhaka, { min: 3, max: 5 });
  });

  it('normalizes geo keys exactly (no substring matching)', () => {
    assert.equal(normalizeGeoKey('  Dhaka   CITY '), 'dhaka city');
    assert.notEqual(normalizeGeoKey('greater dhaka'), normalizeGeoKey('dhaka'));
  });
});

describe('shipping zones — live environment loader', () => {
  it('reads the current process environment without throwing', () => {
    const config = loadShippingConfig();
    assert.ok(['zone', 'legacy', 'invalid'].includes(config.mode));
  });
});

describe('shipping config view — public policy disclosure (never advertise inactive rates)', () => {
  it('legacy mode: no prices, no ETAs (policy shows the generic checkout line)', () => {
    const view = buildShippingConfigView(
      parseShippingConfig({
        insideFee: undefined,
        outsideFee: undefined,
        legacyFee: '5000',
        mappingApproved: false,
        insideKeysCsv: '',
      }),
    );
    assert.equal(view.pricingActive, false);
    assert.equal(view.zoneMode, false);
    assert.equal(view.insideFee, null);
    assert.equal(view.outsideFee, null);
    assert.equal(view.etaDays, null);
  });

  it('zone fees set but mapping unapproved: prices stay hidden (checkout is blocked, not cheap)', () => {
    const config = parseShippingConfig({
      insideFee: '8000',
      outsideFee: '13000',
      legacyFee: '0',
      mappingApproved: false,
      insideKeysCsv: '',
    });
    assert.equal(isZonePricingActive(config), false);
    const view = buildShippingConfigView(config);
    assert.equal(view.pricingActive, false);
    assert.equal(view.zoneMode, true);
    assert.equal(view.etaDays, null);
  });

  it('fully active zone pricing publishes the exact configured fees and ETAs', () => {
    const view = buildShippingConfigView(
      parseShippingConfig({
        insideFee: '8000',
        outsideFee: '13000',
        legacyFee: '0',
        mappingApproved: true,
        insideKeysCsv: 'dhaka',
      }),
    );
    assert.equal(view.pricingActive, true);
    assert.equal(view.insideFee, 8000);
    assert.equal(view.outsideFee, 13000);
    assert.deepEqual(view.etaDays, DELIVERY_ETA_DAYS);
  });

  it('invalid configuration never publishes prices', () => {
    const view = buildShippingConfigView(
      parseShippingConfig({
        insideFee: 'oops',
        outsideFee: '13000',
        legacyFee: '0',
        mappingApproved: true,
        insideKeysCsv: 'dhaka',
      }),
    );
    assert.equal(view.pricingActive, false);
    assert.equal(view.insideFee, null);
  });
});
