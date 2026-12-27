import { MazeSelect } from '../MazeSelect.tsx';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  Layers,
  Package,
  Plus,
  RefreshCw,
  Ruler,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import {
  allocateFefoBatches,
  allowedDimensionsForCapabilities,
  computeExpiryDateFromShelfLife,
  DEFAULT_BASE_UNIT_BY_DIMENSION,
  evaluateShelfLifeStatus,
  formatVariantLabel,
  generateVariantMatrix,
  minorIntToKes,
  resolvePackagingHierarchy,
  STANDARD_MEASUREMENT_UNITS,
  validateImeiLuhn,
  type ItemBatchLotRecord,
  type ItemCapabilities,
  type ItemModelBundle,
  type ItemRentalContractRecord,
  type ItemSerialUnitRecord,
  type ItemVariantRecord,
  type PickingPolicy,
  type RentalRateUnit,
  type StockDimension,
} from '../../shared/inventory/itemModel.ts';
import { itemModelApi } from '../../lib/itemModelApi.ts';
import type { VendorSku } from '../../shared/types.ts';

interface ItemModelModalProps {
  open: boolean;
  sessionToken: string;
  verticalLabel: string;
  capabilities: ItemCapabilities;
  skus: VendorSku[];
  initialSkuId?: string | null;
  initialTab?: 'units' | 'variants' | 'batches' | 'serials';
  catalogBySku: Record<string, ItemModelBundle>;
  onClose: () => void;
  onCatalogUpdated: (skuId?: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type ConfigTab = 'units' | 'variants' | 'batches' | 'serials';

interface ConversionDraftRow {
  localId: string;
  id?: string;
  unit_code: string;
  unit_label: string;
  parent_unit_code: string;
  units_per_parent: string;
  sell_price_kes: string;
  cost_price_kes: string;
  barcode: string;
  is_default_pos: boolean;
}

interface VariantDraftRow {
  localId: string;
  id?: string;
  variant_code: string;
  size: string;
  colour: string;
  style: string;
  season: string;
  barcode: string;
  price_override_kes: string;
  cost_override_kes: string;
  stock_qty: string;
  active: boolean;
}

const formatKes = (n: number) =>
  `KES ${Math.round((n + Number.EPSILON) * 100) / 100}`.replace(/\.00$/, '');

export const ItemModelModal: React.FC<ItemModelModalProps> = ({
  open,
  sessionToken,
  verticalLabel,
  capabilities,
  skus,
  initialSkuId,
  initialTab = 'units',
  catalogBySku,
  onClose,
  onCatalogUpdated,
  onNotify,
}) => {
  const [selectedSkuId, setSelectedSkuId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ConfigTab>(initialTab);
  const [saving, setSaving] = useState(false);

  // Profile state
  const allowedDims = useMemo(
    () => allowedDimensionsForCapabilities(capabilities),
    [capabilities]
  );
  const [stockDimension, setStockDimension] = useState<StockDimension>('UNIT');
  const [baseUnit, setBaseUnit] = useState('piece');
  const [allowFractional, setAllowFractional] = useState(false);
  const [pickingPolicy, setPickingPolicy] = useState<PickingPolicy>('NONE');
  const [shelfLifeDays, setShelfLifeDays] = useState('');
  const [minSellRemainingDays, setMinSellRemainingDays] = useState('0');
  const [isRentalAsset, setIsRentalAsset] = useState(false);
  const [rentalRateUnit, setRentalRateUnit] = useState<RentalRateUnit>('day');
  const [rentalRateKes, setRentalRateKes] = useState('');
  const [rentalDepositKes, setRentalDepositKes] = useState('');

  // Conversions + Packaging Hierarchy
  const [conversionRows, setConversionRows] = useState<ConversionDraftRow[]>([]);

  // Variants Matrix
  const [sizesInput, setSizesInput] = useState('');
  const [coloursInput, setColoursInput] = useState('');
  const [stylesInput, setStylesInput] = useState('');
  const [seasonsInput, setSeasonsInput] = useState('');
  const [variantRows, setVariantRows] = useState<VariantDraftRow[]>([]);
  const [variantViewMode, setVariantViewMode] = useState<'grid' | 'table'>('grid');

  // Batch / Lot / Expiry
  const [batchNo, setBatchNo] = useState('');
  const [lotCode, setLotCode] = useState('');
  const [mfgDate, setMfgDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [batchQty, setBatchQty] = useState('10');
  const [batchCostKes, setBatchCostKes] = useState('');
  const [fefoSimQty, setFefoSimQty] = useState('5');

  // Serials / IMEIs & Rentals
  const [serialNoInput, setSerialNoInput] = useState('');
  const [imei1Input, setImei1Input] = useState('');
  const [imei2Input, setImei2Input] = useState('');
  const [assetTagInput, setAssetTagInput] = useState('');
  const [warrantyMonthsInput, setWarrantyMonthsInput] = useState('12');
  const [rentalCustomerName, setRentalCustomerName] = useState('');
  const [rentalCustomerPhone, setRentalCustomerPhone] = useState('');
  const [rentalPeriods, setRentalPeriods] = useState('1');
  const [rentalSerialId, setRentalSerialId] = useState('');
  const [rentalDueAt, setRentalDueAt] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  );

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    const targetId = initialSkuId || skus[0]?.id || '';
    setSelectedSkuId(targetId);
  }, [initialSkuId, initialTab, open, skus]);

  const activeSku = useMemo(
    () => skus.find((s) => s.id === selectedSkuId) || null,
    [selectedSkuId, skus]
  );

  const activeBundle: ItemModelBundle | null = useMemo(
    () => (selectedSkuId ? catalogBySku[selectedSkuId] || null : null),
    [catalogBySku, selectedSkuId]
  );

  // Sync draft forms whenever activeSku or activeBundle changes
  useEffect(() => {
    if (!open || !activeSku) return;
    const p = activeBundle?.profile || null;
    const defaultDim = allowedDims[0] || 'UNIT';
    const dim =
      p?.stock_dimension && allowedDims.includes(p.stock_dimension)
        ? p.stock_dimension
        : defaultDim;
    const bUnit = p?.base_unit || activeSku.unit || DEFAULT_BASE_UNIT_BY_DIMENSION[dim];

    setStockDimension(dim);
    setBaseUnit(bUnit);
    setAllowFractional(
      p
        ? Boolean(p.allow_fractional_qty)
        : dim === 'WEIGHT' || dim === 'LENGTH' || dim === 'AREA' || dim === 'VOLUME'
    );
    setPickingPolicy(
      p?.picking_policy || (capabilities.fefo_picking ? 'FEFO' : 'NONE')
    );
    setShelfLifeDays(p?.shelf_life_days ? String(p.shelf_life_days) : '');
    setMinSellRemainingDays(String(p?.min_sell_remaining_days ?? 0));
    setIsRentalAsset(Boolean(p?.is_rental_asset));
    setRentalRateUnit(p?.rental_rate_unit || 'day');
    setRentalRateKes(p?.rental_rate_minor ? String(minorIntToKes(p.rental_rate_minor)) : '');
    setRentalDepositKes(
      p?.rental_deposit_minor ? String(minorIntToKes(p.rental_deposit_minor)) : ''
    );

    const existingConvs = activeBundle?.conversions || [];
    if (existingConvs.length > 0) {
      setConversionRows(
        existingConvs.map((c, idx) => ({
          localId: c.id || `conv_${idx}`,
          id: c.id,
          unit_code: c.unit_code,
          unit_label: c.unit_label,
          parent_unit_code: c.parent_unit_code || '',
          units_per_parent: String(c.units_per_parent || 1),
          sell_price_kes:
            c.sell_price_minor !== null && c.sell_price_minor !== undefined
              ? String(minorIntToKes(c.sell_price_minor))
              : '',
          cost_price_kes:
            c.cost_price_minor !== null && c.cost_price_minor !== undefined
              ? String(minorIntToKes(c.cost_price_minor))
              : '',
          barcode: c.barcode || '',
          is_default_pos: Boolean(c.is_default_pos),
        }))
      );
    } else {
      setConversionRows([
        {
          localId: 'base_default',
          unit_code: bUnit,
          unit_label: bUnit,
          parent_unit_code: '',
          units_per_parent: '1',
          sell_price_kes: String(activeSku.sell_price || 0),
          cost_price_kes: String(activeSku.cost_price || 0),
          barcode: activeSku.barcode || '',
          is_default_pos: true,
        },
      ]);
    }

    const existingVariants: ItemVariantRecord[] = activeBundle?.variants || [];
    setVariantRows(
      existingVariants.map((v, idx) => ({
        localId: v.id || `var_${idx}`,
        id: v.id,
        variant_code: v.variant_code,
        size: v.size || '',
        colour: v.colour || '',
        style: v.style || '',
        season: v.season || '',
        barcode: v.barcode || '',
        price_override_kes:
          v.price_override_minor !== null && v.price_override_minor !== undefined
            ? String(minorIntToKes(v.price_override_minor))
            : '',
        cost_override_kes:
          v.cost_override_minor !== null && v.cost_override_minor !== undefined
            ? String(minorIntToKes(v.cost_override_minor))
            : '',
        stock_qty: String(v.stock_qty ?? 0),
        active: v.active !== false,
      }))
    );

    const uniqueSizes = Array.from(
      new Set(existingVariants.map((v) => v.size || '').filter(Boolean))
    );
    const uniqueColours = Array.from(
      new Set(existingVariants.map((v) => v.colour || '').filter(Boolean))
    );
    const uniqueStyles = Array.from(
      new Set(existingVariants.map((v) => v.style || '').filter(Boolean))
    );
    const uniqueSeasons = Array.from(
      new Set(existingVariants.map((v) => v.season || '').filter(Boolean))
    );
    setSizesInput(uniqueSizes.join(', '));
    setColoursInput(uniqueColours.join(', '));
    setStylesInput(uniqueStyles.join(', '));
    setSeasonsInput(uniqueSeasons.join(', '));
    setBatchCostKes(String(activeSku.cost_price || 0));
  }, [activeBundle, activeSku, allowedDims, capabilities.fefo_picking, open]);

  const packagingPreview = useMemo(() => {
    try {
      const nodes = resolvePackagingHierarchy(
        baseUnit,
        conversionRows.map((r) => ({
          unit_code: r.unit_code.trim(),
          unit_label: r.unit_label.trim() || r.unit_code.trim(),
          parent_unit_code: r.parent_unit_code.trim() || null,
          units_per_parent: Math.max(0.0001, Number(r.units_per_parent || 1)),
          to_base_factor: Math.max(0.0001, Number(r.units_per_parent || 1)),
          sell_price_minor: r.sell_price_kes.trim()
            ? Math.round(Number(r.sell_price_kes) * 100)
            : null,
          cost_price_minor: r.cost_price_kes.trim()
            ? Math.round(Number(r.cost_price_kes) * 100)
            : null,
          barcode: r.barcode.trim() || null,
          is_default_pos: r.is_default_pos,
        }))
      );
      return { nodes, error: null as string | null };
    } catch (err) {
      return {
        nodes: [],
        error: err instanceof Error ? err.message : 'Invalid hierarchy',
      };
    }
  }, [baseUnit, conversionRows]);

  const fefoSimulation = useMemo(() => {
    const batches: ItemBatchLotRecord[] = activeBundle?.batches || [];
    if (batches.length === 0) return null;
    return allocateFefoBatches(batches, Math.max(1, Number(fefoSimQty || 1)), {
      min_sell_remaining_days: Math.max(0, Number(minSellRemainingDays || 0)),
      picking_policy: pickingPolicy === 'NONE' ? 'FEFO' : pickingPolicy,
    });
  }, [activeBundle?.batches, fefoSimQty, minSellRemainingDays, pickingPolicy]);

  if (!open) return null;

  const availableTabs: Array<{ id: ConfigTab; label: string; enabled: boolean }> = [
    { id: 'units', label: 'Dimensions, Conversions & Packs', enabled: true },
    { id: 'variants', label: 'Variant Matrix', enabled: capabilities.variant_matrix },
    {
      id: 'batches',
      label: 'Batches, Shelf Life & FEFO',
      enabled:
        capabilities.batch_lot_expiry ||
        capabilities.fefo_picking ||
        capabilities.perishable_shelf_life,
    },
    {
      id: 'serials',
      label:
        capabilities.rental_serialised_assets && !capabilities.serial_imei_tracking
          ? 'Rental Assets'
          : capabilities.rental_serialised_assets
            ? 'Serial / IMEI & Rentals'
            : 'Serial & IMEI Registry',
      enabled:
        capabilities.serial_imei_tracking || capabilities.rental_serialised_assets,
    },
  ];

  const handleSaveUnitsAndProfile = async () => {
    if (!activeSku) return;
    if (packagingPreview.error) {
      onNotify(packagingPreview.error, 'err');
      return;
    }
    setSaving(true);
    try {
      await itemModelApi.saveProfile(sessionToken, {
        sku_id: activeSku.id,
        stock_dimension: stockDimension,
        base_unit: baseUnit.trim() || 'piece',
        allow_fractional_qty: allowFractional,
        shelf_life_days: shelfLifeDays.trim() ? Number(shelfLifeDays) : null,
        min_sell_remaining_days: Math.max(0, Number(minSellRemainingDays || 0)),
        picking_policy: pickingPolicy,
        track_variants: variantRows.length > 0,
        track_serials: (activeBundle?.serials?.length || 0) > 0,
        track_batches: (activeBundle?.batches?.length || 0) > 0,
        is_rental_asset: isRentalAsset,
        rental_rate_unit: rentalRateUnit,
        rental_rate_kes: rentalRateKes.trim() ? Number(rentalRateKes) : 0,
        rental_deposit_kes: rentalDepositKes.trim() ? Number(rentalDepositKes) : 0,
        verification_status: 'VERIFIED',
      });

      await itemModelApi.saveConversions(sessionToken, {
        sku_id: activeSku.id,
        base_unit: baseUnit.trim() || 'piece',
        conversions: conversionRows
          .filter((r) => r.unit_code.trim())
          .map((r) => ({
            id: r.id,
            unit_code: r.unit_code.trim(),
            unit_label: r.unit_label.trim() || r.unit_code.trim(),
            parent_unit_code: r.parent_unit_code.trim() || null,
            units_per_parent: Math.max(0.0001, Number(r.units_per_parent || 1)),
            to_base_factor:
              packagingPreview.nodes.find(
                (n) => n.unit_code.toLowerCase() === r.unit_code.trim().toLowerCase()
              )?.to_base_factor ?? Math.max(0.0001, Number(r.units_per_parent || 1)),
            barcode: r.barcode.trim() || null,
            sell_price_kes: r.sell_price_kes.trim() ? Number(r.sell_price_kes) : null,
            cost_price_kes: r.cost_price_kes.trim() ? Number(r.cost_price_kes) : null,
            is_default_pos: r.is_default_pos,
            active: true,
          })),
      });

      await onCatalogUpdated(activeSku.id);
      onNotify(`Saved item dimensions & unit conversions for ${activeSku.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save unit conversions', 'err');
    } finally {
      setSaving(false);
    }
  };

  const applyQuickPackPreset = (
    preset: 'carton_dozen_piece' | 'roll_metre' | 'box_strip_tablet' | 'bag_kg'
  ) => {
    const unitPrice = Number(activeSku?.sell_price || 0);
    const unitCost = Number(activeSku?.cost_price || 0);
    if (preset === 'carton_dozen_piece') {
      setStockDimension('UNIT');
      setBaseUnit('piece');
      setConversionRows([
        {
          localId: 'p1',
          unit_code: 'piece',
          unit_label: 'Single Piece',
          parent_unit_code: '',
          units_per_parent: '1',
          sell_price_kes: String(unitPrice),
          cost_price_kes: String(unitCost),
          barcode: activeSku?.barcode || '',
          is_default_pos: true,
        },
        {
          localId: 'p2',
          unit_code: 'dozen',
          unit_label: 'Dozen (12 pcs)',
          parent_unit_code: 'piece',
          units_per_parent: '12',
          sell_price_kes: unitPrice ? String(Math.round(unitPrice * 11.5)) : '',
          cost_price_kes: unitCost ? String(Math.round(unitCost * 12)) : '',
          barcode: '',
          is_default_pos: false,
        },
        {
          localId: 'p3',
          unit_code: 'carton',
          unit_label: 'Master Carton (2 Dozen = 24)',
          parent_unit_code: 'dozen',
          units_per_parent: '2',
          sell_price_kes: unitPrice ? String(Math.round(unitPrice * 22)) : '',
          cost_price_kes: unitCost ? String(Math.round(unitCost * 24)) : '',
          barcode: '',
          is_default_pos: false,
        },
      ]);
    } else if (preset === 'roll_metre') {
      setStockDimension('LENGTH');
      setBaseUnit('metre');
      setAllowFractional(true);
      setConversionRows([
        {
          localId: 'l1',
          unit_code: 'metre',
          unit_label: 'Metre (m)',
          parent_unit_code: '',
          units_per_parent: '1',
          sell_price_kes: String(unitPrice),
          cost_price_kes: String(unitCost),
          barcode: '',
          is_default_pos: true,
        },
        {
          localId: 'l2',
          unit_code: 'roll',
          unit_label: 'Full Roll (50m)',
          parent_unit_code: 'metre',
          units_per_parent: '50',
          sell_price_kes: unitPrice ? String(Math.round(unitPrice * 47)) : '',
          cost_price_kes: unitCost ? String(Math.round(unitCost * 50)) : '',
          barcode: '',
          is_default_pos: false,
        },
      ]);
    } else if (preset === 'box_strip_tablet') {
      setStockDimension('UNIT');
      setBaseUnit('tablet');
      setConversionRows([
        {
          localId: 'm1',
          unit_code: 'tablet',
          unit_label: 'Single Tablet',
          parent_unit_code: '',
          units_per_parent: '1',
          sell_price_kes: String(unitPrice),
          cost_price_kes: String(unitCost),
          barcode: '',
          is_default_pos: false,
        },
        {
          localId: 'm2',
          unit_code: 'strip',
          unit_label: 'Blister Strip (10s)',
          parent_unit_code: 'tablet',
          units_per_parent: '10',
          sell_price_kes: unitPrice ? String(unitPrice * 10) : '',
          cost_price_kes: unitCost ? String(unitCost * 10) : '',
          barcode: '',
          is_default_pos: true,
        },
        {
          localId: 'm3',
          unit_code: 'box',
          unit_label: 'Dispensary Box (10 Strips)',
          parent_unit_code: 'strip',
          units_per_parent: '10',
          sell_price_kes: unitPrice ? String(Math.round(unitPrice * 95)) : '',
          cost_price_kes: unitCost ? String(unitCost * 100) : '',
          barcode: '',
          is_default_pos: false,
        },
      ]);
    } else {
      setStockDimension('WEIGHT');
      setBaseUnit('kg');
      setAllowFractional(true);
      setConversionRows([
        {
          localId: 'w1',
          unit_code: 'kg',
          unit_label: 'Kilogram (kg)',
          parent_unit_code: '',
          units_per_parent: '1',
          sell_price_kes: String(unitPrice),
          cost_price_kes: String(unitCost),
          barcode: '',
          is_default_pos: true,
        },
        {
          localId: 'w2',
          unit_code: 'bag',
          unit_label: '50 kg Bag',
          parent_unit_code: 'kg',
          units_per_parent: '50',
          sell_price_kes: unitPrice ? String(Math.round(unitPrice * 48)) : '',
          cost_price_kes: unitCost ? String(unitCost * 50) : '',
          barcode: '',
          is_default_pos: false,
        },
      ]);
    }
  };

  const handleGenerateMatrix = () => {
    if (!activeSku) return;
    const parseTokens = (s: string) =>
      s
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    const existingAsRecords: ItemVariantRecord[] = variantRows.map((v) => ({
      id: v.id || v.localId,
      business_id: '',
      branch_id: 'main',
      sku_id: activeSku.id,
      variant_code: v.variant_code,
      barcode: v.barcode || null,
      size: v.size || null,
      colour: v.colour || null,
      style: v.style || null,
      season: v.season || null,
      price_override_minor: v.price_override_kes.trim()
        ? Math.round(Number(v.price_override_kes) * 100)
        : null,
      cost_override_minor: v.cost_override_kes.trim()
        ? Math.round(Number(v.cost_override_kes) * 100)
        : null,
      stock_qty: Number(v.stock_qty || 0),
      reorder_level: 0,
      active: v.active,
    }));
    const generated = generateVariantMatrix({
      business_id: 'preview',
      sku_id: activeSku.id,
      sku_code: activeSku.sku_code || activeSku.name,
      input: {
        sizes: parseTokens(sizesInput),
        colours: parseTokens(coloursInput),
        styles: parseTokens(stylesInput),
        seasons: parseTokens(seasonsInput),
        default_stock_qty: 0,
      },
      existing: existingAsRecords,
    });
    if (generated.length === 0) {
      onNotify('Enter at least one Size, Colour, Style, or Season token.', 'err');
      return;
    }
    setVariantRows(
      generated.map((g, idx) => ({
        localId: g.id || `gen_${idx}`,
        id: g.id.startsWith('var_') ? undefined : g.id,
        variant_code: g.variant_code,
        size: g.size || '',
        colour: g.colour || '',
        style: g.style || '',
        season: g.season || '',
        barcode: g.barcode || '',
        price_override_kes:
          g.price_override_minor !== null && g.price_override_minor !== undefined
            ? String(minorIntToKes(g.price_override_minor))
            : '',
        cost_override_kes:
          g.cost_override_minor !== null && g.cost_override_minor !== undefined
            ? String(minorIntToKes(g.cost_override_minor))
            : '',
        stock_qty: String(g.stock_qty),
        active: g.active,
      }))
    );
    onNotify(`Generated ${generated.length} variant combination(s). Review and click Save Variants.`);
  };

  const handleSaveVariants = async () => {
    if (!activeSku) return;
    setSaving(true);
    try {
      await itemModelApi.saveVariants(sessionToken, {
        sku_id: activeSku.id,
        sku_code: activeSku.sku_code,
        replace_all: true,
        variants: variantRows.map((v) => ({
          id: v.id,
          variant_code: v.variant_code.trim(),
          size: v.size.trim() || null,
          colour: v.colour.trim() || null,
          style: v.style.trim() || null,
          season: v.season.trim() || null,
          barcode: v.barcode.trim() || null,
          price_override_kes: v.price_override_kes.trim()
            ? Number(v.price_override_kes)
            : null,
          cost_override_kes: v.cost_override_kes.trim()
            ? Number(v.cost_override_kes)
            : null,
          stock_qty: Math.max(0, Number(v.stock_qty || 0)),
          active: v.active,
        })),
      });
      await onCatalogUpdated(activeSku.id);
      onNotify(`Saved ${variantRows.length} variant(s) for ${activeSku.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save variants', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAddBatch = async () => {
    if (!activeSku) return;
    if (!batchNo.trim()) {
      onNotify('Enter a batch number.', 'err');
      return;
    }
    setSaving(true);
    try {
      const computedExpiry =
        expiryDate.trim() ||
        (shelfLifeDays.trim() && mfgDate.trim()
          ? computeExpiryDateFromShelfLife(mfgDate.trim(), Number(shelfLifeDays)) || ''
          : '');
      await itemModelApi.saveBatch(sessionToken, {
        sku_id: activeSku.id,
        batch_no: batchNo.trim(),
        lot_code: lotCode.trim() || null,
        mfg_date: mfgDate.trim() || null,
        expiry_date: computedExpiry || null,
        shelf_life_days: shelfLifeDays.trim() ? Number(shelfLifeDays) : null,
        qty_on_hand: Math.max(0, Number(batchQty || 0)),
        unit_cost_kes: batchCostKes.trim() ? Number(batchCostKes) : Number(activeSku.cost_price || 0),
      });
      setBatchNo('');
      setLotCode('');
      await onCatalogUpdated(activeSku.id);
      onNotify(`Registered batch for ${activeSku.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to register batch', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSerial = async () => {
    if (!activeSku) return;
    if (!serialNoInput.trim()) {
      onNotify('Enter a serial number or asset code.', 'err');
      return;
    }
    if (imei1Input.trim()) {
      const check = validateImeiLuhn(imei1Input);
      if (!check.valid) {
        onNotify(check.reason || 'Invalid IMEI-1', 'err');
        return;
      }
    }
    setSaving(true);
    try {
      await itemModelApi.saveSerials(sessionToken, {
        sku_id: activeSku.id,
        serials: [
          {
            serial_no: serialNoInput.trim(),
            imei_1: imei1Input.trim() || null,
            imei_2: imei2Input.trim() || null,
            asset_tag: assetTagInput.trim() || null,
            warranty_months: warrantyMonthsInput.trim() ? Number(warrantyMonthsInput) : null,
          },
        ],
      });
      setSerialNoInput('');
      setImei1Input('');
      setImei2Input('');
      setAssetTagInput('');
      await onCatalogUpdated(activeSku.id);
      onNotify(`Registered serial/IMEI unit for ${activeSku.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to register serial unit', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleIssueRental = async () => {
    if (!activeSku) return;
    if (!rentalCustomerName.trim()) {
      onNotify('Enter the customer / hirer name.', 'err');
      return;
    }
    setSaving(true);
    try {
      await itemModelApi.issueRental(sessionToken, {
        sku_id: activeSku.id,
        serial_unit_id: rentalSerialId || null,
        customer_name: rentalCustomerName.trim(),
        customer_phone: rentalCustomerPhone.trim() || undefined,
        due_at: rentalDueAt,
        rate_unit: rentalRateUnit,
        rate_kes: rentalRateKes.trim() ? Number(rentalRateKes) : Number(activeSku.sell_price || 0),
        deposit_kes: rentalDepositKes.trim() ? Number(rentalDepositKes) : 0,
        periods_billed: Math.max(1, Number(rentalPeriods || 1)),
        payment_method: 'cash',
      });
      setRentalCustomerName('');
      setRentalCustomerPhone('');
      setRentalSerialId('');
      await onCatalogUpdated(activeSku.id);
      onNotify(`Issued rental contract & posted deposit journal for ${activeSku.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue rental contract', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleReturnRental = async (contract: ItemRentalContractRecord) => {
    setSaving(true);
    try {
      await itemModelApi.returnRental(sessionToken, {
        contract_id: contract.id,
        damage_fee_kes: 0,
      });
      await onCatalogUpdated(contract.sku_id);
      onNotify(`Settled rental return for ${contract.customer_name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to return rental', 'err');
    } finally {
      setSaving(false);
    }
  };

  const batches: ItemBatchLotRecord[] = activeBundle?.batches || [];
  const serials: ItemSerialUnitRecord[] = activeBundle?.serials || [];
  const rentals: ItemRentalContractRecord[] = activeBundle?.rentals || [];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white border border-[#E2E8F0] rounded-[12px] w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 bg-[#F8FAFC]">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Boxes className="w-5 h-5 text-[#0F5132]" />
              <h2 className="text-base font-bold text-[#0F172A]">
                Item Model, Variants &amp; Unit Conversions
              </h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#ECFDF5] border border-[#A7F3D0] text-[#0F5132]">
                {verticalLabel}
              </span>
            </div>
            <p className="text-xs text-[#64748B] mt-0.5">
              Configure stock dimension, pack conversions, variant matrix, FEFO expiry batches, and serial/rental assets.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-[8px] border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]"
            aria-label="Close configurator"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* SKU selector & enabled vertical capabilities */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <label className="text-xs font-semibold text-[#334155] whitespace-nowrap">
              Target SKU:
            </label>
            <MazeSelect
              value={selectedSkuId}
              onChange={(e) => setSelectedSkuId(e.target.value)}
              className="flex-1 min-w-0 rounded-[8px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A]"
            >
              {skus.length === 0 ? (
                <option value="">No SKUs in inventory yet</option>
              ) : (
                skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code}) — Base: {s.unit} @ {formatKes(s.sell_price)}
                  </option>
                ))
              )}
            </MazeSelect>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            {allowedDims.map((d) => (
              <span
                key={d}
                className="px-1.5 py-0.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155]"
              >
                {d}
              </span>
            ))}
            {capabilities.variant_matrix && (
              <span className="px-1.5 py-0.5 rounded border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]">
                VARIANTS ({capabilities.variant_axes.join('/')})
              </span>
            )}
            {capabilities.fefo_picking && (
              <span className="px-1.5 py-0.5 rounded border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                FEFO
              </span>
            )}
            {capabilities.serial_imei_tracking && (
              <span className="px-1.5 py-0.5 rounded border border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]">
                SERIAL/IMEI
              </span>
            )}
            {capabilities.rental_serialised_assets && (
              <span className="px-1.5 py-0.5 rounded border border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]">
                RENTALS
              </span>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap gap-1.5">
          {availableTabs
            .filter((t) => t.enabled)
            .map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-2 text-xs font-semibold rounded-t-[8px] border border-b-0 transition ${
                  activeTab === t.id
                    ? 'bg-white text-[#0F5132] border-[#E2E8F0]'
                    : 'bg-transparent text-[#64748B] border-transparent hover:text-[#0F172A]'
                }`}
              >
                {t.label}
              </button>
            ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {!activeSku ? (
            <div className="p-8 text-center text-sm text-[#64748B] border border-dashed border-[#CBD5E1] rounded-[10px]">
              Save at least one SKU in Inventory first, then configure unit conversions, variants, batches, or serials here.
            </div>
          ) : (
            <>
              {/* TAB 1: Dimensions, Unit Conversions & Packaging Hierarchy */}
              {activeTab === 'units' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Stock Dimension
                      </label>
                      <MazeSelect
                        value={stockDimension}
                        onChange={(e) => {
                          const dim = e.target.value as StockDimension;
                          setStockDimension(dim);
                          const def = DEFAULT_BASE_UNIT_BY_DIMENSION[dim];
                          setBaseUnit(def);
                          setAllowFractional(dim !== 'UNIT');
                        }}
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                      >
                        {allowedDims.map((dim) => (
                          <option key={dim} value={dim}>
                            {dim}
                          </option>
                        ))}
                      </MazeSelect>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Base Inventory Unit
                      </label>
                      <input
                        type="text"
                        value={baseUnit}
                        list="maze-std-units"
                        onChange={(e) => setBaseUnit(e.target.value)}
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                      />
                      <datalist id="maze-std-units">
                        {STANDARD_MEASUREMENT_UNITS.filter(
                          (u) => u.dimension === stockDimension
                        ).map((u) => (
                          <option key={u.code} value={u.code}>
                            {u.label}
                          </option>
                        ))}
                      </datalist>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Picking / Issue Policy
                      </label>
                      <MazeSelect
                        value={pickingPolicy}
                        onChange={(e) => setPickingPolicy(e.target.value as PickingPolicy)}
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="NONE">Standard (NONE)</option>
                        <option value="FIFO">FIFO (Oldest Receipt First)</option>
                        {capabilities.fefo_picking && (
                          <option value="FEFO">FEFO (Earliest Expiry First)</option>
                        )}
                      </MazeSelect>
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowFractional}
                          onChange={(e) => setAllowFractional(e.target.checked)}
                          className="rounded border-[#CBD5E1]"
                        />
                        Allow fractional qty (e.g. 0.5 kg / 1.25 m)
                      </label>
                    </div>
                  </div>

                  {/* Quick presets */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-[#64748B] flex items-center gap-1">
                        <Scale className="w-3.5 h-3.5" /> Presets:
                      </span>
                      <button
                        type="button"
                        onClick={() => applyQuickPackPreset('carton_dozen_piece')}
                        className="px-2.5 py-1 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A]"
                      >
                        Carton → Dozen → Piece
                      </button>
                      {capabilities.length_stock && (
                        <button
                          type="button"
                          onClick={() => applyQuickPackPreset('roll_metre')}
                          className="px-2.5 py-1 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A]"
                        >
                          Roll (50m) → Metre
                        </button>
                      )}
                      {capabilities.weight_stock && (
                        <button
                          type="button"
                          onClick={() => applyQuickPackPreset('bag_kg')}
                          className="px-2.5 py-1 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A]"
                        >
                          50kg Bag → Kg
                        </button>
                      )}
                      {capabilities.batch_lot_expiry && (
                        <button
                          type="button"
                          onClick={() => applyQuickPackPreset('box_strip_tablet')}
                          className="px-2.5 py-1 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A]"
                        >
                          Box → Strip (10) → Tablet
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConversionRows((prev) => [
                          ...prev,
                          {
                            localId: `c_${Date.now()}`,
                            unit_code: 'carton',
                            unit_label: 'Carton',
                            parent_unit_code: baseUnit,
                            units_per_parent: '12',
                            sell_price_kes: '',
                            cost_price_kes: '',
                            barcode: '',
                            is_default_pos: false,
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A]"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Conversion Unit
                    </button>
                  </div>

                  {/* Conversions Table */}
                  <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Unit Code</th>
                          <th className="px-3 py-2">Display Label</th>
                          <th className="px-3 py-2">Parent Pack</th>
                          <th className="px-3 py-2">Qty / Parent</th>
                          <th className="px-3 py-2">Base Factor</th>
                          <th className="px-3 py-2">POS Price (KES)</th>
                          <th className="px-3 py-2">Cost (KES)</th>
                          <th className="px-3 py-2">Barcode</th>
                          <th className="px-3 py-2 text-center">POS Default</th>
                          <th className="px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {conversionRows.map((row) => {
                          const resolvedNode = packagingPreview.nodes.find(
                            (n) =>
                              n.unit_code.toLowerCase() === row.unit_code.trim().toLowerCase()
                          );
                          return (
                            <tr key={row.localId}>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={row.unit_code}
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, unit_code: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={row.unit_label}
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, unit_label: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-32 rounded border border-[#CBD5E1] px-2 py-1 text-xs"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={row.parent_unit_code}
                                  placeholder="(base)"
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, parent_unit_code: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0.0001"
                                  step="any"
                                  value={row.units_per_parent}
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, units_per_parent: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-20 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2 font-mono text-[#0F5132] font-semibold tabular-nums">
                                {resolvedNode ? `${resolvedNode.to_base_factor} ${baseUnit}` : '—'}
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.sell_price_kes}
                                  placeholder="Auto"
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, sell_price_kes: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.cost_price_kes}
                                  placeholder="Auto"
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, cost_price_kes: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={row.barcode}
                                  placeholder="Pack EAN"
                                  onChange={(e) =>
                                    setConversionRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === row.localId
                                          ? { ...r, barcode: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-28 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2 text-center">
                                <input
                                  type="radio"
                                  name="default_pos_unit"
                                  checked={row.is_default_pos}
                                  onChange={() =>
                                    setConversionRows((prev) =>
                                      prev.map((r) => ({
                                        ...r,
                                        is_default_pos: r.localId === row.localId,
                                      }))
                                    )
                                  }
                                />
                              </td>
                              <td className="px-2 py-2">
                                <button
                                  type="button"
                                  disabled={conversionRows.length <= 1}
                                  onClick={() =>
                                    setConversionRows((prev) =>
                                      prev.filter((r) => r.localId !== row.localId)
                                    )
                                  }
                                  className="p-1 text-[#64748B] hover:text-[#DC2626] disabled:opacity-30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Packaging Hierarchy Visual Chain */}
                  {capabilities.packaging_hierarchy && (
                    <div className="p-3.5 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
                      <p className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-[#0F5132]" />
                        Resolved Packaging Hierarchy
                      </p>
                      {packagingPreview.error ? (
                        <p className="text-xs text-[#DC2626]">{packagingPreview.error}</p>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {packagingPreview.nodes.map((node, i) => (
                            <React.Fragment key={node.unit_code}>
                              {i > 0 && <span className="text-[#94A3B8]">→</span>}
                              <span className="px-2.5 py-1 rounded-[6px] border border-[#CBD5E1] bg-white font-mono">
                                <strong>{node.unit_code}</strong> ({node.to_base_factor} {baseUnit}
                                {node.sell_price_minor
                                  ? ` · ${formatKes(minorIntToKes(node.sell_price_minor))}`
                                  : ''}
                                )
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveUnitsAndProfile}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {saving ? 'Saving...' : 'Save Dimensions & Unit Conversions'}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: Variant Matrix */}
              {activeTab === 'variants' && capabilities.variant_matrix && (
                <div className="space-y-4">
                  <div className="p-4 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                    <p className="text-xs font-semibold text-[#0F172A]">
                      Variant Matrix Builder (comma-separated values per enabled axis)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {capabilities.variant_axes.includes('size') && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Sizes
                          </label>
                          <input
                            type="text"
                            value={sizesInput}
                            onChange={(e) => setSizesInput(e.target.value)}
                            placeholder="e.g. S, M, L, XL or 40, 41, 42"
                            className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {capabilities.variant_axes.includes('colour') && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Colours
                          </label>
                          <input
                            type="text"
                            value={coloursInput}
                            onChange={(e) => setColoursInput(e.target.value)}
                            placeholder="e.g. Black, White, Navy"
                            className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {capabilities.variant_axes.includes('style') && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Styles / Grades
                          </label>
                          <input
                            type="text"
                            value={stylesInput}
                            onChange={(e) => setStylesInput(e.target.value)}
                            placeholder="e.g. Slim Fit, Matte, Heavy"
                            className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                      {capabilities.variant_axes.includes('season') && (
                        <div>
                          <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                            Seasons
                          </label>
                          <input
                            type="text"
                            value={seasonsInput}
                            onChange={(e) => setSeasonsInput(e.target.value)}
                            placeholder="e.g. Long Rains, Term 1, Festive"
                            className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[#64748B]">
                        Generating preserves existing variant stock/prices for matching combinations.
                      </span>
                      <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-[8px] border border-[#CBD5E1] bg-white overflow-hidden text-[11px] font-semibold">
                          <button
                            type="button"
                            onClick={() => setVariantViewMode('grid')}
                            className={`px-2.5 py-1 ${
                              variantViewMode === 'grid'
                                ? 'bg-[#0F172A] text-white'
                                : 'text-[#475569]'
                            }`}
                          >
                            2D Size×Colour Grid
                          </button>
                          <button
                            type="button"
                            onClick={() => setVariantViewMode('table')}
                            className={`px-2.5 py-1 ${
                              variantViewMode === 'table'
                                ? 'bg-[#0F172A] text-white'
                                : 'text-[#475569]'
                            }`}
                          >
                            List View ({variantRows.length})
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handleGenerateMatrix}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] bg-[#1E293B] text-white text-xs font-semibold hover:bg-[#0F172A]"
                        >
                          <RefreshCw className="w-3.5 h-3.5" /> Generate Variant Matrix
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* 2D Size x Colour Bulk Entry Grid */}
                  {variantViewMode === 'grid' && variantRows.length > 0 && (
                    <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
                      {(() => {
                        const sizes = Array.from(
                          new Set(variantRows.map((v) => v.size.trim() || 'One Size'))
                        );
                        const colours = Array.from(
                          new Set(variantRows.map((v) => v.colour.trim() || 'Standard'))
                        );
                        return (
                          <div className="w-full min-w-0 overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                              <tr>
                                <th className="px-3 py-2">Size \ Colour</th>
                                {colours.map((clr) => (
                                  <th key={clr} className="px-3 py-2 text-center">
                                    {clr}
                                  </th>
                                ))}
                                <th className="px-3 py-2 text-right text-[#0F5132]">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {sizes.map((sz) => {
                                const rowSum = colours.reduce((sum, clr) => {
                                  const match = variantRows.find(
                                    (r) =>
                                      (r.size.trim() || 'One Size') === sz &&
                                      (r.colour.trim() || 'Standard') === clr
                                  );
                                  return sum + Math.max(0, Number(match?.stock_qty || 0));
                                }, 0);
                                return (
                                  <tr key={sz}>
                                    <td className="px-3 py-2 font-bold text-[#0F172A] bg-[#F8FAFC]">
                                      {sz}
                                    </td>
                                    {colours.map((clr) => {
                                      const match = variantRows.find(
                                        (r) =>
                                          (r.size.trim() || 'One Size') === sz &&
                                          (r.colour.trim() || 'Standard') === clr
                                      );
                                      return (
                                        <td key={`${sz}:${clr}`} className="px-2 py-1.5 text-center">
                                          {match ? (
                                            <input
                                              type="number"
                                              min="0"
                                              step="1"
                                              value={match.stock_qty}
                                              onChange={(e) =>
                                                setVariantRows((prev) =>
                                                  prev.map((r) =>
                                                    r.localId === match.localId
                                                      ? { ...r, stock_qty: e.target.value }
                                                      : r
                                                  )
                                                )
                                              }
                                              className="w-16 text-center rounded border border-[#CBD5E1] px-1.5 py-1 text-xs font-mono tabular-nums"
                                            />
                                          ) : (
                                            <span className="text-[#CBD5E1]">—</span>
                                          )}
                                        </td>
                                      );
                                    })}
                                    <td className="px-3 py-2 text-right font-mono font-bold text-[#0F5132]">
                                      {rowSum}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {variantViewMode === 'table' && (
                  <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Variant Code</th>
                          <th className="px-3 py-2">Attributes</th>
                          <th className="px-3 py-2">Barcode</th>
                          <th className="px-3 py-2">Price Override (KES)</th>
                          <th className="px-3 py-2">Cost Override (KES)</th>
                          <th className="px-3 py-2">Stock Qty</th>
                          <th className="px-3 py-2 text-center">Active</th>
                          <th className="px-2 py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {variantRows.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-6 text-center text-[#64748B]">
                              No variants defined yet. Enter values above and click Generate Variant Matrix.
                            </td>
                          </tr>
                        ) : (
                          variantRows.map((v) => (
                            <tr key={v.localId}>
                              <td className="px-3 py-2 font-mono">
                                <input
                                  type="text"
                                  value={v.variant_code}
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId
                                          ? { ...r, variant_code: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-36 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2 text-xs text-[#0F172A] font-medium">
                                {formatVariantLabel(v) || '—'}
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={v.barcode}
                                  placeholder="Optional"
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId ? { ...r, barcode: e.target.value } : r
                                      )
                                    )
                                  }
                                  className="w-28 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={v.price_override_kes}
                                  placeholder={String(activeSku.sell_price)}
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId
                                          ? { ...r, price_override_kes: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={v.cost_override_kes}
                                  placeholder={String(activeSku.cost_price)}
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId
                                          ? { ...r, cost_override_kes: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-24 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={v.stock_qty}
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId
                                          ? { ...r, stock_qty: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  className="w-20 rounded border border-[#CBD5E1] px-2 py-1 text-xs font-mono tabular-nums"
                                />
                              </td>
                              <td className="px-3 py-2 text-center">
                                <input
                                  type="checkbox"
                                  checked={v.active}
                                  onChange={(e) =>
                                    setVariantRows((prev) =>
                                      prev.map((r) =>
                                        r.localId === v.localId
                                          ? { ...r, active: e.target.checked }
                                          : r
                                      )
                                    )
                                  }
                                />
                              </td>
                              <td className="px-2 py-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVariantRows((prev) =>
                                      prev.filter((r) => r.localId !== v.localId)
                                    )
                                  }
                                  className="p-1 text-[#64748B] hover:text-[#DC2626]"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  )}

                  {variantViewMode === 'grid' && variantRows.length === 0 && (
                    <div className="p-5 text-center text-xs text-[#64748B] border border-[#E2E8F0] rounded-[10px]">
                      Enter comma-separated Sizes and Colours above and click Generate Variant Matrix to populate the 2D grid.
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving || variantRows.length === 0}
                      onClick={handleSaveVariants}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      {saving ? 'Saving...' : `Save ${variantRows.length} Variant(s)`}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: Batches, Shelf Life & FEFO */}
              {activeTab === 'batches' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                    {capabilities.perishable_shelf_life && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                          Default Perishable Shelf Life (Days)
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={shelfLifeDays}
                          onChange={(e) => setShelfLifeDays(e.target.value)}
                          placeholder="e.g. 7, 30, 365"
                          className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                        Min Remaining Days to Sell
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={minSellRemainingDays}
                        onChange={(e) => setMinSellRemainingDays(e.target.value)}
                        className="w-full rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSaveUnitsAndProfile}
                        className="px-3 py-1.5 rounded-[8px] border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A]"
                      >
                        Update Shelf-Life Rule
                      </button>
                    </div>
                  </div>

                  {/* Register batch form */}
                  <div className="p-4 rounded-[10px] border border-[#E2E8F0] space-y-3">
                    <p className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                      <CalendarClock className="w-4 h-4 text-[#0F5132]" />
                      Receive / Register Batch or Lot
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <input
                        type="text"
                        placeholder="Batch No *"
                        value={batchNo}
                        onChange={(e) => setBatchNo(e.target.value)}
                        className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <input
                        type="text"
                        placeholder="Lot Code"
                        value={lotCode}
                        onChange={(e) => setLotCode(e.target.value)}
                        className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <input
                        type="date"
                        title="Manufacture Date"
                        value={mfgDate}
                        onChange={(e) => setMfgDate(e.target.value)}
                        className="rounded border border-[#CBD5E1] px-2 py-1.5 text-xs"
                      />
                      <input
                        type="date"
                        title="Expiry Date"
                        value={expiryDate}
                        onChange={(e) => setExpiryDate(e.target.value)}
                        className="rounded border border-[#CBD5E1] px-2 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        placeholder="Qty"
                        value={batchQty}
                        onChange={(e) => setBatchQty(e.target.value)}
                        className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleAddBatch}
                        className="rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold px-3 py-1.5"
                      >
                        + Add Batch
                      </button>
                    </div>
                  </div>

                  {/* FEFO Queue & Simulator */}
                  <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                        <tr>
                          <th className="px-3 py-2">Batch No</th>
                          <th className="px-3 py-2">Lot</th>
                          <th className="px-3 py-2">Expiry Date</th>
                          <th className="px-3 py-2">Shelf Status</th>
                          <th className="px-3 py-2">On Hand</th>
                          <th className="px-3 py-2">Unit Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {batches.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-6 text-center text-[#64748B]">
                              No batches recorded for this SKU yet.
                            </td>
                          </tr>
                        ) : (
                          batches.map((b) => {
                            const life = evaluateShelfLifeStatus(b.expiry_date);
                            return (
                              <tr key={b.id}>
                                <td className="px-3 py-2 font-mono font-semibold">{b.batch_no}</td>
                                <td className="px-3 py-2 font-mono text-[#64748B]">
                                  {b.lot_code || '—'}
                                </td>
                                <td className="px-3 py-2 font-mono">
                                  {b.expiry_date || 'No Expiry'}
                                </td>
                                <td className="px-3 py-2">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                      life.health === 'EXPIRED'
                                        ? 'bg-red-100 text-red-700'
                                        : life.health === 'NEAR_EXPIRY'
                                          ? 'bg-amber-100 text-amber-800'
                                          : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {life.health}
                                    {life.days_remaining !== null
                                      ? ` (${life.days_remaining}d)`
                                      : ''}
                                  </span>
                                </td>
                                <td className="px-3 py-2 font-mono tabular-nums">
                                  {b.qty_on_hand} {baseUnit}
                                </td>
                                <td className="px-3 py-2 font-mono tabular-nums">
                                  {formatKes(minorIntToKes(b.unit_cost_minor))}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {fefoSimulation && (
                    <div className="p-3.5 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0F172A]">
                          FEFO Pick Preview (POS auto-suggestion order)
                        </span>
                        <div className="flex items-center gap-2 text-xs">
                          <span>Sim Qty ({baseUnit}):</span>
                          <input
                            type="number"
                            min="1"
                            value={fefoSimQty}
                            onChange={(e) => setFefoSimQty(e.target.value)}
                            className="w-20 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs font-mono"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs">
                        {fefoSimulation.allocations.map((a) => (
                          <span
                            key={a.batch_id}
                            className="px-2.5 py-1 rounded border border-[#A7F3D0] bg-[#ECFDF5] text-[#0F5132] font-mono"
                          >
                            Pick {a.qty_allocated} from <strong>{a.batch_no}</strong> (Exp:{' '}
                            {a.expiry_date || 'N/A'})
                          </span>
                        ))}
                        {fefoSimulation.warnings.map((w, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" /> {w}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: Serials, IMEIs & Rental Assets */}
              {activeTab === 'serials' && (
                <div className="space-y-5">
                  {capabilities.serial_imei_tracking && (
                    <div className="p-4 rounded-[10px] border border-[#E2E8F0] space-y-3">
                      <p className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-[#0F5132]" />
                        Register Serial / IMEI / Asset Unit
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                        <input
                          type="text"
                          placeholder="Serial No *"
                          value={serialNoInput}
                          onChange={(e) => setSerialNoInput(e.target.value)}
                          className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          placeholder="IMEI 1 (15 digits)"
                          value={imei1Input}
                          onChange={(e) => setImei1Input(e.target.value)}
                          className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          placeholder="IMEI 2 (optional)"
                          value={imei2Input}
                          onChange={(e) => setImei2Input(e.target.value)}
                          className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="text"
                          placeholder="Asset Tag"
                          value={assetTagInput}
                          onChange={(e) => setAssetTagInput(e.target.value)}
                          className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="number"
                          placeholder="Warranty (mo)"
                          value={warrantyMonthsInput}
                          onChange={(e) => setWarrantyMonthsInput(e.target.value)}
                          className="rounded border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleAddSerial}
                          className="rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold px-3 py-1.5"
                        >
                          + Register Unit
                        </button>
                      </div>

                      <div className="overflow-x-auto border border-[#E2E8F0] rounded-[8px]">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                            <tr>
                              <th className="px-3 py-2">Serial No</th>
                              <th className="px-3 py-2">IMEI 1</th>
                              <th className="px-3 py-2">Asset Tag</th>
                              <th className="px-3 py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E2E8F0]">
                            {serials.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-4 text-center text-[#64748B]">
                                  No serialised units registered yet.
                                </td>
                              </tr>
                            ) : (
                              serials.map((s) => (
                                <tr key={s.id}>
                                  <td className="px-3 py-1.5 font-mono font-semibold">
                                    {s.serial_no}
                                  </td>
                                  <td className="px-3 py-1.5 font-mono">{s.imei_1 || '—'}</td>
                                  <td className="px-3 py-1.5 font-mono">{s.asset_tag || '—'}</td>
                                  <td className="px-3 py-1.5">
                                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-[10px] font-bold">
                                      {s.status}
                                    </span>
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {capabilities.rental_serialised_assets && (
                    <div className="p-4 rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC] space-y-3">
                      <p className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                        <Package className="w-4 h-4 text-[#0F5132]" />
                        Rental / Serialised Asset Terms &amp; Issue Desk
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155]">
                          <input
                            type="checkbox"
                            checked={isRentalAsset}
                            onChange={(e) => setIsRentalAsset(e.target.checked)}
                          />
                          Enable Rental Hire
                        </label>
                        <MazeSelect
                          value={rentalRateUnit}
                          onChange={(e) => setRentalRateUnit(e.target.value as RentalRateUnit)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="hour">Per Hour</option>
                          <option value="day">Per Day</option>
                          <option value="week">Per Week</option>
                          <option value="month">Per Month</option>
                        </MazeSelect>
                        <input
                          type="number"
                          min="0"
                          placeholder="Hire Rate (KES)"
                          value={rentalRateKes}
                          onChange={(e) => setRentalRateKes(e.target.value)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                        <input
                          type="number"
                          min="0"
                          placeholder="Security Deposit (KES)"
                          value={rentalDepositKes}
                          onChange={(e) => setRentalDepositKes(e.target.value)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-[#E2E8F0]">
                        <input
                          type="text"
                          placeholder="Hirer / Customer Name *"
                          value={rentalCustomerName}
                          onChange={(e) => setRentalCustomerName(e.target.value)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          placeholder="Phone (optional)"
                          value={rentalCustomerPhone}
                          onChange={(e) => setRentalCustomerPhone(e.target.value)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <MazeSelect
                          value={rentalSerialId}
                          onChange={(e) => setRentalSerialId(e.target.value)}
                          className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Any available unit</option>
                          {serials
                            .filter((s) => s.status === 'IN_STOCK')
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.serial_no} {s.asset_tag ? `(${s.asset_tag})` : ''}
                              </option>
                            ))}
                        </MazeSelect>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            min="1"
                            value={rentalPeriods}
                            onChange={(e) => setRentalPeriods(e.target.value)}
                            className="w-16 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs font-mono"
                            title="Periods"
                          />
                          <input
                            type="date"
                            value={rentalDueAt}
                            onChange={(e) => setRentalDueAt(e.target.value)}
                            className="flex-1 rounded border border-[#CBD5E1] bg-white px-2 py-1.5 text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleIssueRental}
                          className="rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold px-3 py-1.5"
                        >
                          Issue Rental
                        </button>
                      </div>

                      {rentals.length > 0 && (
                        <div className="overflow-x-auto border border-[#E2E8F0] rounded-[8px] bg-white">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold text-[#475569]">
                              <tr>
                                <th className="px-3 py-2">Hirer</th>
                                <th className="px-3 py-2">Charge</th>
                                <th className="px-3 py-2">Deposit Held</th>
                                <th className="px-3 py-2">Due</th>
                                <th className="px-3 py-2">Status</th>
                                <th className="px-3 py-2" />
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E2E8F0]">
                              {rentals.map((r) => (
                                <tr key={r.id}>
                                  <td className="px-3 py-2 font-medium">{r.customer_name}</td>
                                  <td className="px-3 py-2 font-mono">
                                    {formatKes(minorIntToKes(r.total_charge_minor))}
                                  </td>
                                  <td className="px-3 py-2 font-mono">
                                    {formatKes(minorIntToKes(r.deposit_minor))}
                                  </td>
                                  <td className="px-3 py-2 font-mono">
                                    {r.due_at.slice(0, 10)}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                                      {r.status}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    {r.status === 'ACTIVE' && (
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleReturnRental(r)}
                                        className="px-2.5 py-1 rounded bg-[#1E293B] text-white text-[11px] font-semibold"
                                      >
                                        Settle Return
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
