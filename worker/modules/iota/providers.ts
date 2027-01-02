/**
 * Which model answers. The rest of Iota knows only the AiProvider interface, so another provider
 * is one file that implements it and one entry here.
 */
import { DEFAULT_GEMINI_MODEL, geminiProvider } from './gemini.ts';
import { AiProviderError, type AiProvider, type AiRequest, type AiResult, type AiSession } from './provider.ts';

export interface ProviderEntry {
  /** Name of the server secret holding this provider's key. */
  keyVar: string;
  defaultModel: string;
  /** US dollars per million tokens, used for spend limits unless the settings override them. */
  price: { input: number; output: number };
  create(key: string, model: string): AiProvider;
}

export const PROVIDERS: Record<string, ProviderEntry> = {
  gemini: {
    keyVar: 'GEMINI_API_KEY',
    defaultModel: DEFAULT_GEMINI_MODEL,
    // Conservative upper-bound estimate retained for spend-limit accounting.
    price: { input: 1.5, output: 7.5 },
    create: geminiProvider,
  },
};

const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
// 502 is excluded because an SSE error after HTTP 200 is also represented as 502; replaying
// after streamed deltas could duplicate visible text. HTTP 503/other transient statuses are safe.
const FALLBACK_STATUSES = new Set([408, 425, 500, 503, 504]);

export function parseFallbackModels(setting: unknown, primary: string): string[] {
  const configured = setting === undefined || setting === null
    ? DEFAULT_FALLBACK_MODELS.join(',')
    : String(setting);
  return configured
    .split(',')
    .map((value) => value.trim())
    .filter((value, index, all) => Boolean(value) && value !== primary && all.indexOf(value) === index)
    .slice(0, 3);
}

export function geminiFallbackProvider(
  key: string,
  primary: string,
  fallbacks: string[],
  fetcher: typeof fetch = fetch,
  sleep?: (ms: number) => Promise<void>
): AiProvider {
  return {
    start(request: AiRequest): AiSession {
      const sessions = [primary, ...fallbacks].map((model, index) => ({
        model,
        session: geminiProvider(key, model, fetcher, sleep, index === 0 ? 3 : 1).start(request),
      }));
      let selected = 0;
      let firstCall = true;
      return {
        async next(results?: AiResult[], onText?: (piece: string) => void) {
          if (!firstCall) return sessions[selected]!.session.next(results, onText);
          firstCall = false;
          let lastError: unknown;
          for (let index = 0; index < sessions.length; index += 1) {
            try {
              const turn = await sessions[index]!.session.next(results, onText);
              selected = index;
              if (index > 0) {
                console.warn(`[iota] primary model unavailable (${primary}); using fallback model ${sessions[index]!.model}`);
              }
              return turn.model ? turn : { ...turn, model: sessions[index]!.model };
            } catch (error) {
              lastError = error;
              if (!(error instanceof AiProviderError) || !FALLBACK_STATUSES.has(error.status)) throw error;
            }
          }
          throw lastError;
        },
      };
    },
  };
}

export interface ActiveProvider {
  name: string;
  model: string;
  price: { input: number; output: number };
  provider: AiProvider;
}

export function activeProvider(env: object): ActiveProvider | null {
  const vars = env as Record<string, unknown>;
  const read = (key: string) => String(vars[key] || '').trim();
  const name = read('IOTA_PROVIDER') || 'gemini';
  const entry = PROVIDERS[name];
  if (!entry || vars.IOTA_ENABLED === 'off') return null;
  const key = read(entry.keyVar);
  if (!key) return null;
  const model = read('IOTA_MODEL') || entry.defaultModel;
  const price = (setting: string, fallback: number) => {
    const value = Number(read(setting) || NaN);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  const fallbackModels = parseFallbackModels(vars.IOTA_FALLBACK_MODELS, model);
  return {
    name,
    model,
    price: {
      input: price('IOTA_PRICE_INPUT_USD', entry.price.input),
      output: price('IOTA_PRICE_OUTPUT_USD', entry.price.output),
    },
    provider: name === 'gemini' && fallbackModels.length
      ? geminiFallbackProvider(key, model, fallbackModels)
      : entry.create(key, model),
  };
}
