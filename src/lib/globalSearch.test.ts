import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAZE_NAVIGATION_COMMANDS,
  searchMazeNavigationCommands,
} from './globalSearch.ts';

test('global search finds Business workspace tabs and filters by active portal', () => {
  const results = searchMazeNavigationCommands('POS checkout', ['business']);
  assert.equal(results[0]?.id, 'business.sales');
  assert.equal(results[0]?.target, 'business:sales');
  assert.equal(results.some((item) => item.portal === 'consumer'), false);
  assert.ok(searchMazeNavigationCommands('wholesale orders', ['business']).some((item) => item.id === 'business.b2b'));
});


test('global search limits Business results to role-accessible workspaces', () => {
  const finance = searchMazeNavigationCommands('', ['business-finance']);
  assert.deepEqual(finance.map((item) => item.target), ['business:summary', 'business:erp']);
  const cashier = searchMazeNavigationCommands('', ['business-cashier']);
  assert.deepEqual(cashier.map((item) => item.target), ['business:sales']);
});

test('global search finds exact consumer section names and puts the best match first', () => {
  const results = searchMazeNavigationCommands('Market Prices', ['consumer']);
  assert.equal(results[0]?.id, 'consumer.prices');
  assert.equal(results[0]?.target, 'consumer:prices');
});

test('global search matches all query terms across names and aliases', () => {
  const results = searchMazeNavigationCommands('shopping trip', ['consumer']);
  assert.ok(results.some((item) => item.id === 'consumer.planner'));
  assert.equal(results.some((item) => item.portal === 'business'), false);
});

test('global search respects portal availability and includes shared actions only when allowed', () => {
  const consumerOnly = searchMazeNavigationCommands('account', ['consumer']);
  assert.equal(consumerOnly.length, 0);

  const withShared = searchMazeNavigationCommands('account', ['consumer', 'shared']);
  assert.equal(withShared[0]?.id, 'shared.account');
});

test('global search handles aliases, accents and empty queries deterministically', () => {
  assert.equal(searchMazeNavigationCommands('nyumba yangu', ['cross-portal'])[0]?.id, 'switch.consumer');
  assert.equal(searchMazeNavigationCommands('marketplace', ['consumer'])[0]?.id, 'consumer.mall');
  const all = searchMazeNavigationCommands('');
  assert.deepEqual(all, MAZE_NAVIGATION_COMMANDS.slice(0, 12));
});

test('global search applies safe result limits', () => {
  assert.equal(searchMazeNavigationCommands('', undefined, 3).length, 3);
  assert.equal(searchMazeNavigationCommands('', undefined, -5).length, 0);
  assert.equal(searchMazeNavigationCommands('', undefined, 999).length, 23);
});
