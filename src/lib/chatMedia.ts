import type { ChatMediaAttachment, ChatMediaKind } from '../shared/types.ts';

export const MAX_CHAT_ATTACHMENTS_PER_MESSAGE = 6;

export const CHAT_MEDIA_MAX_BYTES: Record<ChatMediaKind, number> = {
  image: 15 * 1024 * 1024, // 15 MB
  video: 64 * 1024 * 1024, // 64 MB
  audio: 25 * 1024 * 1024, // 25 MB
  voice: 15 * 1024 * 1024, // 15 MB
  document: 25 * 1024 * 1024, // 25 MB
};

const IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'ogv']);

const AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
]);
const AUDIO_EXTS = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'wav', 'opus']);

const DOCUMENT_MIME_MAP: Record<string, { ext: string; canonicalMime: string }> = {
  'application/pdf': { ext: 'pdf', canonicalMime: 'application/pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    ext: 'docx',
    canonicalMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    ext: 'xlsx',
    canonicalMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  'text/csv': { ext: 'csv', canonicalMime: 'text/csv' },
  'application/csv': { ext: 'csv', canonicalMime: 'text/csv' },
  'application/vnd.ms-excel': { ext: 'csv', canonicalMime: 'text/csv' },
};

const DOCUMENT_EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

export const CHAT_ACCEPT_BY_PICKER = {
  media: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg',
  audio: 'audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm,audio/aac,.mp3,.m4a,.ogg,.wav,.aac',
  document:
    '.pdf,.docx,.xlsx,.csv,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv',
  all: 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg,audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm,audio/aac,.mp3,.m4a,.pdf,.docx,.xlsx,.csv',
} as const;

export const CLOUD_MEDIA_STORAGE_DISABLED_MESSAGE =
  'Cloud media delivery is not enabled yet (no cloud storage authorised). Your attachment is saved as a local preview for this browser session only and has not been delivered to the recipient.';

export interface FileClassificationResult {
  ok: true;
  kind: ChatMediaKind;
  extension: string;
  mimeType: string;
}

export interface FileClassificationError {
  ok: false;
  error: string;
}

export function getFileExtension(filename: string): string {
  const clean = filename.trim().split('?')[0].split('#')[0];
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

export function formatMediaDuration(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function classifyChatFile(
  file: { name: string; type: string; size: number },
  hintKind?: 'voice'
): FileClassificationResult | FileClassificationError {
  const name = file.name || 'attachment';
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const ext = getFileExtension(name);

  if (file.size <= 0) {
    return { ok: false, error: `"${name}" is empty (0 bytes) and cannot be attached.` };
  }

  let kind: ChatMediaKind | null = null;
  let resolvedMime = mime;
  let resolvedExt = ext;

  if (hintKind === 'voice' && (mime.startsWith('audio/') || mime === 'video/webm')) {
    kind = 'voice';
    resolvedMime = mime || 'audio/webm';
    resolvedExt = ext || (mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm');
  } else if (IMAGE_MIMES.has(mime) || (!mime && IMAGE_EXTS.has(ext)) || IMAGE_EXTS.has(ext)) {
    kind = 'image';
    resolvedMime = mime || `image/${ext === 'jpg' ? 'jpeg' : ext}`;
  } else if (VIDEO_MIMES.has(mime) || VIDEO_EXTS.has(ext)) {
    kind = 'video';
    resolvedMime = mime || (ext === 'mov' ? 'video/quicktime' : `video/${ext === 'ogv' ? 'ogg' : ext}`);
  } else if (DOCUMENT_MIME_MAP[mime] || DOCUMENT_EXT_TO_MIME[ext]) {
    if (ext && !DOCUMENT_EXT_TO_MIME[ext] && mime === 'application/vnd.ms-excel') {
      return {
        ok: false,
        error: `"${name}" is not a supported document format. Allowed documents: PDF, DOCX, XLSX, CSV.`,
      };
    }
    kind = 'document';
    resolvedExt = DOCUMENT_EXT_TO_MIME[ext] ? ext : DOCUMENT_MIME_MAP[mime]?.ext || 'pdf';
    resolvedMime = DOCUMENT_EXT_TO_MIME[resolvedExt] || DOCUMENT_MIME_MAP[mime]?.canonicalMime || 'application/octet-stream';
  } else if (AUDIO_MIMES.has(mime) || AUDIO_EXTS.has(ext)) {
    kind = 'audio';
    resolvedMime = mime || `audio/${ext === 'mp3' ? 'mpeg' : ext}`;
  }

  if (!kind) {
    return {
      ok: false,
      error: `"${name}" is not a supported format. Allowed: photos, videos, audio files, and PDF, DOCX, XLSX, or CSV documents.`,
    };
  }

  const maxBytes = CHAT_MEDIA_MAX_BYTES[kind];
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: `"${name}" (${formatFileSize(file.size)}) exceeds the ${formatFileSize(maxBytes)} limit for ${kind} attachments.`,
    };
  }

  return {
    ok: true,
    kind,
    extension: resolvedExt || kind,
    mimeType: resolvedMime,
  };
}

export interface StagedMediaEntry {
  attachment: ChatMediaAttachment;
  file: Blob;
}

export interface StageFilesOutput {
  staged: StagedMediaEntry[];
  errors: string[];
}

export function createAttachmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `att_${crypto.randomUUID()}`;
  }
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function stageChatFiles(
  files: Array<Pick<File, 'name' | 'type' | 'size'> & Blob>,
  opts?: {
    currentCount?: number;
    maxCount?: number;
    hintKind?: 'voice';
    createObjectUrl?: (blob: Blob) => string;
  }
): StageFilesOutput {
  const maxCount = opts?.maxCount ?? MAX_CHAT_ATTACHMENTS_PER_MESSAGE;
  const currentCount = opts?.currentCount ?? 0;
  const createUrl =
    opts?.createObjectUrl ??
    ((blob: Blob) => {
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        return URL.createObjectURL(blob);
      }
      return '';
    });

  const staged: StagedMediaEntry[] = [];
  const errors: string[] = [];

  for (const file of files) {
    if (currentCount + staged.length >= maxCount) {
      errors.push(`Maximum ${maxCount} attachments per message reached.`);
      break;
    }
    const classified = classifyChatFile(file, opts?.hintKind);
    if (!classified.ok) {
      errors.push(classified.error);
      continue;
    }

    const objectUrl = createUrl(file);
    staged.push({
      file,
      attachment: {
        id: createAttachmentId(),
        kind: classified.kind,
        name: file.name || `${classified.kind}.${classified.extension}`,
        mimeType: classified.mimeType,
        sizeBytes: file.size,
        extension: classified.extension,
        localObjectUrl: objectUrl || undefined,
        deliveryStatus: 'staged',
        uploadProgress: 0,
      },
    });
  }

  return { staged, errors };
}

