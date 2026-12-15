import assert from 'node:assert/strict';
import test from 'node:test';

// Task 04A-2: the till keeps the staff token for the tab and attaches it to API calls.

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return Array.from(this.m.keys())[i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}

function install() {
  const events: Array<{ type: string; message?: string }> = [];
  (globalThis as Record<string, unknown>).sessionStorage = new MemStorage();
  (globalThis as Record<string, unknown>).localStorage = new MemStorage();
  (globalThis as Record<string, unknown>).window = {
    location: { origin: 'http://localhost:3000', protocol: 'http:', hostname: 'localhost', port: '3000' },
    dispatchEvent: (ev: { type: string; detail?: { message?: string } }) => {
      events.push({ type: ev.type, message: ev.detail?.message });
      return true;
    },
  };
  return events;
}

async function fresh() {
  const events = install();
  const mod = await import(`../src/lib/staffSession.ts?${Math.random()}`);
  return { events, mod: mod as typeof import('../src/lib/staffSession.ts') };
}

test('04A-2: token is stored per business, read back after a reload, and cleared', async () => {
  const { mod } = await fresh();
  assert.equal(mod.currentStaffToken(), null);
  mod.setStaffToken('biz_1', 'stf1.a.b');
  assert.equal(mod.currentStaffToken(), 'stf1.a.b');
  assert.equal(mod.loadStaffToken('biz_1'), 'stf1.a.b');
  // simulate a page reload: new module instance, same sessionStorage
  const reloaded = (await import(`../src/lib/staffSession.ts?${Math.random()}`)) as typeof mod;
  assert.equal(reloaded.currentStaffToken(), 'stf1.a.b');
  mod.clearStaffToken('biz_1');
  assert.equal(mod.currentStaffToken(), null);
  mod.setStaffToken('biz_1', 'stf1.c.d');
  mod.setStaffToken('biz_1', null);
  assert.equal(mod.currentStaffToken(), null, 'setting null clears');
  mod.setStaffToken('biz_2', 'stf1.e.f');
  mod.clearStaffToken();
  assert.equal(mod.currentStaffToken(), null, 'sign-out clears every business');
});

test('04A-2: staff-token errors are recognised and clear the token without a sign-out event', async () => {
  const { mod, events } = await fresh();
  assert.equal(mod.isStaffTokenErrorCode('STAFF_TOKEN_INVALID'), true);
  assert.equal(mod.isStaffTokenErrorCode('STAFF_TOKEN_REQUIRED'), true);
  assert.equal(mod.isStaffTokenErrorCode('UNAUTHORIZED'), false);
  assert.equal(mod.isStaffTokenErrorCode(undefined), false);
  mod.setStaffToken('biz_1', 'stf1.a.b');
  mod.reportStaffTokenRejected('Staff session expired.');
  assert.equal(mod.currentStaffToken(), null);
  assert.deepEqual(events.map((e) => e.type), ['maze:staff-token-invalid']);
  assert.ok(!events.some((e) => e.type === 'maze:unauthorized'));
});

test('04A-2: till requests attach x-staff-token only while a staff token is held, and a 401 staff error never signs the owner out', async () => {
  const events = install();
  // Same module instance v2Fetch uses (no cache-busting query), so the test sees what it sees.
  const mod = await import('../src/lib/staffSession.ts');
  mod.clearStaffToken();
  const calls: Array<Record<string, string>> = [];
  (globalThis as Record<string, unknown>).fetch = async (_u: string, init: { headers: Record<string, string> }) => {
    calls.push({ ...init.headers });
    const staffRejected = init.headers['x-staff-token'] === 'stf1.bad.bad';
    return new Response(
      JSON.stringify(staffRejected ? { error: 'Staff session expired.', code: 'STAFF_TOKEN_INVALID' } : { ok: true }),
      { status: staffRejected ? 401 : 200, headers: { 'content-type': 'application/json' } }
    );
  };
  const { v2Request } = await import('../src/lib/v2Fetch.ts');
  await v2Request({ method: 'GET', path: '/api/v2/ping', token: 'owner-session' }).catch(() => null);
  assert.equal(calls[0]['x-staff-token'], undefined);

  mod.setStaffToken('biz_1', 'stf1.good.good');
  await v2Request({ method: 'GET', path: '/api/v2/ping', token: 'owner-session' }).catch(() => null);
  assert.equal(calls[1]['x-staff-token'], 'stf1.good.good');

  mod.setStaffToken('biz_1', 'stf1.bad.bad');
  await assert.rejects(() => v2Request({ method: 'GET', path: '/api/v2/ping', token: 'owner-session' }));
  assert.ok(events.some((e) => e.type === 'maze:staff-token-invalid'));
  assert.ok(!events.some((e) => e.type === 'maze:unauthorized'), 'owner stays signed in');
  assert.equal(mod.currentStaffToken(), null);
});
