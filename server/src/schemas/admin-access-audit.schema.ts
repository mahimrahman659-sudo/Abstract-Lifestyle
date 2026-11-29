import { z } from 'zod';

/**
 * Write-path validation for `admin_access_audit` records (Phase 2C follow-up
 * M-1: action-specific cross-field validation via Zod superRefine).
 *
 * The service parses every record through this schema BEFORE persistence, so
 * inconsistent action/field combinations can never be written — closing the
 * defense-in-depth gap where the Mongoose layer accepts them (fields are
 * optional individually for backward compatibility with Phase 2B records).
 *
 * Rules:
 * - closed action + outcome enums (mirroring the model);
 * - LIST actions (`*.list.viewed`): require bounded `resultCount` and `page`,
 *   and must NOT carry target ids (bulk reads never target one row);
 * - INDIVIDUAL actions: require exactly their target id
 *   (`customer.detail|timeline.viewed` ⇒ `targetCustomerId`,
 *    `order.detail.viewed` ⇒ `targetOrderId`) and must NOT carry bulk
 *   metadata or the other target;
 * - UUID v4 `auditId`/`correlationId`, server-side `adminId`/`at` as
 *   ObjectId/Date; no free-text fields exist at all.
 */

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OBJECT_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const AUDIT_RESULT_COUNT_MAX = 1_000_000;
export const AUDIT_PAGE_MAX = 1_000_000;

export const ADMIN_ACCESS_AUDIT_ACTIONS_ZOD = [
  'customer.timeline.viewed',
  'customer.list.viewed',
  'customer.detail.viewed',
  'order.list.viewed',
  'order.detail.viewed',
] as const;

const LIST_ACTIONS = new Set<string>(['customer.list.viewed', 'order.list.viewed']);
const CUSTOMER_TARGET_ACTIONS = new Set<string>([
  'customer.timeline.viewed',
  'customer.detail.viewed',
]);

const baseSchema = z.object({
  auditId: z.string().regex(UUID_V4_PATTERN, 'auditId must be a UUID v4'),
  adminId: z.string().regex(OBJECT_ID_PATTERN, 'adminId must be an ObjectId'),
  action: z.enum(ADMIN_ACCESS_AUDIT_ACTIONS_ZOD),
  targetCustomerId: z
    .string()
    .regex(OBJECT_ID_PATTERN, 'targetCustomerId must be an ObjectId')
    .optional(),
  targetOrderId: z
    .string()
    .regex(OBJECT_ID_PATTERN, 'targetOrderId must be an ObjectId')
    .optional(),
  resultCount: z.number().int().min(0).max(AUDIT_RESULT_COUNT_MAX).optional(),
  page: z.number().int().min(1).max(AUDIT_PAGE_MAX).optional(),
  at: z.date(),
  outcome: z.enum(['success', 'not_found']),
  correlationId: z.string().regex(UUID_V4_PATTERN, 'correlationId must be a UUID v4'),
});

export const adminAccessAuditRecordSchema = baseSchema.superRefine((value, ctx) => {
  const hasTargetCustomer = value.targetCustomerId !== undefined;
  const hasTargetOrder = value.targetOrderId !== undefined;
  const hasBulk = value.resultCount !== undefined || value.page !== undefined;

  if (LIST_ACTIONS.has(value.action)) {
    if (value.resultCount === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resultCount'],
        message: 'list actions require resultCount',
      });
    }
    if (value.page === undefined) {
      ctx.addIssue({ code: 'custom', path: ['page'], message: 'list actions require page' });
    }
    if (hasTargetCustomer || hasTargetOrder) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetCustomerId'],
        message: 'list actions must not carry target ids',
      });
    }
    return;
  }

  if (CUSTOMER_TARGET_ACTIONS.has(value.action)) {
    if (!hasTargetCustomer) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetCustomerId'],
        message: `${value.action} requires targetCustomerId`,
      });
    }
    if (hasTargetOrder) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetOrderId'],
        message: `${value.action} must not carry targetOrderId`,
      });
    }
    if (hasBulk) {
      ctx.addIssue({
        code: 'custom',
        path: ['resultCount'],
        message: `${value.action} must not carry bulk metadata`,
      });
    }
    return;
  }

  // order.detail.viewed
  if (!hasTargetOrder) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetOrderId'],
      message: 'order.detail.viewed requires targetOrderId',
    });
  }
  if (hasTargetCustomer) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetCustomerId'],
      message: 'order.detail.viewed must not carry targetCustomerId',
    });
  }
  if (hasBulk) {
    ctx.addIssue({
      code: 'custom',
      path: ['resultCount'],
      message: 'order.detail.viewed must not carry bulk metadata',
    });
  }
});

export type AdminAccessAuditRecordInput = z.infer<typeof adminAccessAuditRecordSchema>;

/**
 * L-1: write-time clamping for bulk metadata. Query schemas do not upper-
 * bound `page`, and totals could eventually exceed the audit bounds — clamp
 * instead of rejecting a legitimate request (never fail a valid read because
 * of audit-metadata bounds).
 */
export const clampAuditMetadata = (input: {
  resultCount?: number;
  page?: number;
}): { resultCount?: number; page?: number } => ({
  ...(input.resultCount !== undefined
    ? {
        resultCount: Math.min(Math.max(Math.trunc(input.resultCount), 0), AUDIT_RESULT_COUNT_MAX),
      }
    : {}),
  ...(input.page !== undefined
    ? { page: Math.min(Math.max(Math.trunc(input.page), 1), AUDIT_PAGE_MAX) }
    : {}),
});
