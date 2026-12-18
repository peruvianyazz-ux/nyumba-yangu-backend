import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAQ_ENTRIES } from '../shared/faq/index.ts';
import {
  FAQ_CONFIDENCE_THRESHOLD,
  FAQ_MAX_RESULTS,
  bestFaqAnswer,
  faqAnswerText,
  matchFaq,
  normalise,
  tokenise,
} from './faqMatch.ts';

test('normalise lowercases, strips punctuation and accents, collapses spaces, drops stop words', () => {
  assert.equal(normalise('  How do I   SET my Shop-Location?!  '), 'set shop location');
  assert.equal(normalise('Café, Résumé… prices'), 'cafe resume prices');
  assert.equal(normalise("What's the M-Pesa limit?"), 'm pesa limit');
  assert.equal(normalise('the and of'), '');
  assert.equal(normalise(''), '');
  assert.equal(normalise('Nawezaje kuweka PIN ya mhudumu?'), 'kuweka pin mhudumu');
  assert.deepEqual(tokenise('Prices of stores'), ['price', 'store']);
});

test('threshold and result limit are sane constants', () => {
  assert.ok(FAQ_CONFIDENCE_THRESHOLD > 0 && FAQ_CONFIDENCE_THRESHOLD < 1);
  assert.equal(FAQ_MAX_RESULTS, 3);
});

test('returns at most three matches, best first, with confidence in range', () => {
  const results = matchFaq('how do I record a payment from a customer');
  assert.ok(results.length <= 3);
  for (let i = 1; i < results.length; i += 1) {
    assert.ok(results[i - 1].confidence >= results[i].confidence);
  }
  for (const r of results) assert.ok(r.confidence > 0 && r.confidence <= 1);
});

test('exact stored phrasings reach full confidence', () => {
  for (const entry of FAQ_ENTRIES) {
    const top = matchFaq(entry.questions[0], undefined, 1)[0];
    assert.ok(top, `${entry.id}: no match`);
    assert.equal(top.confidence, 1, `${entry.id}: expected 1, got ${top.confidence}`);
  }
});

const REPHRASED: Array<[string, string]> = [
  ['what do the colored dots on my calendar mean', 'consumer-calendar-dots'],
  ['how can I log a receipt for something I bought', 'consumer-log-purchase'],
  ['find the cheapest store for my shopping list', 'consumer-shopping-trip'],
  ['how do I change language to swahili', 'consumer-language'],
  ['can I sell to a customer on credit', 'pos-credit-sale'],
  ['I forgot my cashier pin', 'pos-staff-pins'],
  ['how do I print the z report at end of day', 'pos-shift-zreport'],
  ['which payment methods does the till accept', 'pos-payments'],
  ['adding a new product to my stock', 'inventory-add-product'],
  ['where do I see products that are running low', 'inventory-low-stock'],
  ['where can I see my profit and loss', 'acct-statements'],
  ['prepare vat return', 'acct-vat-return'],
  ['how do I set up paye nssf and shif', 'payroll-statutory'],
  ['top up ad wallet with mpesa', 'ads-wallet'],
  ['how do I check guests in at the gate', 'events-manage'],
  ['what happens to offcuts after cutting a sheet', 'builders-cutting'],
  ['quote for a contractor from a BOQ', 'builders-boq-quote'],
  ['what happens when my free trial ends', 'business-plans-trial'],
];

test('rephrased questions find the right entry above the threshold', () => {
  for (const [question, expectedId] of REPHRASED) {
    const [top] = matchFaq(question);
    assert.ok(top, `no match for "${question}"`);
    assert.equal(top.entry.id, expectedId, `"${question}" matched ${top.entry.id} (${top.confidence})`);
    assert.ok(
      top.confidence >= FAQ_CONFIDENCE_THRESHOLD,
      `"${question}" confidence ${top.confidence} is below the threshold`
    );
    assert.equal(bestFaqAnswer(question)?.entry.id, expectedId);
  }
});

test('questions outside the app fall below the threshold', () => {
  for (const q of [
    'who won the football match yesterday',
    'what is the capital of france',
    'asdfgh qwerty',
    'tell me a joke',
    '',
    '???',
    'payroll',
  ]) {
    assert.equal(bestFaqAnswer(q), null, `"${q}" should not get an instant answer`);
  }
  assert.deepEqual(matchFaq(''), []);
});

test('Swahili answers are returned when Kiswahili is selected', () => {
  const entry = FAQ_ENTRIES.find((e) => e.id === 'pos-staff-pins');
  assert.ok(entry);
  assert.equal(faqAnswerText(entry, 'en'), entry.answer);
  assert.equal(faqAnswerText(entry, 'sw'), entry.answerSw);
  assert.match(faqAnswerText(entry, 'sw'), /PIN/);
  assert.notEqual(faqAnswerText(entry, 'sw'), faqAnswerText(entry, 'en'));
  for (const e of FAQ_ENTRIES) assert.equal(faqAnswerText(e, 'sw'), e.answerSw);
  // Falls back to English rather than showing nothing.
  assert.equal(faqAnswerText({ ...entry, answerSw: '  ' }, 'sw'), entry.answer);
});

test('a Swahili question can reach a Swahili answer', () => {
  const hit = bestFaqAnswer('PIN ya mhudumu wa till');
  assert.equal(hit?.entry.id, 'pos-staff-pins');
});

test('matching makes no network call', async () => {
  const g = globalThis as Record<string, unknown>;
  const original = { fetch: g.fetch, XMLHttpRequest: g.XMLHttpRequest, WebSocket: g.WebSocket, EventSource: g.EventSource };
  let calls = 0;
  const trap = () => {
    calls += 1;
    throw new Error('network call during FAQ matching');
  };
  g.fetch = trap;
  g.XMLHttpRequest = trap;
  g.WebSocket = trap;
  g.EventSource = trap;
  try {
    matchFaq('how do I change my business type');
    bestFaqAnswer('where is the supplier ledger');
  } finally {
    Object.assign(g, original);
  }
  assert.equal(calls, 0);

  const root = process.cwd();
  const files = [
    'src/lib/faqMatch.ts',
    'src/components/HelpFaqPanel.tsx',
    ...fs.readdirSync(path.join(root, 'src/shared/faq')).filter((f) => !f.endsWith('.test.ts')).map((f) => `src/shared/faq/${f}`),
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/, `${file} must not make network calls`);
    assert.doesNotMatch(source, /from ['"][./]*(lib\/)?api\.ts['"]/, `${file} must not import the API client`);
  }
});
