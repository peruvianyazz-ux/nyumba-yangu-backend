import React from 'react';
import { t } from '../../lib/i18n.ts';
import {
  publicTitle,
  safeColour,
  visibleSections,
  type PublicBusinessPayload,
} from './publicBusinessModel.ts';

/** Read-only public business page. Shows only what the owner marked public. */
export const PublicBusinessView: React.FC<{ page: PublicBusinessPayload }> = ({ page }) => {
  const surface = safeColour(page.theme?.surface);
  const accent = safeColour(page.theme?.accent);
  const sections = visibleSections(page);
  return (
    <main
      className="min-h-screen px-4 py-8"
      style={surface ? { backgroundColor: surface } : undefined}
    >
      <div className="mx-auto max-w-[720px] space-y-4">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold text-[var(--maze-text)]">{publicTitle(page)}</h1>
          {page.tagline && page.tagline.trim() && (
            <p className="text-base text-[var(--maze-text-muted)]">{page.tagline}</p>
          )}
          {accent && <span aria-hidden="true" className="block h-1 w-16 rounded-full" style={{ backgroundColor: accent }} />}
        </header>
        {sections.includes('about') && page.about && (
          <section aria-labelledby="public-about" className="space-y-2">
            <h2 id="public-about" className="text-lg font-semibold text-[var(--maze-text)]">{t('publicpage.about')}</h2>
            <p className="whitespace-pre-line text-[var(--maze-text)]">{page.about}</p>
          </section>
        )}
      </div>
    </main>
  );
};
