import './setup-env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { Types } from 'mongoose';
import {
  AUDIT_PAGE_MAX,
  AUDIT_RESULT_COUNT_MAX,
  adminAccessAuditRecordSchema,
  clampAuditMetadata,
} from '../src/schemas/admin-access-audit.schema.js';
import { AdminAccessAuditModel } from '../src/models/admin-access-audit.model.js';
import { recordAdminAccessAudit } from '../src/services/admin-access-audit.service.js';
import {
  connectTestDatabase,
  disconnectTestDatabase,
  resetTestDatabase,
} from './helpers/test-db.js';

/**
 * Phase 2C follow-ups: M-1 (action-specific cross-field validation via Zod
 * superRefine) and L-1 (write-time clamping of bulk metadata).
 */

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const adminId = new Types.ObjectId();
const base = {
  auditId: randomUUID(),
  adminId: adminId.toString(),
  at: new Date(),
  outcome: 'success' as const,
  correlationId: randomUUID(),
};

const parse = (value: Record<string, unknown>) => adminAccessAuditRecordSchema.parse(value);

describe('Phase 2C follow-up M-1 — cross-field audit record validation (unit)', () => {
  it('accepts correct LIST records (require resultCount + page, forbid targets)', () => {
    const parsed = parse({
      ...base,
      action: 'customer.list.viewed',
      resultCount: 12,
      page: 2,
    });
    assert.equal(parsed.action, 'customer.list.viewed');
    assert.equal(parsed.resultCount, 12);
    assert.equal(parsed.page, 2);
    assert.doesNotThrow(() =>
      parse({ ...base, auditId: randomUUID(), action: 'order.list.viewed', resultCount: 0, page: 1 }),
    );
  });

  it('accepts correct INDIVIDUAL records with only their target id', () => {
    const target = new Types.ObjectId().toString();
    for (const action of ['customer.timeline.viewed', 'customer.detail.viewed']) {
      assert.doesNotThrow(() =>
        parse({ ...base, auditId: randomUUID(), action, targetCustomerId: target }),
      );
    }
    assert.doesNotThrow(() =>
      parse({
        ...base,
        auditId: randomUUID(),
        action: 'order.detail.viewed',
        targetOrderId: new Types.ObjectId().toString(),
      }),
    );
  });

  it('rejects list actions with missing bulk metadata or any target id', () => {
    const target = new Types.ObjectId().toString();
    assert.throws(() => parse({ ...base, action: 'customer.list.viewed', page: 1 }), /resultCount/);
    assert.throws(
      () => parse({ ...base, action: 'order.list.viewed', resultCount: 1 }),
      /page/,
    );
    assert.throws(
      () =>
        parse({
          ...base,
          action: 'customer.list.viewed',
          resultCount: 1,
          page: 1,
          targetCustomerId: target,
        }),
      /must not carry target ids/,
    );
    assert.throws(
      () =>
        parse({
          ...base,
          action: 'order.list.viewed',
          resultCount: 1,
          page: 1,
          targetOrderId: new Types.ObjectId().toString(),
        }),
      /must not carry target ids/,
    );
  });

  it('rejects detail actions with the wrong target or any bulk metadata', () => {
    const target = new Types.ObjectId().toString();
    const orderId = new Types.ObjectId().toString();
    assert.throws(() => parse({ ...base, action: 'customer.detail.viewed' }), /targetCustomerId/);
    assert.throws(
      () => parse({ ...base, action: 'customer.detail.viewed', targetOrderId: orderId }),
      /must not carry targetOrderId/,
    );
    assert.throws(
      () =>
        parse({
          ...base,
          action: 'customer.timeline.viewed',
          targetCustomerId: target,
          resultCount: 3,
        }),
      /must not carry bulk metadata/,
    );
    assert.throws(() => parse({ ...base, action: 'order.detail.viewed' }), /targetOrderId/);
    assert.throws(
      () => parse({ ...base, action: 'order.detail.viewed', targetCustomerId: target }),
      /must not carry targetCustomerId/,
    );
    assert.throws(
      () =>
        parse({
          ...base,
          action: 'order.detail.viewed',
          targetOrderId: orderId,
          page: 4,
        }),
      /must not carry bulk metadata/,
    );
  });

  it('enforces result-count and page limits at the schema boundary', () => {
    const list = { action: 'customer.list.viewed', page: 1 };
    assert.throws(
      () => parse({ ...base, ...list, resultCount: AUDIT_RESULT_COUNT_MAX + 1 }),
      /resultCount/,
    );
    assert.throws(() => parse({ ...base, ...list, resultCount: -1 }), /resultCount/);
    assert.throws(() => parse({ ...base, ...list, resultCount: 1.5 }), /resultCount/);
    assert.throws(() => parse({ ...base, ...list, resultCount: 1, page: 0 }), /page/);
    assert.throws(
      () => parse({ ...base, ...list, resultCount: 1, page: AUDIT_PAGE_MAX + 1 }),
      /page/,
    );
    assert.throws(() => parse({ ...base, action: 'not.a.real.action' }));
    assert.throws(() =>
      parse({
        ...base,
        action: 'order.detail.viewed',
        targetOrderId: new Types.ObjectId().toString(),
        outcome: 'maybe',
      }),
    );
  });

  it('keeps backward compatibility with Phase 2B-shaped records', () => {
    const parsed = parse({
      ...base,
      action: 'customer.timeline.viewed',
      targetCustomerId: new Types.ObjectId().toString(),
    });
    assert.equal(parsed.outcome, 'success');
    assert.match(parsed.auditId, UUID_V4);
    assert.match(parsed.correlationId, UUID_V4);
  });
});

