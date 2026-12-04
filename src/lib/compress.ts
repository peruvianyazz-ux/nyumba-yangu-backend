import { deflate, gzip, inflate, ungzip } from 'pako';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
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
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encodeZ(value: unknown): string {
  const json = JSON.stringify(value);
  const utf8 = textEncoder.encode(json);
  const deflated = deflate(utf8, { level: 6 });
  return `Z:${bytesToBase64(deflated)}`;
}

export function decodeZ<T>(raw: string): T {
  if (!raw.startsWith('Z:')) {
    return JSON.parse(raw) as T;
  }
  const bytes = base64ToBytes(raw.slice(2));
  const inflated = inflate(bytes);
  return JSON.parse(textDecoder.decode(inflated)) as T;
}

export async function gzipBytes(rawBytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    try {
      const copy = new Uint8Array(rawBytes.length);
      copy.set(rawBytes);
      const cs = new CompressionStream('gzip');
      const stream = new Blob([copy]).stream().pipeThrough(cs);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fallback to pako below
    }
  }
  return gzip(rawBytes);
}

export async function gunzipBytes(gzBytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const copy = new Uint8Array(gzBytes.length);
      copy.set(gzBytes);
      const ds = new DecompressionStream('gzip');
      const stream = new Blob([copy]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      // Fallback to pako below
    }
  }
  return ungzip(gzBytes);
}

export async function gzipCompressJson(data: unknown): Promise<Uint8Array> {
  const jsonBytes = textEncoder.encode(JSON.stringify(data));
  return gzipBytes(jsonBytes);
}

export async function gzipDecompressJson<T = unknown>(gzBytes: Uint8Array): Promise<T> {
  const plainBytes = await gunzipBytes(gzBytes);
  return JSON.parse(textDecoder.decode(plainBytes)) as T;
}

export async function gzipCompressJsonBase64(data: unknown): Promise<string> {
  const gz = await gzipCompressJson(data);
  return bytesToBase64(gz);
}

export async function gzipDecompressJsonBase64<T = unknown>(b64: string): Promise<T> {
  const gz = base64ToBytes(b64);
  return gzipDecompressJson<T>(gz);
}
