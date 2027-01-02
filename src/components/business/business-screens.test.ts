import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { t, UI_VOCABULARY_EN } from '../../lib/i18n.ts';
import {
  COMPANY_ID_PATTERN,
  canManageSensitiveAccountSettings,
  companyLoginMessageKey,
  formatCompanyIdInput,
  shouldLockToCounter,
  validateCompanyLogin,
} from './roleSignInModel.ts';
import { RoleSignInForm, storeCounterLock } from './RoleSignInPanel.tsx';
import { StaffDeviceGate } from './StaffDeviceGate.tsx';
import { AccountAndHelpModal } from '../AccountAndHelpModal.tsx';
import { clearStaffToken, loadStaffRole, setStaffToken } from '../../lib/staffSession.ts';
import { StaffManagerModal } from '../BusinessModals.tsx';
import { publicTitle, safeColour, visibleSections } from './publicBusinessModel.ts';
import { PublicBusinessView } from './PublicBusinessView.tsx';
import { ProfilePageEditor } from './ProfilePageEditor.tsx';
import { toEditorState, toSaveBody, toggle, type ProfileEditorState } from './profilePageModel.ts';

describe('company ID input formatting', () => {
  it('inserts the separator after the three-letter role code while typing or pasting', () => {
    assert.equal(formatCompanyIdInput('c'), 'C');
    assert.equal(formatCompanyIdInput('cas'), 'CAS');
    assert.equal(formatCompanyIdInput('casp'), 'CAS-P');
    assert.equal(formatCompanyIdInput('cas-p34'), 'CAS-P34');
    assert.equal(formatCompanyIdInput('CASP34'), 'CAS-P34');
    assert.equal(formatCompanyIdInput('cas-p0o1i'), 'CAS-P0O');
    assert.equal(formatCompanyIdInput('cas-io1'), 'CAS-IO1');
    assert.match('CAS-IO1', COMPANY_ID_PATTERN);
    assert.match('OWN-001', COMPANY_ID_PATTERN);
    assert.match('OWN-IO0', COMPANY_ID_PATTERN);
  });
});

describe('sensitive account settings access', () => {
  it('allows household account holders and platform admins, but denies non-owner business staff and unknown roles', () => {
    assert.equal(canManageSensitiveAccountSettings('consumer', false, null), true);
    assert.equal(canManageSensitiveAccountSettings('vendor', true, 'cashier'), true);
    assert.equal(canManageSensitiveAccountSettings('vendor', false, 'owner'), true);
    for (const role of ['cashier', 'sales_attendant', 'accountant', 'auditor', 'manager', null, undefined]) {
      assert.equal(canManageSensitiveAccountSettings('vendor', false, role), false, String(role));
    }
  });
});

describe('validateCompanyLogin', () => {
  it('asks for a company ID in the XXX-XXX shape and a password', () => {
    assert.deepEqual(validateCompanyLogin({ companyId: '', password: 'x' }), { ok: false, messageKey: 'signin.error.company_id' });
    assert.deepEqual(validateCompanyLogin({ companyId: 'CAS-P3', password: 'x' }), { ok: false, messageKey: 'signin.error.company_id' });
    assert.deepEqual(validateCompanyLogin({ companyId: 'CAS-P0', password: 'x' }), { ok: false, messageKey: 'signin.error.company_id' });
    assert.deepEqual(validateCompanyLogin({ companyId: 'CAS-P34', password: '' }), { ok: false, messageKey: 'signin.error.password' });
  });

  it('builds the exact company-login body, trimmed and upper-cased, password untouched', () => {
    const r = validateCompanyLogin({ companyId: ' sup-w75 ', password: ' Secret pass 1 ' });
    assert.deepEqual(r, { ok: true, body: { company_id: 'SUP-W75', password: ' Secret pass 1 ' } });
  });

  it('accepts all alphanumeric characters in the issued format, including I, O, 0 and 1', () => {
    for (const id of ['CAS-P34', 'SUP-W75', 'CAS-P0O', 'CAS-101', 'CAS-IO1']) {
      assert.match(id, COMPANY_ID_PATTERN);
      assert.equal(validateCompanyLogin({ companyId: id, password: 'x' }).ok, true, id);
    }
    assert.doesNotMatch('CAS-P3', COMPANY_ID_PATTERN);
    assert.doesNotMatch('CAS_P34', COMPANY_ID_PATTERN);
  });
});

