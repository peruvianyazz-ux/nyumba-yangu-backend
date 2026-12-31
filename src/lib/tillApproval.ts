// When the server says a supervisor has to approve, ask for it on this screen and send the request once more.
export type ApprovalNeed = {
  action: 'line_void' | 'credit_note' | 'cash_drop' | 'price_override';
  amountMinor: number;
  terminalId: string;
  token: string | null;
  branchId?: string;
};

type Prompter = (need: ApprovalNeed) => Promise<string | null>;
let prompter: Prompter | null = null;

export function setApprovalPrompter(next: Prompter | null): void {
  prompter = next;
}

let memoryId = '';
/** A random id for this till, kept in the browser so an approval cannot be used on another one. */
export function terminalId(): string {
  try {
    const stored = window.localStorage.getItem('maze-terminal-id');
    if (stored) return stored;
  } catch { /* storage blocked: keep one for this visit */ }
  memoryId ||= `till_${crypto.randomUUID()}`;
  try { window.localStorage.setItem('maze-terminal-id', memoryId); } catch { /* as above */ }
  return memoryId;
}

type Refusal = { status?: number; code?: string; data?: Record<string, unknown> };

export async function sendWithApproval<P extends object, T>(
  token: string | null,
  payload: P,
  send: (body: P & { terminal_id: string; approval_grant_id?: string }) => Promise<T>
): Promise<T> {
  const body = { ...payload, terminal_id: terminalId() };
  try {
    return await send(body);
  } catch (err) {
    const { status, code, data } = err as Refusal;
    // Only the till refusal (403 with an amount). Governance approval rules answer differently.
    if (status !== 403 || code !== 'APPROVAL_REQUIRED' || typeof data?.amount_minor !== 'number' || !prompter) throw err;
    const grantId = await prompter({
      action: data.action as ApprovalNeed['action'],
      amountMinor: data.amount_minor,
      terminalId: body.terminal_id,
      token,
      branchId: (payload as { branch_id?: string }).branch_id,
    });
    if (!grantId) throw err;
    return send({ ...body, approval_grant_id: grantId });
  }
}
