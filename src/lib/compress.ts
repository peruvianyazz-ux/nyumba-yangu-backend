import { deflate, inflate } from 'pako';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function encodeZ(value: unknown): string {
  const json = JSON.stringify(value);
  const utf8 = new TextEncoder().encode(json);
  const deflated = deflate(utf8, { level: 6 });
  return `Z:${bytesToBase64(deflated)}`;
}

export function decodeZ<T>(raw: string): T {
  if (!raw.startsWith('Z:')) {
    return JSON.parse(raw) as T;
  }
  const bytes = base64ToBytes(raw.slice(2));
  const inflated = inflate(bytes);
  const text = new TextDecoder().decode(inflated);
  return JSON.parse(text) as T;
}