describe('companyLoginMessageKey', () => {
  it('gives the same message for a wrong password and an unknown company ID (401)', () => {
    assert.equal(companyLoginMessageKey(401), 'signin.error.generic');
  });

  it('maps paused, cooldown and contract end to their own messages', () => {
    assert.equal(companyLoginMessageKey(423), 'signin.error.paused');
    assert.equal(companyLoginMessageKey(429), 'signin.error.cooldown');
    assert.equal(companyLoginMessageKey(403), 'signin.error.contract_ended');
    assert.equal(companyLoginMessageKey(500), 'signin.error.other');
  });

  it('never uses the word "locked" in new sign-in text', () => {
    for (const [key, value] of Object.entries(UI_VOCABULARY_EN)) {
      if (/^(signin|publicpage|profile)\./.test(key)) {
        assert.doesNotMatch(value, /\block(ed|out)?\b/i, key);
      }
    }
  });
});

describe('counter lock after staff sign-in', () => {
  it('limits every role except owner and general manager to what their permissions allow', () => {
    assert.equal(shouldLockToCounter('cashier'), true);
    assert.equal(shouldLockToCounter('accountant'), true);
    assert.equal(shouldLockToCounter('auditor'), true);
    assert.equal(shouldLockToCounter('supervisor'), true);
    assert.equal(shouldLockToCounter('hr_manager'), true);
    assert.equal(shouldLockToCounter('owner'), false);
    assert.equal(shouldLockToCounter('manager'), false);
  });

  it('writes the lock record for this tab and clears it for other roles', () => {
    const store = new Map<string, string>();
    (globalThis as { sessionStorage?: unknown }).sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    try {
      setStaffToken('owner-1', 'staff-token', 'cashier');
      assert.equal(loadStaffRole('owner-1'), 'cashier');
      storeCounterLock('owner-1', { id: 'st-1', name: 'Wanjiru', role: 'cashier' }, 'cashier');
      assert.deepEqual(JSON.parse(store.get('maze_cashier_owner-1') || 'null'), { id: 'st-1', name: 'Wanjiru', role: 'cashier' });
      storeCounterLock('owner-1', { id: 'st-2', name: 'Otieno', role: 'manager' }, 'manager');
      assert.equal(store.has('maze_cashier_owner-1'), false);
      setStaffToken('owner-1', 'owner-token', 'owner');
      assert.equal(loadStaffRole('owner-1'), 'owner');
      clearStaffToken('owner-1');
      assert.equal(loadStaffRole('owner-1'), null);
    } finally {
      delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    }
  });
});

describe('RoleSignInForm markup', () => {
  const base = { busy: false, error: '', companyId: '', password: '', onCompanyIdChange() {}, onPasswordChange() {}, onSubmit() {} };

  it('renders a company ID text field and a password field, never a PIN', () => {
    const html = renderToStaticMarkup(h(RoleSignInForm, base));
    assert.match(html, /placeholder="XXX-XXX"/);
    assert.match(html, /type="password"/);
    assert.doesNotMatch(html, /inputMode="numeric"|inputmode="numeric"/);
    assert.doesNotMatch(html, /\bPIN\b/);
    assert.doesNotMatch(html, /\blocked\b/i);
  });

  it('shows the error text when one is given', () => {
    const html = renderToStaticMarkup(h(RoleSignInForm, { ...base, error: t('signin.error.generic') }));
    assert.ok(html.includes(t('signin.error.generic')));
  });
});

describe('staff modal: issue company ID', () => {
  const member = { id: 'st-9', name: 'Wanjiru', role: 'cashier', active: true } as never;
  const common = {
    open: true,
    staff: [member],
    saving: false,
    onClose() {},
    onSaveStaff: async () => {},
    onLockToCashier() {},
  };

  it('offers Issue company ID for each member when the handler is provided', () => {
    const html = renderToStaticMarkup(h(StaffManagerModal, { ...common, onIssueCredentials: async () => ({ company_id: 'CAS-P34', setup_code: 'AbC234DeF567', expires_at: '2027-01-02T00:00:00.000Z' }) }));
    assert.match(html, /Issue company ID/);
  });

  it('does not offer it when no handler is provided', () => {
    const html = renderToStaticMarkup(h(StaffManagerModal, common));
    assert.doesNotMatch(html, /Issue company ID/);
  });
});

describe('StaffDeviceGate', () => {
  it('while the owner setup status is checking, shows only a sign-out control and no business data', () => {
    // The gate asks the server whether the owner must set the company password first. Until it answers,
    // neither the setup form nor the sign-in form is shown (static render does not run effects).
    const html = renderToStaticMarkup(h(StaffDeviceGate, {
      session: { uid: 'biz-1', token: 'tok', signin_only: true } as never,
      onSignedIn() {},
      onSignOut() {},
    }));
    assert.ok(html.includes(t('signin.sign_out')));
    assert.doesNotMatch(html, /type="password"/);
    assert.doesNotMatch(html, /Sales|Inventory|Ledger/);
  });
});

