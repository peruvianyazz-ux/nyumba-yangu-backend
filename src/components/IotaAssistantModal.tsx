import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  History,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import {
  iotaApi,
  type IotaActionProposal,
  type IotaCapability,
  type IotaChatMessage,
  type IotaExperience,
  type IotaThreadSummary,
} from '../lib/api.ts';
import { EnergyOrb } from './EnergyOrb.tsx';

interface IotaAssistantModalProps {
  open: boolean;
  onClose: () => void;
  token: string | null;
  experience: IotaExperience;
  initialPrompt?: string;
}

const EXPERIENCE_META: Record<
  IotaExperience,
  {
    title: string;
    subtitle: string;
    prompts: string[];
  }
> = {
  business: {
    title: 'Iota · Business Copilot',
    subtitle: 'Live insights, low-stock checks & permission-gated actions',
    prompts: [
      'Summarize my recent business performance',
      'Which products are running low on stock?',
      'How do I sell on credit in Maze POS?',
    ],
  },
  household: {
    title: 'Iota · Household Assistant',
    subtitle: 'Shopping plans, budgets, market prices & guided actions',
    prompts: [
      'Show my active household shopping plans',
      'Create a weekly groceries plan with a KSh 5,000 budget',
      'How do I compare market prices in Maze?',
    ],
  },
  platform_admin: {
    title: 'Iota · Platform Admin Copilot',
    subtitle: 'System health, background queues & audited admin actions',
    prompts: [
      'Check current platform system status',
      'Are there any failed background jobs?',
      'Explain how tenant isolation works in Maze',
    ],
  },
};

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={key++} className="font-semibold text-[#141414] dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={key++}
          className="px-1.5 py-0.5 rounded-md bg-[#F0F0F2] dark:bg-[#1C1C1E] border border-[#E5E5E7] dark:border-[#2C2C2E] font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={key++}>{token.slice(1, -1)}</em>);
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

