import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  CANONICAL_ROLE_PERMISSIONS,
  evaluatePermission,
  type PermissionEvaluationContext,
} from './permissions.ts';

const WORKER_MODULES_DIR = path.resolve(process.cwd(), 'worker/modules');

const BUSINESS_OWNED_TABLES = [
  'vendor_skus',
  'vendor_stock_levels',
  'vendor_sales',
  'vendor_sale_lines',
  'vendor_restocks',
  'vendor_restock_lines',
  'b2b_orders',
  'b2b_order_lines',
  'coa_accounts',
  'journal_entries',
  'journal_lines',
  'account_balances',
  'fixed_assets',
  'devices',
  'sync_idempotency',
  'businesses',
  'legal_entities',
  'branches',
  'warehouses',
  'departments',
  'terminals',
  'role_assignments',
  'migration_progress',
  'shop_staff',
  'organisations',
] as const;

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

function extractPrepareCalls(source: string): Array<{ sql: string; line: number }> {
  const results: Array<{ sql: string; line: number }> = [];
  const prepareRegex = /\.prepare\s*\(\s*(['"`])([\s\S]*?)\1/g;
  for (const match of source.matchAll(prepareRegex)) {
    const idx = match.index ?? 0;
    const line = source.slice(0, idx).split('\n').length;
    results.push({ sql: match[2], line });
  }
  return results;
}

function queryHasTenantFilter(sql: string): boolean {
  const normalized = sql.replace(/\s+/g, ' ').trim();
  const lower = normalized.toLowerCase();

  // Direct business_id column in WHERE / ON / INSERT / SET / JOIN
  if (/\bbusiness_id\b/.test(lower)) {
    return true;
  }
  // Legacy shop_staff uses shop_uid as its business_id tenant key
  if (/\bfrom\s+shop_staff\b|\binto\s+shop_staff\b|\bupdate\s+shop_staff\b/.test(lower)) {
    return /\bshop_uid\b/.test(lower);
  }
  // sessions.uid is the business owner UID / business ID for staff sessions.
  if (/\\bfrom\\s+sessions\\b/.test(lower)) {
    return /\\b(?:[a-z_][a-z0-9_]*\\.)?uid\\s*=\\s*\\?/.test(lower);
  }
  // businesses table uses id = business_id (1:1 to owner_uid)
  if (/\bfrom\s+businesses\b/.test(lower)) {
    return /\bid\s*=\s*\?|\bb\.id\s*=\s*\?/.test(lower);
  }
  // Owner hierarchy bootstrap is tenant-bound through the authenticated users.uid = ?.
  // It creates only that owner's organisation/business rows, not arbitrary tenant data.
  if (/\binto\s+(?:organisations|legal_entities|businesses)\b/.test(lower) && /\bfrom\s+users\b/.test(lower)) {
    return /\bu\.uid\s*=\s*\?/.test(lower);
  }
  // organisations joined through businesses where b.id = ?
  if (/\bfrom\s+organisations\b/.test(lower)) {
    return /\bjoin\s+businesses\b[\s\S]*\bb\.id\s*=\s*\?|\bowner_uid\s*=/.test(lower);
  }
  return false;
}

test('every business-owned D1 query in worker/modules enforces a business_id tenant filter', () => {
  const files = walkTsFiles(WORKER_MODULES_DIR);
  assert.ok(files.length > 0, 'Expected worker module TypeScript files');

  let auditedQueryCount = 0;
  const violations: string[] = [];

  for (const filePath of files) {
    const src = fs.readFileSync(filePath, 'utf8');
    const relPath = path.relative(process.cwd(), filePath);
    const prepares = extractPrepareCalls(src);

    for (const { sql, line } of prepares) {
      const lower = sql.toLowerCase();
      const touchesBusinessOwned =
        BUSINESS_OWNED_TABLES.some((tbl) => new RegExp(`\\b${tbl}\\b`, 'i').test(lower)) ||
        /\bfrom\s+\$\{table\}|\binto\s+\$\{table\}|\bupdate\s+\$\{table\}/i.test(lower);

      if (!touchesBusinessOwned) continue;
      auditedQueryCount += 1;

      if (!queryHasTenantFilter(sql)) {
        violations.push(`${relPath}:${line} -> ${sql.replace(/\s+/g, ' ').slice(0, 140)}`);
      }
    }
  }

  assert.ok(auditedQueryCount >= 30, `Expected >= 30 audited business-owned queries, saw ${auditedQueryCount}`);
  assert.deepEqual(violations, [], `Found business-owned queries missing business_id filter:\n${violations.join('\n')}`);
});

test('evaluatePermission enforces organisation, entity, business, and branch RBAC scopes', () => {
  const branchCtx: PermissionEvaluationContext = {
    uid: 'biz_1',
    business_id: 'biz_1',
    organisation_id: 'org_biz_1',
    legal_entity_id: 'ent_1',
    role: 'manager',
    branch_ids: ['main', 'br_west', 'br_cbd'],
    branch_legal_entity_map: {
      main: 'ent_1',
      br_west: 'ent_1',
      br_cbd: 'ent_2',
    },
    assignments: [
      {
        id: 'ra_mgr_west',
        business_id: 'biz_1',
        subject_uid: 'staff_1',
        subject_type: 'staff',
        staff_id: 'staff_1',
        role_id: 'manager',
        scope_type: 'branch',
        scope_id: 'br_west',
        active: true,
        permissions: [...CANONICAL_ROLE_PERMISSIONS.manager],
      },
    ],
  };

  // Branch-scoped assignment allows Westlands, denies CBD, denies unscoped branchless action
  assert.equal(evaluatePermission(branchCtx, 'sales.void', 'br_west').allowed, true);
  assert.equal(evaluatePermission(branchCtx, 'sales.discount', 'br_west').allowed, true);
  assert.equal(evaluatePermission(branchCtx, 'purchases.approve', 'br_west').allowed, true);
  assert.equal(evaluatePermission(branchCtx, 'sales.void', 'br_cbd').allowed, false);
  assert.equal(evaluatePermission(branchCtx, 'reports.view').allowed, false);

  // Foreign branch rejected immediately even with business-level permission
  assert.equal(evaluatePermission(branchCtx, 'sales.void', 'br_foreign').allowed, false);

  // Entity-scoped accountant only accesses branches under ent_1, not ent_2
  const entityAccountantCtx: PermissionEvaluationContext = {
    ...branchCtx,
    role: 'accountant',
    assignments: [
      {
        id: 'ra_acc_ent1',
        business_id: 'biz_1',
        subject_uid: 'staff_acc',
        subject_type: 'staff',
        staff_id: 'staff_acc',
        role_id: 'accountant',
        scope_type: 'entity',
        scope_id: 'ent_1',
        active: true,
        permissions: [...CANONICAL_ROLE_PERMISSIONS.accountant],
      },
    ],
  };
  assert.equal(evaluatePermission(entityAccountantCtx, 'ledger.post', 'br_west').allowed, true);
  assert.equal(evaluatePermission(entityAccountantCtx, 'reports.view', 'main').allowed, true);
  assert.equal(evaluatePermission(entityAccountantCtx, 'ledger.post', 'br_cbd').allowed, false);
  assert.equal(evaluatePermission(entityAccountantCtx, 'sales.void', 'br_west').allowed, false);
  assert.equal(evaluatePermission(entityAccountantCtx, 'staff.manage', 'br_west').allowed, false);

  // Organisation-scoped owner grants across branches and preserves legacy colon aliases
  const orgOwnerCtx: PermissionEvaluationContext = {
    ...branchCtx,
    role: 'owner',
    assignments: [
      {
        id: 'ra_owner_org',
        business_id: 'biz_1',
        subject_uid: 'biz_1',
        subject_type: 'user',
        staff_id: null,
        role_id: 'owner',
        scope_type: 'organisation',
        scope_id: 'org_biz_1',
        active: true,
        permissions: [...CANONICAL_ROLE_PERMISSIONS.owner],
      },
    ],
  };
  assert.equal(evaluatePermission(orgOwnerCtx, 'staff.manage').allowed, true);
  assert.equal(evaluatePermission(orgOwnerCtx, 'sales.void', 'br_cbd').allowed, true);
  assert.equal(evaluatePermission(orgOwnerCtx, 'sales:write', 'main').allowed, true);
  assert.equal(evaluatePermission(orgOwnerCtx, 'admin:read').allowed, false);
});
