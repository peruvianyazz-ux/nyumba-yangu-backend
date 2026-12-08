import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type {
  ErpCurrencyCode,
  JournalEntryRecord,
  JournalLineInput,
  VendorSku,
} from '../types.ts';

export type StockDimension = 'UNIT' | 'WEIGHT' | 'LENGTH' | 'AREA' | 'VOLUME';
export type VariantAxis = 'size' | 'colour' | 'style' | 'season';
export type PickingPolicy = 'NONE' | 'FIFO' | 'FEFO';
export type RentalRateUnit = 'hour' | 'day' | 'week' | 'month';
export type BatchStatus = 'ACTIVE' | 'QUARANTINED' | 'EXPIRED' | 'EXHAUSTED';
export type SerialUnitStatus =
  | 'IN_STOCK'
  | 'RESERVED'
  | 'SOLD'
  | 'RENTED_OUT'
  | 'MAINTENANCE'
  | 'RETURNED'
  | 'WRITTEN_OFF';
export type RentalContractStatus = 'ACTIVE' | 'RETURNED' | 'OVERDUE' | 'CANCELLED';
export type VerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type ShelfLifeHealth = 'FRESH' | 'NEAR_EXPIRY' | 'EXPIRED' | 'NO_EXPIRY';

export interface ItemCapabilities {
  unit_stock: boolean;
  weight_stock: boolean;
  length_stock: boolean;
  area_stock: boolean;
  volume_stock: boolean;
  unit_conversions: boolean;
  variant_matrix: boolean;
  variant_axes: readonly VariantAxis[];
  serial_imei_tracking: boolean;
  batch_lot_expiry: boolean;
  fefo_picking: boolean;
  perishable_shelf_life: boolean;
  packaging_hierarchy: boolean;
  rental_serialised_assets: boolean;
}

export const ALL_ITEM_DIMENSIONS: readonly StockDimension[] = [
  'UNIT',
  'WEIGHT',
  'LENGTH',
  'AREA',
  'VOLUME',
];

export const DEFAULT_BASE_UNIT_BY_DIMENSION: Record<StockDimension, string> = {
  UNIT: 'piece',
  WEIGHT: 'kg',
  LENGTH: 'metre',
  AREA: 'sqm',
  VOLUME: 'litre',
};

export interface StandardUnitDefinition {
  code: string;
  label: string;
  dimension: StockDimension;
  default_to_base_factor: number;
}

export const STANDARD_MEASUREMENT_UNITS: readonly StandardUnitDefinition[] = [
  { code: 'piece', label: 'Piece (pc)', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'unit(s)', label: 'Unit(s)', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'pair', label: 'Pair', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'pack', label: 'Pack', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'strip', label: 'Strip', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'tablet', label: 'Tablet', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'dozen', label: 'Dozen (12)', dimension: 'UNIT', default_to_base_factor: 12 },
  { code: 'box', label: 'Box', dimension: 'UNIT', default_to_base_factor: 10 },
  { code: 'carton', label: 'Carton', dimension: 'UNIT', default_to_base_factor: 24 },
  { code: 'crate', label: 'Crate', dimension: 'UNIT', default_to_base_factor: 24 },
  { code: 'tray', label: 'Tray (30)', dimension: 'UNIT', default_to_base_factor: 30 },
  { code: 'bale', label: 'Bale', dimension: 'UNIT', default_to_base_factor: 12 },
  { code: 'pallet', label: 'Pallet', dimension: 'UNIT', default_to_base_factor: 100 },
  { code: 'set', label: 'Set', dimension: 'UNIT', default_to_base_factor: 1 },
  { code: 'kg', label: 'Kilogram (kg)', dimension: 'WEIGHT', default_to_base_factor: 1 },
  { code: 'g', label: 'Gram (g)', dimension: 'WEIGHT', default_to_base_factor: 0.001 },
  { code: 'tonne', label: 'Metric Tonne (t)', dimension: 'WEIGHT', default_to_base_factor: 1000 },
  { code: 'bag', label: 'Bag (50 kg)', dimension: 'WEIGHT', default_to_base_factor: 50 },
  { code: 'sack', label: 'Sack (90 kg)', dimension: 'WEIGHT', default_to_base_factor: 90 },
  { code: 'cylinder', label: 'Cylinder (13 kg)', dimension: 'WEIGHT', default_to_base_factor: 13 },
  { code: 'metre', label: 'Metre (m)', dimension: 'LENGTH', default_to_base_factor: 1 },
  { code: 'cm', label: 'Centimetre (cm)', dimension: 'LENGTH', default_to_base_factor: 0.01 },
  { code: 'ft', label: 'Foot (ft)', dimension: 'LENGTH', default_to_base_factor: 0.3048 },
  { code: 'length', label: 'Standard Length (6m)', dimension: 'LENGTH', default_to_base_factor: 6 },
  { code: 'roll', label: 'Roll (50m)', dimension: 'LENGTH', default_to_base_factor: 50 },
  { code: 'sqm', label: 'Square Metre (m²)', dimension: 'AREA', default_to_base_factor: 1 },
  { code: 'sqft', label: 'Square Foot (sq ft)', dimension: 'AREA', default_to_base_factor: 0.0929 },
  { code: 'sheet', label: 'Sheet', dimension: 'AREA', default_to_base_factor: 1 },
  { code: 'slab', label: 'Slab', dimension: 'AREA', default_to_base_factor: 1 },
  { code: 'acre', label: 'Acre', dimension: 'AREA', default_to_base_factor: 4046.86 },
  { code: 'litre', label: 'Litre (L)', dimension: 'VOLUME', default_to_base_factor: 1 },
  { code: 'L', label: 'Litre (L)', dimension: 'VOLUME', default_to_base_factor: 1 },
  { code: 'ml', label: 'Millilitre (ml)', dimension: 'VOLUME', default_to_base_factor: 0.001 },
  { code: 'drum', label: 'Drum (200 L)', dimension: 'VOLUME', default_to_base_factor: 200 },
  { code: 'm3', label: 'Cubic Metre (m³)', dimension: 'VOLUME', default_to_base_factor: 1000 },
];

