import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clearRegisteredSearchWidgetsForTest,
  getRegisteredSearchWidgets,
  isSearchKeyboardShortcut,
  registerSearchWidget,
  resolveRestoreFocusTarget,
  selectActiveSearchWidget,
  type SearchWidgetRegistryEntry,
} from '../../lib/searchWidget.ts';

function readSrc(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function makeFakeElement(options: {
  connected?: boolean;
  rects?: number;
  hiddenAncestor?: boolean;
  inModal?: HTMLElement | null;
}): HTMLElement {
  const { connected = true, rects = 1, hiddenAncestor = false, inModal = null } = options;
  const el = {
    isConnected: connected,
    getClientRects: () => (rects > 0 ? [{ width: 100, height: 38 }] : []),
    closest: (selector: string) => {
      if (hiddenAncestor && selector.includes('hidden')) return {};
      return null;
    },
    contains: (target: unknown) => target === el,
    compareDocumentPosition: () => 0,
    ownerDocument: undefined as unknown as Document,
    _inModal: inModal,
  } as unknown as HTMLElement & { _inModal: HTMLElement | null };
  return el;
}

function makeFakeDoc(modals: HTMLElement[] = [], activeElement: HTMLElement | null = null): Document {
  return {
    body: { isConnected: true } as HTMLElement,
    documentElement: { isConnected: true } as HTMLElement,
    activeElement,
    querySelectorAll: (selector: string) => {
      if (selector.includes('aria-modal="true"')) {
        return modals;
      }
      return [];
    },
  } as unknown as Document;
}

test('isSearchKeyboardShortcut detects Ctrl/Cmd+F and Ctrl/Cmd+K without false positives', () => {
  assert.equal(
    isSearchKeyboardShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
    'find'
  );
  assert.equal(
    isSearchKeyboardShortcut({ key: 'F', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
    'find'
  );
  assert.equal(
    isSearchKeyboardShortcut({ key: 'k', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }),
    'command'
  );
  assert.equal(
    isSearchKeyboardShortcut({ key: 'K', ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }),
    'command'
  );
  assert.equal(
    isSearchKeyboardShortcut({ key: 'f', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }),
    null
  );
  assert.equal(
    isSearchKeyboardShortcut({ key: 'f', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }),
    null
  );
});

test('selectActiveSearchWidget returns null on unmigrated or hidden screens so browser Ctrl+F stays native', () => {
  clearRegisteredSearchWidgetsForTest();
  const doc = makeFakeDoc([]);

  assert.equal(selectActiveSearchWidget(getRegisteredSearchWidgets(), 'find', doc), null);

  const hiddenEl = makeFakeElement({ rects: 0 });
  const unregister = registerSearchWidget({
    id: 'hidden-widget',
    getElement: () => hiddenEl,
    isOpen: () => false,
    open: () => {},
    close: () => {},
    priority: 0,
    shortcutEnabled: true,
    enableCtrlK: true,
    prioritizeCtrlK: false,
  });

  assert.equal(selectActiveSearchWidget(getRegisteredSearchWidgets(), 'find', doc), null);
  unregister();
  clearRegisteredSearchWidgetsForTest();
});

test('selectActiveSearchWidget isolates Ctrl+F to topmost visible modal when open', () => {
  clearRegisteredSearchWidgetsForTest();

  const backgroundEl = makeFakeElement({ rects: 1 });
  const modalInnerEl = makeFakeElement({ rects: 1 });
  const topModal = {
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{ width: 400, height: 500 }],
    contains: (node: HTMLElement | null) => node === modalInnerEl,
  } as unknown as HTMLElement;

  const doc = makeFakeDoc([topModal]);

  const bgEntry: SearchWidgetRegistryEntry = {
    id: 'bg',
    getElement: () => backgroundEl,
    isOpen: () => false,
    open: () => {},
    close: () => {},
    priority: 0,
    shortcutEnabled: true,
    enableCtrlK: true,
    prioritizeCtrlK: false,
  };
  const modalEntry: SearchWidgetRegistryEntry = {
    id: 'modal',
    getElement: () => modalInnerEl,
    isOpen: () => false,
    open: () => {},
    close: () => {},
    priority: 30,
    shortcutEnabled: true,
    enableCtrlK: true,
    prioritizeCtrlK: true,
  };

  registerSearchWidget(bgEntry);
  registerSearchWidget(modalEntry);

  const chosen = selectActiveSearchWidget(getRegisteredSearchWidgets(), 'find', doc);
  assert.equal(chosen?.id, 'modal');

  // If a modal with NO SearchWidget (e.g. GlobalSearchPalette) is on top, nothing intercepts Ctrl+F
  const otherModal = {
    isConnected: true,
    closest: () => null,
    getClientRects: () => [{ width: 500, height: 400 }],
    contains: () => false,
  } as unknown as HTMLElement;
  const docWithEmptyTopModal = makeFakeDoc([topModal, otherModal]);
  assert.equal(selectActiveSearchWidget(getRegisteredSearchWidgets(), 'find', docWithEmptyTopModal), null);

  clearRegisteredSearchWidgetsForTest();
});

test('resolveRestoreFocusTarget restores connected element or falls back to trigger button', () => {
  const doc = makeFakeDoc([]);
  const trigger = makeFakeElement({ connected: true, rects: 1 });
  const detached = makeFakeElement({ connected: false, rects: 0 });
  const externalBtn = makeFakeElement({ connected: true, rects: 1 });

  assert.equal(resolveRestoreFocusTarget(externalBtn, trigger, doc), externalBtn);
  assert.equal(resolveRestoreFocusTarget(detached, trigger, doc), trigger);
  assert.equal(resolveRestoreFocusTarget(doc.body, trigger, doc), trigger);
});

test('SearchWidget implements PC-only Ctrl+F hint, Esc focus restore, and platform design guardrails', () => {
  const source = readSrc('src/components/ui/SearchWidget.tsx');

  // PC-only hint hidden on touch devices
  assert.match(source, /@media\(hover:hover\)_and_\(pointer:fine\)/);
  assert.match(source, />\s*Ctrl\+F\s*</);

  // Scoped preventDefault + Esc close & focus return
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /resolveRestoreFocusTarget/);
  assert.match(source, /strokeWidth=\{1\.5\}/);

  // Viewport-clamped popover for 320px/375px safety
  assert.match(source, /Math\.min\(384, vw - gutter \* 2\)/);

  // Anti-ban: no purple/violet/fuchsia/indigo or decorative gradients
  assert.doesNotMatch(source, /\b(?:purple|violet|fuchsia|indigo)-|bg-gradient-to|linear-gradient/i);
});

test('All 10 priority search bars are migrated to SearchWidget with original state preserved', () => {
  const checks: Array<{ file: string; patterns: RegExp[] }> = [
    {
      file: 'src/components/BusinessApp.tsx',
      patterns: [/SearchWidget/, /value=\{skuFilter\}/, /onChange=\{setSkuFilter\}/, /value=\{marketSearch\}/, /onChange=\{setMarketSearch\}/],
    },
    {
      file: 'src/components/BusinessErpPanel.tsx',
      patterns: [/SearchWidget/, /value=\{moduleFilterQuery\}/, /onChange=\{setModuleFilterQuery\}/],
    },
    {
      file: 'src/components/risk/RiskEngineConsole.tsx',
      patterns: [/SearchWidget/, /value=\{custQuery\}/, /onChange=\{setCustQuery\}/],
    },
    {
      file: 'src/components/AdminFullConsole.tsx',
      patterns: [/SearchWidget/, /value=\{payQuery\}/, /onChange=\{setPayQuery\}/, /value=\{accountsQuery\}/, /onChange=\{setAccountsQuery\}/],
    },
    {
      file: 'src/components/MarketplaceMallView.tsx',
      patterns: [/SearchWidget/, /value=\{query\}/, /exitStoreToMall\(\)/, /loadDirectory\(\)/],
    },
    {
      file: 'src/components/MarketPricesView.tsx',
      patterns: [/SearchWidget/, /value=\{vendorSearch\}/, /onChange=\{setVendorSearch\}/],
    },
    {
      file: 'src/components/PurchasesView.tsx',
      patterns: [/SearchWidget/, /value=\{search\}/, /onChange=\{setSearch\}/],
    },
    {
      file: 'src/components/AccountAndHelpModal.tsx',
      patterns: [/SearchWidget/, /value=\{helpQuery\}/, /onChange=\{setHelpQuery\}/],
    },
  ];

  for (const check of checks) {
    const src = readSrc(check.file);
    for (const pat of check.patterns) {
      assert.match(src, pat, `${check.file} missing ${pat}`);
    }
  }
});
