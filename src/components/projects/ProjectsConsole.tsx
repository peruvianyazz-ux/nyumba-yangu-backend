import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  DollarSign,
  Flag,
  Plus,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  addProjectMilestone,
  billProjectMilestone,
  createProject,
  getEngineSwitches,
  getProjectsRules,
  listProjects,
  recognizeProjectCogs,
  recordProjectCost,
  toggleEngineSwitch,
  type EnrichedProjectRecord,
} from '../../lib/projectsApi.ts';
import type { OperationsEngineRuleRecord } from '../../shared/engineSwitches.ts';
import type { ProjectBillingType } from '../../shared/projects/projectEngine.ts';
import type { VendorSku } from '../../shared/types.ts';

interface ProjectsConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type PrjTab = 'portfolio' | 'milestones_costs' | 'rules';

function fmtKesMinor(minor: number | null | undefined): string {
  const kes = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${kes.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPctBps(bps: number | null | undefined): string {
  return `${(Math.trunc(Number(bps || 0)) / 100).toFixed(1)}%`;
}

export const ProjectsConsole: React.FC<ProjectsConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<PrjTab>('portfolio');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [projects, setProjects] = useState<EnrichedProjectRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [rules, setRules] = useState<OperationsEngineRuleRecord[]>([]);

  // Create Project Form
  const [name, setName] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [billingType, setBillingType] = useState<ProjectBillingType>('MILESTONE');
  const [contractKes, setContractKes] = useState('150000');
  const [budgetMatKes, setBudgetMatKes] = useState('50000');
  const [budgetLabKes, setBudgetLabKes] = useState('40000');

  // Add Milestone Form
  const [msTitle, setMsTitle] = useState('');
  const [msAmountKes, setMsAmountKes] = useState('50000');

  // Add Cost Form
  const [costType, setCostType] = useState<'MATERIAL' | 'LABOUR' | 'SUBCONTRACT' | 'OVERHEAD'>('LABOUR');
  const [costSkuId, setCostSkuId] = useState(skus[0]?.id || '');
  const [costQty, setCostQty] = useState('1');
  const [costHours, setCostHours] = useState('8');
  const [costRateKes, setCostRateKes] = useState('1200');
  const [costDesc, setCostDesc] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sw, list, rl] = await Promise.all([
        getEngineSwitches(sessionToken),
        listProjects(sessionToken),
        getProjectsRules(sessionToken),
      ]);
      setEngineEnabled(sw.effective?.PROJECTS?.enabled ?? true);
      setProjects(list);
      setRules(rl.rules || []);
      if (!selectedId && list.length > 0) setSelectedId(list[0].id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load projects', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify, selectedId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!costSkuId && skus.length > 0) setCostSkuId(skus[0].id);
  }, [skus, costSkuId]);

  const selectedProject = projects.find((p) => p.id === selectedId) || projects[0] || null;

  const handleToggleEngine = async () => {
    setBusy(true);
    try {
      await toggleEngineSwitch(
        { engine_key: 'PROJECTS', enabled: !engineEnabled, verification_status: 'VERIFIED' },
        sessionToken
      );
      onNotify(`Projects engine ${!engineEnabled ? 'enabled' : 'disabled'}.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle engine', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const res = (await createProject(
        {
          name: name.trim(),
          customer_name: customerName.trim() || undefined,
          billing_type: billingType,
          contract_revenue_minor: Math.max(0, Math.round(Number(contractKes || 0) * 100)),
          budget_material_minor: Math.max(0, Math.round(Number(budgetMatKes || 0) * 100)),
          budget_labour_minor: Math.max(0, Math.round(Number(budgetLabKes || 0) * 100)),
        },
        sessionToken
      )) as { project?: { id: string } };
      setName('');
      setCustomerName('');
      if (res.project?.id) setSelectedId(res.project.id);
      onNotify('Project and budgets created.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create project', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject || !msTitle.trim()) return;
    setBusy(true);
    try {
      await addProjectMilestone(
        selectedProject.id,
        {
          title: msTitle.trim(),
          billing_amount_minor: Math.max(0, Math.round(Number(msAmountKes || 0) * 100)),
          seq_no: (selectedProject.milestones?.length || 0) + 1,
        },
        sessionToken
      );
      setMsTitle('');
      onNotify('Project milestone added.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add milestone', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleBillMilestone = async (milestoneId: string) => {
    if (!selectedProject) return;
    setBusy(true);
    try {
      await billProjectMilestone(selectedProject.id, milestoneId, {}, sessionToken);
      onNotify('Milestone billed & AR/Revenue GL journal posted.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to bill milestone', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordCost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    setBusy(true);
    try {
      await recordProjectCost(
        selectedProject.id,
        {
          entry_type: costType,
          sku_id: costType === 'MATERIAL' ? costSkuId || undefined : undefined,
          qty_milli: costType === 'MATERIAL' ? Math.max(1, Math.round(Number(costQty || 1) * 1000)) : 1000,
          hours_milli: costType === 'LABOUR' ? Math.max(1, Math.round(Number(costHours || 1) * 1000)) : 0,
          unit_cost_minor: costType === 'LABOUR' ? Math.max(1, Math.round(Number(costRateKes || 0) * 100)) : undefined,
          amount_minor:
            costType === 'SUBCONTRACT' || costType === 'OVERHEAD' || (costType === 'MATERIAL' && !costSkuId)
              ? Math.max(1, Math.round(Number(costRateKes || 0) * 100))
              : undefined,
          description: costDesc.trim() || `${costType} charge`,
        },
        sessionToken
      );
      setCostDesc('');
      onNotify(`Project ${costType.toLowerCase()} cost posted to WIP.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record project cost', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecognizeCogs = async () => {
    if (!selectedProject) return;
    setBusy(true);
    try {
      await recognizeProjectCogs(selectedProject.id, {}, sessionToken);
      onNotify('Project WIP recognized to COGS (5010).', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to recognize WIP to COGS', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Projects: Budgets, Milestones, Labour/Materials &amp; Profitability
          </h3>
          <p className="text-xs text-slate-500">
            Track project costing with WIP (1345) accumulation, milestone AR billing (1100/4020) &amp; live margin reporting.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isReadOnlyRole && (
            <Allow need="branches.manage"><button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleEngine()}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                engineEnabled
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-slate-100 border-slate-300 text-slate-700'
              }`}
            >
              Projects: {engineEnabled ? 'ON' : 'OFF'}
            </button></Allow>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-2">
        {(
          [
            { id: 'portfolio', label: `Projects & Profitability (${projects.length})`, icon: TrendingUp },
            { id: 'milestones_costs', label: 'Milestones & Costs', icon: Briefcase },
            { id: 'rules', label: `Project Rules (${rules.length})`, icon: Flag },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold min-w-0 ${
                tab === item.id
                  ? 'bg-[#ECFDF5] border-[#0F5132] text-[#0F5132]'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'portfolio' && (
        <div className="space-y-4">
          {!isReadOnlyRole && engineEnabled && (
            <Allow need="ledger.post"><form
              onSubmit={handleCreateProject}
              className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Solar Roof Install"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Client</label>
                <input
                  type="text"
                  placeholder="Client name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Billing Type</label>
                <MazeSelect
                  value={billingType}
                  onChange={(e) => setBillingType(e.target.value as ProjectBillingType)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  <option value="MILESTONE">Milestone</option>
                  <option value="FIXED_PRICE">Fixed Price</option>
                  <option value="TIME_AND_MATERIALS">Time &amp; Materials</option>
                  <option value="INTERNAL">Internal Capex/R&amp;D</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Contract Rev (KES)</label>
                <input
                  type="number"
                  min="0"
                  value={contractKes}
                  onChange={(e) => setContractKes(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Mat / Lab Budget (KES)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    min="0"
                    value={budgetMatKes}
                    onChange={(e) => setBudgetMatKes(e.target.value)}
                    className="w-1/2 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                  />
                  <input
                    type="number"
                    min="0"
                    value={budgetLabKes}
                    onChange={(e) => setBudgetLabKes(e.target.value)}
                    className="w-1/2 rounded-lg border border-slate-200 px-2 py-2 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F5132] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0B3D26] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                New Project
              </button>
            </form></Allow>
          )}

          <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
            {projects.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No projects created yet.</div>
            ) : (
              projects.map((p) => {
                const prof = p.profitability;
                return (
                  <div key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900">{p.project_code}</span>
                        <span className="text-xs font-semibold text-slate-900">{p.name}</span>
                        <span className="px-2 py-0.5 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-semibold">
                          {p.status}
                        </span>
                        {prof.budget_alert_triggered && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            Budget Burn {fmtPctBps(prof.budget_burn_bps)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        Contract {fmtKesMinor(prof.contract_revenue_minor)} · Billed {fmtKesMinor(prof.billed_revenue_minor)} · Cost {fmtKesMinor(prof.actual_total_cost_minor)}/{fmtKesMinor(prof.budget_total_cost_minor)} · Gross Profit {fmtKesMinor(prof.gross_profit_billed_minor)} ({fmtPctBps(prof.gross_margin_billed_bps)})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(p.id);
                        setTab('milestones_costs');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Manage Milestones &amp; Costs
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === 'milestones_costs' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label className="text-xs font-semibold text-slate-700">Active Project:</label>
              <MazeSelect
                value={selectedProject?.id || ''}
                onChange={(e) => setSelectedId(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.project_code} — {p.name}
                  </option>
                ))}
              </MazeSelect>
            </div>
            {selectedProject && !isReadOnlyRole && Number(selectedProject.actual_wip_minor) > 0 && (
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy}
                onClick={() => void handleRecognizeCogs()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Recognize WIP ({fmtKesMinor(selectedProject.actual_wip_minor)}) to COGS
              </button></Allow>
            )}
          </div>

          {selectedProject && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Milestones */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Milestones &amp; Progress Billing
                </h4>
                {!isReadOnlyRole && engineEnabled && (
                  <Allow need="ledger.post"><form onSubmit={handleAddMilestone} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Milestone title"
                      value={msTitle}
                      onChange={(e) => setMsTitle(e.target.value)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      placeholder="Amount KES"
                      value={msAmountKes}
                      onChange={(e) => setMsAmountKes(e.target.value)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-[#0F5132] px-2.5 py-1.5 text-xs font-semibold text-white"
                    >
                      Add Milestone
                    </button>
                  </form></Allow>
                )}
                <div className="divide-y divide-slate-100">
                  {(selectedProject.milestones || []).map((ms) => (
                    <div key={ms.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">{ms.seq_no}. {ms.title}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {fmtKesMinor(ms.billing_amount_minor)} · {ms.status}
                        </p>
                      </div>
                      {!isReadOnlyRole && engineEnabled && ms.status !== 'BILLED' && (
                        <Allow need="ledger.post"><button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleBillMilestone(ms.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                        >
                          <DollarSign className="w-3 h-3" />
                          Bill AR
                        </button></Allow>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Labour & Material Costs */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Labour, Material &amp; Subcontract Costs
                </h4>
                {!isReadOnlyRole && engineEnabled && (
                  <Allow need="ledger.post"><form onSubmit={handleRecordCost} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <MazeSelect
                      value={costType}
                      onChange={(e) => setCostType(e.target.value as 'MATERIAL' | 'LABOUR' | 'SUBCONTRACT' | 'OVERHEAD')}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    >
                      <option value="LABOUR">Labour</option>
                      <option value="MATERIAL">Material (Stock Issue)</option>
                      <option value="SUBCONTRACT">Subcontract</option>
                      <option value="OVERHEAD">Overhead</option>
                    </MazeSelect>
                    {costType === 'MATERIAL' ? (
                      <MazeSelect
                        value={costSkuId}
                        onChange={(e) => setCostSkuId(e.target.value)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      >
                        {skus.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </MazeSelect>
                    ) : (
                      <input
                        type="text"
                        placeholder="Description"
                        value={costDesc}
                        onChange={(e) => setCostDesc(e.target.value)}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                      />
                    )}
                    <input
                      type="number"
                      step="any"
                      min="0.01"
                      placeholder={costType === 'MATERIAL' ? 'Qty' : costType === 'LABOUR' ? 'Hours' : 'Units'}
                      value={costType === 'MATERIAL' ? costQty : costHours}
                      onChange={(e) => (costType === 'MATERIAL' ? setCostQty(e.target.value) : setCostHours(e.target.value))}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min="1"
                      placeholder={costType === 'LABOUR' ? 'Rate KES/hr' : 'Amount KES'}
                      value={costRateKes}
                      onChange={(e) => setCostRateKes(e.target.value)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="sm:col-span-2 rounded-lg bg-[#0F5132] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Record Cost to WIP (1345)
                    </button>
                  </form></Allow>
                )}
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {(selectedProject.cost_entries || []).map((ce) => (
                    <div key={ce.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-slate-800">{ce.entry_type}</span>{' '}
                        <span className="text-slate-600">· {ce.description}</span>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {fmtKesMinor(ce.amount_minor)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'rules' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3 font-semibold">Rule Code</th>
                <th className="p-3 font-semibold">Value</th>
                <th className="p-3 font-semibold">Effective From</th>
                <th className="p-3 font-semibold">Verification</th>
                <th className="p-3 font-semibold">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map((r) => (
                <tr key={r.id}>
                  <td className="p-3 font-mono font-semibold text-slate-900">{r.rule_code}</td>
                  <td className="p-3 font-mono">{r.rule_value_text ?? r.rule_value_bps ?? '-'}</td>
                  <td className="p-3 font-mono">{r.effective_from}</td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded border text-[11px] font-semibold bg-amber-50 border-amber-200 text-amber-800">
                      {r.verification_status}
                    </span>
                  </td>
                  <td className="p-3 text-slate-600">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
