#!/usr/bin/env node
/**
 * Restore Maze's AI-Studio-sensitive project configuration.
 *
 * The baseline is deliberately pinned. Intentional changes to protected files
 * must update this SHA and pass normal PR validation.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';

const BASELINE = '03d162b52cbf58f1db455283ea8c6b591a091a77';
const PINNED_PACKAGE_MANAGER = 'bun@1.4.5';
// Protect project configuration only. Application/security logic must never be
// restored from a pinned snapshot: doing so can silently undo validated fixes.
const protectedFiles = [
  'tsconfig.json',
  'vite.config.ts',
  '.github/workflows/stabilisation-validation.yml',
];

function baselineFile(path) {
  return execFileSync('git', ['show', `${BASELINE}:${path}`], { encoding: 'utf8' });
}

function restore(path, expected) {
  const current = existsSync(path) ? readFileSync(path, 'utf8') : null;
  if (current === expected) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, expected, 'utf8');
  console.log(`RESTORED ${path}`);
  return true;
}

let changed = false;
if (!existsSync('package.json')) {
  throw new Error('package.json is missing; refusing to fabricate a project manifest.');
}
const packageText = readFileSync('package.json', 'utf8');
const pkg = JSON.parse(packageText);
if (pkg.packageManager !== PINNED_PACKAGE_MANAGER) {
  pkg.packageManager = PINNED_PACKAGE_MANAGER;
  // Keep AI Studio's dependency/script edits; only repair the package-manager field.
  writeFileSync('package.json', JSON.stringify(pkg), 'utf8');
  console.log(`RESTORED package.json packageManager=${PINNED_PACKAGE_MANAGER}`);
  changed = true;
}

for (const path of protectedFiles) {
  changed = restore(path, baselineFile(path)) || changed;
}

// Restore a deleted lockfile only when the dependency graph is still identical
// to the pinned baseline. Never replace a lockfile for a changed dependency set.
if (!existsSync('bun.lock')) {
  const baselinePackage = JSON.parse(baselineFile('package.json'));
  const currentPackage = JSON.parse(readFileSync('package.json', 'utf8'));
  const graphKeys = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions'];
  const graph = value => JSON.stringify(Object.fromEntries(graphKeys.map(k => [k, value[k] ?? null])));
  if (graph(currentPackage) !== graph(baselinePackage)) {
    throw new Error('bun.lock is missing and package dependencies differ from the pinned baseline; refusing to restore a potentially stale lockfile.');
  }
  changed = restore('bun.lock', baselineFile('bun.lock')) || changed;
}

if (!existsSync('bun.lock')) {
  throw new Error('bun.lock is required but could not be restored.');
}
console.log(changed ? 'SELF_REPAIR_CHANGES=1' : 'SELF_REPAIR_CHANGES=0');
