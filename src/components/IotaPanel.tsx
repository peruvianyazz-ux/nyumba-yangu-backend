import React, { useEffect, useRef, useState } from 'react';
import { Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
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

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Something went wrong.');

/** The assistant button and chat. Renders nothing until the server says Iota is switched on. */
export function IotaPanel({ token, identity }: IotaPanelProps) {
  const [status, setStatus] = useState<IotaStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<IotaMode | null>(null);
  const [conversation, setConversation] = useState('');
  const [messages, setMessages] = useState<IotaMessage[]>([]);
  const [actions, setActions] = useState<IotaAction[]>([]);
  const [draft, setDraft] = useState('');
  /** The answer so far, while it is still being written. */
  const [partial, setPartial] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);

  const clear = () => {
    setConversation('');
    setMessages([]);
    setActions([]);
    setError('');
  };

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
    end.current?.scrollIntoView({ block: 'end' });
  }, [messages, actions, busy, partial, open]);

  if (!status?.enabled) return null;
  const current = mode && status.modes.includes(mode) ? mode : status.modes[0]!;

  const refresh = () =>
    api
      .iotaStatus(token)
      .then(setStatus)
      .catch(() => undefined);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const send = () => {
    const message = draft.trim();
    if (!message || busy) return;
    setDraft('');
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
        if (!conversation) void refresh();
      } catch (err) {
        // Put the question back so it can be sent again.
        setMessages((list) => list.slice(0, -1));
        setDraft(message);
        throw err;
      } finally {
        setPartial('');
      }
    });
  };

  const openSaved = (id: string) =>
    run(async () => {
      if (!id) return clear();
      const saved = await api.iotaConversation(token, id);
      setConversation(saved.id);
      setMode(saved.mode);
      setMessages(saved.messages);
      setActions(saved.actions);
    });

  const decide = (action: IotaAction, choice: 'confirm' | 'cancel') =>
    run(async () => {
      const done = await api.iotaAction(token, action.id, choice);
      setActions((list) => list.map((item) => (item.id === done.id ? done : item)));
    });

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Iota assistant"
        className="fixed bottom-20 right-3 z-40 inline-flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#141414] px-4 text-xs font-semibold text-white shadow-lg lg:bottom-6 lg:right-6 dark:bg-white dark:text-[#141414]"
      >
        <Sparkles className="h-4 w-4" /> Iota
      </button>
    );
  }

  return (
    <div
      role="dialog"
      aria-label="Iota assistant"
      className="fixed inset-0 z-[80] flex flex-col bg-white text-[#141414] sm:inset-auto sm:bottom-6 sm:right-6 sm:h-[34rem] sm:max-h-[calc(100dvh-3rem)] sm:w-96 sm:rounded-2xl sm:border sm:border-[#E2E8F0] sm:shadow-2xl dark:bg-[#141414] dark:text-white sm:dark:border-[#333]"
    >
      <div className="flex items-center gap-2 border-b border-[#E2E8F0] px-3 py-2 dark:border-[#333]">
        <Sparkles className="h-4 w-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold">Iota</h2>
          {status.modes.length > 1 ? (
            <MazeSelect
              aria-label="Assistant"
              value={current}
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
            <p className="text-xs">{IOTA_MODE_LABELS[current]}</p>
          )}
        </div>
        <button type="button" onClick={clear} disabled={busy} aria-label="New chat" className="p-2 disabled:opacity-40">
          <Plus className="h-4 w-4" />
        </button>
        {conversation ? (
          <button
            type="button"
            aria-label="Delete this chat"
            className="p-2"
            onClick={() =>
              void run(async () => {
                await api.iotaDelete(token, conversation);
                clear();
                await refresh();
              })
            }
          >
            <Trash2 className="h-4 w-4" />
          </button>
        ) : null}
        <button type="button" onClick={() => setOpen(false)} aria-label="Close Iota" className="p-2">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto px-3 py-3 text-sm" aria-live="polite">
        {messages.length === 0 ? (
          <div className="space-y-2">
            <p>
              {status.data_access
                ? 'Ask about your records or how to do something in Maze.'
                : 'Ask how to do something in Maze. Iota cannot see your records yet.'}
            </p>
            <p className="text-xs opacity-70">
              Messages are processed by Google Gemini. Do not type passwords, PINs or ID numbers.
            </p>
            {status.conversations.some((item) => item.mode === current) ? (
              <MazeSelect
                aria-label="Earlier chats"
                value=""
                onChange={(event) => void openSaved(event.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-transparent p-2 text-xs dark:border-[#333]"
              >
                <option value="">Earlier chats…</option>
                {status.conversations
                  .filter((item) => item.mode === current)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
              </MazeSelect>
            ) : null}
          </div>
        ) : null}
        {messages.map((item, index) => (
          <p
            key={index}
            className={`w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 ${
              item.role === 'user'
                ? 'ml-auto bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                : 'bg-[#F1F5F9] dark:bg-[#262626]'
            }`}
          >
            {item.text}
          </p>
        ))}
        {actions.map((action) => (
          <div key={action.id} className="space-y-2 rounded-xl border border-[#E2E8F0] p-3 dark:border-[#333]">
            <p className="font-semibold">{action.summary}</p>
            {action.status === 'pending' ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(action, 'confirm')}
                  className="whitespace-nowrap rounded-lg bg-[#141414] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-[#141414]"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void decide(action, 'cancel')}
                  className="whitespace-nowrap rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold disabled:opacity-50 dark:border-[#333]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <p className="text-xs opacity-70">
                {action.status === 'done' ? 'Done' : action.status === 'cancelled' ? 'Cancelled' : 'Not done. Ask again.'}
              </p>
            )}
          </div>
        ))}
        {partial ? (
          <p className="w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-[#F1F5F9] px-3 py-2 dark:bg-[#262626]">
            {partial}
          </p>
        ) : busy ? (
          <p className="text-xs opacity-70">Working…</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-[#D92B2B]">
            {error}
          </p>
        ) : null}
        <div ref={end} />
      </div>

      <form
        className="flex items-end gap-2 border-t border-[#E2E8F0] p-2 safe-bottom dark:border-[#333]"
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
          className="max-h-24 min-h-[40px] flex-1 resize-none rounded-xl border border-[#E2E8F0] bg-transparent px-3 py-2 text-base sm:text-sm dark:border-[#333]"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          aria-label="Send"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#141414] text-white disabled:opacity-40 dark:bg-white dark:text-[#141414]"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
