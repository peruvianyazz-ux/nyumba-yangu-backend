import React from 'react';
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { SupportChatModal } from './SupportChatModal.tsx';
import { FRIENDLY_CHAT_LINES, pickFriendlyLine } from '../lib/friendlyChatLines.ts';
import type { ChatThreadSummary } from '../shared/types.ts';

const noop = () => undefined;
const asyncNoop = async () => undefined;

function renderModal(thread: ChatThreadSummary, activeThreadId: string): string {
  return renderToStaticMarkup(
    <SupportChatModal
      open
      onClose={noop}
      token={null}
      myUid="consumer-100"
      isAdmin={false}
      appMode="consumer"
      threads={[thread]}
      activeThreadId={activeThreadId}
      messages={[]}
      queuedMessages={[]}
      loading={false}
      onSelectThread={noop}
      onRefresh={asyncNoop}
      onSendMessage={asyncNoop}
    />
  );
}

test('pickFriendlyLine is stable for a user and covers all eight fixed lines', () => {
  const userId = 'consumer-stable-100';
  assert.equal(pickFriendlyLine(userId), pickFriendlyLine(userId));

  assert.equal(FRIENDLY_CHAT_LINES.length, 8);
  const selected = new Set(
    Array.from({ length: 256 }, (_, index) => pickFriendlyLine(`synthetic-user-${index}`))
  );
  assert.deepEqual(selected, new Set(FRIENDLY_CHAT_LINES));
});

test('empty business conversation displays the supplied business subtitle', () => {
  const thread: ChatThreadSummary = {
    uid: 'vendor-200',
    thread_id: 'peer:consumer-100:vendor-200',
    username: 'green-grocer',
    shop_name: 'Green Grocer',
    role: 'vendor',
    kind: 'peer',
    subtitle: 'A neighbourhood grocery store with fresh produce.',
    unread: 0,
    last: null,
  };

  const markup = renderModal(thread, thread.thread_id);
  assert.match(markup, /A neighbourhood grocery store with fresh produce\./);
  assert.doesNotMatch(markup, /How can I help you today\?/);
});

test('empty Maze Assistant conversation retains its existing greeting', () => {
  const thread: ChatThreadSummary = {
    uid: 'consumer-100',
    thread_id: 'consumer-100',
    username: 'maze-support',
    role: 'admin',
    kind: 'support',
    unread: 0,
    last: null,
  };

  const markup = renderModal(thread, thread.thread_id);
  assert.match(markup, /How can I help you today\?/);
});
