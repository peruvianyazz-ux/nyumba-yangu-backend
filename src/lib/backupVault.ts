import { base64ToBytes, bytesToBase64, gunzipBytes, gzipBytes } from './compress.ts';

export interface MazeBackupSummary {
  shop_name?: string;
  sku_count?: number;
  sales_count?: number;
  restock_count?: number;
}

export interface MazeBackupEnvelope {
  format: 'maze-backup-v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-GCM-256';
  salt_b64: string;
  iv_b64: string;
  ct_b64: string;
  created_at: string;
  summary?: MazeBackupSummary;
}

const PBKDF2_ITERATIONS = 100_000;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

async function deriveAesKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto encryption unavailable on this device.');
  }
  const baseKey = await subtle.importKey(
    'raw',
    textEncoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const saltCopy = new Uint8Array(salt.length);
  saltCopy.set(salt);
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptMazeBackup(
  snapshot: unknown,
  password: string,
  summary?: MazeBackupSummary
): Promise<MazeBackupEnvelope> {
  const cleanPassword = String(password || '');
  if (cleanPassword.length < 6) {
    throw new Error('Choose a backup password of at least 6 characters.');
  }
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(cleanPassword, salt, PBKDF2_ITERATIONS);
  const jsonBytes = textEncoder.encode(JSON.stringify(snapshot));
  const compressed = await gzipBytes(jsonBytes);
  const compCopy = new Uint8Array(compressed.length);
  compCopy.set(compressed);
  const ivCopy = new Uint8Array(iv.length);
  ivCopy.set(iv);

  const ciphertextBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivCopy },
    key,
    compCopy
  );

  return {
    format: 'maze-backup-v1',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-GCM-256',
    salt_b64: bytesToBase64(salt),
    iv_b64: bytesToBase64(iv),
    ct_b64: bytesToBase64(new Uint8Array(ciphertextBuf)),
    created_at: new Date().toISOString(),
    ...(summary ? { summary } : {}),
  };
}

export async function decryptMazeBackup<T = Record<string, unknown>>(
  rawInput: string | MazeBackupEnvelope,
  password: string
): Promise<{ data: T; envelope: MazeBackupEnvelope }> {
  const cleanPassword = String(password || '');
  if (!cleanPassword) {
    throw new Error('Enter the password used to lock this .mazebackup file.');
  }

  let envelope: MazeBackupEnvelope;
  if (typeof rawInput === 'string') {
    try {
      envelope = JSON.parse(rawInput) as MazeBackupEnvelope;
    } catch {
      throw new Error('Selected file is not a valid .mazebackup archive.');
    }
  } else {
    envelope = rawInput;
  }

  if (
    !envelope ||
    envelope.format !== 'maze-backup-v1' ||
    !envelope.salt_b64 ||
    !envelope.iv_b64 ||
    !envelope.ct_b64
  ) {
    throw new Error('Unsupported or corrupted .mazebackup archive.');
  }

  const salt = base64ToBytes(envelope.salt_b64);
  const iv = base64ToBytes(envelope.iv_b64);
  const ct = base64ToBytes(envelope.ct_b64);
  const iterations = Math.max(10_000, Math.min(500_000, Number(envelope.iterations || PBKDF2_ITERATIONS)));
  const key = await deriveAesKey(cleanPassword, salt, iterations);

  let plainCompressed: Uint8Array;
  try {
    const ivCopy = new Uint8Array(iv.length);
    ivCopy.set(iv);
    const ctCopy = new Uint8Array(ct.length);
    ctCopy.set(ct);
    const decBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivCopy },
      key,
      ctCopy
    );
    plainCompressed = new Uint8Array(decBuf);
  } catch {
    throw new Error('Incorrect backup password or corrupted .mazebackup file.');
  }

  const plainBytes = await gunzipBytes(plainCompressed);
  const parsed = JSON.parse(textDecoder.decode(plainBytes)) as T;
  return { data: parsed, envelope };
}
