import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Check,
  CheckCheck,
  Clock,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Store,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { ChatMessage, ChatThreadSummary, SearchableUser } from '../shared/types.ts';
import { StoreAvatar } from './StoreIconPicker.tsx';

interface SupportChatModalProps {
  open: boolean;
  onClose: () => void;
  token: string | null;
  myUid: string;
  isAdmin: boolean;
  threads: ChatThreadSummary[];
  activeThreadId: string;
  messages: ChatMessage[];
  queuedMessages: ChatMessage[];
  loading: boolean;
  initialTopic?: string;
  onSelectThread: (threadId: string) => void;
  onRefresh: () => Promise<void>;
  onSendMessage: (body: string) => Promise<void>;
}

function formatMessageTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function canonicalPeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

export const SupportChatModal: React.FC<SupportChatModalProps> = ({
  open,
  onClose,
  token,
  myUid,
  isAdmin,
  threads,
  activeThreadId,
  messages,
  queuedMessages,
  loading,
  initialTopic,
  onSelectThread,
  onRefresh,
  onSendMessage,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [inboxMode, setInboxMode] = useState<'threads' | 'search'>('threads');
  const [userQuery, setUserQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<SearchableUser[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const combined = [...messages, ...queuedMessages];

  useEffect(() => {
    if (open && initialTopic && !draft) {
      setDraft(initialTopic);
    }
  }, [open, initialTopic, draft]);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [open, combined.length]);

  useEffect(() => {
    if (!open || inboxMode !== 'search' || !token) return;
    let cancelled = false;
    setSearchingUsers(true);
    const t = window.setTimeout(() => {
      api
        .searchMessageUsers(token, userQuery)
        .then((res) => {
          if (!cancelled) setFoundUsers(res.users || []);
        })
        .catch(() => {
          if (!cancelled) setFoundUsers([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingUsers(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [open, inboxMode, userQuery, token]);

  if (!open) return null;

  const isPeerThread = activeThreadId.startsWith('peer:');
  const activeThreadSummary = threads.find(
    (t) => t.thread_id === activeThreadId || t.uid === activeThreadId
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setDraft('');
    try {
      await onSendMessage(text);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-2.5 sm:p-4">
      <div
        className="relative w-full max-w-2xl rounded-[26px] border border-white/15 shadow-2xl shadow-blue-950/60 flex flex-col h-[88vh] max-h-[720px] overflow-hidden text-white"
        style={{
          background: 'linear-gradient(180deg, #090d16 0%, #0f172a 55%, #1e3a8a 100%)',
        }}
      >
        {/* Subtle ambient atmospheric highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[420px] h-[220px] rounded-full opacity-35 blur-3xl"
          style={{
            background: 'radial-gradient(circle, rgba(59,130,246,0.55) 0%, rgba(29,78,216,0) 70%)',
          }}
        />

        {/* Header */}
        <div className="relative z-10 px-4 sm:px-5 py-3.5 border-b border-white/12 bg-white/[0.04] backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <StoreAvatar
              icon={
                activeThreadSummary?.icon ||
                (!isPeerThread && !isAdmin ? 'icon:maze-support' : undefined)
              }
              name={
                isPeerThread
                  ? activeThreadSummary?.shop_name || activeThreadSummary?.username || 'Member'
                  : isAdmin
                    ? activeThreadSummary?.username || 'Messages Inbox'
                    : 'Maze Support'
              }
              size="chat"
              verified={activeThreadSummary?.role === 'vendor' || (!isPeerThread && !isAdmin)}
              role={
                activeThreadSummary?.role ||
                (!isPeerThread && !isAdmin ? 'admin' : 'consumer')
              }
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm sm:text-base font-bold text-white truncate">
                  {isPeerThread
                    ? activeThreadSummary?.shop_name || activeThreadSummary?.username || 'Direct Message'
                    : isAdmin
                      ? activeThreadSummary?.username || 'Support & Messages Inbox'
                      : 'Maze Support & Notices'}
                </h3>
                {activeThreadSummary?.role === 'vendor' && (
                  <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-blue-200/75 truncate">
                {isPeerThread && activeThreadSummary?.shop_name
                  ? `@${activeThreadSummary.username} · Verified Business Chat`
                  : 'Message Maze Support or search visible community members & stores'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setInboxMode((m) => (m === 'search' ? 'threads' : 'search'))}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold min-h-[36px] transition-all ${
                inboxMode === 'search'
                  ? 'bg-blue-600 border-blue-400/60 text-white shadow-sm shadow-blue-500/40'
                  : 'bg-white/[0.08] border-white/15 text-blue-50 hover:bg-white/[0.15]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Find User / Store</span>
              <span className="sm:hidden">Find</span>
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh chat"
              className="p-2 rounded-xl text-blue-100/80 hover:text-white hover:bg-white/10 min-h-[36px] min-w-[36px] flex items-center justify-center transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="p-2 rounded-xl text-blue-100/80 hover:text-white hover:bg-white/10 min-h-[36px] min-w-[36px] flex items-center justify-center transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search Visible Users & Stores Panel */}
        {inboxMode === 'search' && (
          <div className="relative z-10 p-4 border-b border-white/12 bg-slate-950/60 backdrop-blur-xl space-y-3 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-blue-200/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search visible usernames, shop names, or towns..."
                className="w-full min-h-[42px] rounded-2xl border border-white/20 bg-white/10 pl-10 pr-3.5 text-sm text-white placeholder:text-blue-200/60 focus:border-blue-400 focus:outline-none"
              />
            </div>
            <p className="text-[11px] text-blue-200/75">
              Privacy Opt-In (Kenya DPA 2019): Only members &amp; stores that enabled &ldquo;Visible in Message Search&rdquo; appear here.
            </p>
            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
              {searchingUsers ? (
                <p className="text-xs text-blue-200/75 py-2">Searching stores and members...</p>
              ) : foundUsers.length === 0 ? (
                <p className="text-xs text-blue-200/75 py-2">
                  No visible users or stores matched your search.
                </p>
              ) : (
                foundUsers.map((u) => (
                  <button
                    key={u.uid}
                    type="button"
                    onClick={() => {
                      onSelectThread(canonicalPeerThreadId(myUid, u.uid));
                      setInboxMode('threads');
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-2xl bg-white/[0.08] border border-white/15 hover:bg-white/[0.15] hover:border-blue-400/50 flex items-center justify-between gap-2.5 transition-all"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <StoreAvatar
                        icon={u.icon}
                        name={u.shop_name || u.username}
                        size="sm"
                        verified={u.role === 'vendor'}
                        role={u.role}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                          <span>{u.shop_name || u.username}</span>
                          {u.role === 'vendor' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[10px]">
                              <Store className="w-2.5 h-2.5" />
                              Store
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-blue-200/75 truncate">
                          @{u.username}
                          {u.town ? ` · ${u.town}` : ''}
                          {u.county ? ` (${u.county})` : ''}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-blue-300 shrink-0">
                      Message →
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Conversations Bar */}
        <div className="relative z-10 px-4 py-2.5 border-b border-white/10 bg-white/[0.03] flex items-center gap-2 overflow-x-auto shrink-0">
          {threads.length === 0 ? (
            <span className="text-xs text-blue-200/80">Maze Support</span>
          ) : (
            threads.map((t) => {
              const id = t.thread_id || t.uid;
              const selected = id === activeThreadId;
              const label = t.shop_name || t.username;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectThread(id);
                    setInboxMode('threads');
                  }}
                  className={`inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-2xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all border ${
                    selected
                      ? 'bg-blue-600/90 border-blue-300/60 text-white shadow-sm shadow-blue-600/30'
                      : 'bg-white/[0.07] border-white/12 text-blue-100 hover:bg-white/[0.14]'
                  }`}
                >
                  <StoreAvatar
                    icon={t.icon}
                    name={label}
                    size="xs"
                    verified={t.role === 'vendor'}
                    role={t.role || (t.kind === 'support' && !isAdmin ? 'admin' : 'consumer')}
                  />
                  <span>{label}</span>
                  {t.unread > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                        selected ? 'bg-white text-blue-700' : 'bg-rose-500 text-white'
                      }`}
                    >
                      {t.unread}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Messages Feed */}
        <div className="relative z-10 flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {combined.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
              {/* Pure-CSS Ambient Glowing Blue Energy Orb */}
              <div className="relative w-32 h-32 mb-6 flex items-center justify-center">
                <div
                  aria-hidden="true"
                  className="maze-orb-pulse absolute inset-0 rounded-full blur-xl opacity-80"
                  style={{
                    background:
                      'radial-gradient(circle, rgba(96,165,250,0.65) 0%, rgba(37,99,235,0.28) 55%, rgba(15,23,42,0) 75%)',
                  }}
                />
                <div
                  aria-hidden="true"
                  className="maze-orb-spin relative w-24 h-24 rounded-full border border-blue-300/40 shadow-[0_0_40px_rgba(59,130,246,0.55)]"
                  style={{
                    background:
                      'radial-gradient(circle at 32% 30%, rgba(224,242,254,0.95) 0%, rgba(96,165,250,0.85) 26%, rgba(37,99,235,0.9) 62%, rgba(15,23,42,0.95) 100%)',
                  }}
                >
                  <div
                    className="absolute inset-2 rounded-full opacity-75"
                    style={{
                      background:
                        'radial-gradient(circle at 68% 72%, rgba(147,197,253,0.45) 0%, rgba(30,58,138,0) 60%)',
                    }}
                  />
                </div>
              </div>

              <h4 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                How can I help you today?
              </h4>
              <p className="text-xs sm:text-sm text-blue-100/75 mt-2 max-w-sm leading-relaxed">
                Send a message to {activeThreadSummary?.shop_name || activeThreadSummary?.username || 'Maze Support'} below, or tap{' '}
                <strong className="text-white">Find User / Store</strong> to message verified Kenyan stores directly.
              </p>
            </div>
          ) : (
            combined.map((msg) => {
              if (msg.from === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="mx-auto max-w-md rounded-2xl border border-amber-300/35 bg-amber-500/15 backdrop-blur-md px-4 py-3 text-xs text-amber-50"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-amber-300 mb-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Moderation Notice
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                    <p className="mt-1.5 text-[11px] text-amber-200/75 font-mono">
                      {formatMessageTime(msg.received || msg.created)}
                    </p>
                  </div>
                );
              }

              const mine = isPeerThread
                ? msg.from === myUid
                : isAdmin
                  ? msg.from === 'admin'
                  : msg.from === 'user';

              const incomingIcon =
                msg.sender_icon ||
                activeThreadSummary?.icon ||
                (!isPeerThread && !isAdmin ? 'icon:maze-support' : undefined);
              const incomingRole =
                msg.sender_role ||
                activeThreadSummary?.role ||
                (!isPeerThread && !isAdmin ? 'admin' : 'consumer');
              const incomingDisplayName =
                msg.sender_shop_name ||
                msg.sender_name ||
                activeThreadSummary?.shop_name ||
                activeThreadSummary?.username ||
                'Maze';

              return (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2.5 ${mine ? 'justify-end' : 'justify-start'}`}
                >
                  {!mine && (
                    <StoreAvatar
                      icon={incomingIcon}
                      name={incomingDisplayName}
                      size="sm"
                      verified={incomingRole === 'vendor' || (!isPeerThread && !isAdmin)}
                      role={incomingRole}
                      className="mb-0.5"
                    />
                  )}
                  <div
                    className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm shadow-md ${
                      mine ? 'text-white rounded-br-sm' : 'text-white rounded-bl-sm'
                    }`}
                    style={
                      mine
                        ? {
                            background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                            border: '1px solid rgba(147, 197, 253, 0.35)',
                          }
                        : {
                            background: 'rgba(255, 255, 255, 0.10)',
                            backdropFilter: 'blur(14px)',
                            WebkitBackdropFilter: 'blur(14px)',
                            border: '1px solid rgba(255, 255, 255, 0.16)',
                          }
                    }
                  >
                    {!mine && (
                      <p className="text-[11px] font-bold text-blue-200 mb-0.5 flex items-center gap-1">
                        <span>{incomingDisplayName}</span>
                        {incomingRole === 'vendor' && (
                          <BadgeCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                        )}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap leading-relaxed text-white">{msg.body}</p>
                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] ${
                        mine ? 'text-blue-100/90' : 'text-blue-200/75'
                      }`}
                    >
                      <span>{formatMessageTime(msg.created || msg.received)}</span>
                      {mine && (
                        <span className="inline-flex items-center gap-0.5">
                          {msg.queued ? (
                            <>
                              <Clock className="w-3 h-3 text-amber-300" />
                              Queued
                            </>
                          ) : msg.read ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
                              Read
                            </>
                          ) : msg.delivered ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 opacity-80" />
                              Delivered
                            </>
                          ) : (
                            <>
                              <Check className="w-3 h-3" />
                              Sent
                            </>
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Luminous Frosted-Glass Bottom Composer Pill */}
        <form onSubmit={handleSubmit} className="relative z-10 p-3 sm:p-4 shrink-0">
          <div
            className="flex items-center gap-2 rounded-full px-3 py-1.5 shadow-lg shadow-blue-950/50"
            style={{
              background: 'rgba(59, 130, 246, 0.18)',
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: '1px solid rgba(147, 197, 253, 0.35)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.15), 0 8px 24px rgba(15, 23, 42, 0.45)',
            }}
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={1000}
              disabled={isAdmin && !activeThreadId}
              placeholder="Write a message (queues offline automatically)..."
              className="flex-1 min-h-[42px] bg-transparent px-3 text-sm text-white placeholder:text-blue-100/65 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim() || (isAdmin && !activeThreadId)}
              className="min-h-[40px] px-4 rounded-full text-white text-xs sm:text-sm font-semibold disabled:opacity-45 inline-flex items-center gap-1.5 shrink-0 transition-all shadow-sm"
              style={{
                background: 'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)',
              }}
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
