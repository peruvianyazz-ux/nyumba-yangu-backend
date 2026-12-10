import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHAT_MEDIA_MAX_BYTES,
  CLOUD_MEDIA_STORAGE_DISABLED_MESSAGE,
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  classifyChatFile,
  createLocalPreviewOnlyStorageAdapter,
  formatFileSize,
  formatMediaDuration,
  revokeAttachmentObjectUrls,
  stageChatFiles,
} from './chatMedia.ts';
import type { ChatMessage } from '../shared/types.ts';

function makeMockFile(name: string, type: string, sizeBytes: number): File {
  const buf = new Uint8Array(sizeBytes);
  return new File([buf], name, { type });
}

test('classifyChatFile accepts photos, videos, audio, voice notes, and PDF/DOCX/XLSX/CSV documents', () => {
  const cases = [
    { name: 'receipt.jpg', type: 'image/jpeg', size: 2048, expectedKind: 'image', expectedExt: 'jpg' },
    { name: 'banner.webp', type: 'image/webp', size: 4096, expectedKind: 'image', expectedExt: 'webp' },
    { name: 'demo.mp4', type: 'video/mp4', size: 1024 * 500, expectedKind: 'video', expectedExt: 'mp4' },
    { name: 'clip.mov', type: '', size: 1024 * 100, expectedKind: 'video', expectedExt: 'mov' },
    { name: 'jingle.mp3', type: 'audio/mpeg', size: 1024 * 60, expectedKind: 'audio', expectedExt: 'mp3' },
    { name: 'voice.m4a', type: '', size: 1024 * 20, expectedKind: 'audio', expectedExt: 'm4a' },
    { name: 'invoice.pdf', type: 'application/pdf', size: 1024 * 80, expectedKind: 'document', expectedExt: 'pdf' },
    {
      name: 'contract.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      size: 1024 * 45,
      expectedKind: 'document',
      expectedExt: 'docx',
    },
    {
      name: 'stock.xlsx',
      type: '',
      size: 1024 * 90,
      expectedKind: 'document',
      expectedExt: 'xlsx',
    },
    { name: 'ledger.csv', type: 'text/csv', size: 1024 * 12, expectedKind: 'document', expectedExt: 'csv' },
  ];

  for (const c of cases) {
    const res = classifyChatFile({ name: c.name, type: c.type, size: c.size });
    assert.equal(res.ok, true, `Expected ${c.name} to be accepted`);
    if (res.ok) {
      assert.equal(res.kind, c.expectedKind);
      assert.equal(res.extension, c.expectedExt);
    }
  }

  const voice = classifyChatFile({ name: 'note.webm', type: 'audio/webm;codecs=opus', size: 5000 }, 'voice');
  assert.equal(voice.ok, true);
  if (voice.ok) {
    assert.equal(voice.kind, 'voice');
    assert.equal(voice.mimeType, 'audio/webm');
  }
});

test('classifyChatFile rejects empty, oversized, and unsupported files with clear messages', () => {
  const empty = classifyChatFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /empty/i);

  const exe = classifyChatFile({ name: 'installer.exe', type: 'application/x-msdownload', size: 1024 });
  assert.equal(exe.ok, false);
  if (!exe.ok) assert.match(exe.error, /not a supported format/i);

  const legacyXls = classifyChatFile({ name: 'old.xls', type: 'application/vnd.ms-excel', size: 1024 });
  assert.equal(legacyXls.ok, false);

  const hugeImg = classifyChatFile({
    name: 'huge.png',
    type: 'image/png',
    size: CHAT_MEDIA_MAX_BYTES.image + 1,
  });
  assert.equal(hugeImg.ok, false);
  if (!hugeImg.ok) assert.match(hugeImg.error, /limit/i);
});

test('stageChatFiles enforces max attachment limit and revokes temporary blob URLs cleanly', () => {
  let seq = 0;
  const createdUrls: string[] = [];
  const files = Array.from({ length: MAX_CHAT_ATTACHMENTS_PER_MESSAGE + 2 }, (_, idx) =>
    makeMockFile(`photo-${idx}.png`, 'image/png', 1024)
  );

  const { staged, errors } = stageChatFiles(files, {
    createObjectUrl: () => {
      seq += 1;
      const u = `blob:https://maze.local/${seq}`;
      createdUrls.push(u);
      return u;
    },
  });

  assert.equal(staged.length, MAX_CHAT_ATTACHMENTS_PER_MESSAGE);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Maximum/i);

  const revoked: string[] = [];
  const count = revokeAttachmentObjectUrls(
    [
      ...staged.map((s) => s.attachment),
      { localObjectUrl: 'https://example.com/should-not-revoke.png' },
      { localObjectUrl: undefined },
    ],
    (url) => {
      revoked.push(url);
    }
  );

  assert.equal(count, MAX_CHAT_ATTACHMENTS_PER_MESSAGE);
  assert.deepEqual(revoked, createdUrls);
});

test('formatFileSize and formatMediaDuration format edge and standard values cleanly', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(15 * 1024 * 1024), '15 MB');

  assert.equal(formatMediaDuration(undefined), '0:00');
  assert.equal(formatMediaDuration(-5), '0:00');
  assert.equal(formatMediaDuration(9), '0:09');
  assert.equal(formatMediaDuration(75), '1:15');
  assert.equal(formatMediaDuration(3665), '1:01:05');
});

test('local-only storage adapter reports upload progress and honestly marks storage disabled', async () => {
  const adapter = createLocalPreviewOnlyStorageAdapter(5);
  assert.equal(adapter.permanentStorageEnabled, false);

  const progressEvents: number[] = [];
  const file = makeMockFile('quote.pdf', 'application/pdf', 2048);
  const { staged } = stageChatFiles([file], { createObjectUrl: () => 'blob:maze/test-pdf' });

  const result = await adapter.upload(staged[0].attachment, file, {
    threadId: 'peer:a:b',
    onProgress: (pct) => progressEvents.push(pct),
  });

  assert.deepEqual(progressEvents, [15, 55, 100]);
  assert.equal(result.ok, false);
  assert.equal(result.status, 'local_only');
  assert.equal(result.errorCode, 'STORAGE_NOT_CONFIGURED');
  assert.equal(result.errorMessage, CLOUD_MEDIA_STORAGE_DISABLED_MESSAGE);

  // Abort handling returns explicit error
  const ac = new AbortController();
  ac.abort();
  const abortedRes = await adapter.upload(staged[0].attachment, file, {
    threadId: 'peer:a:b',
    onProgress: () => {},
    signal: ac.signal,
  });
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedRes.status, 'error');
  assert.equal(abortedRes.errorCode, 'ABORTED');
});

test('ChatMessage text messages remain compatible without attachments or localOnly flags', () => {
  const legacyTextMessage: ChatMessage = {
    id: 'msg_1',
    thread_id: 'uid_user',
    from: 'user',
    body: 'Hello Maze Support',
    created: '2026-12-10T10:00:00.000Z',
    received: '2026-12-10T10:00:01.000Z',
    delivered: '2026-12-10T10:00:02.000Z',
    read: null,
  };

  assert.equal(legacyTextMessage.attachments, undefined);
  assert.equal(legacyTextMessage.localOnly, undefined);
  assert.equal(legacyTextMessage.body, 'Hello Maze Support');
});
