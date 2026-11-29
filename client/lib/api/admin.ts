import type {
  ActivityFeedPage,
  AdminCategory,
  AdminCustomer,
  AdminCustomerDetail,
  AdminImageAsset,
  AdminOrderDetail,
  AdminProduct,
  AdminProductDetail,
  AdminVariant,
  AnalyticsRangeQuery,
  BulkVariantPayload,
  CartAbandonmentResult,
  ConversionFunnelResult,
  CreateCategoryPayload,
  CreateProductPayload,
  CustomerSegmentsResult,
  CustomerTimelineResult,
  ListEnvelope,
  LiveActivityDto,
  OrderDto,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ProductPerformanceResult,
  ProductStatus,
  SearchAnalyticsResult,
  SiteImage,
  SiteImageKey,
  TrafficToOrderResult,
  TrendsResult,
  VariantPayload,
} from '../types';
import { apiFetch } from './client';

export interface AdminProductQuery {
  search?: string;
  status?: ProductStatus;
  page?: number;
  limit?: number;
}

export interface AdminOrderQuery {
  search?: string;
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  paymentMethod?: PaymentMethod;
  page?: number;
  limit?: number;
}

export interface AdminPaymentReviewPayload {
  claimId: string;
  decision: 'paid' | 'rejected';
  rejectionReason?: string;
}

export interface AdminPaymentRefundPayload {
  refundReference: string;
  refundAmount: number;
  refundRecipient: string;
  confirmed: true;
  note?: string;
}

