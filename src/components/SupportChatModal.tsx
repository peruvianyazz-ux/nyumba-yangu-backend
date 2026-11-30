import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  MessageSquare,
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
  }, [open, initialTopic]);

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-3 sm:p-4">
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 flex flex-col h-[86vh] max-h-[700px]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="w-5 h-5 text-[#1F5FCF] shrink-0" />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                {isPeerThread
                  ? `Direct Message · ${activeThreadSummary?.username || 'Member'}`
                  : isAdmin
                    ? 'Support & Messages Inbox'
                    : 'Messages, Support & Notices'}
              </h3>
              <p className="text-xs text-slate-500">
                Message Maze Support or search visible community members &amp; vendors
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setInboxMode((m) => (m === 'search' ? 'threads' : 'search'))}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[3px] border text-xs font-semibold min-h-[36px] ${
                inboxMode === 'search'
                  ? 'bg-[#1F5FCF] border-[#1F5FCF] text-white'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Find User
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh chat"
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 min-h-[36px] min-w-[36px] flex items-center justify-center"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close chat"
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 min-h-[36px] min-w-[36px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search Visible Users Panel */}
        {inboxMode === 'search' && (
          <div className="p-4 border-b border-slate-200 bg-[#F5F7FA] space-y-3 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search visible usernames, shop names, or towns..."
                className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-sm focus:border-[#1F5FCF] focus:outline-none"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Only members &amp; vendors who enabled &ldquo;Visible in Message Search&rdquo; in
              Settings appear here.
            </p>
            <div className="max-h-40 overflow-y-auto space-y-1.5">
              {searchingUsers ? (
                <p className="text-xs text-slate-500 py-2">Searching...</p>
              ) : foundUsers.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  No visible users matched your search.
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
                    className="w-full text-left px-3 py-2 rounded-xl bg-white border border-slate-200 hover:border-[#1F5FCF] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                        {u.username}
                        {u.role === 'vendor' && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[2px] bg-emerald-100 text-[#15803D] text-[10px]">
                            <Store className="w-2.5 h-2.5" />
                            Vendor
                          </span>
                        )}
                      </p>
                      {(u.shop_name || u.town) && (
                        <p className="text-[11px] text-slate-500 truncate">
                          {u.shop_name}
                          {u.town ? ` · ${u.town}` : ''}
                          {u.county ? ` (${u.county})` : ''}
                        </p>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-[#1F5FCF] shrink-0">
                      Message →
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Conversations Bar */}
        <div className="px-4 py-2.5 border-b border-slate-200 bg-[#F5F7FA] flex items-center gap-2 overflow-x-auto shrink-0">
          {threads.length === 0 ? (
            <span className="text-xs text-slate-500">Maze Support</span>
          ) : (
            threads.map((t) => {
              const id = t.thread_id || t.uid;
              const selected = id === activeThreadId;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectThread(id);
                    setInboxMode('threads');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[3px] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    selected
                      ? 'bg-[#1F5FCF] text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{t.username}</span>
                  {t.unread > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                        selected ? 'bg-white text-[#1F5FCF]' : 'bg-[#D92B2B] text-white'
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
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-[#F5F7FA]">
          {combined.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4">
              <MessageSquare className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-sm font-medium text-slate-700">No messages in this conversation</p>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                Send a message below or click &ldquo;Find User&rdquo; above to search visible
                community members and vendors.
              </p>
            </div>
          ) : (
            combined.map((msg) => {
              if (msg.from === 'system') {
                return (
                  <div
                    key={msg.id}
                    className="mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-slate-800"
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-[#D97706] mb-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Moderation Notice
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                    <p className="mt-1.5 text-[11px] text-slate-500 font-mono">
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

              return (
                <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm ${
                      mine
                        ? 'bg-[#1F5FCF] text-white rounded-br-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                    }`}
                  >
                    {!mine && msg.sender_name && (
                      <p className="text-[11px] font-bold text-[#1F5FCF] mb-0.5">
                        {msg.sender_name}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.body}</p>
                    <div
                      className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] ${
                        mine ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      <span>{formatMessageTime(msg.created || msg.received)}</span>
                      {mine && (
                        <span className="inline-flex items-center gap-0.5">
                          {msg.queued ? (
                            <>
                              <Clock className="w-3 h-3" />
                              Queued
                            </>
                          ) : msg.read ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5" />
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

        {/* Compose */}
        <form
          onSubmit={handleSubmit}
          className="p-3.5 sm:p-4 border-t border-slate-200 bg-white flex items-center gap-2.5 shrink-0 rounded-b-2xl"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={1000}
            disabled={isAdmin && !activeThreadId}
            placeholder="Write a message (queues offline automatically)..."
            className="flex-1 min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-[#1F5FCF] focus:outline-none disabled:bg-slate-50"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim() || (isAdmin && !activeThreadId)}
            className="min-h-[44px] px-4 rounded-[3px] bg-[#1F5FCF] text-white text-xs sm:text-sm font-semibold hover:bg-[#194EB0] disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </div>
    </div>
  );
};
