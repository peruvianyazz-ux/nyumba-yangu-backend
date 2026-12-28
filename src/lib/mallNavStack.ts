export type MallNavScreen =
  | { kind: 'home' }
  | { kind: 'explore'; subTab?: string }
  | { kind: 'store'; storeSlug: string }
  | { kind: 'product'; listingId: string; tab?: 'details' | 'voucher' | 'message' }
  | { kind: 'filters'; panel: 'location' | 'stores' | 'loyalty' | 'cart' }
  | { kind: 'business-type-picker' }
  | { kind: 'market-prices-sub'; subTab: string };

export interface MallHistoryState {
  mazeMallEntry?: boolean;
  mallNavIndex?: number;
  mallNavScreen?: MallNavScreen;
  [key: string]: unknown;
}

export interface MallHistoryAdapter {
  readonly state: MallHistoryState | null;
  readonly length: number;
  pushState: (data: MallHistoryState, unused: string, url?: string | null) => void;
  replaceState: (data: MallHistoryState, unused: string, url?: string | null) => void;
  back: () => void;
}

export interface MallBackResult {
  leftMall: boolean;
  screen: MallNavScreen | null;
}

export interface MallNavStack {
  push: (screen: MallNavScreen, url?: string) => boolean;
  replace: (screen: MallNavScreen, url?: string) => void;
  back: () => MallBackResult;
  handlePopState: (state: unknown) => MallNavScreen | null;
  getCurrent: () => MallNavScreen;
  getDepth: () => number;
  getStack: () => readonly MallNavScreen[];
}

export function screensEqual(a: MallNavScreen, b: MallNavScreen): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'home':
    case 'business-type-picker':
      return true;
    case 'explore':
      return b.kind === 'explore' && (a.subTab || '') === (b.subTab || '');
    case 'store':
      return b.kind === 'store' && a.storeSlug === b.storeSlug;
    case 'product':
      return (
        b.kind === 'product' &&
        a.listingId === b.listingId &&
        (a.tab || 'details') === (b.tab || 'details')
      );
    case 'filters':
      return b.kind === 'filters' && a.panel === b.panel;
    case 'market-prices-sub':
      return b.kind === 'market-prices-sub' && a.subTab === b.subTab;
  }
}

export function isMallHistoryState(state: unknown): state is MallHistoryState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as MallHistoryState;
  return Boolean(candidate.mazeMallEntry || candidate.mallNavScreen);
}

/**
 * Pure, testable navigation stack for Maze Mall.
 *
 * - Every distinct screen change pushes EXACTLY ONE history entry preserving
 *   `mazeMallEntry: true` so App.tsx's `mallReturnPathRef` behaviour continues
 *   to work seamlessly.
 * - `back()` steps to the previous mall screen when depth > 1, and signals
 *   `{ leftMall: true }` only from the mall's first screen.
 */
export function createMallNavStack(
  historyAdapter: MallHistoryAdapter,
  initialScreen: MallNavScreen = { kind: 'home' },
  initialUrl?: string
): MallNavStack {
  const stack: MallNavScreen[] = [initialScreen];

  const baseState = (): MallHistoryState =>
    historyAdapter.state && typeof historyAdapter.state === 'object'
      ? { ...historyAdapter.state }
      : {};

  // Annotate the initial mall entry without pushing an extra history record.
  historyAdapter.replaceState(
    {
      ...baseState(),
      mazeMallEntry: true,
      mallNavIndex: 0,
      mallNavScreen: initialScreen,
    },
    '',
    initialUrl
  );

  return {
    push(screen: MallNavScreen, url?: string): boolean {
      const current = stack[stack.length - 1];
      if (current && screensEqual(current, screen)) {
        return false;
      }
      const nextIndex = stack.length;
      stack.push(screen);
      historyAdapter.pushState(
        {
          ...baseState(),
          mazeMallEntry: true,
          mallNavIndex: nextIndex,
          mallNavScreen: screen,
        },
        '',
        url
      );
      return true;
    },

    replace(screen: MallNavScreen, url?: string): void {
      const idx = Math.max(0, stack.length - 1);
      stack[idx] = screen;
      historyAdapter.replaceState(
        {
          ...baseState(),
          mazeMallEntry: true,
          mallNavIndex: idx,
          mallNavScreen: screen,
        },
        '',
        url
      );
    },

    back(): MallBackResult {
      if (stack.length <= 1) {
        return { leftMall: true, screen: null };
      }
      stack.pop();
      const previous = stack[stack.length - 1];
      historyAdapter.back();
      return { leftMall: false, screen: previous };
    },

    handlePopState(state: unknown): MallNavScreen | null {
      if (!state || typeof state !== 'object') {
        return null;
      }
      const candidate = state as MallHistoryState;
      if (!candidate.mallNavScreen) {
        return null;
      }
      const targetIndex =
        typeof candidate.mallNavIndex === 'number' && candidate.mallNavIndex >= 0
          ? candidate.mallNavIndex
          : Math.max(0, stack.length - 2);

      if (targetIndex < stack.length) {
        stack.length = targetIndex + 1;
        stack[targetIndex] = candidate.mallNavScreen;
      } else {
        stack.push(candidate.mallNavScreen);
      }
      return candidate.mallNavScreen;
    },

    getCurrent(): MallNavScreen {
      return stack[stack.length - 1];
    },

    getDepth(): number {
      return stack.length;
    },

    getStack(): readonly MallNavScreen[] {
      return stack.slice();
    },
  };
}

export const MALL_BACK_EVENT = 'maze:mall-back';
export const MALL_SUBSCREEN_EVENT = 'maze:mall-subscreen';
export const MALL_RESTORE_SUBTAB_EVENT = 'maze:mall-restore-subtab';

export function notifyMallSubTabChange(subTab: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<MallNavScreen>(MALL_SUBSCREEN_EVENT, {
      detail: { kind: 'market-prices-sub', subTab },
    })
  );
}

export function windowHistoryAdapter(): MallHistoryAdapter | null {
  if (typeof window === 'undefined' || !window.history) {
    return null;
  }
  return {
    get state() {
      return (window.history.state ?? null) as MallHistoryState | null;
    },
    get length() {
      return window.history.length;
    },
    pushState(data, unused, url) {
      window.history.pushState(data, unused, url);
    },
    replaceState(data, unused, url) {
      window.history.replaceState(data, unused, url);
    },
    back() {
      window.history.back();
    },
  };
}
