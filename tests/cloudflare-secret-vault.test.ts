import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('Cloudflare secret recovery vault encrypts and authenticates a complete seven-key payload', () => {
  const script = fileURLToPath(new URL('../scripts/rotate-cloudflare-secrets.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--self-test'], {
    encoding: 'utf8',
    timeout: 10_000,
  });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /Vault encryption\/decryption self-test passed/);
});


test('vault restore refuses non-interactive input instead of exposing the recovery key', () => {
  const script = fileURLToPath(new URL('../scripts/rotate-cloudflare-secrets.mjs', import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'maze-vault-test-'));
  const vaultPath = path.join(dir, 'test.vault');
  try {
    writeFileSync(vaultPath, JSON.stringify({ format: 'maze-cloudflare-secrets-vault', version: 1, algorithm: 'aes-256-gcm' }));
    const result = spawnSync(process.execPath, [script, '--restore', vaultPath], {
      input: 'must-not-echo-this-secret\\n', encoding: 'utf8', timeout: 10_000,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Hidden input is unavailable/);
    assert.doesNotMatch(result.stdout + result.stderr, /must-not-echo-this-secret/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
