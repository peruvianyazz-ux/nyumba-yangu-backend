import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ENCRYPTED_FILE_BYTES,
  PBKDF2_KEK_ITERATIONS,
  createClientVaultBundle,
  decryptBinaryFile,
  decryptVaultState,
  deriveFileSubkey,
  encryptBinaryFile,
  encryptVaultState,
  formatRecoveryKey,
  generateFileId,
  generateRecoverySecret,
  generateVaultDek,
  generateVaultSalt,
  parseRecoveryKey,
  sha256PlaintextHex,
  unwrapDekWithPassword,
  unwrapDekWithRecovery,
  wrapDekWithPassword,
} from './crypto';

test('Recovery key formatting and parsing roundtrip with tolerance and validation', () => {
  assert.equal(PBKDF2_KEK_ITERATIONS, 600_000);
  const secret = generateRecoverySecret();
  assert.equal(secret.length, 16);

  const formatted = formatRecoveryKey(secret);
  assert.match(formatted, /^[A-Z2-7]{4}(?:-[A-Z2-7]{4}){5}-[A-Z2-7]{2}$/);

  const parsedExact = parseRecoveryKey(formatted);
  assert.deepEqual(parsedExact, secret);

  const parsedMessy = parseRecoveryKey(`  ${formatted.toLowerCase().replaceAll('-', ' ')}  `);
  assert.deepEqual(parsedMessy, secret);

  assert.throws(() => parseRecoveryKey('ABCD-EFGH'), /26 Base32 characters/);
  assert.throws(() => parseRecoveryKey('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-11'), /invalid characters/);
});

test('2-tier envelope encryption: password wrap/unwrap, recovery wrap/unwrap, and instant re-wrap', async () => {
  const originalPassword = 'CorrectHorseBatteryStaple!2026';
  const newPassword = 'EvenStrongerNewPassword#2027';
  const bundle = await createClientVaultBundle(originalPassword);

  assert.equal(bundle.vaultDek.length, 32);
  assert.match(bundle.vaultSalt, /^[0-9a-f]{32}$/);

  const dekFromPw = await unwrapDekWithPassword(bundle.wrappedDekPw, originalPassword, bundle.vaultSalt);
  assert.deepEqual(dekFromPw, bundle.vaultDek);

  const dekFromRecovery = unwrapDekWithRecovery(
    bundle.wrappedDekRecovery,
    bundle.recoveryKey,
    bundle.vaultSalt
  );
  assert.deepEqual(dekFromRecovery, bundle.vaultDek);

  await assert.rejects(() => unwrapDekWithPassword(bundle.wrappedDekPw, 'wrong-password', bundle.vaultSalt));
  await assert.rejects(() => unwrapDekWithPassword(bundle.wrappedDekPw, originalPassword, generateVaultSalt()));
  assert.throws(() =>
    unwrapDekWithRecovery(bundle.wrappedDekRecovery, formatRecoveryKey(generateRecoverySecret()), bundle.vaultSalt)
  );

  // Encrypt vault JSON before password change / recovery reset
  const sampleVault = {
    purchases: [{ id: 'p1', item: 'Maize Flour 2kg', total: 210 }],
    notes: 'Confidential ledger entry',
  };
  const ciphertext = await encryptVaultState('usr_123', 1, bundle.vaultDek, sampleVault);

  // Instant password re-wrap without re-encrypting the vault ciphertext
  const rewrappedPw = await wrapDekWithPassword(dekFromRecovery, newPassword, bundle.vaultSalt);
  const dekAfterReset = await unwrapDekWithPassword(rewrappedPw, newPassword, bundle.vaultSalt);
  assert.deepEqual(dekAfterReset, bundle.vaultDek);

  const decryptedVault = await decryptVaultState<typeof sampleVault>('usr_123', 1, dekAfterReset, ciphertext);
  assert.deepEqual(decryptedVault, sampleVault);
});

test('Vault state encryption binds AAD to userId and version and provides deterministic SHA-256 diff hash', async () => {
  const dek = generateVaultDek();
  const payloadA = { items: [1, 2, 3], meta: { shop: 'Westlands' } };
  const payloadB = { items: [1, 2, 4], meta: { shop: 'Westlands' } };

  assert.equal(sha256PlaintextHex(payloadA), sha256PlaintextHex({ ...payloadA }));
  assert.notEqual(sha256PlaintextHex(payloadA), sha256PlaintextHex(payloadB));

  const sealed = await encryptVaultState('user_alpha', 7, dek, payloadA);
  const opened = await decryptVaultState('user_alpha', 7, dek, sealed);
  assert.deepEqual(opened, payloadA);

  await assert.rejects(() => decryptVaultState('user_beta', 7, dek, sealed));
  await assert.rejects(() => decryptVaultState('user_alpha', 8, dek, sealed));

  const wrongDek = generateVaultDek();
  await assert.rejects(() => decryptVaultState('user_alpha', 7, wrongDek, sealed));
});

test('R2 binary file encryption uses distinct HKDF subkeys, enforces AAD, and caps plaintext at 2 MB', () => {
  const dek = generateVaultDek();
  const fileA = generateFileId();
  const fileB = generateFileId();

  const subkeyA = deriveFileSubkey(dek, fileA);
  const subkeyB = deriveFileSubkey(dek, fileB);
  assert.equal(subkeyA.length, 32);
  assert.notDeepEqual(subkeyA, subkeyB);
  assert.notDeepEqual(subkeyA, dek);

  const sampleBytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 87, 69, 66, 80]);
  const encrypted = encryptBinaryFile('user_alpha', fileA, dek, sampleBytes);
  const decrypted = decryptBinaryFile('user_alpha', fileA, dek, encrypted);
  assert.deepEqual(decrypted, sampleBytes);

  assert.throws(() => decryptBinaryFile('user_alpha', fileB, dek, encrypted));
  assert.throws(() => decryptBinaryFile('user_beta', fileA, dek, encrypted));

  const oversized = new Uint8Array(MAX_ENCRYPTED_FILE_BYTES + 1);
  assert.throws(() => encryptBinaryFile('user_alpha', fileA, dek, oversized), /2 MB cap/);
});
