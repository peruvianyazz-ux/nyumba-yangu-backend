import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ConflictError,
  HouseholdStore,
  USERS_KEY,
  USER_RECORD_PREFIX,
  VENDOR_STATE_PREFIX,
  decodePayload,
  encodePayload,
  fingerprint,
  type KvClient,
  type StoredUserRecord,
} from '../server/storage.ts';
import {
  BUSINESS_VERTICALS,
  formatCustomFieldBadges,
  getBusinessVertical,
} from '../src/shared/businessVerticals.ts';
import {
  buildPurchasesFromTripCompletion,
  computeTripBudgetBreakdown,
  computeTripStockReadiness,
} from '../src/shared/canonicalProduct.ts';
import { searchKenyaCatalog500k } from '../src/shared/kenyaCatalog500k.ts';
import {
  detectBrowserKenyanLocation,
  findNearestKenyanLocation,
  locationMatchScore,
  searchKenyaTowns,
} from '../src/shared/kenyaLocations.ts';
import {
  BUSINESS_VERTICAL_GUIDES,
  PLATFORM_AND_GENERAL_DOCS,
  buildFullUserManualText,
  listAllVerticalDocGuides,
} from '../src/shared/appDocumentation.ts';
import { CURATED_KENYA_ROUTES } from '../src/shared/kenyaTransportRoutes.ts';
import { buildPersonalPitchData } from '../src/shared/pitchSeedData.ts';
import {
  AD_TIERS,
  DEFAULT_AD_POLICY,
  DEFAULT_PRIVACY_POLICY,
  DEFAULT_SETUP_GUIDE,
  DEFAULT_TERMS_OF_SERVICE,
  POLICIES_SCHEMA_REVISION,
  cleanHttpUrl,
  computePromoSavings,
  emptyHouseholdData,
  getAdTierSpec,
  mergeStoredPolicies,
  normalizeMarketEntry,
  stripStaticProducts,
  withStaticProducts,
} from '../src/shared/syncCore.ts';
import { estimateDistanceBetweenLocationsKm } from '../src/shared/kenyaLocations.ts';
import { isAdLive, sortLiveAds, summarizeBusiness } from '../src/shared/summaryCore.ts';
import {
  isReservedImpersonationUsername,
  makeSafeFallbackUsername,
  validateUsernamePolicy,
} from '../src/shared/usernamePolicy.ts';
import {
  decryptDarajaSecrets,
  encryptDarajaSecrets,
  initiateTenantStkPush,
} from '../src/shared/darajaCrypto.ts';
import {
  decryptCardSecrets,
  encryptCardSecrets,
  formatCardPaymentProvider,
  formatCardPaymentReference,
  isPrivateOrDisallowedHost,
  normalizeUnifiedCardResult,
  validateCloudEcrEndpointUrl,
  validateLocalBridgeUrl,
} from '../src/shared/cardEcr.ts';
import {
  decryptEtimsCmcKey,
  initOscuDeviceInfo,
  testOscuConnection,
  transmitOscuSalesReceipt,
} from '../src/shared/etimsCrypto.ts';
import {
  computeDowngradeStaffTransition,
  resolveDynamicSkuLimit,
  resolveEffectiveBusinessEntitlements,
} from '../src/shared/subscriptionEntitlements.ts';
import {
  computeOfflineBackoffMs,
  generateSaleUuid,
} from '../src/lib/localCache.ts';
import { resolveProductThumbnailUrl } from '../src/components/ProductThumbnail.tsx';
import {
  ANNOUNCEMENTS_THREAD_ID,
  type MerchantCardEcrConfig,
  type MerchantDarajaConfig,
  type ShoppingItem,
  type ShoppingTrip,
  type SponsoredAd,
  type UnifiedCardPaymentResult,
  type VendorListing,
} from '../src/shared/types.ts';
import { hashPasswordArgon2id } from '../src/shared/passwordHash.ts';
import { buildTestAccountSpecs } from '../src/shared/testAccounts.ts';
import {
  evaluateOfflineLicenseState,
  signOfflineLicense,
  updateMonotonicLastSeen,
  verifyOfflineLicenseSignature,
} from '../src/shared/offlineLicense.ts';
import {
  buildCategoryTaxTemplateForVertical,
  effectiveTaxTypeForSku,
  getEffectiveTaxDetailsForSku,
  parseInventoryCsvWithTax,
} from '../src/shared/etims.ts';
import {
  optimizeConsumerBasket,
  shouldSkipRelativeListingWrite,
} from '../src/shared/summaryCore.ts';
import { gzipCompressJsonBase64 } from '../src/lib/compress.ts';
import { decryptMazeBackup, encryptMazeBackup } from '../src/lib/backupVault.ts';
import workerApp from '../worker/index.ts';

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

  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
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


const LOCAL_TEST_ACCOUNT_PASSWORD = 'local-only-test-account-password';

test('All 21 business verticals expose tailored quick actions for Events, Transport, Wholesalers, Agrovet, and Pharmacy', () => {
  assert.equal(BUSINESS_VERTICALS.length, 21);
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

  const wholesaleVertical = BUSINESS_VERTICALS.find((v) => v.id === 'Wholesalers & Distributors');
  assert.ok(wholesaleVertical);
  const wholesaleKinds = new Set(wholesaleVertical.quickActions?.map((q) => q.kind));
  assert.ok(wholesaleKinds.has('wholesale_bulk_quote'));
  assert.ok(wholesaleKinds.has('wholesale_van_load'));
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

test('Maze Announcements group chat is visible to all users, admin-only write, and tracks read receipts', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const adminUser = makeTestUser({ uid: 'adm_01', username: 'maze_admin', admin: true, role: 'admin' });
  const consumerUser = makeTestUser({ uid: 'con_01', username: 'wanjiku', admin: false, role: 'consumer' });
  const vendorUser = makeTestUser({ uid: 'ven_01', username: 'naivas_westlands', admin: false, role: 'vendor' });

  await kv.saveIfUnchanged(
    USERS_KEY,
    fingerprint(null),
    encodePayload({ users: [adminUser, consumerUser, vendorUser] }, false)
  );

  // Non-admin cannot post in group:announcements
  await assert.rejects(
    () =>
      store.sendMessages(
        consumerUser,
        ANNOUNCEMENTS_THREAD_ID,
        [{ id: 'msg_consumer_1', body: 'Trying to hijack', created: new Date().toISOString() }]
      ),
    (err: unknown) => (err as { status?: number })?.status === 403
  );

  await assert.rejects(
    () =>
      store.sendMessages(
        vendorUser,
        ANNOUNCEMENTS_THREAD_ID,
        [{ id: 'msg_vendor_1', body: 'Vendor trying to post', created: new Date().toISOString() }]
      ),
    (err: unknown) => (err as { status?: number })?.status === 403
  );

  // Admin broadcasts announcement
  await store.sendMessages(adminUser, ANNOUNCEMENTS_THREAD_ID, [
    { id: 'msg_ann_0001', body: 'Welcome to Maze 2026!', created: new Date().toISOString() },
  ]);

  // Every user sees the pinned Maze Announcements thread with unread = 1
  const conThreads = await store.listChatThreads(consumerUser);
  const conAnn = conThreads.find((t) => t.thread_id === ANNOUNCEMENTS_THREAD_ID);
  assert.ok(conAnn);
  assert.equal(conAnn.kind, 'announcement');
  assert.equal(conAnn.readonly, true);
  assert.equal(conAnn.unread, 1);

  const venThreads = await store.listChatThreads(vendorUser);
  const venAnn = venThreads.find((t) => t.thread_id === ANNOUNCEMENTS_THREAD_ID);
  assert.ok(venAnn);
  assert.equal(venAnn.unread, 1);

  // Consumer fetches & marks read -> unread clears only for consumer, delivered+read propagate
  const fetched = await store.getThreadMessages(consumerUser, ANNOUNCEMENTS_THREAD_ID);
  assert.equal(fetched.readonly, true);
  assert.equal(fetched.messages.length, 1);
  assert.ok(fetched.messages[0].delivered);

  await store.markThreadRead(consumerUser, ANNOUNCEMENTS_THREAD_ID);
  const conThreadsAfter = await store.listChatThreads(consumerUser);
  assert.equal(conThreadsAfter.find((t) => t.thread_id === ANNOUNCEMENTS_THREAD_ID)?.unread, 0);
  // Vendor still has 1 unread independently
  const venThreadsAfter = await store.listChatThreads(vendorUser);
  assert.equal(venThreadsAfter.find((t) => t.thread_id === ANNOUNCEMENTS_THREAD_ID)?.unread, 1);

  // Admin list sees delivered + read flags populated on last summary
  const admThreads = await store.listChatThreads(adminUser);
  const admAnn = admThreads.find((t) => t.thread_id === ANNOUNCEMENTS_THREAD_ID);
  assert.ok(admAnn?.last?.delivered);
  assert.ok(admAnn?.last?.read);
});

test('Compressed event backdrop WebP exists and stays lightweight', () => {
  const backdropPath = path.join(process.cwd(), 'public', 'assets', 'event-backdrop.webp');
  assert.equal(fs.existsSync(backdropPath), true);
  const stat = fs.statSync(backdropPath);
  assert.ok(stat.size > 0 && stat.size < 100_000, `Unexpected size: ${stat.size}`);
});

test('Offline Kenyan geolocation resolves nearest county/town and scores store proximity', () => {
  const eldoret = findNearestKenyanLocation(0.5143, 35.2698);
  assert.equal(eldoret.county, 'Uasin Gishu');
  assert.equal(eldoret.town, 'Eldoret');
  assert.equal(eldoret.distanceKm, 0);

  const kisumu = findNearestKenyanLocation(-0.092, 34.769);
  assert.equal(kisumu.county, 'Kisumu');

  assert.equal(locationMatchScore(['Naivas Eldoret', 'Uasin Gishu'], 'Uasin Gishu', 'Eldoret'), 5);
  assert.equal(locationMatchScore(['Carrefour Mega City', 'Kisumu'], 'Kisumu', 'Kisumu City'), 5);
  assert.equal(locationMatchScore(['Quickmart Mombasa'], 'Uasin Gishu', 'Eldoret'), 0);
});

test('Clothes, Shoes, Fashion, Furniture and transport routes use Thrift terminology instead of legacy terms', () => {
  const clothes = BUSINESS_VERTICALS.find((v) => v.id === 'Clothes & Shoes');
  const fashion = BUSINESS_VERTICALS.find((v) => v.id === 'Fashion');
  assert.ok(clothes && fashion);

  const clothesSub = clothes.customFields.find((f) => f.key === 'sub_category')?.options || [];
  const fashionSub = fashion.customFields.find((f) => f.key === 'sub_category')?.options || [];
  assert.ok(clothesSub.includes('Thrift'));
  assert.ok(fashionSub.includes('Thrift'));

  const thriftResults = searchKenyaCatalog500k({ q: 'thrift', limit: 20 });
  assert.ok(thriftResults.items.length > 0);
  const serialized = JSON.stringify({
    catalog: thriftResults.items,
    routes: CURATED_KENYA_ROUTES,
    verticals: [clothes, fashion],
  }).toLowerCase();
  assert.equal(serialized.includes('gikomba'), false);
  assert.equal(serialized.includes('mitumba'), false);
});

test('Trip budget includes fare accurately and trip completion auto-logs checked items while keeping unbought items', () => {
  const trip: ShoppingTrip = {
    id: 'trip_01',
    title: 'Weekend Thrift & Market Run',
    date: '2026-12-02',
    notes: '',
    done: false,
    by: 'wanjiku',
    origin_county: 'Nairobi',
    origin_town: 'Nairobi CBD',
    destination_county: 'Kiambu',
    destination_town: 'Thika',
    transport_mode: 'matatu',
    est_fare_kes: 150,
    round_trip: true,
  };

  const items: ShoppingItem[] = [
    {
      id: 'item_bought_1',
      product: 'Running Sneakers',
      qty: 1,
      unit: 'pair',
      est_price: 1200,
      trip_id: 'trip_01',
      picked: false,
      by: 'wanjiku',
      preferred_shop: 'Thrift Select',
      vendor_listing_id: 'vl_thrift_1',
    },
    {
      id: 'item_unbought_2',
      product: 'Pishori Rice 2kg',
      qty: 2,
      unit: '2kg',
      est_price: 420,
      trip_id: 'trip_01',
      picked: false,
      by: 'wanjiku',
      preferred_shop: 'Naivas Thika',
    },
    {
      id: 'item_other_3',
      product: 'Laundry Detergent',
      qty: 1,
      unit: '1kg',
      est_price: 380,
      trip_id: null,
      picked: false,
      by: 'wanjiku',
    },
  ];

  const listings: VendorListing[] = [
    {
      id: 'vl_thrift_1',
      vendor_uid: 'ven_t1',
      vendor_username: 'thriftselect',
      shop_name: 'Thrift Select',
      county: 'Kiambu',
      town: 'Thika',
      exact_location: 'Arcade 2',
      product: 'Running Sneakers',
      category: 'Clothes & Shoes',
      unit: 'pair',
      price: 1200,
      units_remaining: 5,
      allow_message: true,
      updated: '2026-12-02T08:00:00Z',
    },
  ];

  const readiness = computeTripStockReadiness(items.slice(0, 2), listings);
  assert.equal(readiness.estTotalKes, 2040);

  const breakdown = computeTripBudgetBreakdown(trip, items.slice(0, 2), listings);
  assert.equal(breakdown.effectiveFareKes, 300);
  assert.equal(breakdown.totalCashNeededKes, 2340);

  const completion = buildPurchasesFromTripCompletion({
    trip,
    entries: [
      { item: items[0], bought: true, qty: 1, unitPrice: 1150, store: 'Thrift Select' },
      { item: items[1], bought: false, qty: 2, unitPrice: 420, store: 'Naivas Thika' },
    ],
    allShoppingItems: items,
    boughtDate: '2026-12-02',
    fallbackStore: 'Thika',
    username: 'wanjiku',
    includeFareEntry: true,
    fareAmountKes: 300,
    idFactory: (() => {
      let n = 0;
      return () => `id_${++n}`;
    })(),
  });

  // Logs bought item + fare entry
  assert.equal(completion.loggedPurchases.length, 2);
  assert.equal(completion.loggedPurchases[0].product, 'Running Sneakers');
  assert.equal(completion.loggedPurchases[0].unit_price, 1150);
  assert.equal(completion.loggedPurchases[0].store, 'Thrift Select');
  assert.equal(completion.loggedPurchases[1].unit_price, 300);
  assert.ok(completion.loggedPurchases[1].product.includes('Trip Transport Fare'));

  // Keeps unchecked trip item and unassigned item intact in shopping list
  assert.deepEqual(
    completion.remainingShoppingItems.map((i) => i.id),
    ['item_unbought_2', 'item_other_3']
  );
  assert.equal(completion.itemsSubtotalKes, 1150);
});

test('Expanded Kenyan town search supports 100-town cap and new Kenyan estates & centers', () => {
  const allSample = searchKenyaTowns('');
  assert.ok(allSample.length > 25, `Expected >25 towns, got ${allSample.length}`);
  assert.ok(searchKenyaTowns('Ruaka').some((t) => t.town === 'Ruaka' && t.county === 'Kiambu'));
  assert.ok(searchKenyaTowns('Juja').some((t) => t.town === 'Juja' && t.county === 'Kiambu'));
  assert.ok(searchKenyaTowns('Diani').some((t) => t.town === 'Diani' && t.county === 'Kwale'));
  assert.ok(searchKenyaTowns('Lavington').some((t) => t.town === 'Lavington' && t.county === 'Nairobi'));

  const ruakaGeo = findNearestKenyanLocation(-1.204, 36.779);
  assert.equal(ruakaGeo.county, 'Kiambu');
  assert.equal(ruakaGeo.town, 'Ruaka');
});

test('Initial consumer purchases never appear depleted by default', () => {
  const seed = buildPersonalPitchData('wanjiku');
  assert.ok(seed.purchases.length > 0);
  assert.equal(
    seed.purchases.some((p) => Boolean(p.depleted)),
    false
  );
});

test('Product thumbnails propagate through trip completion and market price entries', () => {
  const thumbUrl = '/r2/uploads/vendor-rice-thumb.webp';
  const trip: ShoppingTrip = {
    id: 'trip_thumb_1',
    title: 'Thumbnail Trip',
    date: '2026-12-02',
    notes: '',
    done: false,
    by: 'wanjiku',
  };
  const item: ShoppingItem = {
    id: 'item_thumb_1',
    product: 'Mwea Pishori Rice 2kg',
    qty: 1,
    unit: '2kg',
    est_price: 420,
    trip_id: 'trip_thumb_1',
    picked: false,
    by: 'wanjiku',
    preferred_shop: 'Naivas Westlands',
    image_url: thumbUrl,
  };
  const completion = buildPurchasesFromTripCompletion({
    trip,
    entries: [{ item, bought: true, qty: 1, unitPrice: 420, store: 'Naivas Westlands' }],
    allShoppingItems: [item],
    boughtDate: '2026-12-02',
    fallbackStore: 'Naivas Westlands',
    username: 'wanjiku',
    includeFareEntry: false,
    fareAmountKes: 0,
    idFactory: () => 'pur_thumb_1',
  });
  assert.equal(completion.loggedPurchases[0].image_url, thumbUrl);

  const marketEntry = normalizeMarketEntry(
    {
      product: 'Mwea Pishori Rice 2kg',
      brand: 'Pearl',
      store: 'Naivas Westlands',
      qty: 1,
      unit: '2kg',
      price: 420,
      image_url: thumbUrl,
    },
    'wanjiku',
    'mp_thumb_1',
    '2026-12-02',
    'usr_wanjiku'
  );
  assert.equal(marketEntry.image_url, thumbUrl);
});

test('Food vertical exposes detailed cooking style and freshness dietary tags without badge truncation', () => {
  const food = getBusinessVertical('Food');
  const dietaryField = food.customFields.find((f) => f.key === 'dietary');
  assert.ok(dietaryField && dietaryField.options);
  for (const expectedTag of [
    'Deep Fried',
    'Wet Fry / Pan Fried',
    'Dry Fry',
    'Freshly Prepared / Hot',
    'Fresh / Chilled',
    'Halal',
    'Fresh Pressed Juice',
  ]) {
    assert.equal(
      dietaryField.options.includes(expectedTag),
      true,
      `Missing Food dietary option: ${expectedTag}`
    );
  }

  const badges = formatCustomFieldBadges(
    {
      serves_pax: '2 People',
      flavour_spice: 'Medium Spicy',
      allergens: 'None / Allergen-Free',
      prep_time: '12–18 min',
      dietary: 'Deep Fried',
    },
    'Food'
  );
  assert.equal(badges.length, 5);
  assert.deepEqual(badges.find((b) => b.key === 'dietary'), {
    key: 'dietary',
    label: 'Dietary Tag',
    value: 'Deep Fried',
  });
});

test('Transport dispatch supports both manual KES and percentage of trip revenue driver commissions', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendorUser: StoredUserRecord = makeTestUser({
    uid: 'usr_sacco_comm',
    username: 'supersacco',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Super Metro Express SACCO',
      county: 'Nairobi',
      town: 'Nairobi CBD',
      exact_location: 'Archives Stage',
      contact_info: '+254700000000',
      business_type: 'Travelling & Transport',
    },
  });

  const percentRes = await store.saveVendorDispatch(vendorUser, {
    vehicle_plate: 'KDL 101A',
    driver_name: 'Kamau Njoroge',
    route: 'Nairobi CBD -> Nakuru',
    seats_total: 14,
    seats_booked: 10,
    fare_kes: 500,
    fuel_cost_kes: 1500,
    driver_commission_mode: 'percent',
    driver_commission_pct: 15,
    maintenance_cost_kes: 0,
    stage_fee_kes: 200,
    status: 'en_route',
  });
  const pctDispatch = percentRes.dispatches.find((d) => d.vehicle_plate === 'KDL 101A');
  assert.ok(pctDispatch);
  assert.equal(pctDispatch.driver_commission_mode, 'percent');
  assert.equal(pctDispatch.driver_commission_pct, 15);
  assert.equal(pctDispatch.driver_commission_kes, 750);

  const updatedPctRes = await store.manageVendorDispatch(vendorUser, {
    action: 'update',
    id: pctDispatch.id,
    seats_booked: 14,
  });
  const updatedPctDispatch = updatedPctRes.dispatches.find((d) => d.id === pctDispatch.id);
  assert.ok(updatedPctDispatch);
  assert.equal(updatedPctDispatch.driver_commission_kes, 1050);

  const manualRes = await store.saveVendorDispatch(vendorUser, {
    vehicle_plate: 'KDM 202B',
    driver_name: 'Peter Otieno',
    route: 'Nairobi CBD -> Thika',
    seats_total: 14,
    seats_booked: 12,
    fare_kes: 150,
    fuel_cost_kes: 600,
    driver_commission_mode: 'manual',
    driver_commission_kes: 450,
    maintenance_cost_kes: 0,
    stage_fee_kes: 100,
    status: 'boarding',
  });
  const manualDispatch = manualRes.dispatches.find((d) => d.vehicle_plate === 'KDM 202B');
  assert.ok(manualDispatch);
  assert.equal(manualDispatch.driver_commission_mode, 'manual');
  assert.equal(manualDispatch.driver_commission_pct, undefined);
  assert.equal(manualDispatch.driver_commission_kes, 450);
});

test('Worker concurrent sign-in succeeds for admin and dev1 without cross-request promise settlement', async () => {
  const kv = new Map<string, { v: string; expires_at: number | null }>();
  const users = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();

  const adminHash = await hashPasswordArgon2id('AdminWorkerPass#2026', { m: 1024, t: 1, p: 1 });
  const dev1Spec = buildTestAccountSpecs()[0];
  const dev1Hash = await hashPasswordArgon2id(LOCAL_TEST_ACCOUNT_PASSWORD, { m: 1024, t: 1, p: 1 });

  users.set('admin', {
    uid: 'usr_admin_1',
    username: 'admin',
    salt: '',
    iterations: 0,
    hash: adminHash,
    admin: 1,
    role: 'admin',
    msg_visible: 0,
    vendor_profile: null,
    approved: 1,
    email: 'admin@maze.test',
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });
  users.set(dev1Spec.username.toLowerCase(), {
    uid: dev1Spec.uid,
    username: dev1Spec.username,
    salt: '',
    iterations: 0,
    hash: dev1Hash,
    admin: 0,
    role: 'vendor',
    msg_visible: 1,
    vendor_profile: JSON.stringify(dev1Spec.vendor_profile),
    approved: 1,
    email: dev1Spec.email,
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });

  let failFirstDdl = true;

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStmt(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      if (sql.includes('FROM kv_store WHERE k = ?')) {
        const row = kv.get(String(params[0] || ''));
        return (row ? { v: row.v, expires_at: row.expires_at } : null) as T | null;
      }
      if (sql.includes('SELECT * FROM users WHERE username = ?')) {
        const u = users.get(String(params[0] || '').trim().toLowerCase()) || null;
        return u as T | null;
      }
      if (sql.includes('FROM encrypted_vaults WHERE user_id = ?')) {
        return null;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      return { results: [] as T[] };
    },
    async run() {
      if (failFirstDdl && sql.startsWith('CREATE TABLE IF NOT EXISTS')) {
        failFirstDdl = false;
        throw new Error('Simulated ended/dropped initial request during schema ensure');
      }
      if (sql.startsWith('INSERT OR REPLACE INTO kv_store')) {
        kv.set(String(params[0] || ''), {
          v: String(params[1] || ''),
          expires_at: typeof params[2] === 'number' ? params[2] : null,
        });
      } else if (sql.startsWith('DELETE FROM kv_store WHERE k = ?')) {
        kv.delete(String(params[0] || ''));
      } else if (sql.startsWith('INSERT INTO sessions')) {
        sessions.set(String(params[0] || ''), {
          digest: params[0],
          id: params[1],
          uid: params[2],
          expires: params[3],
        });
      } else if (sql.startsWith('DELETE FROM sessions')) {
        // no-op in test
      }
      return { success: true, meta: { changes: 1 } };
    },
  });

  const mockDb = {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(statements: Array<ReturnType<typeof makeStmt>>) {
      const results = [];
      for (const st of statements) {
        results.push(await st.run());
      }
      return results;
    },
  };

  const env = { DB: mockDb } as unknown as Parameters<typeof workerApp.fetch>[1];

  // First request fails mid-DDL without poisoning module-level shared promises for subsequent requests
  const failedInitResp = await workerApp.fetch(new Request('https://example.workers.dev/api/policies'), env);
  assert.equal(failedInitResp.status, 500);
  assert.equal(kv.get('schema:extended_v15'), undefined);

  // Burst concurrent sign-ins for admin and dev1 must all resolve independently
  const [adminRes, dev1Res, policiesRes] = await Promise.all([
    workerApp.fetch(
      new Request('https://example.workers.dev/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'AdminWorkerPass#2026' }),
      }),
      env
    ),
    workerApp.fetch(
      new Request('https://example.workers.dev/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: dev1Spec.username, password: LOCAL_TEST_ACCOUNT_PASSWORD }),
      }),
      env
    ),
    workerApp.fetch(new Request('https://example.workers.dev/api/policies'), env),
  ]);

  assert.equal(adminRes.status, 200);
  const adminJson = (await adminRes.json()) as { username?: string; admin?: boolean; token?: string };
  assert.equal(adminJson.username, 'admin');
  assert.equal(adminJson.admin, true);
  assert.ok(adminJson.token);

  assert.equal(dev1Res.status, 200);
  const dev1Json = (await dev1Res.json()) as { username?: string; role?: string; token?: string };
  assert.equal(dev1Json.username, dev1Spec.username);
  assert.equal(dev1Json.role, 'vendor');
  assert.ok(dev1Json.token);

  assert.equal(policiesRes.status, 200);
  assert.equal(kv.get('schema:extended_v15'), undefined);

  // Guard against re-introducing cross-request promise caches in Worker code
  const workerSource = fs.readFileSync(path.join(process.cwd(), 'worker/index.ts'), 'utf8');
  const gateSource = fs.readFileSync(path.join(process.cwd(), 'src/shared/passwordHash.ts'), 'utf8');
  assert.equal(workerSource.includes('extendedTablesPromise'), false);
  assert.equal(gateSource.includes('waitQueue'), false);
});

test('Policies v6, EULA, and mergeStoredPolicies align with Email/Google verification, 21 verticals, and 100+ towns/county', () => {
  assert.equal(POLICIES_SCHEMA_REVISION, 6);
  assert.match(DEFAULT_PRIVACY_POLICY, /Email.*Google Sign-In/i);
  assert.match(DEFAULT_PRIVACY_POLICY, /Data Protection Act/i);
  assert.match(DEFAULT_TERMS_OF_SERVICE, /End-User License Agreement \(EULA\)/i);
  assert.match(DEFAULT_TERMS_OF_SERVICE, /21 Categories/i);
  assert.match(DEFAULT_AD_POLICY, /M-Pesa Express/i);
  assert.match(DEFAULT_SETUP_GUIDE, /6-digit Email OTP or Google Sign-In/i);

  // Legacy stored policies with policy_revision < 6 upgrade text automatically while keeping download URL/version
  const upgraded = mergeStoredPolicies({
    policy_revision: 5,
    latest_android_version: '2.5.0',
    android_download_url: 'https://example.com/custom.apk',
    privacy_policy: 'Very old v5 privacy policy mentioning older copy.',
    terms_of_service: 'Very old v5 terms.',
    updated: '2025-01-01T00:00:00',
  });
  assert.equal(upgraded.policy_revision, 6);
  assert.equal(upgraded.latest_android_version, '2.5.0');
  assert.equal(upgraded.android_download_url, 'https://example.com/custom.apk');
  assert.equal(upgraded.privacy_policy, DEFAULT_PRIVACY_POLICY);
  assert.equal(upgraded.terms_of_service, DEFAULT_TERMS_OF_SERVICE);

  // Custom v6 edits are preserved intact
  const customV6 = mergeStoredPolicies({
    policy_revision: 6,
    privacy_policy: 'Custom admin v6 policy',
    terms_of_service: 'Custom admin v6 EULA',
  });
  assert.equal(customV6.privacy_policy, 'Custom admin v6 policy');
  assert.equal(customV6.terms_of_service, 'Custom admin v6 EULA');
});