describe('public business page', () => {
  it('shows about only when the section is listed and filled; hours and contact never render', () => {
    const page = { slug: 'mama-njeri', about: 'We sell staples.', sections: ['about', 'hours', 'contact'] };
    assert.deepEqual(visibleSections(page), ['about']);
    assert.deepEqual(visibleSections({ slug: 'x', about: '', sections: ['about'] }), []);
  });

  it('rejects non-hex colours and falls back to the slug as title', () => {
    assert.equal(safeColour('#A1B2C3'), '#A1B2C3');
    assert.equal(safeColour('red'), undefined);
    assert.equal(safeColour('#GGGGGG'), undefined);
    assert.equal(publicTitle({ slug: 'mama-njeri' }), 'mama-njeri');
  });

  it('renders headline and about, and no style for a bad colour', () => {
    const html = renderToStaticMarkup(h(PublicBusinessView, {
      page: { slug: 's', headline: 'Mama Njeri Minimart', about: 'Open daily.', sections: ['about'], theme: { surface: 'javascript:1' } },
    }));
    assert.ok(html.includes('Mama Njeri Minimart'));
    assert.ok(html.includes('Open daily.'));
    assert.doesNotMatch(html, /javascript:/);
  });
});

describe('profile page editor', () => {
  it('renders nothing without staff.manage', () => {
    assert.equal(renderToStaticMarkup(h(ProfilePageEditor, { token: null, canManage: false })), '');
  });

  it('parses the JSON columns from GET and drops unknown keys', () => {
    const s = toEditorState({
      slug: 'mama-njeri',
      headline: 'H',
      theme_json: '{"accent":"#112233","surface":""}',
      sections_json: '["about","hours","bogus"]',
      public_fields_json: 'not json',
      published: 1,
    });
    assert.deepEqual(s.sections, ['about', 'hours']);
    assert.deepEqual(s.publicFields, []);
    assert.equal(s.accent, '#112233');
    assert.equal(s.published, true);
  });

  it('blocks bad colours and publishing without an address, before any request', () => {
    const base: ProfileEditorState = { slug: '', headline: '', tagline: '', about: '', accent: '', surface: '', sections: [], publicFields: [], published: false };
    assert.deepEqual(toSaveBody({ ...base, accent: 'blue' }), { ok: false, messageKey: 'profile.error.colour' });
    assert.deepEqual(toSaveBody({ ...base, published: true }), { ok: false, messageKey: 'profile.error.slug_required' });
  });

  it('builds the PUT body with lowercase slug, trimmed and capped text', () => {
    const r = toSaveBody({
      slug: ' Mama-Njeri ', headline: `  ${'x'.repeat(100)}  `, tagline: '', about: '', accent: '#aabbcc', surface: '',
      sections: ['about'], publicFields: ['headline'], published: true,
    });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.body.slug, 'mama-njeri');
    assert.equal((r.body.headline as string).length, 80);
    assert.deepEqual(r.body.theme, { accent: '#aabbcc', surface: null });
    assert.deepEqual(r.body.public_fields, ['headline']);
  });

  it('toggle adds and removes without mutating the input', () => {
    const before = ['about'];
    assert.deepEqual(toggle(before, 'hours'), ['about', 'hours']);
    assert.deepEqual(toggle(before, 'about'), []);
    assert.deepEqual(before, ['about']);
  });
});


describe('account settings role visibility', () => {
  const common = {
    open: true,
    initialTab: 'account' as const,
    onClose() {},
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

  it('does not render account security controls for a sales attendant', () => {
    const html = renderToStaticMarkup(h(AccountAndHelpModal, {
      ...common,
      session: { token: 't', username: 'staff', uid: 'u', admin: false, role: 'vendor', msg_visible: true } as never,
      staffRole: 'cashier',
    }));
    for (const label of ['Visibility', 'Username & Password', 'Signed-in devices', 'Encryption & Sync Mode', 'Delete Account']) {
      assert.doesNotMatch(html, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    assert.match(html, /Appearance/);
    assert.match(html, /Help &amp; Legal/);
  });

  it('renders owner account controls for the business owner', () => {
    const html = renderToStaticMarkup(h(AccountAndHelpModal, {
      ...common,
      session: { token: 't', username: 'owner', uid: 'u', admin: false, role: 'vendor', msg_visible: true } as never,
      staffRole: 'owner',
    }));
    for (const label of ['Visibility', 'Username &amp; Password', 'Signed-in devices', 'Encryption &amp; Sync Mode', 'Delete Account']) {
      assert.ok(html.includes(label), label);
    }
  });
});
