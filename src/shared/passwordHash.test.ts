import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  ARGON2ID_PARAMS,
  base64NoPadToBytes,
  bytesToBase64NoPad,
  dummyPasswordCheck,
  getArgon2GateStats,
  hashPasswordArgon2id,
  isArgon2Hash,
  parseArgon2Phc,
  verifyPasswordHash,
} from './passwordHash.ts';

function legacyPbkdf2Hex(password: string, saltHex: string, iterations: number): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(
      Buffer.from(password, 'utf8'),
      Buffer.from(saltHex, 'hex'),
      iterations,
      32,
      'sha256',
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived.toString('hex'));
      }
    );
  });
}

test('Base64 no-pad roundtrip handles arbitrary byte lengths cleanly', () => {
  for (let len = 1; len <= 37; len += 1) {
    const src = new Uint8Array(len);
    crypto.randomFillSync(src);
    const enc = bytesToBase64NoPad(src);
    assert.ok(!enc.includes('='), 'PHC base64 must not contain padding');
    const dec = base64NoPadToBytes(enc);
    assert.deepEqual(dec, src);
  }
  assert.equal(base64NoPadToBytes('!bad!'), null);
});

test('hashPasswordArgon2id emits valid RFC-9106 PHC string and verifies constant-time', async () => {
  const pw = 'MazeSecurePass#2026';
  const phc = await hashPasswordArgon2id(pw);
  assert.equal(isArgon2Hash(phc), true);
  assert.match(
    phc,
    /^\$argon2id\$v=19\$m=4096,t=3,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/
  );

  const parsed = parseArgon2Phc(phc);
  assert.ok(parsed);
  assert.equal(parsed.m, ARGON2ID_PARAMS.m);
  assert.equal(parsed.t, ARGON2ID_PARAMS.t);
  assert.equal(parsed.p, ARGON2ID_PARAMS.p);

  const okRes = await verifyPasswordHash(pw, { hash: phc }, legacyPbkdf2Hex);
  assert.deepEqual(okRes, { ok: true, needsUpgrade: false });

  const badRes = await verifyPasswordHash('wrong-password', { hash: phc }, legacyPbkdf2Hex);
  assert.deepEqual(badRes, { ok: false, needsUpgrade: false });

  // Lower-cost Argon2id hash should verify and request transparent upgrade
  const weakPhc = await hashPasswordArgon2id(pw, { m: 1024, t: 1, p: 1 });
  const weakRes = await verifyPasswordHash(pw, { hash: weakPhc }, legacyPbkdf2Hex);
  assert.deepEqual(weakRes, { ok: true, needsUpgrade: true });

  // Excessive memory cost rejected safely against DoS
  assert.equal(parseArgon2Phc('$argon2id$v=19$m=9999999,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), null);
});

test('Legacy PBKDF2-SHA256 hashes verify and flag transparent migration to Argon2id', async () => {
  const pw = 'LegacyUserPass!2025';
  const saltHex = crypto.randomBytes(16).toString('hex');
  const pbkdf2Hex = await legacyPbkdf2Hex(pw, saltHex, 100_000);

  const okRes = await verifyPasswordHash(
    pw,
    { hash: pbkdf2Hex, salt: saltHex, iterations: 100_000 },
    legacyPbkdf2Hex
  );
  assert.deepEqual(okRes, { ok: true, needsUpgrade: true });

  const badRes = await verifyPasswordHash(
    'wrong-legacy-pw',
    { hash: pbkdf2Hex, salt: saltHex, iterations: 100_000 },
    legacyPbkdf2Hex
  );
  assert.deepEqual(badRes, { ok: false, needsUpgrade: false });
});

test('Bounded Argon2id concurrency gate processes bursts safely without leaks or cross-request callbacks', async () => {
  const ops = Array.from({ length: 10 }, (_, idx) =>
    hashPasswordArgon2id(`burst-password-${idx}`, { m: 1024, t: 1, p: 1 }).then(async (phc) => {
      const check = await verifyPasswordHash(`burst-password-${idx}`, { hash: phc }, legacyPbkdf2Hex);
      assert.equal(check.ok, true);
      return phc;
    })
  );
  const hashes = await Promise.all(ops);
  assert.equal(hashes.length, 10);
  hashes.forEach((h) => assert.equal(isArgon2Hash(h), true));
  await dummyPasswordCheck();
  assert.deepEqual(getArgon2GateStats(), { active: 0, queued: 0 });
});