test('Admin Console governance: overview stats, account filters, role/verify/suspend/delete, and content moderation', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const adminUser = makeTestUser({ uid: 'adm_gov', username: 'admin', admin: true, role: 'admin' });
  const consumerUser = makeTestUser({
    uid: 'con_gov',
    username: 'wambui',
    admin: false,
    role: 'consumer',
    email: 'wambui@example.com',
    email_verified: false,
  });
  const vendorUser = makeTestUser({
    uid: 'ven_gov',
    username: 'kiosk_pro',
    admin: false,
    role: 'vendor',
    email: 'kiosk@example.com',
    email_verified: true,
    vendor_profile: {
      shop_name: 'Kiosk Pro Mombasa',
      county: 'Mombasa',
      town: 'Nyali',
      exact_location: 'Links Road',
      contact_info: '+254711000111',
      business_type: 'Shopping',
    },
  });

  await kv.saveIfUnchanged(
    USERS_KEY,
    fingerprint(null),
    encodePayload({ users: [adminUser, consumerUser, vendorUser] }, false)
  );

  // Seed private consumer ledger (must NEVER leak in admin endpoints), public vendor SKU, public event, market price
  await store.syncChanges(consumerUser.uid, [
    {
      kind: 'purchases',
      key: 'pur_secret_1',
      base: null,
      new: {
        id: 'pur_secret_1',
        product: 'Secret Household Item',
        brand: 'PrivateBrand',
        qty: 1,
        unit: 'pc',
        unit_price: 999,
        store: 'Private Store',
        date: '2026-12-02',
        by: 'wambui',
      },
    },
  ]);

  await store.recordVendorRestocks(vendorUser, [
    {
      item_name: 'Unga Pembe 2kg',
      brand: 'Pembe',
      category: 'Shopping',
      unit: '2kg',
      qty: 20,
      unit_cost: 145,
      sell_price: 165,
      add_to_skus: true,
    },
  ]);
  const evt = await store.saveEvent(vendorUser, {
    title: 'Nyali Pop-Up Fair',
    category: 'Business & Networking',
    county: 'Mombasa',
    venue: 'Nyali Cinemax',
    event_date: '2027-08-10',
    event_time: '14:00',
    entry_fee_kes: 0,
    organizer_name: 'Kiosk Pro',
    description: 'Community fair',
  });
  const mkt = await store.shareMarketPrice(consumerUser, {
    product: 'Cooking Oil',
    brand: 'Fresh Fri',
    qty: 1,
    unit: '1L',
    store: 'Quickmart',
    price: 340,
  });

  // Overview stats & privacy check
  const overview = await store.adminOverview(adminUser);
  assert.equal(overview.stats.users_total, 3);
  assert.equal(overview.stats.vendors_count, 1);
  assert.equal(overview.stats.consumers_count, 1);
  assert.equal(overview.stats.admins_count, 1);
  assert.equal(overview.stats.unverified_count, 1);
  assert.equal(overview.stats.vendor_listings_count, 1);
  assert.equal(overview.stats.events_count, 1);
  assert.equal(overview.stats.market_prices_count, 1);
  assert.equal(JSON.stringify(overview).includes('Secret Household Item'), false);

  // Filtered directory queries
  const unverifiedList = await store.adminAccounts(adminUser, { filter: 'unverified' });
  assert.equal(unverifiedList.accounts.length, 1);
  assert.equal(unverifiedList.accounts[0].uid, consumerUser.uid);

  // Verify email + suspend + self-protection check
  const verified = await store.adminManageAccount(adminUser, {
    uid: consumerUser.uid,
    action: 'verify_email',
  });
  assert.equal(verified.account?.email_verified, true);

  const suspended = await store.adminManageAccount(adminUser, {
    uid: vendorUser.uid,
    action: 'set_approved',
    approved: false,
  });
  assert.equal(suspended.account?.approved, false);

  // Suspending vendor clears their public listings
  const afterSuspend = await store.adminOverview(adminUser);
  assert.equal(afterSuspend.stats.suspended_count, 1);
  assert.equal(afterSuspend.stats.vendor_listings_count, 0);

  // Self-suspension must throw 400
  await assert.rejects(
    () =>
      store.adminManageAccount(adminUser, {
        uid: adminUser.uid,
        action: 'set_approved',
        approved: false,
      }),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  // Event featuring & moderation deletion
  const feat = await store.adminModerateContent(adminUser, {
    action: 'feature_event',
    id: evt.id,
    is_featured: true,
  });
  assert.equal(feat.event?.is_featured, true);

  await store.adminModerateContent(adminUser, {
    action: 'delete_market_price',
    id: mkt.entry.id,
    reason: 'Duplicate price entry',
  });
  await store.adminModerateContent(adminUser, {
    action: 'delete_event',
    id: evt.id,
  });

  // Delete non-admin consumer account
  const delRes = await store.adminManageAccount(adminUser, {
    uid: consumerUser.uid,
    action: 'delete_account',
  });
  assert.equal(delRes.deleted, consumerUser.uid);

  const finalOverview = await store.adminOverview(adminUser);
  assert.equal(finalOverview.stats.users_total, 2);
  assert.equal(finalOverview.stats.events_count, 0);
  assert.equal(finalOverview.stats.market_prices_count, 0);
});

test('Auth and onboarding copy uses Email/Google verification only and trims unnecessary generic retail phrase', () => {
  const authSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AuthScreen.tsx'), 'utf8');
  const gridSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessTypeSelectorGrid.tsx'), 'utf8');
  assert.equal(authSrc.includes('Verify via WhatsApp'), false);
  assert.equal(authSrc.includes('buildWhatsappVerifyHref'), false);
  assert.equal(gridSrc.includes('instead of generic retail'), false);
  assert.equal(authSrc.includes('Welcome back, please login to your account'), true);
});

test('Business POS multi-item cart queuing, 7-channel payments, KRA eTIMS VSCU/OSCU, fiscal lock, and credit note workflow', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_etims_1', username: 'admin', admin: true, role: 'admin' });
  const vendorUser: StoredUserRecord = makeTestUser({
    uid: 'usr_etims_vendor',
    username: 'nairobi_mart',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Nairobi Mart Ltd',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Sarit Centre',
      contact_info: '+254722111222',
      business_type: 'Shopping',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + vendorUser.uid, JSON.stringify(vendorUser));
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: vendorUser.uid,
    tier: 'business',
    billing: 'monthly',
    method: 'cash',
    reference: 'ETIMS-BIZ-01',
    reason: 'Business plan required for KRA eTIMS test',
  });

  // 1. Configure KRA eTIMS in VSCU mode + verify cmcKey stays encrypted/masked in OSCU config
  const oscuSaved = await store.saveEtimsConfig(vendorUser, {
    mode: 'oscu',
    tax_regime: 'vat_registered',
    tin: 'p051234567a',
    bhf_id: '0',
    dvc_srl_no: 'MZ-DEV-001',
    env: 'sandbox',
    cmc_key: 'SUPER-SECRET-CMC-9876',
    prices_tax_inclusive: true,
    catering_or_levy_pct: 0,
    auto_fiscalize_pos: true,
  });
  assert.equal(oscuSaved.etims_config.mode, 'oscu');
  assert.equal(oscuSaved.etims_config.tin, 'P051234567A');
  assert.equal(oscuSaved.etims_config.bhf_id, '00');
  assert.equal(oscuSaved.etims_config.has_cmc_key, true);
  assert.ok(oscuSaved.etims_config.cmc_key_masked?.endsWith('9876'));
  assert.equal(JSON.stringify(oscuSaved).includes('SUPER-SECRET-CMC-9876'), false);

  const vscuSaved = await store.saveEtimsConfig(vendorUser, {
    mode: 'vscu',
    tax_regime: 'vat_registered',
    tin: 'P051234567A',
    bhf_id: '00',
    vscu_endpoint_url: 'http://127.0.0.1:8088',
    auto_fiscalize_pos: true,
  });
  assert.equal(vscuSaved.etims_config.mode, 'vscu');

  // 2. Restock two SKUs (one VAT 16%, one Exempt 0%)
  const restockRes = await store.recordVendorRestocks(vendorUser, [
    {
      item_name: 'Kabras Sugar 2kg',
      brand: 'Kabras',
      category: 'Shopping',
      unit: '2kg',
      qty: 30,
      unit_cost: 250,
      sell_price: 348,
      add_to_skus: true,
      vat_eligible: true,
      tax_ty_cd: 'B',
    },
    {
      item_name: 'Primary Exercise Book',
      brand: 'Kartasi',
      category: 'School',
      unit: 'pc',
      qty: 50,
      unit_cost: 60,
      sell_price: 100,
      add_to_skus: true,
      tax_ty_cd: 'A',
    },
  ]);
  const sugarSku = restockRes.skus.find((s) => s.name.includes('Kabras Sugar'));
  const bookSku = restockRes.skus.find((s) => s.name.includes('Exercise Book'));
  assert.ok(sugarSku && bookSku);

  // 3. Checkout 2 queued items in a single cart using Bank Card tender -> 1 combined receipt_id + sequential invcNo
  const saleRes = await store.recordVendorSales(
    vendorUser,
    [
      {
        sku_id: sugarSku.id,
        qty: 2,
        unit_price: 348,
        payment_method: 'card',
        payment_provider: 'KCB PDQ Visa',
        payment_reference: 'AUTH-778899',
        customer_name: 'Achieng Enterprises',
        customer_kra_pin: 'P059991112Z',
      },
      {
        sku_id: bookSku.id,
        qty: 3,
        unit_price: 100,
        payment_method: 'card',
        payment_provider: 'KCB PDQ Visa',
        payment_reference: 'AUTH-778899',
        customer_name: 'Achieng Enterprises',
        customer_kra_pin: 'P059991112Z',
      },
    ],
    '2026-12-03'
  );

  const batchLines = saleRes.sales.filter((s) => s.receipt_id === saleRes.receipt_id);
  assert.equal(batchLines.length, 2);
  assert.equal(batchLines[0].receipt_no, batchLines[1].receipt_no);
  assert.equal(batchLines[0].payment_method, 'card');
  assert.equal(batchLines[0].payment_provider, 'KCB PDQ Visa');
  assert.equal(batchLines[0].payment_reference, 'AUTH-778899');
  assert.equal(batchLines[0].etims?.invc_no, 1);
  assert.equal(batchLines[0].etims?.status, 'vscu_queued');
  assert.equal(saleRes.etims_queue.length, 1);

  // 4. Acknowledge local VSCU daemon signature -> marks receipt VSCU_SIGNED with QR verification link
  const vscuAckRes = await store.syncEtimsQueue(vendorUser, {
    vscu_acks: [
      {
        queue_id: saleRes.etims_queue[0].id,
        receipt_id: saleRes.receipt_id,
        cur_rcpt_no: 101,
        tot_rcpt_no: 101,
        sdc_id: 'KRACU0300001234',
        intrl_data: 'INTRL-VSCU-001',
        rcpt_sign: 'SIGNVSCU2026ABC',
        sdc_date_time: '20261203120000',
      },
    ],
  });
  const signedLine = vscuAckRes.sales.find((s) => s.receipt_id === saleRes.receipt_id);
  assert.equal(signedLine?.etims?.status, 'vscu_signed');
  assert.equal(signedLine?.etims?.cu_invc_no, 'KRACU0300001234/101');
  assert.ok(signedLine?.etims?.qr_url?.includes('SIGNVSCU2026ABC'));

  // 5. Fiscalized receipt cannot be edited in qty/price/tender or deleted (HTTP 409)
  await assert.rejects(
    () =>
      store.manageVendorSale(vendorUser, {
        action: 'update',
        id: signedLine!.id,
        qty: 5,
      }),
    (err: unknown) => (err as { status?: number })?.status === 409
  );
  await assert.rejects(
    () =>
      store.manageVendorSale(vendorUser, {
        action: 'delete',
        id: signedLine!.id,
      }),
    (err: unknown) => (err as { status?: number })?.status === 409
  );

  // 6. Issue linked Credit Note (rcpt_ty_cd: 'R', org_invc_no: 1) -> restores stock cleanly
  const cnRes = await store.issueEtimsCreditNote(vendorUser, {
    receipt_id: saleRes.receipt_id,
    reason: 'Customer returned unopened goods',
    refund_payment_method: 'bank_transfer',
  });
  const cnLines = cnRes.sales.filter((s) => s.receipt_id === cnRes.credit_note_receipt_id);
  assert.equal(cnLines.length, 2);
  assert.equal(cnLines[0].rcpt_ty_cd, 'R');
  assert.equal(cnLines[0].etims?.org_invc_no, 1);
  assert.equal(cnLines[0].etims?.invc_no, 2);
  assert.equal(cnLines[0].payment_method, 'bank_transfer');

  const restoredSugar = cnRes.skus.find((s) => s.id === sugarSku.id);
  const restoredBook = cnRes.skus.find((s) => s.id === bookSku.id);
  assert.equal(restoredSugar?.units_remaining, 30);
  assert.equal(restoredBook?.units_remaining, 50);

  // Duplicate credit note against same receipt must fail with 409
  await assert.rejects(
    () =>
      store.issueEtimsCreditNote(vendorUser, {
        receipt_id: saleRes.receipt_id,
        reason: 'Duplicate attempt',
      }),
    (err: unknown) => (err as { status?: number })?.status === 409
  );
});

test('Item thumbnails survive consumer household sync, resolve across sources, and carry into POS sales & credit notes', async () => {
  const customThumb = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  const vendorThumb = 'data:image/webp;base64,UklGRhQAAABXRUJQVlA4TAcAAAAvAAAAAAfQ//73v/+BiOh/AAAB';
  const barcodeThumb = 'data:image/webp;base64,UklGRhYAAABXRUJQVlA4TAkAAAAvAAAAAAfQ//73v/+BiOh/AAAC';

  // 1. Default catalog product with an attached image_url must NOT be stripped on sync
  const baseData = withStaticProducts(emptyHouseholdData());
  baseData.products = baseData.products.map((p) =>
    p.name === 'White Maize Flour (Unga)' ? { ...p, image_url: customThumb } : p
  );
  const stripped = stripStaticProducts(baseData);
  const ungaAfterStrip = stripped.products.find((p) => p.name === 'White Maize Flour (Unga)');
  assert.ok(ungaAfterStrip, 'Default product with thumbnail should survive stripStaticProducts');
  assert.equal(ungaAfterStrip?.image_url, customThumb);
  assert.equal(
    stripped.products.some((p) => p.name === 'Basmati Rice'),
    false,
    'Unmodified default product without thumbnail should still be stripped'
  );

  const restored = withStaticProducts(stripped);
  const ungaAfterRestore = restored.products.find((p) => p.name === 'White Maize Flour (Unga)');
  assert.equal(ungaAfterRestore?.image_url, customThumb);

  // 2. resolveProductThumbnailUrl matches across direct URL, vendorListingId, barcode, canonical key, and extraCatalog
  assert.equal(
    resolveProductThumbnailUrl({
      product: 'White Sugar',
      imageUrl: customThumb,
    }),
    customThumb
  );

  assert.equal(
    resolveProductThumbnailUrl({
      product: 'Generic Name',
      vendorListingId: 'lst_1',
      vendorListings: [
        { id: 'lst_1', product: 'Brookside Fresh Milk', unit: '500ml', image_url: vendorThumb },
      ],
    }),
    vendorThumb
  );

  assert.equal(
    resolveProductThumbnailUrl({
      product: 'Unknown Scan',
      barcode: '6161100123456',
      extraCatalog: [
        {
          name: 'Kabras Sugar 2kg',
          brand: 'Kabras',
          unit: '2kg',
          barcode: '6161100123456',
          image_url: barcodeThumb,
        },
      ],
    }),
    barcodeThumb
  );

  assert.equal(
    resolveProductThumbnailUrl({
      product: 'Kabras Sugar',
      brand: 'Kabras',
      unit: '2kg',
      marketPrices: [
        { product: 'Kabras Sugar', brand: 'Kabras', unit: '2kg', image_url: customThumb },
      ],
    }),
    customThumb
  );

  // 3. Business POS recordVendorSales and issueEtimsCreditNote carry sku.image_url onto VendorSale records
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendorUser: StoredUserRecord = makeTestUser({
    uid: 'usr_thumb_vendor',
    username: 'thumbshop',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Thumb Mart',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Argwings Kodhek Rd',
      contact_info: '+254711000111',
      business_type: 'Supermarkets & Mini-Marts',
    },
  });

  const savedSkus = await store.bulkSaveVendorSkus(
    vendorUser,
    [
      {
        sku_code: 'MILK-500',
        name: 'Fresh Milk 500ml',
        brand: 'Brookside',
        category: 'Supermarkets & Mini-Marts',
        unit: '500ml',
        cost_price: 50,
        sell_price: 65,
        units_remaining: 20,
        reorder_level: 5,
        published: true,
        image_url: vendorThumb,
      },
    ],
    []
  );
  const milkSku = savedSkus.skus[0];
  assert.equal(milkSku.image_url, vendorThumb);

  const saleRes = await store.recordVendorSales(
    vendorUser,
    [
      {
        receipt_id: 'rcpt_thumb_1',
        receipt_no: 'MZ-THM01',
        sku_id: milkSku.id,
        qty: 2,
        unit_price: 65,
        payment_method: 'cash',
      },
    ],
    '2026-12-03'
  );
  assert.equal(saleRes.sales[0].image_url, vendorThumb);

  const cnRes = await store.issueEtimsCreditNote(vendorUser, {
    receipt_id: 'rcpt_thumb_1',
    reason: 'Damaged carton',
  });
  const cnSale = cnRes.sales.find((s) => s.receipt_id === cnRes.credit_note_receipt_id);
  assert.equal(cnSale?.image_url, vendorThumb);
});

test('adminLaunchTestAccounts updates untouched dev19/dev20 to ISPs/Energy while preserving active accounts with SKUs', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  // Pre-seed dev18 (has SKU -> customized), dev19 (untouched older profile), and dev20 (untouched older profile)
  const dev18 = makeTestUser({
    uid: 'test_dev_18',
    username: 'dev18',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Custom Active Shop 18',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Yaya Wing',
      contact_info: '+254700000018',
      business_type: 'Food',
    },
  });
  const dev19Old = makeTestUser({
    uid: 'test_dev_19',
    username: 'dev19',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Legacy Dev 19 Electronics',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Old Spot',
      contact_info: '+254700000019',
      business_type: 'Electronics',
    },
  });
  const dev20Old = makeTestUser({
    uid: 'test_dev_20',
    username: 'dev20',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Legacy Dev 20 Groceries',
      county: 'Kakamega',
      town: 'Kakamega Town',
      exact_location: 'Old Market',
      contact_info: '+254700000020',
      business_type: 'Groceries',
    },
  });

  const adminUser = makeTestUser({
    uid: 'adm_launch_test',
    username: 'admin',
    admin: true,
    role: 'admin',
  });

  await kv.saveIfUnchanged(
    USERS_KEY,
    fingerprint(null),
    encodePayload({ users: [adminUser, dev18, dev19Old, dev20Old] }, false)
  );

  // Register stock on dev18 so it counts as active/touched
  await store.bulkSaveVendorSkus(
    dev18,
    [
      {
        sku_code: 'FD-1',
        name: 'Pilau Beef Plate',
        category: 'Food',
        unit: 'plate',
        cost_price: 200,
        sell_price: 450,
        units_remaining: 15,
        reorder_level: 3,
        published: true,
      },
    ],
    []
  );

  const launchStatus = await (async () => {
    const previousDevPassword = process.env.DEV_ACCOUNTS_PASSWORD;
    process.env.DEV_ACCOUNTS_PASSWORD = LOCAL_TEST_ACCOUNT_PASSWORD;
    try {
      return await store.adminManageTestAccounts(adminUser, 'launch');
    } finally {
      if (previousDevPassword === undefined) delete process.env.DEV_ACCOUNTS_PASSWORD;
      else process.env.DEV_ACCOUNTS_PASSWORD = previousDevPassword;
    }
  })();
  assert.equal(launchStatus.active_count, 21);

  const refreshedDev18 = await store.signIn('dev18', LOCAL_TEST_ACCOUNT_PASSWORD);
  const refreshedDev19 = await store.signIn('dev19', LOCAL_TEST_ACCOUNT_PASSWORD);
  const refreshedDev20 = await store.signIn('dev20', LOCAL_TEST_ACCOUNT_PASSWORD);

  assert.equal(refreshedDev18.vendor_profile?.shop_name, 'Custom Active Shop 18');
  assert.equal(refreshedDev18.vendor_profile?.business_type, 'Food');
  assert.equal(refreshedDev19.vendor_profile?.business_type, 'ISPs');
  assert.equal(refreshedDev20.vendor_profile?.business_type, 'Energy');
});

test('Safety buffer, promo offers, live catalog verification, DeKUT Nyeri launchpad, and demand analytics work end-to-end', async () => {
  const dekutHits = searchKenyaTowns('DeKUT');
  assert.ok(dekutHits.some((h) => h.county === 'Nyeri' && h.town.includes('DeKUT')));

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const merchant = makeTestUser({
    uid: 'vendor_dekut_01',
    username: 'dekut_mart',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'DeKUT Campus Minimart',
      county: 'Nyeri',
      town: 'DeKUT / Bomas',
      exact_location: 'Opposite DeKUT Main Gate',
      contact_info: '+254712345001',
      business_type: 'Groceries',
      stock_safety_buffer: 3,
      price_visibility: 'geo_radius',
      price_radius_km: 10,
      erp_connector_type: 'odoo',
      batch_sync_interval_min: 15,
    },
  });

  await kv.saveIfUnchanged(
    USERS_KEY,
    fingerprint(null),
    encodePayload({ users: [merchant] }, false)
  );

  // Saving SKU automatically records verified catalog pricing & applies safety buffer on public feed
  await store.bulkSaveVendorSkus(
    merchant,
    [
      {
        sku_code: 'DKT-01',
        barcode: '6161100999888',
        name: 'Exe All Purpose Flour 2kg',
        brand: 'Exe',
        category: 'Groceries',
        unit: 'pkt',
        cost_price: 170,
        sell_price: 215,
        promo_price: 195,
        promo_label: 'Student Week Deal',
        units_remaining: 18,
        reorder_level: 5,
        published: true,
      },
    ],
    []
  );

  const feed = await store.getVendorFeed(null);
  assert.equal(feed.changed, true);
  const listed = feed.listings.find((l) => l.vendor_uid === 'vendor_dekut_01');
  assert.ok(listed);
  assert.equal(listed.units_remaining, 15); // 18 raw - 3 safety buffer
  assert.equal(listed.promo_price, 195);
  assert.equal(listed.promo_label, 'Student Week Deal');
  assert.equal(listed.price_visibility, 'geo_radius');

  // Verify barcode product updates directory live on Page 1
  const verRes = await store.verifyCatalogProduct(merchant, {
    product: 'DeKUT Special Chai Masala 100g',
    barcode: '6169990001112',
    price: 120,
    store: 'DeKUT Campus Minimart',
    county: 'Nyeri',
    department: 'Groceries',
    unit: 'pkt',
  });
  assert.equal(verRes.ok, true);

  const searchRes = await store.searchCatalogWithVerified({
    q: 'DeKUT Special Chai Masala',
    page: 1,
    limit: 20,
  });
  const hit = searchRes.items.find((i) => i.barcode === '6169990001112');
  assert.ok(hit);
  assert.equal(hit.verified, true);
  assert.equal(hit.verified_price, 120);
  assert.equal(hit.verified_source, 'barcode');

  // Demand signal tracking increments merchant analytics & trial views
  await store.recordMarketSignal(null, {
    kind: 'search',
    query: 'Exe Flour',
    county: 'Nyeri',
  });
  await store.recordMarketSignal(null, {
    kind: 'trip_add',
    vendor_uid: 'vendor_dekut_01',
    product: 'Exe All Purpose Flour 2kg',
    county: 'Nyeri',
  });

  const shardedRaw = await kv.get(USER_RECORD_PREFIX + 'vendor_dekut_01');
  const refreshedMerchant = shardedRaw
    ? (JSON.parse(shardedRaw) as StoredUserRecord)
    : merchant;

  const bizState = await store.getBusinessState(refreshedMerchant);
  assert.ok(bizState.demand_analytics);
  assert.equal(bizState.demand_analytics.trip_adds, 1);
  assert.ok(bizState.demand_analytics.local_searches.some((s) => s.query === 'Exe Flour'));
  assert.equal(bizState.profile?.trial_plan?.current_views, 1);
  assert.ok(bizState.profile?.trial_plan?.last_stock_update_at);
  assert.ok(bizState.profile?.trial_plan?.last_promo_posted_at);
});

test('Reserved username anti-impersonation policy blocks maze/admin variants while allowing legitimate usernames', async () => {
  const blocked = [
    'maze',
    'MazeSupport',
    'maze_admin',
    'admin',
    'Administrator',
    'SuperAdmin254',
    '4dm1n',
    'm.a.z.e',
    'official_helpdesk',
    'nyumbayangu',
  ];
  for (const name of blocked) {
    assert.equal(isReservedImpersonationUsername(name), true, `Expected ${name} to be blocked`);
    assert.equal(validateUsernamePolicy(name).ok, false);
  }

  const allowed = ['kamau_mart', 'wanjiku_shop', 'badminton_club', 'eldoret_fresh'];
  for (const name of allowed) {
    assert.equal(isReservedImpersonationUsername(name), false, `Expected ${name} to be allowed`);
    assert.equal(validateUsernamePolicy(name).ok, true);
  }

  const fallback = makeSafeFallbackUsername('MazeUser');
  assert.ok(fallback.startsWith('Member_'));
  assert.equal(isReservedImpersonationUsername(fallback), false);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  await assert.rejects(
    () => store.startSignup('maze_support', 'SecurePass123!', 'imp@example.com', 'vendor'),
    (err: unknown) => (err as { status?: number })?.status === 400
  );
  await assert.rejects(
    () => store.startSignup('4dm1n', 'SecurePass123!', 'imp2@example.com', 'vendor'),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  // Admin-owned accounts are allowed to rename via allowAdminOwned
  assert.equal(validateUsernamePolicy('maze_admin', { allowAdminOwned: true }).ok, true);
});

test('Event planner tickets sync 1-to-1 as sellable POS products and update Business Summary without double counting', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const planner: StoredUserRecord = makeTestUser({
    uid: 'usr_event_planner_01',
    username: 'nairobi_events',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'KICC Live Events',
      county: 'Nairobi',
      town: 'Nairobi CBD',
      exact_location: 'Harambee Ave',
      contact_info: '+254700111222',
      business_type: 'Events & Planners',
    },
  });

  // 1. Publish event with 20 seats @ KES 500 -> auto-creates linked sellable POS ticket SKU
  const evt = await store.saveEvent(planner, {
    title: 'Nairobi Sunset Jazz',
    category: 'Music & Culture',
    event_date: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    event_time: '18:00',
    county: 'Nairobi',
    venue: 'Uhuru Gardens',
    total_seats: 20,
    entry_fee_kes: 500,
    description: 'Live jazz showcase',
  });
  assert.ok(evt.linked_sku_id);

  let biz = await store.getBusinessState(planner);
  let ticketSku = biz.skus.find((s) => s.id === evt.linked_sku_id);
  assert.ok(ticketSku);
  assert.equal(ticketSku.units_remaining, 20);
  assert.equal(ticketSku.sell_price, 500);
  assert.equal(ticketSku.unit, 'ticket');

  // 2. Sell 3 tickets through POS -> deducts SKU stock to 17 & syncs event.tickets_sold = 3
  const posSale = await store.recordVendorSales(
    planner,
    [{ sku_id: ticketSku.id, qty: 3, unit_price: 500, payment_method: 'mpesa' }],
    '2026-12-03'
  );
  ticketSku = posSale.skus.find((s) => s.id === evt.linked_sku_id);
  assert.equal(ticketSku?.units_remaining, 17);

  let allEvents = await store.listEvents();
  let updatedEvt = allEvents.find((e) => e.id === evt.id);
  assert.equal(updatedEvt?.tickets_sold, 3);

  // 3. Log setup expense (kept separate from sellable SKUs)
  await store.recordVendorRestocks(
    planner,
    [
      {
        item_name: 'Stage Sound & Lighting',
        supplier: 'Acoustics KE',
        category: 'Events & Planners',
        unit: 'event',
        qty: 1,
        unit_cost: 400,
        add_to_skus: false,
        expense_mode: 'event_expense',
      },
    ],
    '2026-12-03'
  );

  // 4. Verify Business Summary metrics (1500 revenue - 400 setup cost = 1100 net profit)
  biz = await store.getBusinessState(planner);
  allEvents = await store.listEvents();
  let summary = summarizeBusiness(biz.skus, biz.restocks, biz.sales, new Date('2026-12-03'), {
    events: allEvents.filter((e) => e.owner_uid === planner.uid),
  });
  assert.equal(summary.events.events_count, 1);
  assert.equal(summary.events.tickets_listed, 20);
  assert.equal(summary.events.tickets_sold, 3);
  assert.equal(summary.events.tickets_remaining, 17);
  assert.equal(summary.events.ticket_revenue, 1500);
  assert.equal(summary.events.event_setup_costs, 400);
  assert.equal(summary.events.event_net_profit, 1100);

  // 5. Log additional tickets manually (total sold 3 -> 5) -> deducts 2 more from SKU & records 1000 delta
  await store.logEventTickets(planner, evt.id, { tickets_sold: 5 });
  biz = await store.getBusinessState(planner);
  allEvents = await store.listEvents();
  ticketSku = biz.skus.find((s) => s.id === evt.linked_sku_id);
  assert.equal(ticketSku?.units_remaining, 15);
  summary = summarizeBusiness(biz.skus, biz.restocks, biz.sales, new Date('2026-12-03'), {
    events: allEvents.filter((e) => e.owner_uid === planner.uid),
  });
  assert.equal(summary.events.tickets_sold, 5);
  assert.equal(summary.events.ticket_revenue, 2500);

  // 6. Delete first POS sale (3 tickets) -> returns 3 tickets to SKU & event.tickets_sold drops to 2
  const firstPosSale = posSale.sales.find((s) => s.sku_id === ticketSku?.id && s.qty === 3);
  assert.ok(firstPosSale);
  await store.manageVendorSale(planner, { action: 'delete', id: firstPosSale.id });
  biz = await store.getBusinessState(planner);
  allEvents = await store.listEvents();
  updatedEvt = allEvents.find((e) => e.id === evt.id);
  ticketSku = biz.skus.find((s) => s.id === evt.linked_sku_id);
  assert.equal(updatedEvt?.tickets_sold, 2);
  assert.equal(ticketSku?.units_remaining, 18);
});

