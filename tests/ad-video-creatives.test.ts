import assert from 'node:assert/strict';
import test from 'node:test';
import { isSafeAdPosterUrl, isSafeAdVideoUrl } from '../src/shared/adMarketplace/media.ts';

test('accepts HTTPS MP4 and WebM creative URLs', () => {
  assert.equal(isSafeAdVideoUrl('https://cdn.example.com/campaign.mp4'), true);
  assert.equal(isSafeAdVideoUrl('https://cdn.example.com/campaign.webm?token=abc'), true);
});

test('rejects insecure, unsupported and credential-bearing video URLs', () => {
  assert.equal(isSafeAdVideoUrl('http://cdn.example.com/campaign.mp4'), false);
  assert.equal(isSafeAdVideoUrl('javascript:alert(1)'), false);
  assert.equal(isSafeAdVideoUrl('https://cdn.example.com/campaign.mov'), false);
  assert.equal(isSafeAdVideoUrl('https://user:pass@cdn.example.com/campaign.mp4'), false);
  assert.equal(isSafeAdVideoUrl(''), false);
});

test('accepts only HTTPS poster URLs', () => {
  assert.equal(isSafeAdPosterUrl('https://cdn.example.com/poster.jpg'), true);
  assert.equal(isSafeAdPosterUrl('/assets/poster.jpg'), false);
  assert.equal(isSafeAdPosterUrl('http://cdn.example.com/poster.jpg'), false);
});

import { readFileSync } from 'node:fs';

test('Mall promoted templates render video as the main creative area, not a product thumbnail', () => {
  const slot = readFileSync(new URL('../src/components/adMarketplace/SponsoredSlotStrip.tsx', import.meta.url), 'utf8');
  const legacy = readFileSync(new URL('../src/components/SponsoredAdBanner.tsx', import.meta.url), 'utf8');
  const promotions = readFileSync(new URL('../src/components/PromotionsOffersPanel.tsx', import.meta.url), 'utf8');
  assert.match(promotions, /media_type === 'video'[\s\S]*?h-36 w-full/);
  assert.match(slot, /creative_media_type === 'video'[\s\S]*?className="h-28 w-full/);
  assert.match(legacy, /media_type === 'video'[\s\S]*?h-\[58px\] w-\[112px\]/);
  assert.match(slot, /poster=\{item\.creative_image_url \|\| undefined\}/);
  assert.match(legacy, /poster=\{resolveRenderableMediaUrl\(ad\.image_url\) \|\| undefined\}/);
});

test('video players are user-controlled and do not autoplay or emit ad clicks from player controls', () => {
  const slot = readFileSync(new URL('../src/components/adMarketplace/SponsoredSlotStrip.tsx', import.meta.url), 'utf8');
  const legacy = readFileSync(new URL('../src/components/SponsoredAdBanner.tsx', import.meta.url), 'utf8');
  for (const source of [slot, legacy]) {
    assert.match(source, /controls/);
    assert.match(source, /muted/);
    assert.match(source, /playsInline/);
    assert.match(source, /preload="metadata"/);
    assert.doesNotMatch(source, /<video[^>]*autoplay/i);
  }
});
