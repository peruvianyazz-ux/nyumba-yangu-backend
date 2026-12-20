import assert from 'node:assert/strict';
import test from 'node:test';
import { FRIENDLY_CHAT_LINES, pickFriendlyLine } from '../src/lib/friendlyChatLines.ts';

test('exactly eight lines; selection is deterministic and covers every index', () => {
  assert.equal(FRIENDLY_CHAT_LINES.length, 8);
  assert.equal(pickFriendlyLine('user-1'), pickFriendlyLine('user-1'));
  const seen = new Set<string>();
  for (let i = 0; i < 400; i += 1) seen.add(pickFriendlyLine(`uid_${i}`));
  assert.equal(seen.size, 8);
});