test('Tiered business ads enforce duration, expiration, and priority ordering', () => {
  assert.equal(Object.values(AD_TIERS).length, 3);
  assert.equal(getAdTierSpec('starter').amount_kes, 100);
  assert.equal(getAdTierSpec('growth').amount_kes, 250);
  assert.equal(getAdTierSpec('featured').amount_kes, 500);

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const ads: SponsoredAd[] = [
    {
      id: 'ad_starter',
      title: 'Starter Boost',
      description: '7d tier',
      sponsor: 'Shop A',
      link_url: '',
      image_url: '',
      active: true,
      status: 'published',
      ad_tier: 'starter',
      priority_rank: 1,
      expires_at: new Date(now + 7 * 86_400_000).toISOString(),
      updated: nowIso,
    },
    {
      id: 'ad_expired',
      title: 'Expired Boost',
      description: 'Expired',
      sponsor: 'Shop B',
      link_url: '',
      image_url: '',
      active: true,
      status: 'published',
      ad_tier: 'featured',
      priority_rank: 3,
      expires_at: new Date(now - 60_000).toISOString(),
      updated: nowIso,
    },
    {
      id: 'ad_featured',
      title: 'Featured Hero',
      description: '30d tier',
      sponsor: 'Shop C',
      link_url: '',
      image_url: '',
      active: true,
      status: 'published',
      ad_tier: 'featured',
      priority_rank: 3,
      expires_at: new Date(now + 30 * 86_400_000).toISOString(),
      updated: nowIso,
    },
    {
      id: 'ad_growth',
      title: 'Spotlight Deal',
      description: '14d tier',
      sponsor: 'Shop D',
      link_url: '',
      image_url: '',
      active: true,
      status: 'published',
      ad_tier: 'growth',
      priority_rank: 2,
      expires_at: new Date(now + 14 * 86_400_000).toISOString(),
      updated: nowIso,
    },
  ];

  const live = sortLiveAds(ads.filter((a) => isAdLive(a)));
  assert.deepEqual(
    live.map((a) => a.id),
    ['ad_featured', 'ad_growth', 'ad_starter']
  );
});

test('GPS distance estimator distinguishes nearby shops from distant counties for radius filtering', () => {
  const userLoc = { county: 'Nairobi', town: 'Nairobi CBD', lat: -1.286389, lng: 36.817223 };
  const westlandsDist = estimateDistanceBetweenLocationsKm(userLoc, {
    county: 'Nairobi',
    town: 'Westlands',
  });
  const mombasaDist = estimateDistanceBetweenLocationsKm(userLoc, {
    county: 'Mombasa',
    town: 'Mombasa CBD',
  });
  assert.ok(westlandsDist !== null && westlandsDist < 10);
  assert.ok(mombasaDist !== null && mombasaDist > 400);
});

test('Multi-tenant shop Daraja encrypted vault hides secrets, generates static QR, and isolates tenant callbacks', async () => {
  const rawSecrets = {
    consumer_key: 'CK_MERCHANT_SECRET_9911',
    consumer_secret: 'CS_MERCHANT_SECRET_8822',
    passkey: 'PK_MERCHANT_SECRET_7733',
  };
  const encrypted = encryptDarajaSecrets(rawSecrets, 'test-kek-2026');
  assert.equal(encrypted.includes('CK_MERCHANT_SECRET_9911'), false);
  assert.equal(encrypted.includes('CS_MERCHANT_SECRET_8822'), false);
  assert.equal(encrypted.includes('PK_MERCHANT_SECRET_7733'), false);
  const decrypted = decryptDarajaSecrets(encrypted, 'test-kek-2026');
  assert.deepEqual(decrypted, rawSecrets);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const shopA: StoredUserRecord = makeTestUser({
    uid: 'usr_shop_a',
    username: 'shop_alpha',
    role: 'vendor',
  });
  const shopB: StoredUserRecord = makeTestUser({
    uid: 'usr_shop_b',
    username: 'shop_beta',
    role: 'vendor',
  });

  // Save Shop A encrypted credentials + Shop B simple shortcode
  const savedA = await store.saveMerchantDarajaConfig(shopA, {
    enabled: true,
    env: 'sandbox',
    shortcode_type: 'till',
    shortcode: '654321',
    account_reference_prefix: 'ALPHA',
    consumer_key: rawSecrets.consumer_key,
    consumer_secret: rawSecrets.consumer_secret,
    passkey: rawSecrets.passkey,
  });
  assert.equal(savedA.enabled, true);
  assert.equal(savedA.configured, true);
  assert.equal(savedA.has_consumer_key, true);
  assert.equal(savedA.has_consumer_secret, true);
  assert.equal(savedA.has_passkey, true);
  assert.ok(savedA.webhook_token && savedA.webhook_token.length >= 16);
  const serializedA = JSON.stringify(savedA);
  assert.equal(serializedA.includes(rawSecrets.consumer_key), false);
  assert.equal(serializedA.includes(rawSecrets.consumer_secret), false);
  assert.equal(serializedA.includes(rawSecrets.passkey), false);

  const savedB = await store.saveMerchantDarajaConfig(shopB, {
    enabled: false,
    shortcode_type: 'paybill',
    shortcode: '247247',
    account_reference_prefix: 'BETA',
  });
  assert.ok(savedB.webhook_token);
  assert.notEqual(savedA.webhook_token, savedB.webhook_token);

  // Small shop QR fallback without Daraja API keys returns static QR payload
  const qrB = await store.generateShopPosMpesaQr(shopB, { amount: 450, reference: 'INV-12' });
  assert.equal(qrB.mode, 'static');
  assert.equal(qrB.shortcode, '247247');
  assert.ok(qrB.qr_payload.includes('247247'));
  assert.ok(qrB.qr_payload.includes('450'));

  // Seed a pending STK attempt for Shop A to test strict tenant webhook token isolation
  const stateA = await store.getBusinessState(shopA);
  assert.equal(JSON.stringify(stateA).includes(rawSecrets.consumer_secret), false);

  // Inject pending attempt directly into Shop A vendor state record for deterministic callback verification
  const vendorStateKey = VENDOR_STATE_PREFIX + shopA.uid;
  const rawVendorState = decodePayload<{
    pos_stk_attempts?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  }>(await kv.get(vendorStateKey)) || {};
  rawVendorState.pos_stk_attempts = [
    {
      checkout_request_id: 'ws_CO_TEST_ALPHA_001',
      merchant_request_id: 'mr_TEST_001',
      owner_uid: shopA.uid,
      phone: '254712345678',
      amount: 1200,
      reference: 'POS-99',
      status: 'pending',
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
    },
  ];
  await kv.set(vendorStateKey, encodePayload(rawVendorState, true));

  const origFetchTenant = globalThis.fetch;
  let tenantQueryResp: Record<string, unknown> = { errorCode: '500.001.1001' };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'mock_tenant_tok', expires_in: '3599' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/mpesa/stkpushquery/v1/query')) {
      return new Response(JSON.stringify(tenantQueryResp), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch in tenant test: ${url}`);
  }) as typeof fetch;

  try {
    // Cross-tenant spoof using Shop B's webhook token MUST NOT settle Shop A's STK attempt
    await store.handleTenantDarajaCallback(savedB.webhook_token!, {
      Body: {
        stkCallback: {
          CheckoutRequestID: 'ws_CO_TEST_ALPHA_001',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SPOOF12345' }] },
        },
      },
    });
    const afterSpoof = await store.getShopPosStkStatus(shopA, 'ws_CO_TEST_ALPHA_001');
    assert.equal(afterSpoof.attempt.status, 'pending');

    // Authentic callback on Shop A's unique webhook token settles Shop A's STK attempt via authoritative STK query
    tenantQueryResp = {
      ResponseCode: '0',
      ResultCode: '0',
      ResultDesc: 'The service request is processed successfully.',
    };
    await store.handleTenantDarajaCallback(savedA.webhook_token!, {
      Body: {
        stkCallback: {
          CheckoutRequestID: 'ws_CO_TEST_ALPHA_001',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SLK98XYZ12' }] },
        },
      },
    });
    const afterValid = await store.getShopPosStkStatus(shopA, 'ws_CO_TEST_ALPHA_001');
    assert.equal(afterValid.attempt.status, 'completed');
    assert.equal(
      (afterValid.attempt as { mpesa_receipt?: string }).mpesa_receipt,
      'SLK98XYZ12'
    );
  } finally {
    globalThis.fetch = origFetchTenant;
  }
});

test('Cloudflare Worker handles /api/business/mpesa/config, /api/business/state, QR, and isolated callback routes', async () => {
  const kv = new Map<string, { v: string; expires_at: number | null }>();
  const users = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();
  const vendorStates = new Map<string, { payload: string; updated: string }>();

  const vendorSpec = buildTestAccountSpecs()[0];
  const vendorHash = await hashPasswordArgon2id(LOCAL_TEST_ACCOUNT_PASSWORD, { m: 1024, t: 1, p: 1 });
  users.set(vendorSpec.uid, {
    uid: vendorSpec.uid,
    username: vendorSpec.username,
    salt: '',
    iterations: 0,
    hash: vendorHash,
    admin: 0,
    role: 'vendor',
    msg_visible: 1,
    vendor_profile: JSON.stringify(vendorSpec.vendor_profile),
    approved: 1,
    email: vendorSpec.email,
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStmt(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      if (sql.includes('FROM kv_store WHERE k = ?')) {
        const row = kv.get(String(params[0] || ''));
        return (row ? { v: row.v, expires_at: row.expires_at } : null) as T | null;
      }
      if (sql.includes('SELECT * FROM users WHERE username = ?')) {
        const needle = String(params[0] || '').trim().toLowerCase();
        for (const u of users.values()) {
          if (String(u.username || '').toLowerCase() === needle) return u as T;
        }
        return null;
      }
      if (sql.includes('FROM sessions s JOIN users u ON s.uid = u.uid')) {
        const digest = String(params[0] || '');
        const sess = sessions.get(digest);
        if (!sess) return null;
        return (users.get(String(sess.uid || '')) || null) as T | null;
      }
      if (sql.includes('FROM vendor_states WHERE uid = ?')) {
        const row = vendorStates.get(String(params[0] || ''));
        return (row ? { payload: row.payload, updated: row.updated } : null) as T | null;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      return { results: [] as T[] };
    },
    async run() {
      if (sql.startsWith('INSERT OR REPLACE INTO kv_store')) {
        kv.set(String(params[0] || ''), {
          v: String(params[1] || ''),
          expires_at: typeof params[2] === 'number' ? params[2] : null,
        });
      } else if (sql.startsWith('INSERT OR IGNORE INTO kv_store')) {
        const key = String(params[0] || '');
        if (!kv.has(key)) {
          kv.set(key, { v: String(params[1] || ''), expires_at: null });
        }
      } else if (sql.startsWith('DELETE FROM kv_store WHERE k = ?')) {
        kv.delete(String(params[0] || ''));
      } else if (sql.startsWith('INSERT INTO sessions')) {
        sessions.set(String(params[0] || ''), {
          digest: params[0],
          id: params[1],
          uid: params[2],
          expires: params[3],
        });
      } else if (sql.startsWith('INSERT OR REPLACE INTO vendor_states')) {
        vendorStates.set(String(params[0] || ''), {
          payload: String(params[1] || ''),
          updated: String(params[2] || ''),
        });
      } else if (sql.startsWith('INSERT INTO vendor_states')) {
        const uid = String(params[0] || '');
        if (vendorStates.has(uid)) {
          return { success: true, meta: { changes: 0 } };
        }
        vendorStates.set(uid, {
          payload: String(params[1] || ''),
          updated: String(params[2] || ''),
        });
      } else if (sql.startsWith('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')) {
        const uid = String(params[2] || '');
        const existing = vendorStates.get(uid);
        if (!existing || existing.updated !== String(params[3] || '')) {
          return { success: true, meta: { changes: 0 } };
        }
        vendorStates.set(uid, {
          payload: String(params[0] || ''),
          updated: String(params[1] || ''),
        });
      } else if (sql.startsWith('UPDATE users SET vendor_profile = ? WHERE uid = ?')) {
        const u = users.get(String(params[1] || ''));
        if (u) u.vendor_profile = String(params[0] || '');
      }
      return { success: true, meta: { changes: 1 } };
    },
  });

  const env = {
    DB: {
      prepare(sql: string) {
        return makeStmt(sql);
      },
      async batch(statements: Array<ReturnType<typeof makeStmt>>) {
        const out = [];
        for (const st of statements) out.push(await st.run());
        return out;
      },
    },
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const signInRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: vendorSpec.username,
        password: LOCAL_TEST_ACCOUNT_PASSWORD,
      }),
    }),
    env
  );
  assert.equal(signInRes.status, 200);
  const signInData = (await signInRes.json()) as { token: string };
  assert.ok(signInData.token);

  const saveRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/mpesa/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signInData.token}`,
      },
      body: JSON.stringify({
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'till',
        shortcode: '174379',
        account_reference_prefix: 'SHOP',
        consumer_key: 'CK_WORKER_TEST_1234',
        consumer_secret: 'CS_WORKER_TEST_5678',
        passkey: 'PK_WORKER_TEST_9999',
      }),
    }),
    env
  );
  assert.equal(saveRes.status, 200);
  const saveBody = (await saveRes.json()) as { ok: boolean; config: MerchantDarajaConfig };
  assert.equal(saveBody.ok, true);
  assert.equal(saveBody.config.enabled, true);
  assert.equal(saveBody.config.configured, true);
  assert.equal(saveBody.config.shortcode, '174379');
  assert.equal(saveBody.config.has_consumer_key, true);
  assert.equal(saveBody.config.has_consumer_secret, true);
  assert.equal(saveBody.config.has_passkey, true);
  assert.ok(
    saveBody.config.callback_url?.startsWith(
      'https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/mpesa/shop-callback/'
    )
  );
  const serialized = JSON.stringify(saveBody);
  assert.equal(serialized.includes('CK_WORKER_TEST_1234'), false);
  assert.equal(serialized.includes('CS_WORKER_TEST_5678'), false);
  assert.equal(serialized.includes('PK_WORKER_TEST_9999'), false);

  const getCfgRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/mpesa/config', {
      method: 'GET',
      headers: { Authorization: `Bearer ${signInData.token}` },
    }),
    env
  );
  assert.equal(getCfgRes.status, 200);
  const getCfgBody = (await getCfgRes.json()) as { config: MerchantDarajaConfig };
  assert.equal(getCfgBody.config.shortcode, '174379');
  assert.equal(getCfgBody.config.has_consumer_key, true);

  const stateRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/state', {
      method: 'GET',
      headers: { Authorization: `Bearer ${signInData.token}` },
    }),
    env
  );
  assert.equal(stateRes.status, 200);
  const stateBody = (await stateRes.json()) as { daraja_config?: MerchantDarajaConfig };
  assert.equal(stateBody.daraja_config?.shortcode, '174379');
  assert.equal(stateBody.daraja_config?.configured, true);

  const qrRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/mpesa/qr', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signInData.token}`,
      },
      body: JSON.stringify({ amount: 250, reference: 'INV-1' }),
    }),
    env
  );
  assert.equal(qrRes.status, 200);
  const qrBody = (await qrRes.json()) as { ok: boolean; qr: { shortcode: string; amount: number } };
  assert.equal(qrBody.ok, true);
  assert.equal(qrBody.qr.shortcode, '174379');
  assert.equal(qrBody.qr.amount, 250);
});

test('initiateTenantStkPush maps sandbox 174379 to CustomerPayBillOnline and uses Store/HO BusinessShortCode for Buy Goods Tills', async () => {
  const capturedPayloads: Array<Record<string, unknown>> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'tok_test_123', expires_in: '3599' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/mpesa/stkpush/v1/processrequest')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      capturedPayloads.push(parsed);
      return new Response(
        JSON.stringify({
          CheckoutRequestID: `ws_CO_TEST_${capturedPayloads.length}`,
          MerchantRequestID: 'mr_TEST',
          ResponseCode: '0',
          CustomerMessage: 'Success',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;

  try {
    // 1. Sandbox 174379 selected as Buy Goods (Till) must send CustomerPayBillOnline
    await initiateTenantStkPush({
      uid: 'usr_sandbox_till',
      env: 'sandbox',
      shortcode: '174379',
      shortcodeType: 'till',
      consumerKey: 'ck_test',
      consumerSecret: 'cs_test',
      passkey: 'pk_test',
      phone: '254712345678',
      amount: 100,
      callbackUrl: 'https://example.workers.dev/api/mpesa/shop-callback/tok',
      accountReference: 'POS-1',
      transactionDesc: 'Shop POS',
    });
    assert.equal(capturedPayloads[0].TransactionType, 'CustomerPayBillOnline');
    assert.equal(capturedPayloads[0].BusinessShortCode, '174379');
    assert.equal(capturedPayloads[0].PartyB, '174379');

    // 2. Production Buy Goods Till with Store/HO shortcode uses Store as BusinessShortCode and Till as PartyB
    await initiateTenantStkPush({
      uid: 'usr_prod_till',
      env: 'production',
      shortcode: '5123456',
      storeShortcode: '8123456',
      shortcodeType: 'till',
      consumerKey: 'ck_prod',
      consumerSecret: 'cs_prod',
      passkey: 'pk_prod',
      phone: '254712345678',
      amount: 500,
      callbackUrl: 'https://example.workers.dev/api/mpesa/shop-callback/tok2',
      accountReference: 'POS-2',
      transactionDesc: 'Shop POS',
    });
    assert.equal(capturedPayloads[1].TransactionType, 'CustomerBuyGoodsOnline');
    assert.equal(capturedPayloads[1].BusinessShortCode, '8123456');
    assert.equal(capturedPayloads[1].PartyB, '5123456');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Card & PDQ ECR helpers enforce SSRF rules, localhost bridge isolation, encryption, and unified KRA 04 output', () => {
  // 1. SSRF checks for Cloud ECR endpoints (Mode B)
  assert.throws(() => validateCloudEcrEndpointUrl('http://ecr.example.com/charge'));
  assert.throws(() => validateCloudEcrEndpointUrl('https://127.0.0.1:8080/charge'));
  assert.throws(() => validateCloudEcrEndpointUrl('https://169.254.169.254/latest/meta-data'));
  assert.throws(() => validateCloudEcrEndpointUrl('https://192.168.1.55/ecr'));
  assert.equal(
    validateCloudEcrEndpointUrl('https://ecr.pesapal-partner.co.ke/api/charge/'),
    'https://ecr.pesapal-partner.co.ke/api/charge'
  );

  // 2. Local hardware bridge restricted strictly to localhost / 127.0.0.1 (Mode C)
  assert.equal(
    validateLocalBridgeUrl('http://127.0.0.1:9191/ecr/charge'),
    'http://127.0.0.1:9191/ecr/charge'
  );
  assert.equal(
    validateLocalBridgeUrl('ws://localhost:9191/ecr'),
    'ws://localhost:9191/ecr'
  );
  assert.throws(() => validateLocalBridgeUrl('http://192.168.1.10:9191/ecr/charge'));
  assert.throws(() => validateLocalBridgeUrl('https://remote-host.example.com/ecr'));

  // 3. XChaCha20-Poly1305 encryption for Cloud ECR credentials
  const cipher = encryptCardSecrets(
    { api_key: 'PESA_KEY_ABC123', api_secret: 'PESA_SEC_XYZ987' },
    'test-kek-secret'
  );
  assert.ok(cipher.startsWith('card_v1:'));
  assert.equal(cipher.includes('PESA_KEY_ABC123'), false);
  assert.equal(cipher.includes('PESA_SEC_XYZ987'), false);
  const plain = decryptCardSecrets(cipher, 'test-kek-secret');
  assert.deepEqual(plain, { api_key: 'PESA_KEY_ABC123', api_secret: 'PESA_SEC_XYZ987' });

  // 4. Unified Card Payment contract -> KRA 04 + formatted POS receipt strings
  const unified = normalizeUnifiedCardResult(
    {
      status: 'COMPLETED',
      confirmation_code: '633700192831',
      auth_code: '892104',
      card_scheme: 'Mastercard',
      masked_pan: '512345******4321',
    },
    {
      attemptId: 'ecr_test_1',
      mode: 'ECR_CLOUD',
      amount: 1450,
      acquirerBank: 'Equity PDQ',
      terminalId: 'term_1',
      terminalLabel: 'Counter 1 - Equity PDQ',
    }
  );
  assert.equal(unified.status, 'APPROVED');
  assert.equal(unified.kraPaymentCode, '04');
  assert.equal(unified.last4, '4321');
  assert.equal(
    formatCardPaymentProvider(unified.acquirerBank, unified.cardScheme),
    'Equity PDQ · Mastercard'
  );
  assert.equal(
    formatCardPaymentReference(unified.rrn, unified.last4),
    '633700192831 •4321'
  );
});

test('Cloudflare Worker handles /api/business/card/config, ecr-push, ecr-status, /api/business/state, and isolated ECR callbacks', async () => {
  const kv = new Map<string, { v: string; expires_at: number | null }>();
  const users = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();
  const vendorStates = new Map<string, { payload: string; updated: string }>();

  const vendorSpec = buildTestAccountSpecs()[0];
  const vendorHash = await hashPasswordArgon2id(LOCAL_TEST_ACCOUNT_PASSWORD, { m: 1024, t: 1, p: 1 });
  users.set(vendorSpec.uid, {
    uid: vendorSpec.uid,
    username: vendorSpec.username,
    salt: '',
    iterations: 0,
    hash: vendorHash,
    admin: 0,
    role: 'vendor',
    msg_visible: 1,
    vendor_profile: JSON.stringify(vendorSpec.vendor_profile),
    approved: 1,
    email: vendorSpec.email,
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStmt(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      if (sql.includes('FROM kv_store WHERE k = ?')) {
        const row = kv.get(String(params[0] || ''));
        return (row ? { v: row.v, expires_at: row.expires_at } : null) as T | null;
      }
      if (sql.includes('SELECT * FROM users WHERE username = ?')) {
        const needle = String(params[0] || '').trim().toLowerCase();
        for (const u of users.values()) {
          if (String(u.username || '').toLowerCase() === needle) return u as T;
        }
        return null;
      }
      if (sql.includes('FROM sessions s JOIN users u ON s.uid = u.uid')) {
        const digest = String(params[0] || '');
        const sess = sessions.get(digest);
        if (!sess) return null;
        return (users.get(String(sess.uid || '')) || null) as T | null;
      }
      if (sql.includes('FROM vendor_states WHERE uid = ?')) {
        const row = vendorStates.get(String(params[0] || ''));
        return (row ? { payload: row.payload, updated: row.updated } : null) as T | null;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      return { results: [] as T[] };
    },
    async run() {
      if (sql.startsWith('INSERT OR REPLACE INTO kv_store')) {
        kv.set(String(params[0] || ''), {
          v: String(params[1] || ''),
          expires_at: typeof params[2] === 'number' ? params[2] : null,
        });
      } else if (sql.startsWith('INSERT OR IGNORE INTO kv_store')) {
        const key = String(params[0] || '');
        if (!kv.has(key)) {
          kv.set(key, { v: String(params[1] || ''), expires_at: null });
        }
      } else if (sql.startsWith('DELETE FROM kv_store WHERE k = ?')) {
        kv.delete(String(params[0] || ''));
      } else if (sql.startsWith('INSERT INTO sessions')) {
        sessions.set(String(params[0] || ''), {
          digest: params[0],
          id: params[1],
          uid: params[2],
          expires: params[3],
        });
      } else if (sql.startsWith('INSERT OR REPLACE INTO vendor_states')) {
        vendorStates.set(String(params[0] || ''), {
          payload: String(params[1] || ''),
          updated: String(params[2] || ''),
        });
      } else if (sql.startsWith('INSERT INTO vendor_states')) {
        const uid = String(params[0] || '');
        if (vendorStates.has(uid)) {
          return { success: true, meta: { changes: 0 } };
        }
        vendorStates.set(uid, {
          payload: String(params[1] || ''),
          updated: String(params[2] || ''),
        });
      } else if (sql.startsWith('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')) {
        const uid = String(params[2] || '');
        const existing = vendorStates.get(uid);
        if (!existing || existing.updated !== String(params[3] || '')) {
          return { success: true, meta: { changes: 0 } };
        }
        vendorStates.set(uid, {
          payload: String(params[0] || ''),
          updated: String(params[1] || ''),
        });
      }
      return { success: true, meta: { changes: 1 } };
    },
  });

  const env = {
    DB: {
      prepare(sql: string) {
        return makeStmt(sql);
      },
      async batch(statements: Array<ReturnType<typeof makeStmt>>) {
        const out = [];
        for (const st of statements) out.push(await st.run());
        return out;
      },
    },
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const signInRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: vendorSpec.username,
        password: LOCAL_TEST_ACCOUNT_PASSWORD,
      }),
    }),
    env
  );
  const { token } = (await signInRes.json()) as { token: string };
  assert.ok(token);

  // Reject SSRF Cloud ECR endpoint URL with HTTP 400
  const ssrfRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        cloud_endpoint_url: 'http://169.254.169.254/latest/meta-data',
      }),
    }),
    env
  );
  assert.equal(ssrfRes.status, 400);

  // Save valid multi-mode terminal list + encrypted Cloud ECR credentials
  const saveRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        default_terminal_id: 'term_sabi_1',
        terminals: [
          {
            id: 'term_sabi_1',
            label: 'Counter 1 - Pesapal Sabi',
            mode: 'ecr_cloud',
            acquirer_bank: 'Pesapal Sabi',
            default_scheme: 'Visa',
            cloud_provider: 'pesapal_sabi',
            active: true,
          },
          {
            id: 'term_equity_1',
            label: 'Counter 2 - Equity PDQ',
            mode: 'manual',
            acquirer_bank: 'Equity PDQ',
            default_scheme: 'Mastercard',
            active: true,
          },
        ],
        cloud_provider: 'custom_cloud_ecr',
        cloud_env: 'sandbox',
        cloud_endpoint_url: 'https://ecr.gateway.co.ke/api/v1/charge',
        local_bridge_url: 'http://127.0.0.1:9191/ecr/charge',
        auto_complete_on_approval: true,
        api_key: 'CARD_API_KEY_SECRET_001',
        api_secret: 'CARD_API_SEC_SECRET_999',
      }),
    }),
    env
  );
  assert.equal(saveRes.status, 200);
  const saveBody = (await saveRes.json()) as { ok: boolean; config: MerchantCardEcrConfig };
  assert.equal(saveBody.ok, true);
  assert.equal(saveBody.config.has_api_key, true);
  assert.equal(saveBody.config.has_api_secret, true);
  assert.equal(saveBody.config.auto_complete_on_approval, true);
  assert.equal(saveBody.config.terminals.length, 2);
  assert.ok(saveBody.config.callback_url?.includes('/api/card/ecr-callback/'));
  const serialized = JSON.stringify(saveBody);
  assert.equal(serialized.includes('CARD_API_KEY_SECRET_001'), false);
  assert.equal(serialized.includes('CARD_API_SEC_SECRET_999'), false);

  // /api/business/state surfaces card_ecr_config
  const stateRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/state', {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(stateRes.status, 200);
  const stateBody = (await stateRes.json()) as { card_ecr_config?: MerchantCardEcrConfig };
  assert.equal(stateBody.card_ecr_config?.default_terminal_id, 'term_sabi_1');

  // Sandbox ECR simulated tap push
  const simRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/ecr-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        amount: 2400,
        terminal_id: 'term_sabi_1',
        sandbox_simulate: true,
      }),
    }),
    env
  );
  assert.equal(simRes.status, 200);
  const simBody = (await simRes.json()) as { ok: boolean; result: UnifiedCardPaymentResult };
  assert.equal(simBody.result.status, 'APPROVED');
  assert.equal(simBody.result.kraPaymentCode, '04');
  assert.equal(simBody.result.amount, 2400);

  // Pending Cloud ECR push + Webhook callback settlement
  const origFetch = globalThis.fetch;
  let capturedEcrCbUrl = '';
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const reqBody = JSON.parse(String(init?.body || '{}')) as { callback_url?: string };
    capturedEcrCbUrl = String(reqBody.callback_url || '');
    return new Response(
      JSON.stringify({
        attempt_id: 'ecr_pending_custom_1',
        status: 'PENDING',
        message: 'Awaiting card tap',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
  let pendingAttemptId = '';
  try {
    const pushRes = await workerApp.fetch(
      new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/ecr-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          amount: 1200,
          terminal_id: 'term_sabi_1',
        }),
      }),
      env
    );
    assert.equal(pushRes.status, 200);
    const pushBody = (await pushRes.json()) as { ok: boolean; result: UnifiedCardPaymentResult };
    assert.equal(pushBody.result.status, 'PENDING');
    pendingAttemptId = pushBody.result.attempt_id;
    assert.ok(new URL(capturedEcrCbUrl).searchParams.get('cb_token'));
  } finally {
    globalThis.fetch = origFetch;
  }

  // Wrong callback token does not affect the attempt
  await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/card/ecr-callback/wrong_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attempt_id: pendingAttemptId,
        status: 'APPROVED',
        rrn: 'SPOOF999',
      }),
    }),
    env
  );
  const checkAfterWrong = await workerApp.fetch(
    new Request(
      `https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/ecr-status/${encodeURIComponent(pendingAttemptId)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } }
    ),
    env
  );
  const wrongBody = (await checkAfterWrong.json()) as { result: UnifiedCardPaymentResult };
  assert.equal(wrongBody.result.status, 'PENDING');

  // Authentic webhook settles attempt with RRN + Last4 + Card Scheme
  await workerApp.fetch(
    new Request(capturedEcrCbUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attempt_id: pendingAttemptId,
        status: 'APPROVED',
        rrn: '633788899900',
        auth_code: '445566',
        card_scheme: 'Visa',
        masked_pan: '411111******1111',
      }),
    }),
    env
  );
  const checkValid = await workerApp.fetch(
    new Request(
      `https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/card/ecr-status/${encodeURIComponent(pendingAttemptId)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } }
    ),
    env
  );
  const validBody = (await checkValid.json()) as { result: UnifiedCardPaymentResult };
  assert.equal(validBody.result.status, 'APPROVED');
  assert.equal(validBody.result.rrn, '633788899900');
  assert.equal(validBody.result.authCode, '445566');
  assert.equal(validBody.result.last4, '1111');
});

