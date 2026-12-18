import { FAQ_ENTRIES, type FaqEntry } from '../shared/faq/index.ts';

/** Minimum confidence (0 to 1) for showing a local FAQ answer without asking anyone else. */
export const FAQ_CONFIDENCE_THRESHOLD = 0.6;
/** Number of candidates returned by `matchFaq`. */
export const FAQ_MAX_RESULTS = 3;

export interface FaqMatch {
  entry: FaqEntry;
  /** 0 to 1. Compare with FAQ_CONFIDENCE_THRESHOLD. */
  confidence: number;
}

/** Words that carry no topic meaning, in English and Kiswahili. */
export const FAQ_STOP_WORDS: ReadonlySet<string> = new Set([
  // English
  'a', 'an', 'the', 'is', 'are', 'am', 'was', 'were', 'be', 'to', 'of', 'in', 'on', 'at', 'for',
  'from', 'with', 'by', 'and', 'or', 'do', 'does', 'did', 'i', 'me', 'my', 'we', 'you', 'your',
  'it', 'its', 'this', 'that', 'these', 'those', 'how', 'what', 'whats', 'where', 'when', 'why',
  'which', 'who', 'can', 'could', 'should', 'would', 'will', 'there', 'any', 'some', 'please',
  'get', 'make', 'about', 'if', 'so', 'as', 'into', 'than', 'then', 'have', 'has', 'need',
  'want', 'tell', 'show', 'see', 'something', 'anything', 'thing',
  // Kiswahili
  'na', 'ya', 'wa', 'kwa', 'la', 'za', 'ni', 'au', 'kama', 'katika', 'hii', 'hiyo', 'huu', 'huo',
  'yangu', 'yako', 'wangu', 'wako', 'langu', 'lako', 'zangu', 'zako', 'naweza', 'nawezaje',
  'ninawezaje', 'vipi', 'nini', 'gani', 'wapi', 'lini', 'je', 'mimi', 'sisi', 'wewe', 'kwamba',
  'huko', 'hapa', 'pale', 'tafadhali', 'nataka', 'ningependa', 'cha', 'vya', 'pa', 'kuhusu', 'kwenye', 'kila',
]);

/**
 * Lowercase, strip accents and punctuation, collapse spaces, drop stop words.
 * Returns a single space-separated string.
 */
export function normalise(input: string): string {
  return rawTokens(input)
    .filter((token) => !FAQ_STOP_WORDS.has(token))
    .join(' ');
}

function rawTokens(input: string): string[] {
  if (typeof input !== 'string') return [];
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Fold simple English endings so "prices"/"price" and "adding"/"add" match. */
function foldPlural(token: string): string {
  if (token.length > 5 && token.endsWith('ing')) {
    const stem = token.slice(0, -3);
    return stem.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(stem) ? stem.slice(0, -1) : stem;
  }
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

/** Normalised, plural-folded tokens used for scoring. */
export function tokenise(input: string): string[] {
  const normalised = normalise(input);
  if (!normalised) return [];
  return normalised.split(' ').map(foldPlural);
}

function bigrams(tokens: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i += 1) out.add(`${tokens[i]} ${tokens[i + 1]}`);
  return out;
}

function intersectionSize(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const item of a) if (b.has(item)) n += 1;
  return n;
}

interface IndexedPhrase {
  tokens: string[];
  set: Set<string>;
  pairs: Set<string>;
  joined: string;
}

interface IndexedEntry {
  entry: FaqEntry;
  phrases: IndexedPhrase[];
  /** Every word used in any phrasing of the question, plus the topic. */
  questionSet: Set<string>;
  /** Words in the English and Kiswahili answers. */
  bodySet: Set<string>;
}

function indexPhrase(text: string): IndexedPhrase {
  const tokens = tokenise(text);
  return { tokens, set: new Set(tokens), pairs: bigrams(tokens), joined: tokens.join(' ') };
}

