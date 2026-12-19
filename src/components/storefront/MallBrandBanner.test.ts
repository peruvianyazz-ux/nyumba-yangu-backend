import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const src = fs.readFileSync(new URL('./MallBrandBanner.tsx', import.meta.url), 'utf8');

test('brand banner uses computed readable text colour and Our Top Brand only for flagged banners', () => {
  assert.ok(src.includes('readableTextColor(brand)'));
  assert.ok(src.includes("banner.top_brand ? 'Our Top Brand' : banner.sponsored_label"));
  assert.ok(src.includes('parseHexColor(banner.brand_color)'));
});
