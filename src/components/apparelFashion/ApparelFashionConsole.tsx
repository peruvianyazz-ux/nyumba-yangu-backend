import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Gem,
  Grid3X3,
  Layers,
  MapPin,
  RefreshCw,
  Ruler,
  Scissors,
  ShieldCheck,
  Tag,
  Upload,
  Wrench,
} from 'lucide-react';
import {
  apparelFashionApi,
  type ApparelFashionBootstrapResponse,
} from '../../lib/apparelFashionApi.ts';
import { minorIntToKes } from '../../shared/apparelFashion/engine.ts';
import type {
  FashionCollectionStatus,
  FashionMarkdownScope,
  FashionMarkdownType,
  FashionPaymentMethod,
} from '../../shared/apparelFashion/types.ts';

export type ApparelConsoleSubTab =
  | 'grid'
  | 'collections'
  | 'jewellery'
  | 'bespoke'
  | 'holds'
  | 'controls';

interface ApparelFashionConsoleProps {
  sessionToken?: string | null;
  currentActorUid?: string | null;
  verticalName?: string;
  initialSubTab?: ApparelConsoleSubTab;
  requestedNonce?: number;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

const fmtKes = (minor: number) =>
  `KES ${Math.round(minorIntToKes(minor)).toLocaleString('en-KE')}`;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export const ApparelFashionConsole: React.FC<ApparelFashionConsoleProps> = ({
  sessionToken,
  currentActorUid,
  verticalName = 'Apparel, Footwear, Fashion & Jewellery',
  initialSubTab = 'grid',
  requestedNonce,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<ApparelConsoleSubTab>(initialSubTab);
  const [data, setData] = useState<ApparelFashionBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);

  const notify = useCallback(
    (msg: string, tone: 'ok' | 'err' = 'ok') => {
      setBanner({ msg, tone });
      onNotify?.(msg, tone);
    },
    [onNotify]
  );

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apparelFashionApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load Fashion & Apparel desk', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Sub-tab 1: 2D Size x Colour Bulk Grid state
  const [gridBranchId, setGridBranchId] = useState('main');
  const [gridSkuId, setGridSkuId] = useState('');
  const [gridSizesText, setGridSizesText] = useState('S, M, L, XL');
  const [gridColoursText, setGridColoursText] = useState('Black, White, Navy');
  const [gridStyle, setGridStyle] = useState('');
  const [gridSeason, setGridSeason] = useState('');
  const [gridCollectionId, setGridCollectionId] = useState('');
  const [gridPriceKes, setGridPriceKes] = useState('');
  const [gridCostKes, setGridCostKes] = useState('');
  const [gridCounts, setGridCounts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!gridSkuId && data?.skus?.length) {
      setGridSkuId(data.skus[0].id);
    }
    if (!specSkuId && data?.skus?.length) {
      setSpecSkuId(data.skus[0].id);
    }
    if (!resSkuId && data?.skus?.length) {
      setResSkuId(data.skus[0].id);
    }
    if (!valSkuId && data?.skus?.length) {
      setValSkuId(data.skus[0].id);
    }
    if (!adjSkuId && data?.skus?.length) {
      setAdjSkuId(data.skus[0].id);
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const gridSizes = useMemo(
    () =>
      Array.from(
        new Set(
          gridSizesText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, 20),
    [gridSizesText]
  );

  const gridColours = useMemo(
    () =>
      Array.from(
        new Set(
          gridColoursText
            .split(',')
            .map((c) => c.trim())
            .filter(Boolean)
        )
      ).slice(0, 12),
    [gridColoursText]
  );

  // Pre-fill matrix counts from existing variant stock when branch/SKU changes
  useEffect(() => {
    if (!data?.variants || !gridSkuId) return;
    const nextCounts: Record<string, string> = {};
    for (const v of data.variants) {
      if (v.sku_id === gridSkuId && v.branch_id === gridBranchId) {
        const key = `${(v.size || '').trim()}::${(v.colour || '').trim()}`;
        nextCounts[key] = String(v.stock_qty || 0);
      }
    }
    setGridCounts(nextCounts);
  }, [data?.variants, gridSkuId, gridBranchId]);

  const handleSaveBulkGrid = async () => {
    if (!gridSkuId) {
      notify('Select a target SKU first.', 'err');
      return;
    }
    const sku = data?.skus.find((s) => s.id === gridSkuId);
    const cells: Array<{
      size: string;
      colour: string;
      qty: number;
      price_override_kes?: number | null;
      cost_override_kes?: number | null;
    }> = [];
    for (const size of gridSizes) {
      for (const colour of gridColours) {
        const raw = gridCounts[`${size}::${colour}`];
        const qty = Math.max(0, Number(raw || 0));
        cells.push({
          size,
          colour,
          qty,
          price_override_kes: gridPriceKes.trim() ? Number(gridPriceKes) : undefined,
          cost_override_kes: gridCostKes.trim() ? Number(gridCostKes) : undefined,
        });
      }
    }
    if (cells.length === 0) {
      notify('Add at least one Size and one Colour.', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await apparelFashionApi.saveBulkGrid(sessionToken, {
        branch_id: gridBranchId,
        sku_id: gridSkuId,
        sku_code: sku?.sku_code,
        style: gridStyle || undefined,
        season: gridSeason || undefined,
        collection_id: gridCollectionId || undefined,
        cells,
      });
      notify(`Saved ${res.saved_count} size×colour variant(s) on branch ${res.branch_id}.`);
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save bulk matrix', 'err');
    } finally {
      setBusy(false);
    }
  };

  // Sub-tab 2: Collections & Markdowns
  const [colName, setColName] = useState('');
  const [colCode, setColCode] = useState('');
  const [colStyle, setColStyle] = useState('');
  const [colSeason, setColSeason] = useState('Festive / Q4');
  const [colStatus, setColStatus] = useState<FashionCollectionStatus>('ACTIVE');
  const [colTargetPct, setColTargetPct] = useState('75');

  const [mdRuleName, setMdRuleName] = useState('');
  const [mdScope, setMdScope] = useState<FashionMarkdownScope>('COLLECTION');
  const [mdCollectionId, setMdCollectionId] = useState('');
  const [mdSkuId, setMdSkuId] = useState('');
  const [mdCategory, setMdCategory] = useState('');
  const [mdType, setMdType] = useState<FashionMarkdownType>('PERCENT_BPS');
  const [mdDiscountPct, setMdDiscountPct] = useState('20');
  const [mdFixedKes, setMdFixedKes] = useState('');
  const [mdEffFrom, setMdEffFrom] = useState(new Date().toISOString().slice(0, 10));
  const [mdEffTo, setMdEffTo] = useState('');

  // Sub-tab 3: Jewellery Material, Gemstone, Precious Metal Weight & R2 Cert
  const [specSkuId, setSpecSkuId] = useState('');
  const [specMaterial, setSpecMaterial] = useState('18k Yellow Gold & Diamond');
  const [specMetalType, setSpecMetalType] = useState('Gold');
  const [specPurity, setSpecPurity] = useState('18K (750)');
  const [specWeightGrams, setSpecWeightGrams] = useState('4.8');
  const [specGemstone, setSpecGemstone] = useState('Natural Diamond');
  const [specCarat, setSpecCarat] = useState('0.45');
  const [specClarity, setSpecClarity] = useState('VS1 / Excellent');
  const [specHallmark, setSpecHallmark] = useState('');
  const [specCertNo, setSpecCertNo] = useState('');
  const [specCertIssuer, setSpecCertIssuer] = useState('GIA / Kenya Assay');
  const [specAppraisedKes, setSpecAppraisedKes] = useState('');
  const [specHighValue, setSpecHighValue] = useState(true);
  const [specCertDocId, setSpecCertDocId] = useState('');
  const [specCertR2Key, setSpecCertR2Key] = useState('');
  const [specSignedUrl, setSpecSignedUrl] = useState('');

  // Sub-tab 4: Custom Orders (Measurements + Deposit) & Jewellery/Fashion Repairs
  const [coCustomer, setCoCustomer] = useState('');
  const [coPhone, setCoPhone] = useState('');
  const [coPieceType, setCoPieceType] = useState('Bespoke Suit / Ring');
  const [coChestBust, setCoChestBust] = useState('');
  const [coWaist, setCoWaist] = useState('');
  const [coHipLength, setCoHipLength] = useState('');
  const [coRingSize, setCoRingSize] = useState('');
  const [coFabricMetal, setCoFabricMetal] = useState('');
  const [coQuotedKes, setCoQuotedKes] = useState('');
  const [coDepositKes, setCoDepositKes] = useState('');
  const [coPayMethod, setCoPayMethod] = useState<FashionPaymentMethod>('mpesa');
  const [coDueDate, setCoDueDate] = useState('');

  const [repCustomer, setRepCustomer] = useState('');
  const [repPhone, setRepPhone] = useState('');
  const [repDesc, setRepDesc] = useState('');
  const [repServiceType, setRepServiceType] = useState('Ring Resize & Stone Prong');
  const [repWeightIn, setRepWeightIn] = useState('3.2');
  const [repWeightOut, setRepWeightOut] = useState('3.2');
  const [repPartsKes, setRepPartsKes] = useState('500');
  const [repLabourKes, setRepLabourKes] = useState('1500');
  const [repPayMethod, setRepPayMethod] = useState<FashionPaymentMethod>('mpesa');
  const [repPromisedDate, setRepPromisedDate] = useState('');

  // Sub-tab 5: Customer Reservations & Item Valuations/Insurance
  const [resBranchId, setResBranchId] = useState('main');
  const [resCustomer, setResCustomer] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resSkuId, setResSkuId] = useState('');
  const [resVariantId, setResVariantId] = useState('');
  const [resQty, setResQty] = useState('1');
  const [resPriceKes, setResPriceKes] = useState('');
  const [resDepositKes, setResDepositKes] = useState('');
  const [resExpires, setResExpires] = useState(
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10)
  );

  const [valSkuId, setValSkuId] = useState('');
  const [valSerialCert, setValSerialCert] = useState('');
  const [valAppraiser, setValAppraiser] = useState('');
  const [valAppraisedKes, setValAppraisedKes] = useState('');
  const [valInsuredKes, setValInsuredKes] = useState('');
  const [valInsurer, setValInsurer] = useState('');
  const [valPolicyNo, setValPolicyNo] = useState('');
  const [valPolicyExpiry, setValPolicyExpiry] = useState('');
  const [valDocId, setValDocId] = useState('');
  const [valR2Key, setValR2Key] = useState('');

  // Sub-tab 6: High-Value Stock Adjustments
  const [adjBranchId, setAdjBranchId] = useState('main');
  const [adjSkuId, setAdjSkuId] = useState('');
  const [adjVariantId, setAdjVariantId] = useState('');
  const [adjQtyDelta, setAdjQtyDelta] = useState('-1');
  const [adjUnitValueKes, setAdjUnitValueKes] = useState('');
  const [adjReasonCode, setAdjReasonCode] = useState('HIGH_VALUE_COUNT_VARIANCE');
  const [adjNotes, setAdjNotes] = useState('');

  const handleUploadDoc = async (
    file: File,
    target: 'spec' | 'valuation',
    linkedEntity: string
  ) => {
    setBusy(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const uploaded = await apparelFashionApi.uploadCertificateDoc(sessionToken, {
        filename: file.name,
        data_url: dataUrl,
        linked_entity: linkedEntity,
      });
      if (target === 'spec') {
        setSpecCertDocId(uploaded.document.id);
        setSpecCertR2Key(uploaded.document.r2_key);
        setSpecSignedUrl(uploaded.signed_url);
      } else {
        setValDocId(uploaded.document.id);
        setValR2Key(uploaded.document.r2_key);
      }
      notify(`Uploaded ${file.name} to ${uploaded.storage_backend.toUpperCase()} storage.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Document upload failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-center text-sm text-[#64748B]">
        Loading {verticalName} workspace...
      </div>
    );
  }

  const branches = data?.branches || [{ id: 'main', code: 'MAIN', name: 'Main Branch' }];
  const skus = data?.skus || [];
  const sellThrough = data?.sell_through;
  const pendingApprovals = (data?.stock_adjustments || []).filter(
    (a) => a.status === 'PENDING_APPROVAL'
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Gem className="w-5 h-5 text-[#7C3AED]" />
            <h3 className="text-base font-bold text-[#0F172A]">
              Apparel, Footwear, Fashion &amp; Jewellery Desk
            </h3>
            {pendingApprovals.length > 0 && (
              <span className="px-2 py-0.5 text-[11px] font-bold rounded bg-[#FEF3C7] text-[#92400E] border border-[#FCD34D]">
                {pendingApprovals.length} Pending High-Value Approval(s)
              </span>
            )}
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            Size×colour grids, collections &amp; markdowns, R2 certificates, custom orders, repairs,
            reservations, valuations &amp; controlled high-value adjustments.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] border border-[#CBD5E1] bg-white text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {banner && (
        <div
          className={`px-3.5 py-2.5 rounded-[8px] border text-xs font-medium flex items-center justify-between ${
            banner.tone === 'err'
              ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
              : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
          }`}
        >
          <span>{banner.msg}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-[11px] underline ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2E8F0] pb-2">
        {[
          { id: 'grid', label: 'Size × Colour & Multi-Branch', icon: Grid3X3 },
          { id: 'collections', label: 'Collections & Markdowns', icon: Tag },
          { id: 'jewellery', label: 'Specs, Metal Weight & R2 Certs', icon: Gem },
          { id: 'bespoke', label: 'Custom Orders & Repairs', icon: Scissors },
          { id: 'holds', label: 'Reservations & Valuations', icon: ShieldCheck },
          { id: 'controls', label: 'Sell-Through & Approvals', icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as ApparelConsoleSubTab)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Size x Colour Bulk Grid & Multi-Location Stock */}
      {subTab === 'grid' && (
        <div className="space-y-4">
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
                <Grid3X3 className="w-4 h-4 text-[#0F5132]" />
                Bulk Size × Colour Entry Grid (Per Branch)
              </h4>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setGridSizesText('XS, S, M, L, XL, XXL')}
                  className="px-2 py-1 text-[11px] rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9]"
                >
                  Clothing (XS–XXL)
                </button>
                <button
                  type="button"
                  onClick={() => setGridSizesText('38, 39, 40, 41, 42, 43, 44, 45')}
                  className="px-2 py-1 text-[11px] rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9]"
                >
                  Shoes (38–45)
                </button>
                <button
                  type="button"
                  onClick={() => setGridSizesText('16, 17, 18, 19, 20')}
                  className="px-2 py-1 text-[11px] rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9]"
                >
                  Ring Sizes (16–20)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Branch / Store Location
                </label>
                <MazeSelect
                  value={gridBranchId}
                  onChange={(e) => setGridBranchId(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Product SKU
                </label>
                <MazeSelect
                  value={gridSkuId}
                  onChange={(e) => setGridSkuId(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
                >
                  {skus.length === 0 ? (
                    <option value="">Create an item in Inventory first</option>
                  ) : (
                    skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.sku_code})
                      </option>
                    ))
                  )}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Sizes (comma-separated)
                </label>
                <input
                  type="text"
                  value={gridSizesText}
                  onChange={(e) => setGridSizesText(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Colours / Finishes (comma-separated)
                </label>
                <input
                  type="text"
                  value={gridColoursText}
                  onChange={(e) => setGridColoursText(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Style / Fit
                </label>
                <input
                  type="text"
                  value={gridStyle}
                  onChange={(e) => setGridStyle(e.target.value)}
                  placeholder="e.g. Slim Fit, Solitaire"
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Season / Drop
                </label>
                <input
                  type="text"
                  value={gridSeason}
                  onChange={(e) => setGridSeason(e.target.value)}
                  placeholder="e.g. Holiday 2026"
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                  Collection Tag
                </label>
                <MazeSelect
                  value={gridCollectionId}
                  onChange={(e) => setGridCollectionId(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
                >
                  <option value="">None / Core Stock</option>
                  {(data?.collections || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.season_name})
                    </option>
                  ))}
                </MazeSelect>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    Price Override
                  </label>
                  <input
                    type="number"
                    value={gridPriceKes}
                    onChange={(e) => setGridPriceKes(e.target.value)}
                    placeholder="KES"
                    className="w-full rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                    Cost Override
                  </label>
                  <input
                    type="number"
                    value={gridCostKes}
                    onChange={(e) => setGridCostKes(e.target.value)}
                    placeholder="KES"
                    className="w-full rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Interactive 2D Grid */}
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="px-3 py-2 font-semibold text-[#334155]">Size \ Colour</th>
                    {gridColours.map((c) => (
                      <th key={c} className="px-3 py-2 font-semibold text-[#334155] text-center">
                        {c}
                      </th>
                    ))}
                    <th className="px-3 py-2 font-semibold text-[#0F5132] text-right">Row Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {gridSizes.map((size) => {
                    const rowSum = gridColours.reduce(
                      (acc, colour) => acc + Math.max(0, Number(gridCounts[`${size}::${colour}`] || 0)),
                      0
                    );
                    return (
                      <tr key={size}>
                        <td className="px-3 py-2 font-bold text-[#0F172A] bg-[#F8FAFC]">{size}</td>
                        {gridColours.map((colour) => {
                          const key = `${size}::${colour}`;
                          return (
                            <td key={key} className="px-2 py-1.5 text-center">
                              <input
                                type="number"
                                min="0"
                                step="1"
                                value={gridCounts[key] ?? ''}
                                placeholder="0"
                                onChange={(e) =>
                                  setGridCounts((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="w-16 text-center rounded border border-[#CBD5E1] px-1.5 py-1 text-xs font-mono tabular-nums"
                              />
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

            <div className="flex justify-end">
              <Allow need="inventory.adjust"><button
                type="button"
                disabled={busy || !gridSkuId}
                onClick={handleSaveBulkGrid}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[8px] bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                Save Size × Colour Matrix for {gridBranchId}
              </button></Allow>
            </div>
          </div>

          {/* Multi-Location Stock Table */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#1D4ED8]" />
              Multi-Location Variant Stock Overview ({data?.multi_location?.length || 0} SKUs/Variants)
            </h4>
            <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                  <tr>
                    <th className="px-3 py-2">Variant</th>
                    <th className="px-3 py-2">Size / Colour</th>
                    <th className="px-3 py-2 text-right">On Hand</th>
                    <th className="px-3 py-2 text-right">Reserved</th>
                    <th className="px-3 py-2 text-right">Available</th>
                    <th className="px-3 py-2">By Branch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(data?.multi_location || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-[#64748B]">
                        Save a size×colour matrix above to track multi-branch variant inventory.
                      </td>
                    </tr>
                  ) : (
                    (data?.multi_location || []).slice(0, 60).map((row) => (
                      <tr key={`${row.sku_id}:${row.variant_code}`}>
                        <td className="px-3 py-2 font-mono font-semibold text-[#0F172A]">
                          {row.variant_code}
                        </td>
                        <td className="px-3 py-2 text-[#334155]">
                          {[row.size, row.colour, row.style].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">{row.total_on_hand}</td>
                        <td className="px-3 py-2 text-right font-mono text-[#B45309]">
                          {row.total_reserved}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-[#0F5132]">
                          {row.total_available}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {row.branches.map((b) => (
                              <span
                                key={b.variant_id}
                                className="px-1.5 py-0.5 rounded bg-[#F1F5F9] border border-[#CBD5E1] text-[10px] font-mono"
                              >
                                {b.branch_id}: {b.available_qty}/{b.stock_qty}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Collections & Effective-Dated Markdowns */}
      {subTab === 'collections' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Style & Season Collections */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#0F5132]" />
              Style &amp; Season Collections
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={colName}
                onChange={(e) => setColName(e.target.value)}
                placeholder="Collection Name (e.g. Festive Gold Drop)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={colCode}
                onChange={(e) => setColCode(e.target.value)}
                placeholder="Code (e.g. COL-2026-Q4)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={colSeason}
                onChange={(e) => setColSeason(e.target.value)}
                placeholder="Season (e.g. Festive / Rains)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={colStyle}
                onChange={(e) => setColStyle(e.target.value)}
                placeholder="Style Tag (e.g. Resortwear / Bridal)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <MazeSelect
                value={colStatus}
                onChange={(e) => setColStatus(e.target.value as FashionCollectionStatus)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="PLANNED">PLANNED</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="CLEARANCE">CLEARANCE</option>
                <option value="ARCHIVED">ARCHIVED</option>
              </MazeSelect>
              <input
                type="number"
                value={colTargetPct}
                onChange={(e) => setColTargetPct(e.target.value)}
                placeholder="Target Sell-Through %"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <Allow need="inventory.adjust"><button
              type="button"
              disabled={busy || !colName.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.saveCollection(sessionToken, {
                    name: colName.trim(),
                    collection_code: colCode.trim() || undefined,
                    season_name: colSeason.trim() || 'All-Season',
                    style_tag: colStyle.trim() || undefined,
                    status: colStatus,
                    target_sell_through_bps: Math.round(Number(colTargetPct || 75) * 100),
                  });
                  setColName('');
                  setColCode('');
                  notify('Saved style & season collection.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to save collection', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-[8px] bg-[#0F5132] text-white text-xs font-semibold disabled:opacity-50"
            >
              Save Collection
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.collections || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No collections created yet.</p>
              ) : (
                (data?.collections || []).map((c) => (
                  <div key={c.id} className="p-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {c.name}{' '}
                        <span className="font-mono text-[11px] text-[#64748B]">
                          ({c.collection_code})
                        </span>
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {c.season_name} {c.year} · Style: {c.style_tag || 'General'} · Target{' '}
                        {(c.target_sell_through_bps / 100).toFixed(0)}%
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[10px] font-bold">
                      {c.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Markdown Scheduling */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-[#B45309]" />
              Markdown Scheduling &amp; Clearance Pricing
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={mdRuleName}
                onChange={(e) => setMdRuleName(e.target.value)}
                placeholder="Rule Name (e.g. End of Season 25% Off)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <MazeSelect
                value={mdScope}
                onChange={(e) => setMdScope(e.target.value as FashionMarkdownScope)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="COLLECTION">By Collection</option>
                <option value="SKU">Single SKU</option>
                <option value="CATEGORY">By Category</option>
              </MazeSelect>

              {mdScope === 'COLLECTION' && (
                <MazeSelect
                  value={mdCollectionId}
                  onChange={(e) => setMdCollectionId(e.target.value)}
                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white sm:col-span-2"
                >
                  <option value="">Select Collection...</option>
                  {(data?.collections || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.season_name})
                    </option>
                  ))}
                </MazeSelect>
              )}
              {mdScope === 'SKU' && (
                <MazeSelect
                  value={mdSkuId}
                  onChange={(e) => setMdSkuId(e.target.value)}
                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white sm:col-span-2"
                >
                  <option value="">Select SKU...</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.sku_code})
                    </option>
                  ))}
                </MazeSelect>
              )}
              {mdScope === 'CATEGORY' && (
                <input
                  type="text"
                  value={mdCategory}
                  onChange={(e) => setMdCategory(e.target.value)}
                  placeholder="Exact Category Name"
                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs sm:col-span-2"
                />
              )}

              <MazeSelect
                value={mdType}
                onChange={(e) => setMdType(e.target.value as FashionMarkdownType)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="PERCENT_BPS">% Discount</option>
                <option value="FIXED_PRICE_MINOR">Fixed Promo Price (KES)</option>
              </MazeSelect>
              {mdType === 'PERCENT_BPS' ? (
                <input
                  type="number"
                  value={mdDiscountPct}
                  onChange={(e) => setMdDiscountPct(e.target.value)}
                  placeholder="Discount %"
                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                />
              ) : (
                <input
                  type="number"
                  value={mdFixedKes}
                  onChange={(e) => setMdFixedKes(e.target.value)}
                  placeholder="Promo Price (KES)"
                  className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                />
              )}
              <input
                type="date"
                value={mdEffFrom}
                onChange={(e) => setMdEffFrom(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                value={mdEffTo}
                onChange={(e) => setMdEffTo(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>

            <Allow need="sales.discount"><button
              type="button"
              disabled={busy || !mdRuleName.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.saveMarkdown(sessionToken, {
                    rule_name: mdRuleName.trim(),
                    scope_type: mdScope,
                    collection_id: mdScope === 'COLLECTION' ? mdCollectionId : undefined,
                    sku_id: mdScope === 'SKU' ? mdSkuId : undefined,
                    category_name: mdScope === 'CATEGORY' ? mdCategory : undefined,
                    markdown_type: mdType,
                    discount_bps:
                      mdType === 'PERCENT_BPS' ? Math.round(Number(mdDiscountPct || 0) * 100) : 0,
                    promo_price_kes:
                      mdType === 'FIXED_PRICE_MINOR' ? Number(mdFixedKes || 0) : undefined,
                    effective_from: mdEffFrom,
                    effective_to: mdEffTo || undefined,
                  });
                  setMdRuleName('');
                  notify('Scheduled markdown rule.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to schedule markdown', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-3.5 py-1.5 rounded-[8px] bg-[#B45309] text-white text-xs font-semibold disabled:opacity-50"
            >
              Schedule Markdown
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.markdowns || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No markdown schedules yet.</p>
              ) : (
                (data?.markdowns || []).map((m) => (
                  <div key={m.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">{m.rule_name}</p>
                      <p className="text-[11px] text-[#64748B]">
                        {m.scope_type} ·{' '}
                        {m.markdown_type === 'FIXED_PRICE_MINOR'
                          ? `Fixed ${fmtKes(m.promo_price_minor || 0)}`
                          : `${(m.discount_bps / 100).toFixed(1)}% off`}{' '}
                        · From {m.effective_from} {m.effective_to ? `to ${m.effective_to}` : ''}
                      </p>
                    </div>
                    <Allow need="sales.discount"><button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const r = await apparelFashionApi.applyMarkdown(sessionToken, m.id);
                          notify(`Applied markdown to ${r.updated_variants} variant(s).`);
                          await loadData();
                        } catch (err) {
                          notify(
                            err instanceof Error ? err.message : 'Failed to apply markdown',
                            'err'
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-[#1E293B] text-white text-[11px] font-semibold"
                    >
                      Apply Now
                    </button></Allow>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Material, Gemstone, Precious-Metal Weight & R2 Certificates */}
      {subTab === 'jewellery' && (
        <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-4">
          <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
            <Gem className="w-4 h-4 text-[#7C3AED]" />
            Material, Gemstone, Precious-Metal Weight &amp; R2 Authenticity Certificates
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Product SKU
              </label>
              <MazeSelect
                value={specSkuId}
                onChange={(e) => setSpecSkuId(e.target.value)}
                className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Material Specification
              </label>
              <input
                type="text"
                value={specMaterial}
                onChange={(e) => setSpecMaterial(e.target.value)}
                className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Precious Metal &amp; Karat Purity
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={specMetalType}
                  onChange={(e) => setSpecMetalType(e.target.value)}
                  placeholder="Gold/Silver"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={specPurity}
                  onChange={(e) => setSpecPurity(e.target.value)}
                  placeholder="18K / 925"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Precious-Metal Weight (grams)
              </label>
              <input
                type="number"
                step="0.01"
                value={specWeightGrams}
                onChange={(e) => setSpecWeightGrams(e.target.value)}
                className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Gemstone Type
              </label>
              <input
                type="text"
                value={specGemstone}
                onChange={(e) => setSpecGemstone(e.target.value)}
                className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Gemstone Carats &amp; Cut/Clarity
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="number"
                  step="0.01"
                  value={specCarat}
                  onChange={(e) => setSpecCarat(e.target.value)}
                  placeholder="Carat"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  value={specClarity}
                  onChange={(e) => setSpecClarity(e.target.value)}
                  placeholder="VS1 / Round"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Hallmark &amp; Certificate No
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={specHallmark}
                  onChange={(e) => setSpecHallmark(e.target.value)}
                  placeholder="Hallmark"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  value={specCertNo}
                  onChange={(e) => setSpecCertNo(e.target.value)}
                  placeholder="GIA / Cert #"
                  className="rounded-[8px] border border-[#CBD5E1] px-2 py-1.5 text-xs font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#475569] mb-1">
                Appraised Value (KES) &amp; Control
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  value={specAppraisedKes}
                  onChange={(e) => setSpecAppraisedKes(e.target.value)}
                  placeholder="KES"
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                />
                <label className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={specHighValue}
                    onChange={(e) => setSpecHighValue(e.target.checked)}
                  />
                  High-Value
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-[10px] bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-white border border-[#CBD5E1] font-semibold cursor-pointer hover:bg-[#F1F5F9]">
                <Upload className="w-3.5 h-3.5 text-[#7C3AED]" />
                Upload Authenticity Certificate (R2)
                <input
                  type="file"
                  accept=".pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadDoc(f, 'spec', `jewellery_cert:${specSkuId}`);
                  }}
                />
              </label>
              {specCertR2Key && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#0F5132]">
                  <FileCheck2 className="w-3.5 h-3.5" />
                  Stored: {specCertDocId}
                </span>
              )}
              {specSignedUrl && (
                <a
                  href={specSignedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-semibold text-[#1D4ED8] underline"
                >
                  Open R2 Certificate
                </a>
              )}
            </div>

            <Allow need="inventory.adjust"><button
              type="button"
              disabled={busy || !specSkuId}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.saveJewellerySpec(sessionToken, {
                    sku_id: specSkuId,
                    material_type: specMaterial,
                    metal_type: specMetalType,
                    metal_purity_karat: specPurity,
                    precious_metal_weight_grams: Number(specWeightGrams || 0),
                    gemstone_type: specGemstone,
                    gemstone_carat: Number(specCarat || 0),
                    gemstone_cut_clarity: specClarity,
                    hallmark_no: specHallmark || undefined,
                    certificate_no: specCertNo || undefined,
                    certificate_issuer: specCertIssuer || undefined,
                    certificate_doc_id: specCertDocId || undefined,
                    certificate_r2_key: specCertR2Key || undefined,
                    appraised_value_kes: Number(specAppraisedKes || 0),
                    is_high_value: specHighValue,
                  });
                  notify('Saved material, gemstone & R2 certificate specification.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to save spec', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-[8px] bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50"
            >
              Save Jewellery / Fashion Spec
            </button></Allow>
          </div>

          <div className="overflow-x-auto border border-[#E2E8F0] rounded-[10px]">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]">
                <tr>
                  <th className="px-3 py-2">Material &amp; Metal</th>
                  <th className="px-3 py-2">Weight (g)</th>
                  <th className="px-3 py-2">Gemstone &amp; Carat</th>
                  <th className="px-3 py-2">Cert / R2 Doc</th>
                  <th className="px-3 py-2 text-right">Appraised</th>
                  <th className="px-3 py-2">High-Value Guard</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {(data?.jewellery_specs || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-5 text-center text-[#64748B]">
                      No material/gemstone specs recorded yet.
                    </td>
                  </tr>
                ) : (
                  (data?.jewellery_specs || []).map((sp) => (
                    <tr key={sp.id}>
                      <td className="px-3 py-2">
                        <p className="font-semibold text-[#0F172A]">{sp.material_type}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {[sp.metal_type, sp.metal_purity_karat, sp.hallmark_no]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </td>
                      <td className="px-3 py-2 font-mono">{sp.precious_metal_weight_grams} g</td>
                      <td className="px-3 py-2">
                        {sp.gemstone_type || '—'}{' '}
                        {sp.gemstone_carat > 0 ? `(${sp.gemstone_carat} ct)` : ''}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {sp.certificate_no || '—'}
                        {sp.certificate_r2_key && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46]">
                            R2 PDF/IMG
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        {fmtKes(sp.appraised_value_minor)}
                      </td>
                      <td className="px-3 py-2">
                        {sp.is_high_value ? (
                          <span className="px-2 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold">
                            APPROVAL REQUIRED
                          </span>
                        ) : (
                          <span className="text-[#64748B] text-[11px]">Standard</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Custom Orders (Measurements + Deposits) & Repairs */}
      {subTab === 'bespoke' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Custom Orders */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Ruler className="w-4 h-4 text-[#0F5132]" />
              Custom Orders with Measurements &amp; Deposits
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={coCustomer}
                onChange={(e) => setCoCustomer(e.target.value)}
                placeholder="Customer Name"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coPhone}
                onChange={(e) => setCoPhone(e.target.value)}
                placeholder="Phone (07xx...)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coPieceType}
                onChange={(e) => setCoPieceType(e.target.value)}
                placeholder="Garment / Bespoke Piece Type"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="text"
                value={coChestBust}
                onChange={(e) => setCoChestBust(e.target.value)}
                placeholder="Chest/Bust (in/cm)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coWaist}
                onChange={(e) => setCoWaist(e.target.value)}
                placeholder="Waist / Wrist (cm)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coHipLength}
                onChange={(e) => setCoHipLength(e.target.value)}
                placeholder="Hip / Sleeve / Length"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coRingSize}
                onChange={(e) => setCoRingSize(e.target.value)}
                placeholder="Ring Size / Shoe Last"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={coFabricMetal}
                onChange={(e) => setCoFabricMetal(e.target.value)}
                placeholder="Fabric / Precious Metal Notes"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="number"
                value={coQuotedKes}
                onChange={(e) => setCoQuotedKes(e.target.value)}
                placeholder="Quoted Total (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={coDepositKes}
                onChange={(e) => setCoDepositKes(e.target.value)}
                placeholder="Deposit Paid (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <MazeSelect
                value={coPayMethod}
                onChange={(e) => setCoPayMethod(e.target.value as FashionPaymentMethod)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
              </MazeSelect>
              <input
                type="date"
                value={coDueDate}
                onChange={(e) => setCoDueDate(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>

            <Allow need="sales.create"><button
              type="button"
              disabled={busy || !coCustomer.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.createCustomOrder(sessionToken, {
                    customer_name: coCustomer.trim(),
                    customer_phone: coPhone.trim() || undefined,
                    garment_or_piece_type: coPieceType.trim(),
                    measurements: {
                      chest_bust: coChestBust,
                      waist_wrist: coWaist,
                      hip_length: coHipLength,
                      ring_shoe_size: coRingSize,
                    },
                    fabric_or_metal_notes: coFabricMetal || undefined,
                    quoted_total_kes: Number(coQuotedKes || 0),
                    deposit_paid_kes: Number(coDepositKes || 0),
                    payment_method: coPayMethod,
                    due_date: coDueDate || undefined,
                  });
                  setCoCustomer('');
                  setCoDepositKes('');
                  notify('Saved custom order & posted deposit retainer journal.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to create custom order', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-[8px] bg-[#0F5132] text-white text-xs font-semibold disabled:opacity-50"
            >
              Book Custom Order &amp; Post Deposit
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.custom_orders || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No custom orders yet.</p>
              ) : (
                (data?.custom_orders || []).map((o) => (
                  <div key={o.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {o.order_no} · {o.customer_name} ({o.garment_or_piece_type})
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Total {fmtKes(o.quoted_total_minor)} · Deposit{' '}
                        {fmtKes(o.deposit_paid_minor)} · Bal {fmtKes(o.balance_due_minor)}
                      </p>
                    </div>
                    {o.status !== 'COMPLETED' ? (
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await apparelFashionApi.settleCustomOrder(sessionToken, o.id, {
                              status: 'COMPLETED',
                              payment_method: o.payment_method,
                            });
                            notify(`Completed ${o.order_no} & posted balance GL journal.`);
                            await loadData();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Settlement failed', 'err');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-[#1D4ED8] text-white text-[11px] font-semibold"
                      >
                        Deliver &amp; Settle
                      </button></Allow>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10px] font-bold">
                        COMPLETED
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Repair Services */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-[#B45309]" />
              Jewellery, Watch &amp; Tailoring Repair Services
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={repCustomer}
                onChange={(e) => setRepCustomer(e.target.value)}
                placeholder="Customer Name"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={repPhone}
                onChange={(e) => setRepPhone(e.target.value)}
                placeholder="Phone"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={repDesc}
                onChange={(e) => setRepDesc(e.target.value)}
                placeholder="Item Description (e.g. 18k Gold Signet Ring)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <input
                type="text"
                value={repServiceType}
                onChange={(e) => setRepServiceType(e.target.value)}
                placeholder="Repair / Alteration Service"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs sm:col-span-2"
              />
              <div>
                <label className="block text-[10px] text-[#64748B] mb-0.5">
                  Metal Weight In (g)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={repWeightIn}
                  onChange={(e) => setRepWeightIn(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#64748B] mb-0.5">
                  Expected Weight Out (g)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={repWeightOut}
                  onChange={(e) => setRepWeightOut(e.target.value)}
                  className="w-full rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <input
                type="number"
                value={repPartsKes}
                onChange={(e) => setRepPartsKes(e.target.value)}
                placeholder="Parts / Solder KES"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={repLabourKes}
                onChange={(e) => setRepLabourKes(e.target.value)}
                placeholder="Labour Charge KES"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <MazeSelect
                value={repPayMethod}
                onChange={(e) => setRepPayMethod(e.target.value as FashionPaymentMethod)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
              </MazeSelect>
              <input
                type="date"
                value={repPromisedDate}
                onChange={(e) => setRepPromisedDate(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>

            <Allow need="sales.create"><button
              type="button"
              disabled={busy || !repCustomer.trim() || !repDesc.trim()}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.createRepairOrder(sessionToken, {
                    customer_name: repCustomer.trim(),
                    customer_phone: repPhone.trim() || undefined,
                    item_description: repDesc.trim(),
                    service_type: repServiceType.trim(),
                    metal_weight_in_grams: Number(repWeightIn || 0),
                    metal_weight_out_grams: Number(repWeightOut || 0),
                    parts_cost_kes: Number(repPartsKes || 0),
                    labour_charge_kes: Number(repLabourKes || 0),
                    payment_method: repPayMethod,
                    promised_date: repPromisedDate || undefined,
                  });
                  setRepCustomer('');
                  setRepDesc('');
                  notify('Logged repair service ticket.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to log repair', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-[8px] bg-[#B45309] text-white text-xs font-semibold disabled:opacity-50"
            >
              Intake Repair Ticket
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.repairs || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No active repairs.</p>
              ) : (
                (data?.repairs || []).map((r) => (
                  <div key={r.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {r.repair_no} · {r.item_description}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {r.customer_name} · Metal {r.metal_weight_in_grams}g→
                        {r.metal_weight_out_grams}g · {fmtKes(r.total_charge_minor)}
                      </p>
                    </div>
                    {r.status !== 'COMPLETED' ? (
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await apparelFashionApi.completeRepairOrder(sessionToken, r.id, {
                              payment_method: r.payment_method,
                            });
                            notify(`Completed repair ${r.repair_no} & posted GL journal.`);
                            await loadData();
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Completion failed', 'err');
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold"
                      >
                        Complete &amp; Bill
                      </button></Allow>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[10px] font-bold">
                        BILLED
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: Customer Reservations & Item Valuations/Insurance */}
      {subTab === 'holds' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Customer Reservations */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <ClipboardCheck className="w-4 h-4 text-[#1D4ED8]" />
              Customer Reservations &amp; Branch Layaway Holds
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <MazeSelect
                value={resBranchId}
                onChange={(e) => setResBranchId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    Hold at: {b.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={resSkuId}
                onChange={(e) => setResSkuId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={resVariantId}
                onChange={(e) => setResVariantId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white sm:col-span-2"
              >
                <option value="">Whole SKU (or choose Size/Colour variant)</option>
                {(data?.variants || [])
                  .filter((v) => v.sku_id === resSkuId && v.branch_id === resBranchId)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.variant_code} ({[v.size, v.colour].filter(Boolean).join('/')}) — On hand:{' '}
                      {v.stock_qty - v.reserved_qty}
                    </option>
                  ))}
              </MazeSelect>
              <input
                type="text"
                value={resCustomer}
                onChange={(e) => setResCustomer(e.target.value)}
                placeholder="Customer Name"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={resPhone}
                onChange={(e) => setResPhone(e.target.value)}
                placeholder="Phone"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={resQty}
                onChange={(e) => setResQty(e.target.value)}
                placeholder="Qty"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={resPriceKes}
                onChange={(e) => setResPriceKes(e.target.value)}
                placeholder="Hold Price (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={resDepositKes}
                onChange={(e) => setResDepositKes(e.target.value)}
                placeholder="Deposit Paid (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="date"
                value={resExpires}
                onChange={(e) => setResExpires(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
            </div>

            <Allow need="sales.create"><button
              type="button"
              disabled={busy || !resCustomer.trim() || !resSkuId}
              onClick={async () => {
                const sku = skus.find((s) => s.id === resSkuId);
                setBusy(true);
                try {
                  await apparelFashionApi.createReservation(sessionToken, {
                    branch_id: resBranchId,
                    customer_name: resCustomer.trim(),
                    customer_phone: resPhone.trim() || undefined,
                    sku_id: resSkuId,
                    variant_id: resVariantId || undefined,
                    item_name: sku?.name || resSkuId,
                    qty: Math.max(1, Number(resQty || 1)),
                    reserved_price_kes: Number(resPriceKes || 0),
                    deposit_kes: Number(resDepositKes || 0),
                    expires_at: resExpires,
                  });
                  setResCustomer('');
                  setResDepositKes('');
                  notify('Created customer reservation & locked variant stock.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to reserve item', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-[8px] bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-50"
            >
              Reserve Item
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.reservations || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No reservations yet.</p>
              ) : (
                (data?.reservations || []).map((r) => (
                  <div key={r.id} className="p-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {r.reservation_no} · {r.customer_name} ({r.item_name} × {r.qty})
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Branch {r.branch_id} · Deposit {fmtKes(r.deposit_minor)} · Expires{' '}
                        {r.expires_at}
                      </p>
                    </div>
                    {r.status === 'ACTIVE' ? (
                      <div className="flex gap-1">
                        <Allow need="sales.create"><button
                          type="button"
                          onClick={async () => {
                            await apparelFashionApi.updateReservationStatus(
                              sessionToken,
                              r.id,
                              'CONVERTED'
                            );
                            await loadData();
                          }}
                          className="px-2 py-1 rounded bg-[#0F5132] text-white text-[10px] font-semibold"
                        >
                          Convert
                        </button></Allow>
                        <Allow need="sales.create"><button
                          type="button"
                          onClick={async () => {
                            await apparelFashionApi.updateReservationStatus(
                              sessionToken,
                              r.id,
                              'CANCELLED'
                            );
                            await loadData();
                          }}
                          className="px-2 py-1 rounded border border-[#CBD5E1] text-[10px] font-semibold"
                        >
                          Release
                        </button></Allow>
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[10px] font-bold">
                        {r.status}
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Item-Level Insurance & Valuations */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <Award className="w-4 h-4 text-[#7C3AED]" />
              Item-Level Insurance &amp; Valuation Records
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <MazeSelect
                value={valSkuId}
                onChange={(e) => setValSkuId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white sm:col-span-2"
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
              <input
                type="text"
                value={valSerialCert}
                onChange={(e) => setValSerialCert(e.target.value)}
                placeholder="Serial / Cert / Tag #"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={valAppraiser}
                onChange={(e) => setValAppraiser(e.target.value)}
                placeholder="Valuer / Gemologist Name"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={valAppraisedKes}
                onChange={(e) => setValAppraisedKes(e.target.value)}
                placeholder="Appraised Value (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={valInsuredKes}
                onChange={(e) => setValInsuredKes(e.target.value)}
                placeholder="Insured Sum (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={valInsurer}
                onChange={(e) => setValInsurer(e.target.value)}
                placeholder="Insurer (e.g. Jubilee / APA)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                value={valPolicyNo}
                onChange={(e) => setValPolicyNo(e.target.value)}
                placeholder="Policy Number"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="date"
                value={valPolicyExpiry}
                onChange={(e) => setValPolicyExpiry(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] border border-[#CBD5E1] text-xs font-semibold cursor-pointer hover:bg-[#F8FAFC]">
                <Upload className="w-3.5 h-3.5 text-[#7C3AED]" />
                {valDocId ? `Attached (${valDocId})` : 'Upload Appraisal R2'}
                <input
                  type="file"
                  accept=".pdf,image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUploadDoc(f, 'valuation', `valuation:${valSkuId}`);
                  }}
                />
              </label>
            </div>

            <Allow need="inventory.adjust"><button
              type="button"
              disabled={busy || !valSkuId || !valAppraisedKes}
              onClick={async () => {
                setBusy(true);
                try {
                  await apparelFashionApi.saveValuation(sessionToken, {
                    sku_id: valSkuId,
                    serial_or_cert_no: valSerialCert || undefined,
                    appraiser_name: valAppraiser || undefined,
                    appraised_value_kes: Number(valAppraisedKes || 0),
                    insured_value_kes: Number(valInsuredKes || valAppraisedKes || 0),
                    insurer_name: valInsurer || undefined,
                    policy_no: valPolicyNo || undefined,
                    policy_expiry_date: valPolicyExpiry || undefined,
                    valuation_doc_id: valDocId || undefined,
                    r2_key: valR2Key || undefined,
                  });
                  setValAppraisedKes('');
                  setValInsuredKes('');
                  notify('Recorded item valuation & insurance policy.');
                  await loadData();
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Failed to save valuation', 'err');
                } finally {
                  setBusy(false);
                }
              }}
              className="px-4 py-1.5 rounded-[8px] bg-[#7C3AED] text-white text-xs font-semibold disabled:opacity-50"
            >
              Save Valuation &amp; Insurance
            </button></Allow>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.valuations || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No item valuations recorded yet.</p>
              ) : (
                (data?.valuations || []).map((v) => (
                  <div key={v.id} className="p-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-bold text-[#0F172A]">
                        {v.serial_or_cert_no || v.sku_id} · Appraised{' '}
                        {fmtKes(v.appraised_value_minor)}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        Insured {fmtKes(v.insured_value_minor)} · {v.insurer_name || 'No Insurer'}{' '}
                        {v.policy_no ? `(${v.policy_no})` : ''}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[10px] font-mono">
                      {v.policy_expiry_date || 'No Expiry'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: Size Sell-Through Reports, High-Value Adjustment Approvals & Policy Rules */}
      {subTab === 'controls' && (
        <div className="space-y-4">
          {/* Sell-Through Summary */}
          {sellThrough && (
            <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-[#0F5132]" />
                  Size-Level &amp; Collection Sell-Through Report
                </h4>
                <div className="flex flex-wrap gap-3 text-xs font-mono">
                  <span>Sold: {sellThrough.total_sold_qty}</span>
                  <span>On Hand: {sellThrough.total_on_hand_qty}</span>
                  <span>Reserved: {sellThrough.total_reserved_qty}</span>
                  <span className="font-bold text-[#0F5132]">
                    Sell-Through: {(sellThrough.overall_sell_through_bps / 100).toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="border border-[#E2E8F0] rounded-[10px] overflow-hidden">
                  <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-bold">
                    By Size
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-3 py-1.5 text-left">Size</th>
                        <th className="px-3 py-1.5 text-right">Sold</th>
                        <th className="px-3 py-1.5 text-right">On Hand</th>
                        <th className="px-3 py-1.5 text-right">Sell-Through</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {sellThrough.by_size.slice(0, 12).map((b) => (
                        <tr key={b.key}>
                          <td className="px-3 py-1.5 font-semibold">{b.label}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.sold_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.on_hand_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold">
                            {(b.sell_through_bps / 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>

                <div className="border border-[#E2E8F0] rounded-[10px] overflow-hidden">
                  <div className="px-3 py-2 bg-[#F8FAFC] border-b border-[#E2E8F0] text-xs font-bold">
                    By Collection &amp; Colour
                  </div>
                  <div className="w-full min-w-0 overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-3 py-1.5 text-left">Bucket</th>
                        <th className="px-3 py-1.5 text-right">Sold</th>
                        <th className="px-3 py-1.5 text-right">On Hand</th>
                        <th className="px-3 py-1.5 text-right">Sell-Through</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {sellThrough.by_collection.slice(0, 6).map((b) => (
                        <tr key={`col_${b.key}`}>
                          <td className="px-3 py-1.5 font-semibold">{b.label}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.sold_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.on_hand_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold">
                            {(b.sell_through_bps / 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                      {sellThrough.by_colour.slice(0, 6).map((b) => (
                        <tr key={`clr_${b.key}`}>
                          <td className="px-3 py-1.5 text-[#475569]">Colour: {b.label}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.sold_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{b.on_hand_qty}</td>
                          <td className="px-3 py-1.5 text-right font-mono font-bold">
                            {(b.sell_through_bps / 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* High-Value Stock Control & Approval Queue */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-[#B45309]" />
              High-Value Stock Control (Approval-Gated Adjustments)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <MazeSelect
                value={adjBranchId}
                onChange={(e) => setAdjBranchId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={adjSkuId}
                onChange={(e) => setAdjSkuId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white lg:col-span-2"
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
              <MazeSelect
                value={adjVariantId}
                onChange={(e) => setAdjVariantId(e.target.value)}
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="">All / SKU level</option>
                {(data?.variants || [])
                  .filter((v) => v.sku_id === adjSkuId && v.branch_id === adjBranchId)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.variant_code}
                    </option>
                  ))}
              </MazeSelect>
              <input
                type="number"
                value={adjQtyDelta}
                onChange={(e) => setAdjQtyDelta(e.target.value)}
                placeholder="Qty (+/-)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="number"
                value={adjUnitValueKes}
                onChange={(e) => setAdjUnitValueKes(e.target.value)}
                placeholder="Unit Value (KES)"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={adjReasonCode}
                onChange={(e) => setAdjReasonCode(e.target.value)}
                placeholder="Reason Code"
                className="rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Audit note / vault count reference"
                className="flex-1 min-w-[200px] rounded-[8px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs"
              />
              <Allow need="inventory.adjust"><button
                type="button"
                disabled={busy || !adjSkuId}
                onClick={async () => {
                  const sku = skus.find((s) => s.id === adjSkuId);
                  setBusy(true);
                  try {
                    const r = await apparelFashionApi.requestStockAdjustment(sessionToken, {
                      branch_id: adjBranchId,
                      sku_id: adjSkuId,
                      variant_id: adjVariantId || undefined,
                      item_name: sku?.name || adjSkuId,
                      qty_delta: Number(adjQtyDelta || 0),
                      unit_value_kes: Number(
                        adjUnitValueKes || minorIntToKes(sku?.cost_price_minor || 0)
                      ),
                      reason_code: adjReasonCode || 'COUNT_VARIANCE',
                      notes: adjNotes || undefined,
                    });
                    notify(
                      `${r.adjustment.adjustment_no} -> ${r.adjustment.status}: ${r.control_reason}`
                    );
                    await loadData();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Failed to post adjustment', 'err');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-4 py-1.5 rounded-[8px] bg-[#0F172A] text-white text-xs font-semibold disabled:opacity-50"
              >
                Submit Stock Adjustment
              </button></Allow>
            </div>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-[8px]">
              {(data?.stock_adjustments || []).length === 0 ? (
                <p className="p-3 text-xs text-[#64748B]">No stock adjustment requests yet.</p>
              ) : (
                (data?.stock_adjustments || []).map((a) => {
                  const isSelf = Boolean(currentActorUid && a.requested_by === currentActorUid);
                  return (
                    <div
                      key={a.id}
                      className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-bold text-[#0F172A]">
                          {a.adjustment_no} · {a.item_name} ({a.qty_delta > 0 ? `+${a.qty_delta}` : a.qty_delta})
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          Total {fmtKes(a.total_value_minor)} · {a.reason_code} · By {a.requested_by}
                        </p>
                      </div>
                      {a.status === 'PENDING_APPROVAL' ? (
                        <div className="flex items-center gap-1.5">
                          {isSelf && (
                            <span className="text-[10px] text-[#B45309] font-semibold">
                              Requires different manager
                            </span>
                          )}
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy || isSelf}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await apparelFashionApi.decideStockAdjustment(
                                  sessionToken,
                                  a.id,
                                  'APPROVE'
                                );
                                notify(`Approved ${a.adjustment_no} & posted GL journal.`);
                                await loadData();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Approval blocked', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold disabled:opacity-40"
                          >
                            Approve
                          </button></Allow>
                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={busy || isSelf}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await apparelFashionApi.decideStockAdjustment(
                                  sessionToken,
                                  a.id,
                                  'REJECT',
                                  'Rejected by supervisor'
                                );
                                notify(`Rejected ${a.adjustment_no}.`);
                                await loadData();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'Rejection failed', 'err');
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="px-2.5 py-1 rounded border border-[#FECACA] text-[#991B1B] text-[11px] font-semibold disabled:opacity-40"
                          >
                            Reject
                          </button></Allow>
                        </div>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[10px] font-bold">
                          {a.status}
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Effective-Dated Policy Rules */}
          <div className="rounded-[12px] border border-[#E2E8F0] bg-white p-4 space-y-2">
            <h4 className="text-xs font-bold text-[#0F172A]">
              Effective-Dated Policy Thresholds &amp; Compliance Rules
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {(data?.policies || []).map((p) => (
                <div
                  key={p.id}
                  className="p-2.5 rounded-[8px] border border-[#E2E8F0] flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-mono font-bold text-[#0F172A]">{p.rule_key}</p>
                    <p className="text-[11px] text-[#64748B]">
                      {p.unit === 'minor' ? fmtKes(p.value_int) : `${p.value_int} ${p.unit}`} · Eff{' '}
                      {p.effective_from}
                    </p>
                  </div>
                  {p.verification_status === 'NEEDS_VERIFICATION' ? (
                    <Allow need="branches.manage"><button
                      type="button"
                      onClick={async () => {
                        await apparelFashionApi.savePolicyRule(sessionToken, {
                          id: p.id,
                          branch_id: p.branch_id,
                          rule_key: p.rule_key,
                          value_int: p.value_int,
                          unit: p.unit,
                          effective_from: p.effective_from,
                          verification_status: 'VERIFIED',
                        });
                        notify(`Verified ${p.rule_key}.`);
                        await loadData();
                      }}
                      className="px-2 py-1 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold border border-[#FCD34D]"
                    >
                      NEEDS_VERIFICATION · Verify
                    </button></Allow>
                  ) : (
                    <span className="px-2 py-1 rounded bg-[#ECFDF5] text-[#065F46] text-[10px] font-bold">
                      VERIFIED
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
