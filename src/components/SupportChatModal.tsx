import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCheck,
  Clock,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Megaphone,
  Mic,
  Music,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Store,
  UserPlus,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  CHAT_ACCEPT_BY_PICKER,
  createAttachmentId,
  defaultChatMediaStorageAdapter,
  probeMediaDuration,
  revokeAttachmentObjectUrls,
  stageChatFiles,
  type ChatMediaStorageAdapter,
  type StagedMediaEntry,
} from '../lib/chatMedia.ts';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type ChatMediaAttachment,
  type ChatMessage,
  type ChatThreadSummary,
  type SearchableUser,
} from '../shared/types.ts';
import { ChatMediaBubble } from './chat/ChatMediaBubble.tsx';
import { ChatMediaStagingTray } from './chat/ChatMediaStagingTray.tsx';
import { VoiceNoteRecorderBar, type RecordedVoiceNote } from './chat/VoiceNoteRecorderBar.tsx';
import { EnergyOrb } from './EnergyOrb.tsx';
import { StoreAvatar } from './StoreIconPicker.tsx';

interface LocalMediaThreadEntry {
  msg: ChatMessage;
  blobs: Record<string, Blob>;
}

interface SupportChatModalProps {
  open: boolean;
  onClose: () => void;
  token: string | null;
  myUid: string;
  isAdmin: boolean;
  appMode?: 'consumer' | 'business';
  threads: ChatThreadSummary[];
  activeThreadId: string;
  messages: ChatMessage[];
  queuedMessages: ChatMessage[];
  loading: boolean;
  initialTopic?: string;
  onSelectThread: (threadId: string) => void;
  onRefresh: () => Promise<void>;
  onSendMessage: (body: string) => Promise<void>;
  mediaStorageAdapter?: ChatMediaStorageAdapter;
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

function getCalendarDayKey(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatChatDateChip(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const now = new Date();
  if (
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate()
  ) {
    return 'Today';
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatListTime(iso?: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  const now = new Date();
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) {
    return dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    dt.getFullYear() === yesterday.getFullYear() &&
    dt.getMonth() === yesterday.getMonth() &&
    dt.getDate() === yesterday.getDate()
  ) {
    return 'Yesterday';
  }
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function canonicalPeerThreadId(uidA: string, uidB: string): string {
  return uidA < uidB ? `peer:${uidA}:${uidB}` : `peer:${uidB}:${uidA}`;
}

function renderStatusTicks(opts: {
  queued?: boolean;
  delivered?: string | null;
  read?: string | null;
  compact?: boolean;
}) {
  const iconCls = opts.compact ? 'w-3.5 h-3.5' : 'w-3.5 h-3.5';
  if (opts.queued) {
    return (
      <span
        className="inline-flex items-center gap-0.5 text-amber-300"
        title="Waiting to send"
        aria-label="Waiting to send"
      >
        <Clock className={iconCls} />
        {!opts.compact && <span>Waiting</span>}
      </span>
    );
  }
  if (opts.read) {
    return (
      <span
        className="inline-flex items-center gap-0.5 text-[#38BDF8] drop-shadow-[0_0_5px_rgba(56,189,248,0.6)]"
        title="Read"
        aria-label="Read"
      >
        <CheckCheck className={iconCls} />
        {!opts.compact && <span>Read</span>}
      </span>
    );
  }
  if (opts.delivered) {
    return (
      <span
        className="inline-flex items-center gap-0.5 text-slate-300/80"
        title="Delivered"
        aria-label="Delivered"
      >
        <CheckCheck className={iconCls} />
        {!opts.compact && <span>Delivered</span>}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-0.5 text-slate-300/85"
      title="Sent"
      aria-label="Sent"
    >
      <Check className={iconCls} />
      {!opts.compact && <span>Sent</span>}
    </span>
  );
}

const CHAT_THEMES = {
  consumer: {
    shellBg: '#111418',
    shadow: 'shadow-black/55',
    auraTop: 'radial-gradient(circle, rgba(202,210,218,0.12) 0%, rgba(125,137,149,0.055) 55%, rgba(17,20,24,0) 78%)',
    sidebarBg: '#171B20',
    headerBg: 'rgba(23, 27, 32, 0.90)',
    activeRowBg: 'rgba(210, 218, 225, 0.09)',
    activeRowBorder: 'rgba(210, 218, 225, 0.18)',
    unreadPill: 'bg-[#D9E0E6] text-[#20262C]',
    unreadTime: 'text-[#D9E0E6]',
    accentText: 'text-[#D9E0E6]',
    accentSub: 'text-slate-300/75',
    myBubbleBg: '#24292F',
    myBubbleBorder: '1px solid rgba(255, 255, 255, 0.08)',
    otherBubbleBg: '#353C44',
    otherBubbleBorder: '1px solid rgba(255, 255, 255, 0.10)',
    composerBg: '#20252B',
    composerBorder: '1px solid rgba(220, 228, 235, 0.14)',
    sendBtnBg: '#D6DDE3',
    plusFabBg: '#D6DDE3',
    badgeLabel: 'Maze Messages',
  },
  business: {
    shellBg: '#0B141A',
    shadow: 'shadow-emerald-950/75',
    auraTop: 'radial-gradient(circle, rgba(37,211,102,0.16) 0%, rgba(5,150,105,0.06) 55%, rgba(11,20,26,0) 75%)',
    sidebarBg: '#111B21',
    headerBg: 'rgba(17, 27, 33, 0.94)',
    activeRowBg: 'rgba(37, 211, 102, 0.14)',
    activeRowBorder: 'rgba(37, 211, 102, 0.40)',
    unreadPill: 'bg-[#25D366] text-[#052E16]',
    unreadTime: 'text-[#25D366]',
    accentText: 'text-emerald-300',
    accentSub: 'text-slate-300/75',
    myBubbleBg: '#005C4B',
    myBubbleBorder: '1px solid rgba(37, 211, 102, 0.24)',
    otherBubbleBg: '#202C33',
    otherBubbleBorder: '1px solid rgba(255, 255, 255, 0.08)',
    composerBg: '#202C33',
    composerBorder: '1px solid rgba(255, 255, 255, 0.12)',
    sendBtnBg: '#00A884',
    plusFabBg: '#00A884',
    badgeLabel: 'Maze Business Inbox',
  },
} as const;

export const SupportChatModal: React.FC<SupportChatModalProps> = ({
  open,
  onClose,
  token,
  myUid,
  isAdmin,
  appMode = 'consumer',
  threads,
  activeThreadId,
  messages,
  queuedMessages,
  loading,
  initialTopic,
  onSelectThread,
  onRefresh,
  onSendMessage,
  mediaStorageAdapter = defaultChatMediaStorageAdapter,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [inboxMode, setInboxMode] = useState<'threads' | 'search'>('threads');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'stores'>('all');
  const [mobilePane, setMobilePane] = useState<'list' | 'chat'>('list');
  const [listFilter, setListFilter] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<SearchableUser[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [stagedEntries, setStagedEntries] = useState<StagedMediaEntry[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [dragOverFeed, setDragOverFeed] = useState(false);
  const [localMediaByThread, setLocalMediaByThread] = useState<Record<string, LocalMediaThreadEntry[]>>({});

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const attachMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const stagedEntriesRef = useRef<StagedMediaEntry[]>([]);
  const localMediaRef = useRef<Record<string, LocalMediaThreadEntry[]>>({});
  const wasOpenRef = useRef(false);
  const lastDmKeyRef = useRef('');

  stagedEntriesRef.current = stagedEntries;
  localMediaRef.current = localMediaByThread;

  const theme = CHAT_THEMES[appMode];
  const localThreadMessages = useMemo(
    () => (localMediaByThread[activeThreadId] || []).map((entry) => entry.msg),
    [localMediaByThread, activeThreadId]
  );

  const combined = useMemo(() => {
    const seen = new Set(messages.map((m) => m.id));
    const merged = [
      ...messages,
      ...queuedMessages.filter((q) => !seen.has(q.id)),
      ...localThreadMessages,
    ];
    return merged.sort((a, b) =>
      String(a.received || a.created || '').localeCompare(String(b.received || b.created || '')),
    );
  }, [messages, queuedMessages, localThreadMessages]);

  // Revoke any remaining temporary blob object URLs on unmount
  useEffect(() => {
    return () => {
      revokeAttachmentObjectUrls(stagedEntriesRef.current.map((e) => e.attachment));
      const allLocal = Object.values(localMediaRef.current).flat();
      for (const entry of allLocal) {
        if (entry.msg.attachments) {
          revokeAttachmentObjectUrls(entry.msg.attachments);
        }
      }
    };
  }, []);

  // Close attachment popover when clicking outside or pressing Escape
  useEffect(() => {
    if (!attachMenuOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (attachMenuWrapRef.current && !attachMenuWrapRef.current.contains(ev.target as Node)) {
        setAttachMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setAttachMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [attachMenuOpen]);

  // On modal open or direct DM target change: if triggered with a specific topic/peer DM,
  // jump straight to chat pane on mobile and prefill the product inquiry draft;
  // otherwise when multiple chats exist, start on the WhatsApp-style Chats list view on mobile.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastDmKeyRef.current = '';
      setSendError(null);
      setMediaNotice(null);
      setAttachMenuOpen(false);
      setRecordingVoice(false);
      return;
    }
    const dmKey = `${activeThreadId}::${initialTopic || ''}`;
    const isFreshOpen = !wasOpenRef.current;
    const isNewDmTarget = Boolean(initialTopic) && dmKey !== lastDmKeyRef.current;
    if (isFreshOpen || isNewDmTarget) {
      if (initialTopic) {
        setDraft(initialTopic);
        setMobilePane('chat');
      } else {
        setMobilePane(threads.length > 1 ? 'list' : 'chat');
      }
      setInboxMode('threads');
      setSendError(null);
      setMediaNotice(null);
      lastDmKeyRef.current = dmKey;
    }
    wasOpenRef.current = true;
  }, [open, initialTopic, activeThreadId, threads.length]);

  useEffect(() => {
    setSendError(null);
    setMediaNotice(null);
    setAttachMenuOpen(false);
    setRecordingVoice(false);
  }, [activeThreadId]);

  useEffect(() => {
    if (!open) return;
    const isDesktopViewport =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 768px)').matches
        : false;
    if (mobilePane === 'chat' || isDesktopViewport) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      if (isDesktopViewport && inboxMode === 'threads') {
        composerInputRef.current?.focus();
      }
    }
  }, [open, mobilePane, inboxMode, combined.length, activeThreadId]);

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

  const filteredThreads = useMemo(() => {
    const q = listFilter.trim().toLowerCase();
    return threads.filter((t) => {
      if (inboxFilter === 'unread' && (t.unread || 0) <= 0) return false;
      if (inboxFilter === 'stores' && t.role !== 'vendor' && t.kind !== 'announcement') return false;
      if (!q) return true;
      return (
        t.username.toLowerCase().includes(q) ||
        (t.shop_name || '').toLowerCase().includes(q) ||
        (t.last?.body || '').toLowerCase().includes(q)
      );
    });
  }, [threads, listFilter, inboxFilter]);

  if (!open) return null;

  const isAnnouncements = activeThreadId === ANNOUNCEMENTS_THREAD_ID;
  const isPeerThread = activeThreadId.startsWith('peer:');
  const activePeerUid = isPeerThread
    ? activeThreadId
        .slice(5)
        .split(':')
        .find((id) => id && id !== myUid) || ''
    : '';
  const activeSearchPeer = activePeerUid ? foundUsers.find((u) => u.uid === activePeerUid) : undefined;
  const activeThreadSummary = threads.find(
    (t) => t.thread_id === activeThreadId || t.uid === activeThreadId
  );
  const isReadOnlyChannel = Boolean(isAnnouncements && !isAdmin);

  const handleOpenThread = (tid: string) => {
    setSendError(null);
    setMediaNotice(null);
    onSelectThread(tid);
    setInboxMode('threads');
    setMobilePane('chat');
  };

  const handleStageSelectedFiles = (fileList: FileList | File[] | null) => {
    if (!fileList || isReadOnlyChannel) return;
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;
    setSendError(null);
    setAttachMenuOpen(false);

    const { staged, errors } = stageChatFiles(incoming, {
      currentCount: stagedEntries.length,
    });
    if (errors.length > 0) {
      setSendError(errors[0]);
    }
    if (staged.length === 0) return;

    setStagedEntries((prev) => [...prev, ...staged]);

    // Probe audio/video duration asynchronously so preview cards & players show length immediately
    for (const entry of staged) {
      const { id, kind, localObjectUrl } = entry.attachment;
      if (localObjectUrl && (kind === 'video' || kind === 'audio' || kind === 'voice')) {
        void probeMediaDuration(localObjectUrl, kind).then((dur) => {
          if (!dur) return;
          setStagedEntries((prev) =>
            prev.map((item) =>
              item.attachment.id === id
                ? { ...item, attachment: { ...item.attachment, durationSec: dur } }
                : item
            )
          );
        });
      }
    }
  };

  const handleRemoveStagedAttachment = (attachmentId: string) => {
    setStagedEntries((prev) => {
      const target = prev.find((e) => e.attachment.id === attachmentId);
      if (target) {
        revokeAttachmentObjectUrls([target.attachment]);
      }
      return prev.filter((e) => e.attachment.id !== attachmentId);
    });
  };

  const handleClearStagedAttachments = () => {
    setStagedEntries((prev) => {
      revokeAttachmentObjectUrls(prev.map((e) => e.attachment));
      return [];
    });
  };

  const updateLocalAttachment = (
    threadId: string,
    messageId: string,
    attachmentId: string,
    patch: Partial<ChatMediaAttachment>
  ) => {
    setLocalMediaByThread((prev) => {
      const list = prev[threadId];
      if (!list) return prev;
      return {
        ...prev,
        [threadId]: list.map((entry) =>
          entry.msg.id !== messageId
            ? entry
            : {
                ...entry,
                msg: {
                  ...entry.msg,
                  attachments: (entry.msg.attachments || []).map((att) =>
                    att.id === attachmentId ? { ...att, ...patch } : att
                  ),
                },
              }
        ),
      };
    });
  };

  const runAttachmentUploads = async (
    threadId: string,
    messageId: string,
    items: StagedMediaEntry[]
  ) => {
    setUploadingMedia(true);
    let sawDisabledNotice: string | null = null;

    await Promise.all(
      items.map(async ({ attachment, file }) => {
        updateLocalAttachment(threadId, messageId, attachment.id, {
          deliveryStatus: 'uploading',
          uploadProgress: 5,
          errorMessage: undefined,
        });
        const res = await mediaStorageAdapter.upload(attachment, file, {
          threadId,
          onProgress: (pct) => {
            updateLocalAttachment(threadId, messageId, attachment.id, {
              deliveryStatus: 'uploading',
              uploadProgress: pct,
            });
          },
        });
        updateLocalAttachment(threadId, messageId, attachment.id, {
          deliveryStatus: res.status,
          uploadProgress: res.status === 'uploaded' ? 100 : attachment.uploadProgress,
          remoteUrl: res.remoteUrl,
          errorMessage: res.errorMessage,
        });
        if (!res.ok && res.errorMessage && !sawDisabledNotice) {
          sawDisabledNotice = res.errorMessage;
        }
      })
    );

    setUploadingMedia(false);
    if (sawDisabledNotice) {
      setMediaNotice(sawDisabledNotice);
    }
  };

  const dispatchLocalMediaEntries = async (caption: string, entriesToDispatch: StagedMediaEntry[]) => {
    const threadId = activeThreadId;
    const messageId = `local_${createAttachmentId()}`;
    const nowIso = new Date().toISOString();
    const senderFrom = isAnnouncements
      ? 'admin'
      : isPeerThread
        ? myUid
        : isAdmin && threadId !== myUid
          ? 'admin'
          : 'user';

    const blobs: Record<string, Blob> = {};
    const attachments: ChatMediaAttachment[] = entriesToDispatch.map((e) => {
      blobs[e.attachment.id] = e.file;
      return {
        ...e.attachment,
        deliveryStatus: 'uploading',
        uploadProgress: 0,
      };
    });

    const localMsg: ChatMessage = {
      id: messageId,
      thread_id: threadId,
      from: senderFrom,
      body: caption,
      created: nowIso,
      received: nowIso,
      delivered: null,
      read: null,
      localOnly: true,
      attachments,
    };

    setLocalMediaByThread((prev) => ({
      ...prev,
      [threadId]: [...(prev[threadId] || []), { msg: localMsg, blobs }],
    }));

    await runAttachmentUploads(threadId, messageId, entriesToDispatch);
  };

  const handleRetryLocalAttachment = async (
    threadId: string,
    messageId: string,
    attachmentId: string
  ) => {
    const entry = (localMediaByThread[threadId] || []).find((x) => x.msg.id === messageId);
    const att = entry?.msg.attachments?.find((a) => a.id === attachmentId);
    const blob = entry?.blobs[attachmentId];
    if (!att || !blob) return;
    setMediaNotice(null);
    await runAttachmentUploads(threadId, messageId, [{ attachment: att, file: blob }]);
  };

  const handleRemoveLocalMessage = (threadId: string, messageId: string) => {
    setLocalMediaByThread((prev) => {
      const list = prev[threadId] || [];
      const target = list.find((x) => x.msg.id === messageId);
      if (target?.msg.attachments) {
        revokeAttachmentObjectUrls(target.msg.attachments);
      }
      const next = list.filter((x) => x.msg.id !== messageId);
      return {
        ...prev,
        [threadId]: next,
      };
    });
  };

  const handleSendVoiceNote = async (note: RecordedVoiceNote) => {
    if (isReadOnlyChannel) return;
    setSendError(null);
    setMediaNotice(null);
    const ext = note.mimeType.includes('ogg') ? 'ogg' : note.mimeType.includes('mp4') ? 'm4a' : 'webm';
    const att: ChatMediaAttachment = {
      id: createAttachmentId(),
      kind: 'voice',
      name: `voice-note-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`,
      mimeType: note.mimeType,
      sizeBytes: note.blob.size,
      durationSec: note.durationSec,
      extension: ext,
      localObjectUrl: note.objectUrl,
      deliveryStatus: 'staged',
      uploadProgress: 0,
    };
    setRecordingVoice(false);
    await dispatchLocalMediaEntries('', [{ attachment: att, file: note.blob }]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyChannel || sending || uploadingMedia) return;
    const text = draft.trim();
    const hasStaged = stagedEntries.length > 0;
    if (!text && !hasStaged) return;

    setSendError(null);
    setMediaNotice(null);

    if (hasStaged) {
      const batch = stagedEntries;
      setStagedEntries([]);
      setDraft('');
      await dispatchLocalMediaEntries(text, batch);
      return;
    }

    setSending(true);
    setDraft('');
    try {
      await onSendMessage(text);
    } catch (err) {
      setDraft(text);
      setSendError(err instanceof Error ? err.message : 'Message could not be sent.');
    } finally {
      setSending(false);
    }
  };

  const headerTitle = isAnnouncements
    ? 'Maze Announcements'
    : isPeerThread
      ? activeThreadSummary?.shop_name ||
        activeThreadSummary?.username ||
        activeSearchPeer?.shop_name ||
        activeSearchPeer?.username ||
        'Direct Message'
      : isAdmin
        ? activeThreadSummary?.username || 'Support & Messages Inbox'
        : 'Maze Support';

  const headerSubtitle = isAnnouncements
    ? isAdmin
      ? 'Broadcast important updates to everyone on Maze'
      : 'Official platform notices · Admin posts only'
    : isPeerThread && (activeThreadSummary?.role === 'vendor' || activeSearchPeer?.role === 'vendor')
      ? activeThreadSummary?.subtitle || 'Ask about products, availability, prices or services.'
      : isPeerThread
        ? 'A place to catch up, share ideas and stay connected.'
        : theme.badgeLabel;

  const totalUnread = threads.reduce((acc, t) => acc + (t.unread || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-stretch bg-slate-950/82 backdrop-blur-xl p-0">
      <div
        className={`relative w-full max-w-none rounded-none border-0 shadow-2xl ${theme.shadow} flex flex-col md:grid md:grid-cols-[minmax(280px,340px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] h-[100dvh] min-h-0 max-h-none overflow-hidden text-white`}
        style={{ background: theme.shellBg }}
        role="dialog"
        aria-modal="true"
        aria-label="Maze Messages"
      >
        {/* Subtle ambient atmospheric highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[500px] h-[240px] rounded-full opacity-55 blur-3xl"
          style={{ background: theme.auraTop }}
        />

        {/* LEFT PANE: WhatsApp-style Chats List View */}
        <aside
          className={`relative z-10 flex flex-col min-h-0 md:h-full md:min-h-0 overflow-hidden border-b md:border-b-0 md:border-r border-white/12 ${
            mobilePane === 'list' ? 'flex-1 md:flex-initial' : 'hidden md:flex'
          }`}
          style={{ background: theme.sidebarBg }}
        >
          {/* List Header */}
          <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between gap-2 border-b border-white/10 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                  Chats
                </h3>
                {totalUnread > 0 && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums ${theme.unreadPill}`}
                  >
                    {totalUnread}
                  </span>
                )}
              </div>
              <p className={`text-[11px] ${theme.accentSub} truncate`}>{theme.badgeLabel}</p>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                aria-label="Refresh chats"
                className="p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/10 min-h-[38px] min-w-[38px] flex items-center justify-center transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chat"
                className="md:hidden p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/10 min-h-[38px] min-w-[38px] flex items-center justify-center transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Search Pill Bar + WhatsApp/IG Inbox Filter Chips */}
          <div className="px-3 py-2.5 border-b border-white/10 shrink-0 space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-white/55 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value)}
                placeholder="Search chats or announcements..."
                className="w-full min-h-[38px] rounded-full border border-white/12 bg-white/[0.07] pl-10 pr-3.5 text-xs sm:text-sm text-white placeholder:text-white/50 focus:border-white/35 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Chat inbox filters">
              {([
                { id: 'all', label: 'All' },
                { id: 'unread', label: totalUnread > 0 ? `Unread (${totalUnread})` : 'Unread' },
                { id: 'stores', label: 'Stores' },
              ] as const).map((tab) => {
                const active = inboxFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setInboxFilter(tab.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                      active
                        ? 'bg-white text-[#0F172A]'
                        : 'bg-white/[0.07] text-white/75 hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Chats List */}
          <div className="relative flex-1 overflow-y-auto px-2 py-2 space-y-1 pb-24">
            {filteredThreads.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-white/65">
                {threads.length === 0
                  ? 'No conversations yet. Tap + to message a store or member.'
                  : 'No chats matched your filter.'}
              </div>
            ) : (
              filteredThreads.map((t) => {
                const id = t.thread_id || t.uid;
                const selected = id === activeThreadId;
                const isAnn = t.kind === 'announcement' || id === ANNOUNCEMENTS_THREAD_ID;
                const isPeer = t.kind === 'peer' || id.startsWith('peer:');
                const label = isAnn
                  ? 'Maze Announcements'
                  : t.shop_name || t.username;
                const lastSentByMe = Boolean(
                  t.last &&
                    (isAnn
                      ? isAdmin
                      : isPeer
                        ? t.last.from === myUid
                        : isAdmin
                          ? t.last.from === 'admin'
                          : t.last.from === 'user')
                );
                const lastPreview = t.last?.body
                  ? isAnn && t.last.sender_name
                    ? `~ ${t.last.sender_name}: ${t.last.body}`
                    : t.last.body
                  : t.subtitle || (isAnn ? 'Official announcements from Maze Admin' : 'Tap to start chatting');

                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleOpenThread(id)}
                    className="w-full text-left px-3 py-2.5 rounded-[14px] flex items-center gap-3 transition-all border"
                    style={
                      selected
                        ? {
                            background: theme.activeRowBg,
                            borderColor: theme.activeRowBorder,
                          }
                        : {
                            background: 'transparent',
                            borderColor: 'transparent',
                          }
                    }
                  >
                    <StoreAvatar
                      icon={
                        isAnn
                          ? 'icon:maze-announcements'
                          : t.icon || (t.kind === 'support' && !isAdmin ? 'icon:maze-support' : undefined)
                      }
                      name={label}
                      size="chat"
                      verified={t.role === 'vendor'}
                      role={t.role || (t.kind === 'support' && !isAdmin ? 'admin' : 'consumer')}
                      ring={isAnn || t.role === 'vendor' ? 'story' : 'none'}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-bold text-white truncate">{label}</span>
                          {isAnn && (
                            <span className="px-1.5 py-0.5 rounded-md bg-cyan-400/20 border border-cyan-300/35 text-cyan-200 text-[9px] font-bold uppercase tracking-wide shrink-0">
                              Official
                            </span>
                          )}
                        </div>
                        <span
                          className={`text-[11px] shrink-0 tabular-nums ${
                            t.unread > 0 ? `${theme.unreadTime} font-bold` : 'text-white/55'
                          }`}
                        >
                          {formatListTime(t.last?.received || t.last?.created)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          {lastSentByMe &&
                            t.last &&
                            renderStatusTicks({
                              delivered: t.last.delivered,
                              read: t.last.read,
                              compact: true,
                            })}
                          <p className="text-xs text-white/70 truncate">{lastPreview}</p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isAnn && !isAdmin && (
                            <Lock className="w-3 h-3 text-white/45" aria-label="Read only" />
                          )}
                          {t.unread > 0 && (
                            <span
                              className={`min-w-[20px] h-5 px-1.5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold tabular-nums ${theme.unreadPill}`}
                            >
                              {t.unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Floating Energy Orb + New Chat (+) Stack (2nd photo layout inspo) */}
          <div className="pointer-events-none absolute bottom-3.5 right-3.5 z-20 flex flex-col items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                const unreadSupport = isAdmin
                  ? threads.find((t) => t.kind === 'support' && t.unread > 0)
                  : undefined;
                const supportThread = threads.find((t) => t.kind === 'support');
                handleOpenThread(
                  unreadSupport?.thread_id ||
                    supportThread?.thread_id ||
                    (isAdmin ? ANNOUNCEMENTS_THREAD_ID : myUid)
                );
              }}
              title="Open Maze Support & Assistant"
              aria-label="Open Maze Support"
              className="pointer-events-auto p-0.5 rounded-full bg-black/80 border border-sky-400/35 backdrop-blur-md hover:scale-105 transition-transform shadow-lg"
            >
              <EnergyOrb size="sm" tone={appMode === "business" ? "business" : "neutral"} active={sending || loading} />
            </button>
            <button
              type="button"
              onClick={() => {
                setInboxMode((m) => (m === 'search' ? 'threads' : 'search'));
                setMobilePane('chat');
              }}
              title="Find User or Store"
              aria-label="Start new chat"
              className="pointer-events-auto w-12 h-12 rounded-2xl text-slate-950 font-bold flex items-center justify-center shadow-lg hover:scale-105 transition-transform"
              style={{ background: theme.plusFabBg }}
            >
              <Plus className="w-5 h-5 stroke-[2.5]" />
            </button>
          </div>
        </aside>

        {/* RIGHT PANE: Active Conversation + Directory Search */}
        <section
          className={`relative z-10 flex flex-col min-h-0 md:h-full md:min-h-0 overflow-hidden flex-1 ${
            mobilePane === 'chat' ? 'flex' : 'hidden md:flex'
          }`}
          onDragOver={(e) => {
            if (isReadOnlyChannel) return;
            if (Array.from(e.dataTransfer.types).includes('Files')) {
              e.preventDefault();
              setDragOverFeed(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDragOverFeed(false);
            }
          }}
          onDrop={(e) => {
            setDragOverFeed(false);
            if (isReadOnlyChannel) return;
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              e.preventDefault();
              handleStageSelectedFiles(e.dataTransfer.files);
            }
          }}
        >
          {dragOverFeed && (
            <div className="pointer-events-none absolute inset-3 z-40 rounded-3xl border-2 border-dashed border-sky-300/80 bg-slate-950/75 backdrop-blur-sm flex flex-col items-center justify-center gap-2 text-center p-6">
              <Paperclip className="w-8 h-8 text-sky-300" />
              <p className="text-sm font-bold text-white">Drop photos, videos, audio or documents to stage</p>
              <p className="text-xs text-white/70">Local browser preview only until cloud storage is enabled</p>
            </div>
          )}
          {/* Conversation Header */}
          <div
            className="px-3.5 sm:px-5 py-3 border-b border-white/12 backdrop-blur-md flex items-center justify-between gap-2.5 shrink-0"
            style={{ background: theme.headerBg }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobilePane('list')}
                aria-label="Back to chats list"
                className="md:hidden p-2 -ml-1 rounded-xl text-white/85 hover:text-white hover:bg-white/10 min-h-[38px] min-w-[38px] flex items-center justify-center"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {!isAnnouncements && !isPeerThread && !isAdmin ? (
                <EnergyOrb size="sm" tone={appMode === "business" ? "business" : "neutral"} active={sending || loading || Boolean(draft.trim())} />
              ) : (
                <StoreAvatar
                  icon={
                    isAnnouncements
                      ? 'icon:maze-announcements'
                      : activeThreadSummary?.icon ||
                        (!isPeerThread && !isAdmin ? 'icon:maze-support' : undefined)
                  }
                  name={headerTitle}
                  size="chat"
                  verified={activeThreadSummary?.role === 'vendor' || (!isPeerThread && !isAdmin)}
                  role={
                    activeThreadSummary?.role ||
                    (isAnnouncements || (!isPeerThread && !isAdmin) ? 'admin' : 'consumer')
                  }
                  ring={isAnnouncements || activeThreadSummary?.role === 'vendor' ? 'story' : 'none'}
                />
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-sm sm:text-base font-bold text-white truncate">
                    {headerTitle}
                  </h3>
                  {activeThreadSummary?.role === 'vendor' && (
                    <BadgeCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  {isAnnouncements && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-cyan-400/20 border border-cyan-300/35 text-cyan-200 text-[10px] font-bold shrink-0">
                      <Megaphone className="w-3 h-3" />
                      All Users
                    </span>
                  )}
                </div>
                <p className={`text-[11px] ${theme.accentSub} truncate`}>{headerSubtitle}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setInboxMode((m) => (m === 'search' ? 'threads' : 'search'))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold min-h-[36px] transition-all ${
                  inboxMode === 'search'
                    ? 'bg-white/22 border-white/45 text-white'
                    : 'bg-white/[0.08] border-white/15 text-white/90 hover:bg-white/[0.15]'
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
                className="hidden md:flex p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/10 min-h-[36px] min-w-[36px] items-center justify-center transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close chat"
                className="p-2 rounded-xl text-white/80 hover:text-white hover:bg-white/10 min-h-[36px] min-w-[36px] flex items-center justify-center transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Find Visible Users & Stores Drawer */}
          {inboxMode === 'search' && (
            <div className="relative z-10 p-4 border-b border-white/12 bg-slate-950/65 backdrop-blur-xl space-y-3 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-white/65 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search visible usernames, shop names, or towns..."
                  className="w-full min-h-[42px] rounded-2xl border border-white/20 bg-white/10 pl-10 pr-3.5 text-sm text-white placeholder:text-white/55 focus:border-white/50 focus:outline-none"
                />
              </div>
              <p className={`text-[11px] ${theme.accentSub}`}>
                Privacy Opt-In (Kenya DPA 2019): Only members &amp; stores that enabled &ldquo;Visible in Message Search&rdquo; appear here.
              </p>
              <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                {searchingUsers ? (
                  <p className="text-xs text-white/70 py-2">Searching stores and members...</p>
                ) : foundUsers.length === 0 ? (
                  <p className="text-xs text-white/70 py-2">
                    No visible users or stores matched your search.
                  </p>
                ) : (
                  foundUsers.map((u) => (
                    <button
                      key={u.uid}
                      type="button"
                      onClick={() => handleOpenThread(canonicalPeerThreadId(myUid, u.uid))}
                      className="w-full text-left px-3 py-2.5 rounded-2xl bg-white/[0.08] border border-white/15 hover:bg-white/[0.15] hover:border-white/35 flex items-center justify-between gap-2.5 transition-all"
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
                          <p className="text-[11px] text-white/65 truncate">
                            @{u.username}
                            {u.town ? ` · ${u.town}` : ''}
                            {u.county ? ` (${u.county})` : ''}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-semibold ${theme.accentText} shrink-0`}>
                        Message →
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Messages Feed (WhatsApp Doodle Wallpaper + IG DM Greeting + Date Separator Chips) */}
          <div className="maze-chat-doodle relative z-10 flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-3">
            {combined.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8">
                {isPeerThread ? (
                  <div className="mb-4">
                    <StoreAvatar
                      icon={activeThreadSummary?.icon || activeSearchPeer?.icon}
                      name={headerTitle}
                      size="lg"
                      verified={
                        activeThreadSummary?.role === 'vendor' || activeSearchPeer?.role === 'vendor'
                      }
                      role={activeThreadSummary?.role || activeSearchPeer?.role || 'consumer'}
                      ring="story"
                    />
                  </div>
                ) : (
                  <EnergyOrb
                    size="lg"
                    tone={appMode === 'business' ? 'business' : 'neutral'}
                    active={sending || loading || Boolean(draft.trim())}
                    className="mb-5"
                  />
                )}

                <h4 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  {isAnnouncements
                    ? 'Official Maze Announcements'
                    : isPeerThread
                      ? headerTitle
                      : 'How can I help you today?'}
                </h4>
                <p className="text-xs sm:text-sm text-white/75 mt-2 max-w-sm leading-relaxed">
                  {isAnnouncements
                    ? isAdmin
                      ? 'Broadcast updates, promos, or system alerts below. Every consumer and business user on Maze receives them here.'
                      : 'Important updates, maintenance alerts, and official news from Maze Admin will appear right here.'
                    : isPeerThread
                      ? activeThreadSummary?.role === 'vendor' || activeSearchPeer?.role === 'vendor'
                        ? `Ask ${headerTitle} about products, availability, prices or services.`
                        : `A good conversation starts with a simple hello. Share a question, recommendation or useful tip with ${headerTitle}.`
                      : `Send a message to ${activeThreadSummary?.shop_name || activeThreadSummary?.username || 'Maze Support'} below, or tap Find User / Store to start chatting with multiple stores & members.`}
                </p>

                {!isAnnouncements && (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-md">
                    {(isPeerThread
                      ? activeThreadSummary?.role === 'vendor' || activeSearchPeer?.role === 'vendor'
                        ? ['Is this item in stock today?', 'What is the delivery fee and ETA?', 'Share your current prices']
                        : ['What have you been up to?', 'Share a recommendation', 'Let’s plan something together']
                      : ['Check order or payment status', 'How do I verify my storefront?', 'Report a pricing issue']
                    ).map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => {
                          setDraft(prompt);
                          composerInputRef.current?.focus();
                        }}
                        className="px-3 py-1.5 rounded-full border border-white/18 bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-medium text-white/90 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              combined.map((msg, idx) => {
                const msgIso = msg.received || msg.created;
                const dayKey = getCalendarDayKey(msgIso);
                const prevDayKey =
                  idx > 0 ? getCalendarDayKey(combined[idx - 1].received || combined[idx - 1].created) : '';
                const showDateChip = Boolean(dayKey && dayKey !== prevDayKey);

                if (msg.from === 'system') {
                  return (
                    <React.Fragment key={msg.id}>
                      {showDateChip && (
                        <div className="flex justify-center my-2">
                          <span className="px-3 py-1 rounded-full bg-black/45 border border-white/10 text-[11px] font-medium text-white/75">
                            {formatChatDateChip(msgIso)}
                          </span>
                        </div>
                      )}
                      <div className="mx-auto max-w-md rounded-2xl border border-amber-300/35 bg-amber-500/15 backdrop-blur-md px-4 py-3 text-xs text-amber-50">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-300 mb-1">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Moderation Notice
                        </div>
                        <p className="leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                        <p className="mt-1.5 text-[11px] text-amber-200/75 font-mono">
                          {formatMessageTime(msgIso)}
                        </p>
                      </div>
                    </React.Fragment>
                  );
                }

                const mine = isAnnouncements
                  ? isAdmin
                  : isPeerThread
                    ? msg.from === myUid
                    : isAdmin
                      ? msg.from === 'admin'
                      : msg.from === 'user';

                const incomingIcon = isAnnouncements
                  ? 'icon:maze-announcements'
                  : msg.sender_icon ||
                    activeThreadSummary?.icon ||
                    (!isPeerThread && !isAdmin ? 'icon:maze-support' : undefined);
                const incomingRole = isAnnouncements
                  ? 'admin'
                  : msg.sender_role ||
                    activeThreadSummary?.role ||
                    (!isPeerThread && !isAdmin ? 'admin' : 'consumer');
                const incomingDisplayName = isAnnouncements
                  ? msg.sender_name || 'Maze Admin'
                  : msg.sender_shop_name ||
                    msg.sender_name ||
                    activeThreadSummary?.shop_name ||
                    activeThreadSummary?.username ||
                    'Maze';

                return (
                  <React.Fragment key={msg.id}>
                    {showDateChip && (
                      <div className="flex justify-center my-2">
                        <span className="px-3 py-1 rounded-full bg-black/45 border border-white/10 text-[11px] font-medium text-white/75">
                          {formatChatDateChip(msgIso)}
                        </span>
                      </div>
                    )}
                    <div
                      className={`maze-chat-result-enter flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}
                    >
                      {!mine && (
                        <StoreAvatar
                          icon={incomingIcon}
                          name={incomingDisplayName}
                          size="sm"
                          verified={incomingRole === 'vendor' || isAnnouncements || (!isPeerThread && !isAdmin)}
                          role={incomingRole}
                          className="mb-0.5"
                        />
                      )}
                      <div
                        className={`max-w-[80%] rounded-[16px] px-3.5 py-2 text-sm shadow-sm ${
                          mine ? 'text-white rounded-tr-[4px]' : 'text-white rounded-tl-[4px]'
                        }`}
                        style={
                          mine
                            ? {
                                background: theme.myBubbleBg,
                                border: theme.myBubbleBorder,
                              }
                            : {
                                background: theme.otherBubbleBg,
                                border: theme.otherBubbleBorder,
                              }
                        }
                      >
                        {!mine && (
                          <p className={`text-[11px] font-bold ${theme.accentText} mb-0.5 flex items-center gap-1`}>
                            <span>{incomingDisplayName}</span>
                            {incomingRole === 'vendor' && (
                              <BadgeCheck className="w-3 h-3 text-emerald-400 shrink-0" />
                            )}
                            {isAnnouncements && (
                              <span className="px-1.5 py-0.2 rounded bg-cyan-400/20 text-cyan-200 text-[9px] font-bold">
                                ADMIN
                              </span>
                            )}
                          </p>
                        )}
                        {msg.attachments && msg.attachments.length > 0 && (
                          <ChatMediaBubble
                            attachments={msg.attachments}
                            appMode={appMode}
                            onRemoveLocalMessage={
                              msg.localOnly
                                ? () => handleRemoveLocalMessage(activeThreadId, msg.id)
                                : undefined
                            }
                            onRetryAttachment={
                              msg.localOnly
                                ? (attId) => void handleRetryLocalAttachment(activeThreadId, msg.id, attId)
                                : undefined
                            }
                          />
                        )}
                        {msg.body && (
                          <p className="whitespace-pre-wrap leading-relaxed text-white">{msg.body}</p>
                        )}
                        <div className="mt-1 flex items-center justify-end gap-1.5 text-[10.5px] text-white/70">
                          <span>{formatMessageTime(msg.created || msg.received)}</span>
                          {mine &&
                            (msg.localOnly ? (
                              <span
                                className="inline-flex items-center gap-1 text-amber-200"
                                title="Local browser preview only — not delivered to recipient"
                              >
                                <HardDrive className="w-3 h-3" />
                                <span>Local only</span>
                              </span>
                            ) : (
                              renderStatusTicks({
                                queued: msg.queued,
                                delivered: msg.delivered,
                                read: msg.read,
                              })
                            ))}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer OR Admin-Only Notice for Announcements */}
          {isReadOnlyChannel ? (
            <div className="relative z-10 p-3.5 sm:p-4 border-t border-white/12 bg-slate-950/35 backdrop-blur-md shrink-0">
              <div className="flex items-center justify-center gap-2 rounded-full border border-white/18 bg-white/[0.07] px-4 py-2.5 text-xs text-white/80">
                <Lock className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                <span>Only Maze Admin can send messages in this announcements channel.</span>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="relative z-10 p-3 sm:p-4 shrink-0 space-y-2">
              {/* Hidden File Inputs */}
              <input
                ref={mediaInputRef}
                type="file"
                accept={CHAT_ACCEPT_BY_PICKER.media}
                multiple
                className="hidden"
                aria-hidden="true"
                onChange={(e) => {
                  handleStageSelectedFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={audioInputRef}
                type="file"
                accept={CHAT_ACCEPT_BY_PICKER.audio}
                multiple
                className="hidden"
                aria-hidden="true"
                onChange={(e) => {
                  handleStageSelectedFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={docInputRef}
                type="file"
                accept={CHAT_ACCEPT_BY_PICKER.document}
                multiple
                className="hidden"
                aria-hidden="true"
                onChange={(e) => {
                  handleStageSelectedFiles(e.target.files);
                  e.target.value = '';
                }}
              />

              {sendError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-400/40 bg-red-500/20 px-3 py-2 text-xs text-red-100 flex items-center justify-between gap-2"
                >
                  <span>{sendError}</span>
                  <button
                    type="button"
                    onClick={() => setSendError(null)}
                    aria-label="Dismiss error"
                    className="p-0.5 rounded hover:bg-white/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {mediaNotice && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-300/35 bg-amber-500/18 px-3 py-2 text-xs text-amber-50 flex items-start justify-between gap-2"
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <HardDrive className="w-3.5 h-3.5 text-amber-300 shrink-0 mt-0.5" />
                    <span className="leading-snug">{mediaNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMediaNotice(null)}
                    aria-label="Dismiss notice"
                    className="p-0.5 rounded hover:bg-white/10 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <ChatMediaStagingTray
                entries={stagedEntries}
                uploading={uploadingMedia}
                onRemove={handleRemoveStagedAttachment}
                onClearAll={handleClearStagedAttachments}
              />

              {recordingVoice ? (
                <VoiceNoteRecorderBar
                  appMode={appMode}
                  disabled={uploadingMedia || (isAdmin && !activeThreadId)}
                  onCancel={() => setRecordingVoice(false)}
                  onError={(msg) => setSendError(msg)}
                  onSendVoiceNote={handleSendVoiceNote}
                />
              ) : (
                <div
                  className="relative flex items-center gap-1.5 sm:gap-2 rounded-full px-2 sm:px-3 py-1.5 shadow-lg shadow-slate-950/50"
                  style={{
                    background: theme.composerBg,
                    backdropFilter: 'blur(16px)',
                    WebkitBackdropFilter: 'blur(16px)',
                    border: theme.composerBorder,
                    boxShadow:
                      'inset 0 1px 0 rgba(255, 255, 255, 0.15), 0 8px 24px rgba(15, 23, 42, 0.45)',
                  }}
                >
                  {/* Attachment Picker Trigger & WhatsApp-style Popover */}
                  <div ref={attachMenuWrapRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setAttachMenuOpen((o) => !o)}
                      disabled={uploadingMedia || (isAdmin && !activeThreadId)}
                      aria-label="Attach media or document"
                      aria-expanded={attachMenuOpen}
                      title="Attach photo, video, audio or document"
                      className="w-9 h-9 sm:w-10 sm:h-10 rounded-full text-white/85 hover:text-white hover:bg-white/12 flex items-center justify-center transition-colors disabled:opacity-45"
                    >
                      <Paperclip className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
                    </button>

                    {attachMenuOpen && (
                      <div
                        className="absolute bottom-12 left-0 z-30 w-60 rounded-2xl border border-white/18 bg-slate-950/95 backdrop-blur-xl p-1.5 shadow-2xl space-y-1"
                        role="menu"
                        aria-label="Attachment options"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            mediaInputRef.current?.click();
                          }}
                          className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs text-white transition-colors"
                        >
                          <span className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
                            <ImageIcon className="w-4 h-4" />
                          </span>
                          <div>
                            <p className="font-semibold">Photos &amp; Videos</p>
                            <p className="text-[10px] text-white/60">JPG, PNG, WEBP, GIF, MP4, WEBM</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            audioInputRef.current?.click();
                          }}
                          className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs text-white transition-colors"
                        >
                          <span className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
                            <Music className="w-4 h-4" />
                          </span>
                          <div>
                            <p className="font-semibold">Audio File</p>
                            <p className="text-[10px] text-white/60">MP3, M4A, OGG, WAV, AAC</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAttachMenuOpen(false);
                            docInputRef.current?.click();
                          }}
                          className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-white/10 flex items-center gap-2.5 text-xs text-white transition-colors"
                        >
                          <span className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/35 text-amber-200 flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4" />
                          </span>
                          <div>
                            <p className="font-semibold">Document</p>
                            <p className="text-[10px] text-white/60">PDF, DOCX, XLSX, CSV</p>
                          </div>
                        </button>
                      </div>
                    )}
                  </div>

                  <input
                    ref={composerInputRef}
                    type="text"
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (sendError) setSendError(null);
                    }}
                    onPaste={(e) => {
                      const files = e.clipboardData?.files;
                      if (files && files.length > 0) {
                        e.preventDefault();
                        handleStageSelectedFiles(files);
                      }
                    }}
                    maxLength={1000}
                    disabled={isAdmin && !activeThreadId}
                    placeholder={
                      stagedEntries.length > 0
                        ? 'Add a caption (optional)...'
                        : isAnnouncements
                          ? 'Broadcast an official Maze announcement to all users...'
                          : 'Write a message...'
                    }
                    className="flex-1 min-w-0 min-h-[42px] bg-transparent px-1.5 sm:px-2.5 text-sm text-white placeholder:text-white/60 focus:outline-none disabled:opacity-50"
                  />

                  {draft.trim() || stagedEntries.length > 0 ? (
                    <button
                      type="submit"
                      disabled={sending || uploadingMedia || (isAdmin && !activeThreadId)}
                      className="min-h-[40px] px-3.5 sm:px-4 rounded-full text-white text-xs sm:text-sm font-semibold disabled:opacity-45 inline-flex items-center gap-1.5 shrink-0 transition-all shadow-sm"
                      style={{ background: theme.sendBtnBg }}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {uploadingMedia
                          ? 'Preparing...'
                          : sending
                            ? 'Sending...'
                            : stagedEntries.length > 0
                              ? 'Preview Send'
                              : isAnnouncements
                                ? 'Broadcast'
                                : 'Send'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSendError(null);
                        setAttachMenuOpen(false);
                        setRecordingVoice(true);
                      }}
                      disabled={sending || uploadingMedia || (isAdmin && !activeThreadId)}
                      aria-label="Record voice note"
                      title="Record voice note"
                      className="w-10 h-10 rounded-full text-white flex items-center justify-center shrink-0 transition-all shadow-sm hover:scale-105 disabled:opacity-45"
                      style={{ background: theme.sendBtnBg }}
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  )}
                </div>
              )}
            </form>
          )}
        </section>
      </div>
    </div>
  );
};