export const MAX_VARIANTS_PER_SKU = 200;

export interface ItemModelPolicyRecord {
  id: string;
  business_id: string;
  branch_id: string;
  vertical_id: string;
  policy_code: string;
  policy_value_text: string | null;
  policy_value_int: number | null;
  effective_from: string;
  effective_to?: string | null;
  verification_status: VerificationStatus;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ItemModelProfile {
  business_id: string;
  sku_id: string;
  stock_dimension: StockDimension;
  base_unit: string;
  allow_fractional_qty: boolean;
  shelf_life_days: number | null;
  min_sell_remaining_days: number;
  picking_policy: PickingPolicy;
  track_variants: boolean;
  track_serials: boolean;
  track_batches: boolean;
  is_rental_asset: boolean;
  rental_rate_unit: RentalRateUnit;
  rental_rate_minor: number;
  rental_deposit_minor: number;
  packaging_json?: string | null;
  notes?: string | null;
  verification_status: VerificationStatus;
  created_at?: string;
  updated_at?: string;
}

export interface ItemUnitConversion {
  id: string;
  business_id: string;
  sku_id: string;
  unit_code: string;
  unit_label: string;
  parent_unit_code?: string | null;
  units_per_parent: number;
  to_base_factor: number;
  hierarchy_level: number;
  barcode?: string | null;
  sell_price_minor?: number | null;
  cost_price_minor?: number | null;
  is_default_pos: boolean;
  is_purchase_default: boolean;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface PackagingHierarchyNode {
  unit_code: string;
  unit_label: string;
  parent_unit_code: string | null;
  units_per_parent: number;
  to_base_factor: number;
  hierarchy_level: number;
  sell_price_minor: number | null;
  cost_price_minor: number | null;
  barcode: string | null;
  is_default_pos: boolean;
}

export interface ItemVariantRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_code: string;
  barcode?: string | null;
  size?: string | null;
  colour?: string | null;
  style?: string | null;
  season?: string | null;
  price_override_minor?: number | null;
  cost_override_minor?: number | null;
  stock_qty: number;
  reorder_level: number;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface ItemVariantMatrixInput {
  sizes?: string[];
  colours?: string[];
  styles?: string[];
  seasons?: string[];
  default_price_override_minor?: number | null;
  default_cost_override_minor?: number | null;
  default_stock_qty?: number;
  default_reorder_level?: number;
}

export interface ItemBatchLotRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  variant_id?: string | null;
  batch_no: string;
  lot_code?: string | null;
  mfg_date?: string | null;
  expiry_date?: string | null;
  shelf_life_days?: number | null;
  received_date: string;
  qty_on_hand: number;
  qty_reserved: number;
  unit_cost_minor: number;
  status: BatchStatus;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface FefoAllocationLine {
  batch_id: string;
  batch_no: string;
  lot_code: string | null;
  expiry_date: string | null;
  qty_allocated: number;
  unit_cost_minor: number;
  health: ShelfLifeHealth;
}

export interface FefoAllocationResult {
  requested_qty: number;
  allocated_qty: number;
  shortfall_qty: number;
  skipped_expired_qty: number;
  weighted_unit_cost_minor: number;
  allocations: FefoAllocationLine[];
  warnings: string[];
}

export interface ItemSerialUnitRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  variant_id?: string | null;
  batch_id?: string | null;
  serial_no: string;
  imei_1?: string | null;
  imei_2?: string | null;
  asset_tag?: string | null;
  condition_grade?: string | null;
  warranty_months?: number | null;
  status: SerialUnitStatus;
  sale_id?: string | null;
  rental_contract_id?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ItemRentalContractRecord {
  id: string;
  business_id: string;
  branch_id: string;
  sku_id: string;
  variant_id?: string | null;
  serial_unit_id?: string | null;
  customer_name: string;
  customer_phone?: string | null;
  start_at: string;
  due_at: string;
  returned_at?: string | null;
  rate_unit: RentalRateUnit;
  rate_minor: number;
  deposit_minor: number;
  periods_billed: number;
  total_charge_minor: number;
  damage_fee_minor: number;
  deposit_refund_minor: number;
  payment_method: string;
  status: RentalContractStatus;
  journal_id?: string | null;
  return_journal_id?: string | null;
  notes?: string | null;
  idempotency_key?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ItemModelBundle {
  profile: ItemModelProfile | null;
  conversions: ItemUnitConversion[];
  variants: ItemVariantRecord[];
  batches: ItemBatchLotRecord[];
  serials: ItemSerialUnitRecord[];
  rentals?: ItemRentalContractRecord[];
}

export interface PosCartLineResolutionInput {
  sku?: VendorSku | null;
  bundle?: ItemModelBundle | null;
  capabilities?: ItemCapabilities | null;
  variant_id?: string | null;
  sell_unit?: string | null;
  serial_no?: string | null;
  batch_no?: string | null;
  qty: number;
  unit_price_override_kes?: number | null;
  as_of_date?: string;
  use_promo_price?: boolean;
}

export interface PosCartLineResolution {
  sku_id: string;
  sell_unit: string;
  base_unit: string;
  conversion_factor: number;
  base_qty: number;
  sell_unit_price_minor: number;
  sell_unit_price_kes: number;
  effective_base_unit_price_kes: number;
  line_total_minor: number;
  line_total_kes: number;
  variant_id: string | null;
  variant_label: string | null;
  selected_conversion: ItemUnitConversion | null;
  selected_variant: ItemVariantRecord | null;
  fefo_suggestion: FefoAllocationResult | null;
  suggested_batch_no: string | null;
  available_serials_count: number;
  selected_serial: ItemSerialUnitRecord | null;
  price_source:
    | 'cashier_override'
    | 'variant_override'
    | 'conversion_price'
    | 'sku_promo'
    | 'sku_base_scaled';
  warnings: string[];
}

export function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function round4(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 10000) / 10000;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorIntToKes(minor: number): number {
  const n = Number(minor || 0);
  if (!Number.isFinite(n)) return 0;
  return round2(n / 100);
}

export function isDimensionEnabledInCapabilities(
  capabilities: ItemCapabilities,
  dimension: StockDimension
): boolean {
  switch (dimension) {
    case 'UNIT':
      return capabilities.unit_stock;
    case 'WEIGHT':
      return capabilities.weight_stock;
    case 'LENGTH':
      return capabilities.length_stock;
    case 'AREA':
      return capabilities.area_stock;
    case 'VOLUME':
      return capabilities.volume_stock;
    default:
      return true;
  }
}

export function allowedDimensionsForCapabilities(
  capabilities: ItemCapabilities
): StockDimension[] {
  const dims = ALL_ITEM_DIMENSIONS.filter((d) =>
    isDimensionEnabledInCapabilities(capabilities, d)
  );
  return dims.length > 0 ? dims : ['UNIT'];
}

export function resolvePackagingHierarchy(
  baseUnit: string,
  inputs: Array<{
    id?: string;
    unit_code: string;
    unit_label?: string;
    parent_unit_code?: string | null;
    units_per_parent?: number;
    to_base_factor?: number;
    barcode?: string | null;
    sell_price_minor?: number | null;
    cost_price_minor?: number | null;
    is_default_pos?: boolean;
    is_purchase_default?: boolean;
    active?: boolean;
  }>
): PackagingHierarchyNode[] {
  const cleanBase = (baseUnit || 'piece').trim() || 'piece';
  const byCode = new Map<
    string,
    {
      unit_code: string;
      unit_label: string;
      parent_unit_code: string | null;
      units_per_parent: number;
      to_base_factor: number;
      barcode: string | null;
      sell_price_minor: number | null;
      cost_price_minor: number | null;
      is_default_pos: boolean;
    }
  >();

  for (const raw of inputs) {
    const code = String(raw.unit_code || '').trim();
    if (!code || raw.active === false) continue;
    const parent = raw.parent_unit_code ? String(raw.parent_unit_code).trim() || null : null;
    const perParent = Number(raw.units_per_parent || 0);
    const directFactor = Number(raw.to_base_factor || 0);
    byCode.set(code.toLowerCase(), {
      unit_code: code,
      unit_label: String(raw.unit_label || code).trim() || code,
      parent_unit_code: parent && parent.toLowerCase() !== code.toLowerCase() ? parent : null,
      units_per_parent: Number.isFinite(perParent) && perParent > 0 ? perParent : 1,
      to_base_factor: Number.isFinite(directFactor) && directFactor > 0 ? directFactor : 1,
      barcode: raw.barcode ? String(raw.barcode).trim() : null,
      sell_price_minor:
        raw.sell_price_minor !== null &&
        raw.sell_price_minor !== undefined &&
        Number.isFinite(Number(raw.sell_price_minor))
          ? Math.max(0, Math.trunc(Number(raw.sell_price_minor)))
          : null,
      cost_price_minor:
        raw.cost_price_minor !== null &&
        raw.cost_price_minor !== undefined &&
        Number.isFinite(Number(raw.cost_price_minor))
          ? Math.max(0, Math.trunc(Number(raw.cost_price_minor)))
          : null,
      is_default_pos: Boolean(raw.is_default_pos),
    });
  }

  if (!byCode.has(cleanBase.toLowerCase())) {
    byCode.set(cleanBase.toLowerCase(), {
      unit_code: cleanBase,
      unit_label: cleanBase,
      parent_unit_code: null,
      units_per_parent: 1,
      to_base_factor: 1,
      barcode: null,
      sell_price_minor: null,
      cost_price_minor: null,
      is_default_pos: inputs.every((r) => !r.is_default_pos),
    });
  }

  const resolvedMemo = new Map<string, { factor: number; level: number }>();

  const resolveChain = (
    lowerCode: string,
    visiting: Set<string>
  ): { factor: number; level: number } => {
    const cached = resolvedMemo.get(lowerCode);
    if (cached) return cached;
    if (visiting.has(lowerCode)) {
      throw new Error(`Circular unit packaging hierarchy detected at unit '${lowerCode}'.`);
    }
    const row = byCode.get(lowerCode);
    if (!row) {
      return { factor: 1, level: 0 };
    }
    if (lowerCode === cleanBase.toLowerCase()) {
      const baseRes = { factor: 1, level: 0 };
      resolvedMemo.set(lowerCode, baseRes);
      return baseRes;
    }
    if (!row.parent_unit_code) {
      const direct = {
        factor: round4(row.to_base_factor > 0 ? row.to_base_factor : row.units_per_parent),
        level: row.to_base_factor === 1 ? 0 : 1,
      };
      resolvedMemo.set(lowerCode, direct);
      return direct;
    }
    const parentLower = row.parent_unit_code.toLowerCase();
    const nextVisiting = new Set(visiting);
    nextVisiting.add(lowerCode);
    const parentInfo = byCode.has(parentLower)
      ? resolveChain(parentLower, nextVisiting)
      : { factor: 1, level: 0 };
    const factor = round4(row.units_per_parent * parentInfo.factor);
    const res = { factor, level: parentInfo.level + 1 };
    resolvedMemo.set(lowerCode, res);
    return res;
  };

  const nodes: PackagingHierarchyNode[] = [];
  for (const [lowerCode, row] of byCode.entries()) {
    const { factor, level } = resolveChain(lowerCode, new Set());
    nodes.push({
      unit_code: row.unit_code,
      unit_label: row.unit_label,
      parent_unit_code: row.parent_unit_code,
      units_per_parent: row.units_per_parent,
      to_base_factor: factor,
      hierarchy_level: level,
      sell_price_minor: row.sell_price_minor,
      cost_price_minor: row.cost_price_minor,
      barcode: row.barcode,
      is_default_pos: row.is_default_pos,
    });
  }

  return nodes.sort(
    (a, b) => a.hierarchy_level - b.hierarchy_level || a.to_base_factor - b.to_base_factor
  );
}

export function cleanAxisTokens(values?: readonly string[]): string[] {
  if (!values || values.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const trimmed = String(v || '').trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function formatVariantLabel(v: {
  size?: string | null;
  colour?: string | null;
  style?: string | null;
  season?: string | null;
}): string {
  return [v.size, v.colour, v.style, v.season]
    .map((p) => (p ? String(p).trim() : ''))
    .filter(Boolean)
    .join(' · ');
}

function slugToken(val?: string | null): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6);
}

export function generateVariantMatrix(opts: {
  business_id: string;
  branch_id?: string;
  sku_id: string;
  sku_code: string;
  input: ItemVariantMatrixInput;
  existing?: readonly ItemVariantRecord[];
}): ItemVariantRecord[] {
  const sizes = cleanAxisTokens(opts.input.sizes);
  const colours = cleanAxisTokens(opts.input.colours);
  const styles = cleanAxisTokens(opts.input.styles);
  const seasons = cleanAxisTokens(opts.input.seasons);

  const sizeAxis: Array<string | null> = sizes.length > 0 ? sizes : [null];
  const colourAxis: Array<string | null> = colours.length > 0 ? colours : [null];
  const styleAxis: Array<string | null> = styles.length > 0 ? styles : [null];
  const seasonAxis: Array<string | null> = seasons.length > 0 ? seasons : [null];

  if (
    sizes.length === 0 &&
    colours.length === 0 &&
    styles.length === 0 &&
    seasons.length === 0
  ) {
    return [];
  }

  const branchId = opts.branch_id || 'main';
  const existingMap = new Map<string, ItemVariantRecord>();
  for (const row of opts.existing || []) {
    const key = [
      (row.size || '').toLowerCase(),
      (row.colour || '').toLowerCase(),
      (row.style || '').toLowerCase(),
      (row.season || '').toLowerCase(),
    ].join('|');
    existingMap.set(key, row);
  }

  const results: ItemVariantRecord[] = [];
  const baseCode = slugToken(opts.sku_code) || 'SKU';

  for (const size of sizeAxis) {
    for (const colour of colourAxis) {
      for (const style of styleAxis) {
        for (const season of seasonAxis) {
          if (results.length >= MAX_VARIANTS_PER_SKU) {
            return results;
          }
          const comboKey = [
            (size || '').toLowerCase(),
            (colour || '').toLowerCase(),
            (style || '').toLowerCase(),
            (season || '').toLowerCase(),
          ].join('|');
          const match = existingMap.get(comboKey);
          const suffix = [size, colour, style, season]
            .map((t) => slugToken(t))
            .filter(Boolean)
            .join('-');
          const variantCode = match?.variant_code || (suffix ? `${baseCode}-${suffix}` : baseCode);
          results.push({
            id: match?.id || `var_${opts.sku_id}_${results.length + 1}`,
            business_id: opts.business_id,
            branch_id: match?.branch_id || branchId,
            sku_id: opts.sku_id,
            variant_code: variantCode.slice(0, 48),
            barcode: match?.barcode ?? null,
            size,
            colour,
            style,
            season,
            price_override_minor:
              match?.price_override_minor ?? opts.input.default_price_override_minor ?? null,
            cost_override_minor:
              match?.cost_override_minor ?? opts.input.default_cost_override_minor ?? null,
            stock_qty:
              match !== undefined
                ? Number(match.stock_qty || 0)
                : Math.max(0, Number(opts.input.default_stock_qty || 0)),
            reorder_level:
              match !== undefined
                ? Number(match.reorder_level || 0)
                : Math.max(0, Number(opts.input.default_reorder_level || 0)),
            active: match ? Boolean(match.active) : true,
          });
        }
      }
    }
  }

  return results;
}

export function validateImeiLuhn(rawImei?: string | null): {
  valid: boolean;
  normalized: string;
  reason?: string;
} {
  const digits = String(rawImei || '').replace(/[\s-]+/g, '');
  if (!digits) {
    return { valid: false, normalized: '', reason: 'IMEI is empty.' };
  }
  if (!/^\d{15}$/.test(digits)) {
    return {
      valid: false,
      normalized: digits,
      reason: 'IMEI must be exactly 15 numeric digits.',
    };
  }
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let d = Number(digits[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  if (sum % 10 !== 0) {
    return {
      valid: false,
      normalized: digits,
      reason: 'IMEI failed Luhn check digit validation.',
    };
  }
  return { valid: true, normalized: digits };
}

export function addDaysIso(isoDate: string, days: number): string {
  const clean = String(isoDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  const dt = new Date(`${clean}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return '';
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = new Date(`${String(fromIso).slice(0, 10)}T00:00:00.000Z`).getTime();
  const b = new Date(`${String(toIso).slice(0, 10)}T00:00:00.000Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function computeExpiryDateFromShelfLife(
  mfgOrReceivedDate: string,
  shelfLifeDays?: number | null
): string | null {
  const days = Number(shelfLifeDays || 0);
  if (!Number.isFinite(days) || days <= 0) return null;
  const computed = addDaysIso(mfgOrReceivedDate, days);
  return computed || null;
}

export function evaluateShelfLifeStatus(
  expiryDate?: string | null,
  asOfDate = new Date().toISOString().slice(0, 10),
  nearExpiryThresholdDays = 14
): { health: ShelfLifeHealth; days_remaining: number | null } {
  const exp = String(expiryDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(exp)) {
    return { health: 'NO_EXPIRY', days_remaining: null };
  }
  const daysRemaining = diffDaysIso(asOfDate, exp);
  if (daysRemaining < 0) {
    return { health: 'EXPIRED', days_remaining: daysRemaining };
  }
  if (daysRemaining <= Math.max(0, nearExpiryThresholdDays)) {
    return { health: 'NEAR_EXPIRY', days_remaining: daysRemaining };
  }
  return { health: 'FRESH', days_remaining: daysRemaining };
}

export function allocateFefoBatches(
  batches: readonly ItemBatchLotRecord[],
  requestedQty: number,
  opts?: {
    as_of_date?: string;
    variant_id?: string | null;
    min_sell_remaining_days?: number;
    near_expiry_alert_days?: number;
    allow_expired?: boolean;
    picking_policy?: PickingPolicy;
  }
): FefoAllocationResult {
  const targetQty = Math.max(0, round4(Number(requestedQty || 0)));
  const asOfDate = (opts?.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const minRemainingDays = Math.max(0, Number(opts?.min_sell_remaining_days || 0));
  const alertDays = Math.max(7, Number(opts?.near_expiry_alert_days || 14));
  const allowExpired = Boolean(opts?.allow_expired);
  const policy: PickingPolicy = opts?.picking_policy || 'FEFO';

  const variantFiltered = batches.filter((b) => {
    if (b.status === 'QUARANTINED' || b.status === 'EXHAUSTED') return false;
    if (opts?.variant_id && b.variant_id && b.variant_id !== opts.variant_id) return false;
    const avail = Math.max(0, Number(b.qty_on_hand || 0) - Number(b.qty_reserved || 0));
    return avail > 0.0001;
  });

  const sorted = [...variantFiltered].sort((a, b) => {
    if (policy === 'FEFO') {
      const expA = a.expiry_date ? a.expiry_date.slice(0, 10) : '9999-12-31';
      const expB = b.expiry_date ? b.expiry_date.slice(0, 10) : '9999-12-31';
      if (expA !== expB) return expA.localeCompare(expB);
    }
    const recA = (a.received_date || '').slice(0, 10);
    const recB = (b.received_date || '').slice(0, 10);
    if (recA !== recB) return recA.localeCompare(recB);
    return a.id.localeCompare(b.id);
  });

  let remainingToPick = targetQty;
  let skippedExpiredQty = 0;
  let totalCostMinorNumerator = 0;
  let allocatedQty = 0;
  const allocations: FefoAllocationLine[] = [];
  const warnings: string[] = [];

  for (const batch of sorted) {
    const avail = Math.max(0, round4(Number(batch.qty_on_hand || 0) - Number(batch.qty_reserved || 0)));
    if (avail <= 0) continue;

    const life = evaluateShelfLifeStatus(batch.expiry_date, asOfDate, alertDays);
    const belowMinSell =
      life.days_remaining !== null && life.days_remaining < minRemainingDays;

    if (!allowExpired && (life.health === 'EXPIRED' || batch.status === 'EXPIRED' || belowMinSell)) {
      skippedExpiredQty = round4(skippedExpiredQty + avail);
      continue;
    }

    if (remainingToPick <= 0.0001) continue;

    const take = round4(Math.min(avail, remainingToPick));
    if (take <= 0) continue;

    if (life.health === 'NEAR_EXPIRY') {
      warnings.push(
        `Batch ${batch.batch_no} expires in ${life.days_remaining} day(s) (${batch.expiry_date}).`
      );
    } else if (life.health === 'EXPIRED') {
      warnings.push(`Batch ${batch.batch_no} expired on ${batch.expiry_date}.`);
    }

    allocations.push({
      batch_id: batch.id,
      batch_no: batch.batch_no,
      lot_code: batch.lot_code ?? null,
      expiry_date: batch.expiry_date ?? null,
      qty_allocated: take,
      unit_cost_minor: Math.max(0, Math.trunc(Number(batch.unit_cost_minor || 0))),
      health: life.health,
    });
    allocatedQty = round4(allocatedQty + take);
    totalCostMinorNumerator += take * Math.max(0, Math.trunc(Number(batch.unit_cost_minor || 0)));
    remainingToPick = round4(remainingToPick - take);
  }

  const shortfallQty = Math.max(0, round4(targetQty - allocatedQty));
  if (skippedExpiredQty > 0) {
    warnings.push(
      `Skipped ${skippedExpiredQty} expired or sub-minimum shelf-life unit(s) during ${policy} selection.`
    );
  }
  if (shortfallQty > 0 && targetQty > 0) {
    warnings.push(`Only ${allocatedQty} of ${targetQty} requested unit(s) available in eligible batches.`);
  }

  return {
    requested_qty: targetQty,
    allocated_qty: allocatedQty,
    shortfall_qty: shortfallQty,
    skipped_expired_qty: skippedExpiredQty,
    weighted_unit_cost_minor:
      allocatedQty > 0 ? Math.round(totalCostMinorNumerator / allocatedQty) : 0,
    allocations,
    warnings,
  };
}

export function calculateRentalQuoteMinor(opts: {
  rate_minor: number;
  periods: number;
  deposit_minor?: number;
  overdue_periods?: number;
  late_fee_bps?: number;
}): {
  rental_charge_minor: number;
  late_fee_minor: number;
  deposit_minor: number;
  total_due_upfront_minor: number;
} {
  const rateMinor = Math.max(0, Math.trunc(Number(opts.rate_minor || 0)));
  const periods = Math.max(1, Number(opts.periods || 1));
  const depositMinor = Math.max(0, Math.trunc(Number(opts.deposit_minor || 0)));
  const overduePeriods = Math.max(0, Number(opts.overdue_periods || 0));
  const lateBps = Math.max(0, Math.trunc(Number(opts.late_fee_bps || 0)));

  const rentalChargeMinor = Math.round(rateMinor * periods);
  const lateFeeMinor =
    overduePeriods > 0 && lateBps > 0
      ? Math.round((rateMinor * overduePeriods * lateBps) / 10_000)
      : 0;

  return {
    rental_charge_minor: rentalChargeMinor,
    late_fee_minor: lateFeeMinor,
    deposit_minor: depositMinor,
    total_due_upfront_minor: rentalChargeMinor + depositMinor,
  };
}

export function resolveEffectiveItemModelPolicy(
  policies: readonly ItemModelPolicyRecord[],
  opts: {
    business_id: string;
    branch_id?: string;
    vertical_id: string;
    policy_code: string;
    as_of_date?: string;
  }
): ItemModelPolicyRecord | null {
  const asOf = (opts.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const branchId = opts.branch_id || 'main';
  const candidates = policies
    .filter((p) => {
      if (p.business_id !== opts.business_id) return false;
      if (p.policy_code !== opts.policy_code) return false;
      if (p.vertical_id !== opts.vertical_id && p.vertical_id !== '*') return false;
      if (p.branch_id !== branchId && p.branch_id !== 'main') return false;
      if (p.effective_from > asOf) return false;
      if (p.effective_to && p.effective_to < asOf) return false;
      return true;
    })
    .sort((a, b) => {
      const branchScoreA = a.branch_id === branchId ? 1 : 0;
      const branchScoreB = b.branch_id === branchId ? 1 : 0;
      if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
      const vertScoreA = a.vertical_id === opts.vertical_id ? 1 : 0;
      const vertScoreB = b.vertical_id === opts.vertical_id ? 1 : 0;
      if (vertScoreA !== vertScoreB) return vertScoreB - vertScoreA;
      return b.effective_from.localeCompare(a.effective_from);
    });

  return candidates[0] || null;
}

export function resolvePosCartLinePricing(
  input: PosCartLineResolutionInput
): PosCartLineResolution {
  const sku = input.sku ?? null;
  const bundle = input.bundle ?? null;
  const skuId = sku?.id || bundle?.profile?.sku_id || '';
  const asOfDate = (input.as_of_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const qty = Math.max(0, Number(input.qty || 0));
  const warnings: string[] = [];

  const profile = bundle?.profile || null;
  const baseUnit = (profile?.base_unit || sku?.unit || 'unit(s)').trim() || 'unit(s)';

  const activeConversions = (bundle?.conversions || []).filter((c) => c.active !== false);
  const requestedUnit = (input.sell_unit || '').trim();
  const matchedConversion = requestedUnit
    ? activeConversions.find(
        (c) => c.unit_code.toLowerCase() === requestedUnit.toLowerCase()
      ) || null
    : activeConversions.find((c) => c.is_default_pos) || null;

  const sellUnit = requestedUnit || matchedConversion?.unit_code || baseUnit;
  const conversionFactor = matchedConversion
    ? Math.max(0.0001, round4(Number(matchedConversion.to_base_factor || 1)))
    : 1;
  const baseQty = round4(qty * conversionFactor);

  const activeVariants = (bundle?.variants || []).filter((v) => v.active !== false);
  const selectedVariant = input.variant_id
    ? activeVariants.find((v) => v.id === input.variant_id) || null
    : null;
  const variantLabel = selectedVariant ? formatVariantLabel(selectedVariant) || selectedVariant.variant_code : null;

  const skuRegularMinor = kesToMinorInt(Number(sku?.sell_price || 0));
  const skuPromoMinor =
    input.use_promo_price !== false &&
    sku?.promo_price !== undefined &&
    sku.promo_price !== null &&
    Number(sku.promo_price) > 0 &&
    Number(sku.promo_price) < Number(sku.sell_price || 0)
      ? kesToMinorInt(Number(sku.promo_price))
      : null;

  let sellUnitPriceMinor = Math.round((skuPromoMinor ?? skuRegularMinor) * conversionFactor);
  let priceSource: PosCartLineResolution['price_source'] = skuPromoMinor !== null ? 'sku_promo' : 'sku_base_scaled';

  if (
    matchedConversion &&
    matchedConversion.sell_price_minor !== null &&
    matchedConversion.sell_price_minor !== undefined &&
    Number(matchedConversion.sell_price_minor) > 0
  ) {
    sellUnitPriceMinor = Math.trunc(Number(matchedConversion.sell_price_minor));
    priceSource = 'conversion_price';
  }

  if (
    selectedVariant &&
    selectedVariant.price_override_minor !== null &&
    selectedVariant.price_override_minor !== undefined &&
    Number(selectedVariant.price_override_minor) > 0
  ) {
    const variantBaseMinor = Math.trunc(Number(selectedVariant.price_override_minor));
    sellUnitPriceMinor =
      priceSource === 'conversion_price' && matchedConversion && skuRegularMinor > 0
        ? Math.round(
            (variantBaseMinor * matchedConversion.sell_price_minor!) / skuRegularMinor
          )
        : Math.round(variantBaseMinor * conversionFactor);
    priceSource = 'variant_override';
  }

  if (
    input.unit_price_override_kes !== null &&
    input.unit_price_override_kes !== undefined &&
    Number.isFinite(Number(input.unit_price_override_kes)) &&
    Number(input.unit_price_override_kes) >= 0
  ) {
    sellUnitPriceMinor = kesToMinorInt(Number(input.unit_price_override_kes));
    priceSource = 'cashier_override';
  }

  const lineTotalMinor = Math.max(0, Math.round(qty * sellUnitPriceMinor));
  const lineTotalKes = minorIntToKes(lineTotalMinor);
  const sellUnitPriceKes = minorIntToKes(sellUnitPriceMinor);
  const effectiveBaseUnitPriceKes =
    baseQty > 0 ? round4(lineTotalKes / baseQty) : sellUnitPriceKes;

  // FEFO batch resolution when batches exist or batch/FEFO tracking is enabled
  let fefoSuggestion: FefoAllocationResult | null = null;
  let suggestedBatchNo: string | null = input.batch_no ? input.batch_no.trim() || null : null;
  const batches = bundle?.batches || [];
  if (batches.length > 0 && baseQty > 0) {
    fefoSuggestion = allocateFefoBatches(batches, baseQty, {
      as_of_date: asOfDate,
      variant_id: selectedVariant?.id ?? null,
      min_sell_remaining_days: profile?.min_sell_remaining_days ?? 0,
      picking_policy:
        profile?.picking_policy && profile.picking_policy !== 'NONE'
          ? profile.picking_policy
          : input.capabilities?.fefo_picking
            ? 'FEFO'
            : 'FIFO',
    });
    if (!suggestedBatchNo && fefoSuggestion.allocations.length > 0) {
      suggestedBatchNo = fefoSuggestion.allocations[0].batch_no;
    }
    warnings.push(...fefoSuggestion.warnings);
  }

  // Serial / IMEI availability checks
  const serials = bundle?.serials || [];
  const inStockSerials = serials.filter(
    (s) =>
      s.status === 'IN_STOCK' &&
      (!selectedVariant?.id || !s.variant_id || s.variant_id === selectedVariant.id)
  );
  const selectedSerial = input.serial_no
    ? serials.find(
        (s) =>
          s.serial_no.toLowerCase() === input.serial_no!.trim().toLowerCase() ||
          (s.imei_1 && s.imei_1 === input.serial_no!.trim())
      ) || null
    : null;

  if ((profile?.track_serials || inStockSerials.length > 0) && baseQty > 0) {
    if (Math.abs(baseQty - Math.round(baseQty)) > 0.001) {
      warnings.push('Serialised / IMEI tracked items require whole-number base quantities.');
    }
    if (selectedSerial && selectedSerial.status !== 'IN_STOCK') {
      warnings.push(
        `Serial ${selectedSerial.serial_no} is currently marked '${selectedSerial.status}'.`
      );
    }
  }

  if (profile && !profile.allow_fractional_qty && baseQty > 0 && Math.abs(baseQty - Math.round(baseQty)) > 0.001) {
    warnings.push(`'${sellUnit}' resolves to ${baseQty} ${baseUnit}; integer stock expected.`);
  }

  if (
    selectedVariant &&
    selectedVariant.stock_qty > 0 &&
    baseQty > selectedVariant.stock_qty
  ) {
    warnings.push(
      `Requested ${baseQty} ${baseUnit} exceeds variant '${variantLabel || selectedVariant.variant_code}' stock (${selectedVariant.stock_qty}).`
    );
  }

  return {
    sku_id: skuId,
    sell_unit: sellUnit,
    base_unit: baseUnit,
    conversion_factor: conversionFactor,
    base_qty: baseQty,
    sell_unit_price_minor: sellUnitPriceMinor,
    sell_unit_price_kes: sellUnitPriceKes,
    effective_base_unit_price_kes: effectiveBaseUnitPriceKes,
    line_total_minor: lineTotalMinor,
    line_total_kes: lineTotalKes,
    variant_id: selectedVariant?.id ?? null,
    variant_label: variantLabel,
    selected_conversion: matchedConversion,
    selected_variant: selectedVariant,
    fefo_suggestion: fefoSuggestion,
    suggested_batch_no: suggestedBatchNo,
    available_serials_count: inStockSerials.length,
    selected_serial: selectedSerial,
    price_source: priceSource,
    warnings,
  };
}

export function buildRentalJournalEntry(opts: {
  journal_id: string;
  business_id: string;
  branch_id?: string;
  entry_date: string;
  contract_id: string;
  action: 'issue' | 'return';
  payment_account_code: string;
  revenue_account_code?: string;
  deposit_liability_code?: string;
  rental_charge_minor: number;
  deposit_minor: number;
  damage_fee_minor?: number;
  deposit_refund_minor?: number;
  currency?: ErpCurrencyCode;
  created_by?: string;
}): JournalEntryRecord {
  const revCode = opts.revenue_account_code || '4020';
  const depCode = opts.deposit_liability_code || '2300';
  const cashCode = opts.payment_account_code || '1010';
  const lines: JournalLineInput[] = [];

  if (opts.action === 'issue') {
    const chargeMinor = Math.max(0, Math.trunc(opts.rental_charge_minor));
    const depMinor = Math.max(0, Math.trunc(opts.deposit_minor));
    const totalInflowMinor = chargeMinor + depMinor;
    if (totalInflowMinor <= 0) {
      throw new Error('Rental issuance journal requires positive charge or deposit amount.');
    }
    lines.push({
      account_code: cashCode,
      debit_kes: minorIntToKes(totalInflowMinor),
      credit_kes: 0,
      line_memo: `Rental receipt (${opts.contract_id})`,
    });
    if (chargeMinor > 0) {
      lines.push({
        account_code: revCode,
        debit_kes: 0,
        credit_kes: minorIntToKes(chargeMinor),
        line_memo: 'Rental / asset hire fee earned',
      });
    }
    if (depMinor > 0) {
      lines.push({
        account_code: depCode,
        debit_kes: 0,
        credit_kes: minorIntToKes(depMinor),
        line_memo: 'Refundable asset security deposit held',
      });
    }
  } else {
    const depMinor = Math.max(0, Math.trunc(opts.deposit_minor));
    const damageMinor = Math.min(depMinor, Math.max(0, Math.trunc(opts.damage_fee_minor || 0)));
    const refundMinor = Math.max(0, Math.min(depMinor - damageMinor, Math.trunc(opts.deposit_refund_minor ?? (depMinor - damageMinor))));
    const forfeitedMinor = Math.max(0, depMinor - refundMinor);

    if (depMinor <= 0) {
      throw new Error('Rental return settlement requires a held deposit (> 0) to post.');
    }
    lines.push({
      account_code: depCode,
      debit_kes: minorIntToKes(depMinor),
      credit_kes: 0,
      line_memo: `Clear security deposit (${opts.contract_id})`,
    });
    if (refundMinor > 0) {
      lines.push({
        account_code: cashCode,
        debit_kes: 0,
        credit_kes: minorIntToKes(refundMinor),
        line_memo: 'Security deposit refunded to customer',
      });
    }
    if (forfeitedMinor > 0) {
      lines.push({
        account_code: revCode,
        debit_kes: 0,
        credit_kes: minorIntToKes(forfeitedMinor),
        line_memo: damageMinor > 0 ? 'Rental damage / late fee retained' : 'Retained deposit income',
      });
    }
  }

  return buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'MANUAL',
    source_id: opts.contract_id,
    memo:
      opts.action === 'issue'
        ? `Rental contract issued (${opts.contract_id})`
        : `Rental contract returned & settled (${opts.contract_id})`,
    currency: opts.currency || 'KES',
    created_by: opts.created_by,
    lines,
  });
}
