import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Clock,
  GitBranch,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { StaffActorHeaders } from '../../lib/governanceApi.ts';
import {
  workflowsApi,
  type WorkflowDefinitionWithSteps,
  type WorkflowInstanceWithEvents,
} from '../../lib/workflowsApi.ts';
import type { WorkflowApproverType } from '../../shared/workflows/engine.ts';

interface WorkflowDesignerPanelProps {
  sessionToken?: string | null;
  staffHeaders?: StaffActorHeaders;
  isReadOnlyRole?: boolean;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
  onWorkflowChanged?: () => void;
}

interface DraftStep {
  step_no: number;
  step_name: string;
  approver_type: WorkflowApproverType;
  approver_role: string;
  approver_uid: string;
  required_approvals: number;
  escalate_after_days: number;
  escalate_to_role: string;
}

export const WorkflowDesignerPanel: React.FC<WorkflowDesignerPanelProps> = ({
  sessionToken,
  staffHeaders,
  isReadOnlyRole = false,
  onNotify,
  onWorkflowChanged,
}) => {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [definitions, setDefinitions] = useState<WorkflowDefinitionWithSteps[]>([]);
  const [instances, setInstances] = useState<WorkflowInstanceWithEvents[]>([]);

  // Definition Editor Form
  const [workflowCode, setWorkflowCode] = useState('');
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('franchise_royalty_invoice');
  const [actionType, setActionType] = useState('FRANCHISE_INVOICE_ISSUE');
  const [steps, setSteps] = useState<DraftStep[]>([
    {
      step_no: 1,
      step_name: 'Finance Check',
      approver_type: 'ROLE',
      approver_role: 'accountant',
      approver_uid: '',
      required_approvals: 1,
      escalate_after_days: 3,
      escalate_to_role: 'manager',
    },
    {
      step_no: 2,
      step_name: 'Owner Sign-Off',
      approver_type: 'ROLE',
      approver_role: 'owner',
      approver_uid: '',
      required_approvals: 1,
      escalate_after_days: 5,
      escalate_to_role: 'admin',
    },
  ]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [defsRes, instRes] = await Promise.all([
        workflowsApi.listDefinitions(sessionToken, staffHeaders),
        workflowsApi.listInstances('ALL', sessionToken, staffHeaders),
      ]);
      setDefinitions(defsRes.definitions || []);
      setInstances(instRes.instances || []);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to load workflows', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken, staffHeaders]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        step_no: prev.length + 1,
        step_name: `Approval Step ${prev.length + 1}`,
        approver_type: 'ROLE',
        approver_role: 'manager',
        approver_uid: '',
        required_approvals: 1,
        escalate_after_days: 3,
        escalate_to_role: 'owner',
      },
    ]);
  };

  const handleSaveDefinition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workflowCode.trim() || !name.trim() || steps.length === 0) return;
    setBusy(true);
    try {
      await workflowsApi.saveDefinition(
        {
          workflow_code: workflowCode.trim(),
          name: name.trim(),
          entity_type: entityType.trim(),
          action_type: actionType.trim(),
          verification_status: 'VERIFIED',
          active: true,
          steps: steps.map((s, idx) => ({
            step_no: idx + 1,
            step_name: s.step_name.trim() || `Step ${idx + 1}`,
            approver_type: s.approver_type,
            approver_role: s.approver_type === 'ROLE' ? s.approver_role : undefined,
            approver_uid: s.approver_type === 'USER' ? s.approver_uid : undefined,
            required_approvals: s.required_approvals,
            escalate_after_days: s.escalate_after_days,
            escalate_to_role: s.escalate_to_role || 'owner',
          })),
        },
        sessionToken,
        staffHeaders
      );
      setWorkflowCode('');
      setName('');
      onNotify?.('Table-driven workflow definition saved (zero code changes required).', 'ok');
      await loadAll();
      onWorkflowChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Failed to save workflow', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleEscalateDue = async () => {
    setBusy(true);
    try {
      const res = await workflowsApi.escalateDue({}, sessionToken, staffHeaders);
      onNotify?.(
        `Checked ${res.checked_count} pending workflow(s); ${res.escalated_count} escalated.`,
        'ok'
      );
      await loadAll();
      onWorkflowChanged?.();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Escalation sweep failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <GitBranch className="w-4 h-4 text-emerald-700" />
            Generic Table-Driven Workflow Engine &amp; Escalations
          </h3>
          <p className="text-xs text-slate-500">
            Configure multi-step approval chains, approver roles/users &amp; SLA escalation days in database tables. Active steps route directly into the Approvals Inbox.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!isReadOnlyRole && (
            <Allow need="purchases.approve"><button
              type="button"
              disabled={busy}
              onClick={() => void handleEscalateDue()}
              className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 flex items-center gap-1 disabled:opacity-50"
            >
              <Clock className="w-3.5 h-3.5" /> Run SLA Escalation Sweep
            </button></Allow>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {!isReadOnlyRole && (
          <Allow need="branches.manage"><form
            onSubmit={handleSaveDefinition}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
          >
            <h4 className="text-xs font-bold text-slate-900">
              Create / Update Table-Driven Workflow
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Code (e.g. CAPEX_SIGN)"
                value={workflowCode}
                onChange={(e) => setWorkflowCode(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Workflow Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Entity Type"
                value={entityType}
                onChange={(e) => setEntityType(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                required
              />
              <input
                type="text"
                placeholder="Action Type"
                value={actionType}
                onChange={(e) => setActionType(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                required
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700">Ordered Steps</span>
                <button
                  type="button"
                  onClick={handleAddStep}
                  className="text-[11px] font-bold text-emerald-700 hover:underline flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" /> Add Step
                </button>
              </div>
              {steps.map((st, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-700">Step #{idx + 1}</span>
                    {steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-red-600 hover:text-red-800"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    <input
                      type="text"
                      placeholder="Step Name"
                      value={st.step_name}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, step_name: e.target.value } : x))
                        )
                      }
                      className="col-span-2 px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                    />
                    <MazeSelect
                      value={st.approver_role}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, approver_role: e.target.value } : x))
                        )
                      }
                      className="px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                    >
                      <option value="accountant">Role: accountant</option>
                      <option value="manager">Role: manager</option>
                      <option value="owner">Role: owner</option>
                      <option value="admin">Role: admin</option>
                    </MazeSelect>
                    <input
                      type="number"
                      min={0}
                      max={90}
                      title="Escalate after days"
                      value={st.escalate_after_days}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, escalate_after_days: Number(e.target.value || 0) } : x
                          )
                        )
                      }
                      className="px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-50"
            >
              Save Workflow Definition
            </button>
          </form></Allow>
        )}

        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900">
              Configured Workflows ({definitions.length})
            </h4>
            <div className="divide-y divide-slate-100">
              {definitions.map((def) => (
                <div key={def.id} className="py-2 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{def.name}</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                      {def.workflow_code}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Trigger: {def.entity_type} / {def.action_type} · {def.verification_status}
                  </p>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {def.steps.map((s) => (
                      <span
                        key={s.id}
                        className="text-[10px] px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900"
                      >
                        {s.step_no}. {s.step_name} ({s.approver_role || s.approver_uid || 'any'}) ·{' '}
                        {s.escalate_after_days}d -&gt; {s.escalate_to_role || 'owner'}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-900">
              Running &amp; Recent Workflow Instances ({instances.length})
            </h4>
            {instances.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No workflow instances yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {instances.map((inst) => (
                  <div key={inst.id} className="py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{inst.summary}</span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                        {inst.status} · Step {inst.current_step_no}/{inst.total_steps}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1">
                      <ArrowUpRight className="w-3 h-3" />
                      {inst.workflow_code} · Escalations: {inst.escalated_count}
                      {inst.escalation_due_at
                        ? ` · SLA Due: ${inst.escalation_due_at.slice(0, 16).replace('T', ' ')}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
