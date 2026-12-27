import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PasswordInput } from '../ui/PasswordInput.tsx';
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  FileCheck2,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { documentIntelligenceApi } from '../../lib/documentIntelligenceApi.ts';
import type { StaffActorHeadersInput } from '../../lib/v2Fetch.ts';
import {
  defaultApprovalTargetForDocumentType,
  VISION_MODEL_CATALOG,
} from '../../shared/documentIntelligence/engine.ts';
import {
  DOC_INTEL_DOCUMENT_TYPES,
  type DocIntelApprovalTargetChoice,
  type DocIntelConfidenceStatRow,
  type DocIntelConfidenceSummary,
  type DocIntelDocumentType,
  type DocIntelDraftPayload,
  type DocIntelExtractedLineItem,
  type DocIntelExtractionRecord,
  type DocIntelFieldConfidence,
  type DocIntelFieldFeedbackRow,
  type DocIntelQuotaRuleRow,
  type DocIntelQuotaStatus,
  type DocIntelStatementLine,
  type VisionModelOption,
  type VisionProviderId,
} from '../../shared/documentIntelligence/types.ts';
import type { CoaAccount, ErpCurrencyCode } from '../../shared/types.ts';
import { CameraPhotoModal } from '../CameraPhotoModal.tsx';

interface DocumentIntelligenceConsoleProps {
  sessionToken: string;
  coa: CoaAccount[];
  staffHeaders?: StaffActorHeadersInput;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type ConsoleTab = 'review' | 'queue' | 'accuracy' | 'quota';

const DOC_TYPE_LABELS: Record<DocIntelDocumentType, string> = {
  supplier_invoice: 'Supplier Invoice',
  receipt: 'Receipt',
  delivery_note: 'Delivery Note',
  bank_statement: 'Bank Statement',
};

const TAX_CODE_OPTIONS = [
  { code: 'B', label: 'B — 16% VAT' },
  { code: 'E', label: 'E — 8% Reduced VAT' },
  { code: 'C', label: 'C — 0% Zero-Rated' },
  { code: 'A', label: 'A — Exempt' },
  { code: 'D', label: 'D — Non-VAT' },
];

const PAYMENT_METHODS = ['credit', 'mpesa', 'bank_transfer', 'cash', 'card'];
const CURRENCIES: ErpCurrencyCode[] = ['KES', 'USD', 'EUR', 'UGX', 'TZS'];

function fmtMinor(minor: number | null | undefined, currency = 'KES'): string {
  const val = Math.trunc(Number(minor || 0)) / 100;
  return `${currency} ${val.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function minorToInputStr(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  return (Math.trunc(Number(minor || 0)) / 100).toFixed(2);
}

function majorStrToMinor(val: string): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 100);
}

function pctFromBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return '—';
  return `${(Number(bps) / 100).toFixed(0)}%`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file bytes.'));
    reader.readAsDataURL(file);
  });
}

function ConfidenceBadge({
  conf,
}: {
  conf?: DocIntelFieldConfidence;
}) {
  if (!conf) return null;
  const pct = Math.round(conf.calibrated_confidence_bps / 100);
  const tone = conf.needs_attention
    ? 'bg-amber-50 text-amber-800 border-amber-300'
    : pct >= 85
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : 'bg-slate-100 text-slate-700 border-slate-200';

  return (
    <span
      title={conf.calibration_note}
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${tone}`}
    >
      {conf.needs_attention && <AlertTriangle className="w-2.5 h-2.5 shrink-0" />}
      <span>{pct}%</span>
      {conf.historical_samples > 0 && conf.historical_accuracy_bps !== null && (
        <span className="opacity-75">
          ({Math.round(conf.historical_accuracy_bps / 100)}%/{conf.historical_samples})
        </span>
      )}
    </span>
  );
}

