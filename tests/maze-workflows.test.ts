import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ConflictError,
  HouseholdStore,
  fingerprint,
  type KvClient,
  type StoredUserRecord,
} from '../server/storage.ts';
import { BUSINESS_VERTICALS } from '../src/shared/businessVerticals.ts';
import type { VendorListing } from '../src/shared/types.ts';

class MemoryKvClient implements KvClient {
  isRemote = false;
  private data = new Map<string, string>();
  private counters = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  async getMany(keys: string[]): Promise<Array<string | null>> {
    return keys.map((k) => (this.data.has(k) ? this.data.get(k)! : null));
  }

  async saveIfUnchanged(key: string, expectedFingerprint: string, value: string): Promise<void> {
    const current = this.data.has(key) ? this.data.get(key)! : null;
    if (fingerprint(current) !== expectedFingerprint) {
      throw new ConflictError('Concurrent modification');
    }
    this.data.set(key, value);
  }

  async countFailure(key: string, _windowSeconds: number): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }

  async secondsLeft(_key: string): Promise<number> {
    return 0;
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async setEx(key: string, value: string, _ttlSeconds: number): Promise<void> {
    this.data.set(key, value);
  }

  async bump(key: string): Promise<number> {
    const next = (this.counters.get(key) || 0) + 1;
    this.counters.set(key, next);
    return next;
  }
}

function makeTestUser(overrides: Partial<StoredUserRecord> = {}): StoredUserRecord {
  const now = new Date().toISOString();
  return {
    uid: 'usr_test_01',
    username: 'maze_tester',
    salt: '00112233445566778899aabbccddeeff',
    iterations: 200_000,
    hash: 'unused',
    admin: false,
    role: 'vendor',
    msg_visible: true,
    approved: true,
    email: 'tester@example.com',
    email_verified: true,
    pending: false,
    pending_email: null,
    created: now,
    created_ts: Math.floor(Date.now() / 1000),
    has_local_password: false,
    firebase_uid: 'fb_test_01',
    auth_provider: 'google',
    ...overrides,
  };
}

test('All 15 business verticals expose tailored quick actions for Events & Transport', () => {
  assert.equal(BUSINESS_VERTICALS.length, 15);
  for (const v of BUSINESS_VERTICALS) {
    assert.ok(Array.isArray(v.quickActions) && v.quickActions.length >= 3, `${v.id} missing quickActions`);
  }

  const eventsVertical = BUSINESS_VERTICALS.find((v) => v.id === 'Events & Planners');
  assert.ok(eventsVertical);
  const eventKinds = new Set(eventsVertical.quickActions?.map((q) => q.kind));
  assert.ok(eventKinds.has('event_publish_seats'));
  assert.ok(eventKinds.has('event_log_tickets'));
  assert.ok(eventKinds.has('event_setup_cost'));

  const transportVertical = BUSINESS_VERTICALS.find((v) => v.id === 'Travelling & Transport');
  assert.ok(transportVertical);
  const transportKinds = new Set(transportVertical.quickActions?.map((q) => q.kind));
  assert.ok(transportKinds.has('transport_add_route'));
  assert.ok(transportKinds.has('transport_dispatch'));
});

test('Events saveEvent & logEventTickets enforce bounds and ownership', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const organizer = makeTestUser({ uid: 'evt_owner', username: 'nairobi_events' });
  const otherUser = makeTestUser({ uid: 'other_user', username: 'other_org' });

  const futureDate = '2027-06-15';
  const saved = await store.saveEvent(organizer, {
    title: 'Nairobi Sunset Groove',
    category: 'Music & Culture',
    event_type: 'Concert',
    dress_code: 'All White',
    county: 'Nairobi',
    venue: 'Carnivore Gardens',
    event_date: futureDate,
    event_time: '17:00',
    entry_fee_kes: 1500,
    total_seats: 100,
    setup_cost_kes: 30000,
    organizer_name: 'Nairobi Events',
    description: 'Live Afro-soul evening',
  });

  assert.equal(saved.total_seats, 100);
  assert.equal(saved.tickets_sold, 0);
  assert.equal(saved.event_type, 'Concert');
  assert.equal(saved.dress_code, 'All White');
  const estimatedEarnings = (saved.total_seats || 0) * saved.entry_fee_kes;
  assert.equal(estimatedEarnings, 150_000);

  // Increment via delta
  const afterDelta = await store.logEventTickets(organizer, saved.id, { delta: 25 });
  assert.equal(afterDelta.tickets_sold, 25);

  // Clamp upper bound to total_seats
  const clampedHigh = await store.logEventTickets(organizer, saved.id, { tickets_sold: 999 });
  assert.equal(clampedHigh.tickets_sold, 100);

  // Clamp lower bound to 0
  const clampedLow = await store.logEventTickets(organizer, saved.id, { tickets_sold: -5 });
  assert.equal(clampedLow.tickets_sold, 0);

  // Reject non-owner edits
  await assert.rejects(
    () => store.logEventTickets(otherUser, saved.id, { tickets_sold: 10 }),
    (err: unknown) => (err as { status?: number })?.status === 403
  );
});

