/** A cart line as returned by the API — prices always recomputed server-side. */
export interface CartItemView {
  variantId: string;
  product: string | null;
  name: string | null;
  sku: string | null;
  size: string | null;
  color: string | null;
  image: string | null;
  unitPrice: number | null;
  quantity: number;
  lineTotal: number | null;
  outOfStock: boolean;
  insufficientStock: boolean;
  unavailable: boolean;
}

export interface CartView {
  items: CartItemView[];
  subtotal: number;
  /**
   * Zone mode: null — the charge depends on the validated delivery address and
   * is quoted by the server (POST /cart/shipping-quote). Legacy transition
   * mode: the flat configured fee. Server-authoritative in both modes.
   */
  shippingFee: number | null;
  /** subtotal + shippingFee when known; null while a zone quote is required. */
  total: number | null;
  /** True when zone mode is active: checkout must obtain an address quote. */
  shippingQuoteRequired: boolean;
}

/** Server-authoritative shipping quote for a validated delivery address. */
export interface ShippingQuoteView {
  mode: 'zone';
  zone: 'inside_dhaka' | 'outside_dhaka';
  zoneLabel: string;
  shippingFee: number;
  etaDays: { min: number; max: number };
  subtotal: number;
  total: number;
}

/** Resolved display line for the guest (localStorage) cart — server catalog prices. */
export interface GuestCartLineView {
  variantId: string;
  quantity: number;
  name: string;
  slug: string;
  image: string | null;
  size: string | null;
  color: string | null;
  unitPrice: number;
  lineTotal: number;
}

/**
 * Guest cart line stored in localStorage — variantId and quantity ONLY,
 * never prices (display always uses server data).
 */
export interface GuestCartItem {
  variantId: string;
  quantity: number;
}

export interface MergeCartPayload {
  items: GuestCartItem[];
}
