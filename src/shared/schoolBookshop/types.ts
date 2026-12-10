export type AcademicLevel =
  | 'ECDE_PP1_PP2'
  | 'LOWER_PRIMARY_G1_G3'
  | 'UPPER_PRIMARY_G4_G6'
  | 'JUNIOR_SCHOOL_G7_G9'
  | 'SENIOR_SCHOOL_G10_G12'
  | 'KCSE_SECONDARY'
  | 'TERTIARY_COLLEGE'
  | 'GENERAL_REFERENCE';

export type TermDemandMarker = 'TERM_1' | 'TERM_2' | 'TERM_3' | 'ALL_YEAR' | 'NONE';

export type EditionObsolescenceStatus = 'CURRENT' | 'SUPERSEDED' | 'OBSOLETE';

export type StationeryCategory =
  | 'EXERCISE_BOOKS'
  | 'WRITING_INSTRUMENTS'
  | 'GEOMETRY_MATH'
  | 'LAB_ART'
  | 'BAGS_LUNCHBOXES'
  | 'OFFICE_PAPER'
  | 'OTHER';

export type ConsignmentBatchStatus = 'OPEN' | 'PARTIALLY_SETTLED' | 'SETTLED' | 'CLOSED_RETURNED';

export type SchoolOrderStatus =
  | 'QUOTATION'
  | 'DEPOSIT_PAID'
  | 'CONFIRMED'
  | 'PARTIAL_DISPATCH'
  | 'FULFILLED'
  | 'CANCELLED';

export type BookshopPaymentMethod = 'cash' | 'mpesa' | 'bank' | 'credit';

export type BookshopPolicyRuleKey =
  | 'STATIONERY_TAX_RATE_BPS'
  | 'TEXTBOOK_TAX_RATE_BPS'
  | 'CONSIGNMENT_DEFAULT_FEE_BPS'
  | 'SCHOOL_ORDER_MIN_DEPOSIT_BPS'
  | 'TERM_1_PEAK_START_MMDD'
  | 'TERM_2_PEAK_START_MMDD'
  | 'TERM_3_PEAK_START_MMDD'
  | 'OBSOLESCENCE_WRITEDOWN_BPS';

export interface BookshopPolicyRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  rule_key: BookshopPolicyRuleKey;
  value_int: number;
  unit: string;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BookshopImportBatchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  filename: string;
  file_format: 'CSV' | 'TSV' | 'JSON';
  total_rows: number;
  imported_rows: number;
  skipped_rows: number;
  notes: string | null;
  idempotency_key: string;
  imported_by: string | null;
  created_at: string;
}

