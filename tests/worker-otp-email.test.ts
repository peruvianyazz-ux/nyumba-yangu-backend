import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOtpEmailHtml } from '../worker/index.ts';

test('Worker OTP email renders a branded, prominent selectable code', () => {
  const html = buildOtpEmailHtml('<owner>', '123456', 'verify');
  assert.match(html, /MAZE/);
  assert.match(html, /Verify your email address/);
  assert.match(html, /font-size:38px/);
  assert.match(html, />123456</);
  assert.match(html, /&lt;owner&gt;/);
  assert.match(html, /Copy code panel/i);
  assert.doesNotMatch(html, /<script/i);
});

test('Worker OTP email uses purpose-specific headings', () => {
  assert.match(buildOtpEmailHtml('owner', '654321', 'reset'), /Reset your password/);
  assert.match(buildOtpEmailHtml('owner', '654321', 'owner'), /Confirm your owner sign-in/);
});
