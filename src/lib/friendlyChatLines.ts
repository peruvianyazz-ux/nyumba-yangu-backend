/** Exactly eight short, friendly empty-state lines. Selection is deterministic per user so it never flickers. */
export const FRIENDLY_CHAT_LINES = [
  'Say hello, a good chat starts with one message.',
  'Ask about prices, stock or delivery. Quick questions are welcome.',
  'Share what you are looking for and see what comes back.',
  'Neighbours and shops are a message away.',
  'Start with a simple hi. Keep it friendly.',
  'Got a tip about a good deal? Pass it on.',
  'Planning a shopping trip? Compare notes here.',
  'Messages here stay between you and them.',
] as const;

export function pickFriendlyLine(userId: string): string {
  let h = 0;
  for (let i = 0; i < userId.length; i += 1) h = (h * 31 + userId.charCodeAt(i)) >>> 0;
  return FRIENDLY_CHAT_LINES[h % FRIENDLY_CHAT_LINES.length];
}
