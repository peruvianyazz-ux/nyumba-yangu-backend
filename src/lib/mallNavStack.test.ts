import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createMallNavStack,
  type MallHistoryAdapter,
  type MallHistoryState,
  type MallNavScreen,
} from './mallNavStack.ts';

function createFakeHistory(initialState: MallHistoryState = {}) {
  const entries: Array<{ state: MallHistoryState; url?: string | null }> = [
    { state: { ...initialState }, url: '/marketplace' },
  ];
  let index = 0;
  let pushCalls = 0;
  let backCalls = 0;

  const adapter: MallHistoryAdapter = {
    get state() {
      return entries[index]?.state ?? null;
    },
    get length() {
      return entries.length;
    },
    pushState(data, _unused, url) {
      pushCalls += 1;
      entries.splice(index + 1);
      entries.push({ state: { ...data }, url });
      index = entries.length - 1;
    },
    replaceState(data, _unused, url) {
      entries[index] = { state: { ...data }, url };
    },
    back() {
      backCalls += 1;
      if (index > 0) {
        index -= 1;
      }
    },
  };

  return {
    adapter,
    entries,
    getIndex: () => index,
    getPushCalls: () => pushCalls,
    getBackCalls: () => backCalls,
  };
}

test('mallNavStack pushes 4 screens, backs 4 times in order, and leaves mall only from first screen', () => {
  const fake = createFakeHistory({ mazeMallEntry: true });
  const nav = createMallNavStack(fake.adapter, { kind: 'home' }, '/marketplace');

  assert.equal(fake.getPushCalls(), 0);
  assert.equal(nav.getDepth(), 1);
  assert.deepEqual(nav.getCurrent(), { kind: 'home' });

  const s1: MallNavScreen = { kind: 'explore' };
  const s2: MallNavScreen = { kind: 'store', storeSlug: 'fresh-mart' };
  const s3: MallNavScreen = { kind: 'product', listingId: 'sku-42', tab: 'details' };
  const s4: MallNavScreen = { kind: 'business-type-picker' };

  assert.equal(nav.push(s1), true);
  assert.equal(nav.push(s2, '/store/fresh-mart'), true);
  assert.equal(nav.push(s3), true);
  assert.equal(nav.push(s4), true);

  // Exactly one pushState call per screen change
  assert.equal(fake.getPushCalls(), 4);
  assert.equal(nav.getDepth(), 5);
  assert.equal(fake.entries.length, 5);
  for (const entry of fake.entries) {
    assert.equal(entry.state.mazeMallEntry, true);
  }

  // Duplicate consecutive push does not add an extra history entry
  assert.equal(nav.push({ kind: 'business-type-picker' }), false);
  assert.equal(fake.getPushCalls(), 4);

  // Back 4 times in exact reverse order
  const b1 = nav.back();
  assert.equal(b1.leftMall, false);
  assert.deepEqual(b1.screen, s3);

  const b2 = nav.back();
  assert.equal(b2.leftMall, false);
  assert.deepEqual(b2.screen, s2);

  const b3 = nav.back();
  assert.equal(b3.leftMall, false);
  assert.deepEqual(b3.screen, s1);

  const b4 = nav.back();
  assert.equal(b4.leftMall, false);
  assert.deepEqual(b4.screen, { kind: 'home' });

  assert.equal(fake.getBackCalls(), 4);
  assert.equal(nav.getDepth(), 1);

  // Final back from the first mall screen leaves the mall
  const exit = nav.back();
  assert.equal(exit.leftMall, true);
  assert.equal(exit.screen, null);
  assert.equal(fake.getBackCalls(), 4);
});

test('mallNavStack handlePopState synchronizes browser back button navigation', () => {
  const fake = createFakeHistory({ mazeMallEntry: true });
  const nav = createMallNavStack(fake.adapter, { kind: 'home' }, '/marketplace');

  nav.push({ kind: 'explore' });
  nav.push({ kind: 'market-prices-sub', subTab: 'promotions' });
  assert.equal(nav.getDepth(), 3);

  // Simulate browser back to Explore
  fake.adapter.back();
  const synced = nav.handlePopState(fake.adapter.state);
  assert.deepEqual(synced, { kind: 'explore' });
  assert.equal(nav.getDepth(), 2);
  assert.deepEqual(nav.getCurrent(), { kind: 'explore' });
});
