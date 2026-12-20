import { GuardError, jsonResponse, requireSessionIdentity } from '../_shared/guards.ts';
import { cleanText, nextId, readJsonBody } from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

export function normalizeProductReviewRating(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
    ? value
    : null;
}

interface ReviewD1Statement {
  bind(...values: unknown[]): ReviewD1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

interface ReviewD1Database {
  prepare(sql: string): ReviewD1Statement;
}

interface ListingReviewTarget {
  id: string;
  vendor_uid: string;
}

interface ReviewAggregateRow {
  review_count: number;
  average_rating: number | null;
}

interface ReviewDistributionRow {
  rating: number;
  count: number;
}

interface ProductReviewRow {
  id: string;
  rating: number;
  review_text: string;
  created_at: string;
  updated_at: string;
}

async function findReviewTarget(
  db: ReviewD1Database,
  listingId: string
): Promise<ListingReviewTarget | null> {
  return db
    .prepare('SELECT id, vendor_uid FROM vendor_listings WHERE id = ? LIMIT 1')
    .bind(listingId)
    .first<ListingReviewTarget>();
}

async function buildReviewSummary(db: ReviewD1Database, listingId: string) {
  const [aggregate, distribution, reviews] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS review_count, COALESCE(AVG(rating), 0) AS average_rating
         FROM marketplace_product_reviews
         WHERE listing_id = ? AND status = 'published'`
      )
      .bind(listingId)
      .first<ReviewAggregateRow>(),
    db
      .prepare(
        `SELECT rating, COUNT(*) AS count
         FROM marketplace_product_reviews
         WHERE listing_id = ? AND status = 'published'
         GROUP BY rating`
      )
      .bind(listingId)
      .all<ReviewDistributionRow>(),
    db
      .prepare(
        `SELECT id, rating, review_text, created_at, updated_at
         FROM marketplace_product_reviews
         WHERE listing_id = ? AND status = 'published'
         ORDER BY created_at DESC, id DESC
         LIMIT 40`
      )
      .bind(listingId)
      .all<ProductReviewRow>(),
  ]);

  const ratingDistribution: Record<string, number> = {
    '1': 0,
    '2': 0,
    '3': 0,
    '4': 0,
    '5': 0,
  };
  for (const row of distribution.results || []) {
    if (row.rating >= 1 && row.rating <= 5) {
      ratingDistribution[String(row.rating)] = Number(row.count || 0);
    }
  }

  return {
    listing_id: listingId,
    review_count: Number(aggregate?.review_count || 0),
    average_rating: Number(Number(aggregate?.average_rating || 0).toFixed(1)),
    rating_distribution: ratingDistribution,
    reviews: (reviews.results || []).map((review) => ({
      id: review.id,
      rating: Number(review.rating),
      review_text: review.review_text || '',
      created_at: review.created_at,
      updated_at: review.updated_at,
      reviewer_label: 'Maze shopper',
    })),
  };
}

/**
 * Attach a review summary to listing rows with ONE batched query per chunk of listing ids
 * (never one query per card). Listings with no published reviews get null, not 0.
 * D1 caps bound parameters per statement, so ids are chunked.
 */
export async function attachListingRatings<T extends { id: string }>(
  db: ReviewD1Database,
  listings: T[]
): Promise<Array<T & { rating_average: number | null; rating_count: number | null }>> {
  const summary = new Map<string, { average: number; count: number }>();
  const ids = Array.from(new Set(listings.map((l) => l.id).filter(Boolean)));
  const CHUNK = 90;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await db
      .prepare(
        `SELECT listing_id, COUNT(*) AS review_count, COALESCE(AVG(rating), 0) AS average_rating
         FROM marketplace_product_reviews
         WHERE status = 'published' AND listing_id IN (${placeholders})
         GROUP BY listing_id`
      )
      .bind(...chunk)
      .all<{ listing_id: string; review_count: number; average_rating: number }>();
    for (const row of res.results || []) {
      summary.set(row.listing_id, { average: Number(row.average_rating), count: Number(row.review_count) });
    }
  }
  return listings.map((l) => {
    const hit = summary.get(l.id);
    return { ...l, rating_average: hit && hit.count > 0 ? hit.average : null, rating_count: hit && hit.count > 0 ? hit.count : null };
  });
}

export const marketplaceProductReviewsModule: WorkerModule = {
  name: 'marketplace_product_reviews',
  register(router) {
    router.get('/api/marketplace/listings/:listingId/reviews', async ({ env, params }) => {
      const listingId = cleanText(params.listingId, 160);
      if (!listingId) {
        throw new GuardError(400, 'INVALID_LISTING_ID', 'A valid product listing is required.');
      }
      const listing = await findReviewTarget(env.DB, listingId);
      if (!listing) {
        throw new GuardError(404, 'LISTING_NOT_FOUND', 'This product is no longer available.');
      }
      return jsonResponse(await buildReviewSummary(env.DB, listingId));
    });

    router.post('/api/marketplace/listings/:listingId/reviews', async ({ request, env, params }) => {
      const identity = await requireSessionIdentity(request, env);
      const listingId = cleanText(params.listingId, 160);
      if (!listingId) {
        throw new GuardError(400, 'INVALID_LISTING_ID', 'A valid product listing is required.');
      }

      const listing = await findReviewTarget(env.DB, listingId);
      if (!listing) {
        throw new GuardError(404, 'LISTING_NOT_FOUND', 'This product is no longer available.');
      }
      if (listing.vendor_uid === identity.uid) {
        throw new GuardError(403, 'OWN_LISTING_REVIEW', 'You cannot review your own product listing.');
      }

      const body = await readJsonBody(request);
      const rating = normalizeProductReviewRating(body.rating);
      if (rating === null) {
        throw new GuardError(400, 'INVALID_RATING', 'Choose a star rating from 1 to 5.');
      }
      const reviewText = cleanText(body.review_text, 600) ?? '';
      const now = new Date().toISOString();
      const reviewId = nextId('mrev');

      await env.DB.prepare(
        `INSERT INTO marketplace_product_reviews (
          id, listing_id, vendor_uid, reviewer_uid, rating, review_text, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'published', ?, ?)
        ON CONFLICT(listing_id, reviewer_uid) DO UPDATE SET
          rating = excluded.rating,
          review_text = excluded.review_text,
          status = 'published',
          updated_at = excluded.updated_at`
      )
        .bind(reviewId, listingId, listing.vendor_uid, identity.uid, rating, reviewText, now, now)
        .run();

      return jsonResponse({
        ok: true,
        ...(await buildReviewSummary(env.DB, listingId)),
      });
    });
  },
};
