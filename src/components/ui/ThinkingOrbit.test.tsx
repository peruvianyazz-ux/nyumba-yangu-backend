import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThinkingOrbit, nextThinkingPhase } from './ThinkingOrbit.tsx';

describe('ThinkingOrbit', () => {
  it('phase machine reveals on first content without waiting for the stream to finish', () => {
    assert.equal(nextThinkingPhase('loading', { busy: true, hasContent: false }), 'loading');
    assert.equal(nextThinkingPhase('loading', { busy: true, hasContent: true }), 'revealing');
    assert.equal(nextThinkingPhase('revealing', { busy: true, hasContent: true }), 'done');
    assert.equal(nextThinkingPhase('done', { busy: true, hasContent: false }), 'loading');
    assert.equal(nextThinkingPhase('loading', { busy: false, hasContent: false }), 'done');
  });
  it('renders accessible loading and revealing states, nothing when done', () => {
    const loading = renderToStaticMarkup(<ThinkingOrbit phase="loading" />);
    assert.ok(loading.includes('aria-live="polite"') && loading.includes('Assistant is thinking'));
    assert.ok(loading.includes('prefers-reduced-motion'));
    assert.ok(renderToStaticMarkup(<ThinkingOrbit phase="revealing" />).includes('opacity-0'));
    assert.equal(renderToStaticMarkup(<ThinkingOrbit phase="done" />), '');
  });
});
