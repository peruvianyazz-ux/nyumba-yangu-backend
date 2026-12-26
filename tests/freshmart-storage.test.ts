import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createTwoBusinessEnv, seedOwnerBusiness } from './helpers/twoBusiness.ts';

test('0109 returns only Kileleshwa Freshmart to standard storage', () => {
  const { sqlite } = createTwoBusinessEnv();
  for (const [uid, shop] of [['fresh', 'Kileleshwa Freshmart '], ['other', 'Kileleshwa Homes'], ['bad', null]] as const) {
    seedOwnerBusiness(sqlite, { uid, token: `tok_${uid}` });
    sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(shop ? JSON.stringify({ shop_name: shop }) : 'not json', uid);
    sqlite.prepare("UPDATE vendor_states SET state_mode = 'tables' WHERE uid = ?").run(uid);
  }
  sqlite.exec(fs.readFileSync('migrations/0109_freshmart_standard_storage.sql', 'utf8'));
  const mode = (uid: string) => (sqlite.prepare('SELECT state_mode FROM vendor_states WHERE uid = ?').get(uid) as { state_mode: string }).state_mode;
  assert.deepEqual(['fresh', 'other', 'bad'].map(mode), ['json', 'tables', 'tables']);
});
