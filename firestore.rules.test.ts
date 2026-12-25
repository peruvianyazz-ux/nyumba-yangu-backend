import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

test('firestore.rules enforces Eight Pillars and Dirty Dozen protections', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    entities: Record<string, { properties: Record<string, { maxLength?: number; pattern?: string }> }>,
    firestore: Record<string, unknown>,
  };

  // Pillar 1 / Safety Net
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
  // Pillar 2 & 3: Validation helpers + ID poisoning guards
  assert.match(rules, /function isValidId\(id\)/);
  assert.match(rules, /function isValidPublicProfile\(data, userId\)/);
  assert.match(rules, /function isValidPrivateUserInfo\(data, userId\)/);
  assert.match(rules, /data\.keys\(\)\.hasAll\(/);
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  // Pillar 6: PII split isolation
  assert.ok(blueprint.firestore['/users/{userId}/public/{docId}']);
  assert.ok(blueprint.firestore['/users/{userId}/private/{docId}']);
  assert.match(rules, /match \/users\/\{userId\}\/private\/\{docId\}/);
  // Blueprint maxLength / pattern synchronicity
  assert.equal(blueprint.entities.PublicUserProfile.properties.username.maxLength, 30);
  assert.match(rules, /data\.username\.size\(\) <= 30/);
  assert.equal(blueprint.entities.PrivateUserInfo.properties.email.maxLength, 254);
  assert.match(rules, /data\.email\.size\(\) <= 254/);
  // Email verification & phone provider guard
  assert.match(rules, /email_verified == true/);
  assert.match(rules, /sign_in_provider == 'phone'/);
  // No client write to admins
  assert.match(rules, /match \/admins\/\{userId\}[\s\S]*allow create, update, delete: if false;/);
});

test('F-01 admin authorization: claims + admins-record path, legacy email retained only for the migration window', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');

  // Canonical replacement path: the custom claim set via the Admin SDK AND
  // a provisioned admins/{uid} document. Both must hold — the claim alone is
  // not sufficient, and neither the record alone is.
  assert.match(rules, /request\.auth\.token\.admin == true/);
  assert.match(
    rules,
    /request\.auth\.token\.admin == true\s*&&\s*exists\(\s*\/databases\/\$\(database\)\/documents\/admins\/\$\(request\.auth\.uid\)\s*\)/,
  );

  // The legacy hard-coded email fallback may exist ONLY during the stage-1
  // migration window and must carry the stage-2 removal marker. Stage 2
  // (security/f01-stage2-remove-legacy-email) inverts these assertions:
  // the address and the marker must be gone. Keep the window short.
  assert.match(rules, /LEGACY-F01: remove in stage 2/);
  assert.match(rules, /mazeverif@gmail\.com/);
});
