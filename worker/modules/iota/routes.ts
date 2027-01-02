import type { Env } from '../../index.ts';
import type { ModuleRouter, RouteContext, WorkerModule } from '../registry.ts';
import {
  GuardError,
  errorResponse,
  jsonResponse,
  requireSessionIdentity,
} from '../_shared/guards.ts';
import {
  createIotaProvider,
  resolveConfiguredProviderMeta,
  IotaProviderError,
  type IotaToolCall,
  type IotaToolResult,
} from './provider.ts';
import {
  buildFollowUpSuggestions,
  buildSystemPromptForUser,
  checkActionAuthorization,
  executeConfirmedAction,
  getCapabilitiesForUser,
  getToolsForExperience,
  type IotaActionProposal,
  type IotaExperience,
  type IotaUserContext,
} from './tools.ts';

interface ThreadRow {
  id: string;
  experience: IotaExperience;
  tenant_id: string;
  user_id: string;
  title: string;
  provider: string;
  model: string;
  last_interaction_id: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: string;
  thread_id: string;
  tenant_id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls_json: string | null;
  pending_actions_json: string | null;
  provider_interaction_id: string | null;
  created_at: string;
}

interface ActionRow {
  id: string;
  thread_id: string;
  experience: IotaExperience;
  tenant_id: string;
  user_id: string;
  action_type: string;
  title: string;
  summary: string;
  payload_json: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'executed' | 'failed';
  result_json: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

function parseExperience(raw: string | null | undefined, isAdmin: boolean): IotaExperience {
  const norm = String(raw || '').trim().toLowerCase();
  if (norm === 'platform_admin' || norm === 'admin') {
    if (!isAdmin) {
      throw new GuardError(403, 'FORBIDDEN', 'Platform admin experience requires administrator privileges.');
    }
    return 'platform_admin';
  }
  if (norm === 'business' || norm === 'vendor') return 'business';
  return 'household';
}

function resolveTenantIdForExperience(
  session: { uid: string; vendor_profile: string | null; is_platform_admin: boolean },
  experience: IotaExperience
): string {
  if (experience === 'platform_admin') return 'platform';
  if (experience === 'business') {
    return session.vendor_profile || session.uid;
  }
  return session.uid;
}

async function resolveIotaUserContext(
  request: Request,
  env: Env,
  experienceHeader?: string | null
): Promise<IotaUserContext> {
  const session = await requireSessionIdentity(request, env);
  const experience = parseExperience(experienceHeader, session.is_platform_admin);
  const tenantId = resolveTenantIdForExperience(session, experience);

  return {
    uid: session.uid,
    username: session.username,
    isAdmin: session.is_platform_admin,
    role: session.role,
    experience,
    tenantId,
    businessId: experience === 'business' ? tenantId : undefined,
  };
}

function mapActionRow(r: ActionRow): IotaActionProposal {
  return {
    id: r.id,
    threadId: r.thread_id,
    experience: r.experience,
    tenantId: r.tenant_id,
    userId: r.user_id,
    actionType: r.action_type,
    title: r.title,
    summary: r.summary,
    payload: JSON.parse(r.payload_json || '{}'),
    status: r.status,
    result: r.result_json ? JSON.parse(r.result_json) : undefined,
    createdAt: r.created_at,
    decidedAt: r.decided_at ?? undefined,
    decidedBy: r.decided_by ?? undefined,
  };
}

async function runIotaChatTurn(options: {
  env: Env;
  user: IotaUserContext;
  threadId?: string;
  inputMessage: string;
  onStatus?: (stage: string, label: string) => void;
  onToolCall?: (tc: IotaToolCall) => void;
}): Promise<{
  threadId: string;
  assistantMsgId: string;
  assistantText: string;
  toolCalls: IotaToolCall[];
  pendingProposals: IotaActionProposal[];
  followUpSuggestions: string[];
  createdAt: string;
}> {
  const { env, user, inputMessage, onStatus, onToolCall } = options;
  const now = new Date().toISOString();
  let threadId = options.threadId?.trim();
  let thread: ThreadRow | null = null;

  const providerMeta = resolveConfiguredProviderMeta(env);
  const provider = createIotaProvider(env);

  if (threadId) {
    thread = await env.DB.prepare(
      `SELECT id, experience, tenant_id, user_id, title, provider, model, last_interaction_id, created_at, updated_at
       FROM iota_threads
       WHERE id = ? AND tenant_id = ? AND user_id = ?`
    ).bind(threadId, user.tenantId, user.uid).first<ThreadRow>();
  }

  if (!thread) {
    threadId = crypto.randomUUID();
    const shortTitle = inputMessage.length > 44 ? `${inputMessage.slice(0, 41)}...` : inputMessage;
    await env.DB.prepare(
      `INSERT INTO iota_threads (
        id, experience, tenant_id, user_id, title, provider, model, last_interaction_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).bind(
      threadId,
      user.experience,
      user.tenantId,
      user.uid,
      shortTitle,
      providerMeta.provider,
      providerMeta.model,
      now,
      now
    ).run();
  }

  const userMsgId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO iota_messages (
      id, thread_id, tenant_id, role, content, tool_calls_json, pending_actions_json, provider_interaction_id, created_at
    ) VALUES (?, ?, ?, 'user', ?, NULL, NULL, NULL, ?)`
  ).bind(userMsgId, threadId, user.tenantId, inputMessage, now).run();

  const tools = getToolsForExperience(user.experience);
  const toolDefs = tools.map((t) => t.definition);
  const systemInstruction = buildSystemPromptForUser(user);

  onStatus?.('thinking', 'Thinking & checking your permissions...');
  const turn1 = await provider.generateTurn({
    model: providerMeta.model,
    systemInstruction,
    input: inputMessage,
    previousInteractionId: thread?.last_interaction_id,
    tools: toolDefs,
  });

  let finalResponse = turn1;
  let lastInteractionId = turn1.interactionId;
  const pendingProposals: IotaActionProposal[] = [];

  if (turn1.toolCalls.length > 0) {
    const toolResults: IotaToolResult[] = [];
    for (const tc of turn1.toolCalls) {
      onToolCall?.(tc);
      onStatus?.('tool', `Running ${tc.name.replace(/_/g, ' ')}...`);
      const handler = tools.find((t) => t.definition.name === tc.name);
      let resultData: unknown;
      if (!handler) {
        resultData = { error: 'TOOL_NOT_FOUND', name: tc.name };
      } else {
        try {
          resultData = await handler.execute(tc.arguments, {
            env,
            user,
            threadId: threadId!,
          });
        } catch (execErr: unknown) {
          resultData = {
            error: 'TOOL_EXECUTION_FAILED',
            message: execErr instanceof Error ? execErr.message : 'Unknown error',
          };
        }
      }
      toolResults.push({
        callId: tc.callId,
        name: tc.name,
        result: resultData,
      });
    }

    onStatus?.('composing', 'Composing your answer...');
    const turn2 = await provider.generateTurn({
      model: providerMeta.model,
      systemInstruction,
      input: toolResults,
      previousInteractionId: lastInteractionId,
      tools: toolDefs,
    });

    finalResponse = turn2;
    if (turn2.interactionId) {
      lastInteractionId = turn2.interactionId;
    }
  } else {
    onStatus?.('composing', 'Composing your answer...');
  }

  const recentProposals = await env.DB.prepare(
    `SELECT id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, result_json, created_at, decided_at, decided_by
     FROM iota_action_proposals
     WHERE thread_id = ? AND tenant_id = ? AND status = 'pending'
     ORDER BY created_at DESC LIMIT 5`
  ).bind(threadId, user.tenantId).all<ActionRow>();

  if (recentProposals.results && recentProposals.results.length > 0) {
    for (const r of recentProposals.results) {
      pendingProposals.push(mapActionRow(r));
    }
  }

  const assistantMsgId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const assistantText = finalResponse.text || (
    turn1.toolCalls.length > 0
      ? 'I prepared the requested information and actions for your review.'
      : 'I could not generate a response. Please try rephrasing.'
  );

  await env.DB.prepare(
    `INSERT INTO iota_messages (
      id, thread_id, tenant_id, role, content, tool_calls_json, pending_actions_json, provider_interaction_id, created_at
    ) VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, ?)`
  ).bind(
    assistantMsgId,
    threadId,
    user.tenantId,
    assistantText,
    turn1.toolCalls.length > 0 ? JSON.stringify(turn1.toolCalls) : null,
    pendingProposals.length > 0 ? JSON.stringify(pendingProposals) : null,
    lastInteractionId,
    createdAt
  ).run();

  await env.DB.prepare(
    `UPDATE iota_threads
     SET last_interaction_id = ?, updated_at = ?
     WHERE id = ? AND tenant_id = ?`
  ).bind(lastInteractionId, createdAt, threadId, user.tenantId).run();

  const followUpSuggestions = buildFollowUpSuggestions(
    user.experience,
    user,
    turn1.toolCalls.map((t) => t.name),
    pendingProposals.length
  );

  return {
    threadId: threadId!,
    assistantMsgId,
    assistantText,
    toolCalls: turn1.toolCalls,
    pendingProposals,
    followUpSuggestions,
    createdAt,
  };
}

function splitIntoStreamChunks(text: string): string[] {
  if (!text) return [];
  const words = text.split(/(\s+)/);
  const chunks: string[] = [];
  let buf = '';
  for (const part of words) {
    buf += part;
    if (buf.length >= 16 || part.includes('\n')) {
      chunks.push(buf);
      buf = '';
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

export const iotaModule: WorkerModule = {
  name: 'iota',
  register(router: ModuleRouter) {
    // GET /api/v2/iota/status
    router.get('/api/v2/iota/status', async ({ request, env }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );
      const meta = resolveConfiguredProviderMeta(env);
      const capabilities = getCapabilitiesForUser(user);
      return jsonResponse({
        ok: true,
        iota: {
          name: 'Iota',
          version: '1.1.0',
          provider: meta.provider,
          model: meta.model,
          configured: meta.configured,
          experience: user.experience,
          tenantId: user.tenantId,
          role: user.role,
          capabilities,
        },
      });
    });

    // GET /api/v2/iota/threads
    router.get('/api/v2/iota/threads', async ({ request, env }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );
      const stmt = env.DB.prepare(
        `SELECT id, experience, tenant_id, user_id, title, provider, model, last_interaction_id, created_at, updated_at
         FROM iota_threads
         WHERE experience = ? AND tenant_id = ? AND user_id = ?
         ORDER BY updated_at DESC LIMIT 25`
      ).bind(user.experience, user.tenantId, user.uid);

      const { results } = await stmt.all<ThreadRow>();
      return jsonResponse({
        threads: results ?? [],
      });
    });

    // GET /api/v2/iota/threads/:id
    router.get('/api/v2/iota/threads/:id', async ({ request, env, params }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );
      const threadId = params.id;
      const thread = await env.DB.prepare(
        `SELECT id, experience, tenant_id, user_id, title, provider, model, last_interaction_id, created_at, updated_at
         FROM iota_threads
         WHERE id = ? AND tenant_id = ? AND user_id = ?`
      ).bind(threadId, user.tenantId, user.uid).first<ThreadRow>();

      if (!thread) {
        return errorResponse(404, 'THREAD_NOT_FOUND', 'Conversation thread not found.');
      }

      const msgStmt = env.DB.prepare(
        `SELECT id, thread_id, tenant_id, role, content, tool_calls_json, pending_actions_json, provider_interaction_id, created_at
         FROM iota_messages
         WHERE thread_id = ? AND tenant_id = ?
         ORDER BY created_at ASC`
      ).bind(threadId, user.tenantId);
      const { results: rawMessages } = await msgStmt.all<MessageRow>();

      const actionsStmt = env.DB.prepare(
        `SELECT id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, result_json, created_at, decided_at, decided_by
         FROM iota_action_proposals
         WHERE thread_id = ? AND tenant_id = ?
         ORDER BY created_at ASC`
      ).bind(threadId, user.tenantId);
      const { results: rawActions } = await actionsStmt.all<ActionRow>();

      const messages = (rawMessages ?? []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolCalls: m.tool_calls_json ? JSON.parse(m.tool_calls_json) : undefined,
        pendingActions: m.pending_actions_json ? JSON.parse(m.pending_actions_json) : undefined,
        createdAt: m.created_at,
      }));

      const actions: IotaActionProposal[] = (rawActions ?? []).map(mapActionRow);

      return jsonResponse({
        thread,
        messages,
        actions,
      });
    });

    // POST /api/v2/iota/chat (non-streaming JSON endpoint)
    router.post('/api/v2/iota/chat', async ({ request, env }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );

      let body: { threadId?: string; message?: string };
      try {
        body = (await request.json()) as { threadId?: string; message?: string };
      } catch {
        return errorResponse(400, 'INVALID_BODY', 'Invalid JSON body.');
      }

      const inputMessage = String(body?.message || '').trim();
      if (!inputMessage) {
        return errorResponse(400, 'MESSAGE_REQUIRED', 'Message text cannot be empty.');
      }

      try {
        const result = await runIotaChatTurn({
          env,
          user,
          threadId: body.threadId,
          inputMessage,
        });

        return jsonResponse({
          threadId: result.threadId,
          message: {
            id: result.assistantMsgId,
            role: 'assistant',
            content: result.assistantText,
            toolCalls: result.toolCalls.length > 0 ? result.toolCalls : undefined,
            pendingActions: result.pendingProposals.length > 0 ? result.pendingProposals : undefined,
            followUpSuggestions: result.followUpSuggestions,
            createdAt: result.createdAt,
          },
        });
      } catch (err: unknown) {
        if (err instanceof IotaProviderError) {
          return errorResponse(err.status, err.code, err.message);
        }
        console.error('[iota/chat]', err);
        return errorResponse(500, 'IOTA_CHAT_ERROR', 'Failed to process AI chat turn.');
      }
    });

