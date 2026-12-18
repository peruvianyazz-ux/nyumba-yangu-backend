import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Inbox } from 'lucide-react';
import { SectionGroup } from '../src/components/ui/SectionGroup';
import { ActionButton } from '../src/components/ui/ActionButton';
import { EmptyState } from '../src/components/ui/EmptyState';
import { Skeleton } from '../src/components/ui/Skeleton';
import { ChartCard } from '../src/components/ui/ChartCard';

test('SectionGroup renders aria-expanded, heading, count, and respects defaultOpen', () => {
  const openHtml = renderToStaticMarkup(
    React.createElement(
      SectionGroup,
      { id: 'primary', title: 'Primary Tasks', count: 3, defaultOpen: true },
      React.createElement('p', null, 'Body content')
    )
  );
  assert.match(openHtml, /aria-expanded="true"/);
  assert.match(openHtml, /Primary Tasks/);
  assert.match(openHtml, />3</);
  assert.match(openHtml, /Body content/);

  const collapsedHtml = renderToStaticMarkup(
    React.createElement(
      SectionGroup,
      { id: 'secondary', title: 'Secondary', defaultOpen: false },
      React.createElement('p', null, 'Hidden content')
    )
  );
  assert.match(collapsedHtml, /aria-expanded="false"/);
  assert.doesNotMatch(collapsedHtml, /Hidden content/);
});

test('ActionButton renders shortcut and supports hint, focus, and scrollTo props', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      ActionButton,
      {
        hint: 'Save the current invoice.',
        shortcut: 'Ctrl+S',
        scrollTo: 'invoice-summary',
        onClick: () => {},
      },
      'Save'
    )
  );
  assert.match(html, /Save/);
  assert.match(html, /Ctrl\+S/);
});

test('Skeleton omits pulse animation under reducedMotion', () => {
  const normalHtml = renderToStaticMarkup(React.createElement(Skeleton, {}));
  assert.match(normalHtml, /animate-pulse/);
  assert.match(normalHtml, /motion-reduce:animate-none/);

  const reducedHtml = renderToStaticMarkup(React.createElement(Skeleton, { reducedMotion: true }));
  assert.match(reducedHtml, /animate-none/);
  assert.doesNotMatch(reducedHtml, /animate-pulse/);
});

test('EmptyState and ChartCard render semantic structure and visually hidden data table fallback', () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(EmptyState, {
      icon: Inbox,
      message: 'No invoices recorded today.',
      actionLabel: 'Create Invoice',
      onAction: () => {},
    })
  );
  assert.match(emptyHtml, /No invoices recorded today\./);
  assert.match(emptyHtml, /Create Invoice/);

  const chartHtml = renderToStaticMarkup(
    React.createElement(
      ChartCard,
      {
        title: 'Daily Sales',
        subtitle: 'Last 7 days',
        dataTableFallback: React.createElement('table', null, React.createElement('tbody', null)),
      },
      React.createElement('div', null, 'Chart placeholder')
    )
  );
  assert.match(chartHtml, /Daily Sales/);
  assert.match(chartHtml, /class="sr-only"/);
  assert.match(chartHtml, /<table/);
});
