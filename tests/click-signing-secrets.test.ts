import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAdSigningSecret } from '../worker/modules/adMarketplace/service.ts';
import { resolvePartnerSigningSecret } from '../worker/modules/partnerAffiliate/service.ts';

const noDb = { prepare: () => { throw new Error('database must not be read when a Cloudflare secret is set'); } };
const base = { DB: noDb, ENVIRONMENT: 'production' } as never;

test('dedicated click secrets win, are independent, and never touch the database', async () => {
  const env = { ...(base as object), R2_SIGNING_SECRET: 'r2-secret', AD_CLICK_SECRET: 'ad-secret', PARTNER_CLICK_SECRET: 'partner-secret' } as never;
  assert.equal(await resolveAdSigningSecret(env), 'ad-secret');
  assert.equal(await resolvePartnerSigningSecret(env), 'partner-secret');
});

test('without dedicated secrets the R2 signing secret is used, still without the database', async () => {
  const env = { ...(base as object), R2_SIGNING_SECRET: 'r2-secret' } as never;
  assert.equal(await resolveAdSigningSecret(env), 'r2-secret');
  assert.equal(await resolvePartnerSigningSecret(env), 'r2-secret');
});