export const DocumentIntelligenceConsole: React.FC<DocumentIntelligenceConsoleProps> = ({
  sessionToken,
  coa,
  staffHeaders,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [activeTab, setActiveTab] = useState<ConsoleTab>('review');
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [approving, setApproving] = useState(false);
  const [posting, setPosting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);

  // Config & Quota state
  const [models, setModels] = useState<readonly VisionModelOption[]>(VISION_MODEL_CATALOG);
  const [configuredProviders, setConfiguredProviders] = useState<Record<VisionProviderId, boolean>>({
    gemini: false,
    openai: false,
    anthropic: false,
    custom_openai_compatible: false,
  });
  const [quotaStatus, setQuotaStatus] = useState<DocIntelQuotaStatus | null>(null);
  const [quotaRules, setQuotaRules] = useState<DocIntelQuotaRuleRow[]>([]);
  const [confidenceStats, setConfidenceStats] = useState<DocIntelConfidenceStatRow[]>([]);
  const [recentFeedback, setRecentFeedback] = useState<DocIntelFieldFeedbackRow[]>([]);

  // Capture / Vision selection state
  const [documentType, setDocumentType] = useState<DocIntelDocumentType>('supplier_invoice');
  const [selectedModelKey, setSelectedModelKey] = useState<string>('gemini::gemini-2.5-flash');
  const [customModelName, setCustomModelName] = useState<string>('custom-vision');
  const [customEndpointUrl, setCustomEndpointUrl] = useState<string>('');
  const [userApiKey, setUserApiKey] = useState<string>('');
  const [forceRefresh, setForceRefresh] = useState<boolean>(false);

  // Local preview for immediate display + server extraction state
  const [localPreviewDataUrl, setLocalPreviewDataUrl] = useState<string | null>(null);
  const [localFilename, setLocalFilename] = useState<string | null>(null);
  const [localMimeType, setLocalMimeType] = useState<string>('image/jpeg');
  const [serverPreviewObjectUrl, setServerPreviewObjectUrl] = useState<string | null>(null);

  const [extractions, setExtractions] = useState<DocIntelExtractionRecord[]>([]);
  const [activeExtraction, setActiveExtraction] = useState<DocIntelExtractionRecord | null>(null);
  const [draftForm, setDraftForm] = useState<DocIntelDraftPayload | null>(null);
  const [approvalTarget, setApprovalTarget] = useState<DocIntelApprovalTargetChoice>('bill');
  const [rejectReason, setRejectReason] = useState<string>('');

  // Filters for history & accuracy
  const [queueStatusFilter, setQueueStatusFilter] = useState<string>('');
  const [accuracyDocTypeFilter, setAccuracyDocTypeFilter] = useState<string>('');

  // Editable quota rule form
  const [quotaLimitInput, setQuotaLimitInput] = useState<string>('25');
  const [quotaCacheLimitInput, setQuotaCacheLimitInput] = useState<string>('500');
  const [quotaMaxMbInput, setQuotaMaxMbInput] = useState<string>('4');
  const [quotaTtlDaysInput, setQuotaTtlDaysInput] = useState<string>('30');
  const [quotaEffectiveFrom, setQuotaEffectiveFrom] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [quotaNoteInput, setQuotaNoteInput] = useState<string>('');
  const [savingQuota, setSavingQuota] = useState<boolean>(false);

  const selectedModelOption = useMemo(() => {
    const [prov, mod] = selectedModelKey.split('::');
    return (
      models.find((m) => m.provider === prov && m.model === mod) ||
      models[0] ||
      VISION_MODEL_CATALOG[0]
    );
  }, [models, selectedModelKey]);

  const effectiveVisionModel =
    selectedModelOption.provider === 'custom_openai_compatible'
      ? customModelName.trim() || selectedModelOption.model
      : selectedModelOption.model;

  const postableCoa = useMemo(
    () => coa.filter((a) => Number(a.active ?? 1) !== 0),
    [coa]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfg, listRes, accRes] = await Promise.all([
        documentIntelligenceApi.getConfig(sessionToken, staffHeaders),
        documentIntelligenceApi.listExtractions(sessionToken, undefined, staffHeaders),
        documentIntelligenceApi.getAccuracy(sessionToken, undefined, staffHeaders),
      ]);
      if (cfg.models?.length) setModels(cfg.models);
      if (cfg.configured_providers) setConfiguredProviders(cfg.configured_providers);
      setQuotaStatus(cfg.quota_status);
      setQuotaRules(cfg.quota_rules || []);
      setExtractions(listRes.extractions || []);
      setConfidenceStats(accRes.stats || cfg.confidence_stats || []);
      setRecentFeedback(accRes.recent_feedback || []);

      if (cfg.quota_status) {
        setQuotaLimitInput(String(cfg.quota_status.daily_scan_limit));
        setQuotaCacheLimitInput(String(cfg.quota_status.daily_cache_hit_limit));
        setQuotaMaxMbInput(String(Math.max(1, Math.round(cfg.quota_status.max_file_bytes / 1_048_576))));
        setQuotaTtlDaysInput(String(cfg.quota_status.cache_ttl_days));
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to load Document Intelligence workspace.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [sessionToken, staffHeaders, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Clean up object URL when changing selected extraction
  useEffect(() => {
    let cancelled = false;
    setServerPreviewObjectUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });

    if (!activeExtraction?.id) return;
    // Fetch authenticated image preview so side-by-side preview works offline/without signed URL issues too
    void documentIntelligenceApi
      .fetchExtractionPreviewObjectUrl(sessionToken, activeExtraction.id, staffHeaders)
      .then((url) => {
        if (cancelled) {
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (url) setServerPreviewObjectUrl(url);
      })
      .catch(() => {
        // Fallback to signed image_url or localPreviewDataUrl
      });

    return () => {
      cancelled = true;
    };
  }, [activeExtraction?.id, sessionToken, staffHeaders]);

  const selectExtractionForReview = useCallback((record: DocIntelExtractionRecord) => {
    setActiveExtraction(record);
    setDraftForm(JSON.parse(JSON.stringify(record.edited_draft)) as DocIntelDraftPayload);
    setApprovalTarget(
      record.approval_target_type === 'SUPPLIER_INVOICE_DRAFT'
        ? 'bill'
        : record.approval_target_type === 'BUSINESS_EXPENSE_DRAFT'
          ? 'expense'
          : defaultApprovalTargetForDocumentType(record.document_type)
    );
    setLocalPreviewDataUrl(null);
    setLocalFilename(record.filename);
    setLocalMimeType(record.mime_type);
    setActiveTab('review');
  }, []);

  const handleUploadOrPhotoFile = useCallback(
    async (file: File) => {
      if (isReadOnlyRole) {
        onNotify('Read-only role cannot upload or extract documents.', 'err');
        return;
      }
      if (
        selectedModelOption.provider === 'custom_openai_compatible' &&
        !customEndpointUrl.trim()
      ) {
        onNotify('Enter your Custom OpenAI-compatible vision endpoint URL first.', 'err');
        return;
      }

      setExtracting(true);
      try {
        const dataUrl = await readFileAsDataUrl(file);
        setLocalPreviewDataUrl(dataUrl);
        setLocalFilename(file.name);
        setLocalMimeType(file.type || 'image/jpeg');

        const res = await documentIntelligenceApi.extractDocument(
          sessionToken,
          {
            document_type: documentType,
            vision_provider: selectedModelOption.provider,
            vision_model: effectiveVisionModel,
            data_url: dataUrl,
            mime_type: file.type || 'image/jpeg',
            filename: file.name,
            force_refresh: forceRefresh,
            custom_endpoint_url:
              selectedModelOption.provider === 'custom_openai_compatible'
                ? customEndpointUrl.trim()
                : undefined,
            user_api_key: userApiKey.trim() || undefined,
          },
          staffHeaders
        );

        setQuotaStatus(res.quota_status);
        setActiveExtraction(res.extraction);
        setDraftForm(JSON.parse(JSON.stringify(res.extraction.edited_draft)) as DocIntelDraftPayload);
        setApprovalTarget(defaultApprovalTargetForDocumentType(res.extraction.document_type));
        setExtractions((prev) => [
          res.extraction,
          ...prev.filter((item) => item.id !== res.extraction.id),
        ]);
        setActiveTab('review');

        onNotify(
          res.cache_hit
            ? 'Loaded cached extraction by file hash (no external vision quota consumed). Review & approve before posting.'
            : 'Document extracted into editable draft. Nothing has posted yet — review & approve when ready.',
          'ok'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Document extraction failed.', 'err');
      } finally {
        setExtracting(false);
      }
    },
    [
      isReadOnlyRole,
      selectedModelOption.provider,
      customEndpointUrl,
      sessionToken,
      documentType,
      effectiveVisionModel,
      forceRefresh,
      userApiKey,
      staffHeaders,
      onNotify,
    ]
  );

  const handleSaveDraft = useCallback(async () => {
    if (!activeExtraction || !draftForm || isReadOnlyRole) return;
    setSavingDraft(true);
    try {
      const res = await documentIntelligenceApi.updateDraft(
        sessionToken,
        activeExtraction.id,
        draftForm,
        staffHeaders
      );
      setActiveExtraction(res.extraction);
      setDraftForm(JSON.parse(JSON.stringify(res.extraction.edited_draft)) as DocIntelDraftPayload);
      setExtractions((prev) =>
        prev.map((item) => (item.id === res.extraction.id ? res.extraction : item))
      );
      onNotify('Editable draft saved. Nothing has posted to ledger yet.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save draft changes.', 'err');
    } finally {
      setSavingDraft(false);
    }
  }, [activeExtraction, draftForm, isReadOnlyRole, sessionToken, staffHeaders, onNotify]);

  const handleApproveDraft = useCallback(async () => {
    if (!activeExtraction || !draftForm || isReadOnlyRole) return;
    setApproving(true);
    try {
      const res = await documentIntelligenceApi.approveDraft(
        sessionToken,
        activeExtraction.id,
        {
          approval_target: approvalTarget,
          draft: draftForm,
        },
        staffHeaders
      );
      setActiveExtraction(res.extraction);
      setDraftForm(JSON.parse(JSON.stringify(res.extraction.edited_draft)) as DocIntelDraftPayload);
      setExtractions((prev) =>
        prev.map((item) => (item.id === res.extraction.id ? res.extraction : item))
      );
      await loadAll();
      const accSummary = res.field_accuracy_logged
        ? ` Logged ${res.field_accuracy_logged.exact_matches}/${res.field_accuracy_logged.total_fields} exact field matches.`
        : '';
      onNotify(
        `Created ${
          res.draft_record?.target_type === 'SUPPLIER_INVOICE_DRAFT'
            ? 'draft supplier bill'
            : 'unposted expense draft'
        } (${res.draft_record?.target_id}) with balanced proposed journal.${accSummary}`,
        'ok'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval failed.', 'err');
    } finally {
      setApproving(false);
    }
  }, [
    activeExtraction,
    draftForm,
    isReadOnlyRole,
    sessionToken,
    approvalTarget,
    staffHeaders,
    loadAll,
    onNotify,
  ]);

  const handlePostProposedJournal = useCallback(async () => {
    if (!activeExtraction || isReadOnlyRole) return;
    setPosting(true);
    try {
      const res = await documentIntelligenceApi.postProposedJournal(
        sessionToken,
        activeExtraction.id,
        staffHeaders
      );
      setActiveExtraction(res.extraction);
      setExtractions((prev) =>
        prev.map((item) => (item.id === res.extraction.id ? res.extraction : item))
      );
      onRefreshErp?.();
      onNotify(`Posted proposed journal ${res.journal_id} to general ledger.`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post proposed journal.', 'err');
    } finally {
      setPosting(false);
    }
  }, [activeExtraction, isReadOnlyRole, sessionToken, staffHeaders, onRefreshErp, onNotify]);

  const handleRejectExtraction = useCallback(async () => {
    if (!activeExtraction || isReadOnlyRole) return;
    setApproving(true);
    try {
      const res = await documentIntelligenceApi.rejectExtraction(
        sessionToken,
        activeExtraction.id,
        rejectReason.trim() || 'Rejected by reviewer',
        staffHeaders
      );
      setActiveExtraction(res.extraction);
      setExtractions((prev) =>
        prev.map((item) => (item.id === res.extraction.id ? res.extraction : item))
      );
      onNotify('Extraction rejected. No bill, expense, or journal was created.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to reject extraction.', 'err');
    } finally {
      setApproving(false);
    }
  }, [activeExtraction, isReadOnlyRole, sessionToken, rejectReason, staffHeaders, onNotify]);

  const handleSaveQuotaRule = useCallback(async () => {
    if (isReadOnlyRole) return;
    setSavingQuota(true);
    try {
      const scanLimit = Math.max(0, Math.trunc(Number(quotaLimitInput || 0)));
      const cacheLimit = Math.max(1, Math.trunc(Number(quotaCacheLimitInput || 500)));
      const maxBytes = Math.max(1, Math.trunc(Number(quotaMaxMbInput || 4))) * 1_048_576;
      const ttlDays = Math.max(1, Math.trunc(Number(quotaTtlDaysInput || 30)));
      await documentIntelligenceApi.upsertQuotaRule(
        sessionToken,
        {
          daily_scan_limit: scanLimit,
          daily_cache_hit_limit: cacheLimit,
          max_file_bytes: maxBytes,
          cache_ttl_days: ttlDays,
          effective_from: quotaEffectiveFrom,
          verification_status: 'VERIFIED',
          note: quotaNoteInput.trim() || 'Verified daily document intelligence quota rule',
        },
        staffHeaders
      );
      await loadAll();
      onNotify('Daily document scan quota rule saved and verified.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update quota rule.', 'err');
    } finally {
      setSavingQuota(false);
    }
  }, [
    isReadOnlyRole,
    quotaLimitInput,
    quotaCacheLimitInput,
    quotaMaxMbInput,
    quotaTtlDaysInput,
    quotaEffectiveFrom,
    quotaNoteInput,
    sessionToken,
    staffHeaders,
    loadAll,
    onNotify,
  ]);

  const updateLineItem = (index: number, patch: Partial<DocIntelExtractedLineItem>) => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLines = prev.line_items.map((ln, idx) =>
        idx === index ? { ...ln, ...patch } : ln
      );
      return { ...prev, line_items: nextLines };
    });
  };

  const addLineItem = () => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLine: DocIntelExtractedLineItem = {
        line_no: prev.line_items.length + 1,
        description: '',
        sku_code: null,
        qty: 1,
        unit_cost_minor: 0,
        tax_ty_cd: prev.tax_ty_cd || 'B',
        tax_inclusive: prev.tax_inclusive,
        account_code: prev.default_account_code || '1300',
        line_total_minor: 0,
      };
      return { ...prev, line_items: [...prev.line_items, nextLine] };
    });
  };

  const removeLineItem = (index: number) => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLines = prev.line_items
        .filter((_, idx) => idx !== index)
        .map((ln, idx) => ({ ...ln, line_no: idx + 1 }));
      return { ...prev, line_items: nextLines };
    });
  };

  const updateStatementLine = (index: number, patch: Partial<DocIntelStatementLine>) => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLines = prev.statement_lines.map((ln, idx) =>
        idx === index ? { ...ln, ...patch } : ln
      );
      return { ...prev, statement_lines: nextLines };
    });
  };

  const addStatementLine = () => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLine: DocIntelStatementLine = {
        line_no: prev.statement_lines.length + 1,
        tx_date: prev.document_date,
        reference: `STMT-${prev.statement_lines.length + 1}`,
        description: '',
        debit_minor: 0,
        credit_minor: 0,
        suggested_account_code: prev.default_account_code || '5270',
      };
      return { ...prev, statement_lines: [...prev.statement_lines, nextLine] };
    });
  };

  const removeStatementLine = (index: number) => {
    setDraftForm((prev) => {
      if (!prev) return prev;
      const nextLines = prev.statement_lines
        .filter((_, idx) => idx !== index)
        .map((ln, idx) => ({ ...ln, line_no: idx + 1 }));
      return { ...prev, statement_lines: nextLines };
    });
  };

  const previewUrl =
    localPreviewDataUrl || serverPreviewObjectUrl || activeExtraction?.image_url || null;
  const previewMime = activeExtraction?.mime_type || localMimeType;
  const isPdfPreview = previewMime === 'application/pdf';
  const confidenceSummary: DocIntelConfidenceSummary | undefined =
    activeExtraction?.confidence_summary;
  const fieldConf = confidenceSummary?.fields || {};
  const isEditableDraft = activeExtraction?.status === 'EXTRACTED' && !isReadOnlyRole;

  const filteredExtractions = useMemo(() => {
    return extractions.filter((item) => {
      if (queueStatusFilter && item.status !== queueStatusFilter) return false;
      return true;
    });
  }, [extractions, queueStatusFilter]);

  const filteredStats = useMemo(() => {
    return confidenceStats.filter((st) => {
      if (accuracyDocTypeFilter && st.document_type !== accuracyDocTypeFilter) return false;
      return true;
    });
  }, [confidenceStats, accuracyDocTypeFilter]);

  const providerConfigured = configuredProviders[selectedModelOption.provider];

  return (
    <div className="space-y-5">
      {/* Header & Daily Quota Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#0F5132]" />
              <h3 className="text-base font-bold text-slate-900">
                Document Intelligence &amp; Vision OCR Review
              </h3>
            </div>
            <p className="text-xs text-slate-600 max-w-3xl">
              Photograph or upload a supplier invoice, receipt, delivery note, or bank statement.
              Extractions run through the Worker vision proxy with SHA-256 file-hash caching and
              daily quota guardrails. Nothing posts to GL or AP until you approve the side-by-side draft.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {quotaStatus && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-700">Daily Vision Quota</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {quotaStatus.provider_calls_used}/{quotaStatus.daily_scan_limit} live
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {quotaStatus.cache_hits_used} cache hits · max{' '}
                  {Math.round(quotaStatus.max_file_bytes / 1_048_576)} MB ·{' '}
                  <span
                    className={
                      quotaStatus.rule_verification_status === 'NEEDS_VERIFICATION'
                        ? 'text-amber-700 font-semibold'
                        : 'text-emerald-700 font-semibold'
                    }
                  >
                    {quotaStatus.rule_verification_status || 'VERIFIED'}
                  </span>
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          {(
            [
              { id: 'review', label: 'Capture & Side-by-Side Review', icon: FileCheck2 },
              { id: 'queue', label: `Document Queue (${extractions.length})`, icon: Layers },
              { id: 'accuracy', label: `Accuracy & Confidence (${confidenceStats.length})`, icon: BarChart3 },
              { id: 'quota', label: 'Daily Quota Rules', icon: SlidersHorizontal },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* TAB 1: CAPTURE & SIDE-BY-SIDE REVIEW */}
      {activeTab === 'review' && (
        <div className="space-y-5">
          {/* Upload & Model Selector Card */}
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Document Type
                </label>
                <MazeSelect
                  value={documentType}
                  onChange={(e) => setDocumentType(e.target.value as DocIntelDocumentType)}
                  disabled={extracting || isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {DOC_INTEL_DOCUMENT_TYPES.map((dt) => (
                    <option key={dt} value={dt}>
                      {DOC_TYPE_LABELS[dt]}
                    </option>
                  ))}
                </MazeSelect>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Vision Model (Worker Proxy)
                </label>
                <MazeSelect
                  value={selectedModelKey}
                  onChange={(e) => setSelectedModelKey(e.target.value)}
                  disabled={extracting || isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {models.map((opt) => (
                    <option key={`${opt.provider}::${opt.model}`} value={`${opt.provider}::${opt.model}`}>
                      {opt.label} ({configuredProviders[opt.provider] ? 'Proxy Ready' : 'BYOK / Key Needed'})
                    </option>
                  ))}
                </MazeSelect>
                <p className="text-[11px] text-slate-500 mt-1">{selectedModelOption.description}</p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Optional Session Vision Key (BYOK)
                </label>
                <PasswordInput
                  value={userApiKey}
                  onChange={(e) => setUserApiKey(e.target.value)}
                  placeholder={
                    providerConfigured
                      ? `Optional override (${selectedModelOption.env_key_hint} configured)`
                      : `Enter ${selectedModelOption.env_key_hint} for session`
                  }
                  disabled={extracting || isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Sent only in request header to proxy; never saved on server.
                </p>
              </div>

              <div className="flex flex-col justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer mt-1">
                  <input
                    type="checkbox"
                    checked={forceRefresh}
                    onChange={(e) => setForceRefresh(e.target.checked)}
                    disabled={extracting || isReadOnlyRole}
                    className="rounded border-slate-300"
                  />
                  <span>Bypass file-hash cache (re-scan)</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={extracting || isReadOnlyRole}
                    onClick={() => setCameraOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {extracting ? 'Extracting...' : 'Photo Document'}
                  </button>

                  <label
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer ${
                      extracting || isReadOnlyRole ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Image / PDF</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      disabled={extracting || isReadOnlyRole}
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void handleUploadOrPhotoFile(file);
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            {selectedModelOption.provider === 'custom_openai_compatible' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Custom OpenAI-Compatible Endpoint URL (HTTPS)
                  </label>
                  <input
                    type="url"
                    value={customEndpointUrl}
                    onChange={(e) => setCustomEndpointUrl(e.target.value)}
                    placeholder="https://api.example.com/v1/chat/completions"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Custom Vision Model ID
                  </label>
                  <input
                    type="text"
                    value={customModelName}
                    onChange={(e) => setCustomModelName(e.target.value)}
                    placeholder="e.g. qwen2.5-vl-72b-instruct"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
            )}
          </section>

          {/* Side-by-Side Document Image & Editable Draft */}
          {activeExtraction && draftForm ? (
            <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              {/* LEFT: ORIGINAL IMAGE / PDF PREVIEW */}
              <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 xl:sticky xl:top-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-slate-900 truncate">
                      Original Document
                    </h4>
                    <p className="text-[11px] text-slate-500 truncate">
                      {activeExtraction.filename || localFilename || activeExtraction.id} ·{' '}
                      {Math.max(1, Math.round(activeExtraction.file_size / 1024))} KB
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border ${
                        activeExtraction.cache_hit
                          ? 'bg-sky-50 text-sky-800 border-sky-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {activeExtraction.cache_hit ? 'HASH CACHE HIT' : 'VISION PROXY'}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold border border-slate-200 bg-slate-50 text-slate-700">
                      {activeExtraction.status}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-950/95 min-h-[380px] max-h-[680px] overflow-auto flex items-center justify-center p-2">
                  {previewUrl ? (
                    isPdfPreview ? (
                      <iframe
                        src={previewUrl}
                        title="Original uploaded PDF document"
                        className="w-full h-[560px] rounded bg-white"
                      />
                    ) : (
                      <img
                        src={previewUrl}
                        alt="Original uploaded document for review"
                        className="max-w-full h-auto object-contain rounded"
                      />
                    )
                  ) : (
                    <div className="text-center text-slate-400 text-xs p-6 space-y-2">
                      <FileText className="w-8 h-8 mx-auto opacity-70" />
                      <p>Document image preview unavailable.</p>
                    </div>
                  )}
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-600 space-y-1">
                  <div className="flex justify-between gap-2">
                    <span>Model</span>
                    <span className="font-mono text-slate-900">
                      {activeExtraction.vision_provider}/{activeExtraction.vision_model}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>SHA-256 Hash</span>
                    <span className="font-mono text-slate-900">
                      {activeExtraction.file_hash.slice(0, 16)}...
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span>Overall Confidence (Calibrated / Raw)</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {pctFromBps(confidenceSummary?.overall_calibrated_bps)} /{' '}
                      {pctFromBps(confidenceSummary?.overall_raw_bps)}
                    </span>
                  </div>
                </div>
              </div>

              {/* RIGHT: EDITABLE DRAFT & APPROVAL WORKFLOW */}
              <div className="xl:col-span-7 space-y-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
                  {/* Status Banner */}
                  {activeExtraction.status === 'EXTRACTED' && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <div>
                        <span className="font-semibold">
                          Nothing has posted to your ledger, AP bills, or expenses yet.
                        </span>{' '}
                        Verify highlighted fields against the original image on the left, adjust any
                        mismatches (your corrections improve confidence reporting), and approve to
                        create a draft + proposed journal.
                      </div>
                    </div>
                  )}

                  {/* Header Fields Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          {draftForm.document_type === 'bank_statement'
                            ? 'Bank / Institution'
                            : 'Supplier / Merchant Name'}
                        </label>
                        <ConfidenceBadge conf={fieldConf.supplier_name} />
                      </div>
                      <input
                        type="text"
                        value={draftForm.supplier_name}
                        disabled={!isEditableDraft}
                        onChange={(e) =>
                          setDraftForm((p) => (p ? { ...p, supplier_name: e.target.value } : p))
                        }
                        className={`w-full rounded-lg border px-3 py-2 text-xs ${
                          fieldConf.supplier_name?.needs_attention
                            ? 'border-amber-400 bg-amber-50/40'
                            : 'border-slate-300 bg-white'
                        }`}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Supplier KRA PIN
                        </label>
                        <ConfidenceBadge conf={fieldConf.supplier_kra_pin} />
                      </div>
                      <input
                        type="text"
                        value={draftForm.supplier_kra_pin || ''}
                        disabled={!isEditableDraft}
                        placeholder="e.g. P051234567A"
                        onChange={(e) =>
                          setDraftForm((p) =>
                            p ? { ...p, supplier_kra_pin: e.target.value || null } : p
                          )
                        }
                        className={`w-full rounded-lg border px-3 py-2 text-xs font-mono ${
                          fieldConf.supplier_kra_pin?.needs_attention
                            ? 'border-amber-400 bg-amber-50/40'
                            : 'border-slate-300 bg-white'
                        }`}
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Document Number
                        </label>
                        <ConfidenceBadge conf={fieldConf.document_no} />
                      </div>
                      <input
                        type="text"
                        value={draftForm.document_no}
                        disabled={!isEditableDraft}
                        onChange={(e) =>
                          setDraftForm((p) => (p ? { ...p, document_no: e.target.value } : p))
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">Date</label>
                          <ConfidenceBadge conf={fieldConf.document_date} />
                        </div>
                        <input
                          type="date"
                          value={draftForm.document_date}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) => (p ? { ...p, document_date: e.target.value } : p))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            {draftForm.document_type === 'bank_statement' ? 'End Date' : 'Due Date'}
                          </label>
                          <ConfidenceBadge conf={fieldConf.due_date} />
                        </div>
                        <input
                          type="date"
                          value={draftForm.due_date || ''}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) => (p ? { ...p, due_date: e.target.value || null } : p))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">Currency</label>
                          <ConfidenceBadge conf={fieldConf.currency} />
                        </div>
                        <MazeSelect
                          value={draftForm.currency}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) =>
                              p ? { ...p, currency: e.target.value as ErpCurrencyCode } : p
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                        >
                          {CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </MazeSelect>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">Tax Code</label>
                          <ConfidenceBadge conf={fieldConf.tax_ty_cd} />
                        </div>
                        <MazeSelect
                          value={draftForm.tax_ty_cd}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) => (p ? { ...p, tax_ty_cd: e.target.value } : p))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                        >
                          {TAX_CODE_OPTIONS.map((t) => (
                            <option key={t.code} value={t.code}>
                              {t.label}
                            </option>
                          ))}
                        </MazeSelect>
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">Method</label>
                          <ConfidenceBadge conf={fieldConf.payment_method} />
                        </div>
                        <MazeSelect
                          value={draftForm.payment_method}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) => (p ? { ...p, payment_method: e.target.value } : p))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                        >
                          {PAYMENT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </MazeSelect>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Debit Account (Expense/Asset)
                        </label>
                        {postableCoa.length > 0 ? (
                          <MazeSelect
                            value={draftForm.default_account_code}
                            disabled={!isEditableDraft}
                            onChange={(e) =>
                              setDraftForm((p) =>
                                p ? { ...p, default_account_code: e.target.value } : p
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                          >
                            {postableCoa.map((a) => (
                              <option key={a.account_code} value={a.account_code}>
                                {a.account_code} · {a.name}
                              </option>
                            ))}
                          </MazeSelect>
                        ) : (
                          <input
                            type="text"
                            value={draftForm.default_account_code}
                            disabled={!isEditableDraft}
                            onChange={(e) =>
                              setDraftForm((p) =>
                                p ? { ...p, default_account_code: e.target.value } : p
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                          Credit Account (AP / Bank / Cash)
                        </label>
                        {postableCoa.length > 0 ? (
                          <MazeSelect
                            value={draftForm.counterpart_account_code}
                            disabled={!isEditableDraft}
                            onChange={(e) =>
                              setDraftForm((p) =>
                                p ? { ...p, counterpart_account_code: e.target.value } : p
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                          >
                            {postableCoa.map((a) => (
                              <option key={a.account_code} value={a.account_code}>
                                {a.account_code} · {a.name}
                              </option>
                            ))}
                          </MazeSelect>
                        ) : (
                          <input
                            type="text"
                            value={draftForm.counterpart_account_code}
                            disabled={!isEditableDraft}
                            onChange={(e) =>
                              setDraftForm((p) =>
                                p ? { ...p, counterpart_account_code: e.target.value } : p
                              )
                            }
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Totals & Bank Balances */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Subtotal ({draftForm.currency})
                        </label>
                        <ConfidenceBadge conf={fieldConf.subtotal_minor} />
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={minorToInputStr(draftForm.subtotal_minor)}
                        disabled={!isEditableDraft || draftForm.line_items.length > 0}
                        onChange={(e) =>
                          setDraftForm((p) =>
                            p ? { ...p, subtotal_minor: majorStrToMinor(e.target.value) } : p
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Tax / VAT ({draftForm.currency})
                        </label>
                        <ConfidenceBadge conf={fieldConf.tax_minor} />
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={minorToInputStr(draftForm.tax_minor)}
                        disabled={!isEditableDraft || draftForm.line_items.length > 0}
                        onChange={(e) =>
                          setDraftForm((p) =>
                            p ? { ...p, tax_minor: majorStrToMinor(e.target.value) } : p
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums disabled:bg-slate-50"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="text-[11px] font-semibold text-slate-700">
                          Total ({draftForm.currency})
                        </label>
                        <ConfidenceBadge conf={fieldConf.total_minor} />
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={minorToInputStr(draftForm.total_minor)}
                        disabled={!isEditableDraft || draftForm.line_items.length > 0}
                        onChange={(e) =>
                          setDraftForm((p) =>
                            p ? { ...p, total_minor: majorStrToMinor(e.target.value) } : p
                          )
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono font-bold tabular-nums disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                  {draftForm.line_items.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Header subtotal, VAT, and total automatically recalculate from line items on
                      save/approval.
                    </p>
                  )}

                  {draftForm.document_type === 'bank_statement' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Account Hint
                          </label>
                          <ConfidenceBadge conf={fieldConf.bank_account_hint} />
                        </div>
                        <input
                          type="text"
                          value={draftForm.bank_account_hint || ''}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) =>
                              p ? { ...p, bank_account_hint: e.target.value || null } : p
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Opening Balance
                          </label>
                          <ConfidenceBadge conf={fieldConf.opening_balance_minor} />
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          value={minorToInputStr(draftForm.opening_balance_minor)}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) =>
                              p
                                ? {
                                    ...p,
                                    opening_balance_minor: e.target.value
                                      ? majorStrToMinor(e.target.value)
                                      : null,
                                  }
                                : p
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <label className="text-[11px] font-semibold text-slate-700">
                            Closing Balance
                          </label>
                          <ConfidenceBadge conf={fieldConf.closing_balance_minor} />
                        </div>
                        <input
                          type="number"
                          step="0.01"
                          value={minorToInputStr(draftForm.closing_balance_minor)}
                          disabled={!isEditableDraft}
                          onChange={(e) =>
                            setDraftForm((p) =>
                              p
                                ? {
                                    ...p,
                                    closing_balance_minor: e.target.value
                                      ? majorStrToMinor(e.target.value)
                                      : null,
                                  }
                                : p
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  )}

                  {/* Line Items Table (for Invoices, Receipts, Delivery Notes) */}
                  {draftForm.document_type !== 'bank_statement' ? (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h5 className="text-xs font-bold text-slate-900">
                            Extracted Line Items ({draftForm.line_items.length})
                          </h5>
                          <ConfidenceBadge conf={fieldConf.line_items_count} />
                        </div>
                        {isEditableDraft && (
                          <button
                            type="button"
                            onClick={addLineItem}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Line
                          </button>
                        )}
                      </div>

                      {draftForm.line_items.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-lg">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 text-slate-600">
                              <tr>
                                <th className="text-left px-2.5 py-2 font-semibold">Description</th>
                                <th className="text-right px-2 py-2 font-semibold w-16">Qty</th>
                                <th className="text-right px-2 py-2 font-semibold w-28">
                                  Unit ({draftForm.currency})
                                </th>
                                <th className="text-left px-2 py-2 font-semibold w-20">Tax</th>
                                <th className="text-left px-2 py-2 font-semibold w-24">Acct</th>
                                {isEditableDraft && <th className="w-8" />}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {draftForm.line_items.map((ln, idx) => (
                                <tr key={`${ln.line_no}_${idx}`}>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="text"
                                      value={ln.description}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateLineItem(idx, { description: e.target.value })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0.01"
                                      value={ln.qty}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateLineItem(idx, {
                                          qty: Math.max(0.01, Number(e.target.value) || 1),
                                        })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-right font-mono tabular-nums"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={minorToInputStr(ln.unit_cost_minor)}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateLineItem(idx, {
                                          unit_cost_minor: majorStrToMinor(e.target.value),
                                        })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-right font-mono tabular-nums"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <MazeSelect
                                      value={ln.tax_ty_cd}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateLineItem(idx, { tax_ty_cd: e.target.value })
                                      }
                                      className="w-full rounded border border-slate-200 bg-white px-1.5 py-1 text-xs"
                                    >
                                      {TAX_CODE_OPTIONS.map((t) => (
                                        <option key={t.code} value={t.code}>
                                          {t.code}
                                        </option>
                                      ))}
                                    </MazeSelect>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="text"
                                      value={ln.account_code}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateLineItem(idx, { account_code: e.target.value })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono"
                                    />
                                  </td>
                                  {isEditableDraft && (
                                    <td className="px-1.5 py-1.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() => removeLineItem(idx)}
                                        aria-label="Remove line"
                                        className="p-1 text-slate-400 hover:text-red-600"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* Bank Statement Lines Table */
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h5 className="text-xs font-bold text-slate-900">
                            Statement Transactions ({draftForm.statement_lines.length})
                          </h5>
                          <ConfidenceBadge conf={fieldConf.statement_lines_count} />
                        </div>
                        {isEditableDraft && (
                          <button
                            type="button"
                            onClick={addStatementLine}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Transaction
                          </button>
                        )}
                      </div>

                      {draftForm.statement_lines.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-lg">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 text-slate-600">
                              <tr>
                                <th className="text-left px-2 py-2 font-semibold w-28">Date</th>
                                <th className="text-left px-2 py-2 font-semibold">Description</th>
                                <th className="text-right px-2 py-2 font-semibold w-24">Debit</th>
                                <th className="text-right px-2 py-2 font-semibold w-24">Credit</th>
                                <th className="text-left px-2 py-2 font-semibold w-20">Acct</th>
                                {isEditableDraft && <th className="w-8" />}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {draftForm.statement_lines.map((ln, idx) => (
                                <tr key={`${ln.line_no}_${idx}`}>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="date"
                                      value={ln.tx_date}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateStatementLine(idx, { tx_date: e.target.value })
                                      }
                                      className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs font-mono"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="text"
                                      value={ln.description}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateStatementLine(idx, { description: e.target.value })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={minorToInputStr(ln.debit_minor)}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateStatementLine(idx, {
                                          debit_minor: majorStrToMinor(e.target.value),
                                        })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-right font-mono tabular-nums"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={minorToInputStr(ln.credit_minor)}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateStatementLine(idx, {
                                          credit_minor: majorStrToMinor(e.target.value),
                                        })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-right font-mono tabular-nums"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="text"
                                      value={ln.suggested_account_code}
                                      disabled={!isEditableDraft}
                                      onChange={(e) =>
                                        updateStatementLine(idx, {
                                          suggested_account_code: e.target.value,
                                        })
                                      }
                                      className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono"
                                    />
                                  </td>
                                  {isEditableDraft && (
                                    <td className="px-1.5 py-1.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() => removeStatementLine(idx)}
                                        aria-label="Remove statement line"
                                        className="p-1 text-slate-400 hover:text-red-600"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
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

                  {/* Action Footer for Unapproved Draft */}
                  {isEditableDraft && (
                    <div className="pt-3 border-t border-slate-200 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-slate-700">Create on Approval:</span>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="radio"
                              name="approval_target"
                              checked={approvalTarget === 'bill'}
                              onChange={() => setApprovalTarget('bill')}
                            />
                            <span>Draft Supplier Bill</span>
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer">
                            <input
                              type="radio"
                              name="approval_target"
                              checked={approvalTarget === 'expense'}
                              onChange={() => setApprovalTarget('expense')}
                            />
                            <span>Unposted Expense Draft</span>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <Allow need="purchases.create"><button
                            type="button"
                            disabled={savingDraft || approving}
                            onClick={() => void handleSaveDraft()}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 disabled:opacity-50"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {savingDraft ? 'Saving...' : 'Save Draft'}
                          </button></Allow>

                          <Allow need="purchases.approve"><button
                            type="button"
                            disabled={approving || savingDraft}
                            onClick={() => void handleApproveDraft()}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {approving
                              ? 'Approving...'
                              : 'Approve -> Create Draft & Propose Journal'}
                          </button></Allow>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="Optional rejection reason (e.g. blurry or duplicate document)"
                          className="flex-1 min-w-[200px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                        />
                        <Allow need="purchases.create"><button
                          type="button"
                          disabled={approving || savingDraft}
                          onClick={() => void handleRejectExtraction()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Reject
                        </button></Allow>
                      </div>
                    </div>
                  )}
                </div>

                {/* Proposed Balanced Journal & Draft Record Output */}
                {activeExtraction.proposed_journal && (
                  <div className="rounded-xl border border-emerald-200 bg-white p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h5 className="text-sm font-bold text-slate-900">
                          Proposed Balanced Journal &amp; Draft Target
                        </h5>
                        <p className="text-xs text-slate-600">
                          Target:{' '}
                          <span className="font-mono font-semibold text-slate-900">
                            {activeExtraction.approval_target_type} ({activeExtraction.approved_target_id})
                          </span>
                          {' · '}
                          {activeExtraction.status === 'POSTED'
                            ? `Posted Journal: ${activeExtraction.posted_journal_id}`
                            : 'Draft created (unposted in GL until you click Post Proposed Journal)'}
                        </p>
                      </div>

                      {activeExtraction.status === 'APPROVED' && !isReadOnlyRole && (
                        <Allow need="ledger.post"><button
                          type="button"
                          disabled={posting}
                          onClick={() => void handlePostProposedJournal()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {posting ? 'Posting...' : 'Post Proposed Journal to GL'}
                        </button></Allow>
                      )}
                    </div>

                    <div className="overflow-x-auto border border-slate-200 rounded-lg">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="text-left px-3 py-2 font-semibold">Account</th>
                            <th className="text-left px-3 py-2 font-semibold">Memo</th>
                            <th className="text-right px-3 py-2 font-semibold">Debit (KES)</th>
                            <th className="text-right px-3 py-2 font-semibold">Credit (KES)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeExtraction.proposed_journal.posting_input.lines.map((ln, idx) => (
                            <tr key={`${ln.account_code}_${idx}`}>
                              <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                                {ln.account_code}
                              </td>
                              <td className="px-3 py-2 text-slate-700">{ln.line_memo || '—'}</td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                                {ln.debit_minor ? fmtMinor(ln.debit_minor, 'KES') : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                                {ln.credit_minor ? fmtMinor(ln.credit_minor, 'KES') : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold">
                          <tr>
                            <td colSpan={2} className="px-3 py-2 text-slate-700">
                              Balanced Total (Dr === Cr)
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                              {fmtMinor(activeExtraction.proposed_journal.total_debit_minor, 'KES')}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                              {fmtMinor(activeExtraction.proposed_journal.total_credit_minor, 'KES')}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-2">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <h4 className="text-sm font-bold text-slate-900">No Document Loaded for Review</h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Take a photo or upload a supplier invoice, receipt, delivery note, or bank statement
                above, or select an existing scan from the Document Queue tab.
              </p>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: DOCUMENT QUEUE */}
      {activeTab === 'queue' && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4 className="text-sm font-bold text-slate-900">Scanned Documents</h4>
            <MazeSelect
              value={queueStatusFilter}
              onChange={(e) => setQueueStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="EXTRACTED">EXTRACTED (Pending Review)</option>
              <option value="APPROVED">APPROVED (Draft Created)</option>
              <option value="POSTED">POSTED (In GL)</option>
              <option value="REJECTED">REJECTED</option>
            </MazeSelect>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Document</th>
                  <th className="text-left px-3 py-2 font-semibold">Supplier / Bank</th>
                  <th className="text-left px-3 py-2 font-semibold">Model</th>
                  <th className="text-right px-3 py-2 font-semibold">Total</th>
                  <th className="text-right px-3 py-2 font-semibold">Calibrated Conf</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredExtractions.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                      No document scans match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredExtractions.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">
                          {DOC_TYPE_LABELS[item.document_type]}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {item.edited_draft.document_no} · {item.edited_draft.document_date}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-800">{item.edited_draft.supplier_name}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                        {item.vision_model}
                        {item.cache_hit ? ' (cache)' : ''}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {fmtMinor(item.edited_draft.total_minor, item.edited_draft.currency)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                        {pctFromBps(item.confidence_summary.overall_calibrated_bps)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px]">
                          {item.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => selectExtractionForReview(item)}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800"
                        >
                          Open Side-by-Side
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: PER-FIELD ACCURACY & CALIBRATED CONFIDENCE */}
      {activeTab === 'accuracy' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Per-Field Extraction Accuracy &amp; Calibration Rollups
                </h4>
                <p className="text-xs text-slate-500">
                  Every approval diffs extracted values against approved values to calibrate future
                  field confidence and flag error-prone fields.
                </p>
              </div>
              <MazeSelect
                value={accuracyDocTypeFilter}
                onChange={(e) => setAccuracyDocTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="">All Document Types</option>
                {DOC_INTEL_DOCUMENT_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {DOC_TYPE_LABELS[dt]}
                  </option>
                ))}
              </MazeSelect>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Doc Type</th>
                    <th className="text-left px-3 py-2 font-semibold">Model</th>
                    <th className="text-left px-3 py-2 font-semibold">Field</th>
                    <th className="text-right px-3 py-2 font-semibold">Reviews</th>
                    <th className="text-right px-3 py-2 font-semibold">Exact</th>
                    <th className="text-right px-3 py-2 font-semibold">Corrected</th>
                    <th className="text-right px-3 py-2 font-semibold">Historical Accuracy</th>
                    <th className="text-right px-3 py-2 font-semibold">Avg Model Prior</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStats.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                        Approve at least one extracted document to start tracking per-field accuracy.
                      </td>
                    </tr>
                  ) : (
                    filteredStats.map((st) => {
                      const avgPrior =
                        st.sample_count > 0
                          ? Math.round(st.sum_raw_confidence_bps / st.sample_count)
                          : 0;
                      return (
                        <tr key={`${st.document_type}_${st.vision_model}_${st.field_name}`}>
                          <td className="px-3 py-2">{DOC_TYPE_LABELS[st.document_type]}</td>
                          <td className="px-3 py-2 font-mono text-[11px]">{st.vision_model}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                            {st.field_name}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {st.sample_count}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                            {st.exact_match_count}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                            {st.correction_count}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-bold">
                            {pctFromBps(st.last_accuracy_bps)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                            {pctFromBps(avgPrior)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Recent Field Diff Feedback Log</h4>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="text-left px-3 py-2 font-semibold">Field</th>
                    <th className="text-left px-3 py-2 font-semibold">Extracted</th>
                    <th className="text-left px-3 py-2 font-semibold">Approved</th>
                    <th className="text-left px-3 py-2 font-semibold">Result</th>
                    <th className="text-right px-3 py-2 font-semibold">Calibrated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentFeedback.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        No field feedback entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    recentFeedback.map((fb) => (
                      <tr key={fb.id}>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                          {fb.field_name}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {fb.extracted_value || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-900">
                          {fb.approved_value || '—'}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                              fb.was_corrected
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {fb.was_corrected ? 'Corrected' : 'Exact Match'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {pctFromBps(fb.calibrated_confidence_bps)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: EFFECTIVE-DATED QUOTA RULES */}
      {activeTab === 'quota' && (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-slate-900">
              Effective-Dated Daily Vision Quota Rules
            </h4>
            <p className="text-xs text-slate-500">
              Platform seed defaults are marked NEEDS_VERIFICATION until you save a verified daily
              limit rule for your business. Cached file-hash lookups never consume live provider scan
              quota.
            </p>
          </div>

          {!isReadOnlyRole && (
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Daily Live Scans
                </label>
                <input
                  type="number"
                  min="0"
                  value={quotaLimitInput}
                  onChange={(e) => setQuotaLimitInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Daily Cache Hits
                </label>
                <input
                  type="number"
                  min="1"
                  value={quotaCacheLimitInput}
                  onChange={(e) => setQuotaCacheLimitInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Max File (MB)
                </label>
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={quotaMaxMbInput}
                  onChange={(e) => setQuotaMaxMbInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Cache TTL (Days)
                </label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={quotaTtlDaysInput}
                  onChange={(e) => setQuotaTtlDaysInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Effective From
                </label>
                <input
                  type="date"
                  value={quotaEffectiveFrom}
                  onChange={(e) => setQuotaEffectiveFrom(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                />
              </div>
              <div className="flex items-end">
                <Allow need="purchases.approve"><button
                  type="button"
                  disabled={savingQuota}
                  onClick={() => void handleSaveQuotaRule()}
                  className="w-full px-3 py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] text-white text-xs font-bold disabled:opacity-50"
                >
                  {savingQuota ? 'Saving...' : 'Save Verified Rule'}
                </button></Allow>
              </div>
              <div className="sm:col-span-3 lg:col-span-6">
                <input
                  type="text"
                  value={quotaNoteInput}
                  onChange={(e) => setQuotaNoteInput(e.target.value)}
                  placeholder="Optional rule verification note"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </div>
            </div>
          )}

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Scope</th>
                  <th className="text-right px-3 py-2 font-semibold">Daily Scans</th>
                  <th className="text-right px-3 py-2 font-semibold">Cache Limit</th>
                  <th className="text-right px-3 py-2 font-semibold">Max MB</th>
                  <th className="text-left px-3 py-2 font-semibold">Effective From</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotaRules.map((rule) => (
                  <tr key={rule.id}>
                    <td className="px-3 py-2 font-mono text-[11px]">
                      {rule.business_id === '*' ? `tier:${rule.tier_id}` : `biz:${rule.business_id}`}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {rule.daily_scan_limit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {rule.daily_cache_hit_limit}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {Math.round(rule.max_file_bytes / 1_048_576)} MB
                    </td>
                    <td className="px-3 py-2 font-mono">{rule.effective_from}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          rule.verification_status === 'NEEDS_VERIFICATION'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {rule.verification_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Camera Modal */}
      <CameraPhotoModal
        open={cameraOpen}
        title={`Photograph ${DOC_TYPE_LABELS[documentType]}`}
        subtitle="Capture a clear, well-lit photo of the document to extract fields into an editable draft."
        onClose={() => setCameraOpen(false)}
        onCapture={handleUploadOrPhotoFile}
      />
    </div>
  );
};
