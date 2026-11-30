import type {
  ActiveSessionInfo,
  AdminAccountSummary,
  ChatMessage,
  ChatThreadSummary,
  HouseholdData,
  MarketPriceEntry,
  Policies,
  PosConnectorStatus,
  SearchableUser,
  SessionInfo,
  SponsoredAd,
  SyncConflict,
  VendorListing,
  VendorProfile,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';
import { decodeZ, encodeZ } from './compress.ts';
import { stripStaticProducts, withStaticProducts } from '../shared/syncCore.ts';

export class ApiHttpError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;

  constructor(status: number, message: string, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

async function requestJson<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiHttpError(0, 'Unable to reach server — working with your cached copy.');
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiHttpError(
      response.status,
      String(data.error || 'Request failed. Please try again.'),
      typeof data.code === 'string' ? data.code : undefined,
      typeof data.retry_after === 'number' ? data.retry_after : undefined
    );
  }
  return data as T;
}

export const api = {
  ping: () => requestJson<{ ok: boolean }>('GET', '/api/ping'),

  restoreSession: () => requestJson<SessionInfo>('GET', '/api/session'),

  signIn: (username: string, password: string, remember: boolean) =>
    requestJson<SessionInfo>('POST', '/api/sign-in', {
      username,
      password,
      remember,
      web_cookie: true,
    }),

  signup: (
    username: string,
    email: string,
    password: string,
    acceptedTerms: boolean,
    role: 'consumer' | 'vendor' = 'consumer',
    vendorProfile?: VendorProfile | null
  ) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/signup', {
      username,
      email,
      password,
      accepted_terms: acceptedTerms,
      role,
      vendor_profile: vendorProfile || undefined,
    }),

  setEmail: (username: string, password: string, email: string) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/set-email', {
      username,
      password,
      email,
    }),

  resendCode: (username: string, password: string) =>
    requestJson<{ pending: boolean; email: string; cooldown?: number }>('POST', '/api/resend-code', {
      username,
      password,
    }),

  verifyEmail: (username: string, password: string, code: string, remember: boolean) =>
    requestJson<SessionInfo>('POST', '/api/verify-email', {
      username,
      password,
      code,
      remember,
      web_cookie: true,
    }),

  startPasswordReset: (identifier: string) =>
    requestJson<{ sent: boolean; username: string; email: string; cooldown?: number }>(
      'POST',
      '/api/forgot-password/start',
      { identifier }
    ),

  confirmPasswordReset: (identifier: string, code: string, newPassword: string) =>
    requestJson<{ ok: boolean; username: string }>('POST', '/api/forgot-password/confirm', {
      identifier,
      code,
      new_password: newPassword,
    }),

  changePassword: (token: string | null, currentPassword: string, newPassword: string) =>
    requestJson<{ ok: boolean; token: string }>(
      'POST',
      '/api/change-password',
      { current_password: currentPassword, new_password: newPassword, web_cookie: true },
      token
    ),

  renameUsername: (token: string | null, newUsername: string) =>
    requestJson<{ username: string }>('POST', '/api/username', { new_username: newUsername }, token),

  updateProfileSettings: (
    token: string | null,
    payload: {
      msg_visible?: boolean;
      vendor_profile?: VendorProfile | null;
      enable_vendor?: boolean;
    }
  ) =>
    requestJson<{
      msg_visible: boolean;
      role: 'consumer' | 'vendor' | 'admin';
      vendor_profile: VendorProfile | null;
    }>('POST', '/api/profile/settings', payload, token),

  listSessions: (token: string | null) =>
    requestJson<{ sessions: ActiveSessionInfo[] }>('GET', '/api/sessions', undefined, token),

  revokeSession: (token: string | null, id: string) =>
    requestJson<{ ok: boolean; sessions: ActiveSessionInfo[] }>(
      'POST',
      '/api/sessions/revoke',
      { id },
      token
    ),

  deleteAccount: (token: string | null, password: string) =>
    requestJson<{ ok: boolean }>('POST', '/api/account/delete', { password }, token),

  signOut: (token: string | null) =>
    requestJson<{ ok: boolean }>('POST', '/api/sign-out', {}, token),

  sync: async (
    token: string | null,
    changes: unknown[],
    rev: number | null,
    policiesUpdated: string
  ): Promise<{
    changed: boolean;
    rev: number;
    data?: HouseholdData;
    policies?: Policies;
    conflicts: SyncConflict[];
  }> => {
    const payload: Record<string, unknown> = {
      compressed: true,
      rev,
      policies_updated: policiesUpdated,
    };
    if (changes.length > 0) {
      payload.changes_z = encodeZ(changes);
    } else {
      payload.changes = [];
    }
    const raw = await requestJson<Record<string, unknown>>('POST', '/api/sync', payload, token);
    const policies =
      typeof raw.policies_z === 'string'
        ? decodeZ<Policies>(raw.policies_z)
        : (raw.policies as Policies | undefined);

    if (raw.changed === false) {
      return {
        changed: false,
        rev: Number(raw.rev ?? rev ?? 0),
        policies,
        conflicts: [],
      };
    }

    const decodedData =
      typeof raw.data_z === 'string'
        ? decodeZ<Partial<HouseholdData>>(raw.data_z)
        : (raw.data as Partial<HouseholdData>);

    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      data: withStaticProducts(decodedData),
      policies,
      conflicts: Array.isArray(raw.conflicts) ? (raw.conflicts as SyncConflict[]) : [],
    };
  },

  fetchMarket: async (
    token: string | null,
    rev: number | null
  ): Promise<{
    changed: boolean;
    rev: number;
    prices?: MarketPriceEntry[];
    ads?: SponsoredAd[];
  }> => {
    const raw = await requestJson<Record<string, unknown>>(
      'POST',
      '/api/market/prices',
      { action: 'fetch', rev, compressed: true },
      token
    );
    if (raw.changed === false) {
      return { changed: false, rev: Number(raw.rev ?? rev ?? 0) };
    }
    const prices =
      typeof raw.prices_z === 'string'
        ? (decodeZ<{ entries: MarketPriceEntry[] }>(raw.prices_z).entries || [])
        : ((raw.prices as MarketPriceEntry[]) || []);
    const ads =
      typeof raw.ads_z === 'string'
        ? (decodeZ<{ ads: SponsoredAd[] }>(raw.ads_z).ads || [])
        : ((raw.ads as SponsoredAd[]) || []);
    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      prices,
      ads,
    };
  },

  fetchVendorMarket: async (
    token: string | null,
    rev: number | null
  ): Promise<{
    changed: boolean;
    rev: number;
    listings?: VendorListing[];
  }> => {
    const qs = new URLSearchParams({ compressed: '1' });
    if (typeof rev === 'number') qs.set('rev', String(rev));
    const raw = await requestJson<Record<string, unknown>>(
      'GET',
      `/api/market/vendors?${qs.toString()}`,
      undefined,
      token
    );
    if (raw.changed === false) {
      return { changed: false, rev: Number(raw.rev ?? rev ?? 0) };
    }
    const listings =
      typeof raw.vendors_z === 'string'
        ? (decodeZ<{ listings: VendorListing[] }>(raw.vendors_z).listings || [])
        : ((raw.listings as VendorListing[]) || []);
    return {
      changed: true,
      rev: Number(raw.rev ?? 0),
      listings,
    };
  },

  shareMarketPrice: (
    token: string | null,
    payload: {
      product: string;
      brand?: string;
      qty: number;
      unit: string;
      store: string;
      price: number;
      anonymous: boolean;
      date?: string;
      entry_type?: 'purchase' | 'subscription';
    }
  ) =>
    requestJson<{ ok: boolean; entry: MarketPriceEntry; rev: number }>(
      'POST',
      '/api/market/prices',
      payload,
      token
    ),

  deleteMarketPrice: (token: string | null, id: string, reason?: string) =>
    requestJson<{ ok: boolean; deleted: string; rev: number }>(
      'POST',
      '/api/market/prices/delete',
      { id, reason },
      token
    ),

  searchMessageUsers: (token: string | null, q: string) =>
    requestJson<{ users: SearchableUser[] }>(
      'GET',
      `/api/messages/search?q=${encodeURIComponent(q)}`,
      undefined,
      token
    ),

  sendMessages: (
    token: string | null,
    messages: Array<{ id: string; body: string; created: string }>,
    thread?: string | null
  ) =>
    requestJson<{ stored: string[]; thread_id: string }>(
      'POST',
      '/api/messages/send',
      thread ? { messages, thread } : { messages },
      token
    ),

  getThread: (token: string | null, thread?: string | null) =>
    requestJson<{ uid: string; thread_id: string; username: string; messages: ChatMessage[] }>(
      'POST',
      '/api/messages/thread',
      thread ? { thread } : {},
      token
    ),

  markChatRead: (token: string | null, thread?: string | null) =>
    requestJson<{ read: number }>('POST', '/api/messages/read', thread ? { thread } : {}, token),

  listThreads: (token: string | null) =>
    requestJson<{ threads: ChatThreadSummary[] }>('POST', '/api/messages/threads', {}, token),

  getChatMark: (token: string | null) =>
    requestJson<{ mark: string }>('POST', '/api/messages/mark', {}, token),

  // Business / Vendor APIs
  getBusinessState: (token: string | null) =>
    requestJson<{
      profile: VendorProfile | null;
      msg_visible: boolean;
      skus: VendorSku[];
      restocks: VendorRestockPurchase[];
      sales: VendorSale[];
      ads: SponsoredAd[];
      pos: PosConnectorStatus;
    }>('GET', '/api/business/state', undefined, token),

  bulkSaveSkus: (token: string | null, upserts: Partial<VendorSku>[], deleteIds: string[] = []) =>
    requestJson<{ skus: VendorSku[]; vendor_rev: number }>(
      'POST',
      '/api/business/skus/bulk',
      { upserts, delete_ids: deleteIds },
      token
    ),

  recordVendorRestocks: (
    token: string | null,
    items: Array<{
      sku_id?: string;
      item_name: string;
      brand?: string;
      supplier: string;
      category: string;
      unit?: string;
      qty: number;
      unit_cost: number;
      sell_price?: number;
      note?: string;
    }>,
    date?: string
  ) =>
    requestJson<{ skus: VendorSku[]; restocks: VendorRestockPurchase[] }>(
      'POST',
      '/api/business/restocks',
      { items, date },
      token
    ),

  recordVendorSales: (
    token: string | null,
    items: Array<{
      sku_id: string;
      qty: number;
      unit_price?: number;
      note?: string;
    }>,
    date?: string
  ) =>
    requestJson<{ skus: VendorSku[]; sales: VendorSale[] }>(
      'POST',
      '/api/business/sales',
      { items, date },
      token
    ),

  submitVendorAd: (
    token: string | null,
    payload: {
      title: string;
      description: string;
      sponsor?: string;
      link_url?: string;
      image_url?: string;
    }
  ) =>
    requestJson<{ ad: SponsoredAd; rev: number }>('POST', '/api/business/ads', payload, token),

  getPosStatus: (token: string | null) =>
    requestJson<{ pos: PosConnectorStatus }>('GET', '/api/business/pos/status', undefined, token),

  generatePosKey: (token: string | null) =>
    requestJson<{ api_key: string; pos: PosConnectorStatus }>(
      'POST',
      '/api/business/pos/key',
      {},
      token
    ),

  syncPosWithKey: (
    posApiKey: string,
    events: Array<{
      event_id: string;
      type: 'sale' | 'restock' | 'price_update';
      sku_code: string;
      qty?: number;
      unit_price?: number;
      unit_cost?: number;
      date?: string;
    }>
  ) =>
    requestJson<{
      ok: boolean;
      applied: number;
      duplicate: number;
      unmatched: number;
      events: PosConnectorStatus['events'];
    }>('POST', '/api/business/pos/sync', { events }, null, { 'x-store-key': posApiKey }),

  // Admin API (strict username + email directory ONLY; zero private inspection)
  adminAccounts: (token: string | null) =>
    requestJson<{ accounts: AdminAccountSummary[] }>('POST', '/api/admin/accounts', {}, token),

  adminListAds: (token: string | null) =>
    requestJson<{ ads: SponsoredAd[] }>('POST', '/api/admin/ads', { action: 'list' }, token),

  adminSaveAd: (token: string | null, ad: Record<string, unknown>) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'save', ad },
      token
    ),

  adminToggleAd: (token: string | null, id: string) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'toggle', id },
      token
    ),

  adminDeleteAd: (token: string | null, id: string) =>
    requestJson<{ ads: SponsoredAd[]; rev: number }>(
      'POST',
      '/api/admin/ads',
      { action: 'delete', id },
      token
    ),

  getPolicies: () => requestJson<{ policies: Policies }>('GET', '/api/policies'),

  getReleases: () => requestJson<ReleasesInfo>('GET', '/api/releases'),

  adminSavePolicies: (token: string | null, policies: Partial<Policies>) =>
    requestJson<{ policies: Policies }>(
      'POST',
      '/api/admin/policies',
      { action: 'save', policies },
      token
    ),
};

export interface ReleaseAssetInfo {
  tag: string;
  name: string;
  size: number;
  url: string;
  published_at: string;
}

export interface ReleasesInfo {
  latestTag: string;
  portalUrl: string;
  githubReleasesUrl: string;
  android: ReleaseAssetInfo | null;
  windowsExe: ReleaseAssetInfo | null;
  windowsZip: ReleaseAssetInfo | null;
}

export { stripStaticProducts };
