import React, { useCallback, useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { api } from '../../lib/api';

type ReviewSummary = {
  listing_id: string;
  review_count: number;
  average_rating: number;
  rating_distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  reviews: Array<{
    id: string;
    rating: number;
    review_text: string;
    created_at: string;
    updated_at: string;
    reviewer_label: string;
  }>;
};

interface ProductReviewsPanelProps {
  listingId: string;
  token: string | null;
  onRequireLogin?: () => void;
}

function StarDisplay({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          aria-hidden="true"
          size={size}
          strokeWidth={1.7}
          className={star <= Math.round(rating) ? 'fill-[#E85D04] text-[#E85D04]' : 'text-[#C9C9CE] dark:text-[#55555B]'}
        />
      ))}
    </span>
  );
}

function formatReviewDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-KE', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function ProductReviewsPanel({ listingId, token, onRequireLogin }: ProductReviewsPanelProps) {
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [rating, setRating] = useState(0);
  const [reviewText, setReviewText] = useState('');
  const [error, setError] = useState('');

  const loadReviews = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.fetchMarketplaceProductReviews(listingId);
      setSummary(result);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product reviews.');
    } finally {
      setLoading(false);
    }
  }, [listingId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.fetchMarketplaceProductReviews(listingId)
      .then((result) => {
        if (active) {
          setSummary(result);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load product reviews.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [listingId]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!token) {
      onRequireLogin?.();
      return;
    }
    if (rating < 1 || rating > 5) {
      setError('Choose a rating from one to five stars.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const result = await api.submitMarketplaceProductReview(token, listingId, {
        rating,
        review_text: reviewText.trim(),
      });
      setSummary(result);
      setReviewText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit your review.');
    } finally {
      setSubmitting(false);
    }
  };

  const total = summary?.review_count || 0;

  return (
    <section className="mt-6 border-t border-[#E5E5E7] pt-5 dark:border-[#2C2C2E]" aria-labelledby="product-reviews-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 id="product-reviews-heading" className="text-base font-bold text-[#141414] dark:text-white">Ratings &amp; Reviews</h3>
          <p className="mt-0.5 text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">Shopper feedback for this product</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-2xl font-extrabold tabular-nums text-[#141414] dark:text-white">{(summary?.average_rating || 0).toFixed(1)}</span>
          <span className="flex flex-col gap-0.5">
            <StarDisplay rating={summary?.average_rating || 0} size={12} />
            <span className="text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{total} {total === 1 ? 'review' : 'reviews'}</span>
          </span>
        </div>
      </div>

      {summary && total > 0 ? (
        <div className="mt-4 space-y-1.5" aria-label="Rating distribution">
          {[5, 4, 3, 2, 1].map((value) => {
            const count = summary.rating_distribution[String(value) as keyof ReviewSummary['rating_distribution']] || 0;
            const percent = total > 0 ? (count / total) * 100 : 0;
            return (
              <div key={value} className="flex items-center gap-2 text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">
                <span className="w-3 text-right tabular-nums">{value}</span>
                <Star size={10} className="fill-[#E85D04] text-[#E85D04]" />
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EDEDEF] dark:bg-[#29292D]">
                  <div className="h-full rounded-full bg-[#E85D04]" style={{ width: `${percent}%` }} />
                </div>
                <span className="w-6 text-right tabular-nums">{count}</span>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="mt-5 rounded-[14px] border border-[#E5E5E7] bg-white p-3.5 dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
        {token ? (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <p className="text-xs font-semibold text-[#141414] dark:text-white">Rate this product</p>
              <div className="mt-1.5 flex items-center gap-1" role="group" aria-label="Choose a rating from one to five stars">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`}
                    aria-pressed={rating === value}
                    onClick={() => setRating(value)}
                    className="rounded-[6px] p-1 text-[#E85D04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E85D04]"
                  >
                    <Star size={24} strokeWidth={1.8} className={value <= rating ? 'fill-[#E85D04] text-[#E85D04]' : 'text-[#B8B8BE] dark:text-[#66666C]'} />
                  </button>
                ))}
                <span className="ml-2 text-[11px] font-medium text-[#7A7A7E] dark:text-[#B4B4BA]">{rating ? `${rating}/5` : 'Select stars'}</span>
              </div>
            </div>
            <textarea
              value={reviewText}
              onChange={(event) => setReviewText(event.target.value.slice(0, 600))}
              rows={3}
              maxLength={600}
              placeholder="Share a helpful detail about this product (optional)"
              className="w-full resize-y rounded-[10px] border border-[#D9D9DE] bg-white px-3 py-2.5 text-xs text-[#141414] outline-none focus:border-[#E85D04] focus:ring-1 focus:ring-[#E85D04] dark:border-[#3A3A40] dark:bg-[#111113] dark:text-white"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">One review per account; you can update it later.</span>
              <button
                type="submit"
                disabled={submitting || rating < 1}
                className="rounded-[9px] border border-[#FDBA74] bg-[#E85D04] px-4 py-2 text-xs font-semibold text-white [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] transition-colors hover:bg-[#C94F03] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? 'Submitting…' : 'Submit review'}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#141414] dark:text-white">Have you tried this product?</p>
              <p className="mt-0.5 text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA]">Sign in to leave a star rating and review.</p>
            </div>
            <button type="button" onClick={onRequireLogin} className="rounded-[9px] border border-[#FDBA74] bg-[#E85D04] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#C94F03]">
              Sign in to review
            </button>
          </div>
        )}
      </div>

      {error ? <p role="alert" className="mt-3 text-xs text-[#B42318]">{error}</p> : null}
      {loading ? (
        <p className="mt-4 text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">Loading reviews…</p>
      ) : summary?.reviews.length ? (
        <div className="mt-4 divide-y divide-[#E5E5E7] dark:divide-[#2C2C2E]">
          {summary.reviews.map((review) => (
            <article key={review.id} className="py-3 first:pt-0">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-[#141414] dark:text-white">{review.reviewer_label}</span>
                <time dateTime={review.created_at} className="text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">{formatReviewDate(review.created_at)}</time>
              </div>
              <div className="mt-1"><StarDisplay rating={review.rating} size={12} /></div>
              {review.review_text ? <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#45454A] dark:text-[#D0D0D4]">{review.review_text}</p> : null}
            </article>
          ))}
        </div>
      ) : !loading ? (
        <p className="mt-4 rounded-[10px] bg-[#F7F7F8] px-3 py-4 text-center text-xs text-[#7A7A7E] dark:bg-[#141414] dark:text-[#B4B4BA]">No reviews yet. Be the first to rate this product.</p>
      ) : null}
    </section>
  );
}
