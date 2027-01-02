import assert from 'node:assert/strict';
import test from 'node:test';
import { geminiProvider, DEFAULT_GEMINI_MODEL } from '../worker/modules/iota/gemini.ts';
import { AiProviderError } from '../worker/modules/iota/provider.ts';
import { geminiFallbackProvider, parseFallbackModels } from '../worker/modules/iota/providers.ts';

test('Iota fallback configuration defaults only when unset and accepts an empty disable value', () => {
  assert.deepEqual(parseFallbackModels(undefined, 'gemini-3.8-flash'), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.deepEqual(parseFallbackModels('', 'gemini-3.8-flash'), []);
  assert.deepEqual(parseFallbackModels(' gemini-3.5-flash-lite, gemini-3.5-flash-lite,gemini-3.8-flash,gemini-3.1-flash-lite', 'gemini-3.8-flash'), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
});

test('Iota falls back through low-cost Gemini models after primary 503 exhaustion', async () => {
  const attempted: string[] = [];
  const provider = geminiFallbackProvider(
    'secret',
    'gemini-3.8-flash',
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
    async (_url, init) => {
      const model = JSON.parse(String(init?.body)).model as string;
      attempted.push(model);
      if (model === 'gemini-3.8-flash') {
        return Response.json({ error: { status: 'SERVICE_UNAVAILABLE' } }, { status: 503 });
      }
      if (model === 'gemini-3.5-flash-lite') {
        return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Fallback answer.' }] }] });
      }
      throw new Error('Should not reach the third model');
    },
    async () => undefined
  );
  const result = await provider.start(request).next();
  assert.equal(result.text, 'Fallback answer.');
  assert.equal(result.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(attempted, [
    'gemini-3.8-flash',
    'gemini-3.8-flash',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
  ]);
});

test('Iota does not fall back on non-transient provider errors', async () => {
  const attempted: string[] = [];
  const provider = geminiFallbackProvider(
    'secret',
    'gemini-3.8-flash',
    ['gemini-3.5-flash-lite'],
    async (_url, init) => {
      attempted.push(JSON.parse(String(init?.body)).model as string);
      return Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 });
    },
    async () => undefined
  );
  await assert.rejects(provider.start(request).next(), (error: unknown) => {
    assert.ok(error instanceof AiProviderError);
    assert.equal(error.status, 400);
    return true;
  });
  assert.deepEqual(attempted, ['gemini-3.8-flash']);
});

test('Iota does not replay a failed SSE stream into a fallback model', async () => {
  const attempted: string[] = [];
  const provider = geminiFallbackProvider(
    'secret',
    'gemini-3.8-flash',
    ['gemini-3.5-flash-lite'],
    async (_url, init) => {
      attempted.push(JSON.parse(String(init?.body)).model as string);
      const body = 'data: {"event_type":"error","error":{"status":"SERVICE_UNAVAILABLE"}}\n\n';
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
    async () => undefined
  );
  await assert.rejects(provider.start(request).next(undefined, () => undefined));
  assert.deepEqual(attempted, ['gemini-3.8-flash']);
});


const request = {
  system: 'You are Iota.',
  history: [],
  message: 'Hello',
  tools: [],
};

test('Gemini provider uses the Interactions API with the AI Studio key header and default model', async () => {
  let captured: RequestInit | undefined;
  const provider = geminiProvider('never-log-this-key', DEFAULT_GEMINI_MODEL, async (_url, init) => {
    captured = init;
    return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Hello back.' }] }] });
  });
  const result = await provider.start(request).next();
  assert.equal(result.text, 'Hello back.');
  assert.equal(new Headers(captured?.headers).get('x-goog-api-key'), 'never-log-this-key');
  assert.equal(JSON.parse(String(captured?.body)).model, 'gemini-3.8-flash');
  assert.equal(JSON.parse(String(captured?.body)).store, false);
});

test('Gemini retries transient 503 responses with bounded backoff and succeeds', async () => {
  let calls = 0;
  const delays: number[] = [];
  const provider = geminiProvider(
    'secret',
    DEFAULT_GEMINI_MODEL,
    async () => {
      calls += 1;
      if (calls < 3) return Response.json({ error: { status: 'SERVICE_UNAVAILABLE' } }, { status: 503 });
      return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Recovered.' }] }] });
    },
    async (ms) => { delays.push(ms); }
  );
  const result = await provider.start(request).next();
  assert.equal(result.text, 'Recovered.');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [250, 750]);
});

test('Gemini honours a bounded Retry-After header for transient failures', async () => {
  let calls = 0;
  const delays: number[] = [];
  const provider = geminiProvider(
    'secret',
    DEFAULT_GEMINI_MODEL,
    async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('temporarily unavailable', { status: 503, headers: { 'retry-after': '0.5' } });
      }
      return Response.json({ steps: [] });
    },
    async (ms) => { delays.push(ms); }
  );
  await provider.start(request).next();
  assert.equal(calls, 2);
  assert.deepEqual(delays, [500]);
});

