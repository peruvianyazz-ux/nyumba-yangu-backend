import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeVerificationCode } from '../src/components/ui/VerificationCodeInput.tsx';

test('verification code normalization keeps up to six digits', () => {
  assert.equal(normalizeVerificationCode('12 34-56'), '123456');
  assert.equal(normalizeVerificationCode('a1b2c3d4e5f6g7'), '123456');
  assert.equal(normalizeVerificationCode('------'), '');
});
