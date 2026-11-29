import { Router } from 'express';
import {
  adminAnalyticsCartAbandonmentHandler,
  adminAnalyticsCustomerSegmentsHandler,
  adminAnalyticsFunnelHandler,
  adminAnalyticsProductsHandler,
  adminAnalyticsSearchHandler,
  adminAnalyticsTrafficHandler,
  adminAnalyticsTrendsHandler,
  adminCustomerTimelineHandler,
  adminLiveActivityHandler,
  adminRecentActivityHandler,
} from '../controllers/admin-activity.controller.js';

/**
 * Admin Activity Center reads (Phase 2). Mounted by `admin.routes.ts` AFTER
 * the router-level `requireAuth + requireRole('admin')` guard, so every
 * endpoint here is server-verified admin-only. No public or customer read
 * surface exists for activity data.
 */
export const adminActivityRouter: Router = Router();

adminActivityRouter.get('/live', adminLiveActivityHandler);
adminActivityRouter.get('/recent', adminRecentActivityHandler);
adminActivityRouter.get('/customers/:id/timeline', adminCustomerTimelineHandler);

// Phase 3C business growth analytics (admin-only aggregate reads).
adminActivityRouter.get('/analytics/products', adminAnalyticsProductsHandler);
adminActivityRouter.get('/analytics/funnel', adminAnalyticsFunnelHandler);
adminActivityRouter.get('/analytics/trends', adminAnalyticsTrendsHandler);
adminActivityRouter.get('/analytics/traffic', adminAnalyticsTrafficHandler);
adminActivityRouter.get('/analytics/search', adminAnalyticsSearchHandler);

// Phase 3D customer insights (admin-only aggregate reads).
adminActivityRouter.get('/analytics/cart-abandonment', adminAnalyticsCartAbandonmentHandler);
adminActivityRouter.get('/analytics/customer-segments', adminAnalyticsCustomerSegmentsHandler);
