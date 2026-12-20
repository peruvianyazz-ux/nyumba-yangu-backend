#!/usr/bin/env node
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const WORKER = process.env.WORKER_NAME || "nyumba-yangu-backend";
const NAMES = [
  "DARAJA_KEK_SECRET", "CARD_ECR_KEK_SECRET", "ETIMS_KEK_SECRET",
  "MAZE_LICENSE_SECRET", "R2_SIGNING_SECRET", "AD_CLICK_SECRET", "PARTNER_CLICK_SECRET",
];
const ROOT = process.cwd();
const VAULT_DIR = resolve(ROOT, "secure-backups");
const rl = createInterface({ input, output });

function runWrangler(args, secret) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    input: secret ? `${secret}\n` : undefined,
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["pipe", "ignore", "ignore"],
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Wrangler command failed: wrangler ${args.join(" ")}. No secret value was printed. Check login/permissions and retry using the recovery vault.`);
  }
}

function deriveKey(masterKey, salt) {
  if (!/^[a-f0-9]{64}$/i.test(masterKey)) throw new Error("Master key must be the 64-character hexadecimal key printed during vault creation.");
  return scryptSync(masterKey, salt, 32, { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
}

function seal(payload, masterKey) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(masterKey, salt), nonce);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return {
    format: "maze-worker-secrets-v1",
    kdf: "scrypt-N131072-r8-p1",
    cipher: "aes-256-gcm",
    salt: salt.toString("base64"),
    nonce: nonce.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}

function unseal(vault, masterKey) {
  if (vault.format !== "maze-worker-secrets-v1" || vault.cipher !== "aes-256-gcm") throw new Error("Unsupported or invalid vault format.");
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(masterKey, Buffer.from(vault.salt, "base64")), Buffer.from(vault.nonce, "base64"));
  decipher.setAuthTag(Buffer.from(vault.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(vault.ciphertext, "base64")), decipher.final()]).toString("utf8"));
}

async function installAll(secrets) {
  const completed = [];
  for (const name of NAMES) {
    if (typeof secrets[name] !== "string" || secrets[name].length < 40) throw new Error(`Vault is missing a valid ${name} entry.`);
    runWrangler(["secret", "put", name, "--name", WORKER], secrets[name]);
    completed.push(name);
    console.log(`Installed: ${name}`);
  }
  const listed = spawnSync("npx", ["wrangler", "secret", "list", "--name", WORKER], {
    encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "ignore"],
  });
  const outputText = listed.stdout || "";
  const missing = NAMES.filter((name) => !outputText.includes(name));
  if (listed.status !== 0 || missing.length) {
    throw new Error(`Secret upload completed but name verification failed. Missing/unverified: ${missing.join(", ") || "unable to read list"}. Do not delete D1 keys. Keep the vault and master key; use --restore to retry.`);
  }
  console.log(`Verified all seven secret names on Worker: ${WORKER}`);
}

async function main() {
  const restoreIndex = process.argv.indexOf("--restore");
  if (restoreIndex !== -1) {
    const vaultPathArg = process.argv[restoreIndex + 1];
    if (!vaultPathArg) throw new Error("Usage: node scripts/rotate-cloudflare-secrets.mjs --restore <vault-file>");
    const vaultPath = resolve(ROOT, vaultPathArg);
    const key = await rl.question("Paste the offline master recovery key (64 hex characters): ");
    const payload = unseal(JSON.parse(readFileSync(vaultPath, "utf8")), key.trim());
    if (payload.worker !== WORKER || !payload.secrets) throw new Error("Vault Worker name does not match or secrets are missing.");
    console.log(`Restoring seven keys from encrypted vault to Worker ${WORKER}...`);
    await installAll(payload.secrets);
    console.log("Restore complete. Keep the encrypted vault and master key stored separately.");
    return;
  }

  console.log(`Worker target: ${WORKER}`);
  console.log("This replaces all seven signing/encryption keys. Existing encrypted M-Pesa, eTIMS, card/ECR and STK profile credentials may need re-entry; previously issued licence tokens must be reissued; old signed click/storage links expire or stop validating.");
  console.log("No D1 rows will be deleted by this script.");
  const confirm = await rl.question('Type ROTATE to generate the keys, create the encrypted recovery vault, and install them: ');
  if (confirm.trim() !== "ROTATE") { console.log("Cancelled; nothing changed."); return; }

  runWrangler(["secret", "list", "--name", WORKER]);
  const secrets = Object.fromEntries(NAMES.map((name) => [name, randomBytes(48).toString("base64")]));
  const masterKey = randomBytes(32).toString("hex");
  const payload = { worker: WORKER, createdAt: new Date().toISOString(), keyVersion: 1, secrets };
  mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
  const vaultPath = resolve(VAULT_DIR, `maze-worker-secrets-${new Date().toISOString().replace(/[:.]/g, "-")}.vault`);
  const vaultContents = JSON.stringify(seal(payload, masterKey), null, 2) + "\n";
  writeFileSync(vaultPath, vaultContents, { mode: 0o600, flag: "wx" });
  chmodSync(vaultPath, 0o600);

  console.log("\nRECOVERY MASTER KEY — COPY IT NOW; IT WILL NOT BE SAVED IN THE REPOSITORY OR VAULT:");
  console.log(masterKey);
  console.log("\nStore that master key offline, separately from this encrypted vault. Recommended: write it on paper and keep it in a locked/safe location, or store it in a trusted password manager. Do not email it or put it in GitHub.");
  console.log(`Encrypted vault saved locally: ${vaultPath}`);
  console.log("Keep a second copy of the .vault file on an encrypted USB or secure backup location.");
  console.log("\nUploading the seven keys to Cloudflare...");
  await installAll(secrets);
  console.log("\nSUCCESS: all seven Worker secret names verified. Keep the vault and master key separately.");
  console.log("Do not delete the old D1 key records until the app checks and credential re-entry are complete.");
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Secret operation failed.");
  process.exitCode = 1;
} finally {
  rl.close();
}
