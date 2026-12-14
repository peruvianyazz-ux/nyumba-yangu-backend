import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  redactSecretMatch,
  scanRepositoryForSecrets,
  scanTextForSecrets,
} from '../scripts/scan-secrets.ts';

function extractAndroidPreflightFromWorkflow(workflowText: string): string {
  const startMarker = '# --- BEGIN ANDROID SIGNING PREFLIGHT ---';
  const endMarker = '# --- END ANDROID SIGNING PREFLIGHT ---';
  const startIdx = workflowText.indexOf(startMarker);
  const endIdx = workflowText.indexOf(endMarker);
  assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx, 'Preflight markers missing in build-apps.yml');

  const rawBlock = workflowText.slice(startIdx, endIdx + endMarker.length);
  return rawBlock
    .split(/\r?\n/)
    .map((line) => line.replace(/^ {10}/, ''))
    .join('\n');
}

function runWorkflowPreflight(opts: {
  preflightScript: string;
  env: Record<string, string | undefined>;
  mockKeytoolExitCode?: number;
}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-h7-preflight-'));
  const binDir = path.join(tmpDir, 'bin');
  const runnerTemp = path.join(tmpDir, 'runner-temp');
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(runnerTemp, { recursive: true });

  const keytoolLog = path.join(tmpDir, 'keytool-args.txt');
  const keytoolStub = path.join(binDir, 'keytool');
  fs.writeFileSync(
    keytoolStub,
    `#!/usr/bin/env bash
printf '%s\\n' "$*" > ${JSON.stringify(keytoolLog)}
test -n "\${ANDROID_KEYSTORE_PASSWORD:-}"
exit ${opts.mockKeytoolExitCode ?? 0}
`,
    'utf8'
  );
  fs.chmodSync(keytoolStub, 0o755);

  const scriptBody = `
set -eo pipefail
KEYSTORE_PATH="\${RUNNER_TEMP:-/tmp}/maze-release.keystore"
cleanup_keystore() {
  rm -f "$KEYSTORE_PATH"
}
trap cleanup_keystore EXIT
${opts.preflightScript}
echo "RESULT_SIGNING_MODE=$SIGNING_MODE"
echo "KEYSTORE_EXISTS=$(test -f "$KEYSTORE_PATH" && echo yes || echo no)"
`;

  const childEnv: Record<string, string> = {
    PATH: `${binDir}:${process.env.PATH || '/usr/bin:/bin'}`,
    RUNNER_TEMP: runnerTemp,
  };
  for (const [k, v] of Object.entries(opts.env)) {
    if (v !== undefined) {
      childEnv[k] = v;
    }
  }

  try {
    const res = spawnSync('bash', ['-c', scriptBody], {
      encoding: 'utf8',
      env: childEnv,
    });
    const keytoolArgs = fs.existsSync(keytoolLog)
      ? fs.readFileSync(keytoolLog, 'utf8').trim()
      : '';
    const leftoverKeystore = fs.existsSync(path.join(runnerTemp, 'maze-release.keystore'));
    return {
      status: res.status,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
      keytoolArgs,
      leftoverKeystore,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test('H7.1: scan-secrets catches keytool and apksigner inline passwords in single/multi-line, quoted, and = forms', () => {
  const secretA = 'Super' + 'KeyPass99';
  const secretB = 'ApkSign' + 'Secret42';
  const secretC = 'spaced ' + 'secret 77';
  const storeFlag = '-store' + 'pass';
  const keyFlag = '-key' + 'pass';
  const destStoreFlag = '-deststore' + 'pass';
  const ksPassFlag = '--ks-' + 'pass';
  const keyPassFlag = '--key-' + 'pass';

  const syntheticWorkflow = [
    'keytool -genkeypair -keystore /tmp/a.keystore \\',
    `  ${storeFlag} ${secretA} ${keyFlag}=${secretB}`,
    `keytool -importkeystore ${destStoreFlag} "${secretC}"`,
    'apksigner sign --ks /tmp/a.keystore \\',
    `  ${ksPassFlag} ${'pass:' + secretA} ${keyPassFlag}=${'pass:' + secretB}`,
    `apksigner sign ${ksPassFlag} "${'pass:' + secretC}" ${keyPassFlag} '${'pass:' + secretB}'`,
    `apksigner sign ${ksPassFlag} ${'pass:"' + secretC + '"'} ${keyPassFlag} ${secretA}`,
  ].join('\n');

  const findings = scanTextForSecrets('.github/workflows/test-signing.yml', syntheticWorkflow);
  assert.equal(findings.length, 9);

  const ruleIds = new Set(findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has('KEYTOOL_INLINE_PASSWORD'));
  assert.ok(ruleIds.has('APKSIGNER_INLINE_PASSWORD'));

  for (const finding of findings) {
    assert.equal(finding.redactedMatch.includes(secretA), false);
    assert.equal(finding.redactedMatch.includes(secretB), false);
    assert.equal(finding.redactedMatch.includes(secretC), false);
    assert.ok(finding.redactedMatch.includes('****') || finding.redactedMatch === '[REDACTED]');
  }
  assert.equal(redactSecretMatch(secretA), 'Supe****ss99');
});

test('H7.2: scan-secrets allows env/file/stdin/var/placeholder keytool & apksigner forms and passes full repository scan', () => {
  const safeSnippet = [
    'keytool -list -keystore "$KEYSTORE_PATH" -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS"',
    'keytool -list -keystore "$KEYSTORE_PATH" -storepass:file /run/secrets/storepass',
    'keytool -genkeypair -storepass "$KEYSTORE_PASS" -keypass "${KEY_PASS}"',
    'keytool -genkeypair -storepass <YOUR_KEYSTORE_PASSWORD> -keypass PLACEHOLDER',
    'apksigner sign --ks "$KEYSTORE_PATH" --ks-pass env:ANDROID_KEYSTORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD',
    'apksigner sign --ks "$KEYSTORE_PATH" --ks-pass file:/run/secrets/ks.pass --key-pass stdin',
    'apksigner sign --ks "$KEYSTORE_PATH" --ks-pass pass:$MY_PASS --key-pass pass:${{ secrets.ANDROID_KEY_PASSWORD }}',
    'apksigner sign --ks "$KEYSTORE_PATH" --ks-pass pass:<KEYSTORE_PASSWORD>',
  ].join('\n');

  const safeFindings = scanTextForSecrets('docs/example.md', safeSnippet);
  assert.equal(safeFindings.length, 0);

  const repoScan = scanRepositoryForSecrets();
  assert.equal(
    repoScan.ok,
    true,
    `Expected 0 findings across repository, got: ${JSON.stringify(repoScan.findings)}`
  );
  assert.equal(repoScan.findings.length, 0);
});

test('H7.3: build-apps.yml uses GitHub secrets for permanent release signing, rejects missing secrets on tags, and allows debug only on manual runs', () => {
  const workflowPath = path.join(process.cwd(), '.github', 'workflows', 'build-apps.yml');
  const workflowText = fs.readFileSync(workflowPath, 'utf8');

  // Hardcoded password & ephemeral keystore generation deleted
  const oldHardcoded = 'maze' + '123456';
  assert.equal(workflowText.includes(oldHardcoded), false);
  assert.equal(workflowText.includes('keytool -genkeypair'), false);
  assert.equal(workflowText.includes('/tmp/maze-ci.keystore'), false);
  assert.equal(workflowText.includes('--ks-pass pass:'), false);
  assert.equal(workflowText.includes('--key-pass pass:'), false);

  // Permanent GitHub secrets & env: password specifiers wired
  for (const required of [
    'secrets.ANDROID_KEYSTORE_BASE64',
    'secrets.ANDROID_KEYSTORE_PASSWORD',
    'secrets.ANDROID_KEY_ALIAS',
    'secrets.ANDROID_KEY_PASSWORD',
    '-storepass:env ANDROID_KEYSTORE_PASSWORD',
    '--ks-pass env:ANDROID_KEYSTORE_PASSWORD',
    '--key-pass env:ANDROID_KEY_PASSWORD',
    'apksigner" verify',
    'assembleRelease',
    'assembleDebug',
  ]) {
    assert.ok(workflowText.includes(required), `build-apps.yml missing required token: ${required}`);
  }

  const preflight = extractAndroidPreflightFromWorkflow(workflowText);

  // 1. Tag push with no secrets -> FAIL
  const tagMissing = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF: 'refs/tags/v1.0.0',
    },
  });
  assert.notEqual(tagMissing.status, 0);
  assert.match(tagMissing.stderr, /Release tag builds require permanent Android signing secrets/);

  // 2. Tag push with partial secrets (3/4) -> FAIL
  const tagPartial = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF: 'refs/tags/V2.0.0',
      ANDROID_KEYSTORE_BASE64: Buffer.from('synthetic-keystore-bytes').toString('base64'),
      ANDROID_KEYSTORE_PASSWORD: 'synthetic-store-pw',
      ANDROID_KEY_ALIAS: 'maze',
    },
  });
  assert.notEqual(tagPartial.status, 0);
  assert.match(tagPartial.stderr, /ANDROID_KEY_PASSWORD/);

  // 3. Manual dispatch targeted at a tag without secrets -> FAIL
  const manualTagMissing = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF: 'refs/tags/v1.0.1',
    },
  });
  assert.notEqual(manualTagMissing.status, 0);

  // 4. Manual dispatch on branch with partial secrets -> FAIL
  const manualPartial = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF: 'refs/heads/main',
      ANDROID_KEYSTORE_BASE64: Buffer.from('synthetic-keystore-bytes').toString('base64'),
      ANDROID_KEY_ALIAS: 'maze',
    },
  });
  assert.notEqual(manualPartial.status, 0);
  assert.match(manualPartial.stderr, /Partial Android signing secrets/);

  // 5. Manual dispatch on branch with 0 secrets -> DEBUG mode allowed
  const manualDebug = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF: 'refs/heads/main',
    },
  });
  assert.equal(manualDebug.status, 0);
  assert.match(manualDebug.stdout, /RESULT_SIGNING_MODE=debug/);
  assert.match(manualDebug.stdout, /KEYSTORE_EXISTS=no/);

  // 6. Tag push with all 4 secrets -> RELEASE mode, keytool verified via -storepass:env, keystore cleaned on exit
  const tagRelease = runWorkflowPreflight({
    preflightScript: preflight,
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF: 'refs/tags/v1.0.0',
      ANDROID_KEYSTORE_BASE64: Buffer.from('synthetic-keystore-payload').toString('base64'),
      ANDROID_KEYSTORE_PASSWORD: 'synthetic-store-pw',
      ANDROID_KEY_ALIAS: 'maze',
      ANDROID_KEY_PASSWORD: 'synthetic-key-pw',
    },
  });
  assert.equal(tagRelease.status, 0);
  assert.match(tagRelease.stdout, /RESULT_SIGNING_MODE=release/);
  assert.match(tagRelease.stdout, /KEYSTORE_EXISTS=yes/);
  assert.match(tagRelease.keytoolArgs, /-storepass:env ANDROID_KEYSTORE_PASSWORD/);
  assert.match(tagRelease.keytoolArgs, /-alias maze/);
  assert.equal(tagRelease.leftoverKeystore, false);

  // 7. Tag push with wrong password/alias (keytool fails) -> FAIL & cleans up keystore
  const tagBadKeystore = runWorkflowPreflight({
    preflightScript: preflight,
    mockKeytoolExitCode: 1,
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF: 'refs/tags/v1.0.0',
      ANDROID_KEYSTORE_BASE64: Buffer.from('synthetic-keystore-payload').toString('base64'),
      ANDROID_KEYSTORE_PASSWORD: 'wrong-store-pw',
      ANDROID_KEY_ALIAS: 'maze',
      ANDROID_KEY_PASSWORD: 'wrong-key-pw',
    },
  });
  assert.notEqual(tagBadKeystore.status, 0);
  assert.equal(tagBadKeystore.leftoverKeystore, false);
});

