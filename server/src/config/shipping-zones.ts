/**
 * Delivery zone configuration and resolution (server-authoritative).
 *
 * Commercial rules (owner-approved2026-12-02):
 * - Inside Dhaka fee:8000 poisha · Outside Dhaka fee:13000 poisha
 * - Coverage: nationwide Bangladesh · ETAs: inside1-3 days, outside3-5 days
 *   (estimates, not guarantees)
 *
 * Safety rules (implementation requirements):
 * - The shipping fee is NEVER taken from a client payload.
 * - Zone membership uses a dedicated structured field (`city`), normalized and
 *   matched exactly against an owner-approved key list — never substring
 *   matching over free-text address prose, never a customer-supplied zone flag.
 * - The inside-Dhaka boundary is courier-dependent and NOT yet approved: while
 *   the mapping is unapproved every address resolves to `unresolved` and order
 *   submission is blocked (never a silent cheaper fee for ambiguous input).
 * - Complete addresses with no approved inside match resolve to
 *   `outside_dhaka` (the higher fee) — ambiguity never receives the cheaper
 *   rate.
 * - Zone mode activates only when BOTH fee environment variables are valid.
 *   While neither is configured the system stays in documented legacy
 *   flat-fee mode (transition). A present-but-invalid fee is a hard error —
 *   never a silent fallback.
 *
 * All values are integer poisha. Fees are read from process.env at call time
 * (validated with zod) so deployments and tests configure them explicitly.
 */
import { z } from 'zod';

export type DeliveryZone = 'inside_dhaka' | 'outside_dhaka';

export type ZoneResolution =
  | { zone: DeliveryZone; reason: null }
  | { zone: 'unresolved'; reason: string };

export interface DeliveryAddressGeo {
  city?: string | null;
}

export interface ShippingZonesMapping {
  approved: boolean;
  insideKeys: ReadonlySet<string>;
}

export type ShippingConfigMode = 'zone' | 'legacy' | 'invalid';

export interface ShippingZoneConfig {
  mode: ShippingConfigMode;
  mapping: ShippingZonesMapping;
  insideFee: number | null;
  outsideFee: number | null;
  legacyFee: number | null;
  error: string | null;
}

export const DELIVERY_ZONE_LABELS: Record<DeliveryZone, string> = {
  inside_dhaka: 'Inside Dhaka',
  outside_dhaka: 'Outside Dhaka',
};

/** Owner-approved estimated delivery windows (days). Estimates, not guarantees. */
export const DELIVERY_ETA_DAYS: Record<DeliveryZone, { min: number; max: number }> = {
  inside_dhaka: { min: 1, max: 3 },
  outside_dhaka: { min: 3, max: 5 },
};

/** Exact-match structured key normalization (trim, lowercase, collapse spaces). */
export const normalizeGeoKey = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

const feeSchema = z.coerce.number().int().nonnegative();

const readOptionalFee = (raw: string | undefined): { present: boolean; valid: boolean; value: number | null } => {
  if (raw === undefined || raw.trim() === '') {
    return { present: false, valid: false, value: null };
  }
  const parsed = feeSchema.safeParse(raw);
  return { present: true, valid: parsed.success, value: parsed.success ? parsed.data : null };
};

/**
 * Pure configuration parser (testable without touching process.env wiring).
 * Modes:
 * - `legacy`  — neither new fee configured: documented flat-fee transition.
 * - `zone`    — both new fees valid: zone model active (mapping may still
 *               block resolution until owner-approved).
 * - `invalid` — one/both new fees present but invalid (or legacy fee missing
 *               while required): hard error, no silent fallback.
 */
