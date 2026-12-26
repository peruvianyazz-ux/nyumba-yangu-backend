const RESERVED_CORE_TERMS = new Set([
  'maze',
  'mazeadmin',
  'mazepay',
  'mazetech',
  'mazeverif',
  'mazebusiness',
  'mazehousehold',
  'admin',
  'admins',
  'administrator',
  'administrators',
  'superadmin',
  'sysadmin',
  'systemadmin',
  'moderator',
  'moderators',
  'mod',
  'staff',
  'support',
  'helpdesk',
  'official',
  'nyumbayangu',
]);

const RESERVED_PREFIX_OR_SUFFIX = [
  'maze',
  'admin',
  'administrator',
  'superadmin',
  'sysadmin',
  'moderator',
  'helpdesk',
  'nyumbayangu',
];

function decodeLeetspeak(input: string): string {
  return input
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/8/g, 'b');
}

function decodeLeetspeakAltL(input: string): string {
  return decodeLeetspeak(input).replace(/1/g, 'l');
}

function isReservedDevAccountUsername(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  // Reserve official handles and common separator/zero-padding/leet lookalikes.
  const devHandle = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/3/g, 'e');
  const suffix = /^dev([0-9il]+)$/.exec(devHandle)?.[1];
  if (!suffix) return false;
  const numericSuffix = suffix.replace(/[il]/g, '1');
  return /^0*(?:[1-9]|1[0-9]|2[01])$/.test(numericSuffix);
}

export function isReservedImpersonationUsername(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (isReservedDevAccountUsername(trimmed)) return true;

  // Split camelCase and non-alphanumeric separators so variants like
  // "RealAdmin", "Maze_Support", "m.a.z.e", or "4dm1n" are tokenized cleanly.
  const expanded = trimmed
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');

  const variants = [decodeLeetspeak(expanded), decodeLeetspeakAltL(expanded)];
  for (const variant of variants) {
    const tokens = variant
      .split(/[^a-z0-9]+/g)
      .map((t) => t.trim())
      .filter(Boolean);
    for (const token of tokens) {
      const alphaOnly = token.replace(/[0-9]+/g, '');
      if (RESERVED_CORE_TERMS.has(token) || RESERVED_CORE_TERMS.has(alphaOnly)) {
        return true;
      }
      for (const term of RESERVED_PREFIX_OR_SUFFIX) {
        if (
          token === term ||
          token.startsWith(term) ||
          token.endsWith(term) ||
          alphaOnly === term
        ) {
          return true;
        }
      }
    }

    const collapsed = variant.replace(/[^a-z0-9]/g, '');
    const collapsedAlpha = collapsed.replace(/[0-9]+/g, '');
    if (RESERVED_CORE_TERMS.has(collapsed) || RESERVED_CORE_TERMS.has(collapsedAlpha)) {
      return true;
    }
    for (const term of RESERVED_PREFIX_OR_SUFFIX) {
      if (
        collapsed === term ||
        collapsed.startsWith(term) ||
        collapsed.endsWith(term) ||
        collapsedAlpha === term ||
        collapsedAlpha.startsWith(term) ||
        collapsedAlpha.endsWith(term)
      ) {
        return true;
      }
    }
  }

  return false;
}

export function validateUsernamePolicy(
  raw: string,
  opts?: { allowAdminOwned?: boolean }
): { ok: true; username: string } | { ok: false; error: string } {
  const username = String(raw || '').trim();
  if (!/^[A-Za-z0-9 _.-]{2,30}$/.test(username)) {
    return {
      ok: false,
      error: 'Username must be 2-30 characters (letters, numbers, spaces, _ . -)',
    };
  }
  if (isReservedDevAccountUsername(username)) {
    return {
      ok: false,
      error: 'Official development account usernames are reserved.',
    };
  }
  if (!opts?.allowAdminOwned && isReservedImpersonationUsername(username)) {
    return {
      ok: false,
      error:
        'Usernames containing "maze", "admin", "administrator", "support", or official staff terms are reserved.',
    };
  }
  return { ok: true, username };
}

export function makeSafeFallbackUsername(seed?: string): string {
  const cleaned = String(seed || '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 12);
  if (cleaned && !isReservedImpersonationUsername(cleaned)) {
    return `Member_${cleaned}`.slice(0, 24);
  }
  const suffix = Math.random().toString(36).slice(2, 8);
  return `Member_${suffix}`;
}
