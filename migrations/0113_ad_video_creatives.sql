-- Video is an optional creative format. Existing campaigns remain image campaigns.
ALTER TABLE ad_campaigns
  ADD COLUMN creative_media_type TEXT NOT NULL DEFAULT 'image'
  CHECK (creative_media_type IN ('image', 'video'));

ALTER TABLE ad_campaigns
  ADD COLUMN creative_video_url TEXT;

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_media_type
  ON ad_campaigns (creative_media_type, status, placement_slot);

-- Legacy seller promotions feed used by the Mall promoted-card template.
ALTER TABLE ads
  ADD COLUMN media_type TEXT NOT NULL DEFAULT 'image'
  CHECK (media_type IN ('image', 'video'));

ALTER TABLE ads
  ADD COLUMN video_url TEXT;
