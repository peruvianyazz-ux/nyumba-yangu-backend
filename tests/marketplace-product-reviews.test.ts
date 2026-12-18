import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { normalizeProductReviewRating } from '../worker/modules/marketplaceReviews/routes.ts';

test('product review ratings accept only integer values from one to five', () => {
  for (const rating of [1, 2, 3, 4, 5]) {
    assert.ok(normalizeProductReviewRating(rating) !== null, `expected valid rating: ${rating}`);
  }
  for (const rating of [0, 6, -1, 3.5, NaN, Infinity, '5', 'abc', true, null, undefined]) {
    assert.equal(normalizeProductReviewRating(rating), null, `expected invalid rating: ${rating}`);
  }
});

test('product review persistence enforces one review per shopper and a five-star database constraint', () => {
  const migration = fs.readFileSync(new URL('../migrations/0088_marketplace_product_reviews.sql', import.meta.url), 'utf8');
  assert.ok(migration.includes('CHECK (rating BETWEEN 1 AND 5)'));
  assert.ok(migration.includes('UNIQUE (listing_id, reviewer_uid)'));
  assert.ok(migration.includes('status TEXT NOT NULL DEFAULT \'published\''));
});

test('product review endpoints are public for reads and require a signed-in session for writes', () => {
  const routes = fs.readFileSync(new URL('../worker/modules/marketplaceReviews/routes.ts', import.meta.url), 'utf8');
  const policies = fs.readFileSync(new URL('../worker/modules/_shared/routePolicies.ts', import.meta.url), 'utf8');
  const registry = fs.readFileSync(new URL('../worker/modules/registry.ts', import.meta.url), 'utf8');
  assert.ok(routes.includes("router.get('/api/marketplace/listings/:listingId/reviews'"));
  assert.ok(routes.includes("router.post('/api/marketplace/listings/:listingId/reviews'"));
  assert.ok(routes.includes('requireSessionIdentity(request, env)'));
  assert.ok(routes.includes("listing.vendor_uid === identity.uid"));
  assert.ok(policies.includes('"GET /api/marketplace/listings/:listingId/reviews": {"kind":"public"}'));
  assert.ok(policies.includes('"POST /api/marketplace/listings/:listingId/reviews": {"kind":"session"}'));
  assert.ok(registry.includes('registerModule(marketplaceProductReviewsModule)'));
});

test('product detail review panel provides accessible one-to-five star selection and account sign-in gate', () => {
  const panel = fs.readFileSync(new URL('../src/components/storefront/ProductReviewsPanel.tsx', import.meta.url), 'utf8');
  const detail = fs.readFileSync(new URL('../src/components/storefront/ProductDetailView.tsx', import.meta.url), 'utf8');
  const mall = fs.readFileSync(new URL('../src/components/MarketplaceMallView.tsx', import.meta.url), 'utf8');
  assert.ok(panel.includes('Choose a rating from one to five stars'));
  assert.ok(panel.includes('aria-pressed={rating === value}'));
  assert.ok(panel.includes('Sign in to review'));
  assert.ok(panel.includes('api.submitMarketplaceProductReview'));
  assert.ok(detail.includes('reviewsContent?: React.ReactNode'));
  assert.ok(mall.includes('<ProductReviewsPanel'));
});