test('H7.4: owner keystore runbook exists, .gitignore ignores keystore files, and no keystore is committed', () => {
  const root = process.cwd();
  const docPath = path.join(root, 'docs', 'ANDROID_RELEASE_SIGNING.md');
  assert.equal(fs.existsSync(docPath), true);
  const docText = fs.readFileSync(docPath, 'utf8');

  for (const section of [
    'keytool -genkeypair',
    'Encrypted Backup',
    'ANDROID_KEYSTORE_BASE64',
    'ANDROID_KEYSTORE_PASSWORD',
    'ANDROID_KEY_ALIAS',
    'ANDROID_KEY_PASSWORD',
    'apksigner verify',
  ]) {
    assert.ok(docText.includes(section), `ANDROID_RELEASE_SIGNING.md missing: ${section}`);
  }

  const gitignoreLines = fs
    .readFileSync(path.join(root, '.gitignore'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());
  assert.ok(gitignoreLines.includes('*.keystore'));
  assert.ok(gitignoreLines.includes('*.jks'));

  const skipDirs = new Set(['node_modules', '.git', 'dist', '.wrangler']);
  const committedKeystores: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(keystore|jks)$/i.test(entry.name)) {
        committedKeystores.push(path.relative(root, full));
      }
    }
  };
  walk(root);
  assert.deepEqual(committedKeystores, []);
});