test('Gemini stops after three transient failures and preserves the sanitized provider code', async () => {
  let calls = 0;
  const provider = geminiProvider(
    'secret',
    DEFAULT_GEMINI_MODEL,
    async () => {
      calls += 1;
      return Response.json({ error: { status: 'SERVICE_UNAVAILABLE', message: 'private prompt content' } }, { status: 503 });
    },
    async () => undefined
  );
  await assert.rejects(
    provider.start(request).next(),
    (error: unknown) => {
      assert.ok(error instanceof AiProviderError);
      assert.equal(error.status, 503);
      assert.equal(error.diagnosticCode, 'SERVICE_UNAVAILABLE');
      assert.equal(error.message, 'The model request failed.');
      assert.doesNotMatch(JSON.stringify(error), /private prompt content|secret/);
      return true;
    }
  );
  assert.equal(calls, 3);
});

test('Gemini does not retry non-transient HTTP failures', async () => {
  let calls = 0;
  const provider = geminiProvider('secret', DEFAULT_GEMINI_MODEL, async () => {
    calls += 1;
    return Response.json({ error: { status: 'INVALID_ARGUMENT' } }, { status: 400 });
  }, async () => undefined);
  await assert.rejects(provider.start(request).next(), (error: unknown) => {
    assert.ok(error instanceof AiProviderError);
    assert.equal(error.status, 400);
    assert.equal(error.diagnosticCode, 'INVALID_ARGUMENT');
    return true;
  });
  assert.equal(calls, 1);
});

test('Gemini HTTP failures expose only a sanitized provider code', async () => {
  const provider = geminiProvider('secret', DEFAULT_GEMINI_MODEL, async () =>
    Response.json({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'private prompt content' } }, { status: 400 })
  );
  await assert.rejects(
    provider.start(request).next(),
    (error: unknown) => {
      assert.ok(error instanceof AiProviderError);
      assert.equal(error.status, 400);
      assert.equal(error.diagnosticCode, 'INVALID_ARGUMENT');
      assert.equal(error.message, 'The model request failed.');
      assert.doesNotMatch(JSON.stringify(error), /private prompt content|secret/);
      return true;
    }
  );
});

test('Gemini failure logs include the model name without leaking secrets or bodies', async () => {
  const warnings: string[] = [];
  const realWarn = console.warn;
  console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
  try {
    const provider = geminiProvider(
      'never-log-this-key',
      'gemini-3.8-flash',
      async () => Response.json({ error: { status: 'SERVICE_UNAVAILABLE', message: 'private prompt content' } }, { status: 503 }),
      async () => undefined,
      1
    );
    await assert.rejects(provider.start(request).next());
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /model=gemini-3\.8-flash http_503 provider_SERVICE_UNAVAILABLE/);
    assert.doesNotMatch(warnings[0]!, /never-log-this-key|private prompt content/);
  } finally {
    console.warn = realWarn;
  }
});

test('Gemini retries a transient network error once before succeeding', async () => {
  let calls = 0;
  const provider = geminiProvider(
    'secret',
    DEFAULT_GEMINI_MODEL,
    async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('connection reset');
      return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'Recovered.' }] }] });
    },
    async () => undefined
  );
  const result = await provider.start(request).next();
  assert.equal(result.text, 'Recovered.');
  assert.equal(result.model, DEFAULT_GEMINI_MODEL);
  assert.equal(calls, 2);
});

test('Gemini streaming errors retain the provider code without retaining its message', async () => {
  const body = 'event: error\ndata: {"event_type":"error","error":{"code":"INVALID_ARGUMENT","message":"private prompt content"}}\n\n';
  const provider = geminiProvider('secret', DEFAULT_GEMINI_MODEL, async () =>
    new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  );
  await assert.rejects(
    provider.start(request).next(undefined, () => undefined),
    (error: unknown) => {
      assert.ok(error instanceof AiProviderError);
      assert.equal(error.status, 502);
      assert.equal(error.diagnosticCode, 'INVALID_ARGUMENT');
      assert.equal(error.message, 'The model request failed.');
      assert.doesNotMatch(JSON.stringify(error), /private prompt content|secret/);
      return true;
    }
  );
});
