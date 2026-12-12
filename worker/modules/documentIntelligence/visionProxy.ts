import {
  buildVisionExtractionPrompt,
  extractJsonObjectFromModelText,
  VISION_MODEL_CATALOG,
} from '../../../src/shared/documentIntelligence/engine.ts';
import type {
  DocIntelDocumentType,
  VisionProviderId,
} from '../../../src/shared/documentIntelligence/types.ts';
import type { Env } from '../../index.ts';
import { GuardError } from '../_shared/guards.ts';

const VISION_TIMEOUT_MS = 25_000;

function readEnvSecret(env: Env, keyName: string): string {
  const bag = env as unknown as Record<string, unknown>;
  const val = bag?.[keyName];
  return typeof val === 'string' ? val.trim() : '';
}

function validateCustomEndpoint(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new GuardError(
      400,
      'MISSING_CUSTOM_ENDPOINT',
      'custom_endpoint_url is required for custom_openai_compatible vision provider.'
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GuardError(400, 'INVALID_CUSTOM_ENDPOINT', 'custom_endpoint_url must be a valid URL.');
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new GuardError(
      400,
      'INSECURE_CUSTOM_ENDPOINT',
      'custom_endpoint_url must use https://.'
    );
  }
  if (
    host === '169.254.169.254' ||
    host === 'metadata.google.internal' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new GuardError(
      400,
      'FORBIDDEN_CUSTOM_ENDPOINT',
      'custom_endpoint_url cannot target private or link-local metadata addresses.'
    );
  }
  return parsed.toString();
}

export function getConfiguredVisionProviders(env: Env): Record<VisionProviderId, boolean> {
  return {
    gemini: Boolean(readEnvSecret(env, 'GEMINI_API_KEY')),
    openai: Boolean(readEnvSecret(env, 'OPENAI_API_KEY')),
    anthropic: Boolean(readEnvSecret(env, 'ANTHROPIC_API_KEY')),
    custom_openai_compatible: Boolean(readEnvSecret(env, 'CUSTOM_VISION_API_KEY')),
  };
}

export interface VisionProxyCallOptions {
  env: Env;
  provider: VisionProviderId;
  model: string;
  documentType: DocIntelDocumentType;
  mimeType: string;
  base64Data: string;
  userApiKey?: string;
  customEndpointUrl?: string;
}

export async function callVisionModelProxy(
  opts: VisionProxyCallOptions
): Promise<{
  parsed: Record<string, unknown>;
  provider: VisionProviderId;
  model: string;
}> {
  const catalogEntry = VISION_MODEL_CATALOG.find(
    (m) => m.provider === opts.provider && m.model === opts.model
  );
  const envKeyName =
    catalogEntry?.env_key_hint ||
    (opts.provider === 'gemini'
      ? 'GEMINI_API_KEY'
      : opts.provider === 'openai'
        ? 'OPENAI_API_KEY'
        : opts.provider === 'anthropic'
          ? 'ANTHROPIC_API_KEY'
          : 'CUSTOM_VISION_API_KEY');

  const apiKey = (opts.userApiKey || '').trim() || readEnvSecret(opts.env, envKeyName);
  if (!apiKey && opts.provider !== 'custom_openai_compatible') {
    throw new GuardError(
      400,
      'VISION_API_KEY_REQUIRED',
      `No API key configured for ${opts.provider}. Set ${envKeyName} on the Worker or supply a personal key in the request.`
    );
  }

  const prompt = buildVisionExtractionPrompt(opts.documentType);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          controller.abort();
        }, VISION_TIMEOUT_MS)
      : null;

  try {
    if (opts.provider === 'gemini') {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        opts.model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: opts.mimeType,
                    data: opts.base64Data,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller?.signal,
      });

      const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = payload.error as { message?: string } | undefined;
        throw new GuardError(
          502,
          'VISION_PROVIDER_ERROR',
          `Gemini vision error (${res.status}): ${errObj?.message || 'upstream request failed'}`
        );
      }

      const candidates = Array.isArray(payload.candidates)
        ? (payload.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }>)
        : [];
      const text = (candidates[0]?.content?.parts || [])
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .join('');
      return {
        parsed: extractJsonObjectFromModelText(text),
        provider: opts.provider,
        model: opts.model,
      };
    }

    if (opts.provider === 'openai' || opts.provider === 'custom_openai_compatible') {
      const endpoint =
        opts.provider === 'custom_openai_compatible'
          ? validateCustomEndpoint(opts.customEndpointUrl || '')
          : 'https://api.openai.com/v1/chat/completions';

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: opts.model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                {
                  type: 'image_url',
                  image_url: {
                    url: `data:${opts.mimeType};base64,${opts.base64Data}`,
                  },
                },
              ],
            },
          ],
        }),
        signal: controller?.signal,
      });

      const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const errObj = payload.error as { message?: string } | undefined;
        throw new GuardError(
          502,
          'VISION_PROVIDER_ERROR',
          `Vision endpoint error (${res.status}): ${errObj?.message || 'upstream request failed'}`
        );
      }

      const choices = Array.isArray(payload.choices)
        ? (payload.choices as Array<{ message?: { content?: string } }>)
        : [];
      const text = choices[0]?.message?.content || '';
      return {
        parsed: extractJsonObjectFromModelText(text),
        provider: opts.provider,
        model: opts.model,
      };
    }

    // Anthropic Messages Vision
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: opts.model,
        max_tokens: 4096,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              opts.mimeType === 'application/pdf'
                ? {
                    type: 'document',
                    source: {
                      type: 'base64',
                      media_type: 'application/pdf',
                      data: opts.base64Data,
                    },
                  }
                : {
                    type: 'image',
                    source: {
                      type: 'base64',
                      media_type: opts.mimeType,
                      data: opts.base64Data,
                    },
                  },
            ],
          },
        ],
      }),
      signal: controller?.signal,
    });

    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = payload.error as { message?: string } | undefined;
      throw new GuardError(
        502,
        'VISION_PROVIDER_ERROR',
        `Anthropic vision error (${res.status}): ${errObj?.message || 'upstream request failed'}`
      );
    }

    const blocks = Array.isArray(payload.content)
      ? (payload.content as Array<{ type?: string; text?: string }>)
      : [];
    const text = blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
    return {
      parsed: extractJsonObjectFromModelText(text),
      provider: opts.provider,
      model: opts.model,
    };
  } catch (err) {
    if (err instanceof GuardError) throw err;
    const isAbort =
      err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
    throw new GuardError(
      isAbort ? 504 : 502,
      isAbort ? 'VISION_TIMEOUT' : 'VISION_PROXY_FAILED',
      isAbort
        ? 'Vision model request timed out. Please retry or choose a faster model.'
        : 'Unable to reach the selected vision model provider.'
    );
  } finally {
    if (timer) clearTimeout(timer);
  }
}
