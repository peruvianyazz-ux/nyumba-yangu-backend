import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { t, UI_VOCABULARY_EN } from '../../lib/i18n.ts';
import {
  rolesForStaff,
  validateRoleSignIn,
  verifyPinMessageKey,
  type SignInStaffOption,
} from './roleSignInModel.ts';
import { RoleSignInForm, RoleSignInPanel } from './RoleSignInPanel.tsx';
import { publicTitle, safeColour, visibleSections } from './publicBusinessModel.ts';
import { PublicBusinessView } from './PublicBusinessView.tsx';
import { ProfilePageEditor } from './ProfilePageEditor.tsx';
import { toEditorState, toSaveBody, toggle, type ProfileEditorState } from './profilePageModel.ts';

const STAFF: SignInStaffOption[] = [
  { id: 'st-1', name: 'Wanjiru', roles: ['cashier'] },
  { id: 'st-2', name: 'Otieno', roles: ['cashier', 'supervisor'] },
];

describe('validateRoleSignIn', () => {
  it('asks for a name, then a 4-digit PIN', () => {
    assert.deepEqual(validateRoleSignIn({ staffId: '', pin: '1234', role: '', heldRoles: [] }), { ok: false, messageKey: 'signin.error.pick_staff' });
    assert.deepEqual(validateRoleSignIn({ staffId: 'st-1', pin: '123', role: '', heldRoles: ['cashier'] }), { ok: false, messageKey: 'signin.error.pin_digits' });
    assert.deepEqual(validateRoleSignIn({ staffId: 'st-1', pin: '12a4', role: '', heldRoles: ['cashier'] }), { ok: false, messageKey: 'signin.error.pin_digits' });
  });

  it('requires a role choice only when the person holds more than one', () => {
    assert.deepEqual(validateRoleSignIn({ staffId: 'st-2', pin: '1234', role: '', heldRoles: ['cashier', 'supervisor'] }), { ok: false, messageKey: 'signin.error.pick_role' });
    const single = validateRoleSignIn({ staffId: 'st-1', pin: '1234', role: '', heldRoles: ['cashier'] });
    assert.deepEqual(single, { ok: true, body: { staff_id: 'st-1', pin: '1234' } });
  });

  it('builds the exact verify-pin body, trimmed, with requested_role when chosen', () => {
    const r = validateRoleSignIn({ staffId: ' st-2 ', pin: ' 4321 ', role: 'supervisor', heldRoles: ['cashier', 'supervisor'] });
    assert.deepEqual(r, { ok: true, body: { staff_id: 'st-2', pin: '4321', requested_role: 'supervisor' } });
  });
});

describe('rolesForStaff and error mapping', () => {
  it('returns only the chosen person roles', () => {
    assert.deepEqual(rolesForStaff(STAFF, 'st-2'), ['cashier', 'supervisor']);
    assert.deepEqual(rolesForStaff(STAFF, 'missing'), []);
  });

  it('gives the same message for a wrong PIN and an unknown person (401)', () => {
    assert.equal(verifyPinMessageKey(401), 'signin.error.generic');
  });

  it('maps 403 to role not assigned and 429 to a rate-limit message', () => {
    assert.equal(verifyPinMessageKey(403), 'signin.error.role_not_assigned');
    assert.equal(verifyPinMessageKey(429), 'signin.error.rate_limited');
    assert.equal(verifyPinMessageKey(500), 'signin.error.other');
  });

  it('never uses the word "locked" in new text', () => {
    for (const [key, value] of Object.entries(UI_VOCABULARY_EN)) {
      if (/^(signin|publicpage|profile)\./.test(key)) {
        assert.doesNotMatch(value, /\block(ed|out)?\b/i, key);
      }
    }
  });
});

describe('RoleSignInForm markup', () => {
  const base = { staff: STAFF, busy: false, error: '', pin: '', role: '', onStaffChange() {}, onPinChange() {}, onRoleChange() {}, onSubmit() {} };

  it('renders a masked numeric PIN field and autocomplete off', () => {
    const html = renderToStaticMarkup(h(RoleSignInForm, { ...base, staffId: '' }));
    assert.match(html, /type="password"/);
    assert.match(html, /inputMode="numeric"|inputmode="numeric"/);
    assert.match(html, /maxLength="4"|maxlength="4"/);
    assert.match(html, /autoComplete="off"|autocomplete="off"/);
    assert.doesNotMatch(html, /\blocked\b/i);
  });

  it('shows the role picker only for a person with more than one role', () => {
    assert.doesNotMatch(renderToStaticMarkup(h(RoleSignInForm, { ...base, staffId: 'st-1' })), new RegExp(t('signin.role')));
    assert.match(renderToStaticMarkup(h(RoleSignInForm, { ...base, staffId: 'st-2' })), new RegExp(t('signin.role')));
  });

  it('shows the empty message when no staff are set up', () => {
    const html = renderToStaticMarkup(h(RoleSignInForm, { ...base, staff: [], staffId: '' }));
    assert.ok(html.includes(t('signin.empty')));
  });

  it('shows the loading text before the names arrive', () => {
    const html = renderToStaticMarkup(h(RoleSignInPanel, { uid: 'u1', token: null, onSignedIn() {} }));
    assert.ok(html.includes(t('signin.loading')));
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