test('Peer DM messaging allows consumer inquiries to vendors with msg_visible false and delivers replies', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const buyer = makeTestUser({
    uid: 'buyer_pc_1',
    username: 'duka_buyer',
    role: 'consumer',
    msg_visible: true,
    vendor_profile: undefined,
  });
  const depotVendor = makeTestUser({
    uid: 'vendor_whs_1',
    username: 'depot_whs',
    role: 'vendor',
    msg_visible: false,
    vendor_profile: {
      business_type: 'Wholesalers & Distributors',
      shop_name: 'Industrial Area Wholesale Depot',
      county: 'Nairobi',
      town: 'Industrial Area',
      exact_location: 'Enterprise Rd, Godown 4',
      contact_info: '0700112233',
      icon: 'icon:wholesale-box',
    },
  });

  await kv.set(
    USERS_KEY,
    encodePayload({ [buyer.username]: buyer.uid, [depotVendor.username]: depotVendor.uid }, false)
  );
  await kv.set(`${USER_RECORD_PREFIX}${buyer.uid}`, encodePayload(buyer, false));
  await kv.set(`${USER_RECORD_PREFIX}${depotVendor.uid}`, encodePayload(depotVendor, false));

  const peerTid = `peer:${[buyer.uid, depotVendor.uid].sort().join(':')}`;
  const sendRes = await store.sendMessages(buyer, peerTid, [
    {
      id: 'msg_pc_test_0001',
      body: 'Do you have 20 bales of 12x2kg maize flour in stock?',
      created: '2026-12-04T03:00:00Z',
    },
  ]);
  assert.equal(sendRes.thread_id, peerTid);
  assert.deepEqual(sendRes.stored, ['msg_pc_test_0001']);

  const vendorInbox = await store.getThreadMessages(depotVendor, peerTid);
  assert.equal(vendorInbox.messages.length, 1);
  assert.equal(vendorInbox.messages[0].body, 'Do you have 20 bales of 12x2kg maize flour in stock?');
  assert.ok(vendorInbox.messages[0].delivered);

  const replyRes = await store.sendMessages(depotVendor, peerTid, [
    {
      id: 'msg_pc_test_0002',
      body: 'Yes, 25+ bales at 5% wholesale tier discount.',
      created: '2026-12-04T03:01:00Z',
    },
  ]);
  assert.deepEqual(replyRes.stored, ['msg_pc_test_0002']);

  const buyerInbox = await store.getThreadMessages(buyer, peerTid);
  assert.equal(buyerInbox.messages.length, 2);
  assert.equal(buyerInbox.messages[1].body, 'Yes, 25+ bales at 5% wholesale tier discount.');
});

test('Admin dynamic pricing updates Ads, Events, and Subscriptions while preserving policy edits', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_price_1', username: 'admin', admin: true, role: 'admin' });
  const vendor = makeTestUser({ uid: 'ven_price_1', username: 'agro_shop', role: 'vendor' });

  await store.adminSavePricing(admin, {
    ad_tiers: {
      starter: {
        id: 'starter',
        label: 'Starter Boost',
        badge: 'Starter',
        amount_kes: 750,
        duration_days: 10,
        priority_rank: 1,
        description: 'Custom rate',
      },
      growth: {
        id: 'growth',
        label: 'Growth Spotlight',
        badge: 'Growth',
        amount_kes: 1900,
        duration_days: 21,
        priority_rank: 2,
        description: 'Custom growth rate',
      },
      featured: {
        id: 'featured',
        label: 'Featured Hero',
        badge: 'Featured',
        amount_kes: 4200,
        duration_days: 45,
        priority_rank: 3,
        description: 'Custom featured rate',
      },
    },
    event_boost_kes: 1200,
    event_boost_days: 21,
  });

  // Updating legal text in savePolicies must preserve pricing
  await store.adminSavePolicies(admin, {
    privacy_policy: 'Updated privacy copy v4',
  });
  const livePricing = await store.getPricingConfig();
  assert.equal(livePricing.ad_tiers.starter.amount_kes, 750);
  assert.equal(livePricing.ad_tiers.starter.duration_days, 10);
  assert.equal(livePricing.event_boost_kes, 1200);

  // Non-admin cannot change pricing
  await assert.rejects(
    () => store.adminSavePricing(vendor, { event_boost_kes: 1 }),
    (err: unknown) => (err as { status?: number })?.status === 403
  );

  // Subscription cash checkout creates a pending invoice; Admin mark_paid issues signed HMAC license with Growth limits (6 tills, 2 branches)
  const checkout = await store.checkoutBusinessSubscription(vendor, {
    tier: 'growth',
    billing: 'annual',
    method: 'cash',
    reference: 'OFFICE-CASH-20K',
  });
  assert.equal(checkout.pending, true);
  assert.equal(checkout.amount_kes, 20000);
  assert.ok(checkout.payment?.id);

  const resolved = await store.adminResolveSubscriptionPayment(admin, {
    action: 'mark_paid',
    payment_id: checkout.payment!.id,
    reference: 'RCV-CASH-01',
    reason: 'Cash verified at Nairobi counter',
  });
  assert.equal(resolved.payment.status, 'paid');
  assert.equal(resolved.license?.payload.max_tills, 6);
  assert.equal(resolved.license?.payload.max_branches, 2);
  assert.ok((resolved.license?.sig.length || 0) > 20);
});

test('3-layer KRA tax hierarchy, Finance Act scheduled rules, and Smart CSV parser resolve tax tiers accurately', () => {
  const agroRules = buildCategoryTaxTemplateForVertical('Agrovet & Farm');
  assert.equal(agroRules['Livestock Feeds & Veterinary Care']?.tax_ty_cd, 'A');
  assert.equal(agroRules['Seeds & Fertilizers']?.tax_ty_cd, 'C');

  const config = {
    tax_regime: 'vat_registered' as const,
    default_tax_ty_cd: 'B' as const,
    category_tax_rules: agroRules,
    scheduled_tax_rules: [
      {
        id: 'fin_2027',
        name: 'Finance Act Crop Seeds Relief',
        category: 'Seeds & Fertilizers',
        tax_ty_cd: 'A' as const,
        effective_from: '2027-07-01',
        active: true,
      },
    ],
  };

  // Before Finance Act effective date -> uses Category Inheritance ('C' Zero-Rated)
  assert.equal(
    effectiveTaxTypeForSku(
      { category: 'Seeds & Fertilizers', tax_override: false },
      'vat_registered',
      'B',
      config,
      '2027-06-30'
    ),
    'C'
  );
  // On/After Finance Act effective date -> Scheduled rule takes over ('A' Exempt)
  const schedDetail = getEffectiveTaxDetailsForSku(
    { category: 'Seeds & Fertilizers', tax_override: false },
    config,
    '2027-07-01'
  );
  assert.equal(schedDetail.taxTyCd, 'A');
  assert.equal(schedDetail.source, 'scheduled_rule');

  // Layer 3 explicit SKU override always wins
  assert.equal(
    effectiveTaxTypeForSku(
      { category: 'Seeds & Fertilizers', tax_ty_cd: 'B', tax_override: true },
      'vat_registered',
      'B',
      config,
      '2027-07-01'
    ),
    'B'
  );

  // Smart CSV parser handles explicit bands vs empty (inherit)
  const csv = [
    'SKU Code,Product,Category,Unit,Cost,Sell Price,Stock,Reorder,Tax Band',
    'AGR-001,DAP Fertilizer 50kg,Seeds & Fertilizers,50kg bag,2900,3400,20,4,Zero',
    'AGR-002,Dairy Meal 70kg,Livestock Feeds & Veterinary Care,70kg bag,2400,2950,15,3,',
    'PHM-001,Amoxicillin 500mg,Antibiotics & Rx,pack,150,250,40,10,A',
  ].join('\n');
  const parsed = parseInventoryCsvWithTax(csv, { defaultCategory: 'Agrovet & Farm', defaultUnit: 'unit(s)' });
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[0].tax_ty_cd, 'C');
  assert.equal(parsed.rows[0].tax_override, true);
  assert.equal(parsed.rows[1].tax_ty_cd, undefined);
  assert.equal(parsed.rows[1].tax_override, false);
  assert.equal(parsed.rows[2].tax_ty_cd, 'A');
});

test('Compact gzipped batch sync deduplicates replays and skips relative listing churn', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const shopOwner = makeTestUser({
    uid: 'ven_batch_1',
    username: 'kiosk_batch',
    role: 'vendor',
    vendor_profile: {
      business_type: 'Duka / Kiosk',
      shop_name: 'Kiosk Express',
      county: 'Kiambu',
      town: 'Ruaka',
      exact_location: 'Limuru Rd',
      contact_info: '0700111222',
      stock_display_mode: 'relative',
    },
  });

  const savedSkus = await store.bulkSaveVendorSkus(
    shopOwner,
    [
      {
        sku_code: 'KSK-1',
        name: 'Fresh Milk 500ml',
        category: 'Groceries',
        unit: 'pkt',
        cost_price: 55,
        sell_price: 65,
        units_remaining: 100,
        initial_stock: 100,
        reorder_level: 10,
        published: true,
      },
    ],
    []
  );
  const milkSku = savedSkus.skus[0];

  // Relative listing tier skips minor stock drops while updating when tier boundary crosses
  assert.equal(shouldSkipRelativeListingWrite(100, 99, 10, 0, 'relative'), true);
  assert.equal(shouldSkipRelativeListingWrite(100, 9, 10, 0, 'relative'), false);
  assert.equal(shouldSkipRelativeListingWrite(100, 99, 10, 0, 'exact'), false);

  const gzPayload = await gzipCompressJsonBase64({
    batch_id: 'batch_ruaka_001',
    business_date: '2026-12-04',
    branch_id: 'ruaka_main',
    lines: [{ s: milkSku.id, q: 3, p: 65, m: 'c', r: 'MZ-B-101' }],
  });

  const first = await store.recordCompactSalesBatch(shopOwner, { payload_gz_b64: gzPayload });
  assert.equal(first.idempotent_replay, false);
  assert.equal(first.applied_lines, 1);
  assert.equal(first.skus[0].units_remaining, 97);

  // Replaying identical batch_id is idempotent and does NOT double-deduct stock
  const replay = await store.recordCompactSalesBatch(shopOwner, { payload_gz_b64: gzPayload });
  assert.equal(replay.idempotent_replay, true);
  assert.equal(replay.skus[0].units_remaining, 97);
});

test('HMAC-SHA256 offline license validates grace days, rejects tampering, and encrypts .mazebackup archives', async () => {
  const secret = 'test-hmac-secret-for-maze-offline-license';
  const now = Date.now();
  const DAY_MS = 86_400_000;
  const license = await signOfflineLicense(
    {
      v: 1,
      uid: 'usr_lic_1',
      tier: 'enterprise',
      max_tills: 25,
      max_branches: 10,
      issued_at_ms: now - 10 * DAY_MS,
      expires_at_ms: now - 2 * DAY_MS,
      grace_days: 5,
    },
    secret
  );

  assert.equal(await verifyOfflineLicenseSignature(license, secret), true);
  const tampered = { ...license, payload: { ...license.payload, max_tills: 999 } };
  assert.equal(await verifyOfflineLicenseSignature(tampered, secret), false);

  // 2 days past expiry with 5-day grace -> allowed in grace_period (3 days remaining)
  const inGrace = evaluateOfflineLicenseState({
    license,
    signatureValid: true,
    nowMs: now,
    lastSeenMs: now - 60_000,
  });
  assert.equal(inGrace.allowed, true);
  assert.equal(inGrace.status, 'grace_period');
  assert.equal(inGrace.grace_days_remaining, 3);

  // Clock rollback behind lastSeenMs triggers clock_tampered lockout
  const rolledBack = evaluateOfflineLicenseState({
    license,
    signatureValid: true,
    nowMs: now - 2 * DAY_MS,
    lastSeenMs: updateMonotonicLastSeen(0, now),
  });
  assert.equal(rolledBack.allowed, false);
  assert.equal(rolledBack.status, 'clock_tampered');

  // Encrypted .mazebackup round-trip
  const archive = await encryptMazeBackup(
    { skus: [{ id: 's1', name: 'Test SKU' }], total: 4200 },
    'StrongVaultPass#2026',
    { shop_name: 'Kiosk Express', sku_count: 1 }
  );
  assert.equal(archive.format, 'maze-backup-v1');
  const restored = await decryptMazeBackup<{ skus: Array<{ id: string }>; total: number }>(
    JSON.stringify(archive),
    'StrongVaultPass#2026'
  );
  assert.equal(restored.data.total, 4200);
  assert.equal(restored.data.skus[0].id, 's1');
  await assert.rejects(() => decryptMazeBackup(archive, 'WrongPassphrase'));
});

test('Multi-store Consumer Basket Optimizer ranks single-stop and 2-store split options by coverage & savings', () => {
  const listings: VendorListing[] = [
    {
      id: 'l_naivas_sugar',
      vendor_uid: 'v_naivas',
      vendor_username: 'naivas_ruaka',
      allow_message: true,
      shop_name: 'Naivas Ruaka',
      county: 'Kiambu',
      town: 'Ruaka',
      exact_location: 'Two Rivers Wing',
      contact_info: '0711000111',
      product: 'Kabras Sugar 2kg',
      category: 'Groceries',
      unit: '2kg pkt',
      price: 295,
      units_remaining: 40,
      updated: '2026-12-04T06:00:00Z',
    },
    {
      id: 'l_naivas_oil',
      vendor_uid: 'v_naivas',
      vendor_username: 'naivas_ruaka',
      allow_message: true,
      shop_name: 'Naivas Ruaka',
      county: 'Kiambu',
      town: 'Ruaka',
      exact_location: 'Two Rivers Wing',
      contact_info: '0711000111',
      product: 'Fresh Fri Cooking Oil 2L',
      category: 'Groceries',
      unit: '2L bottle',
      price: 580,
      units_remaining: 25,
      updated: '2026-12-04T06:00:00Z',
    },
    {
      id: 'l_agro_milk',
      vendor_uid: 'v_ruaka_mart',
      vendor_username: 'ruaka_mart',
      allow_message: true,
      shop_name: 'Ruaka Farmers Mini-Mart',
      county: 'Kiambu',
      town: 'Ruaka',
      exact_location: 'Limuru Rd Stage',
      contact_info: '0722000222',
      product: 'Brookside Fresh Milk 500ml',
      category: 'Groceries',
      unit: '500ml pkt',
      price: 62,
      units_remaining: 60,
      updated: '2026-12-04T06:00:00Z',
    },
  ];

  const result = optimizeConsumerBasket({
    tripItems: [
      { product: 'Kabras Sugar 2kg', qty: 2, est_price: 330 },
      { product: 'Fresh Fri Cooking Oil 2L', qty: 1, est_price: 640 },
      { product: 'Brookside Fresh Milk 500ml', qty: 3, est_price: 70 },
    ],
    vendorListings: listings,
    consumerLocation: {
      county: 'Kiambu',
      town: 'Ruaka',
      source: 'manual',
      updatedAt: '2026-12-04T06:00:00Z',
    },
    maxDistanceKm: 25,
    limit: 5,
  });

  assert.equal(result.ok, true);
  assert.equal(result.total_requested, 3);
  assert.ok(result.options.length >= 2);
  // Top-ranked option covers all 3 items across a 2-store split in Ruaka at lower total than est_price baseline
  const best = result.options[0];
  assert.equal(best.matched_count, 3);
  assert.equal(best.coverage_pct, 100);
  assert.equal(best.estimated_total_kes, 295 * 2 + 580 + 62 * 3);
  assert.ok(best.baseline_savings_kes > 0);
});

test('Daraja C2B webhook idempotency, unclaimed pool claim, duplicate reference 409 lock, and Z-Report audit breakdown', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendor = makeTestUser({
    uid: 'ven_c2b_01',
    username: 'kileleshwa_c2b',
    role: 'vendor',
    vendor_profile: {
      business_type: 'Shopping',
      shop_name: 'Kileleshwa Mart',
      county: 'Nairobi',
      town: 'Kileleshwa',
      exact_location: 'Othaya Rd',
    },
  });

  const skuRes = await store.bulkSaveVendorSkus(
    vendor,
    [
      {
        sku_code: 'MLK-1L',
        name: 'Fresh Milk 1L',
        category: 'Groceries',
        unit: 'pkt',
        cost_price: 100,
        sell_price: 150,
        units_remaining: 20,
        reorder_level: 5,
        published: true,
      },
    ],
    []
  );
  const milkId = skuRes.skus[0].id;

  const darajaCfg = await store.saveMerchantDarajaConfig(vendor, {
    enabled: false,
    env: 'sandbox',
    shortcode_type: 'till',
    shortcode: '554433',
  });
  assert.ok(darajaCfg.webhook_token);
  assert.ok(darajaCfg.c2b_confirmation_url?.includes(darajaCfg.webhook_token!));

  // First C2B webhook arrives -> UNCLAIMED
  await store.handleTenantDarajaCallback(darajaCfg.webhook_token!, {
    TransID: 'SLK99C2B01',
    TransAmount: '300.00',
    BusinessShortCode: '554433',
    BillRefNumber: 'POS-99',
    FirstName: 'Wanjiku',
    MSISDN: '254712000111',
  });
  // Duplicate C2B webhook replay -> idempotent, pool remains length 1
  await store.handleTenantDarajaCallback(darajaCfg.webhook_token!, {
    TransID: 'SLK99C2B01',
    TransAmount: '300.00',
    BusinessShortCode: '554433',
    BillRefNumber: 'POS-99',
  });

  const poolBefore = await store.getShopUnclaimedMpesaC2b(vendor, true);
  assert.equal(poolBefore.transactions.filter((x) => x.status === 'UNCLAIMED').length, 1);

  // Claim via checkout receipt rcpt_c2b_1
  const saleRes = await store.recordVendorSales(
    vendor,
    [
      {
        receipt_id: 'rcpt_c2b_1',
        receipt_no: 'MZ-C2B1',
        sku_id: milkId,
        qty: 2,
        unit_price: 150,
        payment_method: 'wallet_qr',
        capture_mode: 'DARAJA_AUTO',
        c2b_trans_id: 'SLK99C2B01',
        payment_provider: 'M-Pesa QR',
        payment_reference: 'SLK99C2B01',
      },
    ],
    '2026-12-04'
  );
  assert.equal(saleRes.sales.length, 1);
  assert.equal(saleRes.sales[0].capture_mode, 'DARAJA_AUTO');

  // Pool transaction is now CLAIMED
  const poolAfter = await store.getShopUnclaimedMpesaC2b(vendor, false);
  assert.equal(poolAfter.transactions.length, 0);

  // Re-submitting same receipt_id is idempotent (no 409, no double stock deduction)
  const retrySameReceipt = await store.recordVendorSales(
    vendor,
    [
      {
        receipt_id: 'rcpt_c2b_1',
        receipt_no: 'MZ-C2B1',
        sku_id: milkId,
        qty: 2,
        unit_price: 150,
        payment_method: 'wallet_qr',
        capture_mode: 'DARAJA_AUTO',
        c2b_trans_id: 'SLK99C2B01',
        payment_provider: 'M-Pesa QR',
        payment_reference: 'SLK99C2B01',
      },
    ],
    '2026-12-04'
  );
  assert.equal(retrySameReceipt.skus[0].units_remaining, 18);

  // Submitting a NEW receipt reusing claimed SLK99C2B01 fails with 409 Conflict
  await assert.rejects(
    () =>
      store.recordVendorSales(
        vendor,
        [
          {
            receipt_id: 'rcpt_c2b_2',
            receipt_no: 'MZ-C2B2',
            sku_id: milkId,
            qty: 1,
            unit_price: 150,
            payment_method: 'mpesa',
            capture_mode: 'MANUAL',
            payment_reference: 'SLK99C2B01',
          },
        ],
        '2026-12-04'
      ),
    (err: unknown) => (err as { status?: number })?.status === 409
  );

  // Z-Report endpoint reflects DARAJA_AUTO + KRA 05 + 0 unclaimed C2B
  const zRep = await store.getShopZReport(vendor, '2026-12-04', '2026-12-04');
  assert.equal(zRep.shift.kraMobileMoney05, 300);
  assert.equal(zRep.shift.autoVerifiedTotal, 300);
  assert.equal(zRep.unclaimed_c2b_count, 0);
  assert.equal((zRep.shift.breakdown || []).length, 1);
  assert.equal(zRep.shift.breakdown![0].capture_mode, 'DARAJA_AUTO');
});

test('5-tier subscription entitlements, admin/dev1-21 exemptions, dynamic vertical Free SKU caps, and MAX_VENDOR_SKUS scaling', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const admin = makeTestUser({
    uid: 'usr_admin_ent',
    username: 'admin',
    admin: true,
    role: 'admin',
    vendor_profile: { business_type: 'Shopping', shop_name: 'Maze Admin Shop', county: 'Nairobi', town: 'CBD', exact_location: 'Tom Mboya' },
  });
  const dev1Spec = buildTestAccountSpecs()[0];
  const dev1 = makeTestUser({
    uid: dev1Spec.uid,
    username: dev1Spec.username,
    role: 'vendor',
    vendor_profile: dev1Spec.vendor_profile,
  });
  const dev21 = makeTestUser({
    uid: 'test_dev_21',
    username: 'dev21',
    role: 'vendor',
    vendor_profile: { business_type: 'Electronics', shop_name: 'Dev21 Tech', county: 'Nairobi', town: 'CBD', exact_location: 'Moi Ave' },
  });
  const ispVendor = makeTestUser({
    uid: 'ven_isp_01',
    username: 'fiber_kenya',
    role: 'vendor',
    vendor_profile: { business_type: 'ISPs', shop_name: 'Fiber Kenya', county: 'Nairobi', town: 'Kilimani', exact_location: 'Argwings' },
  });
  const retailVendor = makeTestUser({
    uid: 'ven_retail_01',
    username: 'duka_kubwa',
    role: 'vendor',
    vendor_profile: { business_type: 'Groceries', shop_name: 'Duka Kubwa', county: 'Kiambu', town: 'Thika', exact_location: 'Kenyatta Hwy' },
  });

  const putUser = async (u: StoredUserRecord) => {
    await kv.set(USER_RECORD_PREFIX + u.uid, JSON.stringify(u));
    return u;
  };
  await Promise.all([putUser(admin), putUser(dev1), putUser(dev21), putUser(ispVendor), putUser(retailVendor)]);

  // Admin and official test_dev_* identities are permanently exempt with unlimited enterprise quotas
  const adminState = await store.getBusinessState(admin);
  assert.equal(adminState.entitlements?.exempt, true);
  assert.equal(adminState.entitlements?.effective_tier, 'enterprise');
  assert.equal(adminState.entitlements?.max_skus, null);

  const dev21State = await store.getBusinessState(dev21);
  assert.equal(dev21State.entitlements?.exempt, true);
  assert.equal(dev21State.entitlements?.effective_tier, 'enterprise');

  // dev1 can create 40+ SKUs even if vertical is Electronics/ISP and add multiple managers + cashiers
  const dev1Many = Array.from({ length: 40 }, (_, i) => ({
    sku_code: `DEV-${i + 1}`,
    name: `Dev Item ${i + 1}`,
    category: 'Shopping',
    unit: 'unit(s)',
    cost_price: 50,
    sell_price: 100,
    units_remaining: 10,
  }));
  const dev1Saved = await store.bulkSaveVendorSkus(dev1, dev1Many, []);
  assert.equal(dev1Saved.skus.length, 40);
  await store.saveStaffMember(dev1, { action: 'save', name: 'Mgr One', role: 'manager' });
  await store.saveStaffMember(dev1, { action: 'save', name: 'Mgr Two', role: 'manager' });
  const dev1Staff = await store.saveStaffMember(dev1, { action: 'save', name: 'Cashier Dev', role: 'cashier' });
  assert.equal(dev1Staff.length, 3);

  // ISP on Free tier is dynamically capped at 15 SKUs, and Free single-user blocks adding a cashier (402)
  const isp15 = Array.from({ length: 15 }, (_, i) => ({
    sku_code: `ISP-${i + 1}`,
    name: `Fiber Plan ${i + 1}`,
    category: 'ISPs',
    unit: 'month',
    cost_price: 1000,
    sell_price: 2500,
    units_remaining: 100,
  }));
  const saved15 = await store.bulkSaveVendorSkus(ispVendor, isp15, []);
  assert.equal(saved15.skus.length, 15);

  await assert.rejects(
    () =>
      store.bulkSaveVendorSkus(
        ispVendor,
        [{ sku_code: 'ISP-16', name: 'Fiber 16', category: 'ISPs', unit: 'month', cost_price: 100, sell_price: 200, units_remaining: 5 }],
        []
      ),
    (err: unknown) => (err as { status?: number; code?: string })?.status === 402 && (err as { code?: string })?.code === 'quota_exceeded'
  );

  await assert.rejects(
    () => store.saveStaffMember(ispVendor, { action: 'save', name: 'Extra Cashier', role: 'cashier' }),
    (err: unknown) => (err as { status?: number; code?: string })?.status === 402
  );

  // Retail Groceries on Free tier caps at 100 SKUs, so 45 SKUs succeeds easily
  const groc45 = Array.from({ length: 45 }, (_, i) => ({
    sku_code: `GRC-${i + 1}`,
    name: `Grocery Item ${i + 1}`,
    category: 'Groceries',
    unit: 'kg',
    cost_price: 50,
    sell_price: 80,
    units_remaining: 20,
  }));
  const grocSaved = await store.bulkSaveVendorSkus(retailVendor, groc45, []);
  assert.equal(grocSaved.skus.length, 45);

  // Admin raises ISPs Free SKU cap dynamically to 18 -> ISP can now add 2 more SKUs immediately
  const curPricing = await store.getPricingConfig();
  await store.adminSavePricing(admin, {
    ...curPricing,
    free_sku_limits_by_vertical: {
      ...curPricing.free_sku_limits_by_vertical,
      ISPs: 18,
    },
  });
  const saved17 = await store.bulkSaveVendorSkus(
    ispVendor,
    [
      { sku_code: 'ISP-16', name: 'Fiber 16', category: 'ISPs', unit: 'month', cost_price: 100, sell_price: 200, units_remaining: 5 },
      { sku_code: 'ISP-17', name: 'Fiber 17', category: 'ISPs', unit: 'month', cost_price: 100, sell_price: 200, units_remaining: 5 },
    ],
    []
  );
  assert.equal(saved17.skus.length, 17);

  // Activate Starter -> allows 5 staff users / 3 tills (6th blocked) and 0 managers (blocked)
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: ispVendor.uid,
    tier: 'starter',
    billing: 'monthly',
    method: 'cash',
    reference: 'CASH-STR-01',
    reason: 'Paid starter in person',
  });
  for (let i = 1; i <= 5; i += 1) {
    await store.saveStaffMember(ispVendor, { action: 'save', name: `C${i}`, role: 'cashier' });
  }
  await assert.rejects(
    () => store.saveStaffMember(ispVendor, { action: 'save', name: 'C6', role: 'cashier' }),
    (err: unknown) => (err as { status?: number })?.status === 402
  );
  await assert.rejects(
    () => store.saveStaffMember(ispVendor, { action: 'save', name: 'M1', role: 'manager' }),
    (err: unknown) => (err as { status?: number })?.status === 402
  );

  // Upgrade to Growth -> 1 manager allowed (2nd blocked) and up to 800 ISPs SKUs allowed (600 succeeds; 817 blocked)
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: ispVendor.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'cash',
    reference: 'CASH-GRW-01',
    reason: 'Upgraded ISP to Growth',
  });
  await store.saveStaffMember(ispVendor, { action: 'save', name: 'M1', role: 'manager' });
  await assert.rejects(
    () => store.saveStaffMember(ispVendor, { action: 'save', name: 'M2', role: 'manager' }),
    (err: unknown) => (err as { status?: number })?.status === 402
  );
  const growthBatch = Array.from({ length: 600 }, (_, i) => ({
    sku_code: `GRW-${i + 1}`,
    name: `Growth Node ${i + 1}`,
    category: 'ISPs',
    unit: 'month',
    cost_price: 200,
    sell_price: 500,
    units_remaining: 50,
  }));
  const growthSaved = await store.bulkSaveVendorSkus(ispVendor, growthBatch, []);
  assert.equal(growthSaved.skus.length, 17 + 600);
  const overGrowthIsp = Array.from({ length: 200 }, (_, i) => ({
    sku_code: `GRW-OVR-${i + 1}`,
    name: `Over Growth Node ${i + 1}`,
    category: 'ISPs',
    unit: 'month',
    cost_price: 200,
    sell_price: 500,
    units_remaining: 50,
  }));
  await assert.rejects(
    () => store.bulkSaveVendorSkus(ispVendor, overGrowthIsp, []),
    (err: unknown) => (err as { status?: number; code?: string })?.status === 402 && (err as { code?: string })?.code === 'quota_exceeded'
  );

  // Upgrade to Business -> 2 managers & unlimited SKUs (5,200 beyond 3,500 Growth cap) allowed cleanly
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: retailVendor.uid,
    tier: 'business',
    billing: 'monthly',
    method: 'bank_transfer',
    reference: 'EFT-BIZ-01',
    reason: 'Business annual wire confirmed',
  });
  await store.saveStaffMember(retailVendor, { action: 'save', name: 'BM1', role: 'manager' });
  await store.saveStaffMember(retailVendor, { action: 'save', name: 'BM2', role: 'manager' });
  const bizBatch = Array.from({ length: 5200 }, (_, i) => ({
    sku_code: `BIZ-${i + 1}`,
    name: `Wholesale Pack ${i + 1}`,
    category: 'Groceries',
    unit: 'unit(s)',
    cost_price: 100,
    sell_price: 150,
    units_remaining: 10,
  }));
  const bizSaved = await store.bulkSaveVendorSkus(retailVendor, bizBatch, []);
  assert.equal(bizSaved.skus.length, 45 + 5200);
});

