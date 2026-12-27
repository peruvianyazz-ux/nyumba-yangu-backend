export interface TaxonomyCategory {
  id: string;
  parent_id: string | null;
  name: string;
  sort: number;
  item_type: string | null;
  regulatory_group: string | null;
  aliases: string[];
}

export interface TaxonomyCategoriesResponse {
  published: boolean;
  version?: string;
  vertical_id: string;
  categories: TaxonomyCategory[];
}

export interface AdminTaxonomyState {
  version: string;
  published: boolean;
  published_at: string | null;
  matches_app: boolean | null;
  category_count: number;
}

export interface ProductCategory {
  sku_id: string;
  category_id: string;
  name: string;
  department_id: string;
  department: string;
}

export interface BusinessBrand {
  id: string;
  name: string;
  status: 'TEMPORARY' | 'PENDING' | 'VERIFIED' | 'REJECTED';
}

export interface BrandList {
  brands: BusinessBrand[];
  assignments: Array<{ sku_id: string; brand_id: string }>;
}

export interface BrandRequest {
  request_id: string;
  proposed_name: string;
  created_at: string;
}

export interface ProductFieldData {
  fields: import('./productFields.ts').ProductField[];
  values: Array<{ sku_id: string; field_id: string; value: string }>;
}
export interface StoreAisleCategory {
  category_id: string;
  name: string;
}

export interface StoreAisle {
  aisle_id: string;
  name: string;
  code: string | null;
  description: string | null;
  sort_order: number;
  categories: StoreAisleCategory[];
}
