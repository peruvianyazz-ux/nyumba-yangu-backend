import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { evaluateDeployReadiness } from '../scripts/check-deploy-readiness.ts';

const tomlText = fs.readFileSync('wrangler.toml', 'utf8');
const unverifiedSecrets = {
  target: 'production',
  mode: 'push' as const,
  tomlText,
  runtimeSecretsVerified: false,
  runtimeSecretNames: null,
  secretsVerificationDetail: 'CLOUDFLARE_API_TOKEN is not set; Worker runtime secrets are UNVERIFIED.',
};

test('Dashboard Git Integration fallback requires production D1 migration attestation', () => {
  const blocked = evaluateDeployReadiness({
    ...unverifiedSecrets,
    prodMigrationsReconciled: false,
  });
  assert.equal(blocked.dashboardGitFallbackEligible, false);
  assert.ok(blocked.blockers.some((blocker) => blocker.includes('Production D1 migration state is not attested')));

  const allowed = evaluateDeployReadiness({
    ...unverifiedSecrets,
    prodMigrationsReconciled: true,
  });
  assert.equal(allowed.dashboardGitFallbackEligible, true);
});
