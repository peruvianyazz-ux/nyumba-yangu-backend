/**
 * Gemini Interactions API, used statelessly (store: false): history stays in our database and
 * Google is not asked to keep the conversation for later retrieval.
 */
import { AiProviderError, type AiProvider, type AiTurn } from './provider.ts';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const TIMEOUT_MS = 30_000;

interface Step {
  type: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }> | string;
}

const text = (value: string) => [{ type: 'text', text: value }];

export function geminiProvider(apiKey: string, model: string, fetcher: typeof fetch = fetch): AiProvider {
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
        async next(results) {
          for (const item of results || []) {
            input.push({
              type: 'function_result',
              name: item.name,
              call_id: item.id,
              result: text(JSON.stringify(item.result)),
            });
          }
          let response: Response;
          try {
            response = await fetcher(ENDPOINT, {
              method: 'POST',
              headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
              body: JSON.stringify({
                model,
                store: false,
                system_instruction: system,
                input,
                ...(tools.length ? { tools: tools.map((tool) => ({ type: 'function', ...tool })) } : {}),
                generation_config: { max_output_tokens: 4096 },
              }),
              signal: AbortSignal.timeout(TIMEOUT_MS),
            });
          } catch {
            throw new AiProviderError(504, 'The model did not answer in time.');
          }
          if (!response.ok) {
            // The body can echo the request, so only the status is logged.
            console.warn(`[iota] model request failed with ${response.status}`);
            throw new AiProviderError(response.status, 'The model request failed.');
          }
          const body = (await response.json()) as { steps?: Step[] };
          const steps = body.steps || [];
          // Returned exactly as received: thinking steps carry signatures the next request needs.
          input.push(...steps);
          const turn: AiTurn = { text: '', calls: [] };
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
