import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BUSINESS_VERTICALS } from '../src/shared/businessVerticals.ts';
import { CANONICAL_PERMISSION_KEYS } from '../src/shared/orgRbac/permissions.ts';
import { ROUTE_POLICIES } from '../worker/modules/_shared/routePolicies.ts';
import {
  CORE_ROLES, DUTY_CONFLICTS, PERMISSION_AREAS, PERMISSION_KEYS, PERMISSION_REGISTRY, SIZE_TEMPLATES,
  VERTICAL_PRESETS, findConflicts, mergeIsAllowed,
} from '../src/shared/orgRegistry/index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MATRIX_DOC = path.join(ROOT, 'docs/maze/permission-matrix.md');
const EXISTING_DOC = path.join(ROOT, 'docs/maze/permissions-existing.md');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (e.name.endsWith('.ts')) out.push(f);
  }
  return out;
}

function usedKeysInWorker(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of walk(path.join(ROOT, 'worker'))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/requirePermission\(\s*\w+\s*,\s*'([a-z_.]+)'/g)) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  }
  return counts;
}

function buildMatrixDoc(): string {
  const lines: string[] = [
    '# Permission matrix (generated)', '',
    'Generated from `src/shared/orgRegistry`. Do not edit by hand: run the test with `UPDATE_ORG_REGISTRY_DOCS=1`.', '',
    'Planned keys are not enforced by any route yet. This is a design record, not current behaviour.', '',
    '## Core roles by permission', '',
    `| Permission | Area | Enforced | ${CORE_ROLES.map((r) => r.id).join(' | ')} |`,
    `|---|---|---|${CORE_ROLES.map(() => '---').join('|')}|`,
  ];
  for (const p of PERMISSION_REGISTRY) {
    lines.push(`| ${p.key} | ${p.area} | ${p.enforced ? 'yes' : 'planned'} | ${CORE_ROLES.map((r) => (r.permissions.includes(p.key) ? 'x' : '')).join(' | ')} |`);
  }
  lines.push('', '## Roles', '', '| Role | Parent | Scope | Auth | Approval limit (KES minor) | Restrictions |', '|---|---|---|---|---|---|');
  for (const r of CORE_ROLES) lines.push(`| ${r.id} | ${r.parent ?? '-'} | ${r.scope} | ${r.auth} | ${r.approvalLimitMinor ?? '-'} | ${r.restrictions.join('; ') || '-'} |`);
  lines.push('', '## Separation-of-duty pairs', '', '| A | B | Why |', '|---|---|---|');
  for (const c of DUTY_CONFLICTS) lines.push(`| ${c.a} | ${c.b} | ${c.reason} |`);
  lines.push('', '## Business sizes', '', '| Size | Default roles | Allowed merges |', '|---|---|---|');
  for (const s of SIZE_TEMPLATES) lines.push(`| ${s.id} | ${s.roles.join(', ')} | ${s.mergeable.map(([a, b]) => `${a}+${b}`).join(', ') || '-'} |`);
  lines.push('', '## Verticals', '', 'Extra roles are empty until the owner supplies that vertical role list (docs/maze/ROLE_PRESETS_INPUT.md).', '',
    '| Vertical | Status | Extra roles | Licensed roles |', '|---|---|---|---|');
  for (const v of VERTICAL_PRESETS) lines.push(`| ${v.id} | ${v.status} | ${v.extraRoles.map((r) => r.id).join(', ') || '-'} | ${v.licensedRoles.map((l) => `${l.role} (${l.licence})`).join(', ') || '-'} |`);
  return `${lines.join('\n')}\n`;
}

function buildExistingDoc(): string {
  const used = usedKeysInWorker();
  const routeKeys = new Map<string, number>();
  for (const p of Object.values(ROUTE_POLICIES)) {
    for (const k of [p.permission, ...(p.anyPermission || []), ...(p.allPermissions || [])]) if (k) routeKeys.set(k, (routeKeys.get(k) || 0) + 1);
  }
  const keys = [...new Set([...used.keys(), ...routeKeys.keys(), ...CANONICAL_PERMISSION_KEYS])].sort();
  const lines = ['# Permission keys in use today (generated)', '', 'Counts of `requirePermission(ctx, key)` calls under worker/ and route policies in routePolicies.ts.', '',
    '| Key | requirePermission calls | route policies |', '|---|---|---|'];
  for (const k of keys) lines.push(`| ${k} | ${used.get(k) || 0} | ${routeKeys.get(k) || 0} |`);
  return `${lines.join('\n')}\n`;
}

test('docs are generated from the registry and in sync', () => {
  const update = process.env.UPDATE_ORG_REGISTRY_DOCS === '1';
  for (const [file, text] of [[MATRIX_DOC, buildMatrixDoc()], [EXISTING_DOC, buildExistingDoc()]] as const) {
    if (update) fs.writeFileSync(file, text);
    assert.equal(fs.readFileSync(file, 'utf8'), text, `${path.basename(file)} is stale; rerun with UPDATE_ORG_REGISTRY_DOCS=1`);
  }
});

