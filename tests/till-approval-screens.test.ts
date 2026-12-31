import assert from 'node:assert/strict';
import test from 'node:test';
import { sendWithApproval, setApprovalPrompter } from '../src/lib/tillApproval.ts';

const refusal = () => Object.assign(new Error('needs approval'), {
  status: 403, code: 'APPROVAL_REQUIRED', data: { action: 'cash_drop', amount_minor: 50_000 },
});

test('a refused till request is approved and sent once more with the grant', async () => {
  const sent: Record<string, unknown>[] = [];
  let asked = 0;
  setApprovalPrompter(async (need) => { asked += 1; assert.equal(need.amountMinor, 50_000); return 'apg_1'; });
  const result = await sendWithApproval(null, { amount_kes: 500 }, async (body) => {
    sent.push(body);
    if (!body.approval_grant_id) throw refusal();
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(asked, 1);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].approval_grant_id, 'apg_1');
  assert.equal(sent[1].terminal_id, sent[0].terminal_id);
});

test('cancelling, or a governance approval rule, sends nothing more', async () => {
  let calls = 0;
  setApprovalPrompter(async () => null);
  await assert.rejects(sendWithApproval(null, {}, async () => { calls += 1; throw refusal(); }));
  setApprovalPrompter(async () => 'apg_1');
  const governance = Object.assign(new Error('rule'), { status: 409, code: 'APPROVAL_REQUIRED' });
  await assert.rejects(sendWithApproval(null, {}, async () => { calls += 1; throw governance; }));
  assert.equal(calls, 2);
  setApprovalPrompter(null);
});
