import assert from 'node:assert/strict';
import test from 'node:test';
import { geminiProvider, DEFAULT_GEMINI_MODEL } from '../worker/modules/iota/gemini.ts';
import { AiProviderError } from '../worker/modules/iota/provider.ts';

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
