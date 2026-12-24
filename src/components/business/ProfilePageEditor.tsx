import React, { useEffect, useState } from 'react';
import { api, ApiHttpError } from '../../lib/api.ts';
import { t } from '../../lib/i18n.ts';
import { DETAIL_KEYS, DETAIL_LABELS, MAX_BRAND_COLORS, type DetailKey } from '../../shared/orgRegistry/branding.ts';
import { compressToWebpUnderLimit } from '../../lib/imageCompression.ts';
import {
  PROFILE_LIMITS,
  toEditorState,
  toPageSlug,
  toSaveBody,
  type ProfileEditorState,
  type ProfileRow,
} from './profilePageModel.ts';

interface ProfilePageEditorProps {
  token: string | null;
  /**
   * Whether the signed-in person holds staff.manage. The parent derives this from the server's
   * role data. The editor renders nothing without it, and the server still refuses the calls.
   */
  canManage: boolean;
  /** Called after a successful save, so the workspace picks up the new look. */
  onSaved?: () => void;
  /** Used until the owner types a company name. */
  defaultName?: string;
}

export const ProfilePageEditor: React.FC<ProfilePageEditorProps> = ({ token, canManage, onSaved, defaultName = '' }) => {
  const [state, setState] = useState<ProfileEditorState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!canManage) return;
    let cancelled = false;
    api.getProfilePage(token)
      .then((res) => { if (cancelled) return;
        const next = toEditorState((res.page as ProfileRow | null) ?? null);
        setState({ ...next, companyName: next.companyName || defaultName });
      })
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
    const slug = toPageSlug(state.slug || (state.published ? state.companyName || '' : ''));
    if (slug !== state.slug) patch({ slug });
    if (slug && slug.length < 3) {
      setMessage('');
      setError('Use at least 3 letters or numbers for the page link name.');
      return;
    }
    const checked = toSaveBody({
      ...state,
      slug,
      sections: Array.from(new Set([...state.sections, 'about' as const])),
      publicFields: Array.from(new Set([...state.publicFields, 'company_name', 'logo', 'colors', 'about', 'theme', 'details', 'sections'] as const)),
    });
    if (!checked.ok) {
      setError(t(checked.messageKey));
      return;
    }
    setBusy(true);
    try {
      await api.saveProfilePage(token, checked.body);
      setMessage(t('profile.saved'));
      onSaved?.();
    } catch (err) {
      // Server validation (code and message) is shown inline, as the contract requires.
      setError(err instanceof ApiHttpError ? err.message : t('signin.error.other'));
    } finally {
      setBusy(false);
    }
  };

  const colors = state.colors || [];
  const details = state.details || [];
  const detailOf = (key: DetailKey) => details.find((d) => d.key === key) || { key, value: '', public: false };
  const setDetail = (key: DetailKey, next: { value?: string; public?: boolean }) => {
    const merged = { ...detailOf(key), ...next };
    patch({ details: DETAIL_KEYS.map((k) => (k === key ? merged : detailOf(k))) });
  };
  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      const out = await compressToWebpUnderLimit(file, { maxWidth: 320, maxHeight: 320, maxBytes: 80 * 1024 });
      patch({ logo: out.dataUrl });
    } catch {
      setError('That picture could not be used. Try a different one.');
    }
  };

  const field = 'w-full min-h-[44px] rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3';
  const button = 'min-h-[44px] rounded-full border border-[var(--maze-border)] px-4 text-sm';
  return (
    <form onSubmit={handleSave} className="space-y-4">
      <h2 className="text-lg font-semibold text-[var(--maze-text)]">{t('profile.title')}</h2>
      <p className="text-sm text-[var(--maze-text-muted)]">{t('profile.description')}</p>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">Company name</span>
        <input className={field} maxLength={80} value={state.companyName || ''} disabled={busy} onChange={(e) => patch({ companyName: e.target.value })} />
      </label>
      <div className="text-sm space-y-2">
        <span className="block font-medium">Logo</span>
        {state.logo && <img src={state.logo} alt="Company logo" className="h-20 w-20 rounded-2xl object-contain border border-[var(--maze-border)] bg-white" />}
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Upload logo" disabled={busy} onChange={(e) => void uploadLogo(e.target.files?.[0])} />
        {state.logo && <button type="button" className={button} onClick={() => patch({ logo: '' })}>Remove logo</button>}
      </div>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">Description</span>
        <textarea className={`${field} py-2`} rows={4} maxLength={PROFILE_LIMITS.about} value={state.about} disabled={busy} onChange={(e) => patch({ about: e.target.value })} />
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium mb-1">Primary colours (up to {MAX_BRAND_COLORS})</legend>
        <div className="flex flex-wrap items-center gap-3">
          {colors.map((c, i) => (
            <span key={i} className="inline-flex items-center gap-1">
              <input type="color" aria-label={`Colour ${i + 1}`} value={c} disabled={busy} className="h-11 w-14 rounded-lg" onChange={(e) => patch({ colors: colors.map((x, j) => (j === i ? e.target.value : x)), accent: '', surface: '' })} />
              <button type="button" aria-label={`Remove colour ${i + 1}`} className={button} onClick={() => patch({ colors: colors.filter((_, j) => j !== i), accent: '', surface: '' })}>×</button>
            </span>
          ))}
          {colors.length < MAX_BRAND_COLORS && (
            <button type="button" className={button} onClick={() => patch({ colors: [...colors, '#1D4ED8'] })}>Add colour</button>
          )}
        </div>
        <p className="text-xs text-[var(--maze-text-muted)]">Very light colours are darkened on buttons so text stays readable.</p>
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium mb-1">Business details</legend>
        {DETAIL_KEYS.map((key) => (
          <div key={key} className="text-sm space-y-1">
            <span className="block font-medium">{DETAIL_LABELS[key]}</span>
            <input className={field} aria-label={DETAIL_LABELS[key]} maxLength={200} value={detailOf(key).value} disabled={busy} onChange={(e) => setDetail(key, { value: e.target.value })} />
            <label className="flex items-center gap-2 min-h-[32px]">
              <input type="checkbox" checked={detailOf(key).public} disabled={busy} onChange={(e) => setDetail(key, { public: e.target.checked })} />
              Show publicly
            </label>
          </div>
        ))}
      </fieldset>
      <label className="block text-sm">
        <span className="block mb-1 font-medium">{t('profile.slug')}</span>
        <input
          className={field}
          value={state.slug}
          disabled={busy}
          autoCapitalize="none"
          placeholder="your-shop-name"
          onChange={(e) => patch({ slug: e.target.value })}
          onBlur={() => patch({ slug: toPageSlug(state.slug) })}
        />
        <span className="mt-1 block text-xs text-[var(--maze-text-muted)] break-all">
          Your Maze page: /b/{toPageSlug(state.slug) || 'your-shop-name'}. Your own website goes in Website above.
        </span>
      </label>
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
