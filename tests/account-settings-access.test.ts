import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountAndHelpModal } from '../src/components/AccountAndHelpModal.tsx';
import { clearStaffToken, setStaffToken } from '../src/lib/staffSession.ts';

const session = {
  token: 'test-owner-session',
  uid: 'business-owner-1',
  username: 'business-owner',
  admin: false,
  role: 'vendor',
  email: 'owner@example.test',
  msg_visible: true,
  has_local_password: true,
  vendor_profile: null,
} as never;

const props = {
  open: true,
  onClose() {},
  session,
  lastSynced: null,
  pendingCount: 0,
  syncing: false,
  conflicts: [],
  policies: {} as never,
  onSyncNow: async () => {},
  onResolveConflict() {},
  onRenameUsername: async () => {},
  onToggleMessageVisibility: async () => {},
  onChangePassword: async () => {},
  onDeleteAccount: async () => {},
  onSignOut: async () => {},
  onSavePolicies: async () => {},
};

function renderSettings(): string {
  return renderToStaticMarkup(h(AccountAndHelpModal, props));
}

test('account-holder settings retain account security controls', () => {
  clearStaffToken();
  const html = renderSettings();
  assert.match(html, /Visibility/);
  assert.match(html, /Username &amp; Password/);
  assert.match(html, /Signed-in devices/);
  assert.match(html, /Encryption &amp; Sync Mode/);
  assert.match(html, /Delete Account/);
});

test('staff sessions never render account-level security controls', () => {
  setStaffToken('business-owner-1', 'stf1.synthetic.signed-token');
  try {
    const html = renderSettings();
    assert.doesNotMatch(html, />Visibility</);
    assert.doesNotMatch(html, /Username &amp; Password/);
    assert.doesNotMatch(html, /Signed-in devices/);
    assert.doesNotMatch(html, /Encryption &amp; Sync Mode/);
    assert.doesNotMatch(html, /Delete Account/);
  } finally {
    clearStaffToken('business-owner-1');
  }
});
