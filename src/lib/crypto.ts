import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8, managedNonce, randomBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const PBKDF2_KEK_ITERATIONS = 600_000;
export const MAX_ENCRYPTED_FILE_BYTES = 2 * 1024 * 1024; // 2 MB compressed WebP cap
const VAULT_DEK_LEN = 32;
const RECOVERY_SECRET_LEN = 16; // 128-bit entropy
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CIPHER = managedNonce(xchacha20poly1305);

function assertBytesLength(bytes: Uint8Array, expected: number, label: string): void {
  if (!(bytes instanceof Uint8Array) || bytes.length !== expected) {
    throw new Error(`${label} must be ${expected} bytes`);
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim().toLowerCase();
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').trim();
  if (!clean) {
    throw new Error('Empty base64 payload');
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this runtime');
  }
  return subtle;
}

// ---------- Key & Recovery Secret Generation ----------
export function generateVaultSalt(): string {
  return bytesToHex(randomBytes(16));
}

export function generateVaultDek(): Uint8Array {
  return randomBytes(VAULT_DEK_LEN);
}

export function generateRecoverySecret(): Uint8Array {
  return randomBytes(RECOVERY_SECRET_LEN);
}

export function generateFileId(): string {
  return bytesToHex(randomBytes(16));
}

/**
 * Encodes a 16-byte (128-bit) Recovery Secret into human-readable RFC 4648 Base32
 * grouped as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX (26 characters, 6 groups of 4 + 2).
 */
export function formatRecoveryKey(secret: Uint8Array): string {
  assertBytesLength(secret, RECOVERY_SECRET_LEN, 'Recovery secret');
  let bits = 0;
  let value = 0;
  let raw = '';
  for (let i = 0; i < secret.length; i += 1) {
    value = (value << 8) | secret[i];
    bits += 8;
    while (bits >= 5) {
      raw += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    raw += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join('-');
}

export function parseRecoveryKey(input: string): Uint8Array {
  const normalized = String(input || '')
    .toUpperCase()
    .replace(/[\s\-_]+/g, '')
    .replace(/=+$/g, '');
  if (normalized.length !== 26) {
    throw new Error('Recovery Key must contain 26 Base32 characters (XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX)');
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) {
      throw new Error('Recovery Key contains invalid characters');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const out = new Uint8Array(bytes);
  assertBytesLength(out, RECOVERY_SECRET_LEN, 'Decoded recovery secret');
  return out;
}

// ---------- Key Derivation (PBKDF2 600k + HKDF-SHA256) ----------
export async function derivePasswordKek(
  password: string,
  vaultSalt: string,
  iterations = PBKDF2_KEK_ITERATIONS
): Promise<Uint8Array> {
  if (!password) throw new Error('Password is required for key derivation');
  if (!vaultSalt) throw new Error('Vault salt is required for key derivation');
  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    'raw',
    utf8ToBytes(password) as BufferSource,
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derivedBits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: utf8ToBytes(`${vaultSalt}:kek-pw-v1`) as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return new Uint8Array(derivedBits);
}

export function deriveRecoveryKek(recoverySecret: Uint8Array, vaultSalt: string): Uint8Array {
  assertBytesLength(recoverySecret, RECOVERY_SECRET_LEN, 'Recovery secret');
  if (!vaultSalt) throw new Error('Vault salt is required');
  return hkdf(
    sha256,
    recoverySecret,
    utf8ToBytes(vaultSalt),
    utf8ToBytes('kek-recovery-v1'),
    VAULT_DEK_LEN
  );
}

export function deriveFileSubkey(vaultDek: Uint8Array, fileId: string): Uint8Array {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  if (!fileId) throw new Error('File ID is required');
  return hkdf(sha256, vaultDek, utf8ToBytes(fileId), utf8ToBytes('r2-file-v1'), VAULT_DEK_LEN);
}

// ---------- 2-Tier Envelope Wrapping (XChaCha20-Poly1305) ----------
export async function wrapDekWithPassword(
  vaultDek: Uint8Array,
  password: string,
  vaultSalt: string
): Promise<string> {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  const kek = await derivePasswordKek(password, vaultSalt);
  try {
    const aad = utf8ToBytes(`${vaultSalt}:dek:pw-v1`);
    const sealed = CIPHER(kek, aad).encrypt(vaultDek);
    return bytesToBase64(sealed);
  } finally {
    kek.fill(0);
  }
}

export async function unwrapDekWithPassword(
  wrappedDekPwB64: string,
  password: string,
  vaultSalt: string
): Promise<Uint8Array> {
  const kek = await derivePasswordKek(password, vaultSalt);
  try {
    const aad = utf8ToBytes(`${vaultSalt}:dek:pw-v1`);
    const dek = CIPHER(kek, aad).decrypt(base64ToBytes(wrappedDekPwB64));
    assertBytesLength(dek, VAULT_DEK_LEN, 'Unwrapped Vault DEK');
    return dek;
  } finally {
    kek.fill(0);
  }
}

export function wrapDekWithRecovery(
  vaultDek: Uint8Array,
  recoverySecret: Uint8Array,
  vaultSalt: string
): string {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  const kek = deriveRecoveryKek(recoverySecret, vaultSalt);
  try {
    const aad = utf8ToBytes(`${vaultSalt}:dek:recovery-v1`);
    const sealed = CIPHER(kek, aad).encrypt(vaultDek);
    return bytesToBase64(sealed);
  } finally {
    kek.fill(0);
  }
}

export function unwrapDekWithRecovery(
  wrappedDekRecoveryB64: string,
  recoveryKeyOrBytes: string | Uint8Array,
  vaultSalt: string
): Uint8Array {
  const secret =
    typeof recoveryKeyOrBytes === 'string'
      ? parseRecoveryKey(recoveryKeyOrBytes)
      : recoveryKeyOrBytes;
  const kek = deriveRecoveryKek(secret, vaultSalt);
  try {
    const aad = utf8ToBytes(`${vaultSalt}:dek:recovery-v1`);
    const dek = CIPHER(kek, aad).decrypt(base64ToBytes(wrappedDekRecoveryB64));
    assertBytesLength(dek, VAULT_DEK_LEN, 'Unwrapped Vault DEK');
    return dek;
  } finally {
    kek.fill(0);
  }
}

export async function createClientVaultBundle(password: string): Promise<{
  vaultSalt: string;
  vaultDek: Uint8Array;
  recoveryKey: string;
  wrappedDekPw: string;
  wrappedDekRecovery: string;
}> {
  const vaultSalt = generateVaultSalt();
  const vaultDek = generateVaultDek();
  const recoverySecret = generateRecoverySecret();
  const recoveryKey = formatRecoveryKey(recoverySecret);
  const [wrappedDekPw, wrappedDekRecovery] = await Promise.all([
    wrapDekWithPassword(vaultDek, password, vaultSalt),
    Promise.resolve(wrapDekWithRecovery(vaultDek, recoverySecret, vaultSalt)),
  ]);
  recoverySecret.fill(0);
  return {
    vaultSalt,
    vaultDek,
    recoveryKey,
    wrappedDekPw,
    wrappedDekRecovery,
  };
}

// ---------- Native CompressionStream ('gzip') ----------
async function collectStreamBytes(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function gzipCompress(input: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('CompressionStream is unavailable in this environment');
  }
  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  void writer.write(copy).then(() => writer.close());
  return collectStreamBytes(cs.readable);
}

export async function gzipDecompress(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is unavailable in this environment');
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  void writer.write(copy).then(() => writer.close());
  return collectStreamBytes(ds.readable);
}

// ---------- Encrypted Vault JSON State (XChaCha20-Poly1305 + AAD) ----------
export async function encryptVaultState(
  userId: string,
  version: number,
  vaultDek: Uint8Array,
  state: unknown
): Promise<string> {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  if (!userId) throw new Error('userId is required for vault AAD');
  const jsonBytes = utf8ToBytes(JSON.stringify(state));
  const compressed = await gzipCompress(jsonBytes);
  const aad = utf8ToBytes(`${userId}:vault:v${version}`);
  const sealed = CIPHER(vaultDek, aad).encrypt(compressed);
  return bytesToBase64(sealed);
}

export async function decryptVaultState<T = unknown>(
  userId: string,
  version: number,
  vaultDek: Uint8Array,
  ciphertextB64: string
): Promise<T> {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  if (!userId) throw new Error('userId is required for vault AAD');
  const aad = utf8ToBytes(`${userId}:vault:v${version}`);
  const decrypted = CIPHER(vaultDek, aad).decrypt(base64ToBytes(ciphertextB64));
  const plainBytes = await gzipDecompress(decrypted);
  return JSON.parse(bytesToUtf8(plainBytes)) as T;
}

export function sha256PlaintextHex(value: unknown): string {
  const bytes = utf8ToBytes(JSON.stringify(value));
  return bytesToHex(sha256(bytes));
}

// ---------- Encrypted Binary Attachments (R2 / WebP 1600px 0.80 <= 2MB) ----------
export async function compressImageToWebpMax2Mb(file: Blob): Promise<{
  bytes: Uint8Array;
  mimeType: 'image/webp';
  width: number;
  height: number;
}> {
  if (typeof window === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('Browser image compression APIs are unavailable');
  }

  const bitmap = await createImageBitmap(file);
  try {
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(1, bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const encodeAtQuality = async (quality: number): Promise<Blob> => {
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D OffscreenCanvas context unavailable');
        ctx.drawImage(bitmap, 0, 0, width, height);
        return canvas.convertToBlob({ type: 'image/webp', quality });
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D canvas context unavailable');
      ctx.drawImage(bitmap, 0, 0, width, height);
      return new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode WebP image'))),
          'image/webp',
          quality
        );
      });
    };

    for (const quality of [0.8, 0.72, 0.62, 0.5]) {
      const blob = await encodeAtQuality(quality);
      if (blob.size <= MAX_ENCRYPTED_FILE_BYTES) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        return { bytes: buf, mimeType: 'image/webp', width, height };
      }
    }

    throw new Error('Compressed image exceeds the 2 MB zero-knowledge attachment limit.');
  } finally {
    bitmap.close();
  }
}

export function encryptBinaryFile(
  userId: string,
  fileId: string,
  vaultDek: Uint8Array,
  plainBytes: Uint8Array
): Uint8Array {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  if (!userId || !fileId) throw new Error('userId and fileId are required');
  if (plainBytes.byteLength > MAX_ENCRYPTED_FILE_BYTES) {
    throw new Error('Encrypted attachment exceeds 2 MB cap');
  }
  const fileKey = deriveFileSubkey(vaultDek, fileId);
  try {
    const aad = utf8ToBytes(`${userId}:file:${fileId}`);
    return CIPHER(fileKey, aad).encrypt(plainBytes);
  } finally {
    fileKey.fill(0);
  }
}

export function decryptBinaryFile(
  userId: string,
  fileId: string,
  vaultDek: Uint8Array,
  encryptedBytes: Uint8Array
): Uint8Array {
  assertBytesLength(vaultDek, VAULT_DEK_LEN, 'Vault DEK');
  if (!userId || !fileId) throw new Error('userId and fileId are required');
  const fileKey = deriveFileSubkey(vaultDek, fileId);
  try {
    const aad = utf8ToBytes(`${userId}:file:${fileId}`);
    return CIPHER(fileKey, aad).decrypt(encryptedBytes);
  } finally {
    fileKey.fill(0);
  }
}

// ---------- IndexedDB Cache for Decrypted Binary Files (0 R2 Class B Reads on Repeat Views) ----------
const IDB_NAME = 'maze-e2ee-files-v1';
const IDB_STORE = 'decrypted_files';

export interface CachedDecryptedFile {
  cacheKey: string;
  userId: string;
  fileId: string;
  mimeType: string;
  bytes: Uint8Array;
  cachedAt: number;
}

function openFileCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedDecryptedFile(
  userId: string,
  fileId: string
): Promise<CachedDecryptedFile | null> {
  const db = await openFileCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${userId}:${fileId}`);
      req.onsuccess = () => {
        const rec = req.result as CachedDecryptedFile | undefined;
        resolve(rec || null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedDecryptedFile(
  userId: string,
  fileId: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<void> {
  const db = await openFileCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({
        cacheKey: `${userId}:${fileId}`,
        userId,
        fileId,
        mimeType,
        bytes,
        cachedAt: Date.now(),
      } satisfies CachedDecryptedFile);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedDecryptedFile(userId: string, fileId: string): Promise<void> {
  const db = await openFileCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(`${userId}:${fileId}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearDecryptedFileCacheForUser(userId?: string): Promise<void> {
  const db = await openFileCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (!userId) {
        store.clear();
      } else {
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const val = cursor.value as CachedDecryptedFile | undefined;
          if (val?.userId === userId) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
