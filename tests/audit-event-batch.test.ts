import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  appendAuditEventsD1,
} from '../worker/modules/governance/enforce.ts';
import {
  verifyAuditEventChain,
  type AuditEventRecord,
} from '../src/shared/governance/auditChain.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import type { Env } from '../worker/index.ts';

test('appendAuditEventsD1 batches events while preserving each business hash chain', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    applySqliteMigrations(sqlite);
    const db = createSqliteD1Adapter(sqlite) as unknown as Env['DB'];
    const appended = await appendAuditEventsD1(db, [
      {
        businessId: 'biz_a',
        branchId: 'branch_a',
        eventType: 'TEST_ONE',
        entityType: 'test',
        entityId: 'a1',
        actorUid: 'test',
        payload: { ordinal: 1 },
        createdAt: '2026-12-19T00:00:00.000Z',
      },
      {
        businessId: 'biz_b',
        branchId: 'branch_b',
        eventType: 'TEST_OTHER_BUSINESS',
        entityType: 'test',
        entityId: 'b1',
        actorUid: 'test',
        payload: { ordinal: 1 },
        createdAt: '2026-12-19T00:00:01.000Z',
      },
      {
        businessId: 'biz_a',
        branchId: 'branch_a',
        eventType: 'TEST_TWO',
        entityType: 'test',
        entityId: 'a2',
        actorUid: 'test',
        payload: { ordinal: 2 },
        createdAt: '2026-12-19T00:00:02.000Z',
      },
    ]);

    assert.equal(appended.length, 3);
    const rowsA = sqlite.prepare(
      'SELECT * FROM audit_events WHERE business_id = ? ORDER BY seq ASC'
    ).all('biz_a') as unknown as AuditEventRecord[];
    const rowsB = sqlite.prepare(
      'SELECT * FROM audit_events WHERE business_id = ? ORDER BY seq ASC'
    ).all('biz_b') as unknown as AuditEventRecord[];
    assert.deepEqual(rowsA.map((row) => row.seq), [1, 2]);
    assert.deepEqual(rowsB.map((row) => row.seq), [1]);
    assert.equal((await verifyAuditEventChain(rowsA)).valid, true);
    assert.equal((await verifyAuditEventChain(rowsB)).valid, true);
    assert.equal(rowsA[1].prev_hash, rowsA[0].event_hash);

    // Concurrent appenders may observe the same tail; the losing batch must retry
    // from the winner's new tail rather than fork the per-business sequence.
    await Promise.all([
      appendAuditEventsD1(db, [{
        businessId: 'biz_a',
        branchId: 'branch_a',
        eventType: 'TEST_CONCURRENT_A',
        entityType: 'test',
        entityId: 'a3',
        actorUid: 'test',
        payload: { ordinal: 3 },
        createdAt: '2026-12-19T00:00:03.000Z',
      }]),
      appendAuditEventsD1(db, [{
        businessId: 'biz_a',
        branchId: 'branch_a',
        eventType: 'TEST_CONCURRENT_B',
        entityType: 'test',
        entityId: 'a4',
        actorUid: 'test',
        payload: { ordinal: 4 },
        createdAt: '2026-12-19T00:00:04.000Z',
      }]),
    ]);
    const concurrentRows = sqlite.prepare(
      'SELECT * FROM audit_events WHERE business_id = ? ORDER BY seq ASC'
    ).all('biz_a') as unknown as AuditEventRecord[];
    assert.deepEqual(concurrentRows.map((row) => row.seq), [1, 2, 3, 4]);
    assert.equal((await verifyAuditEventChain(concurrentRows)).valid, true);
  } finally {
    sqlite.close();
  }
});
