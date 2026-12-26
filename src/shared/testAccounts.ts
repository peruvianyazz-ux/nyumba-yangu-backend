import type { BusinessVerticalId } from './businessVerticals.ts';
import type { VendorProfile } from './types.ts';
import {
  assertTestAccountsAllowed,
  classifyRuntimeEnvironment,
  TestAccountsDisabledError,
  type RuntimeEnvironmentInput,
} from './runtimeEnv.ts';
export {
  assertTestAccountProvisioningAllowed,
  assertTestAccountsAllowed,
  TestAccountsDisabledError,
} from './runtimeEnv.ts';

export const TEST_ACCOUNT_UID_PREFIX = 'test_dev_';
export const TEST_ACCOUNT_COUNT = 21;

export function isTestAccountUid(uid?: string | null): boolean {
  return typeof uid === 'string' && uid.startsWith(TEST_ACCOUNT_UID_PREFIX);
}

export function assertTestAccountEnabledForAuth(
  uid?: string | null,
  input?: RuntimeEnvironmentInput
): void {
  if (isTestAccountUid(uid)) {
    assertTestAccountsAllowed(input);
  }
}

interface TestAccountActivationDatabase {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = unknown>(): Promise<T | null>;
    };
  };
}

export async function assertTestAccountProductionActivated(
  uid: string | null | undefined,
  db: TestAccountActivationDatabase,
  input?: RuntimeEnvironmentInput
): Promise<void> {
  if (!isTestAccountUid(uid) || !classifyRuntimeEnvironment(input).isProduction) return;
  const source = input ?? {};
  const processPassword =
    typeof process !== 'undefined' && process.env ? process.env.DEV_ACCOUNTS_PASSWORD : '';
  const password = String(
    source.DEV_ACCOUNTS_PASSWORD ?? source.devAccountsPassword ?? processPassword ?? ''
  );
  if (password.length < 16) {
    throw new TestAccountsDisabledError();
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password));
  const fingerprint = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const row = await db
    .prepare("SELECT v FROM kv_store WHERE k = 'dev_accounts:production_password_fingerprint' LIMIT 1")
    .first<{ v: string }>();
  const stored = String(row?.v || '');
  if (!stored || stored.length !== fingerprint.length) {
    throw new TestAccountsDisabledError(
      'Development test accounts have not been activated with the current production secret.'
    );
  }
  let diff = 0;
  for (let i = 0; i < fingerprint.length; i += 1) {
    diff |= fingerprint.charCodeAt(i) ^ stored.charCodeAt(i);
  }
  if (diff !== 0) {
    throw new TestAccountsDisabledError(
      'Development test accounts have not been activated with the current production secret.'
    );
  }
}

export function isTestAccountUsername(username?: string | null): boolean {
  return /^dev([1-9]|1\d|2[01])$/i.test(String(username || '').trim());
}

export interface TestAccountSpec {
  index: number;
  uid: string;
  username: string;
  label: string;
  email: string;
  role: 'vendor';
  vendor_profile: VendorProfile;
}

export interface TestAccountPublicStatus {
  index: number;
  uid: string;
  username: string;
  label: string;
  active: boolean;
  role: 'consumer' | 'vendor' | 'admin';
  business_type?: string | null;
  shop_name?: string | null;
  county?: string | null;
  town?: string | null;
  listings_count: number;
  market_prices_count: number;
  events_count: number;
  ads_count: number;
}

export interface TestAccountsStatusResponse {
  ok: boolean;
  active_count: number;
  total_count: number;
  accounts: TestAccountPublicStatus[];
  data_counts: {
    vendor_listings: number;
    market_prices: number;
    events: number;
    ads: number;
  };
  legacy_pitch_count: number;
}

