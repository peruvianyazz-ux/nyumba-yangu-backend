import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  Calculator,
  CheckCircle2,
  GitBranch,
  Layers,
  PieChart,
  Plus,
  RefreshCw,
  Scale,
  Settings2,
} from 'lucide-react';
import {
  costAccountingApi,
  type CostAccountingMetaResponse,
  type ProfitabilityResponse,
  type StoredAbcAllocationRow,
  type StoredAbcPoolRow,
  type StoredBranchTransferRow,
  type StoredStandardCostCardRow,
  type StoredStandardVarianceRow,
} from '../../lib/costAccountingApi.ts';
import {
  computeAbcPoolAllocations,
  computeMarginalVsAbsorptionAndBreakEven,
  computeStandardCostVariances,
  resolveEffectiveCostRule,
  type AbcTargetType,
  type CostCentreType,
  type DimensionProfitabilityReport,
  type JobCostingSummary,
  type JobEntryType,
  type JobStatus,
  type TransferPricingMethod,
  type VerificationStatus,
} from '../../shared/costAccounting/engine.ts';
import { periodYmFromDate } from '../../shared/erpAccounting.ts';
import { kesToMinor, minorToKes } from '../../shared/migration/normalizeVendorState.ts';

interface CostAccountingConsoleProps {
  sessionToken: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type SubTab =
  | 'profitability'
  | 'cost_centres'
  | 'jobs'
  | 'abc'
  | 'standard_costs'
  | 'marginal_cvp'
  | 'segments_tp'
  | 'rules';

type DimKey =
  | 'branch'
  | 'department'
  | 'cost_centre'
  | 'product'
  | 'service'
  | 'employee'
  | 'customer'
  | 'supplier';

const DIM_TABS: ReadonlyArray<{ key: DimKey; label: string }> = [
  { key: 'branch', label: 'Branch' },
  { key: 'department', label: 'Department' },
  { key: 'cost_centre', label: 'Cost Centre' },
  { key: 'product', label: 'Product / SKU' },
  { key: 'service', label: 'Service' },
  { key: 'employee', label: 'Employee' },
  { key: 'customer', label: 'Customer' },
  { key: 'supplier', label: 'Supplier' },
];

function fmtKes(minor: number): string {
  const val = minorToKes(Math.trunc(Number(minor || 0)));
  return `KES ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBps(bps: number | null): string {
  if (bps === null || bps === undefined) return '—';
  return `${(bps / 100).toFixed(2)}%`;
}

function parseMajorToMinor(raw: string): number {
  const n = Number.parseFloat(String(raw || '').trim());
  return Number.isFinite(n) ? kesToMinor(n) : 0;
}

function parseQtyToMilli(raw: string): number {
  const n = Number.parseFloat(String(raw || '').trim());
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
}

export const CostAccountingConsole: React.FC<CostAccountingConsoleProps> = ({
  sessionToken,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const activePeriod = periodYm || periodYmFromDate();
  const [subTab, setSubTab] = useState<SubTab>('profitability');
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<CostAccountingMetaResponse | null>(null);
  const [profData, setProfData] = useState<ProfitabilityResponse | null>(null);
  const [dimKey, setDimKey] = useState<DimKey>('branch');

  // Jobs
  const [jobs, setJobs] = useState<JobCostingSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState('');
  const [jobCode, setJobCode] = useState('JOB-001');
  const [jobName, setJobName] = useState('');
  const [jobBranch, setJobBranch] = useState('main');
  const [jobCcId, setJobCcId] = useState('');
  const [jobContractKes, setJobContractKes] = useState('250000');
  const [jobBudMatKes, setJobBudMatKes] = useState('90000');
  const [jobBudLabKes, setJobBudLabKes] = useState('45000');
  const [jobBudOhKes, setJobBudOhKes] = useState('20000');
  const [jobEntryType, setJobEntryType] = useState<JobEntryType>('MATERIAL');
  const [jobEntryDate, setJobEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [jobEntryAmtKes, setJobEntryAmtKes] = useState('');
  const [jobEntryDesc, setJobEntryDesc] = useState('');
  const [jobEntryOffsetAcct, setJobEntryOffsetAcct] = useState('1300');

  // Cost Centres & Reallocation
  const [ccCode, setCcCode] = useState('CC-OPS');
  const [ccName, setCcName] = useState('');
  const [ccBranch, setCcBranch] = useState('main');
  const [ccDept, setCcDept] = useState('');
  const [ccType, setCcType] = useState<CostCentreType>('COST');
  const [ccOhAcct, setCcOhAcct] = useState('5238');
  const [allocFromCc, setAllocFromCc] = useState('');
  const [allocToCc, setAllocToCc] = useState('');
  const [allocAmtKes, setAllocAmtKes] = useState('15000');
  const [allocBasis, setAllocBasis] = useState('DIRECT_LABOUR_HOURS');
  const [allocDate, setAllocDate] = useState(() => new Date().toISOString().slice(0, 10));

  // ABC Costing
  const [abcPools, setAbcPools] = useState<StoredAbcPoolRow[]>([]);
  const [abcAllocs, setAbcAllocs] = useState<StoredAbcAllocationRow[]>([]);
  const [abcCode, setAbcCode] = useState('ABC-SETUP');
  const [abcName, setAbcName] = useState('Machine Setup & Quality Pool');
  const [abcDriverName, setAbcDriverName] = useState('Setup Batches');
  const [abcDriverUnit, setAbcDriverUnit] = useState('batches');
  const [abcPoolCostKes, setAbcPoolCostKes] = useState('60000');
  const [selectedPoolId, setSelectedPoolId] = useState('');
  const [abcTargetType, setAbcTargetType] = useState<AbcTargetType>('PRODUCT');
  const [abcTargetsText, setAbcTargetsText] = useState(
    'SKU-01|Product Alpha|12\nSKU-02|Product Beta|8'
  );
  const [abcTargetAcct, setAbcTargetAcct] = useState('5010');

  // Standard vs Actual Variances
  const [stdCards, setStdCards] = useState<StoredStandardCostCardRow[]>([]);
  const [stdVars, setStdVars] = useState<StoredStandardVarianceRow[]>([]);
  const [scSkuId, setScSkuId] = useState('SKU-01');
  const [scSkuName, setScSkuName] = useState('Standard Unit');
  const [scMatQty, setScMatQty] = useState('2.5');
  const [scMatPriceKes, setScMatPriceKes] = useState('400');
  const [scLabHrs, setScLabHrs] = useState('1.5');
  const [scLabRateKes, setScLabRateKes] = useState('500');
  const [scVarOhRateKes, setScVarOhRateKes] = useState('120');
  const [scFixOhRateKes, setScFixOhRateKes] = useState('180');
  const [scBudgetUnits, setScBudgetUnits] = useState('100');

  const [selectedCardId, setSelectedCardId] = useState('');
  const [actUnits, setActUnits] = useState('90');
  const [actMatQty, setActMatQty] = useState('240');
  const [actMatPriceKes, setActMatPriceKes] = useState('420');
  const [actLabHrs, setActLabHrs] = useState('145');
  const [actLabRateKes, setActLabRateKes] = useState('510');
  const [actVarOhKes, setActVarOhKes] = useState('18000');
  const [actFixOhKes, setActFixOhKes] = useState('28000');
  const [postVarianceGl, setPostVarianceGl] = useState(true);

  // Marginal vs Absorption & Break-even (interactive client engine)
  const [cvpOpenUnits, setCvpOpenUnits] = useState('100');
  const [cvpProdUnits, setCvpProdUnits] = useState('1000');
  const [cvpSoldUnits, setCvpSoldUnits] = useState('900');
  const [cvpPriceKes, setCvpPriceKes] = useState('1500');
  const [cvpVarProdKes, setCvpVarProdKes] = useState('650');
  const [cvpVarSellKes, setCvpVarSellKes] = useState('100');
  const [cvpFixProdKes, setCvpFixProdKes] = useState('300000');
  const [cvpBudgetProdUnits, setCvpBudgetProdUnits] = useState('1000');
  const [cvpFixAdminKes, setCvpFixAdminKes] = useState('150000');
  const [cvpTargetProfitKes, setCvpTargetProfitKes] = useState('250000');

  // Transfer Pricing & Segments
  const [transfers, setTransfers] = useState<StoredBranchTransferRow[]>([]);
  const [tpPolicyCode, setTpPolicyCode] = useState('TP-COST-PLUS');
  const [tpPolicyName, setTpPolicyName] = useState('Branch Cost-Plus Policy');
  const [tpPolicyMethod, setTpPolicyMethod] = useState<TransferPricingMethod>('COST_PLUS_MARKUP');
  const [tpPolicyMarkupPct, setTpPolicyMarkupPct] = useState('10');
  const [tpFromBranch, setTpFromBranch] = useState('main');
  const [tpToBranch, setTpToBranch] = useState('');
  const [tpPolicyId, setTpPolicyId] = useState('');
  const [tpBaseCostKes, setTpBaseCostKes] = useState('50000');
  const [tpDesc, setTpDesc] = useState('Inter-branch stock & cost allocation transfer');
  const [tpDate, setTpDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Rules
  const [ruleCode, setRuleCode] = useState('INTERBRANCH_TRANSFER_TAX_BPS');
  const [ruleBps, setRuleBps] = useState('0');
  const [ruleFrom, setRuleFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [ruleStatus, setRuleStatus] = useState<VerificationStatus>('NEEDS_VERIFICATION');
  const [ruleDesc, setRuleDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [metaRes, profRes, jobsRes, abcRes, stdRes, tpRes] = await Promise.all([
        costAccountingApi.getMeta(sessionToken),
        costAccountingApi.getProfitability(activePeriod, sessionToken),
        costAccountingApi.listJobs(sessionToken),
        costAccountingApi.listAbc(activePeriod, sessionToken),
        costAccountingApi.listStandardCosts(activePeriod, sessionToken),
        costAccountingApi.listTransferPricing(activePeriod, sessionToken),
      ]);
      setMeta(metaRes);
      setProfData(profRes);
      setJobs(jobsRes.jobs);
      if (!selectedJobId && jobsRes.jobs[0]) setSelectedJobId(jobsRes.jobs[0].job.id);
      setAbcPools(abcRes.pools);
      setAbcAllocs(abcRes.allocations);
      if (!selectedPoolId && abcRes.pools[0]) setSelectedPoolId(abcRes.pools[0].id);
      setStdCards(stdRes.cards);
      setStdVars(stdRes.variances);
      if (!selectedCardId && stdRes.cards[0]) setSelectedCardId(stdRes.cards[0].id);
      setTransfers(tpRes.transfers);

      if (metaRes.cost_centres.length >= 2) {
        if (!allocFromCc) setAllocFromCc(metaRes.cost_centres[0].id);
        if (!allocToCc) setAllocToCc(metaRes.cost_centres[1].id);
      } else if (metaRes.cost_centres.length === 1 && !allocFromCc) {
        setAllocFromCc(metaRes.cost_centres[0].id);
      }
      if (metaRes.branches.length >= 2 && !tpToBranch) {
        setTpFromBranch(metaRes.branches[0].id);
        setTpToBranch(metaRes.branches[1].id);
      }
      if (metaRes.transfer_policies.length > 0 && !tpPolicyId) {
        setTpPolicyId(metaRes.transfer_policies[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load cost accounting.', 'err');
    } finally {
      setLoading(false);
    }
  }, [
    sessionToken,
    activePeriod,
    onNotify,
    selectedJobId,
    selectedPoolId,
    selectedCardId,
    allocFromCc,
    allocToCc,
    tpToBranch,
    tpPolicyId,
  ]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeDimReport: DimensionProfitabilityReport | null = useMemo(() => {
    if (!profData) return null;
    return profData.reports[dimKey];
  }, [profData, dimKey]);

  const cvpResult = useMemo(() => {
    return computeMarginalVsAbsorptionAndBreakEven({
      opening_inventory_units: Math.max(0, Math.trunc(Number(cvpOpenUnits || 0))),
      units_produced: Math.max(0, Math.trunc(Number(cvpProdUnits || 0))),
      units_sold: Math.max(0, Math.trunc(Number(cvpSoldUnits || 0))),
      selling_price_per_unit_minor: parseMajorToMinor(cvpPriceKes),
      variable_prod_cost_per_unit_minor: parseMajorToMinor(cvpVarProdKes),
      variable_selling_per_unit_minor: parseMajorToMinor(cvpVarSellKes),
      fixed_prod_overhead_total_minor: parseMajorToMinor(cvpFixProdKes),
      budgeted_prod_units: Math.max(1, Math.trunc(Number(cvpBudgetProdUnits || 1))),
      fixed_selling_admin_minor: parseMajorToMinor(cvpFixAdminKes),
      target_profit_minor: parseMajorToMinor(cvpTargetProfitKes),
    });
  }, [
    cvpOpenUnits,
    cvpProdUnits,
    cvpSoldUnits,
    cvpPriceKes,
    cvpVarProdKes,
    cvpVarSellKes,
    cvpFixProdKes,
    cvpBudgetProdUnits,
    cvpFixAdminKes,
    cvpTargetProfitKes,
  ]);

  const selectedStdCard = useMemo(
    () => stdCards.find((c) => c.id === selectedCardId) || null,
    [stdCards, selectedCardId]
  );

  const liveVariancePreview = useMemo(() => {
    if (!selectedStdCard) return null;
    const alertRule = resolveEffectiveCostRule(
      meta?.rules || [],
      'STANDARD_COST_VARIANCE_ALERT_BPS',
      new Date().toISOString().slice(0, 10)
    );
    return computeStandardCostVariances({
      card: {
        sku_id: selectedStdCard.sku_id,
        sku_name: selectedStdCard.sku_name,
        std_material_qty_milli: selectedStdCard.std_material_qty_milli,
        std_material_price_minor: selectedStdCard.std_material_price_minor,
        std_labour_hours_milli: selectedStdCard.std_labour_hours_milli,
        std_labour_rate_minor: selectedStdCard.std_labour_rate_minor,
        std_var_oh_rate_minor: selectedStdCard.std_var_oh_rate_minor,
        std_fixed_oh_rate_minor: selectedStdCard.std_fixed_oh_rate_minor,
        std_budgeted_units_milli: selectedStdCard.std_budgeted_units_milli,
      },
      actual: {
        actual_units_milli: parseQtyToMilli(actUnits),
        actual_material_qty_milli: parseQtyToMilli(actMatQty),
        actual_material_price_minor: parseMajorToMinor(actMatPriceKes),
        actual_labour_hours_milli: parseQtyToMilli(actLabHrs),
        actual_labour_rate_minor: parseMajorToMinor(actLabRateKes),
        actual_var_oh_minor: parseMajorToMinor(actVarOhKes),
        actual_fixed_oh_minor: parseMajorToMinor(actFixOhKes),
      },
      alertThresholdBps: alertRule?.rule_value_bps ?? 500,
    });
  }, [
    selectedStdCard,
    meta?.rules,
    actUnits,
    actMatQty,
    actMatPriceKes,
    actLabHrs,
    actLabRateKes,
    actVarOhKes,
    actFixOhKes,
  ]);

  const parsedAbcTargets = useMemo(() => {
    return abcTargetsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [id, name, qty] = line.split('|').map((s) => s.trim());
        return {
          target_type: abcTargetType,
          target_id: id || 'item',
          target_name: name || id || 'Item',
          driver_qty_milli: parseQtyToMilli(qty || '0'),
        };
      });
  }, [abcTargetsText, abcTargetType]);

  const abcPreview = useMemo(() => {
    const pool = abcPools.find((p) => p.id === selectedPoolId);
    return computeAbcPoolAllocations({
      pool_cost_minor: pool ? pool.pool_cost_minor : parseMajorToMinor(abcPoolCostKes),
      targets: parsedAbcTargets,
    });
  }, [abcPools, selectedPoolId, abcPoolCostKes, parsedAbcTargets]);

  async function handleCreateCostCentre(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await costAccountingApi.saveCostCentre(
        {
          branch_id: ccBranch,
          department_id: ccDept || null,
          code: ccCode,
          name: ccName,
          centre_type: ccType,
          overhead_account_code: ccOhAcct,
        },
        sessionToken
      );
      onNotify('Cost centre saved.', 'ok');
      setCcName('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save cost centre.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePostReallocation(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await costAccountingApi.allocateCostCentre(
        {
          branch_id: ccBranch,
          from_cost_centre_id: allocFromCc,
          to_cost_centre_id: allocToCc,
          entry_date: allocDate,
          basis: allocBasis,
          amount_minor: parseMajorToMinor(allocAmtKes),
        },
        sessionToken
      );
      onNotify('Overhead reallocation posted to General Ledger.', 'ok');
      onRefreshErp?.();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post reallocation.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveJob(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await costAccountingApi.saveJob(
        {
          branch_id: jobBranch,
          cost_centre_id: jobCcId || null,
          job_code: jobCode,
          name: jobName,
          status: 'ACTIVE' as JobStatus,
          contract_price_minor: parseMajorToMinor(jobContractKes),
          budget_material_minor: parseMajorToMinor(jobBudMatKes),
          budget_labour_minor: parseMajorToMinor(jobBudLabKes),
          budget_overhead_minor: parseMajorToMinor(jobBudOhKes),
        },
        sessionToken
      );
      onNotify('Job created.', 'ok');
      setJobName('');
      setSelectedJobId(res.job.id);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save job.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePostJobEntry(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole || !selectedJobId) return;
    setBusy(true);
    try {
      await costAccountingApi.postJobEntry(
        selectedJobId,
        {
          entry_type: jobEntryType,
          entry_date: jobEntryDate,
          amount_minor: parseMajorToMinor(jobEntryAmtKes),
          counterpart_account_code: jobEntryOffsetAcct,
          description: jobEntryDesc || `${jobEntryType} charge`,
        },
        sessionToken
      );
      onNotify('Job entry & balanced GL journal posted.', 'ok');
      setJobEntryAmtKes('');
      setJobEntryDesc('');
      onRefreshErp?.();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post job entry.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAbcPool(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await costAccountingApi.saveAbcPool(
        {
          branch_id: meta?.branches[0]?.id || 'main',
          code: abcCode,
          name: abcName,
          driver_name: abcDriverName,
          driver_unit: abcDriverUnit,
          pool_cost_minor: parseMajorToMinor(abcPoolCostKes),
          period_ym: activePeriod,
        },
        sessionToken
      );
      onNotify('ABC pool saved.', 'ok');
      setSelectedPoolId(res.pool.id);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save ABC pool.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAbcAllocation() {
    if (isReadOnlyRole || !selectedPoolId) return;
    setBusy(true);
    try {
      await costAccountingApi.allocateAbcPool(
        {
          pool_id: selectedPoolId,
          entry_date: `${activePeriod}-28`,
          target_expense_account_code: abcTargetAcct,
          targets: parsedAbcTargets,
        },
        sessionToken
      );
      onNotify('ABC pool allocated and posted to GL.', 'ok');
      onRefreshErp?.();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to allocate ABC pool.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveStdCard(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await costAccountingApi.saveStandardCostCard(
        {
          branch_id: meta?.branches[0]?.id || 'main',
          sku_id: scSkuId,
          sku_name: scSkuName,
          effective_from: `${activePeriod}-01`,
          std_material_qty_milli: parseQtyToMilli(scMatQty),
          std_material_price_minor: parseMajorToMinor(scMatPriceKes),
          std_labour_hours_milli: parseQtyToMilli(scLabHrs),
          std_labour_rate_minor: parseMajorToMinor(scLabRateKes),
          std_var_oh_rate_minor: parseMajorToMinor(scVarOhRateKes),
          std_fixed_oh_rate_minor: parseMajorToMinor(scFixOhRateKes),
          std_budgeted_units_milli: parseQtyToMilli(scBudgetUnits),
        },
        sessionToken
      );
      onNotify('Standard cost card saved.', 'ok');
      setSelectedCardId(res.card.id);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save standard cost card.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordStdVariance() {
    if (isReadOnlyRole || !selectedCardId) return;
    setBusy(true);
    try {
      await costAccountingApi.recordStandardVariance(
        {
          card_id: selectedCardId,
          entry_date: new Date().toISOString().slice(0, 10),
          actual_units_milli: parseQtyToMilli(actUnits),
          actual_material_qty_milli: parseQtyToMilli(actMatQty),
          actual_material_price_minor: parseMajorToMinor(actMatPriceKes),
          actual_labour_hours_milli: parseQtyToMilli(actLabHrs),
          actual_labour_rate_minor: parseMajorToMinor(actLabRateKes),
          actual_var_oh_minor: parseMajorToMinor(actVarOhKes),
          actual_fixed_oh_minor: parseMajorToMinor(actFixOhKes),
          post_journal: postVarianceGl,
        },
        sessionToken
      );
      onNotify('Standard cost variances recorded.', 'ok');
      onRefreshErp?.();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record variance.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveTpPolicy(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await costAccountingApi.saveTransferPolicy(
        {
          code: tpPolicyCode,
          name: tpPolicyName,
          method: tpPolicyMethod,
          markup_bps: Math.round(Number.parseFloat(tpPolicyMarkupPct || '0') * 100),
          effective_from: `${activePeriod}-01`,
          verification_status: 'NEEDS_VERIFICATION',
        },
        sessionToken
      );
      onNotify('Transfer pricing policy saved.', 'ok');
      setTpPolicyId(res.policy.id);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save TP policy.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handlePostTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await costAccountingApi.postBranchTransfer(
        {
          from_branch_id: tpFromBranch,
          to_branch_id: tpToBranch,
          policy_id: tpPolicyId || null,
          description: tpDesc,
          entry_date: tpDate,
          base_cost_minor: parseMajorToMinor(tpBaseCostKes),
        },
        sessionToken
      );
      onNotify('Inter-branch transfer pricing journals posted.', 'ok');
      onRefreshErp?.();
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post branch transfer.', 'err');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRule(e: React.FormEvent) {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await costAccountingApi.saveRule(
        {
          rule_code: ruleCode,
          rule_value_bps: Math.trunc(Number(ruleBps || 0)),
          effective_from: ruleFrom,
          verification_status: ruleStatus,
          description: ruleDesc || undefined,
        },
        sessionToken
      );
      onNotify('Cost accounting rule updated.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule.', 'err');
    } finally {
      setBusy(false);
    }
  }

  const subTabs: ReadonlyArray<{ id: SubTab; label: string; icon: React.ReactNode }> = [
    { id: 'profitability', label: 'Profitability & GL Recon', icon: <PieChart className="w-3.5 h-3.5" /> },
    { id: 'cost_centres', label: 'Cost Centres & Dept', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'jobs', label: 'Job & Project Costing', icon: <Briefcase className="w-3.5 h-3.5" /> },
    { id: 'abc', label: 'Activity-Based Costing', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'standard_costs', label: 'Standard vs Actual', icon: <Scale className="w-3.5 h-3.5" /> },
    { id: 'marginal_cvp', label: 'Marginal / Absorption & CVP', icon: <Calculator className="w-3.5 h-3.5" /> },
    { id: 'segments_tp', label: 'Segments & Transfer Pricing', icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
    { id: 'rules', label: 'Policy Rules', icon: <Settings2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Cost Accounting, Profitability &amp; Segment Reporting
          </h2>
          <p className="text-xs text-slate-500">
            Period <span className="font-semibold text-slate-700 tabular-nums">{activePeriod}</span> ·
            Minor-unit ledger arithmetic reconciled to General Ledger totals
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-tab nav */}
      <div className="flex flex-wrap gap-1.5">
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              subTab === t.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. PROFITABILITY & GL RECONCILIATION */}
      {subTab === 'profitability' && profData && activeDimReport && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {DIM_TABS.map((d) => (
              <button
                key={d.key}
                type="button"
                onClick={() => setDimKey(d.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                  dimKey === d.key
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>

          {/* GL Reconciliation Banner */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <p className="text-[11px] font-medium text-slate-500">GL Revenue (External)</p>
              <p className="text-sm font-bold text-slate-900 tabular-nums">
                {fmtKes(activeDimReport.reconciliation.gl_revenue_minor)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">GL COGS</p>
              <p className="text-sm font-bold text-slate-900 tabular-nums">
                {fmtKes(activeDimReport.reconciliation.gl_cogs_minor)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">GL Net Profit</p>
              <p className="text-sm font-bold text-slate-900 tabular-nums">
                {fmtKes(activeDimReport.reconciliation.gl_net_profit_minor)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-slate-500">Unallocated / Reconciling</p>
              <p className="text-sm font-bold text-amber-700 tabular-nums">
                {fmtKes(activeDimReport.reconciliation.unallocated_or_reconciling_net_profit_minor)}
              </p>
            </div>
            <div className="flex items-center">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  activeDimReport.reconciliation.reconciled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-red-50 text-red-700 border-red-200'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {activeDimReport.reconciliation.reconciled ? 'GL Reconciled' : 'Drift Detected'}
              </span>
            </div>
          </div>

          {/* Profitability Table */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{activeDimReport.dimension}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Revenue</th>
                  <th className="py-2.5 px-3 font-semibold text-right">COGS</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Direct + Alloc OH</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Gross Profit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Net Profit</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Gross %</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Net %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeDimReport.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-400">
                      No activity posted for this dimension in {activePeriod}.
                    </td>
                  </tr>
                ) : (
                  activeDimReport.rows.map((r) => (
                    <tr key={r.key} className="hover:bg-slate-50">
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-900">{r.label}</div>
                        {r.sublabel && <div className="text-[11px] text-slate-500">{r.sublabel}</div>}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(r.revenue_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(r.cogs_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">
                        {fmtKes(r.direct_cost_minor + r.allocated_overhead_minor)}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums font-medium">
                        {fmtKes(r.gross_profit_minor)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right tabular-nums font-bold ${
                          r.net_profit_minor >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {fmtKes(r.net_profit_minor)}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtBps(r.gross_margin_bps)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtBps(r.net_margin_bps)}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-800">
                <tr>
                  <td className="py-2 px-3">Reconciling to GL (Unallocated / Rounding)</td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {fmtKes(activeDimReport.reconciliation.unallocated_or_reconciling_revenue_minor)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {fmtKes(activeDimReport.reconciliation.unallocated_or_reconciling_cogs_minor)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {fmtKes(activeDimReport.reconciliation.unallocated_or_reconciling_opex_minor)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums">—</td>
                  <td className="py-2 px-3 text-right tabular-nums">
                    {fmtKes(activeDimReport.reconciliation.unallocated_or_reconciling_net_profit_minor)}
                  </td>
                  <td colSpan={2} className="py-2 px-3 text-right">
                    GL Net: {fmtKes(activeDimReport.reconciliation.gl_net_profit_minor)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* 2. COST CENTRES & OVERHEAD REALLOCATION */}
      {subTab === 'cost_centres' && meta && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="ledger.post"><form onSubmit={handleCreateCostCentre} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Create Cost / Profit / Service Centre</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Code</span>
                <input value={ccCode} onChange={(e) => setCcCode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Type</span>
                <MazeSelect value={ccType} onChange={(e) => setCcType(e.target.value as CostCentreType)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  <option value="PROFIT">PROFIT</option>
                  <option value="COST">COST</option>
                  <option value="REVENUE">REVENUE</option>
                  <option value="INVESTMENT">INVESTMENT</option>
                  <option value="SERVICE">SERVICE</option>
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-600 font-medium">Name</span>
                <input value={ccName} onChange={(e) => setCcName(e.target.value)} placeholder="e.g. Logistics & Cold Chain" className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Branch</span>
                <MazeSelect value={ccBranch} onChange={(e) => setCcBranch(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  {(meta.branches.length > 0 ? meta.branches : [{ id: 'main', name: 'Main Branch' }]).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Overhead Account</span>
                <input value={ccOhAcct} onChange={(e) => setCcOhAcct(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
            </div>
            <button type="submit" disabled={busy || isReadOnlyRole} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
              <Plus className="w-3.5 h-3.5" /> Save Cost Centre
            </button>
          </form></Allow>

          <Allow need="ledger.post"><form onSubmit={handlePostReallocation} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Post Overhead Reallocation Journal</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">From Cost Centre</span>
                <MazeSelect value={allocFromCc} onChange={(e) => setAllocFromCc(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  {meta.cost_centres.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">To Cost Centre</span>
                <MazeSelect value={allocToCc} onChange={(e) => setAllocToCc(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  {meta.cost_centres.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Amount (KES)</span>
                <input value={allocAmtKes} onChange={(e) => setAllocAmtKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Basis</span>
                <input value={allocBasis} onChange={(e) => setAllocBasis(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Date</span>
                <input type="date" value={allocDate} onChange={(e) => setAllocDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
            </div>
            <button type="submit" disabled={busy || isReadOnlyRole || meta.cost_centres.length < 2} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
              Post Balanced Reallocation
            </button>
          </form></Allow>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">Code</th>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Branch</th>
                  <th className="py-2 px-3">OH Account</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {meta.cost_centres.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 px-3 font-semibold">{c.code}</td>
                    <td className="py-2 px-3">{c.name}</td>
                    <td className="py-2 px-3">{c.centre_type}</td>
                    <td className="py-2 px-3">{c.branch_id}</td>
                    <td className="py-2 px-3 tabular-nums">{c.overhead_account_code}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. JOB & PROJECT COSTING */}
      {subTab === 'jobs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="ledger.post"><form onSubmit={handleSaveJob} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Create Job / Project</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Job Code</span>
                  <input value={jobCode} onChange={(e) => setJobCode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Contract Price (KES)</span>
                  <input value={jobContractKes} onChange={(e) => setJobContractKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">Project Name</span>
                  <input value={jobName} onChange={(e) => setJobName(e.target.value)} placeholder="e.g. Borehole Solar Installation" className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Budget Material (KES)</span>
                  <input value={jobBudMatKes} onChange={(e) => setJobBudMatKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Budget Labour + OH (KES)</span>
                  <input value={jobBudLabKes} onChange={(e) => setJobBudLabKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
              </div>
              <button type="submit" disabled={busy || isReadOnlyRole} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
                Save Job
              </button>
            </form></Allow>

            <Allow need="ledger.post"><form onSubmit={handlePostJobEntry} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Post Job Cost / WIP Close / Revenue</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">Job</span>
                  <MazeSelect value={selectedJobId} onChange={(e) => setSelectedJobId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    {jobs.map((j) => (
                      <option key={j.job.id} value={j.job.id}>{j.job.job_code} · {j.job.name}</option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Entry Type</span>
                  <MazeSelect value={jobEntryType} onChange={(e) => setJobEntryType(e.target.value as JobEntryType)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    <option value="MATERIAL">MATERIAL (DR 1345 WIP)</option>
                    <option value="LABOUR">LABOUR (DR 1345 WIP)</option>
                    <option value="OVERHEAD">OVERHEAD (DR 1345 WIP)</option>
                    <option value="SUBCONTRACT">SUBCONTRACT (DR 1345 WIP)</option>
                    <option value="WIP_CLOSE">WIP_CLOSE (DR 5010 / CR 1345)</option>
                    <option value="REVENUE">REVENUE (DR AR/Cash / CR 4020)</option>
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Amount (KES)</span>
                  <input value={jobEntryAmtKes} onChange={(e) => setJobEntryAmtKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Counterpart Acct</span>
                  <input value={jobEntryOffsetAcct} onChange={(e) => setJobEntryOffsetAcct(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Date</span>
                  <input type="date" value={jobEntryDate} onChange={(e) => setJobEntryDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">Description</span>
                  <input value={jobEntryDesc} onChange={(e) => setJobEntryDesc(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
                </label>
              </div>
              <button type="submit" disabled={busy || isReadOnlyRole || !selectedJobId} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
                Post Job Entry &amp; Journal
              </button>
            </form></Allow>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-3">Job</th>
                  <th className="py-2 px-3 text-right">Budget</th>
                  <th className="py-2 px-3 text-right">Material</th>
                  <th className="py-2 px-3 text-right">Labour + OH + Sub</th>
                  <th className="py-2 px-3 text-right">WIP Balance</th>
                  <th className="py-2 px-3 text-right">Revenue</th>
                  <th className="py-2 px-3 text-right">Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((s) => (
                  <tr key={s.job.id}>
                    <td className="py-2 px-3">
                      <div className="font-semibold text-slate-900">{s.job.job_code} · {s.job.name}</div>
                      <div className="text-[11px] text-slate-500">{s.job.status}</div>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.total_budget_minor)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.material_minor)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.labour_minor + s.overhead_minor + s.subcontract_minor)}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium">{fmtKes(s.wip_balance_minor)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.recognized_revenue_minor)}</td>
                    <td className={`py-2 px-3 text-right tabular-nums font-bold ${s.gross_margin_minor >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {fmtKes(s.gross_margin_minor)} ({fmtBps(s.gross_margin_bps)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. ACTIVITY-BASED COSTING */}
      {subTab === 'abc' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="ledger.post"><form onSubmit={handleSaveAbcPool} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Define ABC Activity Cost Pool</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Pool Code</span>
                <input value={abcCode} onChange={(e) => setAbcCode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Pool Cost (KES)</span>
                <input value={abcPoolCostKes} onChange={(e) => setAbcPoolCostKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" required />
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-600 font-medium">Activity Name</span>
                <input value={abcName} onChange={(e) => setAbcName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Cost Driver</span>
                <input value={abcDriverName} onChange={(e) => setAbcDriverName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Driver Unit</span>
                <input value={abcDriverUnit} onChange={(e) => setAbcDriverUnit(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
            </div>
            <button type="submit" disabled={busy || isReadOnlyRole} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
              Save ABC Pool
            </button>
          </form></Allow>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Allocate ABC Pool to Cost Objects</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Pool</span>
                <MazeSelect value={selectedPoolId} onChange={(e) => setSelectedPoolId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  {abcPools.map((p) => (
                    <option key={p.id} value={p.id}>{p.code} · {fmtKes(p.pool_cost_minor)}</option>
                  ))}
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Target Type</span>
                <MazeSelect value={abcTargetType} onChange={(e) => setAbcTargetType(e.target.value as AbcTargetType)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  <option value="PRODUCT">PRODUCT</option>
                  <option value="SERVICE">SERVICE</option>
                  <option value="JOB">JOB</option>
                  <option value="CUSTOMER">CUSTOMER</option>
                  <option value="DEPARTMENT">DEPARTMENT</option>
                </MazeSelect>
              </label>
              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-600 font-medium">Targets (`id|name|driver_qty` per line)</span>
                <textarea rows={3} value={abcTargetsText} onChange={(e) => setAbcTargetsText(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-medium">Target Expense Acct</span>
                <input value={abcTargetAcct} onChange={(e) => setAbcTargetAcct(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5 text-xs space-y-1">
              <div className="font-semibold text-slate-800">
                Rate: {fmtKes(abcPreview.rate_per_driver_unit_minor)} / driver unit · Total Allocated: {fmtKes(abcPreview.total_allocated_minor)} ({abcPreview.reconciled ? 'Zero-Sum Reconciled' : 'Pending'})
              </div>
              {abcPreview.allocations.map((a) => (
                <div key={a.target_id} className="flex justify-between text-slate-600">
                  <span>{a.target_name} ({fmtBps(a.share_bps)})</span>
                  <span className="tabular-nums font-medium">{fmtKes(a.allocated_minor)}</span>
                </div>
              ))}
            </div>
            <Allow need="ledger.post"><button type="button" onClick={() => void handleRunAbcAllocation()} disabled={busy || isReadOnlyRole || !selectedPoolId} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
              Post ABC Allocation Journal
            </button></Allow>
          </div>

          {abcAllocs.length > 0 && (
            <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Target Type</th>
                    <th className="py-2 px-3">Target</th>
                    <th className="py-2 px-3 text-right">Driver Qty</th>
                    <th className="py-2 px-3 text-right">Allocated</th>
                    <th className="py-2 px-3">Journal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {abcAllocs.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2 px-3">{a.target_type}</td>
                      <td className="py-2 px-3 font-medium">{a.target_name}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{(a.driver_qty_milli / 1000).toFixed(2)}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{fmtKes(a.allocated_minor)}</td>
                      <td className="py-2 px-3 font-mono text-[11px]">{a.journal_id || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 5. STANDARD VS ACTUAL COSTING & 8-WAY VARIANCES */}
      {subTab === 'standard_costs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="ledger.post"><form onSubmit={handleSaveStdCard} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Standard Cost Card</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">SKU ID</span>
                  <input value={scSkuId} onChange={(e) => setScSkuId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">SKU Name</span>
                  <input value={scSkuName} onChange={(e) => setScSkuName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Mat Qty / unit</span>
                  <input value={scMatQty} onChange={(e) => setScMatQty(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Mat Price (KES)</span>
                  <input value={scMatPriceKes} onChange={(e) => setScMatPriceKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Labour Hrs / unit</span>
                  <input value={scLabHrs} onChange={(e) => setScLabHrs(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Labour Rate (KES/hr)</span>
                  <input value={scLabRateKes} onChange={(e) => setScLabRateKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Var OH (KES/hr)</span>
                  <input value={scVarOhRateKes} onChange={(e) => setScVarOhRateKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Std Fixed OH (KES/hr)</span>
                  <input value={scFixOhRateKes} onChange={(e) => setScFixOhRateKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">Budgeted Output Units</span>
                  <input value={scBudgetUnits} onChange={(e) => setScBudgetUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
              </div>
              <button type="submit" disabled={busy || isReadOnlyRole} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
                Save Standard Card
              </button>
            </form></Allow>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Actual Run &amp; 8-Way Variance Analysis</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">Select Standard Card</span>
                  <MazeSelect value={selectedCardId} onChange={(e) => setSelectedCardId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    {stdCards.map((c) => (
                      <option key={c.id} value={c.id}>{c.sku_id} · {c.sku_name}</option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Units Produced</span>
                  <input value={actUnits} onChange={(e) => setActUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Mat Qty Used</span>
                  <input value={actMatQty} onChange={(e) => setActMatQty(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Mat Price (KES)</span>
                  <input value={actMatPriceKes} onChange={(e) => setActMatPriceKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Labour Hrs</span>
                  <input value={actLabHrs} onChange={(e) => setActLabHrs(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Labour Rate (KES)</span>
                  <input value={actLabRateKes} onChange={(e) => setActLabRateKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Var OH (KES)</span>
                  <input value={actVarOhKes} onChange={(e) => setActVarOhKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">Actual Fixed OH (KES)</span>
                  <input value={actFixOhKes} onChange={(e) => setActFixOhKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
                <label className="flex items-center gap-2 pt-4">
                  <input type="checkbox" checked={postVarianceGl} onChange={(e) => setPostVarianceGl(e.target.checked)} />
                  <span className="text-slate-700">Post to GL (5112)</span>
                </label>
              </div>

              {liveVariancePreview && (
                <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>Total Variance ({liveVariancePreview.classification})</span>
                    <span className={liveVariancePreview.total_variance_minor > 0 ? 'text-red-700' : 'text-emerald-700'}>
                      {fmtKes(liveVariancePreview.total_variance_minor)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-slate-600">
                    <div>Mat Price: {fmtKes(liveVariancePreview.material_price_var_minor)}</div>
                    <div>Mat Usage: {fmtKes(liveVariancePreview.material_usage_var_minor)}</div>
                    <div>Lab Rate: {fmtKes(liveVariancePreview.labour_rate_var_minor)}</div>
                    <div>Lab Eff: {fmtKes(liveVariancePreview.labour_efficiency_var_minor)}</div>
                    <div>Var OH Spend: {fmtKes(liveVariancePreview.var_oh_spend_var_minor)}</div>
                    <div>Var OH Eff: {fmtKes(liveVariancePreview.var_oh_eff_var_minor)}</div>
                    <div>Fix OH Budget: {fmtKes(liveVariancePreview.fixed_oh_budget_var_minor)}</div>
                    <div>Fix OH Vol: {fmtKes(liveVariancePreview.fixed_oh_volume_var_minor)}</div>
                  </div>
                </div>
              )}

              <Allow need="ledger.post"><button type="button" onClick={() => void handleRecordStdVariance()} disabled={busy || isReadOnlyRole || !selectedCardId} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
                Record &amp; Post Variance
              </button></Allow>
            </div>
          </div>

          {stdVars.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">SKU</th>
                    <th className="py-2 px-3 text-right">Mat (P+U)</th>
                    <th className="py-2 px-3 text-right">Lab (R+E)</th>
                    <th className="py-2 px-3 text-right">Var OH</th>
                    <th className="py-2 px-3 text-right">Fixed OH</th>
                    <th className="py-2 px-3 text-right">Total Variance</th>
                    <th className="py-2 px-3">Journal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stdVars.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 px-3 font-semibold">{v.sku_id}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(v.material_price_var_minor + v.material_usage_var_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(v.labour_rate_var_minor + v.labour_efficiency_var_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(v.var_oh_spend_var_minor + v.var_oh_eff_var_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(v.fixed_oh_budget_var_minor + v.fixed_oh_volume_var_minor)}</td>
                      <td className={`py-2 px-3 text-right tabular-nums font-bold ${v.total_variance_minor > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                        {fmtKes(v.total_variance_minor)}
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px]">{v.journal_id || 'Memo'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6. MARGINAL VS ABSORPTION COSTING, CONTRIBUTION MARGIN & BREAK-EVEN CVP */}
      {subTab === 'marginal_cvp' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Costing &amp; CVP Parameters</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-slate-600">Opening Inv Units</span>
                <input value={cvpOpenUnits} onChange={(e) => setCvpOpenUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Units Produced</span>
                <input value={cvpProdUnits} onChange={(e) => setCvpProdUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Units Sold</span>
                <input value={cvpSoldUnits} onChange={(e) => setCvpSoldUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Budgeted Prod Units</span>
                <input value={cvpBudgetProdUnits} onChange={(e) => setCvpBudgetProdUnits(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Sell Price (KES)</span>
                <input value={cvpPriceKes} onChange={(e) => setCvpPriceKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Var Prod / unit (KES)</span>
                <input value={cvpVarProdKes} onChange={(e) => setCvpVarProdKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Var Sell / unit (KES)</span>
                <input value={cvpVarSellKes} onChange={(e) => setCvpVarSellKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Fixed Prod OH (KES)</span>
                <input value={cvpFixProdKes} onChange={(e) => setCvpFixProdKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Fixed Admin/Sell (KES)</span>
                <input value={cvpFixAdminKes} onChange={(e) => setCvpFixAdminKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Target Profit (KES)</span>
                <input value={cvpTargetProfitKes} onChange={(e) => setCvpTargetProfitKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2 py-1 tabular-nums" />
              </label>
            </div>
          </div>

          <div className="lg:col-span-2 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
                <h4 className="text-sm font-bold text-slate-900">Marginal Costing P&amp;L</h4>
                <div className="flex justify-between"><span>Revenue</span><span className="tabular-nums font-medium">{fmtKes(cvpResult.revenue_minor)}</span></div>
                <div className="flex justify-between"><span>Variable Costs</span><span className="tabular-nums">({fmtKes(cvpResult.marginal.total_variable_cost_minor)})</span></div>
                <div className="flex justify-between border-t pt-1 font-semibold">
                  <span>Contribution Margin ({fmtBps(cvpResult.marginal.contribution_margin_ratio_bps)})</span>
                  <span className="tabular-nums">{fmtKes(cvpResult.marginal.contribution_margin_minor)}</span>
                </div>
                <div className="flex justify-between"><span>Total Fixed Costs</span><span className="tabular-nums">({fmtKes(cvpResult.marginal.fixed_costs_minor)})</span></div>
                <div className="flex justify-between border-t pt-1 font-bold text-slate-900">
                  <span>Marginal Operating Profit</span>
                  <span className="tabular-nums">{fmtKes(cvpResult.marginal.operating_profit_minor)}</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2 text-xs">
                <h4 className="text-sm font-bold text-slate-900">Absorption Costing P&amp;L</h4>
                <div className="flex justify-between"><span>Revenue</span><span className="tabular-nums font-medium">{fmtKes(cvpResult.revenue_minor)}</span></div>
                <div className="flex justify-between"><span>Adjusted COGS (Closing Inv {cvpResult.closing_inventory_units})</span><span className="tabular-nums">({fmtKes(cvpResult.absorption.adjusted_cogs_minor)})</span></div>
                <div className="flex justify-between"><span>Under/(Over) Absorbed OH</span><span className="tabular-nums">{fmtKes(cvpResult.absorption.under_or_over_absorbed_oh_minor)}</span></div>
                <div className="flex justify-between border-t pt-1 font-semibold"><span>Gross Profit</span><span className="tabular-nums">{fmtKes(cvpResult.absorption.gross_profit_minor)}</span></div>
                <div className="flex justify-between"><span>Selling &amp; Admin</span><span className="tabular-nums">({fmtKes(cvpResult.absorption.selling_admin_minor)})</span></div>
                <div className="flex justify-between border-t pt-1 font-bold text-slate-900">
                  <span>Absorption Operating Profit</span>
                  <span className="tabular-nums">{fmtKes(cvpResult.absorption.operating_profit_minor)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-slate-500">Profit Diff (Abs - Marg)</p>
                <p className="font-bold text-slate-900 tabular-nums">{fmtKes(cvpResult.reconciliation.absorption_minus_marginal_profit_minor)}</p>
                <p className="text-[11px] text-emerald-700">
                  {cvpResult.reconciliation.reconciled ? 'Reconciled via Δ Inv × Fixed OH Rate' : 'Check rounding'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Break-Even Point</p>
                <p className="font-bold text-slate-900 tabular-nums">
                  {cvpResult.break_even.break_even_units ?? '—'} units
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {cvpResult.break_even.break_even_revenue_minor !== null ? fmtKes(cvpResult.break_even.break_even_revenue_minor) : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Margin of Safety</p>
                <p className="font-bold text-slate-900 tabular-nums">
                  {cvpResult.break_even.margin_of_safety_units ?? '—'} units ({fmtBps(cvpResult.break_even.margin_of_safety_bps)})
                </p>
              </div>
              <div>
                <p className="text-slate-500">Target Profit Volume</p>
                <p className="font-bold text-slate-900 tabular-nums">
                  {cvpResult.break_even.target_profit_units ?? '—'} units
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {cvpResult.break_even.target_profit_revenue_minor !== null ? fmtKes(cvpResult.break_even.target_profit_revenue_minor) : '—'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. SEGMENT REPORTING & INTER-BRANCH TRANSFER PRICING */}
      {subTab === 'segments_tp' && profData && meta && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Allow need="ledger.post"><form onSubmit={handleSaveTpPolicy} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Transfer Pricing Policy</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600">Code</span>
                  <input value={tpPolicyCode} onChange={(e) => setTpPolicyCode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Method</span>
                  <MazeSelect value={tpPolicyMethod} onChange={(e) => setTpPolicyMethod(e.target.value as TransferPricingMethod)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    <option value="COST">COST</option>
                    <option value="COST_PLUS_MARKUP">COST_PLUS_MARKUP</option>
                    <option value="MARKET_PRICE">MARKET_PRICE</option>
                    <option value="NEGOTIATED">NEGOTIATED</option>
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Policy Name</span>
                  <input value={tpPolicyName} onChange={(e) => setTpPolicyName(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Markup (%)</span>
                  <input value={tpPolicyMarkupPct} onChange={(e) => setTpPolicyMarkupPct(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
                </label>
              </div>
              <button type="submit" disabled={busy || isReadOnlyRole} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
                Save Policy
              </button>
            </form></Allow>

            <Allow need="ledger.post"><form onSubmit={handlePostTransfer} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Post Inter-Branch Transfer Pricing</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600">From Branch</span>
                  <MazeSelect value={tpFromBranch} onChange={(e) => setTpFromBranch(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    {meta.branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">To Branch</span>
                  <MazeSelect value={tpToBranch} onChange={(e) => setTpToBranch(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    {meta.branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Base Cost (KES)</span>
                  <input value={tpBaseCostKes} onChange={(e) => setTpBaseCostKes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" required />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Policy</span>
                  <MazeSelect value={tpPolicyId} onChange={(e) => setTpPolicyId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                    <option value="">Manual / Rule Default</option>
                    {meta.transfer_policies.map((p) => (
                      <option key={p.id} value={p.id}>{p.code} ({(p.markup_bps / 100).toFixed(1)}%)</option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Date</span>
                  <input type="date" value={tpDate} onChange={(e) => setTpDate(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600">Description</span>
                  <input value={tpDesc} onChange={(e) => setTpDesc(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
                </label>
              </div>
              <button type="submit" disabled={busy || isReadOnlyRole || meta.branches.length < 2} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50">
                Post Paired Inter-Branch Journals
              </button>
            </form></Allow>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Segment Report with Inter-Segment Eliminations (Threshold: {fmtBps(profData.segment_report.materiality_threshold_bps)})
              </h3>
              <span className="text-xs font-semibold text-emerald-700">
                Consolidated External Revenue: {fmtKes(profData.segment_report.consolidated_revenue_minor)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Segment</th>
                    <th className="py-2 px-3 text-right">External Rev</th>
                    <th className="py-2 px-3 text-right">Internal Transfer Rev</th>
                    <th className="py-2 px-3 text-right">Segment Profit</th>
                    <th className="py-2 px-3 text-right">Rev Share</th>
                    <th className="py-2 px-3">Materiality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profData.segment_report.segments.map((s) => (
                    <tr key={s.segment_id}>
                      <td className="py-2 px-3 font-semibold">{s.segment_name}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.external_revenue_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtKes(s.internal_transfer_revenue_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{fmtKes(s.segment_profit_minor)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{fmtBps(s.revenue_share_bps)}</td>
                      <td className="py-2 px-3">{s.is_reportable_material ? 'Reportable' : 'Below Threshold'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                  <tr>
                    <td className="py-2 px-3">Inter-Segment Eliminations</td>
                    <td className="py-2 px-3 text-right tabular-nums">—</td>
                    <td className="py-2 px-3 text-right tabular-nums text-amber-700">
                      ({fmtKes(profData.segment_report.inter_segment_revenue_elimination_minor)})
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-amber-700">
                      ({fmtKes(profData.segment_report.inter_segment_profit_elimination_minor)})
                    </td>
                    <td colSpan={2} className="py-2 px-3 text-right">
                      Consolidated Profit: {fmtKes(profData.segment_report.consolidated_segment_profit_minor)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {transfers.length > 0 && (
              <div className="pt-2 text-xs text-slate-600">
                Recent transfers in {activePeriod}: {transfers.length} posted ({transfers.map((t) => `${t.from_branch_id}->${t.to_branch_id} ${fmtKes(t.transfer_price_minor)}`).slice(0, 3).join(', ')})
              </div>
            )}
          </div>
        </div>
      )}

      {/* 8. EFFECTIVE-DATED COST & REGULATORY POLICY RULES */}
      {subTab === 'rules' && meta && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="ledger.post"><form onSubmit={handleSaveRule} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Update Effective-Dated Cost / Regulatory Rule</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="sm:col-span-2 space-y-1">
                <span className="text-slate-600">Rule Code</span>
                <MazeSelect value={ruleCode} onChange={(e) => setRuleCode(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  <option value="INTERBRANCH_TRANSFER_TAX_BPS">INTERBRANCH_TRANSFER_TAX_BPS</option>
                  <option value="TRANSFER_PRICING_MARKUP_CAP_BPS">TRANSFER_PRICING_MARKUP_CAP_BPS</option>
                  <option value="STANDARD_COST_VARIANCE_ALERT_BPS">STANDARD_COST_VARIANCE_ALERT_BPS</option>
                  <option value="SEGMENT_MATERIALITY_THRESHOLD_BPS">SEGMENT_MATERIALITY_THRESHOLD_BPS</option>
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Value (bps, 100 = 1%)</span>
                <input value={ruleBps} onChange={(e) => setRuleBps(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 tabular-nums" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Effective From</span>
                <input type="date" value={ruleFrom} onChange={(e) => setRuleFrom(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Verification Status</span>
                <MazeSelect value={ruleStatus} onChange={(e) => setRuleStatus(e.target.value as VerificationStatus)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5">
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600">Notes</span>
                <input value={ruleDesc} onChange={(e) => setRuleDesc(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5" />
              </label>
            </div>
            <button type="submit" disabled={busy || isReadOnlyRole} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50">
              Save Rule Version
            </button>
          </form></Allow>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-3">Rule</th>
                  <th className="py-2 px-3 text-right">BPS</th>
                  <th className="py-2 px-3">Effective From</th>
                  <th className="py-2 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {meta.rules.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-semibold">{r.rule_code}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{r.rule_value_bps ?? '—'}</td>
                    <td className="py-2 px-3">{r.effective_from}</td>
                    <td className="py-2 px-3">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                        r.verification_status === 'VERIFIED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-800'
                      }`}>
                        {r.verification_status === 'NEEDS_VERIFICATION' && <AlertTriangle className="w-3 h-3" />}
                        {r.verification_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
