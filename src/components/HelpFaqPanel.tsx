import React, { useId, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronDown, MessageSquare, Search } from 'lucide-react';
import { useLang } from '../lib/i18n.ts';
import {
  FAQ_CONFIDENCE_THRESHOLD,
  faqAnswerText,
  matchFaq,
  type FaqMatch,
} from '../lib/faqMatch.ts';
import { ERP_WORKSPACE_COMMANDS, MAZE_NAVIGATION_COMMANDS } from '../lib/globalSearch.ts';
import {
  FAQ_ENTRIES,
  FAQ_PORTAL_LABELS,
  getFaqEntry,
  type FaqEntry,
  type FaqPortal,
} from '../shared/faq/index.ts';

type Lang = 'en' | 'sw';

const COPY = {
  title: { en: 'Quick answers', sw: 'Majibu ya haraka' },
  placeholder: {
    en: 'Ask a question, for example: how do I sell on credit',
    sw: 'Uliza swali, kwa mfano: nawezaje kuuza kwa mkopo',
  },
  inputLabel: { en: 'Ask a question or search answers', sw: 'Uliza swali au tafuta majibu' },
  all: { en: 'All topics', sw: 'Mada zote' },
  answer: { en: 'Answer', sw: 'Jibu' },
  noMatch: {
    en: 'No close match for that question. Try other words, or open one of these.',
    sw: 'Hakuna jibu linalolingana na swali hilo. Jaribu maneno mengine, au fungua mojawapo ya haya.',
  },
  noMatchNone: {
    en: 'No close match for that question. Try other words.',
    sw: 'Hakuna jibu linalolingana na swali hilo. Jaribu maneno mengine.',
  },
  related: { en: 'Related', sw: 'Yanayohusiana' },
  open: { en: 'Open', sw: 'Fungua' },
  askSupport: { en: 'Ask support', sw: 'Uliza msaada' },
  otherMatches: { en: 'Other answers', sw: 'Majibu mengine' },
  results: { en: 'Matching answers', sw: 'Majibu yanayolingana' },
  topics: { en: 'Topics', sw: 'Mada' },
} as const;

const SCREEN_LABELS: ReadonlyMap<string, string> = new Map(
  [...MAZE_NAVIGATION_COMMANDS, ...ERP_WORKSPACE_COMMANDS].map((c) => [c.target, c.label])
);

function tr(key: keyof typeof COPY, lang: Lang): string {
  return COPY[key][lang];
}

interface FaqAnswerBodyProps {
  entry: FaqEntry;
  lang: Lang;
  onNavigate?: (target: string) => void;
  onOpenEntry: (id: string) => void;
}

