import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  GitCompare,
  Landmark,
  Link2,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unlink,
} from 'lucide-react';
import {
  createJournalFromStatementLine,
  getBankReconSummary,
  importBankStatementLines,
  manualMatchStatementLine,
  runBankAutoMatch,
  saveBankReconRule,
  signOffBankReconPeriod,
  unmatchStatementLine,
  type BankReconSummaryResponse,
} from '../../lib/bankReconciliationApi.ts';
import { normalizeStatementMatrix } from '../../shared/bankReconciliation/normalizer.ts';
import type {
  BankReconciliationRuleRow,
  BankStatementLineRecord,
  ReconAccountCode,
  StatementFormat,
  StatementMatchStatus,
} from '../../shared/bankReconciliation/types.ts';
import type { CoaAccount } from '../../shared/types.ts';

interface BankReconciliationConsoleProps {
  sessionToken: string;
  periodYm: string;
  coa: CoaAccount[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ReconTab = 'lines' | 'c2b' | 'report' | 'signoff';
type LineFilter = 'ALL' | StatementMatchStatus;

function fmtMinorKes(minor: number | null | undefined): string {
  const val = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function kesStrToMinor(val: string): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export const BankReconciliationConsole: React.FC<BankReconciliationConsoleProps> = ({
  sessionToken,
  periodYm,
  coa,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [accountCode, setAccountCode] = useState<ReconAccountCode>('1020');
  const [selectedPeriod, setSelectedPeriod] = useState<string>(periodYm);
  const [tab, setTab] = useState<ReconTab>('lines');
  const [filter, setFilter] = useState<LineFilter>('ALL');
  const [formatChoice, setFormatChoice] = useState<StatementFormat | 'AUTO'>('AUTO');
  const [claimC2bOnAuto, setClaimC2bOnAuto] = useState<boolean>(false);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<BankReconSummaryResponse | null>(null);

  // Manual match selection state
  const [activeLineId, setActiveLineId] = useState<string>('');
  const [selectedGlLineId, setSelectedGlLineId] = useState<string>('');
  const [selectedC2bId, setSelectedC2bId] = useState<string>('');
  const [manualReason, setManualReason] = useState<string>('');

  // Sign-off inputs
  const [stmtOpeningKes, setStmtOpeningKes] = useState<string>('0');
  const [stmtClosingKes, setStmtClosingKes] = useState<string>('0');
  const [signoffNotes, setSignoffNotes] = useState<string>('');

  useEffect(() => {
    setSelectedPeriod(periodYm);
  }, [periodYm]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getBankReconSummary(accountCode, selectedPeriod, sessionToken);
      setData(res);
      if (res.signoff) {
        setStmtOpeningKes(String((res.signoff.statement_opening_minor || 0) / 100));
        setStmtClosingKes(String((res.signoff.statement_closing_minor || 0) / 100));
        setSignoffNotes(res.signoff.notes || '');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to load bank reconciliation workspace.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [accountCode, selectedPeriod, sessionToken, onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleStatementUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || isReadOnlyRole) return;
    setBusy(true);
    try {
      let matrix: string[][] = [];
      if (/\.xlsx?$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array', raw: false });
        const firstSheet = wb.SheetNames[0];
        if (!firstSheet) throw new Error('Excel workbook contains no sheets.');
        const rows: unknown[][] = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheet], {
          header: 1,
          raw: false,
          defval: '',
        });
        matrix = rows.map((r: unknown[]) =>
          Array.isArray(r) ? r.map((c: unknown) => String(c ?? '')) : []
        );
      } else {
        const text = await file.text();
        const wb = XLSX.read(text, { type: 'string', raw: false });
        const firstSheet = wb.SheetNames[0];
        const rows: unknown[][] = firstSheet
          ? XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[firstSheet], {
              header: 1,
              raw: false,
              defval: '',
            })
          : [];
        matrix = rows.map((r: unknown[]) =>
          Array.isArray(r) ? r.map((c: unknown) => String(c ?? '')) : []
        );
      }

      const normalized = normalizeStatementMatrix({
        rows: matrix,
        accountCode,
        formatOverride: formatChoice,
        fileName: file.name,
      });

      let totalInserted = 0;
      let totalSkipped = 0;
      const CHUNK_SIZE = 200;
      for (let i = 0; i < normalized.lines.length; i += CHUNK_SIZE) {
        const chunk = normalized.lines.slice(i, i + CHUNK_SIZE);
        const res = await importBankStatementLines(
          {
            account_code: accountCode,
            statement_format: normalized.format,
            file_name: file.name,
            file_hash: `${file.name}:${file.size}:${i}`,
            lines: chunk,
          },
          sessionToken
        );
        totalInserted += res.inserted_count;
        totalSkipped += res.skipped_duplicate_count;
      }

      onNotify(
        `Imported ${totalInserted} ${normalized.format} line(s) (${totalSkipped} duplicate skipped).`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Statement import failed.', 'err');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleAutoMatch = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await runBankAutoMatch(
        {
          account_code: accountCode,
          period_ym: selectedPeriod,
          claim_c2b_pool: claimC2bOnAuto,
        },
        sessionToken
      );
      onNotify(
        `Auto-matched ${res.matched_count} line(s) (${res.ambiguous_count} ambiguous left for manual review).`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Auto-match failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleManualMatch = async (targetType: 'JOURNAL_LINE' | 'C2B_POOL') => {
    if (isReadOnlyRole || !activeLineId) return;
    setBusy(true);
    try {
      await manualMatchStatementLine(
        {
          statement_line_id: activeLineId,
          target_type: targetType,
          journal_line_id: targetType === 'JOURNAL_LINE' ? selectedGlLineId : undefined,
          c2b_trans_id: targetType === 'C2B_POOL' ? selectedC2bId : undefined,
          claim_c2b_pool: targetType === 'C2B_POOL',
          reason: manualReason.trim() || undefined,
        },
        sessionToken
      );
      setActiveLineId('');
      setSelectedGlLineId('');
      setSelectedC2bId('');
      setManualReason('');
      onNotify('Statement line matched manually.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Manual match failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleUnmatch = async (lineId: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await unmatchStatementLine(lineId, sessionToken);
      onNotify('Match cleared.', 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not unmatch line.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOneClickJournal = async (line: BankStatementLineRecord) => {
    if (isReadOnlyRole) return;
    const kind = line.direction === 'DEBIT' ? 'BANK_FEE' : 'BANK_INTEREST';
    setBusy(true);
    try {
      const res = await createJournalFromStatementLine(
        {
          statement_line_id: line.id,
          kind,
        },
        sessionToken
      );
      onNotify(
        `Posted ${kind === 'BANK_FEE' ? 'Bank/M-Pesa Fee' : 'Interest Income'} journal ${res.journal_id}.`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create journal.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOff = async (status: 'SIGNED_OFF' | 'REOPENED') => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await signOffBankReconPeriod(
        {
          account_code: accountCode,
          period_ym: selectedPeriod,
          statement_opening_minor: kesStrToMinor(stmtOpeningKes),
          statement_closing_minor: kesStrToMinor(stmtClosingKes),
          status,
          notes: signoffNotes.trim() || undefined,
        },
        sessionToken
      );
      onNotify(
        status === 'SIGNED_OFF'
          ? `Signed off ${accountCode} reconciliation for ${selectedPeriod}.`
          : `Reopened ${accountCode} reconciliation for ${selectedPeriod}.`,
        'ok'
      );
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sign-off failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRule = async (rule: BankReconciliationRuleRow) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await saveBankReconRule(
        {
          id: rule.id,
          rule_code: rule.rule_code,
          rule_name: rule.rule_name,
          numeric_value: rule.numeric_value,
          text_value: rule.text_value || null,
          effective_from: rule.effective_from,
          verification_status: 'VERIFIED',
          note: rule.note || undefined,
        },
        sessionToken
      );
      onNotify(`Rule ${rule.rule_code} marked VERIFIED.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not verify rule.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const exportUnreconciledCsv = () => {
    if (!data) return;
    const rows = [
      ['Source', 'Date', 'Ref', 'Direction', 'Amount_KES', 'Description'],
      ...data.unreconciled_report.unreconciled_statement_lines.map((l) => [
        'STATEMENT',
        l.tx_date,
        l.external_ref || '',
        l.direction,
        (l.amount_minor / 100).toFixed(2),
        l.description,
      ]),
      ...data.unreconciled_report.unmatched_gl_candidates.map((g) => [
        'GL_LEDGER',
        g.entry_date,
        g.source_id || g.journal_id,
        g.direction,
        (g.amount_minor / 100).toFixed(2),
        g.memo,
      ]),
      ...data.unreconciled_report.unclaimed_c2b_pool.map((c) => [
        'C2B_UNCLAIMED',
        c.trans_date,
        c.trans_id,
        'CREDIT',
        (c.amount_minor / 100).toFixed(2),
        `${c.payer_name || ''} ${c.bill_ref || ''}`.trim(),
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `unreconciled_${accountCode}_${selectedPeriod}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredLines = useMemo(() => {
    const list = data?.statement_lines || [];
    if (filter === 'ALL') return list;
    return list.filter((l) => l.match_status === filter);
  }, [data, filter]);

  const activeLine = useMemo(
    () => (data?.statement_lines || []).find((l) => l.id === activeLineId) || null,
    [data, activeLineId]
  );

  const unmatchedGlForManual = useMemo(
    () =>
      (data?.ledger_candidates || []).filter(
        (g) => !g.already_matched && (!activeLine || g.direction === activeLine.direction)
      ),
    [data, activeLine]
  );

  const unclaimedC2b = useMemo(
    () => (data?.c2b_pool || []).filter((c) => c.status === 'UNCLAIMED'),
    [data]
  );

  const variancePreviewMinor = useMemo(
    () => kesStrToMinor(stmtClosingKes) - (data?.gl_closing_minor || 0),
    [stmtClosingKes, data]
  );

  const accountName = useMemo(() => {
    const found = coa.find((a) => a.account_code === accountCode);
    return found?.name || (accountCode === '1020' ? 'M-Pesa Till / Paybill Wallet' : 'Bank & PDQ Settlement Account');
  }, [coa, accountCode]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            {accountCode === '1020' ? (
              <Smartphone className="w-4 h-4 text-emerald-600" />
            ) : (
              <Landmark className="w-4 h-4 text-slate-700" />
            )}
            <h3 className="text-sm font-bold text-slate-900">
              Bank &amp; M-Pesa Statement Reconciliation ({accountCode})
            </h3>
            {data?.signoff?.status === 'SIGNED_OFF' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ShieldCheck className="w-3 h-3" />
                Signed Off
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {accountName} · CSV/Excel normaliser, exact-ref &amp; fuzzy auto-matching, C2B pool &amp; fee/interest journals
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 text-xs">
            <button
              type="button"
              onClick={() => setAccountCode('1020')}
              className={`px-2.5 py-1 rounded-md font-semibold ${
                accountCode === '1020'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1020 M-Pesa
            </button>
            <button
              type="button"
              onClick={() => setAccountCode('1030')}
              className={`px-2.5 py-1 rounded-md font-semibold ${
                accountCode === '1030'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1030 Bank
            </button>
          </div>

          <input
            type="month"
            value={selectedPeriod}
            onChange={(e) => setSelectedPeriod(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono text-slate-800"
          />

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/50">
            <div className="text-slate-500">GL Balance ({accountCode})</div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {fmtMinorKes(data.gl_closing_minor)}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/50">
            <div className="text-slate-500">Statement Lines ({selectedPeriod})</div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {data.statement_lines.length} ({data.unreconciled_report.unreconciled_statement_lines.length} unmatched)
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/50">
            <div className="text-slate-500">Unmatched GL Entries</div>
            <div className="text-sm font-bold font-mono tabular-nums text-amber-700 mt-0.5">
              {data.unreconciled_report.unmatched_gl_candidates.length} (
              {fmtMinorKes(data.unreconciled_report.totals.gl_unmatched_net_minor)})
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 bg-slate-50/50">
            <div className="text-slate-500">Unclaimed C2B Pool (1020)</div>
            <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
              {data.unreconciled_report.totals.c2b_unclaimed_count} (
              {fmtMinorKes(data.unreconciled_report.totals.c2b_unclaimed_minor)})
            </div>
          </div>
        </div>
      )}

      {/* Import & Auto-Match Bar */}
      {!isReadOnlyRole && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <MazeSelect
              value={formatChoice}
              onChange={(e) => setFormatChoice(e.target.value as StatementFormat | 'AUTO')}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
            >
              <option value="AUTO">Format: Auto-Detect</option>
              <option value="MPESA_TILL_CSV">M-Pesa Till Statement</option>
              <option value="MPESA_PAYBILL_CSV">M-Pesa Paybill Statement</option>
              <option value="KENYA_BANK_CSV">Kenyan Bank CSV</option>
              <option value="KENYA_BANK_XLSX">Kenyan Bank Excel (.xlsx)</option>
            </MazeSelect>

            <label className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {busy ? 'Importing...' : 'Import CSV / Excel'}
              <input
                type="file"
                accept=".csv,.xlsx,.xls"
                disabled={busy}
                onChange={(e) => void handleStatementUpload(e)}
                className="hidden"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {accountCode === '1020' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={claimC2bOnAuto}
                  onChange={(e) => setClaimC2bOnAuto(e.target.checked)}
                />
                Claim matched C2B pool rows
              </label>
            )}
            <Allow need="ledger.post"><button
              type="button"
              disabled={busy}
              onClick={() => void handleAutoMatch()}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <GitCompare className="w-3.5 h-3.5" />
              Auto-Match
            </button></Allow>
          </div>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2 text-xs">
        {(
          [
            { id: 'lines', label: 'Statement Lines & Manual Match' },
            { id: 'c2b', label: `C2B Unclaimed Pool (${unclaimedC2b.length})` },
            { id: 'report', label: 'Unreconciled Items Report' },
            { id: 'signoff', label: 'Period Sign-Off & Rules' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 rounded-lg font-semibold ${
              tab === item.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Statement Lines & Manual Match */}
      {tab === 'lines' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(['ALL', 'UNMATCHED', 'AUTO_MATCHED', 'MANUAL_MATCHED', 'JOURNAL_CREATED'] as const).map(
              (f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 rounded-md border font-medium ${
                    filter === f
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f}
                </button>
              )
            )}
          </div>

          {activeLine && !isReadOnlyRole && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <GitCompare className="w-4 h-4 text-emerald-700" />
                  Manual Match: {activeLine.tx_date} · {activeLine.direction} ·{' '}
                  {fmtMinorKes(activeLine.amount_minor)} · {activeLine.external_ref || activeLine.description}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveLineId('')}
                  className="text-slate-500 hover:text-slate-800 font-semibold"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className="block font-medium text-slate-700">
                    Match to GL Journal Line ({accountCode})
                  </label>
                  <MazeSelect
                    value={selectedGlLineId}
                    onChange={(e) => setSelectedGlLineId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">Select GL candidate...</option>
                    {unmatchedGlForManual.map((g) => (
                      <option key={g.journal_line_id} value={g.journal_line_id}>
                        {g.entry_date} · {fmtMinorKes(g.amount_minor)} · {g.source_type} · {g.memo.slice(0, 40)}
                      </option>
                    ))}
                  </MazeSelect>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy || !selectedGlLineId}
                    onClick={() => void handleManualMatch('JOURNAL_LINE')}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Match GL Entry
                  </button></Allow>
                </div>

                {accountCode === '1020' && activeLine.direction === 'CREDIT' && (
                  <div className="space-y-2">
                    <label className="block font-medium text-slate-700">
                      Or Match to Unclaimed M-Pesa C2B Pool
                    </label>
                    <MazeSelect
                      value={selectedC2bId}
                      onChange={(e) => setSelectedC2bId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="">Select C2B pool transaction...</option>
                      {unclaimedC2b.map((c) => (
                        <option key={c.trans_id} value={c.trans_id}>
                          {c.trans_date} · {c.trans_id} · {fmtMinorKes(c.amount_minor)} · {c.payer_name || c.bill_ref || 'Customer'}
                        </option>
                      ))}
                    </MazeSelect>
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy || !selectedC2bId}
                      onClick={() => void handleManualMatch('C2B_POOL')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Match &amp; Claim C2B
                    </button></Allow>
                  </div>
                )}
              </div>

              <input
                type="text"
                value={manualReason}
                onChange={(e) => setManualReason(e.target.value)}
                placeholder="Optional reconciliation note..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              />
            </div>
          )}

          {filteredLines.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">
              No statement lines for {accountCode} in {selectedPeriod}. Import a CSV or Excel statement above.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-semibold">Date</th>
                    <th className="py-2 text-left font-semibold">Ref</th>
                    <th className="py-2 text-left font-semibold">Counterparty / Description</th>
                    <th className="py-2 text-right font-semibold">Credit</th>
                    <th className="py-2 text-right font-semibold">Debit</th>
                    <th className="py-2 text-left font-semibold pl-3">Status &amp; Confidence</th>
                    {!isReadOnlyRole && <th className="py-2 text-right font-semibold">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredLines.map((ln) => (
                    <tr key={ln.id} className="hover:bg-slate-50/60">
                      <td className="py-2 font-mono whitespace-nowrap">{ln.tx_date}</td>
                      <td className="py-2 font-mono text-slate-700">{ln.external_ref || '—'}</td>
                      <td className="py-2">
                        <div className="font-medium text-slate-900">
                          {ln.counterparty_name || ln.description}
                        </div>
                        {ln.counterparty_name && (
                          <div className="text-[11px] text-slate-500 truncate max-w-xs">
                            {ln.description}
                          </div>
                        )}
                        {ln.match_reason && (
                          <div className="text-[11px] text-emerald-700">{ln.match_reason}</div>
                        )}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-emerald-700">
                        {ln.direction === 'CREDIT' ? fmtMinorKes(ln.amount_minor) : '—'}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums text-rose-700">
                        {ln.direction === 'DEBIT' ? fmtMinorKes(ln.amount_minor) : '—'}
                      </td>
                      <td className="py-2 pl-3">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            ln.match_status === 'UNMATCHED'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {ln.match_status}
                          {ln.match_confidence_bps > 0
                            ? ` (${Math.round(ln.match_confidence_bps / 100)}%)`
                            : ''}
                        </span>
                      </td>
                      {!isReadOnlyRole && (
                        <td className="py-2 text-right whitespace-nowrap space-x-1.5">
                          {ln.match_status === 'UNMATCHED' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setActiveLineId(ln.id)}
                                className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 font-semibold text-slate-700"
                              >
                                Match
                              </button>
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleOneClickJournal(ln)}
                                className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1"
                              >
                                <PlusCircle className="w-3 h-3" />
                                {ln.direction === 'DEBIT' ? 'Post Fee' : 'Post Interest'}
                              </button></Allow>
                            </>
                          ) : ln.match_status !== 'JOURNAL_CREATED' ? (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUnmatch(ln.id)}
                              className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 font-semibold text-slate-600 inline-flex items-center gap-1"
                            >
                              <Unlink className="w-3 h-3" />
                              Unmatch
                            </button></Allow>
                          ) : (
                            <span className="font-mono text-[11px] text-slate-500">
                              {ln.matched_journal_id}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: C2B Unclaimed Pool */}
      {tab === 'c2b' && (
        <div className="space-y-3 text-xs">
          <p className="text-slate-600">
            Safaricom Daraja C2B pool transactions integrated with account 1020. Match them to M-Pesa statement credits to claim &amp; reconcile.
          </p>
          {(data?.c2b_pool || []).length === 0 ? (
            <p className="text-slate-500 py-4">No C2B pool records found for account 1020.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 text-left font-semibold">Date</th>
                    <th className="py-2 text-left font-semibold">Trans ID</th>
                    <th className="py-2 text-left font-semibold">Payer / Bill Ref</th>
                    <th className="py-2 text-right font-semibold">Amount</th>
                    <th className="py-2 text-left font-semibold pl-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.c2b_pool || []).map((c) => (
                    <tr key={c.trans_id}>
                      <td className="py-2 font-mono">{c.trans_date}</td>
                      <td className="py-2 font-mono font-semibold text-slate-900">{c.trans_id}</td>
                      <td className="py-2">
                        {c.payer_name || 'Customer'} {c.bill_ref ? `(${c.bill_ref})` : ''}
                      </td>
                      <td className="py-2 text-right font-mono tabular-nums">
                        {fmtMinorKes(c.amount_minor)}
                      </td>
                      <td className="py-2 pl-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            c.status === 'UNCLAIMED'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {c.status} {c.claimed_receipt_id ? `· ${c.claimed_receipt_id}` : ''}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Unreconciled Items Report */}
      {tab === 'report' && data && (
        <div className="space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-slate-600">
              Net Unmatched Statement:{' '}
              <span className="font-mono font-bold text-slate-900">
                {fmtMinorKes(data.unreconciled_report.totals.statement_unmatched_net_minor)}
              </span>{' '}
              · Net Unmatched GL:{' '}
              <span className="font-mono font-bold text-slate-900">
                {fmtMinorKes(data.unreconciled_report.totals.gl_unmatched_net_minor)}
              </span>
            </div>
            <button
              type="button"
              onClick={exportUnreconciledCsv}
              className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export Unreconciled CSV
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-lg border border-slate-200 p-3 space-y-2">
              <h4 className="font-bold text-slate-900">
                Unmatched Statement Lines ({data.unreconciled_report.unreconciled_statement_lines.length})
              </h4>
              {data.unreconciled_report.unreconciled_statement_lines.length === 0 ? (
                <p className="text-slate-500">All statement lines matched.</p>
              ) : (
                <ul className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {data.unreconciled_report.unreconciled_statement_lines.map((l) => (
                    <li key={l.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-900">{l.description}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {l.tx_date} · {l.external_ref || 'No Ref'} · {l.direction}
                        </div>
                      </div>
                      <div className="font-mono font-semibold tabular-nums">
                        {fmtMinorKes(l.amount_minor)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 p-3 space-y-2">
              <h4 className="font-bold text-slate-900">
                Unmatched GL Entries on {accountCode} ({data.unreconciled_report.unmatched_gl_candidates.length})
              </h4>
              {data.unreconciled_report.unmatched_gl_candidates.length === 0 ? (
                <p className="text-slate-500">All GL entries matched.</p>
              ) : (
                <ul className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {data.unreconciled_report.unmatched_gl_candidates.map((g) => (
                    <li key={g.journal_line_id} className="py-1.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-900">{g.memo}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {g.entry_date} · {g.source_type} · {g.direction}
                        </div>
                      </div>
                      <div className="font-mono font-semibold tabular-nums">
                        {fmtMinorKes(g.amount_minor)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Period Sign-Off & Effective-Dated Rules */}
      {tab === 'signoff' && data && (
        <div className="space-y-5 text-xs">
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-bold text-slate-900">
                Period Reconciliation Sign-Off ({accountCode} · {selectedPeriod})
              </h4>
              {data.signoff && (
                <span className="font-mono text-[11px] text-slate-600">
                  Last {data.signoff.status} by {data.signoff.signed_off_by} at{' '}
                  {data.signoff.signed_off_at.slice(0, 16)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Statement Opening (KES)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={stmtOpeningKes}
                  onChange={(e) => setStmtOpeningKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Statement Closing (KES)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={stmtClosingKes}
                  onChange={(e) => setStmtClosingKes(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  GL Closing ({accountCode})
                </label>
                <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 font-mono font-semibold">
                  {fmtMinorKes(data.gl_closing_minor)}
                </div>
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Variance (Stmt - GL)
                </label>
                <div
                  className={`px-2.5 py-1.5 rounded-lg border font-mono font-bold ${
                    variancePreviewMinor === 0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {fmtMinorKes(variancePreviewMinor)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={signoffNotes}
                onChange={(e) => setSignoffNotes(e.target.value)}
                placeholder="Sign-off explanation or reconciling note..."
                className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg border border-slate-200"
              />
              {!isReadOnlyRole && (
                <>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSignOff('SIGNED_OFF')}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Sign Off Period
                  </button></Allow>
                  {data.signoff?.status === 'SIGNED_OFF' && (
                    <Allow need="ledger.post"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSignOff('REOPENED')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold"
                    >
                      Reopen
                    </button></Allow>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <h4 className="font-bold text-slate-900">
              Effective-Dated Reconciliation Policy Rules
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5 text-left font-semibold">Rule</th>
                    <th className="py-1.5 text-left font-semibold">Value</th>
                    <th className="py-1.5 text-left font-semibold">Effective</th>
                    <th className="py-1.5 text-left font-semibold">Status</th>
                    {!isReadOnlyRole && <th className="py-1.5 text-right font-semibold">Verify</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.rules.map((r) => (
                    <tr key={r.id}>
                      <td className="py-1.5">
                        <div className="font-semibold text-slate-900">{r.rule_name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{r.rule_code}</div>
                      </td>
                      <td className="py-1.5 font-mono">{r.text_value || r.numeric_value}</td>
                      <td className="py-1.5 font-mono text-slate-500">{r.effective_from}</td>
                      <td className="py-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            r.verification_status === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {r.verification_status !== 'VERIFIED' && <AlertCircle className="w-3 h-3" />}
                          {r.verification_status}
                        </span>
                      </td>
                      {!isReadOnlyRole && (
                        <td className="py-1.5 text-right">
                          {r.verification_status !== 'VERIFIED' && (
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleVerifyRule(r)}
                              className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700"
                            >
                              Mark Verified
                            </button></Allow>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
