import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAdSigningSecret } from '../worker/modules/adMarketplace/service.ts';
import { resolvePartnerSigningSecret } from '../worker/modules/partnerAffiliate/service.ts';

const noDb = { prepare: () => { throw new Error('database must not be read when a Cloudflare secret is set'); } };
const base = { DB: noDb, ENVIRONMENT: 'production' } as never;

test('dedicated click secrets win, are independent, and never touch the database', async () => {
  const env = { ...(base as object), R2_SIGNING_SECRET: 'test-click-r2-value', AD_CLICK_SECRET: 'test-click-ad-value', PARTNER_CLICK_SECRET: 'test-click-partner-value' } as never;
  assert.equal(await resolveAdSigningSecret(env), 'test-click-ad-value');
  assert.equal(await resolvePartnerSigningSecret(env), 'test-click-partner-value');
});

test('without dedicated secrets the R2 signing secret is used, still without the database', async () => {
  const env = { ...(base as object), R2_SIGNING_SECRET: 'test-click-r2-value' } as never;
  assert.equal(await resolveAdSigningSecret(env), 'test-click-r2-value');
  assert.equal(await resolvePartnerSigningSecret(env), 'test-click-r2-value');
});
