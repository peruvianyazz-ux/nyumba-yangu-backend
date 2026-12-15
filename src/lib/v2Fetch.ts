import { ApiHttpError, assertFrontendApiReady, getStoredToken, resolveApiUrl } from './api.ts';
import { currentStaffToken, isStaffTokenErrorCode, reportStaffTokenRejected } from './staffSession.ts';

export interface StaffActorHeadersInput {
  staffId?: string | null;
  staffRole?: string | null;
}

export interface V2RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  token?: string | null;
  body?: unknown;
  idempotencyPrefix?: string;
  extraHeaders?: Record<string, string>;
  staffHeaders?: StaffActorHeadersInput;
  timeoutMs?: number;
}

export function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

let lastUnauthorizedDispatchMs = 0;

function notifyUnauthorizedIfBrowser(message: string, code?: string): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastUnauthorizedDispatchMs < 2500) return;
  lastUnauthorizedDispatchMs = now;
  try {
    window.dispatchEvent(
      new CustomEvent('maze:unauthorized', { detail: { message, code } })
    );
  } catch {
    // Ignore CustomEvent failures in constrained environments
  }
}

function friendlyFallbackForStatus(status: number): string {
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'You do not have permission to perform this action.';
  if (status === 404) return 'Requested record or endpoint was not found.';
  if (status === 408) return 'The request timed out. Please retry.';
  if (status === 429) return 'Too many requests at once. Please wait a moment and retry.';
  if (status >= 500) return 'Server temporarily unavailable. Please try again in a moment.';
  return `Request could not be completed (${status}).`;
}

export function extractV2ErrorDetails(
  parsed: Record<string, unknown>,
  status: number
): { message: string; code?: string; retryAfter?: number } {
  const errObj =
    parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)
      ? (parsed.error as { code?: unknown; message?: unknown })
      : null;

  const rawCode =
    typeof errObj?.code === 'string' && errObj.code.trim()
      ? errObj.code.trim()
      : typeof parsed.code === 'string' && parsed.code.trim()
        ? parsed.code.trim()
        : undefined;

  const rawMessage =
    (typeof errObj?.message === 'string' && errObj.message.trim() ? errObj.message.trim() : '') ||
    (typeof parsed.error === 'string' && parsed.error.trim() ? parsed.error.trim() : '') ||
    (typeof parsed.message === 'string' && parsed.message.trim() ? parsed.message.trim() : '');

  const retryAfter =
    typeof parsed.retryAfter === 'number'
      ? parsed.retryAfter
      : typeof parsed.retry_after === 'number'
        ? parsed.retry_after
        : undefined;

  const message =
    status === 401
      ? rawMessage && rawMessage !== 'Request failed (401)'
        ? rawMessage
        : friendlyFallbackForStatus(401)
      : rawMessage || friendlyFallbackForStatus(status);

  return { message, code: rawCode, retryAfter };
}

function isTransientStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function v2Request<T>(opts: V2RequestOptions): Promise<T> {
  const {
    method,
    path,
    token,
    body,
    idempotencyPrefix = 'v2',
    extraHeaders,
    staffHeaders,
    timeoutMs = 20_000,
  } = opts;

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
  };

  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (effectiveToken) {
    const staffTok = currentStaffToken();
    if (staffTok) headers['x-staff-token'] = staffTok;
  }
  if (staffHeaders?.staffId) {
    headers['x-staff-id'] = staffHeaders.staffId;
  }
  if (staffHeaders?.staffRole) {
    headers['x-staff-role'] = staffHeaders.staffRole;
  }

  const isMutating =
    method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  if (isMutating && !headers['Idempotency-Key']) {
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
  }

  assertFrontendApiReady();
  const url = resolveApiUrl(path);
  const serializedBody =
    method === 'POST' || method === 'PUT' || method === 'PATCH'
      ? JSON.stringify(body ?? {})
      : undefined;

  // Retry idempotent GET requests once on transient connection drops or 502/503/504
  const maxAttempts = method === 'GET' ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && timeoutMs > 0
        ? setTimeout(() => {
            controller.abort();
          }, timeoutMs)
        : null;

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        body: serializedBody,
        signal: controller?.signal,
      });
    } catch (err) {
      if (timer) clearTimeout(timer);
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || err.message.includes('aborted'));
      if (attempt < maxAttempts) {
        await sleep(350);
        continue;
      }
      throw new ApiHttpError(
        0,
        isAbort
          ? 'Request timed out — please check your internet connection and retry.'
          : 'Unable to reach server — please check your internet connection and retry.',
        isAbort ? 'TIMEOUT' : 'NETWORK_ERROR'
      );
    }

    if (timer) clearTimeout(timer);

    if (!res.ok && isTransientStatus(res.status) && attempt < maxAttempts) {
      await sleep(350);
      continue;
    }

    let text = '';
    try {
      text = await res.text();
    } catch {
      if (attempt < maxAttempts) {
        await sleep(350);
        continue;
      }
      throw new ApiHttpError(
        res.status || 0,
        'Connection interrupted while reading server response. Please retry.',
        'NETWORK_READ_ERROR'
      );
    }

    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        const jsonVal = JSON.parse(text) as unknown;
        if (jsonVal && typeof jsonVal === 'object' && !Array.isArray(jsonVal)) {
          parsed = jsonVal as Record<string, unknown>;
        } else {
          parsed = { data: jsonVal };
        }
      } catch {
        parsed = {};
      }
    }

    if (!res.ok) {
      const { message, code, retryAfter } = extractV2ErrorDetails(parsed, res.status);
      if (res.status === 401 && isStaffTokenErrorCode(code)) {
        reportStaffTokenRejected(message);
      } else if (res.status === 401) {
        notifyUnauthorizedIfBrowser(message, code);
      }
      throw new ApiHttpError(res.status, message, code, retryAfter);
    }

    return parsed as unknown as T;
  }

  throw new ApiHttpError(
    0,
    'Unable to reach server — please check your internet connection and retry.',
    'NETWORK_ERROR'
  );
}
