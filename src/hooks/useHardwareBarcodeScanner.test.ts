import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateHardwareBarcodeKey,
  type HardwareScanBufferState,
} from './useHardwareBarcodeScanner.ts';

test('detects rapid HID barcode burst (< 45 ms per char) followed by Enter', () => {
  let state: HardwareScanBufferState = { buffer: '', lastKeyTime: 0 };
  const code = '6161100010012';
  let t = 1000;

  for (const ch of code) {
    const res = evaluateHardwareBarcodeKey({
      state,
      key: ch,
      now: t,
      isEditableTarget: false,
    });
    state = res.nextState;
    assert.equal(res.scannedBarcode, null);
    t += 12; // ~12ms between HID scanner characters
  }

  const enterRes = evaluateHardwareBarcodeKey({
    state,
    key: 'Enter',
    now: t,
    isEditableTarget: false,
  });
  assert.equal(enterRes.scannedBarcode, code);
  assert.equal(enterRes.preventDefault, true);
  assert.equal(enterRes.nextState.buffer, '');
});

test('ignores slow human typing (> 50 ms per char) inside regular inputs on Enter', () => {
  let state: HardwareScanBufferState = { buffer: '', lastKeyTime: 0 };
  const typed = 'jogoo2kg';
  let t = 5000;

  for (const ch of typed) {
    const res = evaluateHardwareBarcodeKey({
      state,
      key: ch,
      now: t,
      isEditableTarget: true,
    });
    state = res.nextState;
    assert.equal(res.scannedBarcode, null);
    t += 95; // normal human typing speed
  }

  const enterRes = evaluateHardwareBarcodeKey({
    state,
    key: 'Enter',
    now: t,
    isEditableTarget: true,
  });
  assert.equal(enterRes.scannedBarcode, null);
  assert.equal(enterRes.preventDefault, false);
});

test('triggers immediately on Enter when focused on dedicated Scan Barcode field', () => {
  const enterRes = evaluateHardwareBarcodeKey({
    state: { buffer: '', lastKeyTime: 0 },
    key: 'Enter',
    now: 8000,
    isEditableTarget: true,
    isDedicatedScanInput: true,
    dedicatedInputValue: '6164002310018',
  });
  assert.equal(enterRes.scannedBarcode, '6164002310018');
  assert.equal(enterRes.preventDefault, true);
});

test('ignores short bursts under minimum length (< 6 chars)', () => {
  let state: HardwareScanBufferState = { buffer: '', lastKeyTime: 0 };
  let t = 2000;
  for (const ch of '12345') {
    const res = evaluateHardwareBarcodeKey({
      state,
      key: ch,
      now: t,
      isEditableTarget: false,
    });
    state = res.nextState;
    t += 10;
  }
  const enterRes = evaluateHardwareBarcodeKey({
    state,
    key: 'Enter',
    now: t,
    isEditableTarget: false,
  });
  assert.equal(enterRes.scannedBarcode, null);
});
