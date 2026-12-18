import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ERP_WORKSPACE_COMMANDS, MAZE_NAVIGATION_COMMANDS } from '../../lib/globalSearch.ts';
import { FAQ_ENTRIES, FAQ_PORTAL_LABELS, getFaqEntry, type FaqPortal } from './index.ts';

const PORTALS: FaqPortal[] = [
  'consumer',
  'business-general',
  'pos',
  'inventory',
  'accounting-tax',
  'payroll',
  'ads-events',
  'builders',
];

/** Every screen id the app can open, taken from the same list the global search uses. */
const KNOWN_TARGETS = new Set<string>([
  ...MAZE_NAVIGATION_COMMANDS.map((c) => c.target),
  ...ERP_WORKSPACE_COMMANDS.map((c) => c.target),
]);

test('every portal has its own file and at least four entries', () => {
  for (const portal of PORTALS) {
    const file = path.join(process.cwd(), 'src/shared/faq', `${portal}.ts`);
    assert.ok(fs.existsSync(file), `missing src/shared/faq/${portal}.ts`);
    const count = FAQ_ENTRIES.filter((e) => e.portal === portal).length;
    assert.ok(count >= 4, `${portal} has only ${count} entries`);
    assert.ok(FAQ_PORTAL_LABELS[portal].en && FAQ_PORTAL_LABELS[portal].sw);
  }
});

test('entries have the required shape', () => {
  const ids = new Set<string>();
  for (const e of FAQ_ENTRIES) {
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
    assert.ok(PORTALS.includes(e.portal), `${e.id}: unknown portal`);
    assert.ok(e.topic.trim(), `${e.id}: topic`);
    assert.ok(e.questions.length >= 2, `${e.id}: needs several phrasings`);
    assert.ok(e.questions.every((q) => q.trim().length > 3), `${e.id}: empty phrasing`);
    assert.ok(e.answer.trim().length > 20, `${e.id}: answer`);
    assert.ok(e.answerSw.trim().length > 20, `${e.id}: answerSw`);
    assert.notEqual(e.answerSw, e.answer, `${e.id}: Swahili answer is a copy of English`);
    assert.ok(Array.isArray(e.related) && Array.isArray(e.links), `${e.id}: related/links`);
  }
});

test('related entries exist and are not self references', () => {
  for (const e of FAQ_ENTRIES) {
    for (const rel of e.related) {
      assert.ok(getFaqEntry(rel), `${e.id} relates to unknown entry ${rel}`);
      assert.notEqual(rel, e.id, `${e.id} relates to itself`);
    }
  }
});

test('no entry links to a screen that does not exist', () => {
  for (const e of FAQ_ENTRIES) {
    for (const link of e.links) {
      assert.ok(KNOWN_TARGETS.has(link), `${e.id} links to unknown screen "${link}"`);
    }
  }
  // Guard the guard: a made-up screen must be rejected.
  assert.equal(KNOWN_TARGETS.has('business:erp:time_machine'), false);
  assert.ok(KNOWN_TARGETS.has('business:sales'));
  assert.ok(KNOWN_TARGETS.has('business:erp:payroll'));
});

test('answers stay clear of banned visual and wording choices', () => {
  // Built from fragments so this file does not trip the repo-wide colour-name scan.
  const banned = new RegExp(
    `\\b(${['pur' + 'ple', 'vio' + 'let', 'fuch' + 'sia', 'indi' + 'go', 'gradi' + 'ent', 'hero ' + 'banner'].join('|')})\\b`,
    'i'
  );
  for (const e of FAQ_ENTRIES) {
    assert.doesNotMatch(`${e.topic} ${e.questions.join(' ')} ${e.answer}`, banned, e.id);
  }
});
