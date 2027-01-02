/**
 * One turn of the assistant: model, tools, model again, within the account's budget. Everything
 * here works through the AiProvider interface.
 */
import type { Env } from '../../index.ts';
import { allowed } from './access.ts';
import { estimateTokens, type readBudget } from './budget.ts';
import { writeEvents, type IotaEvent } from './log.ts';
import { AiProviderError, type AiRequest, type AiResult, type AiUsage } from './provider.ts';
import type { ActiveProvider } from './providers.ts';
import type { Tool, ToolContext } from './tools.ts';

const MAX_TOOL_ROUNDS = 4;
/** Longer tool results are cut off: every character of one is paid for again on the next call. */
const MAX_RESULT_CHARS = 12_000;

export interface Turn {
  env: Env;
  active: ActiveProvider;
  ctx: ToolContext;
  tools: Tool[];
  request: AiRequest;
  budget: Awaited<ReturnType<typeof readBudget>>;
  log: { id: string; uid: string; mode: string };
}

function capped(result: unknown): unknown {
  const json = JSON.stringify(result ?? null);
  return json.length <= MAX_RESULT_CHARS ? result : { truncated: true, partial: json.slice(0, MAX_RESULT_CHARS) };
}

export async function runAssistant(turn: Turn, onText?: (piece: string) => void): Promise<string> {
  const { env, active, ctx, tools, budget } = turn;
  const session = active.provider.start(turn.request);
  const events: IotaEvent[] = [];
  let sent = estimateTokens(turn.request);

  const modelTurn = async (results?: AiResult[]) => {
    const started = Date.now();
    const event: IotaEvent = { kind: 'model', name: active.model, ok: false, latency_ms: 0 };
    events.push(event);
    if (results) sent += estimateTokens(results);
    let written = '';
    let usage: AiUsage | undefined;
    // A request the provider turned away for being too frequent costs nothing.
    let billable = true;
    try {
      const reply = await session.next(
        results,
        onText &&
          ((piece) => {
            written += piece;
            onText(piece);
          })
      );
      usage = reply.usage || { input: sent, output: estimateTokens([reply.text, reply.calls]), thought: 0 };
      Object.assign(event, { name: reply.model || active.model, ok: true, usage: reply.usage });
      return reply;
    } catch (err) {
      billable = !(err instanceof AiProviderError && err.status === 429);
      event.error = err instanceof AiProviderError ? (err.diagnosticCode || `http_${err.status}`) : 'failed';
      throw err;
    } finally {
      event.latency_ms = Date.now() - started;
      if (billable) await budget.charge(usage || { input: sent, output: estimateTokens(written), thought: 0 }, active.price);
    }
  };

  const runTool = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    const tool = tools.find((candidate) => candidate.name === name);
    const started = Date.now();
    // A name the model made up is not recorded as given.
    const event: IotaEvent = { kind: 'tool', name: tool?.name || 'unknown', ok: false, latency_ms: 0 };
    events.push(event);
    try {
      // Checked again at the moment of use, not only when the tools were listed.
      if (!tool || !allowed(tool, ctx)) {
        event.error = 'not_available';
        return { error: 'That tool is not available.' };
      }
      const result = await tool.run(ctx, args);
      event.ok = !(result && typeof result === 'object' && 'error' in result);
      if (!event.ok) event.error = 'refused';
      return result;
    } catch (err) {
      event.error = err instanceof Error ? err.name : 'failed';
      console.warn(`[iota] tool ${event.name} failed: ${event.error}`);
      return { error: 'That information could not be read.' };
    } finally {
      event.latency_ms = Date.now() - started;
    }
  };

  try {
    let reply = await modelTurn();
    for (let round = 0; reply.calls.length && round < MAX_TOOL_ROUNDS; round += 1) {
      if (budget.refusal()) return reply.text.trim() || 'That used up the Iota allowance before I could finish.';
      const results: AiResult[] = [];
      for (const call of reply.calls) {
        results.push({ id: call.id, name: call.name, result: capped(await runTool(call.name, call.args)) });
      }
      reply = await modelTurn(results);
    }
    return reply.text.trim().slice(0, 8000);
  } finally {
    await writeEvents(env.DB, turn.log, events);
  }
}