describe('Phase 2C follow-up L-1 — audit metadata clamping (unit)', () => {
  it('clamps out-of-range resultCount and page instead of failing', () => {
    assert.deepEqual(clampAuditMetadata({ resultCount: 9_000_000, page: 5_000_000 }), {
      resultCount: AUDIT_RESULT_COUNT_MAX,
      page: AUDIT_PAGE_MAX,
    });
    assert.deepEqual(clampAuditMetadata({ resultCount: -5, page: -5 }), {
      resultCount: 0,
      page: 1,
    });
    assert.deepEqual(clampAuditMetadata({ resultCount: 7.9, page: 2.2 }), {
      resultCount: 7,
      page: 2,
    });
    assert.deepEqual(clampAuditMetadata({}), {});
    const extreme = clampAuditMetadata({ resultCount: 9_000_000, page: 5_000_000 });
    assert.doesNotThrow(() =>
      parse({ ...base, action: 'customer.list.viewed', ...extreme }),
    );
  });
});

describe('Phase 2C follow-ups — persisted through the durable service (disposable database)', () => {
  before(async () => {
    await connectTestDatabase();
    await AdminAccessAuditModel.syncIndexes();
  });

  beforeEach(async () => {
    await resetTestDatabase();
  });

  after(async () => {
    await disconnectTestDatabase();
  });

  it('persists a list record with EXTREME metadata clamped (L-1: no rejection)', async () => {
    const correlationId = randomUUID();
    const recorded = await recordAdminAccessAudit({
      action: 'customer.list.viewed',
      adminId,
      correlationId,
      outcome: 'success',
      resultCount: 9_000_000,
      page: 5_000_000,
    });
    assert.match(recorded.auditId, UUID_V4);
    const row = await AdminAccessAuditModel.findOne({ correlationId }).lean();
    assert.ok(row, 'clamped record persisted');
    assert.equal(row.resultCount, AUDIT_RESULT_COUNT_MAX, 'clamped to the bound');
    assert.equal(row.page, AUDIT_PAGE_MAX, 'clamped to the bound');
    assert.equal(row.targetCustomerId, undefined);
  });

  it('refuses an inconsistent record and writes nothing (M-1 fail-closed)', async () => {
    const correlationId = randomUUID();
    await assert.rejects(
      recordAdminAccessAudit({
        action: 'customer.list.viewed',
        adminId,
        correlationId,
        outcome: 'success',
        resultCount: 3,
        page: 1,
        targetCustomerId: new Types.ObjectId().toString(),
      }),
      /target|carry/i,
    );
    assert.equal(await AdminAccessAuditModel.countDocuments({}), 0, 'nothing persisted');
  });

  it('persists individual records with only their target id (list vs detail)', async () => {
    const target = new Types.ObjectId();
    await recordAdminAccessAudit({
      action: 'customer.detail.viewed',
      adminId,
      correlationId: randomUUID(),
      outcome: 'success',
      targetCustomerId: target.toString(),
    });
    await recordAdminAccessAudit({
      action: 'order.detail.viewed',
      adminId,
      correlationId: randomUUID(),
      outcome: 'not_found',
      targetOrderId: new Types.ObjectId().toString(),
    });

    const rows = await AdminAccessAuditModel.find({}).lean();
    assert.equal(rows.length, 2);
    const customerRow = rows.find((row) => row.action === 'customer.detail.viewed');
    const orderRow = rows.find((row) => row.action === 'order.detail.viewed');
    assert.ok(customerRow);
    assert.ok(orderRow);
    assert.equal(customerRow.targetCustomerId?.toString(), target.toString());
    assert.equal(customerRow.targetOrderId, undefined, 'customer detail carries no order target');
    assert.equal(customerRow.resultCount, undefined, 'individual records carry no bulk metadata');
    assert.ok(orderRow.targetOrderId, 'order detail carries its target');
    assert.equal(orderRow.targetOrderId.toString().length, 24);
    assert.equal(orderRow.targetCustomerId, undefined, 'order detail carries no customer target');
    assert.equal(orderRow.resultCount, undefined);
    assert.equal(orderRow.outcome, 'not_found');
  });
});