const CodeBlock: React.FC<{ code: string; lang?: string }> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    });
  };
  return (
    <div className="my-2 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#111113] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#E5E5E7] dark:border-[#2C2C2E] text-[10px] uppercase tracking-wider text-[#7A7A7E] dark:text-[#B4B4BA]">
        <span>{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-[#141414] dark:hover:text-white"
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-xs font-mono leading-relaxed text-[#141414] dark:text-[#E4E4E7]">
        <code>{code}</code>
      </pre>
    </div>
  );
};

const FormattedAssistantContent: React.FC<{ content: string; streaming?: boolean }> = ({
  content,
  streaming,
}) => {
  const blocks = useMemo(() => {
    const lines = content.split('\n');
    const nodes: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const lang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        nodes.push(<CodeBlock key={key++} code={codeLines.join('\n')} lang={lang} />);
        continue;
      }

      // Markdown table
      if (line.includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())) {
        const parseRow = (r: string) =>
          r
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = parseRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        nodes.push(
          <div key={key++} className="my-2 overflow-x-auto rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E]">
            <table className="w-full text-xs text-left border-collapse tabular-nums">
              <thead className="bg-[#F8F8F8] dark:bg-[#141414] border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx} className="px-3 py-2 font-semibold text-[#141414] dark:text-white">
                      {renderInlineMarkdown(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rIdx) => (
                  <tr
                    key={rIdx}
                    className="border-t border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A]"
                  >
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-3 py-1.5 text-[#4A4A4E] dark:text-[#D4D4D8]">
                        {renderInlineMarkdown(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Headings
      const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
      if (headingMatch) {
        const level = headingMatch[1].length;
        nodes.push(
          <p
            key={key++}
            className={
              level === 1
                ? 'text-base font-bold mt-2 mb-1 text-[#141414] dark:text-white'
                : 'text-sm font-bold mt-2 mb-0.5 text-[#141414] dark:text-white'
            }
          >
            {renderInlineMarkdown(headingMatch[2])}
          </p>
        );
        i += 1;
        continue;
      }

      // Bullet list
      if (/^[-*•]\s+/.test(line.trim())) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ul key={key++} className="my-1.5 pl-4 space-y-1 list-disc text-sm text-[#141414] dark:text-[#F4F4F5]">
            {items.map((item, idx) => (
              <li key={idx} className="leading-relaxed">
                {renderInlineMarkdown(item)}
              </li>
            ))}
          </ul>
        );
        continue;
      }

      // Numbered list
      if (/^\d+\.\s+/.test(line.trim())) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ol key={key++} className="my-1.5 pl-4 space-y-1 list-decimal text-sm text-[#141414] dark:text-[#F4F4F5]">
            {items.map((item, idx) => (
              <li key={idx} className="leading-relaxed">
                {renderInlineMarkdown(item)}
              </li>
            ))}
          </ol>
        );
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Paragraph
      nodes.push(
        <p key={key++} className="text-sm leading-relaxed text-[#141414] dark:text-[#F4F4F5] my-1">
          {renderInlineMarkdown(line)}
        </p>
      );
      i += 1;
    }

    return nodes;
  }, [content]);

  return (
    <div className="space-y-0.5 break-words">
      {blocks}
      {streaming && (
        <span
          aria-hidden="true"
          className="maze-iota-cursor inline-block w-2 h-4 ml-0.5 align-middle rounded-xs bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]"
        />
      )}
    </div>
  );
};

export const IotaAssistantModal: React.FC<IotaAssistantModalProps> = ({
  open,
  onClose,
  token,
  experience,
  initialPrompt,
}) => {
  const [threads, setThreads] = useState<IotaThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<IotaChatMessage[]>([]);
  const [actionsById, setActionsById] = useState<Record<string, IotaActionProposal>>({});
  const [capabilities, setCapabilities] = useState<IotaCapability[]>([]);
  const [userRole, setUserRole] = useState<string>('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamStageLabel, setStreamStageLabel] = useState<string>('Thinking...');
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [loadingThreads, setLoadingThreads] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showCapabilities, setShowCapabilities] = useState(false);
  const [providerLabel, setProviderLabel] = useState<string>('Gemini');
  const [configured, setConfigured] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [decidingActionId, setDecidingActionId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [feedbackByMsgId, setFeedbackByMsgId] = useState<Record<string, 'up' | 'down'>>({});

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const meta = EXPERIENCE_META[experience];

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      window.speechSynthesis?.cancel();
      setSpeakingMsgId(null);
      return;
    }
    setErrorText(null);
    let cancelled = false;

    const loadInitial = async () => {
      setLoadingThreads(true);
      try {
        const [statusRes, threadsRes] = await Promise.all([
          iotaApi.getStatus(token, experience),
          iotaApi.listThreads(token, experience),
        ]);
        if (cancelled) return;
        setConfigured(statusRes.iota.configured);
        setProviderLabel(`${statusRes.iota.provider} · ${statusRes.iota.model}`);
        setCapabilities(statusRes.iota.capabilities ?? []);
        setUserRole(statusRes.iota.role ?? '');
        setThreads(threadsRes.threads ?? []);
      } catch (err) {
        if (!cancelled) {
          setErrorText(err instanceof Error ? err.message : 'Unable to reach Iota.');
        }
      } finally {
        if (!cancelled) setLoadingThreads(false);
      }
    };

    void loadInitial();
    if (initialPrompt?.trim()) {
      setInput(initialPrompt.trim());
    }
    return () => {
      cancelled = true;
    };
  }, [open, token, experience, initialPrompt]);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, streamStageLabel]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input]);

  if (!open) return null;

  const stopGenerating = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setStreamingMsgId(null);
  };

  const handleNewChat = () => {
    stopGenerating();
    window.speechSynthesis?.cancel();
    setSpeakingMsgId(null);
    setActiveThreadId(undefined);
    setMessages([]);
    setActionsById({});
    setErrorText(null);
    setShowHistory(false);
  };

  const handleSelectThread = async (threadId: string) => {
    stopGenerating();
    setErrorText(null);
    setShowHistory(false);
    try {
      const res = await iotaApi.getThread(token, experience, threadId);
      setActiveThreadId(threadId);
      setMessages(res.messages ?? []);
      const map: Record<string, IotaActionProposal> = {};
      for (const a of res.actions ?? []) {
        map[a.id] = a;
      }
      setActionsById(map);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not load conversation.');
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    setErrorText(null);
    if (!overrideText) setInput('');
    setSending(true);
    setStreamStageLabel('Thinking & checking your permissions...');

    const userMsgId = `local-user-${Date.now()}`;
    const placeholderId = `local-assistant-${Date.now()}`;
    setStreamingMsgId(placeholderId);

    const userMsg: IotaChatMessage = {
      id: userMsgId,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    const placeholderMsg: IotaChatMessage = {
      id: placeholderId,
      role: 'assistant',
      content: '',
      toolCalls: [],
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, placeholderMsg]);

    const controller = new AbortController();
    abortRef.current = controller;

    let streamReceivedDone = false;

    try {
      await iotaApi.streamChat(
        token,
        experience,
        { threadId: activeThreadId, message: text },
        {
          onStatus: (ev) => {
            setStreamStageLabel(ev.label || 'Working...');
          },
          onMeta: (m) => {
            setActiveThreadId(m.threadId);
          },
          onToolCall: (tc) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId
                  ? { ...m, toolCalls: [...(m.toolCalls ?? []), tc] }
                  : m
              )
            );
          },
          onToken: (delta) => {
            setStreamStageLabel('Writing response...');
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId ? { ...m, content: `${m.content}${delta}` } : m
              )
            );
          },
          onActions: (pendingActions) => {
            setActionsById((prev) => {
              const next = { ...prev };
              for (const act of pendingActions) {
                next[act.id] = act;
              }
              return next;
            });
            setMessages((prev) =>
              prev.map((m) =>
                m.id === placeholderId ? { ...m, pendingActions } : m
              )
            );
          },
          onDone: (payload) => {
            streamReceivedDone = true;
            setActiveThreadId(payload.threadId);
            setMessages((prev) =>
              prev.map((m) => (m.id === placeholderId ? payload.message : m))
            );
            if (payload.message.pendingActions?.length) {
              setActionsById((prev) => {
                const next = { ...prev };
                for (const act of payload.message.pendingActions!) {
                  next[act.id] = act;
                }
                return next;
              });
            }
          },
          onError: (err) => {
            setErrorText(err.message || 'Iota failed to respond.');
            setMessages((prev) => prev.filter((m) => !(m.id === placeholderId && !m.content)));
          },
        },
        controller.signal
      );

      if (streamReceivedDone) {
        iotaApi
          .listThreads(token, experience)
          .then((t) => setThreads(t.threads ?? []))
          .catch(() => undefined);
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setErrorText(err instanceof Error ? err.message : 'Iota failed to respond.');
        setMessages((prev) => prev.filter((m) => !(m.id === placeholderId && !m.content)));
      }
    } finally {
      abortRef.current = null;
      setSending(false);
      setStreamingMsgId(null);
    }
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId(null), 1600);
    });
  };

  const handleSpeakMessage = (msgId: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speakingMsgId === msgId) {
      window.speechSynthesis.cancel();
      setSpeakingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/[#*`>_~]/g, '').slice(0, 1200);
    const utter = new SpeechSynthesisUtterance(cleaned);
    utter.onend = () => setSpeakingMsgId(null);
    utter.onerror = () => setSpeakingMsgId(null);
    setSpeakingMsgId(msgId);
    window.speechSynthesis.speak(utter);
  };

  const handleRegenerate = (assistantIdx: number) => {
    for (let i = assistantIdx - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'user') {
        void handleSend(messages[i].content);
        return;
      }
    }
  };

  const handleActionDecision = async (actionId: string, decision: 'confirm' | 'reject') => {
    if (decidingActionId) return;
    setDecidingActionId(actionId);
    setErrorText(null);
    try {
      if (decision === 'confirm') {
        const res = await iotaApi.confirmAction(token, experience, actionId);
        setActionsById((prev) => ({
          ...prev,
          [actionId]: {
            ...prev[actionId],
            status: 'executed',
            result: res.result,
            decidedAt: new Date().toISOString(),
          },
        }));
      } else {
        await iotaApi.rejectAction(token, experience, actionId);
        setActionsById((prev) => ({
          ...prev,
          [actionId]: {
            ...prev[actionId],
            status: 'rejected',
            decidedAt: new Date().toISOString(),
          },
        }));
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Action decision failed.');
    } finally {
      setDecidingActionId(null);
    }
  };

  const allowedCapCount = capabilities.filter((c) => c.allowed).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
    >
      <div className="flex flex-col w-full sm:max-w-3xl h-[94dvh] sm:h-[86vh] rounded-t-2xl sm:rounded-2xl bg-[#FFFFFF] dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] text-[#141414] dark:text-white overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#111113] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="shrink-0">
              <EnergyOrb size="sm" active={sending} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold truncate">{meta.title}</h2>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#F0F0F2] dark:bg-[#1C1C1E] text-[#7A7A7E] dark:text-[#B4B4BA] border border-[#E5E5E7] dark:border-[#2C2C2E]">
                  {providerLabel}
                </span>
              </div>
              <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] truncate">
                {userRole ? `Role: ${userRole} · ` : ''}
                {meta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {capabilities.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowCapabilities((s) => !s);
                  setShowHistory(false);
                }}
                title="Permissions & Actions"
                aria-label="Permissions & Actions"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                  showCapabilities
                    ? 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                    : 'border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] hover:opacity-85'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span className="hidden sm:inline">Access ({allowedCapCount})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowHistory((s) => !s);
                setShowCapabilities(false);
              }}
              title="Conversation History"
              aria-label="Conversation History"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] text-xs font-semibold hover:opacity-85"
            >
              <History className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">History</span>
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              title="New Conversation"
              aria-label="New Conversation"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] text-xs font-semibold hover:opacity-85"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span className="hidden sm:inline">New</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Iota"
              className="p-1.5 rounded-xl text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E]"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* Permission-Guided Capabilities Drawer */}
        {showCapabilities && capabilities.length > 0 && (
          <div className="border-b border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] max-h-60 overflow-y-auto px-4 py-3 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7A7A7E] dark:text-[#B4B4BA]">
                Actions Guided by Your Permissions {userRole ? `(${userRole})` : ''}
              </p>
              <span className="text-[10px] text-[#7A7A7E] dark:text-[#B4B4BA]">
                State changes always require confirmation
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {capabilities.map((cap) => (
                <button
                  key={cap.id}
                  type="button"
                  disabled={!cap.allowed}
                  onClick={() => {
                    setShowCapabilities(false);
                    void handleSend(cap.samplePrompt);
                  }}
                  className={`text-left p-2.5 rounded-xl border transition-colors ${
                    cap.allowed
                      ? 'border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] hover:border-sky-400/70'
                      : 'border-[#E5E5E7]/60 dark:border-[#2C2C2E]/60 bg-[#F0F0F2]/60 dark:bg-[#111113] opacity-60 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold flex items-center gap-1.5">
                      {cap.allowed ? (
                        cap.kind === 'action' ? (
                          <Wrench className="w-3.5 h-3.5 text-sky-500" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                        )
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-[#7A7A7E]" />
                      )}
                      {cap.label}
                    </span>
                    <span className="text-[9px] uppercase font-mono px-1.5 py-0.5 rounded-full bg-[#F0F0F2] dark:bg-[#0A0A0A] text-[#7A7A7E]">
                      {cap.allowed ? cap.kind : cap.requiredPermission || 'locked'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#7A7A7E] dark:text-[#B4B4BA] mt-1">
                    {cap.description}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* History Drawer */}
        {showHistory && (
          <div className="border-b border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] max-h-56 overflow-y-auto px-4 py-2 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7A7A7E] dark:text-[#B4B4BA] mb-1">
              Recent {experience.replace('_', ' ')} threads
            </p>
            {loadingThreads && <p className="text-xs text-[#7A7A7E]">Loading threads...</p>}
            {!loadingThreads && threads.length === 0 && (
              <p className="text-xs text-[#7A7A7E]">No saved conversations yet.</p>
            )}
            {threads.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => void handleSelectThread(t.id)}
                className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                  t.id === activeThreadId
                    ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414] font-semibold'
                    : 'bg-[#FFFFFF] dark:bg-[#1C1C1E] hover:bg-[#F0F0F2] dark:hover:bg-[#2C2C2E]'
                }`}
              >
                <span className="truncate">{t.title}</span>
                <span className="text-[10px] opacity-70 shrink-0">
                  {new Date(t.updated_at).toLocaleDateString()}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Messages Area */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6 bg-[#FFFFFF] dark:bg-[#0A0A0A]">
          {!configured && (
            <div className="rounded-xl border border-[#FCD34D] bg-[#FFFBEB] dark:bg-[#451A03]/40 p-3 text-xs text-[#92400E] dark:text-[#FCD34D]">
              <strong>Setup needed:</strong> <code>GEMINI_API_KEY</code> is not configured on the Cloudflare Worker yet. See setup instructions to enable live Gemini responses.
            </div>
          )}

          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center text-center py-8 px-4 space-y-5">
              <div className="py-2">
                <EnergyOrb size="lg" active={false} />
              </div>
              <div className="space-y-1.5 max-w-md">
                <h3 className="text-lg font-bold tracking-tight">How can Iota help you today?</h3>
                <p className="text-xs text-[#7A7A7E] dark:text-[#B4B4BA] leading-relaxed">
                  Live progressive answers grounded in your Maze data, scoped strictly to your permissions. Sensitive actions always ask for your confirmation first.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2 max-w-xl">
                {meta.prompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSend(prompt)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] text-xs font-medium hover:border-sky-400/60 hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] transition-colors text-left"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" strokeWidth={1.6} />
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isStreamingThis = msg.id === streamingMsgId;
            const isLatestAssistant = !isUser && idx === messages.length - 1;
            const feedback = feedbackByMsgId[msg.id];

            if (isUser) {
              return (
                <div key={msg.id} className="group flex items-start justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setInput(msg.content)}
                    title="Edit & reuse prompt"
                    aria-label="Edit prompt"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 mt-2 p-1.5 rounded-lg text-[#7A7A7E] hover:text-[#141414] dark:hover:text-white hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] transition-opacity"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <div className="max-w-[82%] rounded-2xl rounded-tr-sm px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words bg-[#141414] text-white dark:bg-[#1C1C1E] dark:border dark:border-[#2C2C2E] dark:text-white">
                    {msg.content}
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex items-start gap-3">
                <div className="shrink-0 mt-0.5 scale-75 origin-top-left -mr-2">
                  <EnergyOrb size="sm" active={isStreamingThis} />
                </div>
                <div className="flex-1 min-w-0 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold tracking-tight text-[#141414] dark:text-white">
                      Iota
                    </span>
                    {isStreamingThis && (
                      <span className="text-[11px] text-sky-600 dark:text-sky-400 font-medium animate-pulse">
                        {streamStageLabel}
                      </span>
                    )}
                  </div>

                  {/* Tool activity pills */}
                  {msg.toolCalls && msg.toolCalls.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {msg.toolCalls.map((tc) => (
                        <span
                          key={tc.callId}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-mono bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/60 text-sky-700 dark:text-sky-300"
                        >
                          <Wrench className="w-2.5 h-2.5" />
                          {tc.name.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Formatted progressive content */}
                  {msg.content ? (
                    <FormattedAssistantContent content={msg.content} streaming={isStreamingThis} />
                  ) : isStreamingThis ? (
                    <div className="space-y-2 py-1 max-w-md">
                      <div className="maze-shimmer-rtl h-3 w-5/6 rounded-full bg-[#E5E5E7]/70 dark:bg-[#1C1C1E]" />
                      <div className="maze-shimmer-rtl h-3 w-2/3 rounded-full bg-[#E5E5E7]/60 dark:bg-[#1C1C1E]" />
                    </div>
                  ) : null}

                  {/* Pending / Executed Action Proposals */}
                  {msg.pendingActions &&
                    msg.pendingActions.map((act) => {
                      const live = actionsById[act.id] ?? act;
                      const isPending = live.status === 'pending';
                      const isExecuted = live.status === 'executed';
                      const execResult =
                        live.result && typeof live.result === 'object'
                          ? (live.result as Record<string, unknown>)
                          : null;

                      return (
                        <div
                          key={live.id}
                          className="w-full rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] p-3.5 space-y-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <ShieldCheck
                                className={`w-4 h-4 shrink-0 ${
                                  isExecuted
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-sky-600 dark:text-sky-400'
                                }`}
                                strokeWidth={1.7}
                              />
                              <span className="text-xs font-bold truncate">{live.title}</span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide shrink-0 ${
                                isExecuted
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : live.status === 'rejected'
                                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                    : 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                              }`}
                            >
                              {live.status}
                            </span>
                          </div>

                          <p className="text-xs text-[#4A4A4E] dark:text-[#D4D4D8] leading-relaxed">
                            {live.summary}
                          </p>

                          {Object.keys(live.payload || {}).length > 0 && (
                            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] px-3 py-2 text-[11px] font-mono text-[#4A4A4E] dark:text-[#B4B4BA] overflow-x-auto">
                              {Object.entries(live.payload).map(([k, v]) => (
                                <div key={k} className="flex items-center gap-2">
                                  <span className="text-[#7A7A7E]">{k}:</span>
                                  <span className="text-[#141414] dark:text-white">{String(v)}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {isExecuted && execResult && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {execResult.appliedToDatabase
                                  ? `Applied to Maze database${
                                      execResult.nextUnits !== undefined
                                        ? ` (units: ${String(execResult.previousUnits)} → ${String(execResult.nextUnits)})`
                                        : execResult.nextPrice !== undefined
                                          ? ` (price: KSh ${String(execResult.previousPrice)} → KSh ${String(execResult.nextPrice)})`
                                          : execResult.planId
                                            ? ` (plan created)`
                                            : ''
                                    }`
                                  : String(execResult.note || 'Action confirmed and logged.')}
                              </span>
                            </div>
                          )}

                          {isPending && (
                            <div className="flex items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                disabled={decidingActionId === live.id}
                                onClick={() => void handleActionDecision(live.id, 'confirm')}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0F5132] text-white text-xs font-semibold hover:bg-[#0B3D26] disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                                {decidingActionId === live.id ? 'Executing...' : 'Confirm & Execute'}
                              </button>
                              <button
                                type="button"
                                disabled={decidingActionId === live.id}
                                onClick={() => void handleActionDecision(live.id, 'reject')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] text-xs font-semibold hover:opacity-85 disabled:opacity-50"
                              >
                                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                                Decline
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}

                  {/* Answer Action Toolbar (like Gemini / ChatGPT) */}
                  {!isStreamingThis && msg.content && (
                    <div className="flex flex-wrap items-center gap-1 pt-1 text-[#7A7A7E] dark:text-[#A1A1AA]">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.id, msg.content)}
                        title="Copy answer"
                        aria-label="Copy answer"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] hover:text-[#141414] dark:hover:text-white transition-colors"
                      >
                        {copiedMsgId === msg.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                            <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Copy</span>
                          </>
                        )}
                      </button>

                      {typeof window !== 'undefined' && 'speechSynthesis' in window && (
                        <button
                          type="button"
                          onClick={() => handleSpeakMessage(msg.id, msg.content)}
                          title={speakingMsgId === msg.id ? 'Stop reading' : 'Read aloud'}
                          aria-label={speakingMsgId === msg.id ? 'Stop reading' : 'Read aloud'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] hover:text-[#141414] dark:hover:text-white transition-colors"
                        >
                          {speakingMsgId === msg.id ? (
                            <VolumeX className="w-3.5 h-3.5 text-sky-500" />
                          ) : (
                            <Volume2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => handleRegenerate(idx)}
                        title="Regenerate response"
                        aria-label="Regenerate response"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] hover:text-[#141414] dark:hover:text-white transition-colors disabled:opacity-40"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleSend('Make your previous answer shorter and more concise.')}
                        title="Make shorter"
                        aria-label="Make shorter"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] hover:text-[#141414] dark:hover:text-white transition-colors disabled:opacity-40"
                      >
                        <Minimize2 className="w-3 h-3" />
                        <span className="hidden sm:inline">Shorter</span>
                      </button>

                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleSend('Expand on your previous answer with practical steps.')}
                        title="More detail"
                        aria-label="More detail"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] hover:text-[#141414] dark:hover:text-white transition-colors disabled:opacity-40"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span className="hidden sm:inline">Deeper</span>
                      </button>

                      <div className="h-3 w-px bg-[#E5E5E7] dark:bg-[#2C2C2E] mx-0.5" />

                      <button
                        type="button"
                        onClick={() =>
                          setFeedbackByMsgId((prev) => ({ ...prev, [msg.id]: 'up' }))
                        }
                        title="Helpful"
                        aria-label="Helpful"
                        className={`p-1 rounded-lg hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] transition-colors ${
                          feedback === 'up' ? 'text-emerald-600 dark:text-emerald-400' : ''
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFeedbackByMsgId((prev) => ({ ...prev, [msg.id]: 'down' }))
                        }
                        title="Not helpful"
                        aria-label="Not helpful"
                        className={`p-1 rounded-lg hover:bg-[#F0F0F2] dark:hover:bg-[#1C1C1E] transition-colors ${
                          feedback === 'down' ? 'text-rose-600 dark:text-rose-400' : ''
                        }`}
                      >
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Contextual Follow-up Suggestions */}
                  {isLatestAssistant &&
                    !isStreamingThis &&
                    msg.followUpSuggestions &&
                    msg.followUpSuggestions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.followUpSuggestions.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            disabled={sending}
                            onClick={() => void handleSend(sug)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#141414] text-[11px] font-medium text-[#4A4A4E] dark:text-[#D4D4D8] hover:border-sky-400/70 hover:text-[#141414] dark:hover:text-white transition-colors"
                          >
                            <Sparkles className="w-3 h-3 text-sky-500 shrink-0" />
                            <span>{sug}</span>
                          </button>
                        ))}
                      </div>
                    )}
                </div>
              </div>
            );
          })}

          {errorText && (
            <div className="rounded-xl border border-[#DC2626]/40 bg-[#FEF2F2] dark:bg-[#450A0A]/40 px-3 py-2 text-xs text-[#DC2626] dark:text-[#FCA5A5]">
              {errorText}
            </div>
          )}
          <div ref={listEndRef} />
        </div>

        {/* Multi-line Auto-Growing Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="px-4 py-3 border-t border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#F8F8F8] dark:bg-[#111113] shrink-0 space-y-1.5"
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Ask Iota or request a permission-guided action..."
              disabled={sending}
              aria-label="Message Iota"
              className="flex-1 min-w-0 resize-none rounded-2xl border border-[#E5E5E7] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#1C1C1E] px-4 py-2.5 text-sm text-[#141414] dark:text-white placeholder:text-[#7A7A7E] focus:outline-none focus:ring-2 focus:ring-sky-500/40 leading-relaxed"
            />
            {sending ? (
              <button
                type="button"
                onClick={stopGenerating}
                aria-label="Stop generating"
                title="Stop generating"
                className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-[#141414] text-white dark:bg-white dark:text-[#141414] hover:opacity-85 transition-opacity shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send message to Iota"
                className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-[#141414] text-white dark:bg-white dark:text-[#141414] disabled:opacity-35 transition-opacity shrink-0"
              >
                <Send className="w-4 h-4" strokeWidth={1.75} />
              </button>
            )}
          </div>
          <p className="text-[10px] text-[#7A7A7E] dark:text-[#8E8E93] text-center">
            Iota respects your permissions · Shift+Enter for new line · Sensitive actions require confirmation
          </p>
        </form>
      </div>
    </div>
  );
};