export interface IsbnCatalogueRecord {
  id: string;
  business_id: string;
  branch_id: string;
  isbn_13: string;
  isbn_10: string | null;
  sku_id: string | null;
  title: string;
  publisher: string;
  author: string;
  edition: string;
  publication_year: number | null;
  academic_level: AcademicLevel;
  cbc_grade: string;
  subject: string;
  curriculum: string;
  unit_cost_minor: number;
  sell_price_minor: number;
  stock_qty: number;
  reorder_level: number;
  is_consignment: boolean;
  term_demand_marker: TermDemandMarker;
  term_demand_multiplier_bps: number;
  obsolescence_status: EditionObsolescenceStatus;
  superseded_by_isbn: string | null;
  obsolescence_reason: string | null;
  obsolete_since_date: string | null;
  import_batch_id: string | null;
  source_origin: 'IMPORT_FILE' | 'MANUAL';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseCatalogueItemRecord {
  id: string;
  business_id: string;
  catalogue_id: string;
  item_kind: 'ISBN_BOOK' | 'STATIONERY';
  isbn_entry_id: string | null;
  stationery_item_id: string | null;
  item_label: string;
  isbn_13: string | null;
  subject: string | null;
  qty_per_student: number;
  is_mandatory: boolean;
  unit_price_minor: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CourseCatalogueRecord {
  id: string;
  business_id: string;
  branch_id: string;
  catalogue_code: string;
  title: string;
  school_name: string | null;
  academic_level: AcademicLevel;
  class_or_course_name: string;
  term_label: string;
  academic_year: string;
  student_headcount_est: number;
  notes: string | null;
  active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  items?: CourseCatalogueItemRecord[];
}

export interface StationeryItemRecord {
  id: string;
  business_id: string;
  branch_id: string;
  item_code: string;
  sku_id: string | null;
  name: string;
  category: StationeryCategory;
  brand: string | null;
  unit: string;
  pack_size: number;
  stock_qty: number;
  reorder_level: number;
  unit_cost_minor: number;
  sell_price_minor: number;
  term_demand_marker: TermDemandMarker;
  term_demand_multiplier_bps: number;
  tax_category: 'STANDARD' | 'EXEMPT';
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsignmentBatchRecord {
  id: string;
  business_id: string;
  branch_id: string;
  batch_no: string;
  publisher_name: string;
  publisher_supplier_id: string | null;
  publisher_contact: string | null;
  isbn_entry_id: string | null;
  isbn_13: string;
  book_title: string;
  received_date: string;
  return_deadline_date: string | null;
  qty_received: number;
  qty_sold: number;
  qty_returned: number;
  qty_settled: number;
  publisher_unit_cost_minor: number;
  retail_unit_price_minor: number;
  commission_bps: number;
  status: ConsignmentBatchStatus;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsignmentEventRecord {
  id: string;
  business_id: string;
  branch_id: string;
  batch_id: string;
  event_type: 'SALE' | 'RETURN';
  event_date: string;
  qty: number;
  sale_revenue_minor: number;
  publisher_payable_minor: number;
  payment_method: BookshopPaymentMethod | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface ConsignmentSettlementRecord {
  id: string;
  business_id: string;
  branch_id: string;
  settlement_no: string;
  publisher_name: string;
  batch_id: string;
  settlement_date: string;
  qty_settled: number;
  gross_publisher_amount_minor: number;
  payment_method: BookshopPaymentMethod;
  payment_reference: string | null;
  journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
}

export interface SchoolOrderLineRecord {
  id: string;
  business_id: string;
  order_id: string;
  line_no: number;
  item_kind: 'ISBN_BOOK' | 'STATIONERY';
  isbn_entry_id: string | null;
  stationery_item_id: string | null;
  isbn_13: string | null;
  description: string;
  qty_ordered: number;
  qty_delivered: number;
  unit_price_minor: number;
  unit_cost_minor: number;
  tax_rate_bps: number;
  line_tax_minor: number;
  line_total_minor: number;
  is_consignment: boolean;
  consignment_batch_id: string | null;
}

export interface SchoolOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  order_no: string;
  school_name: string;
  contact_person: string | null;
  contact_phone: string | null;
  school_kra_pin: string | null;
  catalogue_id: string | null;
  academic_term: string;
  academic_year: string;
  status: SchoolOrderStatus;
  quote_date: string;
  valid_until_date: string | null;
  expected_delivery_date: string | null;
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  quoted_total_minor: number;
  deposit_paid_minor: number;
  balance_due_minor: number;
  payment_method: BookshopPaymentMethod;
  deposit_journal_id: string | null;
  fulfillment_journal_id: string | null;
  notes: string | null;
  idempotency_key: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  lines?: SchoolOrderLineRecord[];
}

export interface ParsedIsbnImportRow {
  row_number: number;
  isbn_13: string;
  isbn_10: string | null;
  title: string;
  publisher: string;
  author: string;
  edition: string;
  publication_year: number | null;
  academic_level: AcademicLevel;
  cbc_grade: string;
  subject: string;
  curriculum: string;
  unit_cost_minor: number;
  sell_price_minor: number;
  stock_qty: number;
  reorder_level: number;
  is_consignment: boolean;
  term_demand_marker: TermDemandMarker;
  term_demand_multiplier_bps: number;
  obsolescence_status: EditionObsolescenceStatus;
  superseded_by_isbn: string | null;
  obsolescence_reason: string | null;
}

export interface IsbnImportParseError {
  row_number: number;
  raw_isbn: string;
  reason: string;
}

export interface IsbnImportParseResult {
  file_format: 'CSV' | 'TSV' | 'JSON';
  total_rows: number;
  valid_rows: ParsedIsbnImportRow[];
  errors: IsbnImportParseError[];
}

export interface TermDemandBreakdownRow {
  term_marker: TermDemandMarker;
  isbn_count: number;
  stationery_count: number;
  total_stock_units: number;
  projected_peak_units: number;
  low_stock_count: number;
  stock_value_minor: number;
}

export interface BookshopReport {
  as_of_date: string;
  isbn_summary: {
    total_titles: number;
    current_titles: number;
    superseded_titles: number;
    obsolete_titles: number;
    obsolete_stock_value_minor: number;
    total_copies_on_hand: number;
    low_stock_titles: number;
    consignment_titles: number;
  };
  stationery_summary: {
    total_items: number;
    total_units: number;
    low_stock_items: number;
    inventory_value_minor: number;
    retail_value_minor: number;
  };
  consignment_summary: {
    active_batches: number;
    units_on_hand: number;
    units_sold_unsettled: number;
    publisher_payable_due_minor: number;
    total_settled_minor: number;
  };
  school_orders_summary: {
    open_quotations_count: number;
    confirmed_or_partial_count: number;
    fulfilled_count: number;
    open_pipeline_minor: number;
    deposits_held_minor: number;
    balance_receivable_minor: number;
  };
  term_demand_breakdown: TermDemandBreakdownRow[];
}
