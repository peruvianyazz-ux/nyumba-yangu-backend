import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import type { AdminTaxonomyState } from '../../shared/taxonomy/types.ts';

/** Platform admin: publishes the standard categories that every business reads. */
export const StandardCategoriesPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [state, setState] = useState<AdminTaxonomyState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.adminTaxonomy(token).then(setState).catch((e: Error) => setError(e.message));
  }, [token]);

  const publish = async () => {
    if (!window.confirm('Publish the standard categories? A published version cannot be edited.')) return;
    setBusy(true);
    setError('');
    try {
      setState(await api.adminPublishTaxonomy(token));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white rounded-[8px] border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Standard categories</h3>
        <p className="text-xs text-slate-600" aria-live="polite">
          {error ||
            (!state
              ? 'Checking.'
              : state.published
                ? `Version ${state.version} is published.${state.matches_app ? '' : ' The app holds newer changes that need a new version.'}`
                : `${state.category_count.toLocaleString()} categories are ready to publish.`)}
        </p>
      </div>
      {state && !state.published && (
        <button
          type="button"
          onClick={publish}
          disabled={busy}
          className="min-h-[44px] rounded-[8px] bg-[#141414] px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? 'Publishing' : 'Publish'}
        </button>
      )}
    </section>
  );
};
