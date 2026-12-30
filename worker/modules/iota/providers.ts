/**
 * Which model answers. The rest of Iota knows only the AiProvider interface, so another provider
 * is one file that implements it and one entry here.
 */
import { DEFAULT_GEMINI_MODEL, geminiProvider } from './gemini.ts';
import type { AiProvider } from './provider.ts';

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
    // Google's standard rate from 1 January 2027.
    price: { input: 1.5, output: 7.5 },
    create: geminiProvider,
  },
};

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
  return {
    name,
    model,
    price: {
      input: price('IOTA_PRICE_INPUT_USD', entry.price.input),
      output: price('IOTA_PRICE_OUTPUT_USD', entry.price.output),
    },
    provider: entry.create(key, model),
  };
}