test('every vertical id has exactly one preset', () => {
  const ids = BUSINESS_VERTICALS.map((v) => v.id);
  assert.equal(ids.length, 21);
  assert.deepEqual(VERTICAL_PRESETS.map((v) => v.id), ids);
});

test('business owner role excludes platform administration but retains business subscription billing', () => {
  const owner = CORE_ROLES.find((r) => r.id === 'owner');
  assert.ok(owner);
  for (const key of ['admin.catalog', 'migration.read', 'migration.write']) {
    assert.equal(owner.permissions.includes(key), false, `owner must not hold ${key}`);
  }
  assert.equal(owner.permissions.includes('settings.subscription'), true, 'owner must retain business subscription checkout');
});

test('no role references an unknown permission and registry keys are unique', () => {
  assert.equal(PERMISSION_KEYS.size, PERMISSION_REGISTRY.length, 'duplicate registry key');
  for (const a of PERMISSION_REGISTRY) assert.ok(PERMISSION_AREAS.includes(a.area), a.key);
  for (const r of CORE_ROLES) for (const p of r.permissions) assert.ok(PERMISSION_KEYS.has(p), `${r.id} -> ${p}`);
  for (const v of VERTICAL_PRESETS) for (const r of v.extraRoles) for (const p of r.permissions) assert.ok(PERMISSION_KEYS.has(p), `${v.id}/${r.id} -> ${p}`);
  for (const c of DUTY_CONFLICTS) assert.ok(PERMISSION_KEYS.has(c.a) && PERMISSION_KEYS.has(c.b), `${c.a}/${c.b}`);
});

test('no non-owner role or vertical role combines conflicting duties', () => {
  for (const r of CORE_ROLES.filter((x) => !x.soleAuthority)) assert.deepEqual(findConflicts(r.permissions), [], r.id);
  for (const v of VERTICAL_PRESETS) for (const r of v.extraRoles) assert.deepEqual(findConflicts(r.permissions), [], `${v.id}/${r.id}`);
});

test('role tree is valid: known parents, no cycles, one root', () => {
  const ids = new Set(CORE_ROLES.map((r) => r.id));
  assert.equal(CORE_ROLES.filter((r) => r.parent === null).length, 1);
  for (const r of CORE_ROLES) {
    if (r.parent) assert.ok(ids.has(r.parent), `${r.id} parent ${r.parent}`);
    let cur: string | null = r.id; let hops = 0;
    while (cur && hops < 20) { cur = CORE_ROLES.find((x) => x.id === cur)?.parent ?? null; hops += 1; }
    assert.equal(cur, null, `${r.id} has a parent cycle`);
  }
});

test('every permission key used by route policies and requirePermission exists as an enforced registry key', () => {
  const enforced = new Set(PERMISSION_REGISTRY.filter((p) => p.enforced).map((p) => p.key));
  for (const k of CANONICAL_PERMISSION_KEYS) assert.ok(enforced.has(k), `canonical key ${k} missing`);
  for (const p of Object.values(ROUTE_POLICIES)) {
    for (const k of [p.permission, ...(p.anyPermission || []), ...(p.allPermissions || [])]) if (k) assert.ok(enforced.has(k), `route policy key ${k}`);
  }
  for (const k of usedKeysInWorker().keys()) assert.ok(enforced.has(k), `requirePermission key ${k}`);
});

test('size templates use known roles and their allowed merges respect the duty conflicts', () => {
  const ids = new Set(CORE_ROLES.map((r) => r.id));
  for (const s of SIZE_TEMPLATES) {
    for (const r of s.roles) assert.ok(ids.has(r), `${s.id}: ${r}`);
    for (const [a, b] of s.mergeable) {
      const m = mergeIsAllowed(a, b);
      assert.ok(m.allowed, `${s.id}: ${a}+${b} -> ${m.reasons.join('; ')}`);
    }
  }
  assert.equal(mergeIsAllowed('procurement', 'stock_controller').allowed, false);
  assert.equal(mergeIsAllowed('cashier', 'accountant').allowed, false);
});

test('vertical presets carry the owner role lists and the licensed roles', () => {
  const total = VERTICAL_PRESETS.reduce((n, v) => n + v.extraRoles.length, 0);
  assert.equal(VERTICAL_PRESETS.length, 21);
  assert.equal(total, 157);
  const ids = VERTICAL_PRESETS.flatMap((v) => v.extraRoles.map((r) => r.id));
  assert.equal(new Set(ids).size, ids.length, 'vertical role ids are unique');
  const rx = VERTICAL_PRESETS.find((x) => x.id === 'Pharmacy & Chemists');
  assert.equal(rx?.licensedRoles.length, 3);
  assert.equal(VERTICAL_PRESETS.find((x) => x.id === 'Agrovet & Farm')?.licensedRoles.length, 2);
  for (const v of VERTICAL_PRESETS) for (const r of v.extraRoles) {
    assert.ok(CORE_ROLES.some((c) => c.id === r.parent), `${r.id} reports to a known core role`);
    assert.deepEqual([...r.permissions], [], `${r.id} has no owner-assigned permissions yet`);
  }
});
