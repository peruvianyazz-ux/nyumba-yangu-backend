import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, History, Plus, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { EnergyOrb } from './EnergyOrb.tsx';
import { MazeSelect } from './MazeSelect.tsx';
import { api } from '../lib/api.ts';
import {
  IOTA_MAX_MESSAGE,
  IOTA_MODE_LABELS,
  type IotaAction,
  type IotaMessage,
  type IotaMode,
  type IotaStatus,
} from '../shared/iota.ts';

interface IotaPanelProps {
  token: string | null;
  /** Changes when the signed-in person changes, so nothing carries over. */
  identity: string;
}

interface StarterPrompt {
  label: string;
  text: string;
  requiresData?: boolean;
}

const STARTER_PROMPTS: Record<IotaMode, StarterPrompt[]> = {
  business: [
    { label: 'Last 7 days sales', text: 'Summarize my sales for the last 7 days.', requiresData: true },
    { label: 'Low stock items', text: 'Which products are at or below reorder level?', requiresData: true },
    { label: 'Record an M-Pesa sale', text: 'How do I record an M-Pesa sale in Maze?' },
  ],
  household: [
    { label: "This month's spending", text: 'Summarize my household spending this month.', requiresData: true },
    { label: 'Shopping list', text: 'What is on my shopping list?', requiresData: true },
    { label: 'Add bread to list', text: 'Add 1 loaf of bread to my shopping list.' },
    { label: 'Compare prices', text: 'How do I compare prices across shops in Maze?' },
  ],
  admin: [
    { label: 'Platform counts', text: 'Give me the current platform overview counts.', requiresData: true },
    { label: 'Manage accounts', text: 'How do I manage vendor accounts and limits?' },
  ],
};

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong. Try again.');

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--maze-accent)]';
/** 44px square: a comfortable touch target around a small icon. */
const iconButton = `grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-[var(--maze-surface-muted)] disabled:opacity-40 ${focusRing}`;
const primaryButton = `min-h-[44px] rounded-xl bg-[var(--maze-accent)] px-4 text-sm font-semibold text-[var(--maze-surface)] disabled:opacity-50 ${focusRing}`;
const quietButton = `min-h-[44px] rounded-xl bg-[var(--maze-surface-muted)] px-4 text-sm font-semibold disabled:opacity-50 ${focusRing}`;

const actionState: Record<Exclude<IotaAction['status'], 'pending'>, string> = {
  done: 'Done',
  cancelled: 'Cancelled. Nothing changed.',
  failed: 'Not saved. Ask Iota again.',
  expired: 'Expired. Ask Iota again.',
};

