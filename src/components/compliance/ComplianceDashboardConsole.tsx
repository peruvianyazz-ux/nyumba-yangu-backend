import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileUp,
  History,
  Lock,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  complianceApi,
  type ComplianceOverviewResponse,
  type ComplianceStaffHeaders,
} from '../../lib/complianceApi.ts';
import { resolveApiUrl } from '../../lib/api.ts';
import { BUSINESS_VERTICALS } from '../../shared/businessVerticals.ts';
import {
  canRoleEditPack,
  parseRuleEvidenceRequired,
  parseRuleRequiredFields,
  resolveComplianceRoleCapabilities,
  safeJsonParse,
} from '../../shared/compliance/engine.ts';
import {
  COMPLIANCE_DISCLAIMER,
  type ComplianceActorRole,
  type ComplianceChecklistStatus,
  type ComplianceDueCadence,
  type ComplianceLegalEntityType,
  type ComplianceLicenceStatus,
  type CompliancePackCode,
  type ComplianceRuleHistoryEntry,
  type ComplianceValidationIssue,
  type RegulatoryRuleHistoryRow,
  type RegulatoryRuleRow,
} from '../../shared/compliance/types.ts';

interface ComplianceDashboardConsoleProps {
  sessionToken: string;
  businessUid?: string;
  shopName: string;
  county?: string;
  town?: string;
  businessType?: string;
  actorRole?: ComplianceActorRole | string;
  staffHeaders?: ComplianceStaffHeaders;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ComplianceSubTab = 'dashboard' | 'packs' | 'rules';

const LEGAL_ENTITY_OPTIONS: ReadonlyArray<{ value: ComplianceLegalEntityType; label: string }> = [
  { value: 'SOLE_PROPRIETOR', label: 'Sole Proprietor / Business Name' },
  { value: 'PARTNERSHIP', label: 'Partnership / LLP' },
  { value: 'LIMITED_COMPANY', label: 'Private / Public Limited Company' },
  { value: 'SACCO_COOP', label: 'SACCO / Cooperative Society' },
  { value: 'NGO_TRUST', label: 'NGO / Trust / Foundation' },
  { value: 'UNREGISTERED_INFORMAL', label: 'Unregistered / Micro Trader' },
];

const LICENCE_STATUS_OPTIONS: ReadonlyArray<{ value: ComplianceLicenceStatus; label: string }> = [
  { value: 'NOT_REGISTERED', label: 'Not Registered' },
  { value: 'APPLICATION_PENDING', label: 'Application Pending' },
  { value: 'ACTIVE', label: 'Active / Valid' },
  { value: 'EXPIRING_SOON', label: 'Expiring Soon' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'EXEMPT', label: 'Exempt (Record Reason)' },
  { value: 'NOT_REQUIRED', label: 'Not Required' },
];

const CADENCE_OPTIONS: ReadonlyArray<{ value: ComplianceDueCadence; label: string }> = [
  { value: 'NEEDS_VERIFICATION', label: 'NEEDS_VERIFICATION (Unconfirmed)' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'ANNUAL', label: 'Annual' },
  { value: 'BIENNIAL', label: 'Biennial (Every 2 Years)' },
  { value: 'ONE_OFF', label: 'One-Off Registration' },
  { value: 'EVENT_DRIVEN', label: 'Event-Driven' },
];

const KENYA_COUNTIES: readonly string[] = [
  'Nairobi',
  'Mombasa',
  'Kisumu',
  'Nakuru',
  'Kiambu',
  'Uasin Gishu',
  'Machakos',
  'Kajiado',
  'Kilifi',
  'Nyeri',
  'Meru',
  'Kakamega',
  'Kisii',
  'Kericho',
  'Bungoma',
  'Nandi',
  'Laikipia',
  'Nyandarua',
  'Muranga',
  'Embu',
  'Kirinyaga',
  'Kitui',
  'Makueni',
  'Kwale',
  'Garissa',
  'Turkana',
  'Busia',
  'Trans Nzoia',
  'Narok',
  'Bomet',
];

function fmtKesMinor(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(file);
  });
}

