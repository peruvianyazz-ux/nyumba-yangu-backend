import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicBusinessPage, parsePublicBusinessSlug } from './PublicBusinessPage.tsx';
import { publicTitle, safeColour, visibleSections } from './publicBusinessModel.ts';
import { t } from '../../lib/i18n.ts';
import { toPageSlug } from './profilePageModel.ts';

describe('public business page route', () => {
  it('matches /b/<slug> only, lower-cased', () => {
    assert.equal(parsePublicBusinessSlug('/b/Mama-Mboga'), 'mama-mboga');
    assert.equal(parsePublicBusinessSlug('/b/shop/'), 'shop');
    assert.equal(parsePublicBusinessSlug('/store/shop'), null, 'marketplace store path is not the business page');
    assert.equal(parsePublicBusinessSlug('/b/'), null);
    assert.equal(parsePublicBusinessSlug('/b/a/b'), null);
    assert.equal(parsePublicBusinessSlug('/b/-bad'), null);
  });

  it('first render shows the loading message (no data fetched during server render)', () => {
    const html = renderToStaticMarkup(h(PublicBusinessPage, { slug: 'shop' }));
    assert.ok(html.includes(t('public.loading')));
  });
});

describe('public page content rules', () => {
  it('shows only sections the payload can fill (about, when it has text)', () => {
    assert.deepEqual(visibleSections({ slug: 's', about: 'We sell food.', sections: ['about', 'hours'] }), ['about']);
    assert.deepEqual(visibleSections({ slug: 's', about: '   ', sections: ['about'] }), []);
  });

  it('accepts only six-digit hex colours', () => {
    assert.equal(safeColour('#0E6B5D'), '#0E6B5D');
    assert.equal(safeColour('red'), undefined);
    assert.equal(safeColour('#0E6B5D;background:url(x)'), undefined);
  });

  it('falls back to the slug when there is no headline', () => {
    assert.equal(publicTitle({ slug: 'shop', headline: '  ' }), 'shop');
    assert.equal(publicTitle({ slug: 'shop', headline: 'Shop Ltd' }), 'Shop Ltd');
  });
});

test('a typed web address becomes a valid page link name', () => {
  assert.equal(toPageSlug('Kileleshwafreshmart.ke'), 'kileleshwafreshmart');
  assert.equal(toPageSlug('https://www.My Shop.co.ke/home'), 'my-shop');
  assert.equal(toPageSlug('  '), '');
});