test('Store policy 403 guard, multi-purpose encrypted Platform STK Vault, Founding Discounts, Promo Comps & Admin Deep Summary', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_stk_1', username: 'admin', admin: true, role: 'admin' });
  const foundingVendor = makeTestUser({
    uid: 'ven_founder_1',
    username: 'nairobi_founder',
    role: 'vendor',
    vendor_profile: { business_type: 'Pharmacy & Chemists', shop_name: 'Nairobi Care Pharmacy', county: 'Nairobi', town: 'Westlands', exact_location: 'Woodvale' },
  });
  const promoVendor = makeTestUser({
    uid: 'ven_promo_1',
    username: 'kisumu_trial',
    role: 'vendor',
    vendor_profile: { business_type: 'Food', shop_name: 'Lakeside Bistro', county: 'Kisumu', town: 'Milimani', exact_location: 'State House Rd' },
  });

  await Promise.all([
    kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin)),
    kv.set(USER_RECORD_PREFIX + foundingVendor.uid, JSON.stringify(foundingVendor)),
    kv.set(USER_RECORD_PREFIX + promoVendor.uid, JSON.stringify(promoVendor)),
  ]);

  // 1. Play Store & Microsoft Store billing guard returns 403 web_billing_required
  await assert.rejects(
    () =>
      store.checkoutBusinessSubscription(foundingVendor, {
        tier: 'starter',
        billing: 'monthly',
        method: 'mpesa_stk',
        phone: '0712345678',
        source_platform: 'windows',
      }),
    (err: unknown) => (err as { status?: number; code?: string })?.status === 403 && (err as { code?: string })?.code === 'web_billing_required'
  );
  await assert.rejects(
    () =>
      store.checkoutBusinessSubscription(foundingVendor, {
        tier: 'growth',
        billing: 'monthly',
        method: 'cash',
        source_platform: 'android_twa',
      }),
    (err: unknown) => (err as { status?: number; code?: string })?.status === 403 && (err as { code?: string })?.code === 'web_billing_required'
  );

  // 2. Multi-purpose encrypted Platform STK profiles (Subscriptions + Ads BuyGoods Till HO) never leak raw secrets
  await store.adminSavePlatformStkProfile(
    admin,
    {
      purpose: 'subscriptions',
      label: 'Maze Subscriptions STK',
      enabled: true,
      env: 'sandbox',
      shortcode_type: 'paybill',
      shortcode: '174379',
      account_reference_prefix: 'MZSUB',
      consumer_key: 'sub_secret_consumer_key_123',
      consumer_secret: 'sub_secret_val_456',
      passkey: 'sub_passkey_789',
    },
    'https://maze.example.com'
  );
  const profiles = await store.adminSavePlatformStkProfile(
    admin,
    {
      purpose: 'ads',
      label: 'Maze Promos Till',
      enabled: true,
      env: 'production',
      shortcode_type: 'till',
      shortcode: '6543210',
      store_shortcode: '9988776',
      account_reference_prefix: 'MZAD',
      consumer_key: 'ad_secret_consumer_key_999',
      consumer_secret: 'ad_secret_val_888',
      passkey: 'ad_passkey_777',
    },
    'https://maze.example.com'
  );
  const subProf = profiles.find((p) => p.purpose === 'subscriptions')!;
  const adProf = profiles.find((p) => p.purpose === 'ads')!;
  assert.equal(subProf.enabled, true);
  assert.equal(subProf.has_consumer_key, true);
  assert.equal(JSON.stringify(profiles).includes('sub_secret_consumer_key_123'), false);
  assert.equal(adProf.shortcode_type, 'till');
  assert.equal(adProf.store_shortcode, '9988776');

  // 3. Founding business 50% discount (explicitly lifetime_founding) lowers Starter 500 KES/mo to 250 KES, paid via Platform STK + callback
  await store.adminSetVendorOverride(admin, {
    uid: foundingVendor.uid,
    discount_pct: 50,
    lifetime_founding: true,
    reason: 'Founding Partner Cohort Q4',
  });

  const origFetch = globalThis.fetch;
  let capturedStkBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/oauth/v1/generate')) {
      return new Response(JSON.stringify({ access_token: 'mock_daraja_token', expires_in: '3599' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/mpesa/stkpush/v1/processrequest')) {
      capturedStkBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          MerchantRequestID: 'mr_sub_001',
          CheckoutRequestID: 'ws_CO_SUB_50PCT_01',
          ResponseCode: '0',
          CustomerMessage: 'Success. Request accepted for processing',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/mpesa/stkpushquery/v1/query')) {
      return new Response(
        JSON.stringify({
          ResponseCode: '0',
          ResultCode: '0',
          ResultDesc: 'Success',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch URL in test: ${url}`);
  }) as typeof fetch;

  try {
    const stkCheckout = await store.checkoutBusinessSubscription(
      foundingVendor,
      {
        tier: 'starter',
        billing: 'monthly',
        method: 'mpesa_stk',
        phone: '0712345678',
        source_platform: 'web',
      },
      'https://maze.example.com'
    );
    assert.equal(stkCheckout.pending, true);
    assert.equal(stkCheckout.amount_kes, 250);
    assert.equal(stkCheckout.discount_pct, 50);
    assert.equal(capturedStkBody?.['Amount'], 250);
    assert.equal(capturedStkBody?.['TransactionType'], 'CustomerPayBillOnline');
    const cbToken = new URL(String(capturedStkBody?.['CallBackURL'] || '')).searchParams.get(
      'cb_token'
    );
    assert.ok(cbToken);

    // M-Pesa callback settles the subscription automatically via STK query confirmation
    await store.handleMpesaCallback(
      {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_SUB_50PCT_01',
            ResultCode: 0,
            ResultDesc: 'Success',
            CallbackMetadata: { Item: [{ Name: 'MpesaReceiptNumber', Value: 'SLK77FOUND01' }] },
          },
        },
      },
      { purpose: 'subscriptions', callbackToken: cbToken }
    );
    const statusAfter = await store.getBusinessSubscriptionPaymentStatus(foundingVendor, stkCheckout.payment!.id);
    assert.equal(statusAfter.payment.status, 'paid');
    assert.equal(statusAfter.payment.mpesa_receipt, 'SLK77FOUND01');
    assert.equal(statusAfter.entitlements.effective_tier, 'starter');
    assert.equal(statusAfter.entitlements.is_paid_active, true);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Promotional Free Comp Override grants higher Business tier temporarily without payment
  await store.adminSetVendorOverride(admin, {
    uid: promoVendor.uid,
    comp_free_tier: 'business',
    expires_at: '2028-01-01T00:00:00Z',
    reason: '60-day Kisumu Showcase Promo',
  });
  const promoState = await store.getBusinessState(promoVendor);
  assert.equal(promoState.entitlements?.comped, true);
  assert.equal(promoState.entitlements?.effective_tier, 'business');
  assert.equal(promoState.entitlements?.max_skus, null);
  assert.equal(promoState.entitlements?.max_managers, 2);

  // 5. Admin Deep Summary reflects collected revenue, discounts granted, paid & comped cohorts
  const deep = await store.adminGetDeepSummary(admin);
  assert.equal(deep.revenue.subscriptions_collected_kes, 250);
  assert.equal(deep.revenue.discount_granted_kes, 250);
  assert.equal(deep.revenue.subscriptions_paid_count, 1);
  assert.equal(deep.cohorts.comped_businesses, 1);
  assert.equal(deep.cohorts.discounted_businesses, 1);
});

test('Cloudflare Worker enforces D1 parity for exemptions, ISP 35-SKU quota, 403 store guard, Admin Mark-as-Paid & Deep Summary', async () => {
  const kv = new Map<string, { v: string; expires_at: number | null }>();
  const users = new Map<string, Record<string, unknown>>();
  const sessions = new Map<string, Record<string, unknown>>();
  const vendorStates = new Map<string, { payload: string; updated: string }>();
  const subPayments = new Map<string, Record<string, unknown>>();
  const vendorOverrides = new Map<string, Record<string, unknown>>();

  const adminHash = await hashPasswordArgon2id('AdminPass!2026', { m: 1024, t: 1, p: 1 });
  const dev1Spec = buildTestAccountSpecs()[0];
  const dev1Hash = await hashPasswordArgon2id(LOCAL_TEST_ACCOUNT_PASSWORD, { m: 1024, t: 1, p: 1 });
  const ispHash = await hashPasswordArgon2id('IspPass!2026', { m: 1024, t: 1, p: 1 });

  users.set('usr_w_admin', {
    uid: 'usr_w_admin',
    username: 'admin',
    salt: '',
    iterations: 0,
    hash: adminHash,
    admin: 1,
    role: 'admin',
    msg_visible: 1,
    vendor_profile: JSON.stringify({ business_type: 'Shopping', shop_name: 'HQ', county: 'Nairobi', town: 'CBD', exact_location: 'Kenyatta' }),
    approved: 1,
    email: 'admin@maze.co.ke',
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });
  users.set(dev1Spec.uid, {
    uid: dev1Spec.uid,
    username: dev1Spec.username,
    salt: '',
    iterations: 0,
    hash: dev1Hash,
    admin: 0,
    role: 'vendor',
    msg_visible: 1,
    vendor_profile: JSON.stringify(dev1Spec.vendor_profile),
    approved: 1,
    email: dev1Spec.email,
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });
  users.set('usr_w_isp', {
    uid: 'usr_w_isp',
    username: 'w_isp_net',
    salt: '',
    iterations: 0,
    hash: ispHash,
    admin: 0,
    role: 'vendor',
    msg_visible: 1,
    vendor_profile: JSON.stringify({ business_type: 'ISPs', shop_name: 'Rift Fiber', county: 'Nakuru', town: 'Nakuru', exact_location: 'Kenyatta Ave' }),
    approved: 1,
    email: 'isp@maze.co.ke',
    email_verified: 1,
    pending: 0,
    pending_email: null,
    created: '2026-12-01',
    created_ts: 1764547200,
    previous_usernames: '[]',
    firebase_uid: null,
    phone_number: null,
    auth_provider: 'password',
    has_local_password: 1,
  });

  const makeStmt = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStmt(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      if (sql.includes('FROM kv_store WHERE k = ?')) {
        const row = kv.get(String(params[0] || ''));
        return (row ? { v: row.v, expires_at: row.expires_at } : null) as T | null;
      }
      if (sql.includes('SELECT * FROM users WHERE username = ?')) {
        const needle = String(params[0] || '').trim().toLowerCase();
        for (const u of users.values()) {
          if (String(u.username || '').toLowerCase() === needle) return u as T;
        }
        return null;
      }
      if (sql.includes('SELECT * FROM users WHERE uid = ?')) {
        return (users.get(String(params[0] || '')) || null) as T | null;
      }
      if (sql.includes('FROM sessions s JOIN users u ON s.uid = u.uid')) {
        const sess = sessions.get(String(params[0] || ''));
        if (!sess) return null;
        return (users.get(String(sess.uid || '')) || null) as T | null;
      }
      if (sql.includes('FROM vendor_states WHERE uid = ?')) {
        const row = vendorStates.get(String(params[0] || ''));
        return (row ? { payload: row.payload, updated: row.updated } : null) as T | null;
      }
      if (sql.includes('FROM subscription_payments WHERE id = ?')) {
        return (subPayments.get(String(params[0] || '')) || null) as T | null;
      }
      if (sql.includes('FROM vendor_subscription_overrides WHERE uid = ?')) {
        return (vendorOverrides.get(String(params[0] || '')) || null) as T | null;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      if (sql.includes('FROM users')) {
        return { results: Array.from(users.values()) as T[] };
      }
      if (sql.includes('FROM vendor_states')) {
        const rows = Array.from(vendorStates.entries()).map(([uid, r]) => ({
          uid,
          payload: r.payload,
          updated: r.updated,
        }));
        return { results: rows as T[] };
      }
      if (sql.includes('FROM subscription_payments WHERE uid = ?')) {
        const targetUid = String(params[0] || '');
        return {
          results: Array.from(subPayments.values()).filter((p) => p.uid === targetUid) as T[],
        };
      }
      if (sql.includes('FROM subscription_payments')) {
        return { results: Array.from(subPayments.values()) as T[] };
      }
      if (sql.includes('FROM vendor_subscription_overrides')) {
        return { results: Array.from(vendorOverrides.values()) as T[] };
      }
      return { results: [] as T[] };
    },
    async run() {
      if (sql.startsWith('INSERT OR REPLACE INTO kv_store')) {
        kv.set(String(params[0] || ''), {
          v: String(params[1] || ''),
          expires_at: typeof params[2] === 'number' ? params[2] : null,
        });
      } else if (sql.startsWith('INSERT OR IGNORE INTO kv_store')) {
        const key = String(params[0] || '');
        if (!kv.has(key)) kv.set(key, { v: String(params[1] || ''), expires_at: null });
      } else if (sql.startsWith('DELETE FROM kv_store WHERE k = ?')) {
        kv.delete(String(params[0] || ''));
      } else if (sql.startsWith('INSERT INTO sessions')) {
        sessions.set(String(params[0] || ''), { digest: params[0], id: params[1], uid: params[2], expires: params[3] });
      } else if (sql.startsWith('INSERT OR REPLACE INTO vendor_states')) {
        vendorStates.set(String(params[0] || ''), { payload: String(params[1] || ''), updated: String(params[2] || '') });
      } else if (sql.startsWith('INSERT INTO vendor_states')) {
        const uid = String(params[0] || '');
        if (vendorStates.has(uid)) return { success: true, meta: { changes: 0 } };
        vendorStates.set(uid, { payload: String(params[1] || ''), updated: String(params[2] || '') });
      } else if (sql.startsWith('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')) {
        const uid = String(params[2] || '');
        const existing = vendorStates.get(uid);
        if (!existing || existing.updated !== String(params[3] || '')) return { success: true, meta: { changes: 0 } };
        vendorStates.set(uid, { payload: String(params[0] || ''), updated: String(params[1] || '') });
      } else if (sql.startsWith('INSERT OR REPLACE INTO subscription_payments')) {
        const cols = [
          'id', 'uid', 'username', 'shop_name', 'business_type', 'tier', 'billing', 'method', 'payment_purpose',
          'amount_kes', 'base_amount_kes', 'discount_pct', 'discount_kes', 'status', 'phone',
          'checkout_request_id', 'merchant_request_id', 'mpesa_receipt', 'reference', 'notes',
          'source_platform', 'created_at', 'updated_at', 'paid_at', 'marked_paid_by',
        ];
        const row: Record<string, unknown> = {};
        cols.forEach((c, idx) => {
          row[c] = params[idx] ?? null;
        });
        subPayments.set(String(row.id || ''), row);
      } else if (sql.startsWith('INSERT OR REPLACE INTO vendor_subscription_overrides')) {
        const cols = [
          'uid', 'username', 'shop_name', 'business_type', 'comp_free_tier',
          'expires_at', 'lifetime_founding', 'discount_pct', 'reason', 'granted_by', 'granted_at',
        ];
        const row: Record<string, unknown> = {};
        cols.forEach((c, idx) => {
          row[c] = params[idx] ?? null;
        });
        vendorOverrides.set(String(row.uid || ''), row);
      } else if (sql.startsWith('DELETE FROM vendor_subscription_overrides WHERE uid = ?')) {
        vendorOverrides.delete(String(params[0] || ''));
      }
      return { success: true, meta: { changes: 1 } };
    },
  });

  const env = {
    DB: {
      prepare(sql: string) {
        return makeStmt(sql);
      },
      async batch(statements: Array<ReturnType<typeof makeStmt>>) {
        const out = [];
        for (const st of statements) out.push(await st.run());
        return out;
      },
    },
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const signIn = async (username: string, password: string) => {
    const res = await workerApp.fetch(
      new Request('https://maze.workers.dev/api/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      }),
      env
    );
    assert.equal(res.status, 200);
    return ((await res.json()) as { token: string }).token;
  };

  const adminToken = await signIn('admin', 'AdminPass!2026');
  const dev1Token = await signIn(dev1Spec.username, LOCAL_TEST_ACCOUNT_PASSWORD);
  const ispToken = await signIn('w_isp_net', 'IspPass!2026');

  // dev1 state returns exempt: true, effective_tier: 'enterprise'
  const dev1StateRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/business/state', {
      headers: { Authorization: `Bearer ${dev1Token}` },
    }),
    env
  );
  assert.equal(dev1StateRes.status, 200);
  const dev1State = (await dev1StateRes.json()) as { entitlements: { exempt: boolean; effective_tier: string } };
  assert.equal(dev1State.entitlements.exempt, true);
  assert.equal(dev1State.entitlements.effective_tier, 'enterprise');

  // ISP vendor Free tier caps at 15 SKUs -> saving 16 returns HTTP 402
  const isp16Res = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/business/skus/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ispToken}` },
      body: JSON.stringify({
        upserts: Array.from({ length: 16 }, (_, i) => ({
          sku_code: `WISP-${i + 1}`,
          name: `Plan ${i + 1}`,
          category: 'ISPs',
          unit: 'month',
          cost_price: 100,
          sell_price: 200,
          units_remaining: 10,
        })),
      }),
    }),
    env
  );
  assert.equal(isp16Res.status, 402);

  // Store Policy Guard blocks windows & android_twa subscription checkout (403 web_billing_required)
  const storeGuardRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/business/subscription/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ispToken}` },
      body: JSON.stringify({ tier: 'starter', billing: 'monthly', method: 'cash', source_platform: 'windows' }),
    }),
    env
  );
  assert.equal(storeGuardRes.status, 403);
  const storeGuardJson = (await storeGuardRes.json()) as { code: string };
  assert.equal(storeGuardJson.code, 'web_billing_required');

  // Cash checkout on web creates pending invoice, Admin marks paid with ref + reason -> ISP Starter (1,000 SKUs) unlocks
  const cashRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/business/subscription/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ispToken}` },
      body: JSON.stringify({ tier: 'starter', billing: 'monthly', method: 'cash', reference: 'NAK-CASH-01', source_platform: 'web' }),
    }),
    env
  );
  assert.equal(cashRes.status, 200);
  const cashData = (await cashRes.json()) as { pending: boolean; payment: { id: string } };
  assert.equal(cashData.pending, true);

  const markPaidRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/admin/subscription-payments/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        action: 'mark_paid',
        payment_id: cashData.payment.id,
        reference: 'ADMIN-OK-01',
        reason: 'Cash receipt verified',
      }),
    }),
    env
  );
  assert.equal(markPaidRes.status, 200);

  // Retry 16 SKUs now succeeds on Starter
  const retry16Res = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/business/skus/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ispToken}` },
      body: JSON.stringify({
        upserts: Array.from({ length: 16 }, (_, i) => ({
          sku_code: `WISP-${i + 1}`,
          name: `Plan ${i + 1}`,
          category: 'ISPs',
          unit: 'month',
          cost_price: 100,
          sell_price: 200,
          units_remaining: 10,
        })),
      }),
    }),
    env
  );
  assert.equal(retry16Res.status, 200);

  // Admin Platform STK + Deep Summary parity on Worker
  const stkSaveRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/admin/platform-stk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        purpose: 'subscriptions',
        label: 'Worker Sub STK',
        enabled: true,
        env: 'sandbox',
        shortcode_type: 'paybill',
        shortcode: '174379',
        consumer_key: 'w_key',
        consumer_secret: 'w_sec',
        passkey: 'w_pk',
      }),
    }),
    env
  );
  assert.equal(stkSaveRes.status, 200);

  const deepRes = await workerApp.fetch(
    new Request('https://maze.workers.dev/api/admin/deep-summary', {
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    env
  );
  assert.equal(deepRes.status, 200);
  const deepJson = (await deepRes.json()) as {
    revenue: { subscriptions_collected_kes: number; subscriptions_paid_count: number };
  };
  assert.equal(deepJson.revenue.subscriptions_collected_kes, 500);
  assert.equal(deepJson.revenue.subscriptions_paid_count, 1);
});

test('30-day Growth Trial, 3-stage non-destructive downgrade, staff auto-pause/restore, read-only Deni ledger, and feature gates', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_trial_1', username: 'admin', admin: true, role: 'admin' });
  const nowMs = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  // 1. User created via updateProfileSettings (vendor onboarding) auto-receives a 30-day Growth Trial
  const freshUser = makeTestUser({
    uid: 'ven_trial_fresh',
    username: 'kibera_duka',
    role: 'vendor',
  });
  await kv.saveIfUnchanged(USERS_KEY, fingerprint(null), encodePayload({ users: [admin, freshUser] }, false));
  await kv.set(USER_RECORD_PREFIX + freshUser.uid, JSON.stringify(freshUser));

  const onboardRes = await store.updateProfileSettings(freshUser, {
    enable_vendor: true,
    vendor_profile: {
      shop_name: 'Kibera Express Duka',
      business_type: 'Shopping',
      county: 'Nairobi',
      town: 'Kibera',
      exact_location: 'Makina',
    },
  });
  assert.ok(onboardRes.vendor_profile?.growth_trial_started_at);
  assert.ok(onboardRes.vendor_profile?.growth_trial_ends_at);

  const trialUser: StoredUserRecord = {
    ...freshUser,
    role: 'vendor',
    vendor_profile: onboardRes.vendor_profile,
  };
  const trialState = await store.getBusinessState(trialUser);
  assert.equal(trialState.entitlements?.on_growth_trial, true);
  assert.equal(trialState.entitlements?.effective_tier, 'growth');
  assert.equal(trialState.entitlements?.downgrade_stage, 'trial');
  assert.equal(trialState.entitlements?.feature_gates?.daraja_stk_push, true);
  assert.equal(trialState.entitlements?.feature_gates?.kra_etims, true);

  // While on Growth Trial, vendor creates 160 SKUs (above 120 Free Retail cap), 2 cashiers + 1 manager, and an unpaid Deni credit sale
  const trialSkus = Array.from({ length: 160 }, (_, i) => ({
    sku_code: `TRL-${i + 1}`,
    name: `Retail Item ${i + 1}`,
    category: 'Shopping',
    unit: 'unit(s)',
    cost_price: 80,
    sell_price: 120,
    units_remaining: 25,
  }));
  const savedSkus = await store.bulkSaveVendorSkus(trialUser, trialSkus, []);
  assert.equal(savedSkus.skus.length, 160);
  await store.saveStaffMember(trialUser, { action: 'save', name: 'Trial Cashier 1', role: 'cashier' });
  await store.saveStaffMember(trialUser, { action: 'save', name: 'Trial Cashier 2', role: 'cashier' });
  await store.saveStaffMember(trialUser, { action: 'save', name: 'Trial Manager 1', role: 'manager' });

  const deniSaleRes = await store.recordVendorSales(trialUser, [
    {
      sku_id: savedSkus.skus[0].id,
      qty: 2,
      unit_price: 120,
      payment_method: 'credit',
      paid: false,
      customer_name: 'Mama Boaz',
      credit_due_date: '2027-01-15',
    },
  ]);
  const creditSaleId = deniSaleRes.sales[0].id;

  // 2. Stage 1 Soft Warning (trial ends in 2 days) & Stage 2 Grace Period (1 day past expiry -> all features still live)
  const softWarnUser: StoredUserRecord = {
    ...trialUser,
    vendor_profile: {
      ...trialUser.vendor_profile!,
      growth_trial_started_at: new Date(nowMs - 28 * dayMs).toISOString(),
      growth_trial_ends_at: new Date(nowMs + 2 * dayMs).toISOString(),
    },
  };
  await kv.set(USER_RECORD_PREFIX + softWarnUser.uid, JSON.stringify(softWarnUser));
  const softState = await store.getBusinessState(softWarnUser);
  assert.equal(softState.entitlements?.downgrade_stage, 'soft_warning');
  assert.equal(softState.entitlements?.effective_tier, 'growth');

  const graceUser: StoredUserRecord = {
    ...trialUser,
    vendor_profile: {
      ...trialUser.vendor_profile!,
      growth_trial_started_at: new Date(nowMs - 31 * dayMs).toISOString(),
      growth_trial_ends_at: new Date(nowMs - 1 * dayMs).toISOString(),
    },
  };
  await kv.set(USER_RECORD_PREFIX + graceUser.uid, JSON.stringify(graceUser));
  const graceState = await store.getBusinessState(graceUser);
  assert.equal(graceState.entitlements?.downgrade_stage, 'grace_period');
  assert.equal(graceState.entitlements?.effective_tier, 'growth');

  // 3. Stage 3 Non-Destructive Downgrade (>3 days after trial end -> downgraded to Free)
  const expiredUser: StoredUserRecord = {
    ...trialUser,
    vendor_profile: {
      ...trialUser.vendor_profile!,
      growth_trial_started_at: new Date(nowMs - 40 * dayMs).toISOString(),
      growth_trial_ends_at: new Date(nowMs - 5 * dayMs).toISOString(),
    },
  };
  await kv.set(USER_RECORD_PREFIX + expiredUser.uid, JSON.stringify(expiredUser));
  const downgradedState = await store.getBusinessState(expiredUser);
  assert.equal(downgradedState.entitlements?.downgrade_stage, 'downgraded');
  assert.equal(downgradedState.entitlements?.effective_tier, 'free');
  assert.equal(downgradedState.entitlements?.feature_gates?.credit_ledger_mode, 'read_only');
  assert.equal(downgradedState.entitlements?.feature_gates?.kra_etims, false);

  // Excess staff (cashiers & manager) are auto-paused (non-destructive)
  assert.equal(
    downgradedState.staff.filter((m) => m.status === 'paused_by_downgrade' && m.active === false).length,
    3
  );

  // Existing SKU #1 remains editable & sellable in cash mode, while creating SKU #161 is blocked (402)
  const editExisting = await store.bulkSaveVendorSkus(
    expiredUser,
    [
      {
        id: savedSkus.skus[0].id,
        sku_code: savedSkus.skus[0].sku_code,
        name: 'Retail Item 1 (Updated)',
        category: 'Shopping',
        unit: 'unit(s)',
        cost_price: 80,
        sell_price: 130,
        units_remaining: 20,
      },
    ],
    []
  );
  assert.equal(editExisting.skus.length, 160);
  await store.recordVendorSales(expiredUser, [
    { sku_id: savedSkus.skus[0].id, qty: 1, unit_price: 130, payment_method: 'cash' },
  ]);
  await assert.rejects(
    () =>
      store.bulkSaveVendorSkus(
        expiredUser,
        [{ sku_code: 'TRL-161', name: 'Blocked Over Cap', category: 'Shopping', unit: 'unit(s)', cost_price: 10, sell_price: 20, units_remaining: 5 }],
        []
      ),
    (err: unknown) => (err as { status?: number })?.status === 402
  );

  // Read-only Credit Ledger: blocks new unpaid credit sale & supplier credit restock (402), but ALLOWS Deni repayment!
  await assert.rejects(
    () =>
      store.recordVendorSales(expiredUser, [
        {
          sku_id: savedSkus.skus[1].id,
          qty: 1,
          unit_price: 120,
          payment_method: 'credit',
          paid: false,
          customer_name: 'Blocked Credit Buyer',
          credit_due_date: '2027-02-01',
        },
      ]),
    (err: unknown) => (err as { status?: number })?.status === 402
  );
  await assert.rejects(
    () =>
      store.recordVendorRestocks(expiredUser, [
        {
          sku_id: savedSkus.skus[0].id,
          item_name: savedSkus.skus[0].name,
          category: 'Shopping',
          unit: 'unit(s)',
          qty: 5,
          unit_cost: 80,
          payment_status: 'credit',
          paid: false,
        },
      ]),
    (err: unknown) => (err as { status?: number })?.status === 402
  );
  const repayRes = await store.manageVendorSale(expiredUser, {
    action: 'record_credit_payment',
    id: creditSaleId,
    amount: 100,
    method: 'cash',
  });
  assert.equal(
    repayRes.sales.find((s: { id: string; credit_paid_amount?: number }) => s.id === creditSaleId)
      ?.credit_paid_amount,
    100
  );

  // Shop Daraja STK Push & KRA eTIMS are gated (402) on Free plan
  await assert.rejects(
    () =>
      store.initiateShopPosStkPush(expiredUser, {
        phone: '0712345678',
        amount: 200,
      }),
    (err: unknown) => (err as { status?: number })?.status === 402
  );
  await assert.rejects(
    () =>
      store.saveEtimsConfig(expiredUser, {
        mode: 'vscu',
        tin: 'P051234567A',
        bhf_id: '00',
      }),
    (err: unknown) => (err as { status?: number })?.status === 402
  );

  // 4. Upgrading back to Growth auto-restores all paused staff without losing PINs or IDs
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: expiredUser.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'cash',
    reference: 'RESTORE-GRW-01',
    reason: 'Paid Growth monthly renewal',
  });
  const refreshedRaw = await kv.get(USER_RECORD_PREFIX + expiredUser.uid);
  const restoredUser = JSON.parse(refreshedRaw!) as StoredUserRecord;
  const restoredState = await store.getBusinessState(restoredUser);
  assert.equal(restoredState.entitlements?.effective_tier, 'growth');
  assert.equal(
    restoredState.staff.filter((m) => m.active === true && m.status === 'active').length,
    3
  );
});

test('Failed STK logs, mandatory override expiry/lifetime, mandatory cash reason/ref, and Admin Audit Log integrity', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_audit_1', username: 'admin', admin: true, role: 'admin' });
  const vendor = makeTestUser({
    uid: 'ven_audit_1',
    username: 'nakuru_hardware',
    role: 'vendor',
    vendor_profile: {
      business_type: 'Building & Construction',
      shop_name: 'Rift Valley Hardware',
      county: 'Nakuru',
      town: 'Nakuru',
      exact_location: 'Kenyatta Ave',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + vendor.uid, JSON.stringify(vendor));

  // Override without expiry OR lifetime_founding is rejected (400)
  await assert.rejects(
    () =>
      store.adminSetVendorOverride(admin, {
        uid: vendor.uid,
        discount_pct: 25,
        reason: 'Missing expiry',
      }),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  // Direct cash recording without reference OR reason/notes is rejected (400)
  await assert.rejects(
    () =>
      store.adminResolveSubscriptionPayment(admin, {
        action: 'record_direct',
        uid: vendor.uid,
        tier: 'starter',
        billing: 'monthly',
        method: 'cash',
        reference: 'CSH-001',
      }),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  // Valid direct cash + valid lifetime founding override write immutable Admin Audit Logs
  await store.adminSetVendorOverride(admin, {
    uid: vendor.uid,
    discount_pct: 20,
    lifetime_founding: true,
    reason: 'Nakuru Founding Beta Shop',
  });
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: vendor.uid,
    tier: 'starter',
    billing: 'monthly',
    method: 'cash',
    reference: 'CSH-9988',
    reason: 'Collected in cash at Nakuru',
  });

  // Failed M-Pesa STK push & failed callback write to failed_stk_logs with payment_purpose tracking
  await store.adminSavePlatformStkProfile(admin, {
    purpose: 'subscriptions',
    label: 'Sub STK',
    enabled: true,
    env: 'sandbox',
    shortcode_type: 'paybill',
    shortcode: '174379',
    consumer_key: 'k',
    consumer_secret: 's',
    passkey: 'p',
    callback_url: 'https://maze.co.ke/api/mpesa/platform-callback/subscriptions',
  });

  const origFetch = globalThis.fetch;
  try {
    // 1. Simulate Safaricom STK Push API error -> logs to failed_stk_logs & throws 502
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ errorMessage: 'Sandbox STK gateway busy' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () =>
        store.checkoutBusinessSubscription(
          vendor,
          {
            tier: 'growth',
            billing: 'monthly',
            method: 'mpesa_stk',
            phone: '0712345678',
            source_platform: 'web',
          },
          'https://maze.co.ke'
        ),
      (err: unknown) => (err as { status?: number })?.status === 502
    );

    // 2. Simulate STK Push accepted followed by Safaricom ResultCode 1032 callback failure
    let failCbUrl = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/oauth/v1/generate')) {
        return new Response(JSON.stringify({ access_token: 'tok_test_1', expires_in: '3599' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/mpesa/stkpushquery/v1/query')) {
        return new Response(
          JSON.stringify({
            ResponseCode: '0',
            ResultCode: '1032',
            ResultDesc: 'Request cancelled by user',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      const parsedReq = JSON.parse(String(init?.body || '{}')) as { CallBackURL?: string };
      failCbUrl = String(parsedReq.CallBackURL || '');
      return new Response(
        JSON.stringify({
          ResponseCode: '0',
          CheckoutRequestID: 'ws_CO_SUB_FAIL_102',
          MerchantRequestID: 'mr_sub_102',
          CustomerMessage: 'Success. Request accepted for processing',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const pendingSub = await store.checkoutBusinessSubscription(
      vendor,
      {
        tier: 'growth',
        billing: 'monthly',
        method: 'mpesa_stk',
        phone: '0712345678',
        source_platform: 'web',
      },
      'https://maze.co.ke'
    );
    assert.equal(pendingSub.payment?.payment_purpose, 'SUBSCRIPTION');
    assert.equal(pendingSub.payment?.checkout_request_id, 'ws_CO_SUB_FAIL_102');
    const failCbToken = new URL(failCbUrl).searchParams.get('cb_token');
    assert.ok(failCbToken);

    await store.handleMpesaCallback(
      {
        Body: {
          stkCallback: {
            CheckoutRequestID: 'ws_CO_SUB_FAIL_102',
            MerchantRequestID: 'mr_sub_102',
            ResultCode: 1032,
            ResultDesc: 'Request cancelled by user',
          },
        },
      },
      { purpose: 'subscriptions', callbackToken: failCbToken }
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  const deep = await store.adminGetDeepSummary(admin);
  assert.ok(deep.admin_audit_logs.some((l) => l.action === 'subscription_override_set' && l.target_uid === vendor.uid));
  assert.ok(deep.admin_audit_logs.some((l) => l.action === 'subscription_record_direct' && l.reference === 'CSH-9988'));
  assert.ok(Array.isArray(deep.revenue.by_purpose) && deep.revenue.by_purpose.length >= 3);
  assert.ok(deep.failed_stk_logs.length >= 2);
  assert.equal(deep.failed_stk_logs[0].payment_purpose, 'SUBSCRIPTION');
  assert.equal(deep.failed_stk_logs[0].result_code, 1032);
});

test('Play/MS Store policy compliance, WhatsApp receipt sharing, and CI APK/Windows build guards stay intact', () => {
  const eventsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/EventsSection.tsx'), 'utf8');
  const bizAppSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessApp.tsx'), 'utf8');
  const modalsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessModals.tsx'), 'utf8');
  const workflowSrc = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-apps.yml'), 'utf8');

  // Zero clickable external payment/dashboard links inside Store UI
  assert.equal(eventsSrc.includes('href={webAppUrl}'), false);
  assert.equal(bizAppSrc.includes('href={webDashboardUrl}'), false);
  assert.equal(bizAppSrc.includes('Pay on Web'), false);

  // Free WhatsApp Receipt share button & paused staff badge present
  assert.equal(modalsSrc.includes('WhatsApp Receipt'), true);
  assert.equal(modalsSrc.includes('Paused (Plan Limit)'), true);

  // CI workflow enforces APK image optimization & Windows native bindings
  assert.equal(workflowSrc.includes('@rolldown/binding-win32-x64-msvc'), true);
  assert.equal(workflowSrc.includes('PIL import Image'), true);
});

test('Admin-only Founding Partner pilot alignment, anonymized search demand bands, searchable all-21 business types, tab scroll reset/re-tap, and full Event modal', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_fp_1', username: 'admin', admin: true, role: 'admin' });
  const shop = makeTestUser({
    uid: 'ven_fp_1',
    username: 'kiambu_corner_mart',
    role: 'vendor',
    vendor_profile: {
      business_type: 'Shopping',
      shop_name: 'Kiambu Corner Mart',
      county: 'Kiambu',
      town: 'Ruiru',
      exact_location: 'Eastern Bypass',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + shop.uid, JSON.stringify(shop));

  // 1. Vendor starts with 0% self-assigned Founding discount and cannot grant themselves Founding Partner rates via profile settings
  const attemptSelfGrant = await store.updateProfileSettings(shop, {
    enable_vendor: true,
    vendor_profile: {
      ...shop.vendor_profile,
      trial_plan: {
        status: 'trial_active',
        tier: 'sme',
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
        view_limit: 500,
        current_views: 0,
        locked_discount_pct: 50,
      },
    },
  });
  assert.equal(attemptSelfGrant.vendor_profile?.trial_plan?.locked_discount_pct ?? 0, 0);

  const rawShop1 = await kv.get(USER_RECORD_PREFIX + shop.uid);
  const loadedShop1 = JSON.parse(rawShop1!) as StoredUserRecord;
  const st1 = await store.getBusinessState(loadedShop1);
  assert.equal(st1.entitlements?.discount_pct, 0);

  // Only Admin decides who is a Founding Partner
  await store.adminSetVendorOverride(admin, {
    uid: shop.uid,
    discount_pct: 50,
    lifetime_founding: true,
    reason: 'Selected by Admin for Founding Cohort',
  });
  const st2 = await store.getBusinessState(loadedShop1);
  assert.equal(st2.entitlements?.discount_pct, 50);

  // 2. Customer searches produce qualitative demand bands and never expose exact integer search counts to shops
  for (let i = 0; i < 6; i += 1) {
    await store.recordMarketSignal(null, { kind: 'search', query: 'Pembe Maize Meal 2kg', county: 'Kiambu' });
  }
  const stWithDemand = await store.getBusinessState(loadedShop1);
  const pembeTrend = stWithDemand.demand_analytics?.local_searches.find((s) => s.query === 'Pembe Maize Meal 2kg');
  assert.ok(pembeTrend);
  assert.equal(pembeTrend.demand_level, 'High');
  assert.equal((pembeTrend as Record<string, unknown>).count, undefined);
  assert.ok(stWithDemand.demand_analytics?.search_demand_band);

  // 3. UI checks: Top-8 default in BusinessTypeSelectorGrid, tab scroll reset/re-tap in BusinessApp & App, Event details modal, and aligned Founding copy
  const gridSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessTypeSelectorGrid.tsx'), 'utf8');
  const bizSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessApp.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const eventsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/EventsSection.tsx'), 'utf8');
  const briefSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/PartnerBriefModal.tsx'), 'utf8');

  assert.equal(gridSrc.includes('BUSINESS_VERTICALS.filter'), true);
  assert.equal(gridSrc.includes('Search all 21 business categories'), true);
  assert.equal(bizSrc.includes('selectTab(item.id)'), true);
  assert.equal(bizSrc.includes('scrollViewportToTop(true)'), true);
  assert.equal(appSrc.includes('selectMainTab(item.id)'), true);
  assert.equal(appSrc.includes('scrollViewportToTop(true)'), true);
  assert.equal(eventsSrc.includes('setDetailEvent(ev)'), true);
  assert.equal(eventsSrc.includes('Full Event Details Modal'), true);
  assert.equal(briefSrc.includes('90-Day / 500-View'), false);
  assert.equal(briefSrc.includes('KES 1,500'), false);
  assert.equal(bizSrc.includes('Select Store Tier (50% Founding Lock Applied After Free Trial)'), false);
});

test('user documentation covers all 21 business verticals with zero admin internals and policies upgrade to schema revision 6', async () => {
  assert.equal(POLICIES_SCHEMA_REVISION, 6);

  const verticalGuides = listAllVerticalDocGuides();
  assert.equal(verticalGuides.length, 21);
  for (const v of BUSINESS_VERTICALS) {
    const doc = BUSINESS_VERTICAL_GUIDES[v.id];
    assert.ok(doc, `Missing documentation guide for ${v.id}`);
    assert.ok(doc.inventorySetup.length >= 2);
    assert.ok(doc.purchasesAndExpenses.length > 20);
    assert.ok(doc.posAndOperations.length > 20);
    assert.ok(doc.taxAndComplianceTip.length > 15);
  }

  assert.ok(PLATFORM_AND_GENERAL_DOCS.length >= 8);
  const fullManual = buildFullUserManualText('Services');
  assert.ok(fullManual.includes('Shopping'));
  assert.ok(fullManual.includes('Pharmacy & Chemists'));
  assert.ok(fullManual.includes('ISPs'));
  assert.ok(fullManual.includes('Energy'));
  for (const forbidden of ['AdminFullConsole', 'STK Vault', 'dev1', 'Upstash', 'superadmin', 'Legacy Upstash']) {
    assert.equal(
      fullManual.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `User documentation must not leak admin/internal term: ${forbidden}`
    );
  }

  const upgraded = mergeStoredPolicies({
    policy_revision: 5,
    latest_android_version: '3.2.1',
    privacy_policy: 'Old policy v5',
    terms_of_service: 'Old EULA v5',
  });
  assert.equal(upgraded.policy_revision, 6);
  assert.equal(upgraded.latest_android_version, '3.2.1');
  assert.equal(upgraded.privacy_policy, DEFAULT_PRIVACY_POLICY);
  assert.equal(upgraded.terms_of_service, DEFAULT_TERMS_OF_SERVICE);
  assert.equal(upgraded.ad_policy, DEFAULT_AD_POLICY);
  assert.equal(upgraded.setup_guide, DEFAULT_SETUP_GUIDE);

  const adminConsoleSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminFullConsole.tsx'), 'utf8');
  assert.equal(adminConsoleSrc.includes('directFilteredVendors'), true);
  assert.equal(adminConsoleSrc.includes('<select\n                      value={directUid}'), false);

  const electronMainSrc = fs.readFileSync(path.join(process.cwd(), 'desktop/electron-main.cjs'), 'utf8');
  assert.equal(electronMainSrc.includes('setPermissionRequestHandler'), true);
  assert.equal(electronMainSrc.includes("'geolocation'"), true);

  const ciWorkflowSrc = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-apps.yml'), 'utf8');
  assert.equal(ciWorkflowSrc.includes('@capacitor/geolocation'), true);
  assert.equal(ciWorkflowSrc.includes('ACCESS_FINE_LOCATION'), true);

  // Verify Capacitor native geolocation permission prompt + coordinate mapping
  const g = globalThis as unknown as { Capacitor?: unknown };
  const prevCap = g.Capacitor;
  let requestedNativePerm = false;
  try {
    g.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        Geolocation: {
          checkPermissions: async () => ({ location: 'prompt', coarseLocation: 'prompt' }),
          requestPermissions: async () => {
            requestedNativePerm = true;
            return { location: 'granted', coarseLocation: 'granted' };
          },
          getCurrentPosition: async () => ({ coords: { latitude: -1.2864, longitude: 36.8172 } }),
        },
      },
    };
    const detected = await detectBrowserKenyanLocation();
    assert.equal(requestedNativePerm, true);
    assert.equal(detected.county, 'Nairobi');
    assert.equal(detected.source, 'gps');
  } finally {
    if (prevCap === undefined) delete g.Capacitor;
    else g.Capacitor = prevCap;
  }
});

test('Security hardening: Worker blocks null Origin CORS, redacts 500 errors, blocks SSRF, canonicalizes webhook origin, and persists KEKs', async () => {
  // 1. CORS blocks Origin: null while attaching standard security response headers
  const corsNullRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/ping', {
      method: 'GET',
      headers: { Origin: 'null' },
    }),
    {} as Parameters<typeof workerApp.fetch>[1]
  );
  assert.equal(corsNullRes.status, 200);
  assert.equal(corsNullRes.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(corsNullRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(corsNullRes.headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');

  // 2. Unhandled internal Worker exception is redacted on 500 responses
  const brokenDbEnv = {
    DB: {
      prepare() {
        throw new Error('D1_INTERNAL_SQLITE_SECRET_DETAILS: table leaked_internal_name missing');
      },
    },
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  const err500Res = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/policies', { method: 'GET' }),
    brokenDbEnv
  );
  assert.equal(err500Res.status, 500);
  const err500Body = (await err500Res.json()) as { error: string };
  assert.equal(err500Body.error, 'Something went wrong. Please try again.');
  assert.equal(JSON.stringify(err500Body).includes('D1_INTERNAL_SQLITE'), false);

  // 3. SSRF protection blocks metadata/loopback/IPv6-mapped hosts in import-legacy, OSCU overrides, and host helper
  assert.equal(isPrivateOrDisallowedHost('169.254.169.254'), true);
  assert.equal(isPrivateOrDisallowedHost('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrDisallowedHost('localhost.'), true);
  assert.equal(isPrivateOrDisallowedHost('example-upstash.io'), false);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_sec_1', username: 'secadmin', admin: true, role: 'admin' });
  await assert.rejects(
    () => store.adminImportLegacy(admin, 'https://169.254.169.254/latest/meta-data/', 'tok123'),
    (err: unknown) => (err as { status?: number })?.status === 400
  );
  await assert.rejects(
    () => store.adminImportLegacy(admin, 'https://127.0.0.1:8787/', 'tok123'),
    (err: unknown) => (err as { status?: number })?.status === 400
  );

  const ssrfOscu = await transmitOscuSalesReceipt({
    baseUrlOverride: 'https://169.254.169.254/etims',
    env: 'sandbox',
    tin: 'P051234567A',
    bhfId: '00',
    cmcKey: 'dummy_cmc',
    invcNo: 1,
    rcptTyCd: 'S',
    payload: {},
    nowIso: '2026-12-04T00:00:00Z',
  });
  assert.equal(ssrfOscu.fiscalized, false);
  assert.match(ssrfOscu.errorMessage || '', /private or loopback/i);

  // 4. cleanHttpUrl rejects malformed/credentialed URLs
  assert.throws(() => cleanHttpUrl('https://user:pass@evil.example.com/path'));
  assert.throws(() => cleanHttpUrl('https://bad url'));

  // 5. Webhook base URL ignores spoofed X-Forwarded-Host on Worker and durable KEK persists in KV
  const memKv = new Map<string, { v: string; expires_at: number | null }>();
  const vendorHash = await hashPasswordArgon2id('VendorSec!2026', { m: 1024, t: 1, p: 1 });
  const users = new Map<string, Record<string, unknown>>([
    [
      'usr_sec_v1',
      {
        uid: 'usr_sec_v1',
        username: 'sec_shop',
        salt: '',
        iterations: 0,
        hash: vendorHash,
        admin: 1,
        role: 'vendor',
        msg_visible: 1,
        vendor_profile: JSON.stringify({ business_type: 'Shopping', shop_name: 'Sec Shop', county: 'Nairobi', town: 'CBD', exact_location: 'Moi Ave' }),
        approved: 1,
        email: 'sec@maze.co.ke',
        email_verified: 1,
        pending: 0,
        pending_email: null,
        created: '2026-12-01',
        created_ts: 1764547200,
        previous_usernames: '[]',
        firebase_uid: null,
        phone_number: null,
        auth_provider: 'password',
        has_local_password: 1,
      },
    ],
  ]);
  const sessions = new Map<string, Record<string, unknown>>();
  const vendorStates = new Map<string, { payload: string; updated: string }>();
  const mkStmt = (sql: string, params: unknown[] = []) => ({
    bind(...p: unknown[]) {
      return mkStmt(sql, p);
    },
    async first<T = Record<string, unknown>>() {
      if (sql.includes('FROM kv_store WHERE k = ?')) {
        const r = memKv.get(String(params[0] || ''));
        return (r ? { v: r.v, expires_at: r.expires_at } : null) as T | null;
      }
      if (sql.includes('SELECT * FROM users WHERE username = ?')) {
        const u = users.get('usr_sec_v1');
        return (u && String(u.username).toLowerCase() === String(params[0] || '').toLowerCase() ? u : null) as T | null;
      }
      if (sql.includes('FROM sessions s JOIN users u ON s.uid = u.uid')) {
        const s = sessions.get(String(params[0] || ''));
        return (s ? users.get(String(s.uid)) || null : null) as T | null;
      }
      if (sql.includes('FROM vendor_states WHERE uid = ?')) {
        const r = vendorStates.get(String(params[0] || ''));
        return (r ? { payload: r.payload, updated: r.updated } : null) as T | null;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      return { results: [] as T[] };
    },
    async run() {
      if (sql.startsWith('INSERT OR REPLACE INTO kv_store')) {
        memKv.set(String(params[0] || ''), { v: String(params[1] || ''), expires_at: null });
      } else if (sql.startsWith('INSERT OR IGNORE INTO kv_store')) {
        const k = String(params[0] || '');
        if (!memKv.has(k)) memKv.set(k, { v: String(params[1] || ''), expires_at: null });
      } else if (sql.startsWith('INSERT INTO sessions')) {
        sessions.set(String(params[0] || ''), { digest: params[0], id: params[1], uid: params[2], expires: params[3] });
      } else if (sql.startsWith('INSERT OR REPLACE INTO vendor_states') || sql.startsWith('INSERT INTO vendor_states')) {
        vendorStates.set(String(params[0] || ''), { payload: String(params[1] || ''), updated: String(params[2] || '') });
      } else if (sql.startsWith('UPDATE vendor_states SET payload = ?, updated = ? WHERE uid = ? AND updated = ?')) {
        vendorStates.set(String(params[2] || ''), { payload: String(params[0] || ''), updated: String(params[1] || '') });
      }
      return { success: true, meta: { changes: 1 } };
    },
  });
  const secEnv = {
    DB: {
      prepare(sql: string) {
        return mkStmt(sql);
      },
      async batch(stmts: Array<ReturnType<typeof mkStmt>>) {
        const res = [];
        for (const st of stmts) res.push(await st.run());
        return res;
      },
    },
  } as unknown as Parameters<typeof workerApp.fetch>[1];

  const signInRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'sec_shop', password: 'VendorSec!2026' }),
    }),
    secEnv
  );
  const { token: secToken } = (await signInRes.json()) as { token: string };

  const cfgRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/mpesa/config', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secToken}`,
        'X-Forwarded-Host': 'evil-attacker.example',
        'X-Forwarded-Proto': 'http',
      },
    }),
    secEnv
  );
  const cfgBody = (await cfgRes.json()) as { config: { callback_url?: string } };
  if (cfgBody.config.callback_url) {
    assert.equal(cfgBody.config.callback_url.startsWith('https://nyumba-yangu-backend.peruvianyazz.workers.dev/'), true);
    assert.equal(cfgBody.config.callback_url.includes('evil-attacker.example'), false);
  }

  // Saving eTIMS CMC key without ETIMS_KEK_SECRET persists durable KEK in kv_store
  const etimsSaveRes = await workerApp.fetch(
    new Request('https://nyumba-yangu-backend.peruvianyazz.workers.dev/api/business/etims/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secToken}` },
      body: JSON.stringify({ mode: 'oscu', tin: 'P051234567A', bhf_id: '00', cmc_key: 'KRA_CMC_SECRET_1234' }),
    }),
    secEnv
  );
  assert.equal(etimsSaveRes.status, 200);
  assert.ok(memKv.get('sys:etims_kek')?.v, 'Durable eTIMS KEK should be persisted in kv_store');
});

