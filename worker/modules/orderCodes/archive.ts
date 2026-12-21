// Compact, batched storage for retired order codes.
// Record layout (one line per code, fields split by "|"): code|customer_id|order_id|created_at|used_at
// A batch is gzip(lines joined by "\n"), base64 encoded, so many retired codes share one row.

export interface RetiredCode {
  code: string;
  customer_id: string;
  order_id: string | null;
  created_at: string;
  used_at: string;
}

export const ARCHIVE_BATCH_SIZE = 100;

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

function clean(v: string): string {
  return v.replace(/[|\n\r]/g, ' ');
}

export async function packRetiredCodes(rows: readonly RetiredCode[]): Promise<string> {
  const text = rows
    .map((r) => [r.code, clean(r.customer_id), clean(r.order_id ?? ''), r.created_at, r.used_at].join('|'))
    .join('\n');
  return toB64(await pipe(new TextEncoder().encode(text), new CompressionStream('gzip')));
}

export async function unpackRetiredCodes(payload: string): Promise<RetiredCode[]> {
  const text = new TextDecoder().decode(await pipe(fromB64(payload), new DecompressionStream('gzip')));
  if (!text) return [];
  return text.split('\n').map((line) => {
    const [code, customer_id, order_id, created_at, used_at] = line.split('|');
    return { code, customer_id, order_id: order_id || null, created_at, used_at };
  });
}

type Db = { prepare(sql: string): any; batch?: (s: any[]) => Promise<unknown> };

/** Packs USED codes of one business into one archive row and removes them from the live table. Returns how many were archived. */
export async function archiveUsedCodes(db: Db, businessId: string, now: string, minBatch = ARCHIVE_BATCH_SIZE): Promise<number> {
  const res = await db
    .prepare(
      `SELECT code, customer_id, order_id, created_at, last_used_at AS used_at FROM customer_order_codes
       WHERE business_id = ? AND status = 'USED' ORDER BY last_used_at LIMIT 1000`
    )
    .bind(businessId)
    .all();
  const rows = (res.results || []) as RetiredCode[];
  if (rows.length < minBatch) return 0;
  const payload = await packRetiredCodes(rows);
  const first = rows[0].used_at;
  const last = rows[rows.length - 1].used_at;
  await db
    .prepare(
      `INSERT INTO customer_order_code_archives (id, business_id, period, code_count, first_used_at, last_used_at, payload_gz_b64, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(`oca_${crypto.randomUUID()}`, businessId, last.slice(0, 7), rows.length, first, last, payload, now)
    .run();
  // Delete only the rows that were packed, so codes retired meanwhile stay for the next batch.
  for (let i = 0; i < rows.length; i += 50) {
    const chunk = rows.slice(i, i + 50);
    await db
      .prepare(
        `DELETE FROM customer_order_codes WHERE business_id = ? AND status = 'USED' AND code IN (${chunk.map(() => '?').join(',')})`
      )
      .bind(businessId, ...chunk.map((r) => r.code))
      .run();
  }
  return rows.length;
}
