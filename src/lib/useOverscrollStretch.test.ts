import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampOverscrollDelta,
  getOverscrollTransformStyle,
  isOverscrollBlockedTarget,
  MAX_OVERSCROLL_PX,
  OVERSCROLL_EASE_BACK_MS,
  shouldApplyOverscrollStretch,
} from './useOverscrollStretch.ts';

test('clampOverscrollDelta clamps stretch strictly to ±12px', () => {
  assert.equal(MAX_OVERSCROLL_PX, 12);
  assert.equal(clampOverscrollDelta(0), 0);
  assert.equal(clampOverscrollDelta(Number.NaN), 0);
  assert.equal(clampOverscrollDelta(20), 5);
  assert.equal(clampOverscrollDelta(-20), -5);
  assert.equal(clampOverscrollDelta(200), 12);
  assert.equal(clampOverscrollDelta(-200), -12);
  assert.equal(clampOverscrollDelta(9999), 12);
  assert.equal(clampOverscrollDelta(-9999), -12);
});

test('getOverscrollTransformStyle eases back within 150-250ms and clamps output', () => {
  assert.ok(OVERSCROLL_EASE_BACK_MS >= 150 && OVERSCROLL_EASE_BACK_MS <= 250);

  const stretched = getOverscrollTransformStyle(20, false);
  assert.equal(stretched.transform, 'translate3d(0, 12px, 0)');
  assert.equal(stretched.transition, 'none');

  const easedBack = getOverscrollTransformStyle(0, true);
  assert.equal(easedBack.transform, undefined);
  assert.match(String(easedBack.transition), new RegExp(`transform ${OVERSCROLL_EASE_BACK_MS}ms`));
});

test('shouldApplyOverscrollStretch disables stretch under prefers-reduced-motion', () => {
  const normalTarget = { tagName: 'DIV', getAttribute: () => null, parentElement: null };
  assert.equal(
    shouldApplyOverscrollStretch({ prefersReducedMotion: true, target: normalTarget as unknown as EventTarget }),
    false
  );
  assert.equal(
    shouldApplyOverscrollStretch({ prefersReducedMotion: false, target: normalTarget as unknown as EventTarget }),
    true
  );
});

test('isOverscrollBlockedTarget blocks inputs, modals, dialogs and drawers', () => {
  const inputTarget = { tagName: 'INPUT', getAttribute: () => null, parentElement: null };
  const textareaTarget = { tagName: 'TEXTAREA', getAttribute: () => null, parentElement: null };
  const selectTarget = { tagName: 'SELECT', getAttribute: () => null, parentElement: null };
  const editableTarget = { tagName: 'DIV', isContentEditable: true, getAttribute: () => null, parentElement: null };

  const modalParent = { tagName: 'DIV', getAttribute: (k: string) => (k === 'aria-modal' ? 'true' : null), parentElement: null };
  const insideModal = { tagName: 'P', getAttribute: () => null, parentElement: modalParent };

  const dialogParent = { tagName: 'DIV', getAttribute: (k: string) => (k === 'role' ? 'dialog' : null), parentElement: null };
  const insideDialog = { tagName: 'SPAN', getAttribute: () => null, parentElement: dialogParent };

  const drawerParent = { tagName: 'ASIDE', getAttribute: (k: string) => (k === 'data-drawer' ? 'cart' : null), parentElement: null };
  const insideDrawer = { tagName: 'DIV', getAttribute: () => null, parentElement: drawerParent };

  const plainTarget = { tagName: 'SECTION', getAttribute: () => null, parentElement: null };

  assert.equal(isOverscrollBlockedTarget(inputTarget as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(textareaTarget as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(selectTarget as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(editableTarget as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(insideModal as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(insideDialog as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(insideDrawer as unknown as EventTarget), true);
  assert.equal(isOverscrollBlockedTarget(plainTarget as unknown as EventTarget), false);

  assert.equal(
    shouldApplyOverscrollStretch({ prefersReducedMotion: false, target: insideModal as unknown as EventTarget }),
    false
  );
  assert.equal(
    shouldApplyOverscrollStretch({ prefersReducedMotion: false, target: inputTarget as unknown as EventTarget }),
    false
  );
});