const when = (seconds: number) => new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function Meter({ label, percent }: { label: string; percent: number }) {
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span>{label}</span>
        <span className="tabular-nums">{percent}% used</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--maze-surface-muted)]"
      >
        <div
          className={`h-full rounded-full ${percent >= 80 ? 'bg-[var(--maze-warning)]' : 'bg-[var(--maze-accent)]'}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

/** The assistant button and chat. Renders nothing until the server says Iota is switched on. */
export function IotaPanel({ token, identity }: IotaPanelProps) {
  const [status, setStatus] = useState<IotaStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [mode, setMode] = useState<IotaMode | null>(null);
  const [conversation, setConversation] = useState('');
  const [messages, setMessages] = useState<IotaMessage[]>([]);
  const [actions, setActions] = useState<IotaAction[]>([]);
  const [draft, setDraft] = useState('');
  /** The answer so far, while it is still being written. */
  const [partial, setPartial] = useState('');
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<'idle' | 'processing' | 'action' | 'error'>('idle');
  const [error, setError] = useState('');
  const [lastFailedMessage, setLastFailedMessage] = useState('');
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  /** What is waiting for a second tap: a chat id, or 'all'. */
  const [deleting, setDeleting] = useState('');
  const end = useRef<HTMLDivElement>(null);

  const clear = () => {
    setConversation('');
    setMessages([]);
    setActions([]);
    setError('');
    setLastFailedMessage('');
    setCopiedIndex(null);
    setView('chat');
  };

  useEffect(() => {
    const openIota = () => {
      setView('chat');
      setOpen(true);
    };
    window.addEventListener('maze:open-iota', openIota);
    return () => window.removeEventListener('maze:open-iota', openIota);
  }, []);

  useEffect(() => {
    let live = true;
    setStatus(null);
    setOpen(false);
    setMode(null);
    clear();
    api
      .iotaStatus(token)
      .then((next) => live && setStatus(next))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [token, identity]);

  useEffect(() => {
    if (view === 'chat') end.current?.scrollIntoView({ block: 'end' });
  }, [messages, actions, busy, partial, open, view]);

  if (!status?.enabled) return null;
  const current = mode && status.modes.includes(mode) ? mode : status.modes[0]!;

  const refresh = () =>
    api
      .iotaStatus(token)
      .then(setStatus)
      .catch(() => undefined);

  const run = async (work: () => Promise<void>, stage: 'processing' | 'action' = 'processing') => {
    setBusy(true);
    setActivity(stage);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err));
      setActivity('error');
    } finally {
      setBusy(false);
      setActivity((current) => current === 'error' ? 'error' : 'idle');
    }
  };

  const send = (override?: string) => {
    const message = (override ?? draft).trim();
    if (!message || busy) return;
    setDraft('');
    setLastFailedMessage('');
    setMessages((list) => [...list, { role: 'user', text: message }]);
    void run(async () => {
      try {
        const reply = await api.iotaChat(
          token,
          { message, mode: current, conversation_id: conversation || undefined },
          (piece) => setPartial((text) => text + piece)
        );
        setConversation(reply.conversation_id);
        setMessages((list) => [...list, { role: 'assistant', text: reply.reply }]);
        setActions((list) => [...list, ...reply.actions]);
        setStatus((previous) => previous && { ...previous, allowance: reply.allowance ?? previous.allowance });
        if (!conversation) void refresh();
      } catch (err) {
        // Put the question back so it can be sent again.
        setMessages((list) => list.slice(0, -1));
        setDraft(message);
        setLastFailedMessage(message);
        throw err;
      } finally {
        setPartial('');
      }
    });
  };

  const copyReply = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedIndex(index);
      window.setTimeout(() => {
        setCopiedIndex((prev) => (prev === index ? null : prev));
      }, 1500);
    } catch {
      // Clipboard API can be unavailable in restricted webviews.
    }
  };

  const openSaved = (id: string) =>
    run(async () => {
      const saved = await api.iotaConversation(token, id);
      setConversation(saved.id);
      setMode(saved.mode);
      setMessages(saved.messages);
      setActions(saved.actions);
      setView('chat');
    });

  const remove = (id: string) =>
    run(async () => {
      if (id === 'all') await api.iotaDeleteAll(token);
      else await api.iotaDelete(token, id);
      if (id === 'all' || id === conversation) {
        clear();
        setView('history');
      }
      setDeleting('');
      await refresh();
    });

  const decide = (action: IotaAction, choice: 'confirm' | 'cancel') =>
    run(async () => {
      const done = await api.iotaAction(token, action.id, choice);
      setActions((list) => list.map((item) => (item.id === done.id ? { ...item, status: done.status } : item)));
    }, 'action');

  if (!open) {
    return (
      <div className="fixed bottom-20 right-3 z-40 lg:bottom-6 lg:right-6">
        <EnergyOrb size="sm" activity="idle" />
      </div>
    );
  }

  const { day_percent: day, month_percent: month } = status.allowance;
  const usedUp = day >= 100 || month >= 100;
  const starters = STARTER_PROMPTS[current].filter((prompt) => status.data_access || !prompt.requiresData);
  const promptRadius = current === 'business' ? 'rounded-[8px]' : 'rounded-full';

  return (
    <div
      role="dialog"
      aria-label="Iota assistant"
      onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
      className="fixed inset-0 z-[80] flex flex-col bg-[var(--maze-surface)] text-[var(--maze-text)] safe-top sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[38rem] sm:max-h-[calc(100dvh-3rem)] sm:w-[26rem] sm:rounded-[20px] sm:border sm:border-[var(--maze-border)]"
    >
      <header className="flex items-center gap-1.5 border-b border-[var(--maze-border)] px-2.5 py-1.5">
        {view === 'history' ? (
          <button type="button" onClick={() => setView('chat')} aria-label="Back to chat" className={iconButton}>
            <ArrowLeft aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
          </button>
        ) : (
          <span className="grid h-11 w-11 shrink-0 place-items-center">
            <EnergyOrb size="sm" activity={partial ? 'generating' : activity} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold leading-tight">{view === 'history' ? 'Your chats' : 'Iota'}</h2>
            {view === 'history' ? null : (
              <span className="rounded-[4px] bg-[var(--maze-surface-muted)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--maze-text-muted)]">
                {status.data_access ? 'Data on' : 'Help only'}
              </span>
            )}
          </div>
          {view === 'history' ? null : status.modes.length > 1 ? (
            <MazeSelect
              aria-label="Assistant"
              value={current}
              disabled={busy}
              onChange={(event) => {
                setMode(event.target.value as IotaMode);
                clear();
              }}
              className="max-w-full bg-transparent text-xs"
            >
              {status.modes.map((item) => (
                <option key={item} value={item}>
                  {IOTA_MODE_LABELS[item]}
                </option>
              ))}
            </MazeSelect>
          ) : (
            <p className="text-xs text-[var(--maze-text-muted)]">{IOTA_MODE_LABELS[current]}</p>
          )}
        </div>
        {view === 'chat' ? (
          <button
            type="button"
            onClick={() => {
              setDeleting('');
              setView('history');
              void refresh();
            }}
            disabled={busy}
            aria-label="Your chats"
            className={iconButton}
          >
            <History aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
          </button>
        ) : null}
        <button type="button" onClick={clear} disabled={busy} aria-label="New chat" className={iconButton}>
          <Plus aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
        </button>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close Iota" className={iconButton}>
          <X aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
        </button>
      </header>

      {view === 'history' ? (
        <div className="flex-1 space-y-4 overflow-y-auto px-3 py-3 text-sm">
          <section aria-label="Allowance" className="space-y-3">
            <Meter label="Today" percent={day} />
            <Meter label="This month" percent={month} />
          </section>
          {status.conversations.length ? (
            <ul className="divide-y divide-[var(--maze-surface-muted)]">
              {status.conversations.map((item) => (
                <li key={item.id} className="py-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void openSaved(item.id)}
                      className={`min-h-[44px] min-w-0 flex-1 rounded-lg text-left ${focusRing}`}
                    >
                      <span className="block truncate font-medium">{item.title}</span>
                      <span className="block text-xs text-[var(--maze-text-muted)]">
                        {IOTA_MODE_LABELS[item.mode]}, {when(item.updated)}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDeleting(item.id)}
                      aria-label={`Delete chat: ${item.title}`}
                      className={iconButton}
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </div>
                  {deleting === item.id ? (
                    <div className="flex gap-2 pb-2">
                      <button type="button" disabled={busy} onClick={() => void remove(item.id)} className={primaryButton}>
                        Delete chat
                      </button>
                      <button type="button" onClick={() => setDeleting('')} className={quietButton}>
                        Keep it
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>No saved chats yet.</p>
          )}
          <p className="text-xs text-[var(--maze-text-muted)]">
            Chats are removed {status.keep_days} days after their last message.
          </p>
          {status.conversations.length > 1 ? (
            deleting === 'all' ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void remove('all')} className={primaryButton}>
                  Delete all chats
                </button>
                <button type="button" onClick={() => setDeleting('')} className={quietButton}>
                  Keep them
                </button>
              </div>
            ) : (
              <button type="button" onClick={() => setDeleting('all')} className={quietButton}>
                Delete all
              </button>
            )
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-[var(--maze-danger)]">
              {error}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-3 text-sm" aria-live="polite">
          {messages.length === 0 ? (
            <div className="space-y-3 py-1">
              <div className="space-y-1">
                <p className="text-base font-semibold tracking-tight">
                  {status.data_access ? 'Ask about your records or how Maze works.' : 'Ask how to do something in Maze.'}
                </p>
                {status.data_access ? null : (
                  <p className="text-xs text-[var(--maze-text-muted)]">Iota cannot see your account records yet.</p>
                )}
              </div>
              {starters.length ? (
                <div className="flex flex-wrap gap-1.5" aria-label="Suggested prompts">
                  {starters.map((prompt) => (
                    <button
                      key={prompt.label}
                      type="button"
                      disabled={busy || usedUp}
                      onClick={() => send(prompt.text)}
                      className={`min-h-[36px] border border-[var(--maze-border)] bg-[var(--maze-surface-muted)] px-3 text-xs font-medium text-[var(--maze-text)] hover:border-[var(--maze-text-muted)] disabled:opacity-40 ${promptRadius} ${focusRing}`}
                    >
                      {prompt.label}
                    </button>
                  ))}
                </div>
              ) : null}
              <p className="text-xs text-[var(--maze-text-muted)]">
                Messages are processed by Google Gemini. Do not type passwords, PINs or ID numbers.
              </p>
            </div>
          ) : null}
          {messages.map((item, index) => (
            <div key={index} className={`flex flex-col ${item.role === 'user' ? 'items-end' : 'items-start'}`}>
              <p
                className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 ${
                  item.role === 'user'
                    ? 'bg-[var(--maze-msg-sent-bg)] text-[var(--maze-msg-sent-text)]'
                    : 'bg-[var(--maze-msg-received-bg)] text-[var(--maze-msg-received-text)]'
                }`}
              >
                {item.text}
              </p>
              {item.role === 'assistant' ? (
                <button
                  type="button"
                  onClick={() => void copyReply(item.text, index)}
                  aria-label={copiedIndex === index ? 'Copied reply' : 'Copy reply'}
                  className={`mt-1 inline-flex min-h-[28px] items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--maze-text-muted)] hover:bg-[var(--maze-surface-muted)] hover:text-[var(--maze-text)] ${focusRing}`}
                >
                  {copiedIndex === index ? (
                    <>
                      <Check aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              ) : null}
            </div>
          ))}
          {actions.map((action) => (
            <section
              key={action.id}
              aria-label="Change waiting for you"
              className="space-y-3 rounded-xl border border-[var(--maze-border)] p-3"
            >
              <p className="font-semibold">{action.summary}</p>
              {action.details?.length ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                  {action.details.map((detail) => (
                    <React.Fragment key={detail.label}>
                      <dt className="text-[var(--maze-text-muted)]">{detail.label}</dt>
                      <dd className="break-words font-medium">{detail.value}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              ) : null}
              {action.status === 'pending' ? (
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => void decide(action, 'confirm')} className={primaryButton}>
                    Confirm
                  </button>
                  <button type="button" disabled={busy} onClick={() => void decide(action, 'cancel')} className={quietButton}>
                    Cancel
                  </button>
                </div>
              ) : (
                <p className="text-xs text-[var(--maze-text-muted)]">{actionState[action.status]}</p>
              )}
            </section>
          ))}
          {busy ? <div className="flex items-center gap-2 px-1 py-1" role="status" aria-live="polite"><EnergyOrb size="sm" activity={partial ? 'generating' : activity} /><span className="text-xs text-[var(--maze-text-muted)]">{partial ? 'Responding…' : activity === 'action' ? 'Applying change…' : 'Thinking…'}</span></div> : null}
          {partial ? (
            <p className="w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-[var(--maze-msg-received-bg)] px-3 py-2 text-[var(--maze-msg-received-text)]">
              {partial}
            </p>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--maze-danger)]/30 bg-[var(--maze-surface-muted)] px-3 py-2 text-xs text-[var(--maze-danger)]"
            >
              <span className="min-w-0 flex-1">{error}</span>
              {lastFailedMessage ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => send(lastFailedMessage)}
                  className={`inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-[6px] border border-[var(--maze-border)] bg-[var(--maze-surface)] px-2.5 text-xs font-semibold text-[var(--maze-text)] disabled:opacity-40 ${focusRing}`}
                >
                  <RotateCcw aria-hidden="true" strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </button>
              ) : null}
            </div>
          ) : null}
          <div ref={end} />
        </div>
      )}

      {view === 'chat' ? (
        <div className="border-t border-[var(--maze-border)] p-2 safe-bottom">
          {day >= 80 || month >= 80 ? (
            <p role="status" className="mb-2 text-xs text-[var(--maze-warning)]">
              {usedUp
                ? `You have used ${day >= 100 ? "today's" : "this month's"} Iota allowance.`
                : `${Math.max(day, month)}% of your Iota allowance is used.`}
            </p>
          ) : null}
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <textarea
              aria-label="Message Iota"
              value={draft}
              rows={1}
              maxLength={IOTA_MAX_MESSAGE}
              placeholder="Ask Iota"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              className={`max-h-24 min-h-[44px] flex-1 resize-none rounded-xl border border-[var(--maze-border)] bg-transparent px-3 py-2.5 text-base sm:text-sm ${focusRing}`}
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              aria-label="Send"
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--maze-accent)] text-[var(--maze-surface)] disabled:opacity-40 ${focusRing}`}
            >
              <Send aria-hidden="true" strokeWidth={1.5} className="h-4 w-4" />
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