export function revokeAttachmentObjectUrls(
  attachments: ReadonlyArray<Pick<ChatMediaAttachment, 'localObjectUrl'>>,
  revokeFn?: (url: string) => void
): number {
  const revoke =
    revokeFn ??
    ((url: string) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    });
  let count = 0;
  for (const att of attachments) {
    if (att.localObjectUrl && att.localObjectUrl.startsWith('blob:')) {
      try {
        revoke(att.localObjectUrl);
        count += 1;
      } catch {
        // Ignore already-revoked URL errors
      }
    }
  }
  return count;
}

export function pickSupportedVoiceMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ];
  return candidates.find((mime) => {
    try {
      return MediaRecorder.isTypeSupported(mime);
    } catch {
      return false;
    }
  });
}

export interface ChatMediaUploadContext {
  threadId: string;
  onProgress: (percent: number) => void;
  signal?: AbortSignal;
}

export interface ChatMediaUploadResult {
  ok: boolean;
  status: 'uploaded' | 'local_only' | 'error';
  remoteUrl?: string;
  errorCode?: 'STORAGE_NOT_CONFIGURED' | 'UPLOAD_FAILED' | 'ABORTED';
  errorMessage?: string;
}

/**
 * Storage adapter boundary so permanent cloud storage (e.g. R2/presigned object URLs)
 * can be plugged in later without rewriting the chat UI or D1 message schema.
 */
export interface ChatMediaStorageAdapter {
  readonly permanentStorageEnabled: boolean;
  upload(
    attachment: ChatMediaAttachment,
    blob: Blob,
    context: ChatMediaUploadContext
  ): Promise<ChatMediaUploadResult>;
}

function waitTick(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Upload cancelled'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new Error('Upload cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createLocalPreviewOnlyStorageAdapter(stepDelayMs = 110): ChatMediaStorageAdapter {
  return {
    permanentStorageEnabled: false,
    async upload(_attachment, _blob, context) {
      try {
        context.onProgress(15);
        await waitTick(stepDelayMs, context.signal);
        context.onProgress(55);
        await waitTick(stepDelayMs, context.signal);
        context.onProgress(100);
        return {
          ok: false,
          status: 'local_only',
          errorCode: 'STORAGE_NOT_CONFIGURED',
          errorMessage: CLOUD_MEDIA_STORAGE_DISABLED_MESSAGE,
        };
      } catch {
        return {
          ok: false,
          status: 'error',
          errorCode: 'ABORTED',
          errorMessage: 'Attachment upload check was cancelled.',
        };
      }
    },
  };
}

export const defaultChatMediaStorageAdapter: ChatMediaStorageAdapter =
  createLocalPreviewOnlyStorageAdapter(110);

export function probeMediaDuration(
  objectUrl: string,
  kind: 'audio' | 'voice' | 'video'
): Promise<number | undefined> {
  if (typeof document === 'undefined' || !objectUrl) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const tag = kind === 'video' ? 'video' : 'audio';
    const el = document.createElement(tag);
    let settled = false;
    const finish = (val?: number) => {
      if (settled) return;
      settled = true;
      el.removeAttribute('src');
      el.load();
      resolve(val);
    };
    const timeout = window.setTimeout(() => finish(undefined), 2500);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : undefined;
      finish(dur);
    };
    el.onerror = () => {
      window.clearTimeout(timeout);
      finish(undefined);
    };
    el.src = objectUrl;
  });
}