function statusPillClass(status: string): string {
  switch (status) {
    case 'APPLICABLE':
    case 'ACTIVE':
    case 'SUBMITTED':
    case 'VERIFIED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'CONDITIONAL':
    case 'EXPIRING_SOON':
    case 'APPLICATION_PENDING':
    case 'IN_PROGRESS':
    case 'NEEDS_VERIFICATION':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'EXPIRED':
    case 'SUSPENDED':
    case 'BLOCKED':
      return 'bg-red-50 text-red-800 border-red-200';
    case 'EXEMPT':
    case 'NOT_APPLICABLE':
    case 'NOT_REQUIRED':
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export const ComplianceDashboardConsole: React.FC<ComplianceDashboardConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  county,
  town,
  businessType,
  actorRole = 'owner',
  staffHeaders,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const effectiveActorRole = isReadOnlyRole && actorRole !== 'accountant' ? 'auditor' : actorRole;
  const localCapabilities = useMemo(
    () => resolveComplianceRoleCapabilities(effectiveActorRole),
    [effectiveActorRole]
  );

  const [subTab, setSubTab] = useState<ComplianceSubTab>('dashboard');
  const [branchId, setBranchId] = useState<string>('main');
  const [asOfDate, setAsOfDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [data, setData] = useState<ComplianceOverviewResponse | null>(null);
  const [selectedPackCode, setSelectedPackCode] = useState<CompliancePackCode>('KRA');
  const [showAllPacks, setShowAllPacks] = useState<boolean>(true);

  // Business Applicability Profile draft
  const [profVertical, setProfVertical] = useState<string>(businessType || 'Shopping');
  const [profCounty, setProfCounty] = useState<string>(county || '');
  const [profTown, setProfTown] = useState<string>(town || '');
  const [profEntity, setProfEntity] = useState<ComplianceLegalEntityType>('SOLE_PROPRIETOR');
  const [profEmployees, setProfEmployees] = useState<string>('0');
  const [profPersonalData, setProfPersonalData] = useState<boolean>(true);
  const [profFleet, setProfFleet] = useState<boolean>(false);
  const [profAgro, setProfAgro] = useState<boolean>(false);
  const [profEnergy, setProfEnergy] = useState<boolean>(false);
  const [profIsp, setProfIsp] = useState<boolean>(false);
  const [profPharma, setProfPharma] = useState<boolean>(false);

  // Selected Pack Draft
  const [packLicenceStatus, setPackLicenceStatus] = useState<ComplianceLicenceStatus>('NOT_REGISTERED');
  const [packRegNo, setPackRegNo] = useState<string>('');
  const [packIssuedDate, setPackIssuedDate] = useState<string>('');
  const [packExpiryDate, setPackExpiryDate] = useState<string>('');
  const [packNextDueDate, setPackNextDueDate] = useState<string>('');
  const [packFeeKes, setPackFeeKes] = useState<string>('0');
  const [packPostGlFee, setPackPostGlFee] = useState<boolean>(false);
  const [packFundingAccount, setPackFundingAccount] = useState<'1010' | '1020' | '1030'>('1030');
  const [packNotes, setPackNotes] = useState<string>('');
  const [packDeclaredData, setPackDeclaredData] = useState<Record<string, string>>({});

  // Evidence Upload Draft
  const [evCode, setEvCode] = useState<string>('SUPPORTING_DOC');
  const [evTitle, setEvTitle] = useState<string>('');
  const [evIssuedDate, setEvIssuedDate] = useState<string>('');
  const [evExpiryDate, setEvExpiryDate] = useState<string>('');
  const [evChecklistId, setEvChecklistId] = useState<string>('');
  const [evNotes, setEvNotes] = useState<string>('');
  const [evFile, setEvFile] = useState<File | null>(null);

  // Rule Verification / New Version / History State
  const [selectedRule, setSelectedRule] = useState<RegulatoryRuleRow | null>(null);
  const [ruleHistoryRows, setRuleHistoryRows] = useState<RegulatoryRuleHistoryRow[]>([]);
  const [ruleInlineHistory, setRuleInlineHistory] = useState<ComplianceRuleHistoryEntry[]>([]);
  const [verifyCadence, setVerifyCadence] = useState<ComplianceDueCadence>('NEEDS_VERIFICATION');
  const [verifyDueDay, setVerifyDueDay] = useState<string>('');
  const [verifyFeeKes, setVerifyFeeKes] = useState<string>('0');
  const [verifyEffectiveFrom, setVerifyEffectiveFrom] = useState<string>('2025-01-01');
  const [verifyExpiryDate, setVerifyExpiryDate] = useState<string>('');
  const [verifyNote, setVerifyNote] = useState<string>('');
  const [newRuleTitle, setNewRuleTitle] = useState<string>('');

  const effectiveStaffHeaders = useMemo<ComplianceStaffHeaders | undefined>(() => {
    if (staffHeaders?.staffRole || staffHeaders?.staffId) return staffHeaders;
    if (actorRole && actorRole !== 'owner') {
      return { staffRole: String(actorRole) };
    }
    return undefined;
  }, [actorRole, staffHeaders]);

  const capabilities = data?.actor_capabilities || localCapabilities;

  const loadOverview = useCallback(async () => {
    if (!capabilities.can_access_dashboard) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await complianceApi.getOverview(sessionToken, {
        business_id: businessUid,
        branch_id: branchId,
        as_of_date: asOfDate,
        staffHeaders: effectiveStaffHeaders,
      });
      setData(res);
      setProfVertical(res.profile.business_vertical || businessType || 'Shopping');
      setProfCounty(res.profile.county || county || '');
      setProfTown(res.profile.town || town || '');
      setProfEntity(res.profile.legal_entity_type || 'SOLE_PROPRIETOR');
      setProfEmployees(String(res.profile.employee_count ?? 0));
      setProfPersonalData(Number(res.profile.handles_personal_data || 0) === 1);
      setProfFleet(Number(res.profile.operates_delivery_fleet || 0) === 1);
      setProfAgro(Number(res.profile.sells_agrochemicals_or_pesticides || 0) === 1);
      setProfEnergy(Number(res.profile.handles_energy_or_fuel_lpg || 0) === 1);
      setProfIsp(Number(res.profile.operates_isp_or_telecom || 0) === 1);
      setProfPharma(Number(res.profile.handles_pharmaceuticals || 0) === 1);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load compliance registry.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [
    asOfDate,
    branchId,
    businessType,
    businessUid,
    capabilities.can_access_dashboard,
    county,
    effectiveStaffHeaders,
    onNotify,
    sessionToken,
    town,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const activePack = useMemo(
    () => (data?.packs || []).find((p) => p.pack_code === selectedPackCode) || data?.packs[0] || null,
    [data?.packs, selectedPackCode]
  );

  const activePackRule = useMemo(
    () =>
      activePack
        ? (data?.rules || []).find((r) => r.id === activePack.rule_id) ||
          (data?.effective_rules || []).find((r) => r.pack_code === activePack.pack_code) ||
          null
        : null,
    [activePack, data?.effective_rules, data?.rules]
  );

  const activeDecision = useMemo(
    () =>
      activePack
        ? (data?.decisions || []).find((d) => d.pack_code === activePack.pack_code) || null
        : null,
    [activePack, data?.decisions]
  );

  useEffect(() => {
    if (!activePack) return;
    setPackLicenceStatus(activePack.licence_status || 'NOT_REGISTERED');
    setPackRegNo(activePack.registration_no || '');
    setPackIssuedDate(activePack.issued_date || '');
    setPackExpiryDate(activePack.expiry_date || '');
    setPackNextDueDate(activePack.next_due_date || '');
    setPackFeeKes(String((Number(activePack.declared_fee_minor || 0) / 100).toFixed(2)));
    setPackPostGlFee(false);
    setPackNotes(activePack.owner_notes || '');
    const parsedData = safeJsonParse<Record<string, unknown>>(activePack.declared_data_json, {});
    const nextDeclared: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsedData)) {
      nextDeclared[k] = v === null || v === undefined ? '' : String(v);
    }
    setPackDeclaredData(nextDeclared);

    if (activePackRule) {
      const evReqs = parseRuleEvidenceRequired(activePackRule);
      if (evReqs.length > 0) setEvCode(evReqs[0].code);
    }
  }, [activePack, activePackRule]);

  const openRuleInspector = useCallback(
    async (rule: RegulatoryRuleRow) => {
      setSelectedRule(rule);
      setVerifyCadence(rule.due_cadence || 'NEEDS_VERIFICATION');
      setVerifyDueDay(rule.due_day_of_month ? String(rule.due_day_of_month) : '');
      setVerifyFeeKes(String((Number(rule.fee_minor || 0) / 100).toFixed(2)));
      setVerifyEffectiveFrom(rule.effective_from || '2025-01-01');
      setVerifyExpiryDate(rule.expiry_date || '');
      setVerifyNote('');
      setNewRuleTitle(rule.title);
      try {
        const hist = await complianceApi.getRuleHistory(sessionToken, rule.id, {
          business_id: businessUid,
          staffHeaders: effectiveStaffHeaders,
        });
        setRuleInlineHistory(hist.inline_history || []);
        setRuleHistoryRows(hist.history_rows || []);
      } catch {
        setRuleInlineHistory(
          safeJsonParse<ComplianceRuleHistoryEntry[]>(rule.update_history_json, [])
        );
        setRuleHistoryRows([]);
      }
    },
    [businessUid, effectiveStaffHeaders, sessionToken]
  );

  if (!capabilities.can_access_dashboard) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-center space-y-2">
        <Lock className="w-7 h-7 text-amber-700 mx-auto" />
        <h3 className="text-sm font-bold text-slate-900">
          Compliance &amp; Regulatory Registry Restricted
        </h3>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          {capabilities.access_summary} Sign in as Owner, Manager, Accountant, or Auditor to view
          regulatory packs and compliance checklists.
        </p>
      </div>
    );
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capabilities.can_edit_profile) return;
    setBusy(true);
    try {
      await complianceApi.updateProfile(
        sessionToken,
        {
          business_id: businessUid,
          branch_id: branchId,
          business_vertical: profVertical,
          county: profCounty.trim(),
          town: profTown.trim(),
          legal_entity_type: profEntity,
          employee_count: Math.max(0, Math.trunc(Number(profEmployees || 0))),
          handles_personal_data: profPersonalData,
          operates_delivery_fleet: profFleet,
          sells_agrochemicals_or_pesticides: profAgro,
          handles_energy_or_fuel_lpg: profEnergy,
          operates_isp_or_telecom: profIsp,
          handles_pharmaceuticals: profPharma,
          as_of_date: asOfDate,
        },
        effectiveStaffHeaders
      );
      onNotify('Compliance applicability profile saved and packs re-evaluated.', 'ok');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update profile.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePack || !canRoleEditPack(capabilities, activePack.pack_code)) return;
    setBusy(true);
    try {
      const feeMinor = Math.max(0, Math.round(Number(packFeeKes || 0) * 100));
      const res = await complianceApi.updatePack(
        sessionToken,
        activePack.id,
        {
          business_id: businessUid,
          licence_status: packLicenceStatus,
          registration_no: packRegNo.trim() || null,
          issued_date: packIssuedDate || null,
          expiry_date: packExpiryDate || null,
          next_due_date: packNextDueDate || null,
          declared_fee_minor: feeMinor,
          declared_data: packDeclaredData,
          owner_notes: packNotes.trim() || null,
          record_fee_payment: packPostGlFee,
          funding_account: packFundingAccount,
        },
        effectiveStaffHeaders
      );
      onNotify(
        res.fee_journal_id
          ? `${activePack.pack_code} pack saved & balanced GL fee journal (${res.fee_journal_id}) posted.`
          : `${activePack.pack_code} pack updated.`,
        'ok'
      );
      await loadOverview();
      if (res.fee_journal_id) onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save pack.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleChecklistUpdate = async (
    itemId: string,
    packCode: CompliancePackCode,
    patch: { status?: ComplianceChecklistStatus; due_date?: string | null; notes?: string | null }
  ) => {
    if (!canRoleEditPack(capabilities, packCode)) return;
    setBusy(true);
    try {
      await complianceApi.updateChecklistItem(
        sessionToken,
        itemId,
        { business_id: businessUid, ...patch },
        effectiveStaffHeaders
      );
      onNotify('Checklist item updated.', 'ok');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update checklist.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePack || !canRoleEditPack(capabilities, activePack.pack_code)) return;
    if (!evTitle.trim()) {
      onNotify('Enter an evidence document title.', 'err');
      return;
    }
    setBusy(true);
    try {
      const contentBase64 = evFile ? await fileToBase64(evFile) : undefined;
      await complianceApi.uploadEvidence(
        sessionToken,
        {
          business_id: businessUid,
          pack_id: activePack.id,
          checklist_item_id: evChecklistId || null,
          evidence_code: evCode,
          title: evTitle.trim(),
          filename: evFile?.name,
          mime_type: evFile?.type || undefined,
          content_base64: contentBase64,
          issued_date: evIssuedDate || null,
          expiry_date: evExpiryDate || null,
          notes: evNotes.trim() || null,
        },
        effectiveStaffHeaders
      );
      setEvTitle('');
      setEvNotes('');
      setEvFile(null);
      setEvChecklistId('');
      onNotify(`Evidence uploaded to ${activePack.pack_code} pack.`, 'ok');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Evidence upload failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadEvidence = async (evidenceId: string) => {
    try {
      const res = await complianceApi.getEvidenceSignedUrl(sessionToken, evidenceId, {
        business_id: businessUid,
        staffHeaders: effectiveStaffHeaders,
      });
      const url = resolveApiUrl(res.signed_url);
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener noreferrer';
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate download link.', 'err');
    }
  };

  const handleVerifyRule = async (targetStatus: 'VERIFIED' | 'NEEDS_VERIFICATION') => {
    if (!selectedRule || !capabilities.can_verify_rules) return;
    setBusy(true);
    try {
      const feeMinor = Math.max(0, Math.round(Number(verifyFeeKes || 0) * 100));
      const res = await complianceApi.verifyRule(
        sessionToken,
        selectedRule.id,
        {
          business_id: businessUid,
          verification_status: targetStatus,
          due_cadence: verifyCadence,
          due_day_of_month: verifyDueDay ? Math.max(1, Math.min(31, Number(verifyDueDay))) : null,
          fee_minor: feeMinor,
          effective_from: verifyEffectiveFrom || undefined,
          expiry_date: verifyExpiryDate || null,
          change_note:
            verifyNote.trim() ||
            (targetStatus === 'VERIFIED'
              ? 'Verified directly against official authority requirements.'
              : 'Marked NEEDS_VERIFICATION for re-confirmation.'),
        },
        effectiveStaffHeaders
      );
      onNotify(`Rule ${selectedRule.identifier} marked ${targetStatus}.`, 'ok');
      await loadOverview();
      if (res.rule) await openRuleInspector(res.rule);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rule verification failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRuleVersion = async () => {
    if (!selectedRule || !capabilities.can_create_rule_versions) return;
    setBusy(true);
    try {
      const feeMinor = Math.max(0, Math.round(Number(verifyFeeKes || 0) * 100));
      const res = await complianceApi.saveRuleVersion(
        sessionToken,
        {
          business_id: businessUid,
          pack_code: selectedRule.pack_code,
          identifier: selectedRule.identifier,
          title: newRuleTitle.trim() || selectedRule.title,
          authority: selectedRule.authority,
          jurisdiction: selectedRule.jurisdiction,
          industry: selectedRule.industry,
          effective_from: verifyEffectiveFrom || new Date().toISOString().slice(0, 10),
          expiry_date: verifyExpiryDate || null,
          due_cadence: verifyCadence,
          due_day_of_month: verifyDueDay ? Math.max(1, Math.min(31, Number(verifyDueDay))) : null,
          fee_minor: feeMinor,
          verification_status: 'NEEDS_VERIFICATION',
          change_note: verifyNote.trim() || 'Created new effective-dated rule version.',
          deactivate_previous: true,
        },
        effectiveStaffHeaders
      );
      onNotify(`Created ${res.identifier} v${res.version} (NEEDS_VERIFICATION).`, 'ok');
      await loadOverview();
      if (res.rule) await openRuleInspector(res.rule);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create rule version.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const dashboard = data?.dashboard;
  const visiblePacks = (data?.packs || []).filter(
    (p) =>
      showAllPacks ||
      p.applicability_status === 'APPLICABLE' ||
      p.applicability_status === 'CONDITIONAL'
  );
  const packChecklist = (data?.checklist_items || []).filter(
    (c) => activePack && c.pack_id === activePack.id
  );
  const packEvidence = (data?.evidence_documents || []).filter(
    (e) => activePack && e.pack_id === activePack.id
  );
  const activePackEditable = activePack ? canRoleEditPack(capabilities, activePack.pack_code) : false;

  return (
    <div className="space-y-4">
      {/* Mandatory Non-Compliance-Claim Banner */}
      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs">
          <p className="font-bold text-amber-950">
            Compliance Disclaimer &amp; Verification Notice
          </p>
          <p className="text-amber-900 leading-relaxed">
            {data?.disclaimer || COMPLIANCE_DISCLAIMER}
          </p>
        </div>
      </div>

      {/* Header & Role Capabilities Strip */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="w-4 h-4 text-[#0F5132]" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Kenya Regulatory Registry &amp; Compliance Engine — {shopName}
            </h2>
            <span
              className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase ${
                capabilities.read_only
                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                  : 'bg-emerald-50 text-emerald-800 border-emerald-200'
              }`}
            >
              {capabilities.actor_role}
              {capabilities.read_only ? ' · Read-Only' : ''}
            </span>
          </div>
          <p className="text-xs text-slate-600 mt-1">{capabilities.access_summary}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(data?.branches || []).length > 1 && (
            <MazeSelect
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700"
            >
              {(data?.branches || []).map((b) => (
                <option key={b.id} value={b.id}>
                  Branch: {b.name}
                </option>
              ))}
            </MazeSelect>
          )}
          <input
            type="date"
            value={asOfDate}
            onChange={(e) => setAsOfDate(e.target.value)}
            title="Effective As-Of Date"
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-slate-700"
          />
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'dashboard', label: 'Compliance Dashboard & Profile', icon: CalendarClock },
            { id: 'packs', label: '11 Authority Packs, Checklists & Upload', icon: ClipboardCheck },
            { id: 'rules', label: 'Regulatory Rules & Update History', icon: BookOpen },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-[#0F5132] text-white border-[#0F5132]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* DASHBOARD & PROFILE */}
      {subTab === 'dashboard' && (
        <div className="space-y-4">
          {/* KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Applicable Packs
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                {dashboard?.applicable_packs_count ?? 0}
                <span className="text-xs font-normal text-slate-500">
                  {' '}
                  + {dashboard?.conditional_packs_count ?? 0} conditional
                </span>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {dashboard?.exempt_or_not_applicable_count ?? 0} exempt / N/A
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Expiring / Expired Licences
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-red-700">
                {(dashboard?.expired_licences_count ?? 0) + (dashboard?.expiring_licences_count ?? 0)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {dashboard?.expired_licences_count ?? 0} expired ·{' '}
                {dashboard?.expiring_licences_count ?? 0} expiring soon
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Open Checklist Items
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-slate-900">
                {dashboard?.open_checklist_items_count ?? 0}
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                {dashboard?.overdue_checklist_items_count ?? 0} overdue ·{' '}
                {dashboard?.evidence_documents_count ?? 0} docs uploaded
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Rules Verification Status
              </p>
              <p className="mt-1 text-xl font-mono font-bold text-amber-700">
                {dashboard?.needs_verification_rules_count ?? 0} Pending
              </p>
              <p className="text-[11px] text-emerald-700 mt-0.5">
                {dashboard?.verified_rules_count ?? 0} confirmed by your team
              </p>
            </div>
          </div>

          {/* Expiring Licences & Open Checklist Items */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Expiring &amp; Expired Licences
                </h3>
                <span className="text-[11px] font-mono text-slate-500">As of {asOfDate}</span>
              </div>
              {(dashboard?.expiring_licences || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No expiring or expired licences recorded with expiry dates within alert thresholds.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {(dashboard?.expiring_licences || []).map((al) => (
                    <div
                      key={al.pack_id}
                      className="py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono font-bold text-slate-900">{al.pack_code}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              al.alert_level === 'EXPIRED'
                                ? 'bg-red-50 text-red-700 border-red-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {al.alert_level === 'EXPIRED'
                              ? `Expired (${Math.abs(al.days_remaining)}d ago)`
                              : `Due in ${al.days_remaining}d`}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 truncate">
                          {al.authority} {al.registration_no ? `· ${al.registration_no}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPackCode(al.pack_code);
                          setSubTab('packs');
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                      >
                        Open Pack
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                  <ClipboardCheck className="w-4 h-4 text-[#0F5132]" />
                  Open Compliance Items
                </h3>
                <span className="text-[11px] text-slate-500">
                  {(dashboard?.open_items || []).length} open
                </span>
              </div>
              {(dashboard?.open_items || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  All applicable checklist items are marked submitted or exempt.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                  {(dashboard?.open_items || []).slice(0, 15).map((item) => {
                    const itemEditable = canRoleEditPack(capabilities, item.pack_code);
                    return (
                      <div
                        key={item.checklist_id}
                        className="py-2.5 flex items-start justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-slate-800">
                              {item.pack_code}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusPillClass(
                                item.status
                              )}`}
                            >
                              {item.status}
                            </span>
                            {item.overdue && (
                              <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">
                                OVERDUE
                              </span>
                            )}
                          </div>
                          <p className="text-slate-800 font-medium mt-0.5">{item.title}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            Due: {item.due_date || 'Not set (NEEDS_VERIFICATION)'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {itemEditable && (
                            <Allow need="reports.view"><button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void handleChecklistUpdate(item.checklist_id, item.pack_code, {
                                  status: 'SUBMITTED',
                                })
                              }
                              className="px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold hover:bg-emerald-100"
                            >
                              Mark Done
                            </button></Allow>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedPackCode(item.pack_code);
                              setSubTab('packs');
                            }}
                            className="px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                          >
                            View
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Applicability Profile Editor */}
          <Allow need="reports.view"><form
            onSubmit={handleSaveProfile}
            className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800 flex items-center gap-1.5">
                  <SlidersHorizontal className="w-4 h-4 text-[#0F5132]" />
                  Applicability Engine Profile (Vertical · County · Legal Entity · Activity)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Rules evaluate these attributes directly against effective-dated{' '}
                  <span className="font-mono">regulatory_rules</span> rows to decide which of the 11
                  packs apply.
                </p>
              </div>
              {!capabilities.can_edit_profile && (
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">
                  Owner / Manager / Admin Only
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Business Vertical (21)
                </label>
                <MazeSelect
                  value={profVertical}
                  disabled={!capabilities.can_edit_profile}
                  onChange={(e) => setProfVertical(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                >
                  {BUSINESS_VERTICALS.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.id} ({v.shortLabel})
                    </option>
                  ))}
                </MazeSelect>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">County</label>
                <input
                  type="text"
                  list="maze-kenya-counties"
                  value={profCounty}
                  disabled={!capabilities.can_edit_profile}
                  onChange={(e) => setProfCounty(e.target.value)}
                  placeholder="e.g. Nairobi"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                />
                <datalist id="maze-kenya-counties">
                  {KENYA_COUNTIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Town / Sub-County</label>
                <input
                  type="text"
                  value={profTown}
                  disabled={!capabilities.can_edit_profile}
                  onChange={(e) => setProfTown(e.target.value)}
                  placeholder="e.g. Westlands"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">Legal Entity Type</label>
                <MazeSelect
                  value={profEntity}
                  disabled={!capabilities.can_edit_profile}
                  onChange={(e) => setProfEntity(e.target.value as ComplianceLegalEntityType)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                >
                  {LEGAL_ENTITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </MazeSelect>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">
                  Employees (NSSF / SHIF / AHL)
                </label>
                <input
                  type="number"
                  min={0}
                  value={profEmployees}
                  disabled={!capabilities.can_edit_profile}
                  onChange={(e) => setProfEmployees(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-mono disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs pt-1">
              {(
                [
                  [profPersonalData, setProfPersonalData, 'Processes customer/staff/patient personal data (ODPC)'],
                  [profFleet, setProfFleet, 'Operates PSV / delivery fleet vehicles (NTSA)'],
                  [profAgro, setProfAgro, 'Stocks agrochemicals / pest control products (PCPB)'],
                  [profEnergy, setProfEnergy, 'Installs solar PV / handles LPG or fuel (EPRA)'],
                  [profIsp, setProfIsp, 'Operates ISP, fibre, courier or telecom equipment (CA)'],
                  [profPharma, setProfPharma, 'Dispenses medicines or veterinary pharmaceuticals (PPB)'],
                ] as const
              ).map(([checked, setter, label]) => (
                <label
                  key={label}
                  className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 bg-slate-50/70"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!capabilities.can_edit_profile}
                    onChange={(e) => setter(e.target.checked)}
                  />
                  <span className="text-slate-700">{label}</span>
                </label>
              ))}
            </div>

            {capabilities.can_edit_profile && (
              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D25] text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? 'Evaluating...' : 'Save Profile & Re-Evaluate Applicability'}
                </button>
              </div>
            )}
          </form></Allow>
        </div>
      )}

      {/* PACKS, CHECKLISTS & DOCUMENT UPLOAD */}
      {subTab === 'packs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left Rail: 11 Authority Packs */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase text-slate-700">
                Authority Packs ({visiblePacks.length})
              </h3>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                <input
                  type="checkbox"
                  checked={showAllPacks}
                  onChange={(e) => setShowAllPacks(e.target.checked)}
                />
                Show N/A
              </label>
            </div>

            <div className="space-y-1.5 max-h-[640px] overflow-y-auto">
              {visiblePacks.map((pack) => {
                const selected = activePack?.id === pack.id;
                const roleCanEdit = canRoleEditPack(capabilities, pack.pack_code);
                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => setSelectedPackCode(pack.pack_code)}
                    className={`w-full text-left rounded-lg border p-2.5 transition-colors ${
                      selected
                        ? 'border-[#0F5132] bg-emerald-50/50'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {pack.pack_code}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusPillClass(
                          pack.applicability_status
                        )}`}
                      >
                        {pack.applicability_status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 truncate mt-0.5">{pack.authority}</p>
                    <div className="flex flex-wrap items-center gap-1 mt-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusPillClass(
                          pack.licence_status
                        )}`}
                      >
                        {pack.licence_status}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusPillClass(
                          pack.verification_status
                        )}`}
                      >
                        {pack.verification_status}
                      </span>
                      {!roleCanEdit && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                          View Only
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Detail: Selected Pack */}
          <div className="lg:col-span-8 space-y-4">
            {activePack ? (
              <>
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-slate-900">
                          {activePack.authority} ({activePack.pack_code})
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(
                            activePack.applicability_status
                          )}`}
                        >
                          {activePack.applicability_status}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(
                            activePack.verification_status
                          )}`}
                        >
                          {activePack.verification_status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        Rule: {activePack.rule_identifier} v{activePack.rule_version} · Branch:{' '}
                        {activePack.branch_id}
                      </p>
                    </div>
                    {!activePackEditable && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
                        <Lock className="w-3 h-3" />
                        Read-Only for {capabilities.actor_role}
                      </span>
                    )}
                  </div>

                  {/* Applicability Rationale */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 space-y-1">
                    <p className="font-semibold text-slate-800">Applicability Decision Factors:</p>
                    <p>
                      {(activeDecision?.reasons || [activePack.applicability_reason]).join(' · ')}
                    </p>
                  </div>

                  {/* Validation Issues */}
                  {(() => {
                    const issues = safeJsonParse<ComplianceValidationIssue[]>(
                      activePack.validation_issues_json,
                      []
                    );
                    if (issues.length === 0) return null;
                    return (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-1">
                        <p className="text-[11px] font-bold text-amber-950">
                          Validation &amp; Verification Findings
                        </p>
                        {issues.map((iss) => (
                          <p
                            key={iss.code}
                            className={`text-[11px] ${
                              iss.severity === 'error' ? 'text-red-700 font-medium' : 'text-amber-900'
                            }`}
                          >
                            • [{iss.code}] {iss.message}
                          </p>
                        ))}
                      </div>
                    );
                  })()}

                  {/* Pack Licence & Registration Form */}
                  <Allow need="reports.view"><form onSubmit={handleSavePack} className="space-y-3 text-xs pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Licence / Registration Status
                        </label>
                        <MazeSelect
                          value={packLicenceStatus}
                          disabled={!activePackEditable}
                          onChange={(e) =>
                            setPackLicenceStatus(e.target.value as ComplianceLicenceStatus)
                          }
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                        >
                          {LICENCE_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </MazeSelect>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Official Registration / Permit No.
                        </label>
                        <input
                          type="text"
                          value={packRegNo}
                          disabled={!activePackEditable}
                          onChange={(e) => setPackRegNo(e.target.value)}
                          placeholder="User-entered official number"
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Permit / Statutory Fee (KES)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={packFeeKes}
                          disabled={!activePackEditable}
                          onChange={(e) => setPackFeeKes(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Issued Date
                        </label>
                        <input
                          type="date"
                          value={packIssuedDate}
                          disabled={!activePackEditable}
                          onChange={(e) => setPackIssuedDate(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Expiry Date
                        </label>
                        <input
                          type="date"
                          value={packExpiryDate}
                          disabled={!activePackEditable}
                          onChange={(e) => setPackExpiryDate(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-600 mb-1">
                          Next Filing / Renewal Due Date
                        </label>
                        <input
                          type="date"
                          value={packNextDueDate}
                          disabled={!activePackEditable}
                          onChange={(e) => setPackNextDueDate(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono disabled:bg-slate-50"
                        />
                      </div>
                    </div>

                    {/* Dynamic required_data fields from rule */}
                    {activePackRule &&
                      parseRuleRequiredFields(activePackRule)
                        .filter((f) => f.key !== 'registration_number')
                        .map((field) => (
                          <div key={field.key}>
                            <label className="block font-semibold text-slate-600 mb-1">
                              {field.label}
                              {field.required ? ' *' : ''}
                            </label>
                            {field.field_type === 'select' && field.options?.length ? (
                              <MazeSelect
                                value={packDeclaredData[field.key] || ''}
                                disabled={!activePackEditable}
                                onChange={(e) =>
                                  setPackDeclaredData((prev) => ({
                                    ...prev,
                                    [field.key]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white disabled:bg-slate-50"
                              >
                                <option value="">Select...</option>
                                {field.options.map((o) => (
                                  <option key={o} value={o}>
                                    {o}
                                  </option>
                                ))}
                              </MazeSelect>
                            ) : (
                              <input
                                type={field.field_type === 'number' ? 'number' : 'text'}
                                value={packDeclaredData[field.key] || ''}
                                disabled={!activePackEditable}
                                onChange={(e) =>
                                  setPackDeclaredData((prev) => ({
                                    ...prev,
                                    [field.key]: e.target.value,
                                  }))
                                }
                                className="w-full px-2.5 py-2 rounded-lg border border-slate-200 disabled:bg-slate-50"
                              />
                            )}
                          </div>
                        ))}

                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Internal Notes / Exemption Justification
                      </label>
                      <input
                        type="text"
                        value={packNotes}
                        disabled={!activePackEditable}
                        onChange={(e) => setPackNotes(e.target.value)}
                        placeholder="Record verification source or internal notes"
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 disabled:bg-slate-50"
                      />
                    </div>

                    {activePackEditable &&
                      capabilities.can_post_fee_journals &&
                      !activePack.fee_journal_id &&
                      Number(packFeeKes || 0) > 0 && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2 font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={packPostGlFee}
                              onChange={(e) => setPackPostGlFee(e.target.checked)}
                            />
                            Post balanced fee payment journal ({packFeeKes} KES)
                          </label>
                          {packPostGlFee && (
                            <MazeSelect
                              value={packFundingAccount}
                              onChange={(e) =>
                                setPackFundingAccount(e.target.value as '1010' | '1020' | '1030')
                              }
                              className="px-2 py-1 rounded border border-slate-300 bg-white text-xs"
                            >
                              <option value="1030">Bank / PDQ (1030)</option>
                              <option value="1020">M-Pesa Till/Paybill (1020)</option>
                              <option value="1010">Cash in Till (1010)</option>
                            </MazeSelect>
                          )}
                        </div>
                      )}

                    {activePack.fee_journal_id && (
                      <p className="text-[11px] font-mono text-emerald-700">
                        Fee GL Journal Posted: {activePack.fee_journal_id}
                      </p>
                    )}

                    {activePackEditable && (
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D25] text-white font-semibold disabled:opacity-50"
                        >
                          {busy ? 'Saving...' : 'Save Pack Details'}
                        </button>
                      </div>
                    )}
                  </form></Allow>
                </div>

                {/* Checklist & Due Dates */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase text-slate-700">
                    Pack Checklist &amp; Due Dates ({packChecklist.length})
                  </h4>
                  <div className="divide-y divide-slate-100">
                    {packChecklist.map((item) => (
                      <div
                        key={item.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(
                                item.status
                              )}`}
                            >
                              {item.status}
                            </span>
                            <span className="font-semibold text-slate-900">{item.title}</span>
                          </div>
                          {item.description && (
                            <p className="text-[11px] text-slate-600">{item.description}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <input
                            type="date"
                            value={item.due_date || ''}
                            disabled={!activePackEditable || busy}
                            onChange={(e) =>
                              void handleChecklistUpdate(item.id, item.pack_code, {
                                due_date: e.target.value || null,
                              })
                            }
                            className="px-2 py-1 rounded border border-slate-200 font-mono text-[11px] disabled:bg-slate-50"
                          />
                          <MazeSelect
                            value={item.status}
                            disabled={!activePackEditable || busy}
                            onChange={(e) =>
                              void handleChecklistUpdate(item.id, item.pack_code, {
                                status: e.target.value as ComplianceChecklistStatus,
                              })
                            }
                            className="px-2 py-1 rounded border border-slate-200 bg-white text-[11px] font-semibold disabled:bg-slate-50"
                          >
                            <option value="OPEN">OPEN</option>
                            <option value="IN_PROGRESS">IN_PROGRESS</option>
                            <option value="SUBMITTED">SUBMITTED</option>
                            <option value="EXEMPT">EXEMPT</option>
                            <option value="BLOCKED">BLOCKED</option>
                          </MazeSelect>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Evidence Document Upload & Vault */}
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase text-slate-700 flex items-center gap-1.5">
                    <FileUp className="w-4 h-4 text-[#0F5132]" />
                    Supporting Evidence Documents ({packEvidence.length})
                  </h4>

                  {activePackEditable && capabilities.can_upload_evidence && (
                    <Allow need="reports.view"><form
                      onSubmit={handleUploadEvidence}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            Document Type
                          </label>
                          <MazeSelect
                            value={evCode}
                            onChange={(e) => setEvCode(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          >
                            {(activePackRule
                              ? parseRuleEvidenceRequired(activePackRule)
                              : []
                            ).map((req) => (
                              <option key={req.code} value={req.code}>
                                {req.label}
                              </option>
                            ))}
                            <option value="SUPPORTING_DOC">Other Supporting Document</option>
                          </MazeSelect>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            Document Title *
                          </label>
                          <input
                            type="text"
                            required
                            value={evTitle}
                            onChange={(e) => setEvTitle(e.target.value)}
                            placeholder="e.g. 2026 County SBP Receipt"
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            Link to Checklist Item
                          </label>
                          <MazeSelect
                            value={evChecklistId}
                            onChange={(e) => setEvChecklistId(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                          >
                            <option value="">Pack-level document</option>
                            {packChecklist.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title.slice(0, 48)}
                              </option>
                            ))}
                          </MazeSelect>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            File (PDF / Image / Doc, max 5MB)
                          </label>
                          <input
                            type="file"
                            onChange={(e) => setEvFile(e.target.files?.[0] || null)}
                            className="w-full text-[11px]"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            Doc Issued Date
                          </label>
                          <input
                            type="date"
                            value={evIssuedDate}
                            onChange={(e) => setEvIssuedDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 mb-1">
                            Doc Expiry Date
                          </label>
                          <input
                            type="date"
                            value={evExpiryDate}
                            onChange={(e) => setEvExpiryDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <input
                          type="text"
                          value={evNotes}
                          onChange={(e) => setEvNotes(e.target.value)}
                          placeholder="Optional verification notes"
                          className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          className="px-3.5 py-1.5 rounded-lg bg-[#0F5132] text-white font-semibold hover:bg-[#0B3D25] disabled:opacity-50"
                        >
                          {busy ? 'Uploading...' : 'Upload Evidence'}
                        </button>
                      </div>
                    </form></Allow>
                  )}

                  {packEvidence.length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">
                      No evidence documents uploaded for {activePack.pack_code} yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {packEvidence.map((ev) => (
                        <div
                          key={ev.id}
                          className="py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{ev.title}</p>
                            <p className="text-[11px] text-slate-500 font-mono truncate">
                              {ev.evidence_code} · {ev.filename} ·{' '}
                              {Math.max(1, Math.round(ev.size_bytes / 1024))} KB
                              {ev.expiry_date ? ` · Exp ${ev.expiry_date}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDownloadEvidence(ev.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Download
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 p-6 text-xs text-slate-500 text-center">
                No compliance packs matched filter.
              </div>
            )}
          </div>
        </div>
      )}

      {/* REGULATORY RULES REGISTRY & UPDATE HISTORY */}
      {subTab === 'rules' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                  Effective-Dated Regulatory Rules Registry ({(data?.rules || []).length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  All seeded templates remain marked{' '}
                  <span className="font-mono font-semibold text-amber-800">NEEDS_VERIFICATION</span>{' '}
                  until confirmed by an authorized Owner, Manager, or Platform Admin.
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">Identifier</th>
                    <th className="px-3 py-2">Pack / Authority</th>
                    <th className="px-3 py-2">Jurisdiction &amp; Industry</th>
                    <th className="px-3 py-2">Effective / Expiry</th>
                    <th className="px-3 py-2">Ver / Cadence</th>
                    <th className="px-3 py-2">Fee</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.rules || []).map((rule) => (
                    <tr key={rule.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                        {rule.identifier}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-mono font-bold text-slate-800">{rule.pack_code}</span>
                        <p className="text-[11px] text-slate-500 truncate max-w-[200px]">
                          {rule.authority}
                        </p>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600">
                        <p>{rule.jurisdiction}</p>
                        <p className="text-slate-500">{rule.industry}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700">
                        {rule.effective_from} → {rule.expiry_date || 'Open'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        v{rule.version} {rule.is_active ? '(Active)' : '(Superseded)'}
                        <p className="text-slate-500">{rule.due_cadence}</p>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">
                        {fmtKesMinor(rule.fee_minor)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(
                            rule.verification_status
                          )}`}
                        >
                          {rule.verification_status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void openRuleInspector(rule)}
                          className="px-2.5 py-1 rounded-lg border border-slate-200 font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Inspect / History
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {selectedRule && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-sm font-bold text-slate-900">
                      {selectedRule.identifier} (v{selectedRule.version}) — {selectedRule.authority}
                    </h4>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(
                        selectedRule.verification_status
                      )}`}
                    >
                      {selectedRule.verification_status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">{selectedRule.title}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRule(null)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[11px]">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-bold text-slate-800 uppercase">Required Data Schema</p>
                  <pre className="whitespace-pre-wrap font-mono text-slate-600 overflow-x-auto">
                    {JSON.stringify(
                      safeJsonParse(selectedRule.required_data_json, []),
                      null,
                      2
                    )}
                  </pre>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-bold text-slate-800 uppercase">Validation Rule AST</p>
                  <pre className="whitespace-pre-wrap font-mono text-slate-600 overflow-x-auto">
                    {JSON.stringify(
                      safeJsonParse(selectedRule.validation_rule_json, {}),
                      null,
                      2
                    )}
                  </pre>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="font-bold text-slate-800 uppercase">Evidence Required</p>
                  <pre className="whitespace-pre-wrap font-mono text-slate-600 overflow-x-auto">
                    {JSON.stringify(
                      safeJsonParse(selectedRule.evidence_required_json, []),
                      null,
                      2
                    )}
                  </pre>
                </div>
              </div>

              {/* Verify / New Version Form */}
              {capabilities.can_verify_rules && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3 text-xs">
                  <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    Confirm Authority Rule Parameters or Issue New Effective-Dated Version
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">Due Cadence</label>
                      <MazeSelect
                        value={verifyCadence}
                        onChange={(e) => setVerifyCadence(e.target.value as ComplianceDueCadence)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white"
                      >
                        {CADENCE_OPTIONS.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </MazeSelect>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Due Day (1-31)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        value={verifyDueDay}
                        onChange={(e) => setVerifyDueDay(e.target.value)}
                        placeholder="Optional"
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Official Fee (KES)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={verifyFeeKes}
                        onChange={(e) => setVerifyFeeKes(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Effective From
                      </label>
                      <input
                        type="date"
                        value={verifyEffectiveFrom}
                        onChange={(e) => setVerifyEffectiveFrom(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">
                        Expiry Date
                      </label>
                      <input
                        type="date"
                        value={verifyExpiryDate}
                        onChange={(e) => setVerifyExpiryDate(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={newRuleTitle}
                      onChange={(e) => setNewRuleTitle(e.target.value)}
                      placeholder="Rule title (for new version)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={verifyNote}
                      onChange={(e) => setVerifyNote(e.target.value)}
                      placeholder="Verification note / Gazette or official portal citation"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Allow need="reports.view"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCreateRuleVersion()}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Save as New Rule Version
                    </button></Allow>
                    <Allow need="reports.view"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVerifyRule('NEEDS_VERIFICATION')}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Mark NEEDS_VERIFICATION
                    </button></Allow>
                    <Allow need="reports.view"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleVerifyRule('VERIFIED')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0F5132] text-white font-semibold hover:bg-[#0B3D25]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Confirm &amp; Mark VERIFIED
                    </button></Allow>
                  </div>
                </div>
              )}

              {/* Update History */}
              <div className="space-y-2">
                <h5 className="text-xs font-bold uppercase text-slate-700 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-slate-500" />
                  Rule Update History
                </h5>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {(ruleHistoryRows.length > 0
                    ? ruleHistoryRows.map((h) => ({
                        key: h.id,
                        version: h.version,
                        action: h.action,
                        actor: `${h.actor_name} (${h.actor_role})`,
                        at: h.created_at,
                        note: h.change_summary,
                      }))
                    : ruleInlineHistory.map((h, idx) => ({
                        key: `${h.at}_${idx}`,
                        version: h.version,
                        action: h.action,
                        actor: `${h.actor_name} (${h.actor_role})`,
                        at: h.at,
                        note: h.note,
                      }))
                  ).map((row) => (
                    <div
                      key={row.key}
                      className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-800">
                          v{row.version} · {row.action}
                        </span>
                        <span className="text-slate-600 ml-2">{row.note}</span>
                      </div>
                      <span className="font-mono text-slate-500 shrink-0">
                        {row.actor} · {row.at.slice(0, 19).replace('T', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
