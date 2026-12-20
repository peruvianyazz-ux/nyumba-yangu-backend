import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { t } from '../../lib/i18n';
import { publicTitle, safeColour, visibleSections, type PublicBusinessPayload } from './publicBusinessModel';

/** Route match for the public business page: /b/<slug>. Returns the lower-case slug or null. */
export function parsePublicBusinessSlug(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, '');
  const m = clean.match(/^\/b\/([a-z0-9][a-z0-9-]{0,62})$/i);
  return m ? m[1].toLowerCase() : null;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; page: PublicBusinessPayload }
  | { kind: 'missing' };

/** Public business page. Shows only the sections the server lists and the data it holds. */
export const PublicBusinessPage: React.FC<{ slug: string }> = ({ slug }) => {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    api
      .getPublicBusinessPage(slug)
      .then((res) => {
        if (!cancelled) setState({ kind: 'ready', page: res.page as unknown as PublicBusinessPayload });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: 'missing' });
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (state.kind === 'loading') {
    return <main className="min-h-screen flex items-center justify-center text-sm text-slate-600">{t('public.loading')}</main>;
  }
  if (state.kind === 'missing') {
    return <main className="min-h-screen flex items-center justify-center text-sm text-slate-600">{t('public.unavailable')}</main>;
  }

  const page = state.page;
  const accent = safeColour(page.theme?.accent);
  const surface = safeColour(page.theme?.surface);
  const sections = visibleSections(page);

  return (
    <main
      className="min-h-screen px-4 py-8 sm:px-8"
      style={surface ? { backgroundColor: surface } : undefined}
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2">
          <h1 className="text-2xl font-bold text-slate-900">{publicTitle(page)}</h1>
          {page.tagline && page.tagline.trim() && (
            <p className="text-sm text-slate-600">{page.tagline}</p>
          )}
        </header>
        {sections.map((section) =>
          section === 'about' && page.about ? (
            <section
              key={section}
              className="rounded-2xl bg-white p-5 border-l-4"
              style={accent ? { borderLeftColor: accent } : undefined}
            >
              <h2 className="text-base font-semibold text-slate-900 mb-2">{t('profile.section.about')}</h2>
              <p className="whitespace-pre-line text-sm text-slate-700">{page.about}</p>
            </section>
          ) : null
        )}
      </div>
    </main>
  );
};