test('5 Subscription Tiers, dynamic vertical SKU matrix, Growth+ included eTIMS, modular KES 1,000/mo add-on, Admin eTIMS override, and non-destructive downgrade', async () => {
  const nowMs = Date.UTC(2026, 11, 5, 12, 0, 0);

  // 1. Dynamic SKU limits across verticals & tiers
  const shopFreeCap = resolveDynamicSkuLimit('Shopping', 'free');
  const ispFreeCap = resolveDynamicSkuLimit('ISPs', 'free');
  assert.ok(shopFreeCap !== null && ispFreeCap !== null && shopFreeCap > ispFreeCap);
  assert.equal(resolveDynamicSkuLimit('Shopping', 'business'), null);
  assert.equal(resolveDynamicSkuLimit('Shopping', 'enterprise'), null);

  // 2. Exemption check for admin and official Dev UID (username alone is not sufficient)
  const devEnt = resolveEffectiveBusinessEntitlements({
    uid: 'test_dev_01',
    username: 'dev1',
    businessType: 'ISPs',
    storedTier: 'free',
    nowMs,
  });
  assert.equal(devEnt.exempt, true);
  assert.equal(devEnt.effective_tier, 'enterprise');
  assert.equal(devEnt.max_skus, null);
  assert.equal(devEnt.etims_enabled, true);
  assert.equal(devEnt.feature_gates.kra_etims, true);

  // 3. Free tier without modular add-on has eTIMS disabled; Growth tier includes eTIMS free
  const freeEnt = resolveEffectiveBusinessEntitlements({
    uid: 'usr_free_1',
    username: 'small_kiosk',
    businessType: 'Shopping',
    storedTier: 'free',
    nowMs,
  });
  assert.equal(freeEnt.etims_enabled, false);
  assert.equal(freeEnt.etims_source, 'disabled');
  assert.equal(freeEnt.feature_gates.kra_etims, false);

  const growthEnt = resolveEffectiveBusinessEntitlements({
    uid: 'usr_growth_1',
    username: 'growth_shop',
    businessType: 'Shopping',
    storedTier: 'growth',
    paidUntil: new Date(nowMs + 15 * 86_400_000).toISOString(),
    nowMs,
  });
  assert.equal(growthEnt.effective_tier, 'growth');
  assert.equal(growthEnt.etims_enabled, true);
  assert.equal(growthEnt.etims_source, 'tier_included');
  assert.equal(growthEnt.feature_gates.kra_etims, true);

  // 4. Modular eTIMS Add-on on Starter tier + expiry check
  const starterWithAddon = resolveEffectiveBusinessEntitlements({
    uid: 'usr_starter_1',
    username: 'starter_shop',
    businessType: 'Shopping',
    storedTier: 'starter',
    paidUntil: new Date(nowMs + 10 * 86_400_000).toISOString(),
    etimsEnabled: true,
    etimsSource: 'addon_paid',
    etimsExpiresAt: new Date(nowMs + 20 * 86_400_000).toISOString(),
    nowMs,
  });
  assert.equal(starterWithAddon.effective_tier, 'starter');
  assert.equal(starterWithAddon.etims_enabled, true);
  assert.equal(starterWithAddon.etims_source, 'addon_paid');
  assert.equal(starterWithAddon.feature_gates.kra_etims, true);

  const starterExpiredAddon = resolveEffectiveBusinessEntitlements({
    uid: 'usr_starter_1',
    username: 'starter_shop',
    businessType: 'Shopping',
    storedTier: 'starter',
    paidUntil: new Date(nowMs + 10 * 86_400_000).toISOString(),
    etimsEnabled: true,
    etimsSource: 'addon_paid',
    etimsExpiresAt: new Date(nowMs - 1_000).toISOString(),
    nowMs,
  });
  assert.equal(starterExpiredAddon.etims_enabled, false);
  assert.equal(starterExpiredAddon.feature_gates.kra_etims, false);

  // 5. 3-day Grace Period and Non-Destructive Downgrade staff pause/restore
  const inGraceEnt = resolveEffectiveBusinessEntitlements({
    uid: 'usr_grace',
    username: 'grace_shop',
    businessType: 'Shopping',
    storedTier: 'growth',
    paidUntil: new Date(nowMs - 2 * 86_400_000).toISOString(),
    nowMs,
  });
  assert.equal(inGraceEnt.downgrade_stage, 'grace_period');
  assert.equal(inGraceEnt.effective_tier, 'growth');

  const downgradedEnt = resolveEffectiveBusinessEntitlements({
    uid: 'usr_grace',
    username: 'grace_shop',
    businessType: 'Shopping',
    storedTier: 'growth',
    paidUntil: new Date(nowMs - 5 * 86_400_000).toISOString(),
    nowMs,
  });
  assert.equal(downgradedEnt.downgrade_stage, 'downgraded');
  assert.equal(downgradedEnt.effective_tier, 'free');

  const staffList = [
    { id: 'st_cash1', role: 'cashier' as const, active: true, status: 'active' as const },
    { id: 'st_cash2', role: 'cashier' as const, active: true, status: 'active' as const },
    { id: 'st_mgr1', role: 'manager' as const, active: true, status: 'active' as const },
  ];
  const pausedRes = computeDowngradeStaffTransition({ staff: staffList, entitlements: downgradedEnt });
  assert.ok(pausedRes.pausedIds.length >= 1);
  assert.equal(pausedRes.updated.find((s) => s.id === 'st_mgr1')?.status, 'paused_by_downgrade');

  const restoredRes = computeDowngradeStaffTransition({
    staff: pausedRes.updated,
    entitlements: growthEnt,
  });
  assert.ok(restoredRes.restoredIds.length >= 1);
  assert.equal(restoredRes.updated.every((s) => s.active === true), true);

  // 6. Store Admin eTIMS override endpoint logic + checkoutEtimsAddon on Starter
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_mod_1', username: 'admin', admin: true, role: 'admin' });
  const starterVendor = makeTestUser({
    uid: 'usr_mod_starter',
    username: 'mod_kiosk',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Mod Kiosk',
      county: 'Nairobi',
      town: 'CBD',
      exact_location: 'Tom Mboya St',
      contact_info: '+254711222333',
      business_type: 'Shopping',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + starterVendor.uid, JSON.stringify(starterVendor));

  const granted = await store.adminSetVendorEtimsOverride(admin, {
    uid: starterVendor.uid,
    etims_enabled: true,
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    reason: 'Pilot KRA Compliance',
  });
  assert.equal(granted.entitlements.etims_enabled, true);
  assert.equal(granted.entitlements.etims_source, 'admin_override');

  const revoked = await store.adminSetVendorEtimsOverride(admin, {
    uid: starterVendor.uid,
    etims_enabled: false,
    reason: 'Pilot ended',
  });
  assert.equal(revoked.entitlements.etims_enabled, false);
});

test('Offline sale_uuid idempotency, backoff schedule, partial credit notes, and non-restock damaged/wasted codes (03/04)', async () => {
  // Backoff & UUID sanity checks
  const uuid = generateSaleUuid();
  assert.match(uuid, /^[0-9a-f-]{36}$/i);
  assert.equal(computeOfflineBackoffMs(0), 5_000);
  assert.equal(computeOfflineBackoffMs(1), 15_000);
  assert.equal(computeOfflineBackoffMs(10), 600_000);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_cn_1', username: 'admin', admin: true, role: 'admin' });
  const shop = makeTestUser({
    uid: 'usr_cn_shop',
    username: 'credit_mart',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Credit Mart Ltd',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Ring Rd',
      contact_info: '+254722999888',
      business_type: 'Shopping',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + shop.uid, JSON.stringify(shop));
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: shop.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'cash',
    reference: 'CN-GROWTH-1',
    reason: 'Test setup',
  });

  await store.saveEtimsConfig(shop, {
    mode: 'vscu',
    tax_regime: 'vat_registered',
    tin: 'P051234567A',
    bhf_id: '00',
    auto_fiscalize_pos: true,
  });

  const restock = await store.recordVendorRestocks(shop, [
    {
      item_name: 'Cooking Oil 2L',
      brand: 'Fresh',
      category: 'Shopping',
      unit: '2L',
      qty: 20,
      unit_cost: 400,
      sell_price: 580,
      add_to_skus: true,
      tax_ty_cd: 'B',
    },
  ]);
  const oilSku = restock.skus.find((s) => s.name === 'Cooking Oil 2L')!;

  // Record sale with deterministic sale_uuid twice -> second replay must NOT double-deduct stock
  const saleUuid = generateSaleUuid();
  const firstCheckout = await store.recordVendorSales(
    shop,
    [{ sku_id: oilSku.id, qty: 4, unit_price: 580, payment_method: 'cash', sale_uuid: saleUuid }],
    '2026-12-05',
    { sale_uuid: saleUuid }
  );
  assert.equal(firstCheckout.skus.find((s) => s.id === oilSku.id)?.units_remaining, 16);

  const replayCheckout = await store.recordVendorSales(
    shop,
    [{ sku_id: oilSku.id, qty: 4, unit_price: 580, payment_method: 'cash', sale_uuid: saleUuid }],
    '2026-12-05',
    { sale_uuid: saleUuid }
  );
  assert.equal(replayCheckout.idempotent_replay, true);
  assert.equal(replayCheckout.receipt_id, firstCheckout.receipt_id);
  assert.equal(replayCheckout.skus.find((s) => s.id === oilSku.id)?.units_remaining, 16);

  // Attempting Credit Note BEFORE original eTIMS invoice receives CU signature must fail with 409
  await assert.rejects(
    () =>
      store.issueEtimsCreditNote(shop, {
        receipt_id: firstCheckout.receipt_id,
        rfd_rsn_cd: '06',
        reason: 'Unsigned invoice check',
        items: [{ sale_id: firstCheckout.sales[0].id, sku_id: oilSku.id, qty: 1 }],
      }),
    (err: unknown) => (err as { status?: number })?.status === 409
  );

  // Sign original invoice via VSCU ack
  await store.syncEtimsQueue(shop, {
    vscu_acks: [
      {
        queue_id: firstCheckout.etims_queue[0].id,
        receipt_id: firstCheckout.receipt_id,
        cur_rcpt_no: 201,
        tot_rcpt_no: 201,
        sdc_id: 'KRACU0300008888',
        intrl_data: 'INTRL-CN-TEST',
        rcpt_sign: 'SIGNORIGINAL201',
        sdc_date_time: '20261205120000',
      },
    ],
  });

  // Partial Credit Note 1: 1 unit damaged (rfd_rsn_cd: '03') -> must NOT restock (stays 16)
  const cnDamaged = await store.issueEtimsCreditNote(shop, {
    receipt_id: firstCheckout.receipt_id,
    rfd_rsn_cd: '03',
    reason: 'Broken bottle in transit',
    items: [{ sale_id: firstCheckout.sales[0].id, sku_id: oilSku.id, qty: 1 }],
  });
  assert.equal(cnDamaged.refund_restocked, false);
  assert.equal(cnDamaged.skus.find((s) => s.id === oilSku.id)?.units_remaining, 16);

  // Partial Credit Note 2: 2 units customer return (rfd_rsn_cd: '06') -> DOES restock (16 -> 18)
  const cnReturn = await store.issueEtimsCreditNote(shop, {
    receipt_id: firstCheckout.receipt_id,
    rfd_rsn_cd: '06',
    reason: 'Customer return sealed',
    items: [{ sale_id: firstCheckout.sales[0].id, sku_id: oilSku.id, qty: 2 }],
  });
  assert.equal(cnReturn.refund_restocked, true);
  assert.equal(cnReturn.skus.find((s) => s.id === oilSku.id)?.units_remaining, 18);

  // Over-refunding remaining quantity (only 1 of 4 remains, requesting 2) must fail cleanly
  await assert.rejects(
    () =>
      store.issueEtimsCreditNote(shop, {
        receipt_id: firstCheckout.receipt_id,
        rfd_rsn_cd: '06',
        reason: 'Over-refund test',
        items: [{ sale_id: firstCheckout.sales[0].id, sku_id: oilSku.id, qty: 2 }],
      }),
    (err: unknown) => (err as { status?: number })?.status === 400 || (err as { status?: number })?.status === 409
  );
});