const TEST_ACCOUNT_BLUEPRINTS: ReadonlyArray<{
  business_type: BusinessVerticalId;
  shop_name: string;
  county: string;
  town: string;
  exact_location: string;
  icon: string;
}> = [
  {
    business_type: 'Shopping',
    shop_name: 'Dev 1 Kilimani Minimart',
    county: 'Nairobi',
    town: 'Kilimani',
    exact_location: 'Argwings Kodhek Rd, Block A',
    icon: 'icon:mart-bag',
  },
  {
    business_type: 'Real Estate',
    shop_name: 'Dev 2 Kileleshwa Homes & Lettings',
    county: 'Nairobi',
    town: 'Kileleshwa',
    exact_location: 'Oloitoktok Rd, Suites 4',
    icon: 'icon:real-estate',
  },
  {
    business_type: 'Groceries',
    shop_name: 'Dev 3 Wakulima Fresh Greens',
    county: 'Nairobi',
    town: 'Nairobi CBD',
    exact_location: 'Haile Selassie Ave, Stall 12',
    icon: 'icon:fruit-stand',
  },
  {
    business_type: 'Food',
    shop_name: 'Dev 4 Westlands Grill & Kitchen',
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Mpaka Rd, Ground Floor',
    icon: 'icon:chef-hat',
  },
  {
    business_type: 'Travelling & Transport',
    shop_name: 'Dev 5 Rift Express SACCO',
    county: 'Nakuru',
    town: 'Nakuru Town',
    exact_location: 'Kenyatta Ave Main Stage',
    icon: 'icon:delivery-bike',
  },
  {
    business_type: 'Events & Planners',
    shop_name: 'Dev 6 Mombasa Coastal Events',
    county: 'Mombasa',
    town: 'Nyali',
    exact_location: 'Links Rd, Pavilion 2',
    icon: 'icon:laundry-sparkle',
  },
  {
    business_type: 'Building & Construction',
    shop_name: 'Dev 7 Thika Road Timber & Cement',
    county: 'Kiambu',
    town: 'Thika',
    exact_location: 'Garissa Rd Yard 9',
    icon: 'icon:hardware-hammer',
  },
  {
    business_type: 'Electronics',
    shop_name: 'Dev 8 Luthor Tech & Phones',
    county: 'Nairobi',
    town: 'Nairobi CBD',
    exact_location: 'Luthuli Ave, Shop 18',
    icon: 'icon:electronics',
  },
  {
    business_type: 'Clothes & Shoes',
    shop_name: 'Dev 9 Kisumu Kicks & Apparel',
    county: 'Kisumu',
    town: 'Kisumu CBD',
    exact_location: 'Oginga Odinga St, Stall 7',
    icon: 'icon:sneaker',
  },
  {
    business_type: 'Fashion',
    shop_name: 'Dev 10 Eldoret Scents & Watches',
    county: 'Uasin Gishu',
    town: 'Eldoret',
    exact_location: 'Uganda Rd, Arcade 3',
    icon: 'icon:fashion-hanger',
  },
  {
    business_type: 'Services',
    shop_name: 'Dev 11 Ruaka Grooming & Salon',
    county: 'Kiambu',
    town: 'Ruaka',
    exact_location: 'Limuru Rd, Suite 2B',
    icon: 'icon:tailor-scissors',
  },
  {
    business_type: 'Furniture',
    shop_name: 'Dev 12 Ngong Road Furniture Hub',
    county: 'Nairobi',
    town: 'Karen',
    exact_location: 'Ngong Rd Showroom 5',
    icon: 'icon:home-bedding',
  },
  {
    business_type: 'Home Accessories',
    shop_name: 'Dev 13 Eastleigh Duvets & Linen',
    county: 'Nairobi',
    town: 'Eastleigh',
    exact_location: '1st Avenue Mall, Shop 24',
    icon: 'icon:home-bedding',
  },
  {
    business_type: 'Kitchen',
    shop_name: 'Dev 14 Kamukunji Cookware Depot',
    county: 'Nairobi',
    town: 'Kamukunji',
    exact_location: 'Workshop Lane, Bay 6',
    icon: 'icon:dining-plate',
  },
  {
    business_type: 'School',
    shop_name: 'Dev 15 Machakos Bookshop & CBC',
    county: 'Machakos',
    town: 'Machakos Town',
    exact_location: 'Mbolu Malu Rd, Shop 3',
    icon: 'icon:bookshop',
  },
  {
    business_type: 'Utilities & Tools',
    shop_name: 'Dev 16 Kisii Solar & Power Tools',
    county: 'Kisii',
    town: 'Kisii Town',
    exact_location: 'Hospital Rd, Depot 1',
    icon: 'icon:solar-energy',
  },
  {
    business_type: 'Agrovet & Farm',
    shop_name: 'Dev 17 Eldoret Mavuno Agrovet & Feeds',
    county: 'Uasin Gishu',
    town: 'Eldoret',
    exact_location: 'Oginga Odinga Rd, Agro Hub 3',
    icon: 'icon:fruit-stand',
  },
  {
    business_type: 'Wholesalers & Distributors',
    shop_name: 'Dev 18 Industrial Area Wholesale Depot',
    county: 'Nairobi',
    town: 'Industrial Area',
    exact_location: 'Enterprise Rd, Godown 4',
    icon: 'icon:wholesale-box',
  },
  {
    business_type: 'ISPs',
    shop_name: 'Dev 19 Kilimani Fiber & WISP',
    county: 'Nairobi',
    town: 'Kilimani',
    exact_location: 'Lenana Rd, Broadband Hub 2',
    icon: 'icon:electronics',
  },
  {
    business_type: 'Energy',
    shop_name: 'Dev 20 Kakamega Solar & LPG Hub',
    county: 'Kakamega',
    town: 'Kakamega',
    exact_location: 'Mumias Rd, Solar & Fuel Depot',
    icon: 'icon:solar-energy',
  },
  {
    business_type: 'Pharmacy & Chemists',
    shop_name: 'Dev 21 Westlands Care Chemist & Pharmacy',
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Ring Rd Westlands, Medical Suite 1',
    icon: 'icon:hardware-hammer',
  },
];

export function buildTestAccountSpecs(): TestAccountSpec[] {
  return TEST_ACCOUNT_BLUEPRINTS.map((bp, idx) => {
    const index = idx + 1;
    const padded = String(index).padStart(2, '0');
    return {
      index,
      uid: `${TEST_ACCOUNT_UID_PREFIX}${padded}`,
      username: `dev${index}`,
      label: `Development ${index}`,
      email: `dev${index}@test.maze.local`,
      role: 'vendor',
      vendor_profile: {
        business_type: bp.business_type,
        shop_name: bp.shop_name,
        county: bp.county,
        town: bp.town,
        exact_location: bp.exact_location,
        contact_info: `0700000${padded}`,
        icon: bp.icon,
        stock_display_mode: 'exact',
      },
    };
  });
}
