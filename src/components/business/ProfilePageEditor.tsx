import React, { useEffect, useState } from 'react';
import { api, ApiHttpError } from '../../lib/api.ts';
import { t, type I18nKey } from '../../lib/i18n.ts';
import {
  PROFILE_LIMITS,
  PROFILE_PUBLIC_FIELDS,
  PROFILE_SECTION_KEYS,
  toEditorState,
  toSaveBody,
  toggle,
  type ProfileEditorState,
  type ProfilePublicFieldKey,
  type ProfileRow,
  type ProfileSectionKey,
} from './profilePageModel.ts';

interface ProfilePageEditorProps {
  token: string | null;
  /**
   * Whether the signed-in person holds staff.manage. The parent derives this from the server's
   * role data. The editor renders nothing without it, and the server still refuses the calls.
   */
  canManage: boolean;
}

const SECTION_LABEL: Record<ProfileSectionKey, I18nKey> = {
  about: 'profile.section.about',
  hours: 'profile.section.hours',
  contact: 'profile.section.contact',
  location: 'profile.section.location',
  announcements: 'profile.section.announcements',
  products: 'profile.section.products',
  signin: 'profile.section.signin',
};

const FIELD_LABEL: Record<ProfilePublicFieldKey, I18nKey> = {
  headline: 'profile.field.headline',
  tagline: 'profile.field.tagline',
  about: 'profile.field.about',
  theme: 'profile.field.theme',
  sections: 'profile.field.sections',
};

export const ProfilePageEditor: React.FC<ProfilePageEditorProps> = ({ token, canManage }) => {
  const [state, setState] = useState<ProfileEditorState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    api.getProfilePage(token)
      .then((res) => { if (!cancelled) setState(toEditorState((res.page as ProfileRow | null) ?? null)); })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : t('signin.error.other'));
      });
    return () => { cancelled = true; };
  }, [token, canManage]);

  if (!canManage) return null;
  if (loadError) return <p role="alert" className="text-sm text-[var(--maze-danger)]">{loadError}</p>;
  if (!state) return null;

  const patch = (next: Partial<ProfileEditorState>) => {
    setMessage('');
    setState((cur) => (cur ? { ...cur, ...next } : cur));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const checked = toSaveBody(state);
    if (!checked.ok) {
      setError(t(checked.messageKey));
      return;
    }
    setBusy(true);
    try {
      await api.saveProfilePage(token, checked.body);
      setMessage(t('profile.saved'));
    } catch (err) {
      // Server validation (code and message) is shown inline, as the contract requires.
      setError(err instanceof ApiHttpError ? err.message : t('signin.error.other'));
    } finally {
      setBusy(false);
    }
  };

  const field = 'w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3';
  return (
    <form onSubmit={handleSave} className="space-y-4">
      <h2 className="text-lg font-semibold text-[var(--maze-text)]">{t('profile.title')}</h2>
      <p className="text-sm text-[var(--maze-text-muted)]">{t('profile.description')}</p>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">{t('profile.slug')}</span>
        <input className={field} value={state.slug} disabled={busy} onChange={(e) => patch({ slug: e.target.value })} />
      </label>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">{t('profile.headline')}</span>
        <input className={field} maxLength={PROFILE_LIMITS.headline} value={state.headline} disabled={busy} onChange={(e) => patch({ headline: e.target.value })} />
      </label>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">{t('profile.tagline')}</span>
        <input className={field} maxLength={PROFILE_LIMITS.tagline} value={state.tagline} disabled={busy} onChange={(e) => patch({ tagline: e.target.value })} />
      </label>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">{t('profile.about')}</span>
        <textarea className={`${field} py-2`} rows={4} maxLength={PROFILE_LIMITS.about} value={state.about} disabled={busy} onChange={(e) => patch({ about: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="block mb-1 font-medium">{t('profile.accent')}</span>
          <input className={field} placeholder="#RRGGBB" value={state.accent} disabled={busy} onChange={(e) => patch({ accent: e.target.value })} />
        </label>
        <label className="block text-sm">
          <span className="block mb-1 font-medium">{t('profile.surface')}</span>
          <input className={field} placeholder="#RRGGBB" value={state.surface} disabled={busy} onChange={(e) => patch({ surface: e.target.value })} />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium mb-1">{t('profile.sections')}</legend>
        {PROFILE_SECTION_KEYS.map((key) => (
          <label key={key} className="flex items-center gap-2 text-sm min-h-[32px]">
            <input type="checkbox" checked={state.sections.includes(key)} disabled={busy} onChange={() => patch({ sections: toggle(state.sections, key) })} />
            {t(SECTION_LABEL[key])}
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium mb-1">{t('profile.public_fields')}</legend>
        {PROFILE_PUBLIC_FIELDS.map((key) => (
          <label key={key} className="flex items-center gap-2 text-sm min-h-[32px]">
            <input type="checkbox" checked={state.publicFields.includes(key)} disabled={busy} onChange={() => patch({ publicFields: toggle(state.publicFields, key) })} />
            {t(FIELD_LABEL[key])}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-sm min-h-[32px]">
        <input type="checkbox" checked={state.published} disabled={busy} onChange={() => patch({ published: !state.published })} />
        {t('profile.published')}
      </label>
      {error && <p role="alert" className="text-sm text-[var(--maze-danger)]">{error}</p>}
      {message && <p role="status" className="text-sm text-[var(--maze-text-muted)]">{message}</p>}
      <button type="submit" disabled={busy} className="min-h-[44px] rounded-full bg-[var(--maze-accent)] px-5 text-[var(--maze-accent-ink,#fff)] font-semibold disabled:opacity-60">
        {busy ? t('profile.saving') : t('profile.save')}
      </button>
    </form>
  );
};
