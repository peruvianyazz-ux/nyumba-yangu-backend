import { v2Request } from './v2Fetch.ts';
import type {
  CanonicalCatalogItem,
  CanonicalModerationQueueItem,
  CanonicalProductAlias,
  CanonicalRegulatoryClassRule,
  CanonicalSellerMapping,
  CanonicalTokenSynonym,
  CommerceListingType,
  CommerceNetworkListingInput,
  PresentedNetworkOffer,
  SellerIdentifierType,
} from '../shared/canonicalCatalog/types.ts';

export async function listCanonicalItems(params?: {
  q?: string;
  status?: string;
  limit?: number;
}): Promise<CanonicalCatalogItem[]> {
  const sp = new URLSearchParams();
  if (params?.q) sp.set('q', params.q);
  if (params?.status) sp.set('status', params.status);
  if (params?.limit) sp.set('limit', String(params.limit));
  const qs = sp.toString() ? `?${sp.toString()}` : '';
  const res = await v2Request<{ ok: boolean; items: CanonicalCatalogItem[] }>({
    method: 'GET',
    path: `/api/v2/canonical-catalog/items${qs}`,
  });
  return res.items || [];
}

export async function upsertCanonicalItem(payload: {
  id?: string;
  standard_name: string;
  gtin?: string | null;
  brand?: string | null;
  manufacturer?: string | null;
  department?: string;
  category?: string;
  unit_of_measure?: string;
  specs?: string | null;
  regulatory_class_code?: string;
  ref_price_minor?: number;
  attributes?: Record<string, string | number | boolean>;
  packaging_hierarchy?: Array<{ level_name: string; uom: string; qty_in_base: number; gtin?: string | null }>;
  images?: Array<{ url: string; alt: string; role: 'primary' | 'pack' | 'nutrition' | 'gallery' }>;
  source_provenance?: { source_system: string; source_ref?: string | null; notes?: string | null };
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
}): Promise<CanonicalCatalogItem> {
  const res = await v2Request<{ ok: boolean; item: CanonicalCatalogItem }>({
    method: 'POST',
    path: '/api/v2/canonical-catalog/items',
    body: payload,
    idempotencyPrefix: 'canon_item',
  });
  return res.item;
}

export async function resolveCanonicalProduct(params: {
  q?: string;
  gtin?: string;
  brand?: string;
  unit?: string;
}): Promise<{
  canonical_item: CanonicalCatalogItem | null;
  regulatory_class: CanonicalRegulatoryClassRule | null;
  offers: PresentedNetworkOffer[];
  normalized_token_key: string;
}> {
  const sp = new URLSearchParams();
  if (params.q) sp.set('q', params.q);
  if (params.gtin) sp.set('gtin', params.gtin);
  if (params.brand) sp.set('brand', params.brand);
  if (params.unit) sp.set('unit', params.unit);
  return v2Request({
    method: 'GET',
    path: `/api/v2/canonical-catalog/resolve?${sp.toString()}`,
  });
}

export async function listCanonicalOffers(canonicalId: string): Promise<{
  canonical_item: CanonicalCatalogItem;
  regulatory_class: CanonicalRegulatoryClassRule | null;
  offers: PresentedNetworkOffer[];
  grouped_offers: {
    direct_vendor: PresentedNetworkOffer[];
    partner: PresentedNetworkOffer[];
    affiliate: PresentedNetworkOffer[];
  };
  summary: {
    total_offers: number;
    direct_vendor_count: number;
    partner_count: number;
    affiliate_count: number;
    platform_controlled_offers_count: number;
  };
}> {
  return v2Request({
    method: 'GET',
    path: `/api/v2/canonical-catalog/offers?canonical_id=${encodeURIComponent(canonicalId)}`,
  });
}

export async function listAliases(canonicalId?: string): Promise<CanonicalProductAlias[]> {
  const qs = canonicalId ? `?canonical_id=${encodeURIComponent(canonicalId)}` : '';
  const res = await v2Request<{ ok: boolean; aliases: CanonicalProductAlias[] }>({
    method: 'GET',
    path: `/api/v2/canonical-catalog/aliases${qs}`,
  });
  return res.aliases || [];
}