export const parseShippingConfig = (raw: {
  insideFee: string | undefined;
  outsideFee: string | undefined;
  legacyFee: string | undefined;
  mappingApproved: boolean;
  insideKeysCsv: string;
}): ShippingZoneConfig => {
  const inside = readOptionalFee(raw.insideFee);
  const outside = readOptionalFee(raw.outsideFee);
  const legacy = readOptionalFee(raw.legacyFee);
  const normalizedKeys = raw.insideKeysCsv
    .split(',')
    .map((key) => normalizeGeoKey(key))
    .filter((key) => key.length > 0);
  const mapping: ShippingZonesMapping = {
    // Approval requires the flag AND at least one real key (separators-only
    // input must not count as an approved mapping).
    approved: raw.mappingApproved === true && normalizedKeys.length > 0,
    insideKeys: new Set(normalizedKeys),
  };

  if (inside.present || outside.present) {
    if (!inside.valid || !outside.valid) {
      return {
        mode: 'invalid',
        mapping,
        insideFee: null,
        outsideFee: null,
        legacyFee: legacy.valid ? legacy.value : null,
        error:
          'Shipping fee configuration is invalid: SHIPPING_FEE_INSIDE_DHAKA and SHIPPING_FEE_OUTSIDE_DHAKA must both be non-negative integers (poisha).',
      };
    }
    return {
      mode: 'zone',
      mapping,
      insideFee: inside.value,
      outsideFee: outside.value,
      legacyFee: legacy.valid ? legacy.value : null,
      error: null,
    };
  }

  if (!legacy.valid) {
    return {
      mode: 'invalid',
      mapping,
      insideFee: null,
      outsideFee: null,
      legacyFee: null,
      error:
        'Shipping fee configuration is missing: set SHIPPING_FEE_INSIDE_DHAKA and SHIPPING_FEE_OUTSIDE_DHAKA (preferred) or a valid legacy SHIPPING_FEE.',
    };
  }
  return { mode: 'legacy', mapping, insideFee: null, outsideFee: null, legacyFee: legacy.value, error: null };
};

/** Reads and validates configuration from the environment at call time. */
export const loadShippingConfig = (): ShippingZoneConfig =>
  parseShippingConfig({
    insideFee: process.env.SHIPPING_FEE_INSIDE_DHAKA,
    outsideFee: process.env.SHIPPING_FEE_OUTSIDE_DHAKA,
    legacyFee: process.env.SHIPPING_FEE,
    mappingApproved: process.env.SHIPPING_ZONES_MAPPING_APPROVED === 'true',
    insideKeysCsv: process.env.SHIPPING_INSIDE_DHAKA_KEYS ?? '',
  });

/**
 * Resolves the delivery zone for a validated address.
 * `unresolved` must block order submission (never silently the cheaper fee).
 */
export const resolveDeliveryZone = (
  address: DeliveryAddressGeo,
  mapping: ShippingZonesMapping,
): ZoneResolution => {
  if (!mapping.approved) {
    return {
      zone: 'unresolved',
      reason: 'The delivery zone for this area has not been confirmed yet. Please contact support to place your order.',
    };
  }
  const city = normalizeGeoKey(address.city ?? '');
  if (city.length === 0) {
    return {
      zone: 'unresolved',
      reason: 'City/district is required to determine the delivery charge.',
    };
  }
  if (mapping.insideKeys.has(city)) {
    return { zone: 'inside_dhaka', reason: null };
  }
  // Complete address with no approved inside match → outside (higher fee).
  return { zone: 'outside_dhaka', reason: null };
};

export const shippingFeeForZone = (zone: DeliveryZone, config: ShippingZoneConfig): number => {
  const fee = zone === 'inside_dhaka' ? config.insideFee : config.outsideFee;
  if (fee === null) {
    throw new Error('shipping fee configuration is not in zone mode');
  }
  return fee;
};

/**
 * True only when zone pricing is BOTH configured and unblocked (mapping
 * approved) — i.e. when checkout actually charges the zone rates. Used to
 * decide whether public policy may advertise the specific prices/ETAs, so the
 * storefront never advertises rates that checkout cannot apply.
 */
export const isZonePricingActive = (config: ShippingZoneConfig): boolean =>
  config.mode === 'zone' && config.mapping.approved;

export interface ShippingConfigView {
  /** Zone rates are configured AND unblocked — policy may publish them. */
  pricingActive: boolean;
  /** Legacy/transition or blocked state: checkout shows its own computed fee. */
  zoneMode: boolean;
  insideFee: number | null;
  outsideFee: number | null;
  etaDays: Record<DeliveryZone, { min: number; max: number }> | null;
}

/** Pure response builder for GET /api/shipping-config (testable). */
export const buildShippingConfigView = (config: ShippingZoneConfig): ShippingConfigView => ({
  pricingActive: isZonePricingActive(config),
  zoneMode: config.mode === 'zone',
  insideFee: config.insideFee,
  outsideFee: config.outsideFee,
  etaDays: isZonePricingActive(config) ? DELIVERY_ETA_DAYS : null,
});
