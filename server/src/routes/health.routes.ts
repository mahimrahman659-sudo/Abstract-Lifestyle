import { Router } from 'express';
import { getHealth, getShippingConfigHandler } from '../controllers/health.controller.js';

export const healthRouter: Router = Router();

healthRouter.get('/health', getHealth);
healthRouter.get('/shipping-config', getShippingConfigHandler);