export async function createCanonicalAlias(payload: {
  canonical_id: string;
  alias_text: string;
  locale?: string;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
}): Promise<CanonicalProductAlias> {
  const res = await v2Request<{ ok: boolean; alias: CanonicalProductAlias }>({
    method: 'POST',
    path: '/api/v2/canonical-catalog/aliases',
    body: payload,
    idempotencyPrefix: 'canon_alias',
  });
  return res.alias;
}

export async function listSynonyms(): Promise<CanonicalTokenSynonym[]> {
  const res = await v2Request<{ ok: boolean; synonyms: CanonicalTokenSynonym[] }>({
    method: 'GET',
    path: '/api/v2/canonical-catalog/synonyms',
  });
  return res.synonyms || [];
}

export async function upsertCanonicalSynonym(payload: {
  synonym_type: 'TOKEN' | 'PHRASE';
  source_term: string;
  target_term: string;
  locale?: string;
  notes?: string;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
}): Promise<CanonicalTokenSynonym> {
  const res = await v2Request<{ ok: boolean; synonym: CanonicalTokenSynonym }>({
    method: 'POST',
    path: '/api/v2/canonical-catalog/synonyms',
    body: payload,
    idempotencyPrefix: 'canon_syn',
  });
  return res.synonym;
}

export async function listRegulatoryClasses(): Promise<CanonicalRegulatoryClassRule[]> {
  const res = await v2Request<{ ok: boolean; regulatory_classes: CanonicalRegulatoryClassRule[] }>({
    method: 'GET',
    path: '/api/v2/canonical-catalog/regulatory-classes',
  });
  return res.regulatory_classes || [];
}

export async function listModerationQueue(
  status: 'PENDING' | 'APPROVED_LINKED' | 'PROMOTED_NEW' | 'REJECTED' | 'ALL' = 'PENDING'
): Promise<CanonicalModerationQueueItem[]> {
  const res = await v2Request<{ ok: boolean; queue: CanonicalModerationQueueItem[] }>({
    method: 'GET',
    path: `/api/v2/canonical-catalog/moderation-queue?status=${encodeURIComponent(status)}`,
  });
  return res.queue || [];
}

export async function resolveModerationQueueItem(
  queueId: string,
  payload: {
    action: 'APPROVE_LINK' | 'PROMOTE_NEW' | 'REJECT';
    canonical_id?: string;
    standard_name?: string;
    brand?: string | null;
    manufacturer?: string | null;
    unit_of_measure?: string;
    department?: string;
    regulatory_class_code?: string;
    gtin?: string | null;
    ref_price_minor?: number;
    resolution_note?: string;
    create_alias?: boolean;
  }
): Promise<{
  ok: boolean;
  queue_id: string;
  status: string;
  resolved_canonical_id: string | null;
  seller_mapping_id: string | null;
  preserved_original_description: string;
}> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/canonical-catalog/moderation-queue/${encodeURIComponent(queueId)}/resolve`,
    body: payload,
    idempotencyPrefix: 'canon_mod_res',
  });
}

export async function submitSellerMapping(payload: {
  listing_type: CommerceListingType;
  partner_code?: string;
  seller_identifier_type: SellerIdentifierType;
  seller_identifier: string;
  original_description: string;
  original_brand?: string;
  original_unit?: string;
  gtin?: string;
  category_hint?: string;
  unit_price_minor?: number;
  canonical_id?: string;
}): Promise<{
  ok: boolean;
  status: 'MAPPED' | 'QUEUED_FOR_MODERATION';
  mapping?: CanonicalSellerMapping;
  queue_item?: CanonicalModerationQueueItem;
}> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/canonical-catalog/seller-mappings',
    body: payload,
    idempotencyPrefix: 'canon_map',
  });
}

export async function upsertNetworkListing(
  payload: Omit<CommerceNetworkListingInput, 'business_id' | 'branch_id'> & {
    business_id?: string;
    branch_id?: string;
  }
): Promise<PresentedNetworkOffer> {
  const res = await v2Request<{ ok: boolean; listing: PresentedNetworkOffer }>({
    method: 'POST',
    path: '/api/v2/canonical-catalog/listings',
    body: payload,
    idempotencyPrefix: 'canon_lst',
  });
  return res.listing;
}
