import { MazeSelect } from '../MazeSelect.tsx';
import { api } from '../../lib/api.ts';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Landmark,
  RefreshCw,
  ShieldAlert,
  Users,
  Wallet,
} from 'lucide-react';
import { payrollApi, type PayrollOverviewResponse } from '../../lib/payrollApi.ts';
import type {
  ComputedPayrollRunSummary,
  P9AnnualTaxCard,
  PayrollVerificationStatus,
  StatutoryReturnExport,
  StatutoryReturnType,
} from '../../shared/payroll/engine.ts';
import type { VendorStaffMember, VendorStaffRole } from '../../shared/types.ts';
import { ASSIGNABLE_ROLES } from '../../shared/orgRbac/assignableRoles.ts';

interface PayrollHrConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type PayrollSubTab = 'people' | 'leave_attendance' | 'statutory' | 'runs' | 'loans_p9_budget';

function fmtMinorKes(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBps(bps: number): string {
  return `${(Number(bps || 0) / 100).toFixed(2)}%`;
}

function downloadCsv(filename: string, csvText: string): void {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const PayrollHrConsole: React.FC<PayrollHrConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<PayrollSubTab>('people');
  const [overview, setOverview] = useState<PayrollOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [staffMembers, setStaffMembers] = useState<VendorStaffMember[]>([]);
  const [provisionRoles, setProvisionRoles] = useState<Record<string, string>>({});

  // Employee form
  const [empId, setEmpId] = useState('');
  const [empStaffId, setEmpStaffId] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [empName, setEmpName] = useState('');
  const [empDept, setEmpDept] = useState('Operations');
  const [empTitle, setEmpTitle] = useState('Staff');
  const [empType, setEmpType] = useState('PERMANENT');
  const [empPayMethod, setEmpPayMethod] = useState('MPESA');
  const [empPhone, setEmpPhone] = useState('');
  const [empKraPin, setEmpKraPin] = useState('');
  const [empNssfNo, setEmpNssfNo] = useState('');
  const [empShifNo, setEmpShifNo] = useState('');
  const [empNationalId, setEmpNationalId] = useState('');
  const [empVerifyStatus, setEmpVerifyStatus] = useState<PayrollVerificationStatus>('NEEDS_VERIFICATION');

  // Contract form
  const [ctrEmpId, setCtrEmpId] = useState('');
  const [ctrStartDate, setCtrStartDate] = useState(() => `${periodYm}-01`);
  const [ctrBasicKes, setCtrBasicKes] = useState('45000');
  const [ctrHousingKes, setCtrHousingKes] = useState('5000');
  const [ctrTransportKes, setCtrTransportKes] = useState('3000');
  const [ctrWorkDays, setCtrWorkDays] = useState('26');
  const [ctrOtRateKes, setCtrOtRateKes] = useState('400');
  const [ctrActivate, setCtrActivate] = useState(true);

  // Pay change request form
  const [pcrEmpId, setPcrEmpId] = useState('');
  const [pcrCtrId, setPcrCtrId] = useState('');
  const [pcrEffDate, setPcrEffDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [pcrNewBasicKes, setPcrNewBasicKes] = useState('50000');
  const [pcrReason, setPcrReason] = useState('');

  // Leave & Attendance forms
  const [lvTypeCode, setLvTypeCode] = useState('ANNUAL');
  const [lvTypeName, setLvTypeName] = useState('Annual Leave');
  const [lvTypeDays, setLvTypeDays] = useState('21');
  const [lvTypePaid, setLvTypePaid] = useState(true);
  const [lvTypeStatus, setLvTypeStatus] = useState<PayrollVerificationStatus>('VERIFIED');

  const [lvBalEmpId, setLvBalEmpId] = useState('');
  const [lvBalTypeId, setLvBalTypeId] = useState('');
  const [lvBalDays, setLvBalDays] = useState('21');

  const [lvReqEmpId, setLvReqEmpId] = useState('');
  const [lvReqTypeId, setLvReqTypeId] = useState('');
  const [lvReqStart, setLvReqStart] = useState(() => `${periodYm}-10`);
  const [lvReqDays, setLvReqDays] = useState('2');
  const [lvReqReason, setLvReqReason] = useState('');

  const [attEmpId, setAttEmpId] = useState('');
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attWorkedMins, setAttWorkedMins] = useState('480');
  const [attOtMins, setAttOtMins] = useState('0');
  const [attStatus, setAttStatus] = useState('PRESENT');

  // Statutory Rule form
  const [statCode, setStatCode] = useState('HOUSING_LEVY');
  const [statName, setStatName] = useState('Affordable Housing Levy');
  const [statFamily, setStatFamily] = useState('HOUSING_LEVY');
  const [statRateBps, setStatRateBps] = useState('150');
  const [statFixedKes, setStatFixedKes] = useState('0');
  const [statLowerKes, setStatLowerKes] = useState('0');
  const [statUpperKes, setStatUpperKes] = useState('');
  const [statReliefPctBps, setStatReliefPctBps] = useState('0');
  const [statReliefCapKes, setStatReliefCapKes] = useState('0');
  const [statEmprRateBps, setStatEmprRateBps] = useState('150');
  const [statEmprFixedKes, setStatEmprFixedKes] = useState('0');
  const [statTaxDed, setStatTaxDed] = useState(true);
  const [statEffFrom, setStatEffFrom] = useState('2025-01-01');
  const [statVerify, setStatVerify] = useState<PayrollVerificationStatus>('NEEDS_VERIFICATION');

  // PAYE Bands JSON/Editor
  const [bandFrom, setBandFrom] = useState('2025-01-01');
  const [bandVerify, setBandVerify] = useState<PayrollVerificationStatus>('NEEDS_VERIFICATION');
  const [bandText, setBandText] = useState(
    '0,24000,1000\n24000,32333,2500\n32333,500000,3000\n500000,800000,3250\n800000,,3500'
  );

  // Custom deduction
  const [dedCode, setDedCode] = useState('SACCO');
  const [dedName, setDedName] = useState('Staff SACCO');
  const [dedCategory, setDedCategory] = useState('SACCO');
  const [dedMode, setDedMode] = useState('FIXED_MINOR');
  const [dedAmtKes, setDedAmtKes] = useState('2000');
  const [dedAssignEmpId, setDedAssignEmpId] = useState('');
  const [dedAssignTypeId, setDedAssignTypeId] = useState('');
  const [dedAssignAmtKes, setDedAssignAmtKes] = useState('2000');

  // Payroll run & preview
  const [payDate, setPayDate] = useState(() => `${periodYm}-28`);
  const [previewRun, setPreviewRun] = useState<ComputedPayrollRunSummary | null>(null);
  const [settlementAccount, setSettlementAccount] = useState<'1030' | '1020' | '1010'>('1030');

  // Loans, P9, Returns & Budgets
  const [loanEmpId, setLoanEmpId] = useState('');
  const [loanType, setLoanType] = useState<'SALARY_ADVANCE' | 'STAFF_LOAN'>('SALARY_ADVANCE');
  const [loanPrincipalKes, setLoanPrincipalKes] = useState('10000');
  const [loanInstKes, setLoanInstKes] = useState('5000');
  const [loanDisbAcct, setLoanDisbAcct] = useState('1020');

  const [p9EmpId, setP9EmpId] = useState('');
  const [p9Year, setP9Year] = useState(() => Number(periodYm.slice(0, 4)) || 2026);
  const [p9Card, setP9Card] = useState<P9AnnualTaxCard | null>(null);

  const [returnType, setReturnType] = useState<StatutoryReturnType>('PAYE');
  const [returnExport, setReturnExport] = useState<StatutoryReturnExport | null>(null);

  const [budgetDept, setBudgetDept] = useState('Operations');
  const [budgetGrossKes, setBudgetGrossKes] = useState('200000');
  const [budgetCostKes, setBudgetCostKes] = useState('220000');
  const [budgetHeadcount, setBudgetHeadcount] = useState('4');

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await payrollApi.getOverview(sessionToken, periodYm);
      setOverview(res);
      if (res.employees.length > 0) {
        const firstId = res.employees[0].id;
        setCtrEmpId((p) => p || firstId);
        setPcrEmpId((p) => p || firstId);
        setLvBalEmpId((p) => p || firstId);
        setLvReqEmpId((p) => p || firstId);
        setAttEmpId((p) => p || firstId);
        setDedAssignEmpId((p) => p || firstId);
        setLoanEmpId((p) => p || firstId);
        setP9EmpId((p) => p || firstId);
      }
      if (res.leave_types.length > 0) {
        const firstLt = res.leave_types[0].id;
        setLvBalTypeId((p) => p || firstLt);
        setLvReqTypeId((p) => p || firstLt);
      }
      if (res.deduction_types.length > 0) {
        setDedAssignTypeId((p) => p || res.deduction_types[0].id);
      }
      if (res.contracts.length > 0) {
        setPcrCtrId((p) => p || res.contracts[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load payroll workspace', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, periodYm, sessionToken]);

  useEffect(() => {
    setPayDate(`${periodYm}-28`);
    void loadOverview();
  }, [loadOverview, periodYm]);

  useEffect(() => {
    let active = true;
    void api.listStaff(sessionToken)
      .then((res) => {
        if (active) setStaffMembers(res.staff || []);
      })
      .catch(() => {
        // Payroll remains usable for employee records without staff accounts if the operational
        // staff directory is unavailable to the current session.
      });
    return () => {
      active = false;
    };
  }, [sessionToken]);

  const unverifiedStatutoryCount = useMemo(
    () =>
      (overview?.statutory_rules || []).filter((r) => r.verification_status === 'NEEDS_VERIFICATION')
        .length +
      ((overview?.paye_bands || []).some((b) => b.verification_status === 'NEEDS_VERIFICATION') ? 1 : 0),
    [overview]
  );

  const empMap = useMemo(
    () => new Map((overview?.employees || []).map((e) => [e.id, e])),
    [overview]
  );

  const leaveTypeMap = useMemo(
    () => new Map((overview?.leave_types || []).map((lt) => [lt.id, lt])),
    [overview]
  );

  const runAction = async (fn: () => Promise<void>, refreshLedger = false) => {
    setBusy(true);
    try {
      await fn();
      await loadOverview();
      if (refreshLedger) onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Payroll action failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Unverified Statutory Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">
              {shopName} · Kenyan Payroll, Statutory &amp; HR Ledger ({periodYm})
            </p>
            <h3 className="text-lg font-bold text-slate-900">
              Payroll, Leave, Attendance &amp; Statutory Returns
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loading || busy}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {unverifiedStatutoryCount > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                {unverifiedStatutoryCount} statutory rate / PAYE band table(s) are seeded as{' '}
                <span className="font-mono">NEEDS_VERIFICATION</span> (0 bps / KES 0 placeholders).
              </p>
              <p className="text-amber-800 mt-0.5">
                Configure and verify effective-dated KRA PAYE bands, reliefs, NSSF, SHIF, Housing Levy,
                and NITA rows in the Statutory &amp; Deductions tab before posting official payroll runs.
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-1.5 pt-1">
          {(
            [
              { id: 'people', label: 'Employees & Pay Changes', icon: Users },
              { id: 'leave_attendance', label: 'Leave & Attendance', icon: Calendar },
              { id: 'statutory', label: 'Statutory & Deductions', icon: ShieldAlert },
              { id: 'runs', label: 'Payroll Runs & Journals', icon: Landmark },
              { id: 'loans_p9_budget', label: 'Loans, P9, Returns & Budget', icon: Wallet },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                  subTab === t.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: EMPLOYEES, CONTRACTS & PAY CHANGES */}
      {subTab === 'people' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {!isReadOnlyRole && (
              <Allow need="staff.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.upsertEmployee(sessionToken, {
                      id: empId || undefined,
                      staff_id: empStaffId || undefined,
                      employee_code: empCode,
                      full_name: empName,
                      department: empDept,
                      job_title: empTitle,
                      employment_type: empType,
                      payment_method: empPayMethod,
                      mpesa_phone: empPhone || undefined,
                      kra_pin: empKraPin || undefined,
                      nssf_no: empNssfNo || undefined,
                      shif_no: empShifNo || undefined,
                      national_id: empNationalId || undefined,
                      verification_status: empVerifyStatus,
                    });
                    setEmpId('');
                    setEmpStaffId('');
                    setEmpCode('');
                    setEmpName('');
                    onNotify('Employee record saved', 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">Add / Update Employee</h4>
                <p className="text-xs text-slate-500">Link an existing More → Staff identity to update its ERP record. Staff identities already linked to payroll cannot be registered twice.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <MazeSelect
                    value={empStaffId}
                    onChange={(e) => {
                      const nextStaffId = e.target.value;
                      const selected = staffMembers.find((member) => member.id === nextStaffId);
                      const linked = overview?.employees.find((employee) => employee.staff_id === nextStaffId);
                      setEmpStaffId(nextStaffId);
                      setEmpId(linked?.id || '');
                      setEmpCode(linked?.employee_code || '');
                      setEmpName(selected?.name || linked?.full_name || '');
                      setEmpDept(linked?.department || 'Operations');
                      setEmpTitle(linked?.job_title || 'Staff');
                      setEmpType(linked?.employment_type || 'PERMANENT');
                      setEmpPayMethod(linked?.payment_method || 'MPESA');
                      setEmpPhone(linked?.mpesa_phone || linked?.phone || '');
                      setEmpKraPin(linked?.kra_pin || '');
                      setEmpNssfNo(linked?.nssf_no || '');
                      setEmpShifNo(linked?.shif_no || '');
                      setEmpNationalId(linked?.national_id || '');
                      setEmpVerifyStatus(linked?.verification_status || 'NEEDS_VERIFICATION');
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Employee record only — no staff account</option>
                    {staffMembers.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.name} · {member.role}{overview?.employees.some((employee) => employee.staff_id === member.id) ? ' · Linked' : ' · Not linked'}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    required
                    placeholder="Employee Code (e.g. EMP-001)"
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    required
                    placeholder="Full Name"
                    value={empName}
                    onChange={(e) => setEmpName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    placeholder="Department"
                    value={empDept}
                    onChange={(e) => setEmpDept(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    placeholder="Job Title"
                    value={empTitle}
                    onChange={(e) => setEmpTitle(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={empType}
                    onChange={(e) => setEmpType(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="PERMANENT">Permanent</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="CASUAL">Casual</option>
                    <option value="INTERN">Intern</option>
                  </MazeSelect>
                  <MazeSelect
                    value={empPayMethod}
                    onChange={(e) => setEmpPayMethod(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="MPESA">M-Pesa</option>
                    <option value="BANK">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                  </MazeSelect>
                  <input
                    placeholder="KRA PIN (optional)"
                    value={empKraPin}
                    onChange={(e) => setEmpKraPin(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    placeholder="National ID (optional)"
                    value={empNationalId}
                    onChange={(e) => setEmpNationalId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    placeholder="NSSF No (optional)"
                    value={empNssfNo}
                    onChange={(e) => setEmpNssfNo(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    placeholder="SHIF No (optional)"
                    value={empShifNo}
                    onChange={(e) => setEmpShifNo(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    placeholder="M-Pesa Phone (optional)"
                    value={empPhone}
                    onChange={(e) => setEmpPhone(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={empVerifyStatus}
                    onChange={(e) => setEmpVerifyStatus(e.target.value as PayrollVerificationStatus)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="NEEDS_VERIFICATION">Verification required</option>
                    <option value="VERIFIED">Verified</option>
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  Save Employee
                </button>
              </form></Allow>
            )}

            {!isReadOnlyRole && (
              <Allow need="staff.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.createContract(sessionToken, {
                      employee_id: ctrEmpId,
                      start_date: ctrStartDate,
                      basic_salary_kes: Number(ctrBasicKes || 0),
                      housing_allowance_kes: Number(ctrHousingKes || 0),
                      transport_allowance_kes: Number(ctrTransportKes || 0),
                      working_days_per_month: Number(ctrWorkDays || 26),
                      overtime_hourly_rate_kes: Number(ctrOtRateKes || 0),
                      activate: ctrActivate,
                    });
                    onNotify('Employment contract created', 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">Assign Employment Contract</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <MazeSelect
                    required
                    value={ctrEmpId}
                    onChange={(e) => setCtrEmpId(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Select Employee...</option>
                    {(overview?.employees || []).map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.employee_code} · {emp.full_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <label className="space-y-1">
                    <span className="text-slate-500">Start Date</span>
                    <input
                      type="date"
                      value={ctrStartDate}
                      onChange={(e) => setCtrStartDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Basic Salary (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={ctrBasicKes}
                      onChange={(e) => setCtrBasicKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Housing Allowance (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={ctrHousingKes}
                      onChange={(e) => setCtrHousingKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Transport Allowance (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={ctrTransportKes}
                      onChange={(e) => setCtrTransportKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Working Days / Month</span>
                    <input
                      type="number"
                      min="1"
                      max="31"
                      value={ctrWorkDays}
                      onChange={(e) => setCtrWorkDays(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Overtime Rate (KES/hr)</span>
                    <input
                      type="number"
                      min="0"
                      value={ctrOtRateKes}
                      onChange={(e) => setCtrOtRateKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={ctrActivate}
                    onChange={(e) => setCtrActivate(e.target.checked)}
                  />
                  Activate immediately (blocked automatically if actor is the employee)
                </label>
                <button
                  type="submit"
                  disabled={busy || !ctrEmpId}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-semibold hover:bg-[#248F3B]"
                >
                  Save Contract
                </button>
              </form></Allow>
            )}
          </div>

          {/* Employee & Contract Roster */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 overflow-x-auto space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Employee &amp; Active Contract Roster</h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Employee</th>
                  <th className="py-2 text-left">Dept / Role</th>
                  <th className="py-2 text-left">Statutory IDs</th>
                  <th className="py-2 text-right">Basic + Allowances</th>
                  <th className="py-2 text-left pl-4">Status</th>
                  <th className="py-2 text-left pl-4">Staff access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.employees || []).map((emp) => {
                  const ctr = (overview?.contracts || []).find(
                    (c) => c.employee_id === emp.id && c.status === 'ACTIVE'
                  );
                  const grossMinor = ctr
                    ? ctr.basic_salary_minor +
                      ctr.housing_allowance_minor +
                      ctr.transport_allowance_minor +
                      ctr.other_taxable_allowance_minor +
                      ctr.non_taxable_allowance_minor
                    : 0;
                  return (
                    <tr key={emp.id}>
                      <td className="py-2.5">
                        <p className="font-semibold text-slate-900">
                          {emp.full_name}{' '}
                          <span className="font-mono text-slate-500">({emp.employee_code})</span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {emp.employment_type} · {emp.payment_method}
                        </p>
                      </td>
                      <td className="py-2.5 text-slate-700">
                        {emp.department} · {emp.job_title}
                      </td>
                      <td className="py-2.5 font-mono text-[11px] text-slate-600">
                        PIN: {emp.kra_pin || 'UNSET'} · NSSF: {emp.nssf_no || 'UNSET'} · SHIF:{' '}
                        {emp.shif_no || 'UNSET'}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        {ctr ? fmtMinorKes(grossMinor) : 'No active contract'}
                      </td>
                      <td className="py-2.5 pl-4">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            emp.verification_status === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {emp.verification_status === 'VERIFIED' ? 'Verified' : 'Verification required'}
                        </span>
                      </td>
                      <td className="py-2.5 pl-4 min-w-56">
                        {emp.staff_id ? (
                          <span className="text-xs font-medium text-emerald-700">Staff account linked</span>
                        ) : (
                          <div className="space-y-1.5">
                            <MazeSelect
                              value={provisionRoles[emp.id] || ''}
                              onChange={(event) => setProvisionRoles((current) => ({ ...current, [emp.id]: event.target.value }))}
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                            >
                              <option value="">Choose staff role…</option>
                              {ASSIGNABLE_ROLES.filter((role) => !['owner', 'admin', 'it_admin'].includes(role.id)).map((role) => (
                                <option key={role.id} value={role.id}>{role.title}</option>
                              ))}
                            </MazeSelect>
                            <button
                              type="button"
                              disabled={busy || !provisionRoles[emp.id] || emp.status === 'TERMINATED'}
                              onClick={() => {
                                const selectedRole = provisionRoles[emp.id];
                                if (!selectedRole) {
                                  onNotify('Choose a staff role first.', 'err');
                                  return;
                                }
                                void runAction(async () => {
                                  await api.saveStaffMember(sessionToken, {
                                    action: 'save',
                                    name: emp.full_name,
                                    role: selectedRole as VendorStaffRole,
                                    active: true,
                                    hr_employee_id: emp.id,
                                  });
                                  const refreshed = await api.listStaff(sessionToken);
                                  setStaffMembers(refreshed.staff || []);
                                  setProvisionRoles((current) => {
                                    const next = { ...current };
                                    delete next[emp.id];
                                    return next;
                                  });
                                  onNotify('Staff account created. Sign-in details have not been issued.', 'ok');
                                });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              Create staff account
                            </button>
                            <p className="text-[10px] text-slate-500">Sign-in details are issued separately.</p>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {(overview?.employees || []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No employees added yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pay Change Requests (Maker-Checker) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Pay Change Requests (Maker-Checker Protected)
              </h4>
              <p className="text-xs text-slate-500">
                Employees cannot approve their own pay changes. Only an independent authorized manager or
                owner can approve salary revisions.
              </p>
            </div>
            {!isReadOnlyRole && (
              <Allow need="staff.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.requestPayChange(sessionToken, {
                      employee_id: pcrEmpId,
                      contract_id: pcrCtrId,
                      effective_date: pcrEffDate,
                      new_basic_kes: Number(pcrNewBasicKes || 0),
                      reason: pcrReason || 'Salary review',
                    });
                    setPcrReason('');
                    onNotify('Pay change request submitted for approval', 'ok');
                  });
                }}
                className="grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs"
              >
                <MazeSelect
                  required
                  value={pcrEmpId}
                  onChange={(e) => {
                    setPcrEmpId(e.target.value);
                    const c = (overview?.contracts || []).find((x) => x.employee_id === e.target.value);
                    if (c) setPcrCtrId(c.id);
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Employee...</option>
                  {(overview?.employees || []).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  required
                  value={pcrCtrId}
                  onChange={(e) => setPcrCtrId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Contract...</option>
                  {(overview?.contracts || [])
                    .filter((c) => !pcrEmpId || c.employee_id === pcrEmpId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.contract_no} ({fmtMinorKes(c.basic_salary_minor)})
                      </option>
                    ))}
                </MazeSelect>
                <input
                  type="number"
                  min="0"
                  required
                  placeholder="New Basic (KES)"
                  value={pcrNewBasicKes}
                  onChange={(e) => setPcrNewBasicKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  required
                  placeholder="Revision Reason"
                  value={pcrReason}
                  onChange={(e) => setPcrReason(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <button
                  type="submit"
                  disabled={busy || !pcrEmpId || !pcrCtrId}
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Request Pay Change
                </button>
              </form></Allow>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left">Employee</th>
                    <th className="py-2 text-left">Effective</th>
                    <th className="py-2 text-right">Previous Basic</th>
                    <th className="py-2 text-right">New Basic</th>
                    <th className="py-2 text-left pl-3">Reason &amp; Status</th>
                    <th className="py-2 text-right">Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.pay_change_requests || []).map((req) => (
                    <tr key={req.id}>
                      <td className="py-2 font-medium text-slate-900">
                        {empMap.get(req.employee_id)?.full_name || req.employee_id}
                      </td>
                      <td className="py-2 font-mono">{req.effective_date}</td>
                      <td className="py-2 text-right font-mono">{fmtMinorKes(req.previous_basic_minor)}</td>
                      <td className="py-2 text-right font-mono font-semibold">{fmtMinorKes(req.new_basic_minor)}</td>
                      <td className="py-2 pl-3">
                        <span className="text-slate-700">{req.reason}</span> ·{' '}
                        <span className="font-semibold">{req.status}</span>
                      </td>
                      <td className="py-2 text-right space-x-1.5">
                        {req.status === 'PENDING' && !isReadOnlyRole && (
                          <>
                            <Allow need="staff.manage"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await payrollApi.decidePayChange(sessionToken, req.id, 'APPROVE');
                                  onNotify('Pay change approved and contract updated', 'ok');
                                })
                              }
                              className="px-2.5 py-1 rounded bg-[#2EAB48] text-white font-semibold"
                            >
                              Approve
                            </button></Allow>
                            <Allow need="staff.manage"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await payrollApi.decidePayChange(sessionToken, req.id, 'REJECT');
                                  onNotify('Pay change rejected', 'ok');
                                })
                              }
                              className="px-2.5 py-1 rounded border border-red-200 text-red-700 font-semibold"
                            >
                              Reject
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LEAVE & ATTENDANCE */}
      {subTab === 'leave_attendance' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {!isReadOnlyRole && (
              <Allow need="staff.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.upsertLeaveType(sessionToken, {
                      code: lvTypeCode,
                      name: lvTypeName,
                      annual_entitlement_days: Number(lvTypeDays || 0),
                      is_paid: lvTypePaid,
                      verification_status: lvTypeStatus,
                    });
                    onNotify('Leave type saved', 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">Configure Leave Type</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <input
                    required
                    placeholder="Code (ANNUAL)"
                    value={lvTypeCode}
                    onChange={(e) => setLvTypeCode(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    required
                    placeholder="Name"
                    value={lvTypeName}
                    onChange={(e) => setLvTypeName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="number"
                    min="0"
                    placeholder="Annual Days"
                    value={lvTypeDays}
                    onChange={(e) => setLvTypeDays(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <MazeSelect
                    value={lvTypeStatus}
                    onChange={(e) => setLvTypeStatus(e.target.value as PayrollVerificationStatus)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={lvTypePaid}
                    onChange={(e) => setLvTypePaid(e.target.checked)}
                  />
                  Paid Leave (unpaid leave automatically prorates monthly salary)
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Save Leave Type
                </button>
              </form></Allow>
            )}

            {!isReadOnlyRole && (
              <Allow need="shifts.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.submitLeaveRequest(sessionToken, {
                      employee_id: lvReqEmpId,
                      leave_type_id: lvReqTypeId,
                      start_date: lvReqStart,
                      end_date: lvReqStart,
                      days: Number(lvReqDays || 1),
                      reason: lvReqReason || undefined,
                    });
                    setLvReqReason('');
                    onNotify('Leave request submitted', 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">Submit Leave Request</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <MazeSelect
                    required
                    value={lvReqEmpId}
                    onChange={(e) => setLvReqEmpId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Employee...</option>
                    {(overview?.employees || []).map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    required
                    value={lvReqTypeId}
                    onChange={(e) => setLvReqTypeId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Leave Type...</option>
                    {(overview?.leave_types || []).map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.name} ({lt.is_paid ? 'Paid' : 'Unpaid'})
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="date"
                    value={lvReqStart}
                    onChange={(e) => setLvReqStart(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    placeholder="Days"
                    value={lvReqDays}
                    onChange={(e) => setLvReqDays(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    placeholder="Reason"
                    value={lvReqReason}
                    onChange={(e) => setLvReqReason(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || !lvReqEmpId || !lvReqTypeId}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-semibold"
                >
                  Submit Leave Request
                </button>
              </form></Allow>
            )}
          </div>

          {/* Leave Balance & Requests */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">
                  Leave Balances ({overview?.leave_year || ''})
                </h4>
              </div>
              {!isReadOnlyRole && (
                <Allow need="staff.manage"><form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      await payrollApi.setLeaveBalance(sessionToken, {
                        employee_id: lvBalEmpId,
                        leave_type_id: lvBalTypeId,
                        leave_year: overview?.leave_year || new Date().getUTCFullYear(),
                        entitled_days: Number(lvBalDays || 0),
                      });
                      onNotify('Leave balance initialized', 'ok');
                    });
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs"
                >
                  <MazeSelect
                    value={lvBalEmpId}
                    onChange={(e) => setLvBalEmpId(e.target.value)}
                    className="px-2 py-1.5 rounded border border-slate-200 bg-white"
                  >
                    {(overview?.employees || []).map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={lvBalTypeId}
                    onChange={(e) => setLvBalTypeId(e.target.value)}
                    className="px-2 py-1.5 rounded border border-slate-200 bg-white"
                  >
                    {(overview?.leave_types || []).map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.code}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="0"
                    value={lvBalDays}
                    onChange={(e) => setLvBalDays(e.target.value)}
                    className="px-2 py-1.5 rounded border border-slate-200 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-2 py-1.5 rounded bg-slate-900 text-white font-semibold"
                  >
                    Set Balance
                  </button>
                </form></Allow>
              )}
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 text-left">Employee</th>
                    <th className="py-1.5 text-left">Type</th>
                    <th className="py-1.5 text-right">Entitled</th>
                    <th className="py-1.5 text-right">Taken</th>
                    <th className="py-1.5 text-right">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.leave_balances || []).map((lb) => (
                    <tr key={lb.id}>
                      <td className="py-1.5">{empMap.get(lb.employee_id)?.full_name || lb.employee_id}</td>
                      <td className="py-1.5">{leaveTypeMap.get(lb.leave_type_id)?.code || lb.leave_type_id}</td>
                      <td className="py-1.5 text-right font-mono">{(lb.entitled_days_milli / 1000).toFixed(1)}d</td>
                      <td className="py-1.5 text-right font-mono">{(lb.taken_days_milli / 1000).toFixed(1)}d</td>
                      <td className="py-1.5 text-right font-mono font-semibold">
                        {(lb.remaining_days_milli / 1000).toFixed(1)}d
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">Leave Requests</h4>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 text-left">Employee</th>
                    <th className="py-1.5 text-left">Dates / Days</th>
                    <th className="py-1.5 text-left">Status</th>
                    <th className="py-1.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.leave_requests || []).map((lr) => (
                    <tr key={lr.id}>
                      <td className="py-1.5">{empMap.get(lr.employee_id)?.full_name || lr.employee_id}</td>
                      <td className="py-1.5 font-mono">
                        {lr.start_date} ({(lr.days_milli / 1000).toFixed(1)}d)
                      </td>
                      <td className="py-1.5 font-semibold">{lr.status}</td>
                      <td className="py-1.5 text-right space-x-1">
                        {lr.status === 'PENDING' && !isReadOnlyRole && (
                          <>
                            <Allow need="staff.manage"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await payrollApi.decideLeaveRequest(sessionToken, lr.id, 'APPROVE');
                                  onNotify('Leave approved', 'ok');
                                })
                              }
                              className="px-2 py-0.5 rounded bg-[#2EAB48] text-white font-semibold"
                            >
                              Approve
                            </button></Allow>
                            <Allow need="staff.manage"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await payrollApi.decideLeaveRequest(sessionToken, lr.id, 'REJECT');
                                  onNotify('Leave rejected', 'ok');
                                })
                              }
                              className="px-2 py-0.5 rounded border border-red-200 text-red-700 font-semibold"
                            >
                              Reject
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>

          {/* Attendance (Manual + POS Shift Sync) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Attendance Logs ({periodYm}) — Manual &amp; POS Register Shifts
                </h4>
                <p className="text-xs text-slate-500">
                  Import staff shifts from POS `register_shifts` or log manual attendance &amp; overtime.
                </p>
              </div>
              {!isReadOnlyRole && (
                <Allow need="shifts.manage"><button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await payrollApi.syncPosShiftAttendance(sessionToken, periodYm);
                      onNotify(
                        `Synced ${res.synced_count} shift(s) from ${res.shifts_scanned} POS shift(s)`,
                        'ok'
                      );
                    })
                  }
                  className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Clock className="w-3.5 h-3.5" />
                  Sync POS Shifts ({periodYm})
                </button></Allow>
              )}
            </div>

            {!isReadOnlyRole && (
              <Allow need="shifts.manage"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.logAttendance(sessionToken, {
                      employee_id: attEmpId,
                      work_date: attDate,
                      worked_minutes: Number(attWorkedMins || 0),
                      overtime_minutes: Number(attOtMins || 0),
                      status: attStatus,
                    });
                    onNotify('Attendance log saved', 'ok');
                  });
                }}
                className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs"
              >
                <MazeSelect
                  required
                  value={attEmpId}
                  onChange={(e) => setAttEmpId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Employee...</option>
                  {(overview?.employees || []).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="date"
                  value={attDate}
                  onChange={(e) => setAttDate(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Worked mins"
                  value={attWorkedMins}
                  onChange={(e) => setAttWorkedMins(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="OT mins"
                  value={attOtMins}
                  onChange={(e) => setAttOtMins(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <MazeSelect
                  value={attStatus}
                  onChange={(e) => setAttStatus(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="PRESENT">PRESENT</option>
                  <option value="HALF_DAY">HALF_DAY</option>
                  <option value="LEAVE_PAID">LEAVE_PAID</option>
                  <option value="LEAVE_UNPAID">LEAVE_UNPAID</option>
                  <option value="ABSENT">ABSENT</option>
                  <option value="HOLIDAY">HOLIDAY</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={busy || !attEmpId}
                  className="px-3 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold"
                >
                  Log Attendance
                </button>
              </form></Allow>
            )}

            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Employee</th>
                  <th className="py-2 text-left">Date</th>
                  <th className="py-2 text-left">Source</th>
                  <th className="py-2 text-right">Worked</th>
                  <th className="py-2 text-right">Overtime</th>
                  <th className="py-2 text-left pl-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.attendance_logs || []).map((a) => (
                  <tr key={a.id}>
                    <td className="py-2">{empMap.get(a.employee_id)?.full_name || a.employee_id}</td>
                    <td className="py-2 font-mono">{a.work_date}</td>
                    <td className="py-2">{a.source}</td>
                    <td className="py-2 text-right font-mono">{a.worked_minutes}m</td>
                    <td className="py-2 text-right font-mono">{a.overtime_minutes}m</td>
                    <td className="py-2 pl-3 font-semibold">{a.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EFFECTIVE-DATED STATUTORY RULES, PAYE BANDS & VOLUNTARY DEDUCTIONS */}
      {subTab === 'statutory' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.upsertStatutoryRule(sessionToken, {
                      rule_code: statCode,
                      rule_name: statName,
                      rule_family: statFamily,
                      rate_bps: Number(statRateBps || 0),
                      fixed_kes: Number(statFixedKes || 0),
                      lower_limit_kes: Number(statLowerKes || 0),
                      upper_limit_kes: statUpperKes === '' ? null : Number(statUpperKes),
                      relief_pct_bps: Number(statReliefPctBps || 0),
                      relief_cap_kes: Number(statReliefCapKes || 0),
                      employer_rate_bps: Number(statEmprRateBps || 0),
                      employer_fixed_kes: Number(statEmprFixedKes || 0),
                      is_tax_deductible: statTaxDed,
                      effective_from: statEffFrom,
                      verification_status: statVerify,
                    });
                    onNotify(`Statutory rule ${statCode} saved`, 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">
                  Update Effective-Dated Statutory Rule
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <MazeSelect
                    value={statCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      setStatCode(code);
                      const existing = (overview?.statutory_rules || []).find((r) => r.rule_code === code);
                      if (existing) {
                        setStatName(existing.rule_name);
                        setStatFamily(existing.rule_family);
                        setStatRateBps(String(existing.rate_bps));
                        setStatFixedKes(String(existing.fixed_minor / 100));
                        setStatLowerKes(String(existing.lower_limit_minor / 100));
                        setStatUpperKes(
                          existing.upper_limit_minor != null ? String(existing.upper_limit_minor / 100) : ''
                        );
                        setStatReliefPctBps(String(existing.relief_pct_bps));
                        setStatReliefCapKes(String(existing.relief_cap_minor / 100));
                        setStatEmprRateBps(String(existing.employer_rate_bps));
                        setStatEmprFixedKes(String(existing.employer_fixed_minor / 100));
                        setStatTaxDed(Boolean(existing.is_tax_deductible));
                      }
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                  >
                    <option value="NSSF_TIER_1">NSSF_TIER_1</option>
                    <option value="NSSF_TIER_2">NSSF_TIER_2</option>
                    <option value="SHIF">SHIF</option>
                    <option value="HOUSING_LEVY">HOUSING_LEVY</option>
                    <option value="NITA_LEVY">NITA_LEVY</option>
                    <option value="PAYE_PERSONAL_RELIEF">PAYE_PERSONAL_RELIEF</option>
                    <option value="PAYE_INSURANCE_RELIEF">PAYE_INSURANCE_RELIEF</option>
                    <option value="PAYE_HOUSING_LEVY_RELIEF">PAYE_HOUSING_LEVY_RELIEF</option>
                  </MazeSelect>
                  <input
                    required
                    placeholder="Rule Name"
                    value={statName}
                    onChange={(e) => setStatName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <label className="space-y-1">
                    <span className="text-slate-500">Emp Rate (bps, 150 = 1.5%)</span>
                    <input
                      type="number"
                      min="0"
                      value={statRateBps}
                      onChange={(e) => setStatRateBps(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Emp Fixed / Floor (KES)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={statFixedKes}
                      onChange={(e) => setStatFixedKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Lower Limit (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={statLowerKes}
                      onChange={(e) => setStatLowerKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Upper Limit (KES, blank = ∞)</span>
                    <input
                      type="number"
                      min="0"
                      value={statUpperKes}
                      onChange={(e) => setStatUpperKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Employer Rate (bps)</span>
                    <input
                      type="number"
                      min="0"
                      value={statEmprRateBps}
                      onChange={(e) => setStatEmprRateBps(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Employer Fixed (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={statEmprFixedKes}
                      onChange={(e) => setStatEmprFixedKes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Effective From</span>
                    <input
                      type="date"
                      value={statEffFrom}
                      onChange={(e) => setStatEffFrom(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-500">Verification</span>
                    <MazeSelect
                      value={statVerify}
                      onChange={(e) => setStatVerify(e.target.value as PayrollVerificationStatus)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                      <option value="VERIFIED">VERIFIED</option>
                    </MazeSelect>
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={statTaxDed}
                    onChange={(e) => setStatTaxDed(e.target.checked)}
                  />
                  Tax-deductible before PAYE calculation
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                >
                  Save Effective-Dated Rule
                </button>
              </form></Allow>
            )}

            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    const rows = bandText
                      .split('\n')
                      .map((l) => l.trim())
                      .filter(Boolean)
                      .map((line, idx) => {
                        const [lo, hi, bps] = line.split(',').map((s) => s.trim());
                        return {
                          band_order: idx + 1,
                          lower_kes: Number(lo || 0),
                          upper_kes: hi === '' || hi === undefined ? null : Number(hi),
                          rate_bps: Number(bps || 0),
                        };
                      });
                    await payrollApi.upsertPayeBands(sessionToken, {
                      effective_from: bandFrom,
                      verification_status: bandVerify,
                      bands: rows,
                    });
                    onNotify(`Saved ${rows.length} PAYE bands`, 'ok');
                  });
                }}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
              >
                <h4 className="text-sm font-bold text-slate-900">
                  Effective-Dated PAYE Progressive Bands
                </h4>
                <p className="text-xs text-slate-500">
                  Format: <span className="font-mono">lower_kes,upper_kes,rate_bps</span> per line
                  (leave upper blank for top band).
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <input
                    type="date"
                    value={bandFrom}
                    onChange={(e) => setBandFrom(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={bandVerify}
                    onChange={(e) => setBandVerify(e.target.value as PayrollVerificationStatus)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                    <option value="VERIFIED">VERIFIED</option>
                  </MazeSelect>
                </div>
                <textarea
                  rows={5}
                  value={bandText}
                  onChange={(e) => setBandText(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-semibold"
                >
                  Save PAYE Bands
                </button>
              </form></Allow>
            )}
          </div>

          {/* Statutory Table */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 overflow-x-auto space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Active &amp; Seeded Statutory Rules</h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Rule</th>
                  <th className="py-2 text-left">Effective From</th>
                  <th className="py-2 text-right">Emp Rate / Fixed</th>
                  <th className="py-2 text-right">Employer</th>
                  <th className="py-2 text-right">Range</th>
                  <th className="py-2 text-left pl-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(overview?.statutory_rules || []).map((r) => (
                  <tr key={r.id}>
                    <td className="py-2">
                      <span className="font-mono font-semibold text-slate-900">{r.rule_code}</span>{' '}
                      <span className="text-slate-500">· {r.rule_name}</span>
                    </td>
                    <td className="py-2 font-mono">{r.effective_from}</td>
                    <td className="py-2 text-right font-mono">
                      {fmtBps(r.rate_bps)} / {fmtMinorKes(r.fixed_minor)}
                    </td>
                    <td className="py-2 text-right font-mono">
                      {fmtBps(r.employer_rate_bps)} / {fmtMinorKes(r.employer_fixed_minor)}
                    </td>
                    <td className="py-2 text-right font-mono">
                      {fmtMinorKes(r.lower_limit_minor)} –{' '}
                      {r.upper_limit_minor != null ? fmtMinorKes(r.upper_limit_minor) : '∞'}
                    </td>
                    <td className="py-2 pl-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          r.verification_status === 'VERIFIED'
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {r.verification_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Custom / Voluntary Deductions */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Voluntary Deductions (SACCO, HELB, Pension, Welfare)
            </h4>
            {!isReadOnlyRole && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Allow need="ledger.post"><form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      await payrollApi.upsertDeductionType(sessionToken, {
                        code: dedCode,
                        name: dedName,
                        category: dedCategory,
                        calc_mode: dedMode,
                        default_amount_kes: Number(dedAmtKes || 0),
                        default_rate_bps: 0,
                        is_tax_deductible: false,
                      });
                      onNotify('Deduction type saved', 'ok');
                    });
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
                >
                  <input
                    required
                    placeholder="Code (SACCO)"
                    value={dedCode}
                    onChange={(e) => setDedCode(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    required
                    placeholder="Name"
                    value={dedName}
                    onChange={(e) => setDedName(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <MazeSelect
                    value={dedCategory}
                    onChange={(e) => setDedCategory(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="SACCO">SACCO</option>
                    <option value="HELB">HELB</option>
                    <option value="PENSION">PENSION</option>
                    <option value="WELFARE">WELFARE</option>
                    <option value="UNION">UNION</option>
                    <option value="OTHER">OTHER</option>
                  </MazeSelect>
                  <input
                    type="number"
                    min="0"
                    placeholder="Default KES"
                    value={dedAmtKes}
                    onChange={(e) => setDedAmtKes(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="col-span-2 px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                  >
                    Save Deduction Type
                  </button>
                </form></Allow>

                <Allow need="staff.manage"><form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runAction(async () => {
                      await payrollApi.assignEmployeeDeduction(sessionToken, {
                        employee_id: dedAssignEmpId,
                        deduction_type_id: dedAssignTypeId,
                        amount_kes: Number(dedAssignAmtKes || 0),
                        effective_from: `${periodYm}-01`,
                      });
                      onNotify('Employee deduction assigned', 'ok');
                    });
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs"
                >
                  <MazeSelect
                    required
                    value={dedAssignEmpId}
                    onChange={(e) => setDedAssignEmpId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Employee...</option>
                    {(overview?.employees || []).map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.full_name}
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    required
                    value={dedAssignTypeId}
                    onChange={(e) => setDedAssignTypeId(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Deduction Type...</option>
                    {(overview?.deduction_types || []).map((dt) => (
                      <option key={dt.id} value={dt.id}>
                        {dt.name}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="0"
                    placeholder="Monthly KES"
                    value={dedAssignAmtKes}
                    onChange={(e) => setDedAssignAmtKes(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <button
                    type="submit"
                    disabled={busy || !dedAssignEmpId || !dedAssignTypeId}
                    className="px-3 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold"
                  >
                    Assign to Employee
                  </button>
                </form></Allow>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: PAYROLL RUNS, PAYSLIPS & GL JOURNALS */}
      {subTab === 'runs' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Run Payroll &amp; Post Balanced Journals ({periodYm})
                </h4>
                <p className="text-xs text-slate-500">
                  Computes PAYE, NSSF, SHIF, Housing Levy, NITA, custom deductions, and automatic
                  loan/advance recovery, then posts DR 5210/5212 and CR 2210/2220/2230/2240/2245/2248/1140/2200.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await payrollApi.previewPayrollRun(sessionToken, periodYm, payDate);
                      setPreviewRun(res.preview);
                      onNotify(`Previewed payroll for ${res.preview.employee_count} employee(s)`, 'ok');
                    })
                  }
                  className="px-3 py-2 rounded-lg border border-slate-200 font-semibold hover:bg-slate-50"
                >
                  Preview Run
                </button>
                {!isReadOnlyRole && (
                  <Allow need="staff.manage"><button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        const res = await payrollApi.createPayrollRun(sessionToken, periodYm, payDate);
                        setPreviewRun(null);
                        onNotify(`Draft payroll run ${res.run_no} created`, 'ok');
                      })
                    }
                    className="px-3.5 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold hover:bg-[#248F3B]"
                  >
                    Create Draft Run
                  </button></Allow>
                )}
              </div>
            </div>

            {previewRun && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                <p className="font-bold text-slate-900">
                  Dry-Run Preview ({previewRun.employee_count} employees · Pay Date {previewRun.pay_date})
                </p>
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono tabular-nums">
                  <div>Gross: {fmtMinorKes(previewRun.total_gross_minor)}</div>
                  <div>PAYE: {fmtMinorKes(previewRun.total_paye_minor)}</div>
                  <div>
                    NSSF (E+R):{' '}
                    {fmtMinorKes(
                      previewRun.total_nssf_employee_minor + previewRun.total_nssf_employer_minor
                    )}
                  </div>
                  <div>SHIF: {fmtMinorKes(previewRun.total_shif_minor)}</div>
                  <div className="font-bold">Net Pay: {fmtMinorKes(previewRun.total_net_pay_minor)}</div>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600">Disbursement Account:</span>
              <MazeSelect
                value={settlementAccount}
                onChange={(e) => setSettlementAccount(e.target.value as '1030' | '1020' | '1010')}
                className="px-2.5 py-1.5 rounded border border-slate-200 bg-white font-mono"
              >
                <option value="1030">1030 Bank Account</option>
                <option value="1020">1020 M-Pesa Till/Paybill</option>
                <option value="1010">1010 Cash Drawer</option>
              </MazeSelect>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left">Run No / Period</th>
                    <th className="py-2 text-right">Staff</th>
                    <th className="py-2 text-right">Gross Pay</th>
                    <th className="py-2 text-right">PAYE</th>
                    <th className="py-2 text-right">Net Pay</th>
                    <th className="py-2 text-left pl-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(overview?.payroll_runs || []).map((run) => (
                    <tr key={run.id}>
                      <td className="py-2.5">
                        <p className="font-mono font-semibold text-slate-900">{run.run_no}</p>
                        <p className="text-[11px] text-slate-500">
                          {run.period_ym} · Pay {run.pay_date}
                        </p>
                      </td>
                      <td className="py-2.5 text-right font-mono">{run.employee_count}</td>
                      <td className="py-2.5 text-right font-mono">{fmtMinorKes(run.total_gross_minor)}</td>
                      <td className="py-2.5 text-right font-mono">{fmtMinorKes(run.total_paye_minor)}</td>
                      <td className="py-2.5 text-right font-mono font-bold">
                        {fmtMinorKes(run.total_net_pay_minor)}
                      </td>
                      <td className="py-2.5 pl-3 font-semibold">{run.status}</td>
                      <td className="py-2.5 text-right space-x-1.5">
                        {!isReadOnlyRole && run.status === 'DRAFT' && (
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await payrollApi.approvePayrollRun(sessionToken, run.id);
                                onNotify(`Approved ${run.run_no}`, 'ok');
                              })
                            }
                            className="px-2.5 py-1 rounded border border-slate-200 font-semibold"
                          >
                            Approve
                          </button></Allow>
                        )}
                        {!isReadOnlyRole &&
                          (run.status === 'DRAFT' || run.status === 'APPROVED') && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction(async () => {
                                  await payrollApi.postPayrollRun(sessionToken, run.id);
                                  onNotify(`Posted payroll accrual journal for ${run.run_no}`, 'ok');
                                }, true)
                              }
                              className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                            >
                              Post Journal
                            </button></Allow>
                          )}
                        {!isReadOnlyRole && run.status === 'POSTED' && (
                          <Allow need="ledger.post"><button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await payrollApi.payPayrollRun(sessionToken, run.id, settlementAccount);
                                onNotify(`Disbursed net salaries for ${run.run_no}`, 'ok');
                              }, true)
                            }
                            className="px-2.5 py-1 rounded bg-[#2EAB48] text-white font-semibold"
                          >
                            Mark Net Paid
                          </button></Allow>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Payslips */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 overflow-x-auto space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Payslips ({periodYm})</h4>
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Employee</th>
                  <th className="py-2 text-right">Gross</th>
                  <th className="py-2 text-right">NSSF</th>
                  <th className="py-2 text-right">SHIF</th>
                  <th className="py-2 text-right">AHL</th>
                  <th className="py-2 text-right">PAYE</th>
                  <th className="py-2 text-right">Loan/Other</th>
                  <th className="py-2 text-right">Net Pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums font-mono">
                {(overview?.payslips || []).map((ps) => (
                  <tr key={ps.id}>
                    <td className="py-2 font-sans">
                      <span className="font-semibold text-slate-900">{ps.employee_name}</span>{' '}
                      <span className="text-slate-500">({ps.employee_code})</span>
                    </td>
                    <td className="py-2 text-right">{fmtMinorKes(ps.gross_pay_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(ps.nssf_employee_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(ps.shif_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(ps.housing_levy_employee_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(ps.paye_minor)}</td>
                    <td className="py-2 text-right">
                      {fmtMinorKes(ps.loan_recovery_minor + ps.other_deductions_minor)}
                    </td>
                    <td className="py-2 text-right font-bold text-slate-900">
                      {fmtMinorKes(ps.net_pay_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: LOANS, P9, STATUTORY RETURNS & BUDGET VS ACTUAL */}
      {subTab === 'loans_p9_budget' && (
        <div className="space-y-5">
          {/* Staff Loans & Advances */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Staff Loans &amp; Salary Advances (Automatic Payroll Recovery)
            </h4>
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.createLoanAdvance(sessionToken, {
                      employee_id: loanEmpId,
                      loan_type: loanType,
                      principal_kes: Number(loanPrincipalKes || 0),
                      monthly_installment_kes: Number(loanInstKes || 0),
                      disbursement_date: new Date().toISOString().slice(0, 10),
                      start_recovery_period_ym: periodYm,
                      disbursement_account_code: loanDisbAcct,
                      disburse_now: true,
                    });
                    onNotify('Staff loan/advance created & disbursed to ledger', 'ok');
                  }, true);
                }}
                className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs"
              >
                <MazeSelect
                  required
                  value={loanEmpId}
                  onChange={(e) => setLoanEmpId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Employee...</option>
                  {(overview?.employees || []).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={loanType}
                  onChange={(e) => setLoanType(e.target.value as 'SALARY_ADVANCE' | 'STAFF_LOAN')}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="SALARY_ADVANCE">Salary Advance</option>
                  <option value="STAFF_LOAN">Staff Loan</option>
                </MazeSelect>
                <input
                  type="number"
                  min="1"
                  placeholder="Principal KES"
                  value={loanPrincipalKes}
                  onChange={(e) => setLoanPrincipalKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min="1"
                  placeholder="Monthly Recovery KES"
                  value={loanInstKes}
                  onChange={(e) => setLoanInstKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <MazeSelect
                  value={loanDisbAcct}
                  onChange={(e) => setLoanDisbAcct(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono"
                >
                  <option value="1020">1020 M-Pesa</option>
                  <option value="1030">1030 Bank</option>
                  <option value="1010">1010 Cash</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={busy || !loanEmpId}
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Disburse Loan
                </button>
              </form></Allow>
            )}

            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Employee</th>
                  <th className="py-2 text-left">Type</th>
                  <th className="py-2 text-right">Principal</th>
                  <th className="py-2 text-right">Installment</th>
                  <th className="py-2 text-right">Balance</th>
                  <th className="py-2 text-left pl-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {(overview?.loans || []).map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 font-sans">{empMap.get(l.employee_id)?.full_name || l.employee_id}</td>
                    <td className="py-2 font-sans">{l.loan_type}</td>
                    <td className="py-2 text-right">{fmtMinorKes(l.principal_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(l.monthly_installment_minor)}</td>
                    <td className="py-2 text-right font-bold">{fmtMinorKes(l.balance_minor)}</td>
                    <td className="py-2 pl-3 font-sans font-semibold">{l.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>

          {/* Statutory Return Export + P9 Annual Tax Card */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">
                Statutory Return Export Files ({periodYm})
              </h4>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <MazeSelect
                  value={returnType}
                  onChange={(e) => setReturnType(e.target.value as StatutoryReturnType)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="PAYE">PAYE (P10)</option>
                  <option value="NSSF">NSSF Return</option>
                  <option value="SHIF">SHIF Return</option>
                  <option value="HOUSING_LEVY">Housing Levy</option>
                  <option value="NITA">NITA Training Levy</option>
                </MazeSelect>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await payrollApi.exportStatutoryReturn(
                        sessionToken,
                        periodYm,
                        returnType
                      );
                      setReturnExport(res.export);
                      onNotify(`Generated ${res.export.filename}`, 'ok');
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold inline-flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Generate Return
                </button>
                {returnExport && (
                  <button
                    type="button"
                    onClick={() => downloadCsv(returnExport.filename, returnExport.csv)}
                    className="px-3 py-2 rounded-lg border border-slate-200 font-semibold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download CSV
                  </button>
                )}
              </div>
              {returnExport && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1 font-mono">
                  <div>
                    File: {returnExport.filename} ({returnExport.employee_count} employees)
                  </div>
                  <div>
                    Total Remittance: {fmtMinorKes(returnExport.total_remittance_minor)} (Emp{' '}
                    {fmtMinorKes(returnExport.total_employee_minor)} + Employer{' '}
                    {fmtMinorKes(returnExport.total_employer_minor)})
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <h4 className="text-sm font-bold text-slate-900">P9 Annual Tax Deduction Card</h4>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <MazeSelect
                  value={p9EmpId}
                  onChange={(e) => setP9EmpId(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Select Employee...</option>
                  {(overview?.employees || []).map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  value={p9Year}
                  onChange={(e) => setP9Year(Number(e.target.value || 2026))}
                  className="w-24 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <button
                  type="button"
                  disabled={busy || !p9EmpId}
                  onClick={() =>
                    void runAction(async () => {
                      const res = await payrollApi.getP9Card(sessionToken, p9EmpId, p9Year);
                      setP9Card(res.p9);
                    })
                  }
                  className="px-3 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Load P9 Card
                </button>
              </div>
              {p9Card && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs space-y-1 font-mono">
                  <div className="font-sans font-bold text-slate-900">
                    P9A ({p9Card.year}) · {p9Card.employee_name} ({p9Card.kra_pin || 'PIN UNSET'})
                  </div>
                  <div>Gross Pay: {fmtMinorKes(p9Card.totals.total_gross_pay_minor)}</div>
                  <div>Chargeable Pay: {fmtMinorKes(p9Card.totals.chargeable_pay_minor)}</div>
                  <div>Total PAYE Charged: {fmtMinorKes(p9Card.totals.paye_tax_minor)}</div>
                </div>
              )}
            </div>
          </div>

          {/* Payroll Budget vs Actual Comparison */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h4 className="text-sm font-bold text-slate-900">
              Payroll Budget vs Actual Comparison ({periodYm})
            </h4>
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAction(async () => {
                    await payrollApi.upsertBudget(sessionToken, {
                      period_ym: periodYm,
                      department: budgetDept,
                      budget_gross_kes: Number(budgetGrossKes || 0),
                      budget_employer_cost_kes: Number(budgetCostKes || 0),
                      budget_headcount: Number(budgetHeadcount || 0),
                    });
                    onNotify(`Saved payroll budget for ${budgetDept}`, 'ok');
                  });
                }}
                className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs"
              >
                <input
                  required
                  placeholder="Department (e.g. Operations)"
                  value={budgetDept}
                  onChange={(e) => setBudgetDept(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Budget Gross KES"
                  value={budgetGrossKes}
                  onChange={(e) => setBudgetGrossKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Budget Total Cost KES"
                  value={budgetCostKes}
                  onChange={(e) => setBudgetCostKes(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <input
                  type="number"
                  min="0"
                  placeholder="Headcount"
                  value={budgetHeadcount}
                  onChange={(e) => setBudgetHeadcount(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3 py-2 rounded-lg bg-[#2EAB48] text-white font-semibold"
                >
                  Save Budget
                </button>
              </form></Allow>
            )}

            <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 text-left">Department</th>
                  <th className="py-2 text-right">HC (Bud / Act)</th>
                  <th className="py-2 text-right">Budget Cost</th>
                  <th className="py-2 text-right">Actual Cost</th>
                  <th className="py-2 text-right">Variance</th>
                  <th className="py-2 text-right">Utilization</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {(overview?.budget_comparison?.departments || []).map((d) => (
                  <tr key={d.department}>
                    <td className="py-2 font-sans font-semibold text-slate-900">{d.department}</td>
                    <td className="py-2 text-right">
                      {d.budget_headcount} / {d.actual_headcount}
                    </td>
                    <td className="py-2 text-right">{fmtMinorKes(d.budget_employer_cost_minor)}</td>
                    <td className="py-2 text-right">{fmtMinorKes(d.actual_employer_cost_minor)}</td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        d.employer_cost_variance_minor < 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {fmtMinorKes(d.employer_cost_variance_minor)}
                    </td>
                    <td className="py-2 text-right">{d.utilization_pct}%</td>
                  </tr>
                ))}
                {overview?.budget_comparison && (
                  <tr className="bg-slate-50 font-bold">
                    <td className="py-2 font-sans">Total</td>
                    <td className="py-2 text-right">
                      {overview.budget_comparison.totals.budget_headcount} /{' '}
                      {overview.budget_comparison.totals.actual_headcount}
                    </td>
                    <td className="py-2 text-right">
                      {fmtMinorKes(overview.budget_comparison.totals.budget_employer_cost_minor)}
                    </td>
                    <td className="py-2 text-right">
                      {fmtMinorKes(overview.budget_comparison.totals.actual_employer_cost_minor)}
                    </td>
                    <td className="py-2 text-right">
                      {fmtMinorKes(overview.budget_comparison.totals.employer_cost_variance_minor)}
                    </td>
                    <td className="py-2 text-right">
                      <CheckCircle2 className="w-3.5 h-3.5 inline text-emerald-600" />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
