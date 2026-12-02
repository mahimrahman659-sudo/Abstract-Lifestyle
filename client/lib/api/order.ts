import type {
  AddressPayload,
  ListEnvelope,
  ManualPaymentSubmission,
  OrderDto,
  OrderResponse,
  PaymentMethod,
} from '../types';
import { apiFetch } from './client';

export interface CreateOrderPayload {
  /** Client-generated UUID - idempotency key for safe checkout retries. */
  checkoutId: string;
  paymentMethod: PaymentMethod;
  shippingAddressId?: string;
  shippingAddress?: AddressPayload;
  /**
   * Final payable total the customer reviewed (integer poisha). The server
   * recomputes authoritatively and rejects a mismatch (SHIPPING_QUOTE_STALE)
   * so a stale shipping quote can never be charged silently.
   */
  expectedTotal?: number;
}

export const orderApi = {
  create: (payload: CreateOrderPayload) =>
    apiFetch<OrderResponse>('/orders', { method: 'POST', body: payload }),
  list: (page = 1, limit = 10) =>
    apiFetch<ListEnvelope<OrderDto>>(`/orders?page=${page}&limit=${limit}`),
  get: (id: string) => apiFetch<OrderResponse>(`/orders/${id}`),
  cancel: (id: string) => apiFetch<OrderResponse>(`/orders/${id}/cancel`, { method: 'POST' }),
  submitPayment: (id: string, payload: ManualPaymentSubmission) =>
    apiFetch<OrderResponse>(`/orders/${id}/payment`, { method: 'POST', body: payload }),
};