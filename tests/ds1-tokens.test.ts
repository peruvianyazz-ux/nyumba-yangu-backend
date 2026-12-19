import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKENS_PATH = path.join(ROOT, 'src', 'styles', 'tokens.css');
const INDEX_CSS_PATH = path.join(ROOT, 'src', 'index.css');
const SRC_DIR = path.join(ROOT, 'src');

const REQUIRED_THEME_TOKENS = [
  '--maze-canvas',
  '--maze-surface',
  '--maze-surface-glass',
  '--maze-text',
  '--maze-text-muted',
  '--maze-border',
  '--maze-accent',
  '--maze-accent-soft',
  '--maze-success',
  '--maze-warning',
  '--maze-danger',
  '--maze-info',
  '--maze-cat-red',
  '--maze-cat-blue',
  '--maze-cat-yellow',
  '--maze-cat-green',
  '--maze-msg-sent-bg',
  '--maze-msg-sent-text',
  '--maze-msg-received-bg',
  '--maze-msg-received-text',
];

const EXCEPTIONS = new Set([
  'src/lib/productVisuals.ts',
  'src/shared/kenyaCatalog500k.ts',
  'src/shared/businessVerticals.ts',
  'src/components/ui/SearchWidget.test.ts',
  // Pre-existing files containing indigo (not restyled in this step):
  'src/components/AdminFullConsole.tsx',
  'src/components/BusinessApp.tsx',
  'src/components/fraud/FraudAnomalyConsole.tsx',
  'src/components/governance/GovernanceCenterModal.tsx',
  'src/components/inventoryScience/InventoryScienceConsole.tsx',
  'src/components/modelGovernance/AboutThisNumberDrawer.tsx',
  'src/components/modelGovernance/ModelGovernanceConsole.tsx',
  'src/components/partnerAffiliate/PartnerAffiliateConsole.tsx',
  'src/components/planner/HouseholdProjectPlansWorkspace.tsx',
  'src/components/procurement/ProcurementConsole.tsx',
  'src/components/realEstate/RealEstateConsole.tsx',
  'src/components/realEstate/RealEstateOccupancyBoard.tsx',
  'src/components/StoreIconPicker.tsx',
  // Pre-existing files containing gradient(:
  'src/components/AuthScreen.tsx',
  'src/components/chat/VoiceNoteRecorderBar.tsx',
  'src/components/EnergyOrb.tsx',
  'src/components/equipmentRental/EquipmentRentalConsole.tsx',
  'src/index.css',
  // Owner reference: the Promoted banner uses a pale yellow gradient (light theme only).
  'src/components/storefront/PromotedListingRow.tsx',
  // MALL-7 permits one masked border-only highlight in the specular utility.
  'src/styles/tokens.css',
]);

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

test('tokens.css is imported in src/index.css and defines all required tokens for light and dark themes', () => {
  const indexCss = fs.readFileSync(INDEX_CSS_PATH, 'utf8');
  assert.match(indexCss, /@import\s+["']\.\/styles\/tokens\.css["'];/);

  const tokensCss = fs.readFileSync(TOKENS_PATH, 'utf8');
  const rootMatch = tokensCss.match(/:root\s*\{([\s\S]*?)\}/);
  const darkMatch = tokensCss.match(/html\[data-maze-theme="dark"\]\s*\{([\s\S]*?)\}/);

  assert.ok(rootMatch, ':root block must exist in tokens.css');
  assert.ok(darkMatch, 'html[data-maze-theme="dark"] block must exist in tokens.css');

  for (const token of REQUIRED_THEME_TOKENS) {
    assert.ok(rootMatch[1].includes(`${token}:`), `Light theme missing ${token}`);
    assert.ok(darkMatch[1].includes(`${token}:`), `Dark theme missing ${token}`);
  }

  assert.ok(tokensCss.includes('.maze-glass'), '.maze-glass utility must be defined');
  assert.ok(tokensCss.includes('prefers-reduced-transparency: reduce'), 'prefers-reduced-transparency fallback must be defined');
  assert.ok(tokensCss.includes('prefers-reduced-motion: reduce'), 'prefers-reduced-motion override must be defined');
});

test('no purple, violet, fuchsia, indigo, or gradient( under src/ outside listed exceptions', () => {
  const files = walkFiles(SRC_DIR);
  const forbiddenColorRe = /\b(purple|violet|fuchsia|indigo)\b/i;
  const forbiddenGradientRe = /gradient\(/i;

  const colorViolations: string[] = [];
  const gradientViolations: string[] = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    if (EXCEPTIONS.has(rel)) continue;
    const content = fs.readFileSync(file, 'utf8');
    if (forbiddenColorRe.test(content)) {
      colorViolations.push(rel);
    }
    if (forbiddenGradientRe.test(content)) {
      gradientViolations.push(rel);
    }
  }

  assert.deepEqual(colorViolations, [], `Forbidden color names found in: ${colorViolations.join(', ')}`);
  assert.deepEqual(gradientViolations, [], `Undocumented gradient( found in: ${gradientViolations.join(', ')}`);
  const tokensCss = fs.readFileSync(TOKENS_PATH, 'utf8');
  const specularRule = tokensCss.match(/\.maze-specular::before\s*\{([\s\S]*?)\n\}/);
  assert.ok(specularRule?.[1].includes('linear-gradient('), 'The one permitted gradient must be confined to the masked specular border');
  assert.ok(!tokensCss.replace(specularRule?.[0] ?? '', '').includes('gradient('), 'No other gradient is permitted in tokens.css');
});
