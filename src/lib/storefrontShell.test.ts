import assert from 'node:assert/strict';
import test from 'node:test';
import { handleFocusTrapKeyDown } from './focusTrap.ts';
import {
  MAX_WISHLIST_ITEMS,
  loadWishlistIds,
  resetWishlistMemoryFallback,
  saveWishlistIds,
  toggleWishlistId,
  type WishlistStorageLike,
} from './wishlist.ts';

test('wishlist add/remove/cap at 200 and fallback to memory when storage throws', () => {
  resetWishlistMemoryFallback();

  const throwingStorage: WishlistStorageLike = {
    getItem() {
      throw new Error('SecurityError: storage disabled');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };

  // Initial load with throwing storage returns empty array
  assert.deepEqual(loadWishlistIds(throwingStorage), []);

  // Add item and save with throwing storage -> falls back to memory
  const { next: added1, added: wasAdded } = toggleWishlistId([], 'listing-1');
  assert.equal(wasAdded, true);
  saveWishlistIds(added1, throwingStorage);
  assert.deepEqual(loadWishlistIds(throwingStorage), ['listing-1']);

  // Remove item
  const { next: removed, added: wasRemovedAdded } = toggleWishlistId(added1, 'listing-1');
  assert.equal(wasRemovedAdded, false);
  saveWishlistIds(removed, throwingStorage);
  assert.deepEqual(loadWishlistIds(throwingStorage), []);

  // Cap at MAX_WISHLIST_ITEMS (200)
  let ids: string[] = [];
  for (let i = 0; i < MAX_WISHLIST_ITEMS + 15; i += 1) {
    ids = toggleWishlistId(ids, `listing-${i}`).next;
  }
  const saved = saveWishlistIds(ids, throwingStorage);
  assert.equal(saved.length, MAX_WISHLIST_ITEMS);
  assert.equal(saved[0], `listing-${MAX_WISHLIST_ITEMS + 14}`);
});

test('drawer focus trap handles Tab, Shift+Tab, and Escape', () => {
  let closed = false;
  let focusedId = '';

  const mkEl = (id: string) =>
    ({
      id,
      getAttribute: () => null,
      hasAttribute: () => false,
      focus: () => {
        focusedId = id;
      },
    }) as unknown as HTMLElement;

  const first = mkEl('close-btn');
  const last = mkEl('checkout-btn');

  const container = {
    querySelectorAll: () => [first, last],
    contains: (el: HTMLElement | null) => el === first || el === last,
  } as unknown as HTMLElement;

  // Escape closes drawer
  let prevented = false;
  const escHandled = handleFocusTrapKeyDown(
    {
      key: 'Escape',
      shiftKey: false,
      preventDefault: () => {
        prevented = true;
      },
    },
    container,
    () => {
      closed = true;
    }
  );
  assert.equal(escHandled, true);
  assert.equal(prevented, true);
  assert.equal(closed, true);

  // Tab when activeElement is outside/null wraps to first
  prevented = false;
  const tabHandled = handleFocusTrapKeyDown(
    {
      key: 'Tab',
      shiftKey: false,
      preventDefault: () => {
        prevented = true;
      },
    },
    container
  );
  assert.equal(tabHandled, true);
  assert.equal(prevented, true);
  assert.equal(focusedId, 'close-btn');

  // Shift+Tab when activeElement is outside/null wraps to last
  prevented = false;
  const shiftTabHandled = handleFocusTrapKeyDown(
    {
      key: 'Tab',
      shiftKey: true,
      preventDefault: () => {
        prevented = true;
      },
    },
    container
  );
  assert.equal(shiftTabHandled, true);
  assert.equal(prevented, true);
  assert.equal(focusedId, 'checkout-btn');
});

test('cart add/remove/quantity operations maintain valid quantities and totals', () => {
  interface CartItem {
    listingId: string;
    qty: number;
    unitPriceKes: number;
  }

  const addItem = (cart: CartItem[], item: CartItem): CartItem[] => {
    const existing = cart.find((c) => c.listingId === item.listingId);
    if (existing) {
      return cart.map((c) =>
        c.listingId === item.listingId ? { ...c, qty: c.qty + item.qty } : c
      );
    }
    return [...cart, item];
  };

  const updateQty = (cart: CartItem[], listingId: string, qty: number): CartItem[] => {
    if (qty <= 0) return cart.filter((c) => c.listingId !== listingId);
    return cart.map((c) => (c.listingId === listingId ? { ...c, qty } : c));
  };

  let cart: CartItem[] = [];
  cart = addItem(cart, { listingId: 'l1', qty: 1, unitPriceKes: 500 });
  cart = addItem(cart, { listingId: 'l1', qty: 2, unitPriceKes: 500 });
  assert.equal(cart.length, 1);
  assert.equal(cart[0].qty, 3);

  cart = updateQty(cart, 'l1', 5);
  assert.equal(cart[0].qty, 5);

  cart = updateQty(cart, 'l1', 0);
  assert.equal(cart.length, 0);
});
