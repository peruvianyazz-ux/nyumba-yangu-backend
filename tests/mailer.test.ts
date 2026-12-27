import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVerificationEmailHtml } from '../server/mailer.ts';

test('verification email renders a prominent code and escapes user-controlled content', () => {
  const html = buildVerificationEmailHtml('Maze', '<owner>', '123456', 15);
  assert.match(html, /font-size:38px/);
  assert.match(html, /letter-spacing:12px/);
  assert.match(html, />123456</);
  assert.match(html, /&lt;owner&gt;/);
  assert.match(html, /tap and hold the code/i);
  assert.doesNotMatch(html, /<script/i);
});

test('password reset email has a purpose-specific heading', () => {
  const html = buildVerificationEmailHtml('Maze', 'owner', '654321', 10, 'password reset');
  assert.match(html, /Reset your password/);
  assert.match(html, />654321</);
});