test('Optional E2EE disableVaultEnvelope validates passwordless confirm and clears vault safely', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const googleUser = makeTestUser({
    uid: 'fb_user_e2ee',
    has_local_password: false,
    auth_provider: 'google',
  });

  // Setup vault envelope manually via store
  await store.initializeVaultEnvelope(googleUser.uid, {
    vault_salt: 'aabbccddeeff00112233445566778899',
    wrapped_dek_pw: 'wrapped_pw_blob_0123456789abcdef0123456789abcdef',
    wrapped_dek_recovery: 'wrapped_rec_blob_0123456789abcdef0123456789abcdef',
    vault_ciphertext: 'cipher_blob_test',
  });

  const beforeDisable = await store.pullEncryptedVault(googleUser.uid);
  assert.equal(beforeDisable.exists, true);

  // Missing confirm must fail with 400
  await assert.rejects(
    () => store.disableVaultEnvelope(googleUser, {}),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  // Valid DISABLE confirmation removes vault cleanly
  const res = await store.disableVaultEnvelope(googleUser, { confirm: 'DISABLE' });
  assert.equal(res.ok, true);

  const afterDisable = await store.pullEncryptedVault(googleUser.uid);
  assert.equal(afterDisable.exists, false);
});

test('Transport operator listings filter accurately by SACCO name and route corridor', () => {
  const listings: VendorListing[] = [
    {
      id: 'l_1',
      vendor_uid: 'v1',
      vendor_username: 'mololine',
      shop_name: 'Mololine Classic',
      business_type: 'Travelling & Transport',
      county: 'Nakuru',
      town: 'Nakuru CBD',
      exact_location: 'Mololine Stage',
      product: 'Nairobi CBD -> Nakuru Stage',
      category: 'Travelling & Transport',
      unit: 'seat',
      price: 500,
      units_remaining: 9,
      custom_fields: {
        sacco_name: 'Mololine Services',
        route_corridor: 'Nairobi CBD -> Nakuru Stage',
        est_duration: '2h 45m',
      },
      allow_message: true,
      updated: '2026-12-01T10:00:00Z',
    },
    {
      id: 'l_2',
      vendor_uid: 'v2',
      vendor_username: 'ena',
      shop_name: 'ENA Coach',
      business_type: 'Travelling & Transport',
      county: 'Kisumu',
      town: 'Kisumu CBD',
      exact_location: 'Jomo Kenyatta Highway',
      product: 'Nairobi CBD -> Kisumu',
      category: 'Travelling & Transport',
      unit: 'seat',
      price: 1400,
      units_remaining: 18,
      custom_fields: {
        sacco_name: 'ENA Coach',
        route_corridor: 'Nairobi CBD -> Kisumu',
        est_duration: '6h 30m',
      },
      allow_message: true,
      updated: '2026-12-01T10:00:00Z',
    },
  ];

  const matchBySacco = (q: string) => {
    const lower = q.trim().toLowerCase();
    return listings.filter((v) => {
      const sacco = String(v.custom_fields?.sacco_name || '').toLowerCase();
      const route = String(v.custom_fields?.route_corridor || '').toLowerCase();
      return (
        v.shop_name.toLowerCase().includes(lower) ||
        sacco.includes(lower) ||
        route.includes(lower) ||
        v.product.toLowerCase().includes(lower)
      );
    });
  };

  assert.equal(matchBySacco('mololine').length, 1);
  assert.equal(matchBySacco('mololine')[0].custom_fields?.est_duration, '2h 45m');
  assert.equal(matchBySacco('kisumu').length, 1);
  assert.equal(matchBySacco('kisumu')[0].shop_name, 'ENA Coach');
});