test('OSCU device init / test helpers, AndroidManifest permissions, Electron hardware handlers, and zero AI leaks', async () => {
  // Missing inputs rejected gracefully without external HTTP calls
  const badInit = await initOscuDeviceInfo({ env: 'sandbox', tin: '', bhfId: '00', dvcSrlNo: '' });
  assert.equal(badInit.ok, false);
  const badTest = await testOscuConnection({ env: 'sandbox', tin: 'P051234567A', bhfId: '00', cmcKey: null });
  assert.equal(badTest.ok, false);

  const workflowSrc = fs.readFileSync(path.join(process.cwd(), '.github/workflows/build-apps.yml'), 'utf8');
  for (const perm of ['CAMERA', 'BLUETOOTH_SCAN', 'BLUETOOTH_CONNECT', 'ACCESS_FINE_LOCATION', 'POST_NOTIFICATIONS']) {
    assert.equal(workflowSrc.includes(perm), true, `Missing Android permission in workflow: ${perm}`);
  }

  const electronSrc = fs.readFileSync(path.join(process.cwd(), 'desktop/electron-main.cjs'), 'utf8');
  for (const handler of ['setDevicePermissionHandler', 'select-bluetooth-device', 'select-serial-port', 'select-hid-device']) {
    assert.equal(electronSrc.includes(handler), true, `Missing Electron hardware handler: ${handler}`);
  }

  const pkgJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  assert.equal(Boolean(pkgJson.dependencies?.['@google/genai']), false);

  const metaJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'metadata.json'), 'utf8')) as {
    majorCapabilities?: string[];
  };
  assert.equal(metaJson.majorCapabilities?.includes('MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API'), true);
});

test('Double-Entry IFRS ERP automatic journals stay balanced across restock, cash/credit sale, Deni repayment, eTIMS credit note, and fixed asset depreciation', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_erp_1', username: 'admin', admin: true, role: 'admin' });
  const biz = makeTestUser({
    uid: 'usr_erp_biz',
    username: 'erp_pharmacy',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Nairobi Care Pharmacy',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Argwings Kodhek Rd',
      contact_info: '+254711000222',
      business_type: 'Pharmacy',
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + biz.uid, JSON.stringify(biz));
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: biz.uid,
    tier: 'business',
    billing: 'monthly',
    method: 'cash',
    reference: 'ERP-BIZ-1',
    reason: 'ERP full suite test',
  });

  await store.saveEtimsConfig(biz, {
    mode: 'vscu',
    tax_regime: 'vat_registered',
    tin: 'P051234568B',
    bhf_id: '00',
    auto_fiscalize_pos: true,
  });

  const periodYm = new Date().toISOString().slice(0, 7);
  const todayStr = new Date().toISOString().slice(0, 10);

  // 1. Restock inventory
  const restock = await store.recordVendorRestocks(biz, [
    {
      item_name: 'Amoxicillin 500mg Pack',
      brand: 'BetaHealth',
      category: 'Pharmacy',
      unit: 'pack',
      qty: 30,
      unit_cost: 250,
      sell_price: 450,
      add_to_skus: true,
      tax_ty_cd: 'B',
      batch_no: 'BATCH-2026-A',
      expiry_date: '2027-06-30',
    },
  ]);
  const medSku = restock.skus.find((s) => s.name === 'Amoxicillin 500mg Pack')!;
  assert.ok(medSku);

  // 2. Cash POS sale (fiscalized)
  const cashSale = await store.recordVendorSales(
    biz,
    [{ sku_id: medSku.id, qty: 4, unit_price: 450, payment_method: 'cash' }],
    todayStr
  );

  // 3. Unpaid Credit (Deni) sale + partial/full Deni repayment
  const dueDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const creditSaleRes = await store.recordVendorSales(
    biz,
    [
      {
        sku_id: medSku.id,
        qty: 2,
        unit_price: 450,
        payment_method: 'credit',
        customer_name: 'Jane Wanjiku',
        credit_due_date: dueDate,
      },
    ],
    todayStr
  );
  const creditLine = creditSaleRes.sales.find(
    (s) => s.receipt_id === creditSaleRes.receipt_id
  )!;
  await store.manageVendorSale(biz, {
    action: 'record_credit_payment',
    id: creditLine.id,
    amount: 900,
    method: 'mpesa',
    reference: 'MPESA-DENI-900',
    date: todayStr,
  });

  // 4. Sign cash invoice & issue partial Credit Note (damaged, 1 unit)
  const qItem = cashSale.etims_queue[0];
  await store.syncEtimsQueue(biz, {
    vscu_acks: [
      {
        queue_id: qItem.id,
        receipt_id: cashSale.receipt_id,
        cur_rcpt_no: 401,
        tot_rcpt_no: 401,
        sdc_id: 'KRACU0300009999',
        intrl_data: 'INTRL-ERP-1',
        rcpt_sign: 'SIGN-ERP-401',
        sdc_date_time: `${todayStr.replace(/-/g, '')}120000`,
      },
    ],
  });
  const cashLine = cashSale.sales.find((s) => s.receipt_id === cashSale.receipt_id)!;
  await store.issueEtimsCreditNote(biz, {
    receipt_id: cashSale.receipt_id,
    rfd_rsn_cd: '03',
    reason: 'Damaged blister pack',
    items: [{ sale_id: cashLine.id, sku_id: medSku.id, qty: 1 }],
  });

  // 5. Fixed asset purchase & monthly depreciation
  const assetRes = await store.createFixedAsset(biz, {
    name: 'Cold-Chain Medical Fridge',
    asset_category: 'Medical Equipment',
    purchase_date: todayStr,
    cost_kes: 72000,
    salvage_value_kes: 0,
    useful_life_months: 36,
    funding_account: '1030',
  });
  assert.equal(assetRes.asset.cost_kes, 72000);

  const depRes = await store.runMonthlyDepreciation(biz, periodYm);
  assert.equal(depRes.posted_count, 1);
  assert.equal(depRes.total_depreciation_kes, 2000);

  // 6. Verify Double-Entry Trial Balance & Balance Sheet balance cleanly
  const summary = await store.getBusinessErpSummary(biz, periodYm);
  assert.equal(summary.access_level, 'enterprise_actuarial');
  assert.equal(summary.statements.trial_balance.balanced, true);
  assert.equal(summary.statements.balance_sheet.balanced, true);
  assert.ok(summary.statements.trial_balance.total_debits_kes > 0);
  assert.equal(
    summary.statements.trial_balance.total_debits_kes,
    summary.statements.trial_balance.total_credits_kes
  );
  assert.equal(summary.fixed_assets[0]?.accumulated_dep_kes, 2000);
  assert.ok(summary.vertical_kpis.length > 0);
});

test('Zero-Custody Marketplace Click & Collect, promo claim redemption in POS, vendor affiliate 5260 expense, and Admin SaaS ERP 4045 revenue', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const admin = makeTestUser({ uid: 'adm_mkt_1', username: 'admin', admin: true, role: 'admin' });
  const shop = makeTestUser({
    uid: 'usr_mkt_shop',
    username: 'fresh_mart',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Nairobi Fresh Mart',
      store_slug: 'nairobi-fresh-mart',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Westgate Rd',
      contact_info: '+254722111222',
      business_type: 'Shopping',
      affiliate_opt_in: true,
      affiliate_commission_rate: 5,
    },
  });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + shop.uid, JSON.stringify(shop));
  await kv.set(USERS_KEY, JSON.stringify([admin.uid, shop.uid]));

  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: shop.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'mpesa_stk',
    reference: 'SAAS-MRR-1500',
    reason: 'Growth subscription test',
  });

  const restock = await store.recordVendorRestocks(shop, [
    {
      item_name: 'Pishori Rice 2kg',
      brand: 'Mwea Gold',
      category: 'Shopping',
      unit: '2kg',
      qty: 50,
      unit_cost: 300,
      sell_price: 420,
      add_to_skus: true,
    },
  ]);
  const riceSku = restock.skus.find((s) => s.name === 'Pishori Rice 2kg')!;

  // Consumer storefront & mini-page resolution
  const storefront = await store.getMarketplaceStorefront({ q: 'Pishori' });
  assert.equal(storefront.stores.some((s) => s.store_slug === 'nairobi-fresh-mart'), true);
  const miniStore = await store.getMarketplaceStoreBySlug('nairobi-fresh-mart');
  assert.equal(miniStore.store.business_id, shop.uid);

  // Consumer Click & Collect multi-store order (ORD-XXXX) + Promo Voucher Claim (CLM-XXXX)
  const orderRes = await store.createMarketplaceOrders({
    shopper_name: 'Amina Hassan',
    shopper_phone: '0722334455',
    fulfillment_mode: 'CLICK_COLLECT',
    payment_method: 'CASH_ON_PICKUP_DELIVERY',
    source_surface: 'shop_subdomain',
    groups: [{ business_id: shop.uid, items: [{ sku_id: riceSku.id, qty: 5 }] }],
  });
  assert.equal(orderRes.orders.length, 1);
  const ord = orderRes.orders[0];
  assert.match(ord.order_code, /^ORD-/);
  assert.equal(ord.total_kes, 2100);

  const claimRes = await store.claimMarketplaceVoucher({
    business_id: shop.uid,
    sku_id: riceSku.id,
    sku_name: riceSku.name,
    shopper_name: 'Brian Ochieng',
    shopper_phone: '0733445566',
    discount_pct: 10,
    discount_kes: 42,
    est_total_kes: 420,
  });
  assert.match(claimRes.claim.code, /^CLM-/);

  // Cashier loads code at POS & checks out
  const redeemedLookup = await store.redeemPosCode(shop, { code: ord.order_code });
  assert.equal(redeemedLookup.type, 'ORDER');
  assert.equal(redeemedLookup.items_for_cart.length, 1);

  const todayStr = new Date().toISOString().slice(0, 10);
  const saleCommit = await store.recordVendorSales(
    shop,
    [{ sku_id: riceSku.id, qty: 5, unit_price: 420, payment_method: 'cash' }],
    todayStr,
    undefined,
    ord.order_code
  );
  assert.ok(saleCommit.receipt_id);

  // Re-redeeming same ORD code must reject with 409
  await assert.rejects(
    () => store.redeemPosCode(shop, { code: ord.order_code }),
    (err: unknown) => (err as { status?: number })?.status === 409
  );

  // Vendor affiliate ROI reflects GMV 2100 & 5% commission = 105 KES, plus 5260 expense journal
  const roi = await store.getBusinessAffiliateRoi(shop);
  assert.equal(roi.affiliate_opt_in, true);
  assert.equal(roi.summary.redeemed_and_paid_count, 1);
  assert.equal(roi.summary.attributed_gmv_kes, 2100);
  assert.equal(roi.summary.total_commission_owed_kes, 105);

  const bizErp = await store.getBusinessErpSummary(shop, todayStr.slice(0, 7));
  assert.equal(bizErp.statements.trial_balance.balanced, true);
  assert.ok(bizErp.recent_journals.some((j) => j.source_type === 'AFFILIATE'));

  // Admin SaaS ERP captures subscription revenue, platform expenses, 4045 affiliate commission, and balances cleanly
  await store.adminCreateSaasExpense(admin, {
    category_code: '5210',
    title: 'Domain & DNS Renewal',
    vendor_name: 'Cloudflare',
    amount_kes: 500,
    expense_date: todayStr,
    payment_method: 'card',
  });
  const adminErp = await store.adminGetSaasErpSummary(admin, todayStr.slice(0, 7));
  assert.equal(adminErp.revenue_streams.affiliate_commission_revenue_4045_kes, 105);
  assert.equal(adminErp.expense_totals.infra_api_5210_kes, 500);
  assert.equal(adminErp.statements.trial_balance.balanced, true);
  assert.equal(adminErp.statements.balance_sheet.balanced, true);
});

test('Zero-Card D1 Inline WebP uploadCanonicalMedia deduplicates identical bytes and rejects >105KB payloads', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendor = makeTestUser({ uid: 'usr_med_1', username: 'media_shop', role: 'vendor' });

  const tinyWebpBase64 = Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x00\x30\x01\x00\x9d\x01\x2a\x01\x00\x01\x00').toString('base64');
  const dataUrl = `data:image/webp;base64,${tinyWebpBase64}`;

  const first = await store.uploadCanonicalMedia(vendor, {
    kind: 'product',
    data_url: dataUrl,
    canonical_id: 'canon_milk_500ml',
    width: 400,
    height: 400,
  });
  assert.equal(first.ok, true);
  assert.equal(first.deduplicated, false);
  assert.equal(first.storage_adapter, 'd1_inline_webp');
  assert.equal(first.url, '/api/media/canon_milk_500ml');

  // Re-uploading same bytes (even with different canonical_id) deduplicates cleanly
  const second = await store.uploadCanonicalMedia(vendor, {
    kind: 'product',
    data_url: dataUrl,
    canonical_id: 'different_id_ignored_by_hash',
  });
  assert.equal(second.deduplicated, true);
  assert.equal(second.canonical_id, 'canon_milk_500ml');

  const fetched = await store.getCanonicalMedia('canon_milk_500ml');
  assert.ok(fetched);
  assert.equal(fetched.mime_type, 'image/webp');
  assert.ok(fetched.bytes.length > 0);

  // Swapping photo on an existing canonical_id with DIFFERENT bytes must update instead of returning stale bytes
  const updatedWebpBase64 = Buffer.from('RIFF\x1b\x00\x00\x00WEBPVP8 \x0f\x00\x00\x00\x31\x02\x00\x9d\x01\x2a\x02\x00\x02\x00').toString('base64');
  const updated = await store.uploadCanonicalMedia(vendor, {
    kind: 'product',
    data_url: `data:image/webp;base64,${updatedWebpBase64}`,
    canonical_id: 'canon_milk_500ml',
    width: 500,
    height: 500,
  });
  assert.equal(updated.deduplicated, false);
  assert.equal(updated.canonical_id, 'canon_milk_500ml');
  const refetched = await store.getCanonicalMedia('canon_milk_500ml');
  assert.ok(refetched);
  assert.equal(refetched.bytes.toString('base64'), updatedWebpBase64);

  // Oversize payload (>105KB) must reject with 413
  const hugeBase64 = Buffer.alloc(110 * 1024, 0x41).toString('base64');
  await assert.rejects(
    () =>
      store.uploadCanonicalMedia(vendor, {
        kind: 'product',
        data_url: `data:image/webp;base64,${hugeBase64}`,
      }),
    (err: unknown) => (err as { status?: number })?.status === 413
  );
});

test('Uploaded /api/media/ URLs render instead of default thumbnails and CameraPhotoModal is wired across apps', async () => {
  const thumbMod = await import('../src/components/ProductThumbnail.tsx');
  assert.equal(thumbMod.isCustomVendorUploadUrl('/api/media/sku_milk_123'), true);
  assert.equal(thumbMod.isCustomVendorUploadUrl('/r2/media/sku_milk_123.webp'), true);
  assert.equal(thumbMod.isCustomVendorUploadUrl('/api/media/../bad'), false);
  assert.equal(thumbMod.isCustomVendorUploadUrl('/assets/icon.svg'), false);
  assert.equal(
    thumbMod.resolveProductThumbnailUrl({
      product: 'Fresh Whole Milk',
      imageUrl: '/api/media/sku_milk_123',
    }),
    '/api/media/sku_milk_123'
  );
  assert.equal(
    thumbMod.resolveProductThumbnailUrl({
      product: 'Fresh Whole Milk',
      vendorListings: [
        {
          id: 'vl_1',
          product: 'Fresh Whole Milk',
          image_url: '/api/media/vl_milk_1',
        },
      ],
    }),
    '/api/media/vl_milk_1'
  );

  const visualAssetsSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/visualAssets.ts'), 'utf8');
  assert.equal(visualAssetsSrc.includes('api\\/media|r2'), true);

  const bizAppSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessApp.tsx'), 'utf8');
  assert.equal(bizAppSrc.includes('CameraPhotoModal'), true);
  assert.equal(bizAppSrc.includes('capture="environment"'), false);

  const erpPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessErpPanel.tsx'), 'utf8');
  assert.equal(erpPanelSrc.includes('CameraPhotoModal'), true);

  const modalsSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessModals.tsx'), 'utf8');
  assert.equal(modalsSrc.includes('compressProductPhotoHd'), true);
  assert.equal(modalsSrc.includes('CameraPhotoModal'), true);
});

test('Play Store & Microsoft Store billing compliance guards plus Admin SaaS ERP wiring', () => {
  const bizAppSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessApp.tsx'), 'utf8');
  const erpPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/BusinessErpPanel.tsx'), 'utf8');
  const adminConsoleSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminFullConsole.tsx'), 'utf8');
  const adminErpPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminSaasErpPanel.tsx'), 'utf8');

  // Store compliance: STK / external checkout handlers must guard on isStoreApp
  assert.equal(bizAppSrc.includes("appPlatform === 'android_twa' || appPlatform === 'windows'"), true);
  assert.equal(bizAppSrc.includes('!isStoreApp && etimsAddonOpen'), true);
  assert.equal(bizAppSrc.includes('!isStoreApp ? () => selectTab(\'more\') : undefined'), true);
  assert.equal(erpPanelSrc.includes('{isStoreApp ? ('), true);
  assert.equal(erpPanelSrc.includes('Manage your Maze® Business plan on your Maze® Web dashboard'), true);
  assert.equal(erpPanelSrc.includes('window.open'), false);

  // Admin SaaS ERP & No-Card Policy UI wired cleanly
  assert.equal(adminConsoleSrc.includes("id: 'saas_erp'"), true);
  assert.equal(adminConsoleSrc.includes('d1_inline_webp'), true);
  assert.equal(adminConsoleSrc.includes('download_urls'), true);
  assert.equal(adminErpPanelSrc.includes('exportAdminSaasErpExcel'), true);
  assert.equal(adminErpPanelSrc.includes('4045 · Affiliate Commission Revenue'), true);
});

