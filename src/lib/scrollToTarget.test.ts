import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollToTarget } from './scrollToTarget.ts';

type FakeTarget = HTMLElement & {
  scrollOptions?: ScrollIntoViewOptions;
  focusOptions?: FocusOptions;
};

function withFakeDom(
  options: {
    target?: FakeTarget;
    reducedMotion?: boolean;
    matchMediaThrows?: boolean;
    matchMediaMissing?: boolean;
  },
  run: (frames: FrameRequestCallback[], lookupCount: () => number) => void
): void {
  const frames: FrameRequestCallback[] = [];
  let lookups = 0;
  const fakeWindow = {
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    },
    matchMedia: options.matchMediaMissing
      ? undefined
      : () => {
          if (options.matchMediaThrows) throw new Error('matchMedia unavailable');
          return { matches: Boolean(options.reducedMotion) };
        },
  } as unknown as Window;
  const fakeDocument = {
    getElementById: () => {
      lookups += 1;
      return options.target || null;
    },
  } as unknown as Document;

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });
  try {
    run(frames, () => lookups);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalDocument) Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

function flushFrame(frames: FrameRequestCallback[]): void {
  const callback = frames.shift();
  assert.ok(callback, 'expected a scheduled animation frame');
  callback(16);
}

test('scrollToTarget waits for conditional content, scrolls smoothly, and focuses without a second scroll', () => {
  const target = {} as unknown as FakeTarget;
  const focusable = {
    focus: (opts?: FocusOptions) => { target.focusOptions = opts; },
  } as unknown as HTMLElement;
  target.scrollIntoView = (opts?: ScrollIntoViewOptions) => { target.scrollOptions = opts; };
  target.querySelector = () => focusable;

  withFakeDom({ target }, (frames) => {
    scrollToTarget('erp-workspace-stage', 'input', { block: 'center' });
    assert.equal(frames.length, 1);
    flushFrame(frames);
    assert.equal(frames.length, 1);
    flushFrame(frames);
    assert.deepEqual(target.scrollOptions, { behavior: 'smooth', block: 'center' });
    assert.equal(frames.length, 1);
    flushFrame(frames);
    assert.deepEqual(target.focusOptions, { preventScroll: true });
  });
});

test('scrollToTarget respects reduced motion and tolerates missing or throwing matchMedia', () => {
  const target = {} as unknown as FakeTarget;
  target.scrollIntoView = (opts?: ScrollIntoViewOptions) => { target.scrollOptions = opts; };
  target.querySelector = () => null;

  for (const opts of [{ reducedMotion: true }, { matchMediaThrows: true }, { matchMediaMissing: true }]) {
    withFakeDom({ ...opts, target }, (frames) => {
      scrollToTarget('section');
      flushFrame(frames);
      flushFrame(frames);
      assert.equal(target.scrollOptions?.behavior, opts.reducedMotion ? 'auto' : 'smooth');
    });
  }
});

test('scrollToTarget stops retrying after the configured maximum number of lookups', () => {
  withFakeDom({}, (frames, lookupCount) => {
    scrollToTarget('not-mounted-yet', undefined, { maxAttempts: 3 });
    // The first frame schedules the lookup; the second performs lookup one.
    flushFrame(frames);
    assert.equal(lookupCount(), 0);
    flushFrame(frames);
    assert.equal(lookupCount(), 1);
    flushFrame(frames);
    assert.equal(lookupCount(), 2);
    flushFrame(frames);
    assert.equal(lookupCount(), 3);
    assert.equal(frames.length, 0);
  });
});

test('scrollToTarget clamps retry attempts and ignores an invalid focus selector', () => {
  const target = {} as unknown as FakeTarget;
  target.scrollIntoView = () => { target.scrollOptions = {}; };
  target.querySelector = () => { throw new Error('Invalid selector'); };

  withFakeDom({ target }, (frames, lookupCount) => {
    assert.doesNotThrow(() => scrollToTarget('section', '[', { maxAttempts: 0 }));
    flushFrame(frames);
    flushFrame(frames);
    assert.equal(lookupCount(), 1);
    assert.equal(target.scrollOptions !== undefined, true);
    assert.equal(frames.length, 0);
  });
});