function indexEntry(entry: FaqEntry): IndexedEntry {
  const phrases = [...entry.questions, entry.topic].map(indexPhrase).filter((p) => p.tokens.length > 0);
  const questionSet = new Set<string>([...entry.questions, entry.topic].flatMap(tokenise));
  const bodySet = new Set<string>([...tokenise(entry.answer), ...tokenise(entry.answerSw)]);
  return { entry, phrases, questionSet, bodySet };
}

const defaultIndex: IndexedEntry[] = FAQ_ENTRIES.map(indexEntry);

function scorePhrase(query: IndexedPhrase, phrase: IndexedPhrase): number {
  if (query.joined === phrase.joined) return 1;
  const overlap = intersectionSize(query.set, phrase.set);
  if (overlap === 0) return 0;
  const recall = overlap / query.set.size;
  const precision = overlap / phrase.set.size;
  // Recall counts more than precision: a short question should match a longer phrasing.
  const f1 = (5 * recall * precision) / (4 * precision + recall);
  let phraseScore = 0;
  if (query.pairs.size > 0) phraseScore = intersectionSize(query.pairs, phrase.pairs) / query.pairs.size;
  if (query.tokens.length > 1 && phrase.joined.includes(query.joined)) phraseScore = 1;
  return Math.min(1, 0.7 * f1 + 0.3 * phraseScore);
}

function scoreEntry(query: IndexedPhrase, indexed: IndexedEntry): number {
  let best = 0;
  for (const phrase of indexed.phrases) best = Math.max(best, scorePhrase(query, phrase));

  // Query words spread across several phrasings of the question, or found in the answer text
  // (English or Kiswahili). Each needs two matching words so one common word cannot score high.
  const questionOverlap = intersectionSize(query.set, indexed.questionSet);
  const questionScore = questionOverlap >= 2 ? 0.9 * (questionOverlap / query.set.size) : 0;
  const bodyOverlap = intersectionSize(query.set, indexed.bodySet);
  const bodyScore = bodyOverlap >= 2 ? 0.85 * (bodyOverlap / query.set.size) : 0;

  const strongest = Math.max(best, questionScore, bodyScore);
  // Small tie-breaker: prefer the entry whose answer text also uses the question's words.
  const score = strongest > 0 ? Math.min(1, strongest + 0.05 * (bodyOverlap / query.set.size)) : 0;
  // A single remaining word is never enough for an instant answer.
  return query.tokens.length < 2 ? Math.min(score, FAQ_CONFIDENCE_THRESHOLD - 0.1) : score;
}

/** Top matches for a question, best first. Empty when nothing shares a word with the question. */
export function matchFaq(
  question: string,
  entries?: readonly FaqEntry[],
  limit: number = FAQ_MAX_RESULTS
): FaqMatch[] {
  const query = indexPhrase(question);
  if (query.tokens.length === 0) return [];
  const pool = entries ? entries.map(indexEntry) : defaultIndex;
  return pool
    .map((indexed) => ({ entry: indexed.entry, confidence: Math.round(scoreEntry(query, indexed) * 1000) / 1000 }))
    .filter((m) => m.confidence > 0)
    .sort((a, b) => b.confidence - a.confidence || a.entry.id.localeCompare(b.entry.id))
    .slice(0, Math.max(0, limit));
}

/** The best match when it is confident enough to show instantly, otherwise null. */
export function bestFaqAnswer(question: string, entries?: readonly FaqEntry[]): FaqMatch | null {
  const [top] = matchFaq(question, entries, 1);
  return top && top.confidence >= FAQ_CONFIDENCE_THRESHOLD ? top : null;
}

/** The answer text in the selected language, falling back to English if the Kiswahili text is empty. */
export function faqAnswerText(entry: FaqEntry, lang: 'en' | 'sw'): string {
  return lang === 'sw' && entry.answerSw.trim() ? entry.answerSw : entry.answer;
}
