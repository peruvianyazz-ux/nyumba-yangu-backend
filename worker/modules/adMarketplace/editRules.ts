import type { AdCampaignRecord, AdCampaignStatus } from '../../../src/shared/adMarketplace/types.ts';

/** A published ad's wording, media and audience can be changed for this long. */
export const STANDARD_EDIT_WINDOW_MS = 45 * 60_000;

/** What the window covers. Budget, bid, schedule, name and status stay editable. */
const GUARDED = [
  'placement_slot', 'target_county', 'target_town', 'radius_km', 'target_vertical',
  'promo_code', 'discount_pct', 'creative_title', 'creative_description', 'creative_image_url',
  'creative_media_type', 'creative_video_url', 'cta_label', 'cta_url',
] as const;

export function isPublishedStatus(status: AdCampaignStatus): boolean {
  return status === 'ACTIVE' || status === 'SCHEDULED';
}

export function publishStamp(publishedAtIso: string): { published_at: string; standard_edit_deadline: string } {
  return {
    published_at: publishedAtIso,
    standard_edit_deadline: new Date(Date.parse(publishedAtIso) + STANDARD_EDIT_WINDOW_MS).toISOString(),
  };
}

export function changedGuardedFields(before: AdCampaignRecord, after: AdCampaignRecord): string[] {
  return GUARDED.filter((k) => (before[k] ?? '') !== (after[k] ?? ''));
}

/** Never published means no deadline yet. Premium stays open until its paid period ends. */
export function canEditCreative(ad: AdCampaignRecord, nowMs: number): boolean {
  if (!ad.standard_edit_deadline) return true;
  if (ad.ad_tier === 'premium' && ad.premium_edit_until && nowMs < Date.parse(ad.premium_edit_until)) return true;
  return nowMs < Date.parse(ad.standard_edit_deadline);
}

export function versionSnapshot(ad: AdCampaignRecord): string {
  return JSON.stringify(Object.fromEntries(GUARDED.map((k) => [k, ad[k] ?? null])));
}