export interface AdminActivityRecentQuery {
  type?: string;
  source?: 'client' | 'server';
  userId?: string;
  /** ISO date bounds (inclusive). */
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface AdminTimelineQuery {
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

const toQueryString = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs.length > 0 ? `?${qs}` : '';
};

export const adminApi = {
  // Categories
  createCategory: (payload: CreateCategoryPayload) =>
    apiFetch<{ category: AdminCategory }>('/admin/categories', { method: 'POST', body: payload }),
  updateCategory: (id: string, payload: Partial<CreateCategoryPayload>) =>
    apiFetch<{ category: AdminCategory }>(`/admin/categories/${id}`, {
      method: 'PATCH',
      body: payload,
    }),
  deleteCategory: (id: string) =>
    apiFetch<void>(`/admin/categories/${id}`, { method: 'DELETE' }),

  // Products
  listProducts: (query: AdminProductQuery = {}) =>
    apiFetch<ListEnvelope<AdminProduct>>(`/admin/products${toQueryString({ ...query })}`),
  getProduct: (id: string) => apiFetch<AdminProductDetail>(`/admin/products/${id}`),
  createProduct: (payload: CreateProductPayload) =>
    apiFetch<{ product: AdminProduct }>('/admin/products', { method: 'POST', body: payload }),
  updateProduct: (id: string, payload: Partial<CreateProductPayload>) =>
    apiFetch<{ product: AdminProduct }>(`/admin/products/${id}`, { method: 'PATCH', body: payload }),
  deleteProduct: (id: string) =>
    // 204 (hard delete) resolves to `undefined`; the archive case returns a body.
    apiFetch<{ product?: AdminProduct; archived?: boolean; orders?: number } | undefined>(
      `/admin/products/${id}`,
      {
        method: 'DELETE',
      },
    ),

  // Variants
  createVariant: (productId: string, payload: VariantPayload) =>
    apiFetch<{ variant: AdminVariant }>(`/admin/products/${productId}/variants`, {
      method: 'POST',
      body: payload,
    }),
  createVariantsBulk: (productId: string, payload: BulkVariantPayload) =>
    apiFetch<{ variants: AdminVariant[] }>(`/admin/products/${productId}/variants/bulk`, {
      method: 'POST',
      body: payload,
    }),
  updateVariant: (id: string, payload: Partial<VariantPayload>) =>
    apiFetch<{ variant: AdminVariant }>(`/admin/variants/${id}`, { method: 'PATCH', body: payload }),
  deleteVariant: (id: string) =>
    // 204 = hard delete; 200 = archived because orders reference it.
    apiFetch<{ archived?: boolean; orders?: number } | undefined>(`/admin/variants/${id}`, {
      method: 'DELETE',
    }),
  /** Revives an archived variant (same document, same id, same SKU/stock). */
  restoreVariant: (id: string) =>
    apiFetch<{ variant: AdminVariant }>(`/admin/variants/${id}/restore`, { method: 'PATCH' }),
  listLowStockVariants: (limit = 10) =>
    apiFetch<ListEnvelope<AdminVariant>>(`/admin/variants?lowStock=true&page=1&limit=${limit}`),

  // Uploads
  uploadImages: (files: File[]) => {
    const form = new FormData();
    for (const file of files) {
      form.append('images', file);
    }
    return apiFetch<{ assets: AdminImageAsset[] }>('/admin/uploads', {
      method: 'POST',
      body: form,
    });
  },
  /** Deletes assets uploaded in this session but removed before saving. */
  destroyImages: (publicIds: string[]) =>
    apiFetch<void>('/admin/uploads/destroy', { method: 'POST', body: { publicIds } }),

  // Site images (storefront marketing slots)
  getSiteImages: () => apiFetch<{ items: SiteImage[] }>('/admin/site-images'),
  updateSiteImage: (key: SiteImageKey, image: AdminImageAsset | null) =>
    apiFetch<{ item: SiteImage }>(`/admin/site-images/${key}`, {
      method: 'PUT',
      body: { image },
    }),

  // Orders
  listOrders: (query: AdminOrderQuery = {}) =>
    apiFetch<ListEnvelope<OrderDto>>(`/admin/orders${toQueryString({ ...query })}`),
  getOrder: (id: string) => apiFetch<AdminOrderDetail>(`/admin/orders/${id}`),
  updateOrderStatus: (id: string, status: OrderStatus) =>
    apiFetch<{ order: OrderDto }>(`/admin/orders/${id}/status`, {
      method: 'PATCH',
      body: { status },
    }),
  reviewPayment: (id: string, payload: AdminPaymentReviewPayload) =>
    apiFetch<{ order: OrderDto }>(`/admin/orders/${id}/payment`, {
      method: 'PATCH',
      body: payload,
    }),
  completeRefund: (id: string, payload: AdminPaymentRefundPayload) =>
    apiFetch<{ order: OrderDto }>(`/admin/orders/${id}/payment/refund`, {
      method: 'PATCH',
      body: payload,
    }),

  // Customer Activity Center (Phase 2)
  getLiveActivity: (signal?: AbortSignal) =>
    apiFetch<LiveActivityDto>('/admin/activity/live', { signal }),
  listRecentActivity: (query: AdminActivityRecentQuery = {}) =>
    apiFetch<ActivityFeedPage>(`/admin/activity/recent${toQueryString({ ...query })}`),
  getCustomerTimeline: (customerId: string, query: AdminTimelineQuery = {}) =>
    apiFetch<CustomerTimelineResult>(
      `/admin/activity/customers/${customerId}/timeline${toQueryString({ ...query })}`,
    ),
  // Business growth analytics (Phase 3C - admin only, aggregate data).
  getProductPerformance: (query: AnalyticsRangeQuery & { page?: number; limit?: number } = {}) =>
    apiFetch<ProductPerformanceResult>(
      `/admin/activity/analytics/products${toQueryString({ ...query })}`,
    ),
  getConversionFunnel: (query: AnalyticsRangeQuery = {}) =>
    apiFetch<ConversionFunnelResult>(
      `/admin/activity/analytics/funnel${toQueryString({ ...query })}`,
    ),
  getTrends: (query: AnalyticsRangeQuery & { granularity?: 'day' | 'week' } = {}) =>
    apiFetch<TrendsResult>(`/admin/activity/analytics/trends${toQueryString({ ...query })}`),
  getTrafficToOrder: (query: AnalyticsRangeQuery = {}) =>
    apiFetch<TrafficToOrderResult>(`/admin/activity/analytics/traffic${toQueryString({ ...query })}`),
  getSearchAnalytics: (query: AnalyticsRangeQuery = {}) =>
    apiFetch<SearchAnalyticsResult>(`/admin/activity/analytics/search${toQueryString({ ...query })}`),
  // Customer insights (Phase 3D - admin only, aggregate operational data).
  getCartAbandonment: (query: { limit?: number } = {}) =>
    apiFetch<CartAbandonmentResult>(`/admin/activity/analytics/cart-abandonment${toQueryString({ ...query })}`),
  getCustomerSegments: (query: AnalyticsRangeQuery = {}) =>
    apiFetch<CustomerSegmentsResult>(`/admin/activity/analytics/customer-segments${toQueryString({ ...query })}`),

  // Customers (Phase 2 UI — API existed since Phase 0)
  listCustomers: (query: { search?: string; page?: number; limit?: number } = {}) =>
    apiFetch<ListEnvelope<AdminCustomer>>(`/admin/customers${toQueryString({ ...query })}`),
  getCustomer: (id: string) => apiFetch<AdminCustomerDetail>(`/admin/customers/${id}`),
};