    // POST /api/v2/iota/chat/stream (live SSE progressive answering)
    router.post('/api/v2/iota/chat/stream', async ({ request, env }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );

      let body: { threadId?: string; message?: string };
      try {
        body = (await request.json()) as { threadId?: string; message?: string };
      } catch {
        return errorResponse(400, 'INVALID_BODY', 'Invalid JSON body.');
      }

      const inputMessage = String(body?.message || '').trim();
      if (!inputMessage) {
        return errorResponse(400, 'MESSAGE_REQUIRED', 'Message text cannot be empty.');
      }

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (event: string, data: unknown) => {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          };

          try {
            const result = await runIotaChatTurn({
              env,
              user,
              threadId: body.threadId,
              inputMessage,
              onStatus: (stage, label) => send('status', { stage, label }),
              onToolCall: (tc) => send('tool_call', tc),
            });

            send('meta', {
              threadId: result.threadId,
              messageId: result.assistantMsgId,
            });

            const chunks = splitIntoStreamChunks(result.assistantText);
            for (const delta of chunks) {
              send('token', { delta });
              await new Promise((resolve) => setTimeout(resolve, 18));
            }

            if (result.pendingProposals.length > 0) {
              send('actions', { pendingActions: result.pendingProposals });
            }

            send('done', {
              threadId: result.threadId,
              message: {
                id: result.assistantMsgId,
                role: 'assistant',
                content: result.assistantText,
                toolCalls: result.toolCalls.length > 0 ? result.toolCalls : undefined,
                pendingActions: result.pendingProposals.length > 0 ? result.pendingProposals : undefined,
                followUpSuggestions: result.followUpSuggestions,
                createdAt: result.createdAt,
              },
            });
          } catch (err: unknown) {
            const message = err instanceof IotaProviderError
              ? err.message
              : 'Failed to process AI chat turn.';
            const code = err instanceof IotaProviderError ? err.code : 'IOTA_CHAT_ERROR';
            send('error', { code, message });
          } finally {
            controller.close();
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      });
    });

    // POST /api/v2/iota/actions/:id/confirm (permission-checked + real execution)
    router.post('/api/v2/iota/actions/:id/confirm', async ({ request, env, params }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );
      const actionId = params.id;
      const proposal = await env.DB.prepare(
        `SELECT id, thread_id, experience, tenant_id, user_id, action_type, title, summary, payload_json, status, created_at
         FROM iota_action_proposals
         WHERE id = ? AND tenant_id = ?`
      ).bind(actionId, user.tenantId).first<ActionRow>();

      if (!proposal) {
        return errorResponse(404, 'ACTION_NOT_FOUND', 'Action proposal not found.');
      }

      if (proposal.status !== 'pending') {
        return errorResponse(400, 'ACTION_ALREADY_DECIDED', `Action is already ${proposal.status}.`);
      }

      // Re-verify the confirming user's permission before executing (fail closed)
      const authz = checkActionAuthorization(user, proposal.action_type);
      if (!authz.allowed) {
        return errorResponse(
          403,
          'FORBIDDEN',
          authz.reason || 'You do not have permission to confirm and execute this action.'
        );
      }

      const now = new Date().toISOString();
      try {
        const executionResult = await executeConfirmedAction(env, user, proposal);
        await env.DB.prepare(
          `UPDATE iota_action_proposals
           SET status = 'executed', result_json = ?, decided_at = ?, decided_by = ?
           WHERE id = ? AND tenant_id = ?`
        ).bind(JSON.stringify(executionResult), now, user.uid, actionId, user.tenantId).run();

        return jsonResponse({
          actionId,
          status: 'executed',
          result: executionResult,
        });
      } catch (err: unknown) {
        const errPayload = {
          executed: false,
          error: err instanceof Error ? err.message : 'Action execution failed.',
          at: now,
        };
        await env.DB.prepare(
          `UPDATE iota_action_proposals
           SET status = 'failed', result_json = ?, decided_at = ?, decided_by = ?
           WHERE id = ? AND tenant_id = ?`
        ).bind(JSON.stringify(errPayload), now, user.uid, actionId, user.tenantId).run();

        return errorResponse(500, 'ACTION_EXECUTION_FAILED', errPayload.error);
      }
    });

    // POST /api/v2/iota/actions/:id/reject
    router.post('/api/v2/iota/actions/:id/reject', async ({ request, env, params }: RouteContext) => {
      const user = await resolveIotaUserContext(
        request,
        env,
        request.headers.get('x-iota-experience')
      );
      const actionId = params.id;
      const proposal = await env.DB.prepare(
        `SELECT id, thread_id, experience, tenant_id, user_id, status
         FROM iota_action_proposals
         WHERE id = ? AND tenant_id = ?`
      ).bind(actionId, user.tenantId).first<ActionRow>();

      if (!proposal) {
        return errorResponse(404, 'ACTION_NOT_FOUND', 'Action proposal not found.');
      }

      if (proposal.status !== 'pending') {
        return errorResponse(400, 'ACTION_ALREADY_DECIDED', `Action is already ${proposal.status}.`);
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE iota_action_proposals
         SET status = 'rejected', decided_at = ?, decided_by = ?
         WHERE id = ? AND tenant_id = ?`
      ).bind(now, user.uid, actionId, user.tenantId).run();

      return jsonResponse({
        actionId,
        status: 'rejected',
      });
    });
  },
};
