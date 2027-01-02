/**
 * Gemini Interactions API, used statelessly (store: false): history stays in our database and
 * Google is not asked to keep the conversation for later retrieval.
 */
import { AiProviderError, type AiProvider, type AiTurn } from './provider.ts';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [250, 750] as const;
const MAX_RETRY_AFTER_MS = 2_000;
const RETRYABLE_STATUSES = new Set([408, 425, 500, 502, 503, 504]);

interface Step {
  type: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }> | string;
}

const text = (value: string) => [{ type: 'text', text: value }];

interface Usage {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
}

interface StreamEvent {
  event_type?: string;
  index?: number;
  step?: Step;
  delta?: { type: string; text?: string; signature?: string; arguments?: string };
  interaction?: { status?: string; usage?: Usage };
  error?: { code?: string | number; status?: string };
}

/** Keep only provider machine codes; never persist provider messages or request content. */
function diagnosticCode(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const code = String(value).trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '').slice(0, 64);
  return code || undefined;
}

/** Read a small prefix of a failed response and extract only its machine-readable code. */
async function httpErrorCode(response: Response): Promise<string | undefined> {
  if (!response.body) return undefined;
  const reader = response.clone().body!.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  try {
    while (raw.length < 4096) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
  } catch {
    return undefined;
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  try {
    const parsed = JSON.parse(raw) as { error?: { status?: unknown; code?: unknown } };
    return diagnosticCode(parsed.error?.status) || diagnosticCode(parsed.error?.code);
  } catch {
    return undefined;
  }
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  if (!Number.isFinite(delay) || delay <= 0) return undefined;
  return Math.min(Math.ceil(delay), MAX_RETRY_AFTER_MS);
}

/** Rebuilds the same steps a whole response would carry, from the server-sent events. */
async function readStream(body: ReadableStream<Uint8Array>, onText: (piece: string) => void) {
  const steps: Array<Step & { signature?: string }> = [];
  const args: string[] = [];
  let usage: Usage | undefined;
  let finished = false;
  const handle = (event: StreamEvent) => {
    const index = event.index ?? 0;
    if (event.event_type === 'step.start' && event.step) {
      steps[index] = { ...event.step };
    } else if (event.event_type === 'step.delta' && event.delta && steps[index]) {
      const step = steps[index];
      const { delta } = event;
      if (delta.type === 'text' && delta.text) {
        const parts = Array.isArray(step.content) ? step.content : [];
        step.content = [{ type: 'text', text: (parts[0]?.text || '') + delta.text }];
        if (step.type === 'model_output') onText(delta.text);
      } else if (delta.type === 'arguments_delta') {
        args[index] = (args[index] || '') + (delta.arguments || '');
      } else if (delta.type === 'thought_signature') {
        step.signature = delta.signature;
      }
    } else if (event.event_type === 'step.stop' && args[index]) {
      steps[index]!.arguments = JSON.parse(args[index]!) as Record<string, unknown>;
    } else if (event.event_type === 'interaction.completed') {
      finished = true;
      usage = event.interaction?.usage;
    } else if (event.event_type === 'error') {
      throw new AiProviderError(502, 'The model request failed.', diagnosticCode(event.error?.code) || diagnosticCode(event.error?.status));
    }
  };

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? '\n' : decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data && data !== '[DONE]') handle(JSON.parse(data) as StreamEvent);
    }
    if (done) break;
  }
  if (!finished) throw new AiProviderError(502, 'The model answer was cut off.');
  return { steps: steps.filter(Boolean), usage };
}

export function geminiProvider(
  apiKey: string,
  model: string,
  fetcher: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxAttempts = MAX_ATTEMPTS
): AiProvider {
  return {
    start({ system, history, message, tools }) {
      const input: unknown[] = [
        ...history.map((line) => ({
          type: line.role === 'user' ? 'user_input' : 'model_output',
          content: text(line.text),
        })),
        { type: 'user_input', content: text(message) },
      ];
      return {
        async next(results, onText) {
          for (const item of results || []) {
            input.push({
              type: 'function_result',
              name: item.name,
              call_id: item.id,
              result: text(JSON.stringify(item.result)),
            });
          }
          const requestBody = JSON.stringify({
            model,
            store: false,
            system_instruction: system,
            input,
            ...(tools.length ? { tools: tools.map((tool) => ({ type: 'function', ...tool })) } : {}),
            generation_config: { max_output_tokens: 4096 },
            ...(onText ? { stream: true } : {}),
          });
          let response: Response | undefined;
          const attempts = Math.max(1, Math.min(MAX_ATTEMPTS, maxAttempts));
          for (let attempt = 0; attempt < attempts; attempt += 1) {
            try {
              response = await fetcher(ENDPOINT, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
                body: requestBody,
                signal: AbortSignal.timeout(TIMEOUT_MS),
              });
            } catch (err) {
              const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
              if (!isTimeout && attempt < attempts - 1) {
                await sleep(RETRY_DELAYS_MS[attempt] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
                continue;
              }
              console.warn(`[iota] model request failed: model=${model} ${isTimeout ? 'timeout' : 'network_error'}`);
              throw new AiProviderError(
                isTimeout ? 504 : 503,
                isTimeout ? 'The model did not answer in time.' : 'The model service could not be reached.'
              );
            }
            if (response.ok || !RETRYABLE_STATUSES.has(response.status) || attempt === attempts - 1) break;
            const delay = retryAfterMs(response) ?? RETRY_DELAYS_MS[attempt];
            await response.body?.cancel().catch(() => undefined);
            await sleep(delay);
          }
          if (!response) throw new AiProviderError(502, 'The model request failed.');
          if (!response.ok) {
            // Provider messages can contain submitted content. Persist/log only the model, status and
            // a sanitized machine code, never the response body or request data.
            const code = await httpErrorCode(response);
            console.warn(`[iota] model request failed: model=${model} http_${response.status}${code ? ` provider_${code}` : ''}`);
            throw new AiProviderError(response.status, 'The model request failed.', code);
          }
          let body: { steps?: Step[]; usage?: Usage };
          try {
            body = onText && response.body ? await readStream(response.body, onText) : await response.json();
          } catch (err) {
            if (err instanceof AiProviderError) throw err;
            throw new AiProviderError(502, 'The model answer could not be read.');
          }
          const steps = body.steps || [];
          // Returned exactly as received: thinking steps carry signatures the next request needs.
          input.push(...steps);
          const turn: AiTurn = { text: '', calls: [], model };
          if (body.usage) {
            turn.usage = {
              input: body.usage.total_input_tokens || 0,
              output: body.usage.total_output_tokens || 0,
              thought: body.usage.total_thought_tokens || 0,
            };
          }
          for (const step of steps) {
            if (step.type === 'function_call' && step.id && step.name) {
              turn.calls.push({ id: step.id, name: step.name, args: step.arguments || {} });
            } else if (step.type === 'model_output' && Array.isArray(step.content)) {
              turn.text += step.content.map((part) => part.text || '').join('');
            }
          }
          return turn;
        },
      };
    },
  };
}
