import type { Env } from '../../index.ts';

export type IotaProviderId = 'gemini' | 'openai';

export interface IotaToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface IotaToolCall {
  callId: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface IotaToolResult {
  callId: string;
  name: string;
  result: unknown;
}

export interface IotaProviderRequest {
  model: string;
  systemInstruction: string;
  input: string | IotaToolResult[];
  previousInteractionId?: string | null;
  tools: IotaToolDefinition[];
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export interface IotaProviderResponse {
  provider: IotaProviderId;
  model: string;
  interactionId: string | null;
  text: string;
  toolCalls: IotaToolCall[];
}

export interface IotaProvider {
  readonly id: IotaProviderId;
  readonly defaultModel: string;
  generateTurn(req: IotaProviderRequest): Promise<IotaProviderResponse>;
}

export class IotaProviderError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'IotaProviderError';
    this.status = status;
    this.code = code;
  }
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_API_REVISION = '2026-05-20';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

interface GeminiStepOrOutput {
  type?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  text?: string;
}

interface GeminiInteractionResponse {
  id?: string;
  steps?: GeminiStepOrOutput[];
  outputs?: GeminiStepOrOutput[];
  error?: { message?: string; code?: number; status?: string };
}

function parseGeminiInteractionSteps(payload: GeminiInteractionResponse): {
  text: string;
  toolCalls: IotaToolCall[];
} {
  const items: GeminiStepOrOutput[] = Array.isArray(payload.steps)
    ? payload.steps
    : Array.isArray(payload.outputs)
      ? payload.outputs
      : [];

  const textParts: string[] = [];
  const toolCalls: IotaToolCall[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call' && typeof item.name === 'string') {
      toolCalls.push({
        callId: typeof item.id === 'string' && item.id ? item.id : crypto.randomUUID(),
        name: item.name,
        arguments:
          item.arguments && typeof item.arguments === 'object' && !Array.isArray(item.arguments)
            ? item.arguments
            : {},
      });
    } else if (item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      textParts.push(item.text);
    }
  }

  return {
    text: textParts.join('\n\n').trim(),
    toolCalls,
  };
}

/**
 * Google AI Studio Gemini Interactions API provider.
 * Uses POST /v1beta/interactions with server-side x-goog-api-key and previous_interaction_id.
 */
export class GeminiInteractionsProvider implements IotaProvider {
  readonly id: IotaProviderId = 'gemini';
  readonly defaultModel: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: { apiKey: string; defaultModel?: string; fetchImpl?: FetchLike }) {
    this.apiKey = options.apiKey;
    this.defaultModel = options.defaultModel?.trim() || DEFAULT_GEMINI_MODEL;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  async generateTurn(req: IotaProviderRequest): Promise<IotaProviderResponse> {
    const model = req.model?.trim() || this.defaultModel;
    const formattedTools = req.tools.map((tool) => ({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));

    const formattedInput =
      typeof req.input === 'string'
        ? req.input
        : req.input.map((toolResult) => ({
            type: 'function_result',
            name: toolResult.name,
            call_id: toolResult.callId,
            result: [
              {
                type: 'text',
                text: JSON.stringify(toolResult.result ?? null),
              },
            ],
          }));

    const body: Record<string, unknown> = {
      model,
      input: formattedInput,
    };

    if (req.systemInstruction.trim()) {
      body.system_instruction = req.systemInstruction;
    }
    if (formattedTools.length > 0) {
      body.tools = formattedTools;
    }
    if (req.previousInteractionId) {
      body.previous_interaction_id = req.previousInteractionId;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(GEMINI_INTERACTIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
          'Api-Revision': GEMINI_API_REVISION,
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new IotaProviderError(
        502,
        'IOTA_UPSTREAM_UNREACHABLE',
        'Unable to reach the AI provider. Please try again.'
      );
    }

    let parsed: GeminiInteractionResponse | null = null;
    try {
      parsed = (await response.json()) as GeminiInteractionResponse;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new IotaProviderError(
          503,
          'IOTA_PROVIDER_AUTH_FAILED',
          'AI provider authentication failed. Verify the server-side GEMINI_API_KEY secret.'
        );
      }
      if (response.status === 429) {
        throw new IotaProviderError(
          429,
          'IOTA_RATE_LIMITED',
          'Iota is temporarily busy. Please wait a moment and try again.'
        );
      }
      const upstreamMsg = parsed?.error?.message;
      throw new IotaProviderError(
        502,
        'IOTA_PROVIDER_ERROR',
        upstreamMsg
          ? `AI provider returned an error: ${upstreamMsg}`
          : `AI provider returned HTTP ${response.status}.`
      );
    }

    const interaction = parsed ?? {};
    const { text, toolCalls } = parseGeminiInteractionSteps(interaction);
    return {
      provider: 'gemini',
      model,
      interactionId: typeof interaction.id === 'string' ? interaction.id : null,
      text,
      toolCalls,
    };
  }
}

export function resolveConfiguredProviderMeta(env: Env): {
  provider: IotaProviderId;
  model: string;
  configured: boolean;
} {
  const rawProvider = (env.IOTA_PROVIDER || 'gemini').trim().toLowerCase();
  if (rawProvider === 'openai') {
    return {
      provider: 'openai',
      model: env.IOTA_OPENAI_MODEL?.trim() || 'gpt-4.1-mini',
      configured: Boolean(env.OPENAI_API_KEY?.trim()),
    };
  }
  return {
    provider: 'gemini',
    model: env.IOTA_GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
    configured: Boolean(env.GEMINI_API_KEY?.trim()),
  };
}

export function createIotaProvider(env: Env, fetchImpl?: FetchLike): IotaProvider {
  const meta = resolveConfiguredProviderMeta(env);
  if (meta.provider === 'openai') {
    throw new IotaProviderError(
      501,
      'IOTA_PROVIDER_NOT_ENABLED',
      'OpenAI provider slot is reserved but not yet enabled in this deployment. Use IOTA_PROVIDER=gemini.'
    );
  }
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new IotaProviderError(
      503,
      'IOTA_NOT_CONFIGURED',
      'Iota is not configured yet. Set the server-side GEMINI_API_KEY secret in Cloudflare Workers.'
    );
  }
  return new GeminiInteractionsProvider({
    apiKey,
    defaultModel: meta.model,
    fetchImpl,
  });
}
