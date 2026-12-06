export const GENESIS_AUDIT_HASH =
  '0000000000000000000000000000000000000000000000000000000000000000';

export interface AuditEventInput {
  business_id: string;
  branch_id: string;
  seq: number;
  event_type: string;
  entity_type: string;
  entity_id: string;
  actor_uid: string;
  actor_role?: string | null;
  payload_json: string;
  prev_hash: string;
  created_at: string;
}

export interface AuditEventRecord extends AuditEventInput {
  id: string;
  event_hash: string;
}

export interface BrokenAuditLink {
  seq: number;
  id: string;
  reason: 'SEQ_GAP' | 'PREV_HASH_MISMATCH' | 'EVENT_HASH_MISMATCH';
  expected_seq: number;
  expected_prev_hash: string;
  actual_prev_hash: string;
  expected_hash?: string;
  actual_hash: string;
}

export interface AuditChainVerifyResult {
  valid: boolean;
  checked_count: number;
  last_verified_seq: number;
  last_verified_hash: string;
  first_broken_link: BrokenAuditLink | null;
}

function sortJsonValue(val: unknown): unknown {
  if (Array.isArray(val)) {
    return val.map(sortJsonValue);
  }
  if (val && typeof val === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      const entry = (val as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = sortJsonValue(entry);
      }
    }
    return sorted;
  }
  return val;
}

export function canonicalAuditPayloadString(payload: unknown): string {
  if (typeof payload === 'string') {
    try {
      const parsed = JSON.parse(payload);
      return JSON.stringify(sortJsonValue(parsed));
    } catch {
      return JSON.stringify({ raw: payload });
    }
  }
  return JSON.stringify(sortJsonValue(payload ?? {}));
}

export async function sha256HexString(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildAuditHashPreimage(input: AuditEventInput): string {
  return [
    input.business_id,
    input.branch_id,
    String(input.seq),
    input.event_type,
    input.entity_type,
    input.entity_id,
    input.actor_uid,
    input.actor_role || '',
    input.payload_json,
    input.prev_hash,
    input.created_at,
  ].join('|');
}

export async function computeAuditEventHash(
  input: AuditEventInput
): Promise<string> {
  return sha256HexString(buildAuditHashPreimage(input));
}

export async function buildChainedAuditEvent(opts: {
  id: string;
  business_id: string;
  branch_id?: string;
  seq: number;
  event_type: string;
  entity_type: string;
  entity_id: string;
  actor_uid: string;
  actor_role?: string | null;
  payload: unknown;
  prev_hash?: string;
  created_at?: string;
}): Promise<AuditEventRecord> {
  const createdAt = opts.created_at || new Date().toISOString();
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const prevHash = opts.prev_hash || GENESIS_AUDIT_HASH;
  const payloadJson = canonicalAuditPayloadString(opts.payload);
  const base: AuditEventInput = {
    business_id: opts.business_id,
    branch_id: branchId,
    seq: opts.seq,
    event_type: opts.event_type,
    entity_type: opts.entity_type,
    entity_id: opts.entity_id,
    actor_uid: opts.actor_uid,
    actor_role: opts.actor_role ?? null,
    payload_json: payloadJson,
    prev_hash: prevHash,
    created_at: createdAt,
  };
  const eventHash = await computeAuditEventHash(base);
  return {
    id: opts.id,
    ...base,
    event_hash: eventHash,
  };
}

export async function verifyAuditEventChain(
  events: readonly AuditEventRecord[],
  opts?: {
    expectedStartSeq?: number;
    expectedPrevHash?: string;
  }
): Promise<AuditChainVerifyResult> {
  let expectedSeq = opts?.expectedStartSeq ?? 1;
  let expectedPrevHash = opts?.expectedPrevHash ?? GENESIS_AUDIT_HASH;
  let checkedCount = 0;
  let lastVerifiedSeq = expectedSeq - 1;
  let lastVerifiedHash = expectedPrevHash;

  for (const ev of events) {
    if (Number(ev.seq) !== expectedSeq) {
      return {
        valid: false,
        checked_count: checkedCount,
        last_verified_seq: lastVerifiedSeq,
        last_verified_hash: lastVerifiedHash,
        first_broken_link: {
          seq: Number(ev.seq),
          id: ev.id,
          reason: 'SEQ_GAP',
          expected_seq: expectedSeq,
          expected_prev_hash: expectedPrevHash,
          actual_prev_hash: ev.prev_hash,
          actual_hash: ev.event_hash,
        },
      };
    }

    if (ev.prev_hash !== expectedPrevHash) {
      return {
        valid: false,
        checked_count: checkedCount,
        last_verified_seq: lastVerifiedSeq,
        last_verified_hash: lastVerifiedHash,
        first_broken_link: {
          seq: ev.seq,
          id: ev.id,
          reason: 'PREV_HASH_MISMATCH',
          expected_seq: expectedSeq,
          expected_prev_hash: expectedPrevHash,
          actual_prev_hash: ev.prev_hash,
          actual_hash: ev.event_hash,
        },
      };
    }

    const expectedHash = await computeAuditEventHash(ev);
    if (ev.event_hash !== expectedHash) {
      return {
        valid: false,
        checked_count: checkedCount,
        last_verified_seq: lastVerifiedSeq,
        last_verified_hash: lastVerifiedHash,
        first_broken_link: {
          seq: ev.seq,
          id: ev.id,
          reason: 'EVENT_HASH_MISMATCH',
          expected_seq: expectedSeq,
          expected_prev_hash: expectedPrevHash,
          actual_prev_hash: ev.prev_hash,
          expected_hash: expectedHash,
          actual_hash: ev.event_hash,
        },
      };
    }

    checkedCount += 1;
    lastVerifiedSeq = ev.seq;
    lastVerifiedHash = ev.event_hash;
    expectedSeq += 1;
    expectedPrevHash = ev.event_hash;
  }

  return {
    valid: true,
    checked_count: checkedCount,
    last_verified_seq: lastVerifiedSeq,
    last_verified_hash: lastVerifiedHash,
    first_broken_link: null,
  };
}