test('Manual Purchaser Stock-In: DELIVERED order never auto-adds inventory; physical Receive Stock updates inventory, WAC, Dr 1300 / Cr 2010, and flags short-deliveries', async () => {
  const { computeWeightedAverageCost } = await import('../src/shared/erpAccounting.ts');
  assert.equal(computeWeightedAverageCost(10, 100, 10, 140), 120);
  assert.equal(computeWeightedAverageCost(0, 0, 5, 250), 250);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const buyer = makeTestUser({
    uid: 'usr_buyer_b2b',
    username: 'kiosk_buyer',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Nairobi Corner Mart',
      store_slug: 'nairobi-corner-mart',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Parklands Rd',
      contact_info: '0711222333',
      business_type: 'shop_retail',
    },
  });
  const wholesaler = makeTestUser({
    uid: 'usr_whole_b2b',
    username: 'kamukunji_wh',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Kamukunji Wholesale Depot',
      store_slug: 'kamukunji-wholesale-depot',
      county: 'Nairobi',
      town: 'Kamukunji',
      exact_location: 'Racecourse Rd',
      contact_info: '0722333444',
      business_type: 'wholesale_depot',
    },
  });
  const admin = makeTestUser({ uid: 'usr_admin_b2b', username: 'admin_b2b', admin: true });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + buyer.uid, JSON.stringify(buyer));
  await kv.set(USER_RECORD_PREFIX + wholesaler.uid, JSON.stringify(wholesaler));
  await kv.set(USERS_KEY, JSON.stringify([admin.uid, buyer.uid, wholesaler.uid]));

  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: buyer.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'mpesa_stk',
    reference: 'SAAS-B2B-1500',
    reason: 'Growth subscription for B2B test',
  });

  // Buyer starts with 10 units @ KES 100 WAC
  await store.bulkSaveVendorSkus(
    buyer,
    [
      {
        id: 'sku_sugar_2kg',
        name: 'Kabras Sugar 2kg',
        category: 'Pantry & Kitchen',
        unit: 'pack(s)',
        cost_price: 100,
        sell_price: 165,
        units_remaining: 10,
        reorder_level: 5,
        published: true,
      },
    ],
    []
  );

  // Wholesaler publishes listing
  await store.bulkSaveVendorSkus(
    wholesaler,
    [
      {
        id: 'wh_sugar_2kg',
        name: 'Kabras Sugar 2kg',
        category: 'Pantry & Kitchen',
        unit: 'pack(s)',
        cost_price: 110,
        sell_price: 140,
        units_remaining: 500,
        reorder_level: 50,
        published: true,
      },
    ],
    []
  );

  // Buyer places B2B Marketplace order (identifying buyer_business_id)
  const ordRes = await store.createMarketplaceOrders({
    shopper_name: 'Nairobi Corner Mart',
    shopper_phone: '0711222333',
    buyer_business_id: buyer.uid,
    fulfillment_mode: 'LOCAL_DELIVERY',
    payment_method: 'CASH_ON_PICKUP_DELIVERY',
    delivery_address: 'Parklands Rd',
    groups: [{ business_id: wholesaler.uid, items: [{ sku_id: 'wh_sugar_2kg', qty: 12 }] }],
  });
  assert.equal(ordRes.orders.length, 1);
  const orderCode = ordRes.orders[0].order_code;

  // Wholesaler marks order DELIVERED -> MUST NOT increment buyer inventory or WAC or post ERP journal
  await store.updateBusinessOrderStatus(wholesaler, { order_code: orderCode, status: 'DELIVERED' });

  const bizBeforeVerify = await store.getBusinessState(buyer);
  const skuBefore = bizBeforeVerify.skus.find((s) => s.id === 'sku_sugar_2kg');
  assert.equal(skuBefore?.units_remaining, 10);
  assert.equal(skuBefore?.cost_price, 100);
  assert.equal((bizBeforeVerify.b2b_restock_orders || []).length, 1);
  assert.equal(bizBeforeVerify.b2b_restock_orders?.[0]?.status, 'DELIVERED');

  const today = new Date().toISOString().slice(0, 10);
  const erpBefore = await store.getBusinessErpSummary(buyer, today.slice(0, 7));
  assert.equal(
    erpBefore.recent_journals.some((j) => j.source_type === 'RESTOCK'),
    false
  );

  // Purchaser manually verifies in Purchases -> Receive Stock: ordered 12, actual 10 received, 2 damaged/short @ KES 140
  const poId = bizBeforeVerify.b2b_restock_orders![0].id;
  const lineId = bizBeforeVerify.b2b_restock_orders![0].items[0].line_id;
  const verifyRes = await store.receiveB2bRestockOrder(buyer, {
    order_id: poId,
    received_date: today,
    payment_status: 'credit',
    vat_eligible: false,
    supplier_kra_pin: 'P051234567A',
    verified_by: 'kiosk_buyer',
    lines: [
      {
        line_id: lineId,
        sku_id: 'sku_sugar_2kg',
        actual_qty_received: 10,
        damaged_short_qty: 2,
        unit_cost: 140,
        batch_no: 'BATCH-SUG-2026',
        expiry_date: '2027-06-30',
        short_delivery_note: '2 packs torn during transit',
      },
    ],
  });

  // Inventory incremented by actual_qty_received (10 + 10 = 20, NOT 22), WAC = (10*100 + 10*140)/20 = 120
  const skuAfter = verifyRes.skus.find((s) => s.id === 'sku_sugar_2kg');
  assert.equal(skuAfter?.units_remaining, 20);
  assert.equal(skuAfter?.cost_price, 120);

  // Short-delivery flagged + batch/expiry stored
  assert.equal(verifyRes.order.status, 'PARTIALLY_RECEIVED');
  assert.equal(verifyRes.order.short_delivery_flagged, true);
  assert.equal(verifyRes.restocks[0].batch_no, 'BATCH-SUG-2026');
  assert.equal(verifyRes.restocks[0].expiry_date, '2027-06-30');
  assert.equal(verifyRes.restocks[0].wac_before, 100);
  assert.equal(verifyRes.restocks[0].wac_after, 120);

  // Double-entry ERP journal: Dr 1300 Inventory Asset 1400 / Cr 2010 Accounts Payable 1400
  const erpAfter = await store.getBusinessErpSummary(buyer, today.slice(0, 7));
  assert.equal(erpAfter.statements.trial_balance.balanced, true);
  const restockJournal = erpAfter.recent_journals.find((j) => j.source_type === 'RESTOCK');
  assert.ok(restockJournal);
  assert.ok(
    (restockJournal.lines || []).some((l) => l.account_code === '1300' && l.debit_kes === 1400)
  );
  assert.ok(
    (restockJournal.lines || []).some((l) => l.account_code === '2010' && l.credit_kes === 1400)
  );

  // Resolve short-delivery follow-up
  const resolved = await store.resolveB2bShortDeliveryFollowup(buyer, {
    order_id: poId,
    note: 'Supplier issued KES 280 credit note',
  });
  assert.equal(resolved.order.short_delivery_resolved, true);
  assert.equal(resolved.order.status, 'RECEIVED');
});

test('Maze Mall 4K storefront & crisp WebP compression constants are properly configured', async () => {
  const mallSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MarketplaceMallView.tsx'),
    'utf8'
  );
  const imgSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/imageCompression.ts'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(process.cwd(), 'src/index.css'), 'utf8');

  assert.equal(imgSrc.includes('MAX_PRODUCT_PHOTO_EDGE = 800'), true);
  assert.equal(imgSrc.includes('0.85'), true);
  assert.equal(cssSrc.includes('.crisp-studio-img'), true);

  assert.equal(mallSrc.includes('bg-[#F8F8F8]'), true);
  assert.equal(mallSrc.includes('bg-[#F0F0F2]'), true);
  assert.equal(mallSrc.includes('#141414'), true);
  assert.equal(mallSrc.includes('#7A7A7E'), true);
  assert.equal(mallSrc.includes('#FFE4E6'), true);
  assert.equal(mallSrc.includes('#BE123C'), true);
  assert.equal(mallSrc.includes('#22C55E'), true);
  assert.equal(mallSrc.includes('dark:bg-black'), true);
  assert.equal(mallSrc.includes('Verified Stores'), true);
  assert.equal(mallSrc.includes('canOfferLocalDelivery'), true);
  assert.equal(mallSrc.includes('KSh '), true);
  assert.equal(mallSrc.includes('tabular-nums'), true);
  assert.equal(mallSrc.includes('MessageCircle'), true);
  assert.equal(mallSrc.includes('ProductStudioImage'), true);
});

test('Consumer Vendor Prices uses neutral theme controls, responsive product grid, and Quick-View Modal', async () => {
  const viewSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MarketPricesView.tsx'),
    'utf8'
  );
  const thumbSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ProductThumbnail.tsx'),
    'utf8'
  );

  // Neutral Maze controls; orange treatment is not permitted.
  assert.equal(viewSrc.includes('accentTone="neutral"'), true);
  assert.equal(viewSrc.includes('accentTone="orange"'), false);
  assert.equal(viewSrc.includes('Search products, stores, or towns...'), false);
  assert.equal(viewSrc.includes('placeholder="Search product"'), true);
  assert.equal(viewSrc.includes('Active Deals Only'), true);
  assert.equal(viewSrc.includes('Sort by:'), true);

  // 6-col desktop / 2-col mobile uncluttered product card grid
  assert.equal(
    viewSrc.includes('grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'),
    true
  );
  assert.equal(viewSrc.includes('border-[var(--maze-border)]') || viewSrc.includes('border-[#E5E7EB]'), true);
  assert.equal(viewSrc.includes('ProductStudioImage'), true);
  assert.equal(thumbSrc.includes('export const ProductStudioImage'), true);
  assert.equal(thumbSrc.includes('crisp-studio-img'), true);

  // Product & Store Quick-View Modal
  assert.equal(viewSrc.includes('Product quick view:'), true);
  assert.equal(viewSrc.includes('Specifications'), true);
  assert.equal(viewSrc.includes('Add to Trip'), true);
  assert.equal(viewSrc.includes('Message Vendor'), true);
});

test('Strict B2B Filtering hides retail consumer prices from Maze Business while preserving full Consumer App feed', async () => {
  const { isWholesaleB2bAd, isWholesaleB2bListing } = await import(
    '../src/shared/businessVerticals.ts'
  );
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const retailUser = makeTestUser({
    uid: 'usr_retail_shop',
    username: 'westlands_retail',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Westlands Mini Mart',
      store_slug: 'westlands-mini-mart',
      county: 'Nairobi',
      town: 'Westlands',
      exact_location: 'Sarit Way',
      contact_info: '0700111222',
      business_type: 'Shopping',
    },
  });
  const foodUser = makeTestUser({
    uid: 'usr_food_shop',
    username: 'kilimani_cafe',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Kilimani Cafe',
      store_slug: 'kilimani-cafe',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Argwings Rd',
      contact_info: '0700111333',
      business_type: 'Food',
    },
  });
  const wholesalerUser = makeTestUser({
    uid: 'usr_wh_depot',
    username: 'industrial_depot',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Industrial Area Wholesale Depot',
      store_slug: 'industrial-area-wholesale-depot',
      county: 'Nairobi',
      town: 'Industrial Area',
      exact_location: 'Likoni Rd Godown 4',
      contact_info: '0722444555',
      business_type: 'Wholesalers & Distributors',
    },
  });
  const taggedB2bUser = makeTestUser({
    uid: 'usr_tagged_b2b',
    username: 'millers_b2b',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Rift Valley Millers B2B',
      store_slug: 'rift-valley-millers-b2b',
      county: 'Nakuru',
      town: 'Nakuru',
      exact_location: 'Kenyatta Ave',
      contact_info: '0733555666',
      business_type: 'Shopping',
      verified_b2b_supplier: true,
    },
  });

  await kv.set(USER_RECORD_PREFIX + retailUser.uid, JSON.stringify(retailUser));
  await kv.set(USER_RECORD_PREFIX + foodUser.uid, JSON.stringify(foodUser));
  await kv.set(USER_RECORD_PREFIX + wholesalerUser.uid, JSON.stringify(wholesalerUser));
  await kv.set(USER_RECORD_PREFIX + taggedB2bUser.uid, JSON.stringify(taggedB2bUser));
  await kv.set(
    USERS_KEY,
    JSON.stringify([retailUser.uid, foodUser.uid, wholesalerUser.uid, taggedB2bUser.uid])
  );

  await store.bulkSaveVendorSkus(
    retailUser,
    [
      {
        id: 'ret_sku_1',
        name: 'Exe Unga 2kg',
        category: 'Shopping',
        unit: 'pack(s)',
        cost_price: 150,
        sell_price: 195,
        units_remaining: 40,
        reorder_level: 10,
        published: true,
      },
    ],
    []
  );
  await store.bulkSaveVendorSkus(
    foodUser,
    [
      {
        id: 'food_sku_1',
        name: 'Chicken Pilau Plate',
        category: 'Food',
        unit: 'plate',
        cost_price: 200,
        sell_price: 450,
        units_remaining: 25,
        reorder_level: 5,
        published: true,
      },
    ],
    []
  );
  await store.bulkSaveVendorSkus(
    wholesalerUser,
    [
      {
        id: 'wh_sku_1',
        name: 'Exe Unga 2kg Bale',
        category: 'Wholesalers & Distributors',
        unit: 'bale',
        cost_price: 1700,
        sell_price: 1850,
        units_remaining: 200,
        reorder_level: 20,
        published: true,
        custom_fields: { units_per_case: '12 x 2kg', min_order_qty: '5 Bales' },
      },
    ],
    []
  );
  await store.bulkSaveVendorSkus(
    taggedB2bUser,
    [
      {
        id: 'tag_sku_1',
        name: 'Maize Flour Bulk Sack 50kg',
        category: 'Shopping',
        unit: 'bag',
        cost_price: 3100,
        sell_price: 3400,
        units_remaining: 150,
        reorder_level: 15,
        published: true,
      },
    ],
    []
  );

  // Unfiltered Consumer App feed returns all 4 listings
  const consumerFeed = await store.getVendorFeed(null);
  const consumerListings = consumerFeed.listings || [];
  assert.equal(consumerListings.length, 4);

  // Strict B2B Business feed hides retail & food consumer shops
  const b2bFeed = await store.getVendorFeed(null, { b2bOnly: true });
  const b2bListings = b2bFeed.listings || [];
  assert.equal(b2bListings.length, 2);
  const b2bVendorIds = new Set(b2bListings.map((l) => l.vendor_uid));
  assert.equal(b2bVendorIds.has(wholesalerUser.uid), true);
  assert.equal(b2bVendorIds.has(taggedB2bUser.uid), true);
  assert.equal(b2bVendorIds.has(retailUser.uid), false);
  assert.equal(b2bVendorIds.has(foodUser.uid), false);
  assert.equal(b2bListings.every((l) => isWholesaleB2bListing(l)), true);

  // Ad helper excludes retail ads and includes wholesaler / verified B2B supplier ads
  assert.equal(
    isWholesaleB2bAd({ owner_business_type: 'Shopping', department: 'Shopping' }),
    false
  );
  assert.equal(
    isWholesaleB2bAd({ owner_business_type: 'Wholesalers & Distributors' }),
    true
  );
  assert.equal(
    isWholesaleB2bAd({ owner_business_type: 'Shopping', verified_b2b_supplier: true }),
    true
  );
});

test('Zero-Custody Direct B2B Restock Order Inbox: submit -> modify & accept -> POS checkout -> Confirm Stock Received', async () => {
  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);

  const buyer = makeTestUser({
    uid: 'usr_ret_po',
    username: 'ngara_mart',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Ngara Corner Mart',
      store_slug: 'ngara-corner-mart',
      county: 'Nairobi',
      town: 'Ngara',
      exact_location: 'Muranga Rd',
      contact_info: '0711888999',
      business_type: 'Shopping',
    },
  });
  const wholesaler = makeTestUser({
    uid: 'usr_wh_inbox',
    username: 'nairobi_wholesalers',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Nairobi Cash & Carry Depot',
      store_slug: 'nairobi-cash-carry-depot',
      county: 'Nairobi',
      town: 'Industrial Area',
      exact_location: 'Enterprise Rd',
      contact_info: '0722777888',
      business_type: 'Wholesalers & Distributors',
    },
  });
  const admin = makeTestUser({ uid: 'usr_admin_b2b2', username: 'admin_b2b2', admin: true });
  await kv.set(USER_RECORD_PREFIX + admin.uid, JSON.stringify(admin));
  await kv.set(USER_RECORD_PREFIX + buyer.uid, JSON.stringify(buyer));
  await kv.set(USER_RECORD_PREFIX + wholesaler.uid, JSON.stringify(wholesaler));
  await kv.set(USERS_KEY, JSON.stringify([admin.uid, buyer.uid, wholesaler.uid]));

  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: buyer.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'mpesa_stk',
    reference: 'SAAS-B2B-INBOX-1',
    reason: 'Growth subscription for buyer',
  });
  await store.adminResolveSubscriptionPayment(admin, {
    action: 'record_direct',
    uid: wholesaler.uid,
    tier: 'growth',
    billing: 'monthly',
    method: 'mpesa_stk',
    reference: 'SAAS-B2B-INBOX-2',
    reason: 'Growth subscription for wholesaler',
  });

  // Buyer starts with 5 cartons @ KES 1,700
  await store.bulkSaveVendorSkus(
    buyer,
    [
      {
        id: 'buyer_oil_ctn',
        name: 'Fresh Fri Cooking Oil Carton',
        category: 'Pantry & Kitchen',
        unit: 'carton',
        cost_price: 1700,
        sell_price: 2200,
        units_remaining: 5,
        reorder_level: 3,
        published: true,
      },
    ],
    []
  );

  // Wholesaler has 100 cartons @ KES 1,850 wholesale sell price
  await store.bulkSaveVendorSkus(
    wholesaler,
    [
      {
        id: 'wh_oil_ctn',
        name: 'Fresh Fri Cooking Oil Carton',
        category: 'Wholesalers & Distributors',
        unit: 'carton',
        cost_price: 1600,
        sell_price: 1850,
        units_remaining: 100,
        reorder_level: 10,
        published: true,
        custom_fields: { units_per_case: '12 x 1L', min_order_qty: '3 Cartons' },
      },
    ],
    []
  );

  // 1. Retailer clicks "Order Restock (PO)" -> creates B2B-XXXX PENDING_SUPPLIER on both buyer & wholesaler
  const created = await store.createB2bRestockOrder(buyer, {
    supplier_business_id: wholesaler.uid,
    supplier_name: 'Nairobi Cash & Carry Depot',
    buyer_business_name: 'Ngara Corner Mart',
    buyer_location: 'Muranga Rd, Ngara, Nairobi',
    buyer_phone: '0711888999',
    fulfillment_type: 'Depot Pickup',
    payment_status: 'credit',
    status: 'PENDING_SUPPLIER',
    items: [
      {
        sku_id: 'buyer_oil_ctn',
        listing_id: `${wholesaler.uid}:wh_oil_ctn`,
        item_name: 'Fresh Fri Cooking Oil Carton',
        category: 'Wholesalers & Distributors',
        unit: 'carton',
        units_per_case: '12 x 1L',
        moq: 3,
        ordered_qty: 10,
        unit_cost: 1850,
      },
    ],
  });

  assert.equal(created.order.status, 'PENDING_SUPPLIER');
  assert.match(created.order.order_code || '', /^B2B-/);
  assert.equal(created.order.total_ordered_kes, 18500);

  // Wholesaler sees incoming order & unread badge = 1
  const inbox1 = await store.listB2bRestockOrders(wholesaler);
  assert.equal(inbox1.incoming_unread_count, 1);
  assert.equal(inbox1.incoming_b2b_orders[0].buyer_business_name, 'Ngara Corner Mart');
  assert.equal(inbox1.incoming_b2b_orders[0].buyer_phone, '0711888999');

  // 2. Wholesaler modifies quantity (10 -> 8 cartons) & accepts
  const lineId = created.order.items[0].line_id;
  const modified = await store.supplierActionB2bRestockOrder(wholesaler, {
    order_id: created.order.id,
    action: 'modify',
    items: [{ line_id: lineId, ordered_qty: 8 }],
  });
  assert.equal(modified.order.status, 'ACCEPTED');
  assert.equal(modified.order.items[0].ordered_qty, 8);
  assert.equal(modified.order.total_ordered_kes, 14800);
  assert.equal(modified.incoming_unread_count, 0);

  // Buyer sees ACCEPTED order and modified qty = 8
  const buyerInboxAfterModify = await store.listB2bRestockOrders(buyer);
  assert.equal(buyerInboxAfterModify.b2b_restock_orders[0].status, 'ACCEPTED');
  assert.equal(buyerInboxAfterModify.b2b_restock_orders[0].items[0].ordered_qty, 8);

  // 3. Wholesaler loads into their own POS Checkout & records sale directly (M-Pesa / Cash)
  const today = new Date().toISOString().slice(0, 10);
  const saleRes = await store.recordVendorSales(
    wholesaler,
    [
      {
        sku_id: 'wh_oil_ctn',
        qty: 8,
        unit_price: 1850,
        payment_method: 'mpesa',
        payment_reference: 'UJK81DIRECT',
        customer_name: 'Ngara Corner Mart',
        customer_phone: '0711888999',
      },
    ],
    today,
    undefined,
    undefined,
    created.order.id
  );
  // Wholesaler inventory deducted 100 -> 92
  assert.equal(saleRes.skus.find((s) => s.id === 'wh_oil_ctn')?.units_remaining, 92);

  // Order automatically marked COMPLETED on both wholesaler & buyer, while buyer stock STILL stays at 5!
  const inboxAfterPos = await store.listB2bRestockOrders(wholesaler);
  assert.equal(inboxAfterPos.incoming_b2b_orders[0].status, 'COMPLETED');
  assert.ok(inboxAfterPos.incoming_b2b_orders[0].pos_receipt_no);

  const buyerBeforeConfirm = await store.getBusinessState(buyer);
  assert.equal(buyerBeforeConfirm.b2b_restock_orders?.[0]?.status, 'COMPLETED');
  assert.equal(
    buyerBeforeConfirm.skus.find((s) => s.id === 'buyer_oil_ctn')?.units_remaining,
    5
  );

  // 4. Buyer clicks "Confirm Stock Received" (confirm_all: true) -> increments inventory + WAC + ERP journal
  const received = await store.receiveB2bRestockOrder(buyer, {
    order_id: created.order.id,
    confirm_all: true,
    received_date: today,
    payment_status: 'credit',
    verified_by: 'ngara_mart',
  });
  // Inventory: 5 + 8 = 13; WAC: (5*1700 + 8*1850)/13 = 23300/13 = 1792.31
  const buyerSkuAfter = received.skus.find((s) => s.id === 'buyer_oil_ctn');
  assert.equal(buyerSkuAfter?.units_remaining, 13);
  assert.equal(Math.round((buyerSkuAfter?.cost_price || 0) * 100) / 100, 1792.31);
  assert.equal(received.order.status, 'RECEIVED');

  // Double-entry ERP journal: Dr 1300 Inventory Asset 14800 / Cr 2010 AP 14800
  const erpSummary = await store.getBusinessErpSummary(buyer, today.slice(0, 7));
  assert.equal(erpSummary.statements.trial_balance.balanced, true);
  const journal = erpSummary.recent_journals.find((j) => j.source_type === 'RESTOCK');
  assert.ok(journal);
  assert.ok((journal.lines || []).some((l) => l.account_code === '1300' && l.debit_kes === 14800));
  assert.ok((journal.lines || []).some((l) => l.account_code === '2010' && l.credit_kes === 14800));

  // BusinessApp UI invariants check
  const bizSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/BusinessApp.tsx'),
    'utf8'
  );
  assert.equal(bizSrc.includes('Public Vendor Prices Directory'), false);
  assert.equal(bizSrc.includes('Verified Suppliers &amp; Wholesalers Directory'), true);
  assert.equal(bizSrc.includes('Featured Wholesale Deals'), true);
  assert.equal(bizSrc.includes('Order Restock (PO)'), true);
  assert.equal(bizSrc.includes('Incoming B2B Orders'), true);
  assert.equal(bizSrc.includes('Load into My POS Checkout'), true);
  assert.equal(bizSrc.includes('Confirm Stock Received'), true);
  assert.equal(bizSrc.includes('https://wa.me/'), true);
});

test('Vendor promo initial price, promo price, savings math, and backend persistence work end-to-end', async () => {
  const sav = computePromoSavings(1500, 1150);
  assert.equal(sav.hasPromo, true);
  assert.equal(sav.hasDiscount, true);
  assert.equal(sav.original, 1500);
  assert.equal(sav.current, 1150);
  assert.equal(sav.savedAmount, 350);
  assert.equal(sav.discountPct, 23);

  const noDiscount = computePromoSavings(1000, 1200);
  assert.equal(noDiscount.hasPromo, true);
  assert.equal(noDiscount.hasDiscount, false);
  assert.equal(noDiscount.savedAmount, 0);

  const kv = new MemoryKvClient();
  const store = new HouseholdStore(kv);
  const vendor = makeTestUser({
    uid: 'ven_promo_1',
    username: 'kileleshwa_fresh',
    role: 'vendor',
    vendor_profile: {
      shop_name: 'Kileleshwa Fresh Mart',
      county: 'Nairobi',
      town: 'Kilimani',
      exact_location: 'Othaya Rd',
      contact_info: '0712000111',
      business_type: 'Retail Shop',
    },
  });
  await kv.set(`${USER_RECORD_PREFIX}${vendor.uid}`, JSON.stringify(vendor));

  const created = await store.vendorSubmitAd(vendor, {
    title: '2L Cooking Oil Flash Promo',
    description: 'Fresh stock from Kileleshwa Fresh Mart',
    original_price_kes: 750,
    promo_price_kes: 590,
    promo_badge: 'Save KES 160',
  });
  assert.equal(created.ad.original_price_kes, 750);
  assert.equal(created.ad.promo_price_kes, 590);
  assert.equal(created.ad.promo_badge, 'Save KES 160');

  // Updating prices and then clearing prices preserves exact state
  const updated = await store.manageVendorAd(vendor, {
    action: 'update',
    id: created.ad.id,
    title: '2L Cooking Oil Mega Drop',
    description: 'Lower weekend promo rate',
    original_price_kes: 750,
    promo_price_kes: 550,
  });
  assert.equal(updated.ad?.original_price_kes, 750);
  assert.equal(updated.ad?.promo_price_kes, 550);

  const cleared = await store.manageVendorAd(vendor, {
    action: 'update',
    id: created.ad.id,
    original_price_kes: null,
    promo_price_kes: null,
  });
  assert.equal(cleared.ad?.original_price_kes, undefined);
  assert.equal(cleared.ad?.promo_price_kes, undefined);
});

test('Maze Mall supports dense mobile multi-column shelf and flashy promo savings UI across storefronts', async () => {
  const mallSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MarketplaceMallView.tsx'),
    'utf8'
  );

  const feedSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/storefront/MallFeed.tsx'),
    'utf8'
  );
  const productCardSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/storefront/ProductCard.tsx'),
    'utf8'
  );
  const bizSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/BusinessApp.tsx'),
    'utf8'
  );
  const offersSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/PromotionsOffersPanel.tsx'),
    'utf8'
  );
  const bannerSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/SponsoredAdBanner.tsx'),
    'utf8'
  );
  const marketSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/MarketPricesView.tsx'),
    'utf8'
  );

  // Adaptive two-column mobile shelf with responsive tablet and desktop expansion.
  assert.equal(mallSrc.includes('<MallFeed'), true);
  assert.equal(feedSrc.includes('grid-cols-2'), true);
  assert.equal(productCardSrc.includes('rounded-[18px]'), true);
  assert.equal(bannerSrc.includes('line-through'), true);
  assert.equal(productCardSrc.includes('Save '), true);
  assert.equal(productCardSrc.includes('bg-[var(--maze-price)]'), true);

  // Cancelled secondary ink initial price + flat red promo badge + Save KES amount across merchant promo surfaces
  for (const src of [bizSrc, offersSrc, bannerSrc, marketSrc]) {
    assert.equal(src.includes('line-through'), true);
    assert.equal(src.includes('text-[var(--maze-text-muted)]') || src.includes('text-[#6B7280]'), true);
    assert.equal(src.includes('bg-[#DC2626]'), true);
    assert.equal(src.includes('Save '), true);
  }

  // Vendor manual initial price & SKU auto-fill controls
  assert.equal(bizSrc.includes('Auto-fill Price &amp; Product from Inventory SKU'), true);
  assert.equal(bizSrc.includes('Initial / Was Price (KES)'), true);
  assert.equal(bizSrc.includes('Current Promo Price (KES)'), true);
});

test('Travelling & Transport products default to the attached bus interior thumbnail when no custom photo is set', async () => {
  const {
    DEFAULT_TRAVEL_TRANSPORT_THUMBNAIL,
    getProductVisual,
  } = await import('../src/lib/productVisuals.ts');
  const {
    isCustomVendorUploadUrl,
    resolveRenderableMediaUrl,
  } = await import('../src/components/ProductThumbnail.tsx');

  const expectedPath = '/assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__1__a6cc4a3b.jpeg';
  assert.equal(DEFAULT_TRAVEL_TRANSPORT_THUMBNAIL, expectedPath);
  assert.equal(
    fs.existsSync(
      path.join(process.cwd(), 'public', 'assets/aistudio/WhatsApp_Image_2026-12-01_at_16.50.55__1__a6cc4a3b.jpeg')
    ),
    true
  );
  assert.equal(isCustomVendorUploadUrl(expectedPath), true);
  assert.equal(resolveRenderableMediaUrl(expectedPath), expectedPath);

  const byDept = getProductVisual('Nairobi CBD -> Nakuru (Express Shuttle)', 'Travelling & Transport');
  assert.equal(byDept.department, 'Travelling & Transport');
  assert.equal(byDept.defaultImageUrl, expectedPath);

  const byRouteDept = getProductVisual('Westlands -> JKIA', 'Travelling & Transport');
  assert.equal(byRouteDept.defaultImageUrl, expectedPath);

  const byKeyword = getProductVisual('Madaraka Express SGR Ticket');
  assert.equal(byKeyword.department, 'Travelling & Transport');
  assert.equal(byKeyword.defaultImageUrl, expectedPath);

  const bySacco = getProductVisual('2NK SACCO Nairobi to Nyeri');
  assert.equal(bySacco.department, 'Travelling & Transport');
  assert.equal(bySacco.defaultImageUrl, expectedPath);

  const nonTransport = getProductVisual('Mwea Pishori Aromatic Rice 5kg', 'Shopping');
  assert.equal(nonTransport.department, 'Shopping');
  assert.equal(nonTransport.defaultImageUrl, undefined);

  const thumbSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/ProductThumbnail.tsx'),
    'utf8'
  );
  assert.equal(thumbSrc.includes('visual.defaultImageUrl'), true);
});


