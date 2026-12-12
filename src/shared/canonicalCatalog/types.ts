export type CommerceListingType = 'direct_vendor' | 'partner' | 'affiliate';

export type StockControlMode =
  | 'SELLER_POS_CONTROLLED'
  | 'PARTNER_EXTERNAL_UNCONTROLLED'
  | 'AFFILIATE_REFERRAL_NO_INVENTORY';

export type SellerIdentifierType =
  | 'SKU_CODE'
  | 'SKU_ID'
  | 'BARCODE_GTIN'
  | 'PARTNER_ITEM_ID'
  | 'AFFILIATE_OFFER_ID';

export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';

export interface CanonicalPackagingLevel {
  level_name: string;
  uom: string;
  qty_in_base: number;
  gtin?: string | null;
  weight_grams?: number | null;
}

export interface CanonicalImageAsset {
  url: string;
  alt: string;
  role: 'primary' | 'pack' | 'nutrition' | 'gallery';
  media_id?: string | null;
  source?: string | null;
}

export interface CanonicalSourceProvenance {
  source_system: string;
  source_ref?: string | null;
  imported_at?: string | null;
  verified_by?: string | null;
  confidence_bps: number;
  notes?: string | null;
}

export interface CanonicalCatalogItem {
  id: string;
  name: string;
  standard_name: string;
  canonical_key: string;
  gtin: string | null;
  barcode: string | null;
  brand: string | null;
  manufacturer: string | null;
  department: string;
  category: string;
  unit: string;
  unit_of_measure: string;
  specs: string | null;
  attributes: Record<string, string | number | boolean>;
  packaging_hierarchy: CanonicalPackagingLevel[];
  regulatory_class_code: string;
  images: CanonicalImageAsset[];
  source_provenance: CanonicalSourceProvenance;
  ref_price_minor: number;
  store_hint?: string | null;
  county?: string | null;
  verification_status: VerificationStatus;
  status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  created_at?: string | null;
  updated_at?: string | null;
}

export interface CanonicalRegulatoryClassRule {
  id: string;
  class_code: string;
  authority_code: string;
  name: string;
  requires_license: number;
  requires_batch_expiry: number;
  restricted_channel_only: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes: string | null;
}

export interface CanonicalTokenSynonym {
  id: string;
  synonym_type: 'TOKEN' | 'PHRASE';
  source_term: string;
  target_term: string;
  locale: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: VerificationStatus;
  active: number;
  notes?: string | null;
}

export interface CanonicalProductAlias {
  id: string;
  canonical_id: string;
  alias_text: string;
  normalized_alias_text: string;
  normalized_token_key: string;
  locale: string;
  source_kind: 'CURATED' | 'MODERATION_APPROVED' | 'VENDOR_IMPORT' | 'PARTNER_FEED';
  active: number;
  verification_status: VerificationStatus;
  created_at?: string;
}

export interface CanonicalSellerMapping {
  id: string;
  business_id: string;
  branch_id: string;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier_type: SellerIdentifierType;
  seller_identifier: string;
  canonical_id: string;
  original_description: string;
  original_brand: string | null;
  original_unit: string | null;
  original_gtin: string | null;
  original_specs: string | null;
  normalized_token_key: string | null;
  mapping_status: 'ACTIVE' | 'PENDING_REVIEW' | 'SUPERSEDED' | 'REJECTED';
  match_method:
    | 'EXACT_GTIN'
    | 'EXACT_ALIAS'
    | 'SYNONYM_TOKEN'
    | 'MODERATOR_APPROVED'
    | 'PROMOTED_NEW'
    | 'MANUAL';
  confidence_bps: number;
  source_provenance: CanonicalSourceProvenance;
  created_at: string;
  updated_at: string;
}

export interface ModerationSuggestedMatch {
  canonical_id: string;
  standard_name: string;
  brand: string | null;
  manufacturer: string | null;
  gtin: string | null;
  unit_of_measure: string;
  score_bps: number;
  match_reasons: string[];
}

export interface CanonicalModerationQueueItem {
  id: string;
  business_id: string;
  branch_id: string;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier_type: SellerIdentifierType;
  seller_identifier: string;
  original_description: string;
  original_brand: string | null;
  original_unit: string | null;
  extracted_gtin: string | null;
  category_hint: string | null;
  unit_price_minor: number;
  normalized_token_key: string | null;
  suggested_matches: ModerationSuggestedMatch[];
  top_candidate_canonical_id: string | null;
  top_candidate_score_bps: number;
  status: 'PENDING' | 'APPROVED_LINKED' | 'PROMOTED_NEW' | 'REJECTED';
  resolved_canonical_id: string | null;
  resolution_note: string | null;
  create_alias_on_approve: boolean;
  submitted_by: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CommerceNetworkListingInput {
  id?: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  seller_mapping_id?: string | null;
  listing_type: CommerceListingType;
  partner_code?: string | null;
  seller_identifier: string;
  seller_description: string;
  shop_name: string;
  county?: string | null;
  town?: string | null;
  currency?: string;
  price_minor: number;
  promo_price_minor?: number | null;
  reported_available_qty?: number | null;
  external_offer_url?: string | null;
  attributes?: Record<string, string | number | boolean>;
}

export interface PresentedNetworkOffer {
  id: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  seller_mapping_id: string | null;
  listing_type: CommerceListingType;
  partner_code: string | null;
  seller_identifier: string;
  seller_description: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  currency: string;
  price_minor: number;
  promo_price_minor: number | null;
  platform_controlled_stock: boolean;
  stock_control_mode: StockControlMode;
  can_reserve_platform_stock: boolean;
  can_checkout_on_platform: boolean;
  reported_available_qty: number | null;
  stock_disclosure_label: string;
  disclosure_text: string;
  external_offer_url: string | null;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  updated_at: string;
}
