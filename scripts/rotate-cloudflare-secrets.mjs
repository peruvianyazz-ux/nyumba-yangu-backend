#!/usr/bin/env node
/**
 * Creates an encrypted, offline recovery vault, then provisions Cloudflare Worker Secrets.
 * Secret values never enter Git, shell history, process arguments, or console output.
 */
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import readline from 'node:readline';

const WORKER = process.env.WORKER_NAME || 'nyumba-yangu-backend';
const SECRET_NAMES = [
  'DARAJA_KEK_SECRET',
  'CARD_ECR_KEK_SECRET',
  'ETIMS_KEK_SECRET',
  'MAZE_LICENSE_SECRET',
  'R2_SIGNING_SECRET',
  'AD_CLICK_SECRET',
  'PARTNER_CLICK_SECRET',
];
const VERSION = 1;

if (!/^[a-zA-Z0-9_-]+$/.test(WORKER)) {
  throw new Error('WORKER_NAME contains unsupported characters.');
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (answer) => {
    rl.close();
    resolve(answer.trim());
  }));
}

function readHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Hidden input is unavailable. Restore requires an interactive terminal with no-echo input; refusing visible input.');
  }
  return new Promise((resolve, reject) => {
    let value = '';
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    const finish = (err) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdout.write('\n');
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') return finish(new Error('Cancelled.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else if (char >= ' ') value += char;
      }
    };
    process.stdin.on('data', onData);
  });
}

function encryptVault(secrets, masterKey) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey, nonce);
  const plaintext = Buffer.from(JSON.stringify({
    version: VERSION,
    worker: WORKER,
    createdAt: new Date().toISOString(),
    secrets,
  }), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    format: 'maze-cloudflare-secrets-vault',
    version: VERSION,
    algorithm: 'aes-256-gcm',
    nonce: nonce.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

function decryptVault(vault, masterKey) {
  if (vault?.format !== 'maze-cloudflare-secrets-vault' || vault.version !== VERSION ||
      vault.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported or invalid vault format.');
  }
  const decipher = createDecipheriv('aes-256-gcm', masterKey, Buffer.from(vault.nonce, 'base64'));
  decipher.setAuthTag(Buffer.from(vault.authTag, 'base64'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(vault.ciphertext, 'base64')),
    decipher.final(),
  ]);
  const payload = JSON.parse(plaintext.toString('utf8'));
  if (payload.version !== VERSION || payload.worker !== WORKER || !payload.secrets ||
      SECRET_NAMES.some((name) => typeof payload.secrets[name] !== 'string' || !payload.secrets[name])) {
    throw new Error('Vault payload is incomplete, invalid, or belongs to a different Worker. Set WORKER_NAME to the original Worker name if intentionally restoring elsewhere.');
  }
  return payload.secrets;
}

function runWranglerSecretPut(name, value) {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const command = isWindows ? 'npx.cmd' : 'npx';
    const child = spawn(command, ['wrangler', 'secret', 'put', name, '--name', WORKER], {
      shell: isWindows,
      stdio: ['pipe', 'ignore', 'inherit'],
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('Wrangler failed while setting ' + name + ' (exit ' + code + ').'));
    });
    child.stdin.end(value);
  });
}

async function install(secrets) {
  for (const name of SECRET_NAMES) {
    await runWranglerSecretPut(name, secrets[name]);
    process.stdout.write('Installed ' + name + '\n');
  }
  process.stdout.write('\nAll seven secret names were submitted successfully to Worker ' + WORKER + '.\n');
  process.stdout.write('Verify names with: npx wrangler secret list --name ' + WORKER + '\n');
}

async function createAndInstall() {
  process.stdout.write('Worker: ' + WORKER + '\n');
  process.stdout.write('This creates seven NEW independent secrets. Existing encrypted M-Pesa/eTIMS/card credentials and old licence signatures may need re-entry/re-issue.\n');
  if ((await ask('Type ROTATE to create the encrypted backup and replace the Worker secrets: ')) !== 'ROTATE') {
    process.stdout.write('Cancelled; nothing changed.\n');
    return;
  }

  const secrets = Object.fromEntries(SECRET_NAMES.map((name) => [name, randomBytes(48).toString('base64url')]));
  const masterKey = randomBytes(32);
  const vault = encryptVault(secrets, masterKey);
  const backupDir = path.resolve('secure-backups');
  await mkdir(backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const vaultPath = path.join(backupDir, 'maze-worker-secrets-' + stamp + '.vault');
  await writeFile(vaultPath, JSON.stringify(vault, null, 2) + '\n', { flag: 'wx', mode: 0o600 });

  process.stdout.write('\nENCRYPTED VAULT CREATED: ' + vaultPath + '\n');
  process.stdout.write('MASTER RECOVERY KEY (shown once; store offline, separately from the vault):\n');
  process.stdout.write(masterKey.toString('base64url') + '\n\n');
  process.stdout.write('Do not put the master key in the repository, Cloudflare, email, or chat. Keep a second secure copy.\n');
  if ((await ask('After safely storing the master key separately, type BACKED-UP to install the seven secrets: ')) !== 'BACKED-UP') {
    process.stdout.write('Installation cancelled. The encrypted vault remains at ' + vaultPath + '\n');
    return;
  }
  await install(secrets);
  process.stdout.write('\nRecovery command (run later from the repo root):\n');
  process.stdout.write('bash scripts/rotate-cloudflare-secrets.sh --restore "' + path.relative(process.cwd(), vaultPath) + '"\n');
}

async function restore(vaultPath) {
  const resolvedPath = path.resolve(vaultPath);
  const vault = JSON.parse(await readFile(resolvedPath, 'utf8'));
  const encodedKey = await readHidden('Enter the separate 32-byte master recovery key (hidden): ');
  const masterKey = Buffer.from(encodedKey.trim(), 'base64url');
  if (masterKey.length !== 32) throw new Error('Master recovery key must decode to exactly 32 bytes.');
  const secrets = decryptVault(vault, masterKey);
  process.stdout.write('Vault authenticated. Restoring seven secrets to Worker ' + WORKER + '.\n');
  if ((await ask('Type RESTORE to replace the current Worker secrets with the vault values: ')) !== 'RESTORE') {
    process.stdout.write('Restore cancelled; no secrets changed.\n');
    return;
  }
  await install(secrets);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--self-test') {
    const sample = Object.fromEntries(SECRET_NAMES.map((name) => [name, 'self-test-' + name]));
    const key = randomBytes(32);
    const roundTrip = decryptVault(encryptVault(sample, key), key);
    if (JSON.stringify(roundTrip) !== JSON.stringify(sample)) {
      throw new Error('Vault encryption/decryption self-test failed.');
    }
    process.stdout.write('Vault encryption/decryption self-test passed.\\n');
    return;
  }
  if (args[0] === '--help' || args[0] === '-h') {
    process.stdout.write('Create and install: node scripts/rotate-cloudflare-secrets.mjs\n');
    process.stdout.write('Restore from vault: node scripts/rotate-cloudflare-secrets.mjs --restore <vault-file>\n');
    process.stdout.write('Optional Worker override: WORKER_NAME=your-worker-name\n');
    return;
  }
  if (args[0] === '--restore') {
    if (!args[1]) throw new Error('Supply the path to the encrypted .vault file.');
    await restore(args[1]);
    return;
  }
  await createAndInstall();
}

main().catch((error) => {
  process.stderr.write('\nERROR: ' + (error?.message || String(error)) + '\n');
  process.stderr.write('If installation stopped part-way, keep the encrypted vault and use --restore to install all seven values consistently.\n');
  process.exitCode = 1;
});
