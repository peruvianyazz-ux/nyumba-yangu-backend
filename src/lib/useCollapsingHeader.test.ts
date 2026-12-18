import assert from 'node:assert/strict';
import test from 'node:test';
import { nextCollapsedHeaderState } from './useCollapsingHeader.ts';

test('nextCollapsedHeaderState does not flutter when oscillating around old threshold (48px)', () => {
  // Simulate scrolling down past 48px and oscillating between 40px and 75px,
  // then crossing 80px once and oscillating around 48px-75px.
  const sequence = [0, 30, 48, 52, 46, 55, 44, 60, 48, 70, 85, 78, 82, 76, 80, 74];
  let collapsed = false;
  let lastY = 0;
  let flips = 0;

  for (const y of sequence) {
    const next = nextCollapsedHeaderState(collapsed, y, lastY);
    if (next !== collapsed) {
      flips += 1;
      collapsed = next;
    }
    lastY = y;
  }

  assert.equal(flips, 1, `expected at most 1 state flip, got ${flips}`);
  assert.equal(collapsed, true);
});

test('nextCollapsedHeaderState expands when scrolling below 24px or up by more than 12px', () => {
  // Stays collapsed on small upward jitter (<= 12px)
  assert.equal(nextCollapsedHeaderState(true, 70, 80), true);
  // Expands when scrolling up by > 12px
  assert.equal(nextCollapsedHeaderState(true, 67, 80), false);
  // Expands when scrollY < 24 even if delta <= 12px
  assert.equal(nextCollapsedHeaderState(true, 20, 25), false);
});