const FaqAnswerBody: React.FC<FaqAnswerBodyProps> = ({ entry, lang, onNavigate, onOpenEntry }) => {
  const related = entry.related.map((id) => getFaqEntry(id)).filter((e): e is FaqEntry => Boolean(e));
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-[#141414] dark:text-[#E4E4E7] break-words">
        {faqAnswerText(entry, lang)}
      </p>
      {onNavigate && entry.links.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {entry.links.map((target) => (
            <button
              key={target}
              type="button"
              onClick={() => onNavigate(target)}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-[#141414] px-3 py-2 text-xs font-semibold text-white dark:bg-white dark:text-[#141414]"
            >
              {tr('open', lang)}: {SCREEN_LABELS.get(target) ?? target}
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      {related.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7A7A7E] dark:text-[#B4B4BA]">
            {tr('related', lang)}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {related.map((rel) => (
              <li key={rel.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenEntry(rel.id)}
                  className="min-h-[40px] max-w-full rounded-xl bg-[#F0F0F2] px-3 py-2 text-left text-xs font-semibold text-[#141414] dark:bg-[#141414] dark:text-white"
                >
                  {rel.questions[0]}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

interface FaqRowProps extends Omit<FaqAnswerBodyProps, 'entry'> {
  entry: FaqEntry;
  expanded: boolean;
  onToggle: (id: string) => void;
}

const FaqRow: React.FC<FaqRowProps> = ({ entry, expanded, onToggle, ...body }) => {
  const panelId = useId();
  return (
    <li className="rounded-2xl border border-[#E5E5E7] bg-white dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
      <h4>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => onToggle(entry.id)}
          className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
        >
          <span className="min-w-0 text-sm font-semibold text-[#141414] dark:text-white break-words">
            {entry.questions[0]}
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-[#7A7A7E] dark:text-[#B4B4BA] ${expanded ? 'rotate-180' : ''}`}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </button>
      </h4>
      {expanded && (
        <div id={panelId} className="border-t border-[#E5E5E7] px-4 py-3 dark:border-[#2C2C2E]">
          <FaqAnswerBody entry={entry} {...body} />
        </div>
      )}
    </li>
  );
};

interface HelpFaqPanelProps {
  /** Opens a screen by navigation target, for example `business:sales`. */
  onNavigate?: (target: string) => void;
  /** Called with the typed question when there is no confident local answer. */
  onAskFallback?: (question: string) => void;
}

/**
 * Searchable FAQ with an instant local answer. Nothing here calls the network: the question is
 * matched against the bundled FAQ and the answer shows at once when confidence is high enough.
 */
export const HelpFaqPanel: React.FC<HelpFaqPanelProps> = ({ onNavigate, onAskFallback }) => {
  const { lang } = useLang();
  const inputId = useId();
  const [query, setQuery] = useState('');
  const [portal, setPortal] = useState<FaqPortal | 'all'>('all');
  const [openId, setOpenId] = useState<string | null>(null);

  const trimmed = query.trim();
  const matches: FaqMatch[] = useMemo(
    () => (trimmed ? matchFaq(trimmed, undefined, 8) : []),
    [trimmed]
  );
  const top = matches[0];
  const confident = Boolean(top && top.confidence >= FAQ_CONFIDENCE_THRESHOLD);
  const others = matches.filter((m, i) => !(confident && i === 0) && m.confidence > 0).slice(0, 3);

  const topicList = useMemo(
    () => FAQ_ENTRIES.filter((e) => portal === 'all' || e.portal === portal),
    [portal]
  );

  const toggle = (id: string) => setOpenId((cur) => (cur === id ? null : id));
  const openEntry = (id: string) => {
    setQuery('');
    setPortal('all');
    setOpenId(id);
  };

  const portals = Object.keys(FAQ_PORTAL_LABELS) as FaqPortal[];

  return (
    <section aria-labelledby={`${inputId}-title`} className="space-y-3">
      <h3 id={`${inputId}-title`} className="text-sm font-bold text-[#141414] dark:text-white">
        {tr('title', lang)}
      </h3>

      <div>
        <label htmlFor={inputId} className="sr-only">
          {tr('inputLabel', lang)}
        </label>
        <div className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#F0F0F2] px-3 dark:bg-[#141414]">
          <Search className="h-4 w-4 shrink-0 text-[#7A7A7E] dark:text-[#B4B4BA]" strokeWidth={1.5} aria-hidden="true" />
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('placeholder', lang)}
            autoComplete="off"
            className="min-h-[44px] min-w-0 flex-1 bg-transparent text-base text-[#141414] outline-none placeholder:text-[#7A7A7E] dark:text-white dark:placeholder:text-[#B4B4BA]"
          />
        </div>
      </div>

      {trimmed ? (
        <div className="space-y-3" aria-live="polite">
          {confident && top ? (
            <div className="space-y-2 rounded-2xl border border-[#141414] bg-white p-4 dark:border-white dark:bg-[#0A0A0A]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7A7A7E] dark:text-[#B4B4BA]">
                {tr('answer', lang)}
              </p>
              <h4 className="text-sm font-bold text-[#141414] dark:text-white break-words">
                {top.entry.questions[0]}
              </h4>
              <FaqAnswerBody entry={top.entry} lang={lang} onNavigate={onNavigate} onOpenEntry={openEntry} />
            </div>
          ) : (
            <div className="space-y-2 rounded-2xl border border-[#E5E5E7] bg-white p-4 dark:border-[#2C2C2E] dark:bg-[#0A0A0A]">
              <p className="text-sm text-[#141414] dark:text-[#E4E4E7]">
                {others.length > 0 ? tr('noMatch', lang) : tr('noMatchNone', lang)}
              </p>
              {onAskFallback && (
                <button
                  type="button"
                  onClick={() => onAskFallback(trimmed)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-xs font-semibold text-white dark:bg-white dark:text-[#141414]"
                >
                  <MessageSquare className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  {tr('askSupport', lang)}
                </button>
              )}
            </div>
          )}

          {others.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#7A7A7E] dark:text-[#B4B4BA]">
                {tr('otherMatches', lang)}
              </p>
              <ul className="space-y-2">
                {others.map((m) => (
                  <FaqRow
                    key={m.entry.id}
                    entry={m.entry}
                    lang={lang}
                    expanded={openId === m.entry.id}
                    onToggle={toggle}
                    onNavigate={onNavigate}
                    onOpenEntry={openEntry}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label={tr('topics', lang)}>
            {(['all', ...portals] as const).map((key) => {
              const active = portal === key;
              const label = key === 'all' ? tr('all', lang) : FAQ_PORTAL_LABELS[key][lang];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPortal(key)}
                  className={`min-h-[40px] min-w-0 truncate rounded-xl px-2.5 py-2 text-center text-xs font-semibold ${
                    active
                      ? 'bg-[#141414] text-white dark:bg-white dark:text-black'
                      : 'bg-[#F0F0F2] text-[#7A7A7E] dark:bg-[#141414] dark:text-[#B4B4BA]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <ul className="space-y-2">
            {topicList.map((entry) => (
              <FaqRow
                key={entry.id}
                entry={entry}
                lang={lang}
                expanded={openId === entry.id}
                onToggle={toggle}
                onNavigate={onNavigate}
                onOpenEntry={openEntry}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
