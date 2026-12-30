import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import type { IotaAdminOverview } from '../../shared/iota.ts';
import { IOTA_MODE_LABELS } from '../../shared/iota.ts';

const card = 'rounded-2xl border border-slate-200 bg-white p-4';
const input = 'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900';
const button = 'min-h-[44px] rounded-xl px-4 text-sm font-semibold disabled:opacity-50';
const primary = `${button} bg-slate-900 text-white`;
const quiet = `${button} border border-slate-300 bg-white text-slate-700`;

const count = (value: number) => value.toLocaleString('en-KE');
const usd = (value: number) => `$${value.toFixed(value > 0 && value < 1 ? 3 : 2)}`;
const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');

interface Draft {
  account: string;
  daily: string;
  monthly: string;
}

/** Empty means "use the default", so the server is sent null. */
const limit = (value: string) => (value.trim() === '' ? null : Number(value));

export function IotaAdminSection({ sessionToken }: { sessionToken: string | null }) {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<IotaAdminOverview | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setError('');
    return api
      .iotaAdmin(sessionToken, days)
      .then(setData)
      .catch((err) => setError(messageOf(err)));
  }, [sessionToken, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: Draft) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await api.iotaSetLimits(sessionToken, next.account.trim(), {
        daily_tokens: limit(next.daily),
        monthly_usd: limit(next.monthly),
      });
      setDraft(null);
      setNotice('Limits saved.');
      await load();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setSaving(false);
    }
  };

  const alert = error ? (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" onClick={() => void load()} className={quiet}>
        Try again
      </button>
    </div>
  ) : null;

  if (!data) return alert || <p className="p-4 text-sm text-slate-600">Loading Iota usage…</p>;

  const cap = data.defaults.platform_monthly_usd;
  const share = cap > 0 ? Math.min(100, Math.round((data.month.cost_usd / cap) * 100)) : 100;

  const form = (value: Draft, fixed: boolean) => (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        void save(value);
      }}
    >
      {fixed ? null : (
        <label className="text-xs font-semibold text-slate-700">
          Username or account ID
          <input
            required
            className={input}
            value={value.account}
            onChange={(event) => setDraft({ ...value, account: event.target.value })}
          />
        </label>
      )}
      <label className="text-xs font-semibold text-slate-700">
        Tokens a day
        <input
          type="number"
          min="0"
          step="1000"
          className={input}
          value={value.daily}
          placeholder={String(data.defaults.daily_tokens)}
          onChange={(event) => setDraft({ ...value, daily: event.target.value })}
        />
      </label>
      <label className="text-xs font-semibold text-slate-700">
        US dollars a month
        <input
          type="number"
          min="0"
          step="0.5"
          className={input}
          value={value.monthly}
          placeholder={String(data.defaults.monthly_usd)}
          onChange={(event) => setDraft({ ...value, monthly: event.target.value })}
        />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={primary}>
          Save limits
        </button>
        <button type="button" onClick={() => setDraft(null)} className={quiet}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-slate-600 sm:col-span-full">Leave a box empty for the default. Zero switches Iota off.</p>
    </form>
  );

  return (
    <div className="space-y-4 text-slate-900">
      {alert}
      {notice ? (
        <p role="status" className="text-sm font-semibold text-green-700">
          {notice}
        </p>
      ) : null}

      <section aria-labelledby="iota-spend" className={card}>
        <h3 id="iota-spend" className="text-sm font-semibold text-slate-600">
          Iota spend this month
        </h3>
        <p className="mt-1 text-2xl font-bold tabular-nums">
          {usd(data.month.cost_usd)} <span className="text-sm font-medium text-slate-600">of {usd(cap)}</span>
        </p>
        <div
          role="progressbar"
          aria-label="Share of the platform limit used"
          aria-valuenow={share}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"
        >
          <div className={`h-full ${share >= 80 ? 'bg-amber-600' : 'bg-slate-900'}`} style={{ width: `${share}%` }} />
        </div>
        <p className="mt-2 text-xs text-slate-600">
          {count(data.month.requests)} model calls, {count(data.month.tokens)} tokens.{' '}
          {data.model
            ? `${data.model.name} at ${usd(data.model.price.input)} in and ${usd(data.model.price.output)} out per million tokens.`
            : 'Iota is not switched on.'}{' '}
          Account records are {data.data_access ? 'available' : 'not available'} to the model.
        </p>
        <p className="mt-1 text-xs text-slate-600">These are estimates. Your provider's bill is the final figure.</p>
      </section>

      <section aria-labelledby="iota-accounts" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="iota-accounts" className="font-bold">
            Accounts
          </h3>
          <button type="button" className={quiet} onClick={() => setDraft({ account: '', daily: '', monthly: '' })}>
            Set a limit
          </button>
        </div>
        {draft && !data.accounts.some((row) => row.uid === draft.account) ? (
          <div className="mt-3">{form(draft, false)}</div>
        ) : null}
        {data.accounts.length ? (
          <ul className="mt-2 divide-y divide-slate-100">
            {data.accounts.map((row) => (
              <li key={row.uid} className="py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <div className="min-w-0 flex-1 basis-40">
                    <p className="break-all font-semibold">{row.username}</p>
                    <p className="text-xs text-slate-600">
                      {count(row.tokens_today)} tokens today, {count(row.requests)} calls this month
                      {row.daily_tokens !== null || row.monthly_usd !== null ? ', own limit' : ''}
                    </p>
                  </div>
                  <p className="font-semibold tabular-nums">{usd(row.cost_usd)}</p>
                  <button
                    type="button"
                    className={quiet}
                    aria-label={`Edit limits for ${row.username}`}
                    onClick={() =>
                      setDraft({
                        account: row.uid,
                        daily: row.daily_tokens === null ? '' : String(row.daily_tokens),
                        monthly: row.monthly_usd === null ? '' : String(row.monthly_usd),
                      })
                    }
                  >
                    Edit
                  </button>
                </div>
                {draft?.account === row.uid ? <div className="mt-3">{form(draft, true)}</div> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-slate-600">No one has used Iota this month.</p>
        )}
      </section>

      <section aria-labelledby="iota-activity" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="iota-activity" className="font-bold">
            Models and tools
          </h3>
          <div role="group" aria-label="Period" className="flex gap-1">
            {[7, 30, 90].map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={days === option ? primary : quiet}
              >
                {option} days
              </button>
            ))}
          </div>
        </div>
        {data.usage.length ? (
          <ul className="mt-2 divide-y divide-slate-100">
            {data.usage.map((row) => (
              <li key={`${row.kind}:${row.name}:${row.mode}`} className="flex flex-wrap items-baseline gap-x-4 py-2 text-sm">
                <p className="min-w-0 flex-1 basis-48">
                  <span className="break-words font-semibold">{row.name}</span>{' '}
                  <span className="text-xs text-slate-600">
                    {row.kind}, {IOTA_MODE_LABELS[row.mode] || row.mode}
                  </span>
                </p>
                <p className="tabular-nums">{count(row.calls)} calls</p>
                <p className={`tabular-nums ${row.errors ? 'font-semibold text-red-700' : 'text-slate-600'}`}>
                  {count(row.errors)} errors
                </p>
                <p className="tabular-nums text-slate-600">{(row.avg_ms / 1000).toFixed(1)} s average</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-slate-600">Nothing ran in this period.</p>
        )}
      </section>
    </div>
  );
}
