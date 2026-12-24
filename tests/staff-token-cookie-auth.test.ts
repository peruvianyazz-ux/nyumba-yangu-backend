import assert from 'node:assert/strict';
import test from 'node:test';
import { api } from '../src/lib/api.ts';
import { setStaffToken, clearStaffToken } from '../src/lib/staffSession.ts';

test('the website (cookie sign-in, no stored token) still sends the staff token', async () => {
  const original = globalThis.fetch;
  let sent: Record<string, string> = {};
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    sent = init?.headers as Record<string, string>;
    return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    setStaffToken('biz', 'staff-token-1');
    await api.restoreSession();
    assert.equal(sent['x-staff-token'], 'staff-token-1');
  } finally {
    clearStaffToken();
    globalThis.fetch = original;
  }
});
