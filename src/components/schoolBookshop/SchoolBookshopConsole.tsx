import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  GraduationCap,
  Landmark,
  Layers,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Upload,
} from 'lucide-react';
import {
  schoolBookshopApi,
  type SchoolBookshopBootstrapResponse,
} from '../../lib/schoolBookshopApi.ts';
import {
  computeConsignmentBatchMetrics,
  computeSchoolOrderTotals,
  kesToMinorInt,
  minorIntToKes,
  parseIsbnImportFile,
  resolveEffectiveBookshopPolicy,
} from '../../shared/schoolBookshop/engine.ts';
import type {
  AcademicLevel,
  BookshopPaymentMethod,
  BookshopPolicyRuleRecord,
  CourseCatalogueRecord,
  EditionObsolescenceStatus,
  IsbnCatalogueRecord,
  IsbnImportParseResult,
  SchoolOrderRecord,
  StationeryCategory,
  TermDemandMarker,
} from '../../shared/schoolBookshop/types.ts';

export type SchoolBookshopSubTab =
  | 'isbn_catalogue'
  | 'course_catalogues'
  | 'stationery_stock'
  | 'consignment'
  | 'school_orders'
  | 'term_obsolescence';

interface SchoolBookshopConsoleProps {
  sessionToken: string;
  businessUid: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: SchoolBookshopSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const ACADEMIC_LEVEL_LABELS: Record<AcademicLevel, string> = {
  ECDE_PP1_PP2: 'ECDE (PP1 – PP2)',
  LOWER_PRIMARY_G1_G3: 'Lower Primary (Gr 1–3)',
  UPPER_PRIMARY_G4_G6: 'Upper Primary (Gr 4–6)',
  JUNIOR_SCHOOL_G7_G9: 'Junior School (Gr 7–9)',
  SENIOR_SCHOOL_G10_G12: 'Senior School (Gr 10–12)',
  KCSE_SECONDARY: 'KCSE Secondary (F1–F4)',
  TERTIARY_COLLEGE: 'Tertiary / TVET',
  GENERAL_REFERENCE: 'General & Reference',
};

const TERM_LABELS: Record<TermDemandMarker, string> = {
  TERM_1: 'Term 1 Peak',
  TERM_2: 'Term 2 Peak',
  TERM_3: 'Term 3 Peak',
  ALL_YEAR: 'All-Year',
  NONE: 'Off-Peak / Hold',
};

const STATIONERY_CATEGORY_LABELS: Record<StationeryCategory, string> = {
  EXERCISE_BOOKS: 'Exercise Books & Ruled Pads',
  WRITING_INSTRUMENTS: 'Pens, Pencils & Markers',
  GEOMETRY_MATH: 'Calculators & Geometry Sets',
  LAB_ART: 'Lab Coats, Charts & Art Kits',
  BAGS_LUNCHBOXES: 'Backpacks & Lunchboxes',
  OFFICE_PAPER: 'Reams, Files & Chalk/Board',
  OTHER: 'Other School Supplies',
};

function fmtKes(minor: number): string {
  const v = minorIntToKes(minor);
  return `KES ${v.toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export const SchoolBookshopConsole: React.FC<SchoolBookshopConsoleProps> = ({
  sessionToken,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<SchoolBookshopSubTab>(
    () => initialSubTab || 'isbn_catalogue'
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<SchoolBookshopBootstrapResponse | null>(null);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadBootstrap = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await schoolBookshopApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load bookshop workspace.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const policies = data?.policies || [];

  const effTextTaxBps = useMemo(() => {
    const r = resolveEffectiveBookshopPolicy(policies, {
      branch_id: 'main',
      rule_key: 'TEXTBOOK_TAX_RATE_BPS',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 0;
  }, [policies, todayIso]);

  const effStatTaxBps = useMemo(() => {
    const r = resolveEffectiveBookshopPolicy(policies, {
      branch_id: 'main',
      rule_key: 'STATIONERY_TAX_RATE_BPS',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 1600;
  }, [policies, todayIso]);

  const effConsFeeBps = useMemo(() => {
    const r = resolveEffectiveBookshopPolicy(policies, {
      branch_id: 'main',
      rule_key: 'CONSIGNMENT_DEFAULT_FEE_BPS',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 2000;
  }, [policies, todayIso]);

  const effMinDepBps = useMemo(() => {
    const r = resolveEffectiveBookshopPolicy(policies, {
      branch_id: 'main',
      rule_key: 'SCHOOL_ORDER_MIN_DEPOSIT_BPS',
      as_of_date: todayIso,
    });
    return r ? r.value_int : 4000;
  }, [policies, todayIso]);

  // =========================================================================
  // 1. ISBN IMPORT FILE & CATALOGUE STATE
  // =========================================================================
  const [isbnSearch, setIsbnSearch] = useState('');
  const [filterLevel, setFilterLevel] = useState<string>('ALL');
  const [filterTerm, setFilterTerm] = useState<string>('ALL');
  const [filterObs, setFilterObs] = useState<string>('ALL');
  const [importFilename, setImportFilename] = useState('');
  const [importDefaultTerm, setImportDefaultTerm] = useState<TermDemandMarker>('TERM_1');
  const [importParsed, setImportParsed] = useState<IsbnImportParseResult | null>(null);
  const [importNotes, setImportNotes] = useState('');

  // Inline ISBN edit modal/drawer state
  const [editingIsbn, setEditingIsbn] = useState<IsbnCatalogueRecord | null>(null);
  const [editTermMarker, setEditTermMarker] = useState<TermDemandMarker>('TERM_1');
  const [editMultX, setEditMultX] = useState('1.5');
  const [editObsStatus, setEditObsStatus] = useState<EditionObsolescenceStatus>('CURRENT');
  const [editReplacementIsbn, setEditReplacementIsbn] = useState('');
  const [editObsReason, setEditObsReason] = useState('');
  const [editStockQty, setEditStockQty] = useState('0');
  const [editSellKes, setEditSellKes] = useState('0');

  const openEditIsbn = (book: IsbnCatalogueRecord) => {
    setEditingIsbn(book);
    setEditTermMarker(book.term_demand_marker);
    setEditMultX((book.term_demand_multiplier_bps / 10_000).toFixed(2));
    setEditObsStatus(book.obsolescence_status);
    setEditReplacementIsbn(book.superseded_by_isbn || '');
    setEditObsReason(book.obsolescence_reason || '');
    setEditStockQty(String(book.stock_qty));
    setEditSellKes(String(minorIntToKes(book.sell_price_minor)));
  };

  const handleIsbnFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseIsbnImportFile({
        filename: file.name,
        content: text,
        default_term_marker: importDefaultTerm,
      });
      setImportFilename(file.name);
      setImportParsed(parsed);
      onNotify(
        `Parsed ${parsed.valid_rows.length} valid ISBN rows from ${file.name} (${parsed.errors.length} skipped).`,
        parsed.valid_rows.length > 0 ? 'ok' : 'err'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to parse ISBN import file.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadHeaderTemplate = () => {
    const headers = [
      'isbn_13',
      'isbn_10',
      'title',
      'publisher',
      'author',
      'edition',
      'publication_year',
      'academic_level',
      'cbc_grade',
      'subject',
      'curriculum',
      'unit_cost_kes',
      'sell_price_kes',
      'stock_qty',
      'reorder_level',
      'is_consignment',
      'term_demand_marker',
      'term_multiplier',
      'obsolescence_status',
      'superseded_by_isbn',
    ].join(',');
    const blob = new Blob([`${headers}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'maze_isbn_import_template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCommitImportBatch = async () => {
    if (!importParsed || importParsed.valid_rows.length === 0) return;
    setSaving(true);
    try {
      const res = await schoolBookshopApi.importIsbnBatch(sessionToken, {
        filename: importFilename || 'isbn_import.csv',
        file_format: importParsed.file_format,
        total_rows: importParsed.total_rows,
        skipped_rows: importParsed.errors.length,
        notes: importNotes.trim() || undefined,
        rows: importParsed.valid_rows.slice(0, 500),
      });
      onNotify(`Imported ${res.imported_count} ISBN catalogue entries from ${res.batch.filename}.`, 'ok');
      setImportParsed(null);
      setImportFilename('');
      setImportNotes('');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to import ISBN batch.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIsbnEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIsbn) return;
    setSaving(true);
    try {
      await schoolBookshopApi.updateIsbnEntry(sessionToken, {
        id: editingIsbn.id,
        term_demand_marker: editTermMarker,
        term_demand_multiplier_bps: Math.round(Math.max(0.5, Number(editMultX || 1)) * 10_000),
        obsolescence_status: editObsStatus,
        superseded_by_isbn: editReplacementIsbn.trim() || null,
        obsolescence_reason: editObsReason.trim() || null,
        stock_qty: Math.max(0, Number(editStockQty || 0)),
        sell_price_minor: kesToMinorInt(Number(editSellKes || 0)),
      });
      onNotify(`Updated ISBN ${editingIsbn.isbn_13}.`, 'ok');
      setEditingIsbn(null);
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update ISBN entry.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleObsolescenceWritedown = async (book: IsbnCatalogueRecord) => {
    if (book.is_consignment || book.stock_qty <= 0) return;
    setSaving(true);
    try {
      const res = await schoolBookshopApi.writedownObsoleteIsbn(sessionToken, book.id, {
        reason: book.obsolescence_reason || 'Edition obsolete / superseded write-off',
      });
      onNotify(
        `Posted GL write-down (${res.journal_id}) for ${fmtKes(res.writedown_minor)} on ${book.isbn_13}.`,
        'ok'
      );
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to write down obsolete stock.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const filteredIsbns = useMemo(() => {
    const q = isbnSearch.trim().toLowerCase();
    return (data?.isbn_catalogue || []).filter((b) => {
      if (filterLevel !== 'ALL' && b.academic_level !== filterLevel) return false;
      if (filterTerm !== 'ALL' && b.term_demand_marker !== filterTerm) return false;
      if (filterObs !== 'ALL' && b.obsolescence_status !== filterObs) return false;
      if (!q) return true;
      return (
        b.isbn_13.toLowerCase().includes(q) ||
        (b.isbn_10 || '').toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.publisher.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.cbc_grade.toLowerCase().includes(q) ||
        b.subject.toLowerCase().includes(q)
      );
    });
  }, [data?.isbn_catalogue, filterLevel, filterObs, filterTerm, isbnSearch]);

  // =========================================================================
  // 2. COURSE / CLASS CATALOGUES STATE
  // =========================================================================
  const [catTitle, setCatTitle] = useState('');
  const [catSchoolName, setCatSchoolName] = useState('');
  const [catLevel, setCatLevel] = useState<AcademicLevel>('UPPER_PRIMARY_G4_G6');
  const [catClass, setCatClass] = useState('Grade 5');
  const [catTerm, setCatTerm] = useState('Term 1');
  const [catYear, setCatYear] = useState(String(new Date().getFullYear()));
  const [catHeadcount, setCatHeadcount] = useState('40');
  const [catItems, setCatItems] = useState<
    Array<{
      item_kind: 'ISBN_BOOK' | 'STATIONERY';
      isbn_entry_id?: string | null;
      stationery_item_id?: string | null;
      item_label: string;
      isbn_13?: string | null;
      subject?: string | null;
      qty_per_student: number;
      is_mandatory: boolean;
      unit_price_minor: number;
    }>
  >([]);
  const [pickBookId, setPickBookId] = useState('');
  const [pickStatId, setPickStatId] = useState('');

  const addBookToCourse = () => {
    const b = (data?.isbn_catalogue || []).find((x) => x.id === pickBookId);
    if (!b) return;
    if (b.obsolescence_status !== 'CURRENT') {
      onNotify(
        `Warning: ${b.title} (${b.edition}) is marked ${b.obsolescence_status}${b.superseded_by_isbn ? ` -> replaced by ${b.superseded_by_isbn}` : ''}.`,
        'err'
      );
    }
    setCatItems((prev) => [
      ...prev,
      {
        item_kind: 'ISBN_BOOK',
        isbn_entry_id: b.id,
        stationery_item_id: null,
        item_label: `${b.title} (${b.edition})`,
        isbn_13: b.isbn_13,
        subject: b.subject,
        qty_per_student: 1,
        is_mandatory: true,
        unit_price_minor: b.sell_price_minor,
      },
    ]);
  };

  const addStationeryToCourse = () => {
    const s = (data?.stationery_items || []).find((x) => x.id === pickStatId);
    if (!s) return;
    setCatItems((prev) => [
      ...prev,
      {
        item_kind: 'STATIONERY',
        isbn_entry_id: null,
        stationery_item_id: s.id,
        item_label: s.name,
        isbn_13: null,
        subject: s.category,
        qty_per_student: 1,
        is_mandatory: true,
        unit_price_minor: s.sell_price_minor,
      },
    ]);
  };

  const handleSaveCourseCatalogue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catTitle.trim() || !catClass.trim()) return;
    setSaving(true);
    try {
      await schoolBookshopApi.saveCourseCatalogue(sessionToken, {
        title: catTitle.trim(),
        school_name: catSchoolName.trim() || undefined,
        academic_level: catLevel,
        class_or_course_name: catClass.trim(),
        term_label: catTerm.trim() || 'Term 1',
        academic_year: catYear.trim() || String(new Date().getFullYear()),
        student_headcount_est: Math.max(1, Math.round(Number(catHeadcount || 30))),
        items: catItems,
      });
      onNotify(`Saved course/class catalogue "${catTitle.trim()}".`, 'ok');
      setCatTitle('');
      setCatItems([]);
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save course catalogue.', 'err');
    } finally {
      setSaving(false);
    }
  };

  // =========================================================================
  // 3. STATIONERY STOCK STATE
  // =========================================================================
  const [stName, setStName] = useState('');
  const [stCategory, setStCategory] = useState<StationeryCategory>('EXERCISE_BOOKS');
  const [stBrand, setStBrand] = useState('');
  const [stUnit, setStUnit] = useState('dozen');
  const [stPackSize, setStPackSize] = useState('12');
  const [stQty, setStQty] = useState('25');
  const [stReorder, setStReorder] = useState('10');
  const [stCostKes, setStCostKes] = useState('420');
  const [stSellKes, setStSellKes] = useState('600');
  const [stTerm, setStTerm] = useState<TermDemandMarker>('TERM_1');
  const [stTaxCat, setStTaxCat] = useState<'STANDARD' | 'EXEMPT'>('STANDARD');

  const handleSaveStationery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stName.trim()) return;
    setSaving(true);
    try {
      await schoolBookshopApi.saveStationeryItem(sessionToken, {
        name: stName.trim(),
        category: stCategory,
        brand: stBrand.trim() || undefined,
        unit: stUnit.trim() || 'piece',
        pack_size: Math.max(1, Math.round(Number(stPackSize || 1))),
        stock_qty: Math.max(0, Number(stQty || 0)),
        reorder_level: Math.max(0, Number(stReorder || 10)),
        unit_cost_minor: kesToMinorInt(Number(stCostKes || 0)),
        sell_price_minor: kesToMinorInt(Number(stSellKes || 0)),
        term_demand_marker: stTerm,
        tax_category: stTaxCat,
      });
      onNotify(`Saved stationery SKU "${stName.trim()}".`, 'ok');
      setStName('');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save stationery item.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustStationery = async (id: string, delta: number) => {
    setSaving(true);
    try {
      await schoolBookshopApi.adjustStationeryStock(sessionToken, id, { delta_qty: delta });
      onNotify(`Adjusted stationery stock by ${delta > 0 ? `+${delta}` : delta}.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to adjust stock.', 'err');
    } finally {
      setSaving(false);
    }
  };

  // =========================================================================
  // 4. CONSIGNMENT STOCK & PUBLISHER SETTLEMENTS STATE
  // =========================================================================
  const [consBookId, setConsBookId] = useState('');
  const [consPublisher, setConsPublisher] = useState('');
  const [consIsbn, setConsIsbn] = useState('');
  const [consTitle, setConsTitle] = useState('');
  const [consQty, setConsQty] = useState('40');
  const [consRetailKes, setConsRetailKes] = useState('650');
  const [consCommissionPct, setConsCommissionPct] = useState(() => String(effConsFeeBps / 100));
  const [consDeadline, setConsDeadline] = useState('');

  useEffect(() => {
    setConsCommissionPct(String(effConsFeeBps / 100));
  }, [effConsFeeBps]);

  const handleSelectConsignmentBook = (bookId: string) => {
    setConsBookId(bookId);
    const b = (data?.isbn_catalogue || []).find((x) => x.id === bookId);
    if (b) {
      setConsPublisher(b.publisher);
      setConsIsbn(b.isbn_13);
      setConsTitle(b.title);
      if (b.sell_price_minor > 0) setConsRetailKes(String(minorIntToKes(b.sell_price_minor)));
    }
  };

  const handleReceiveConsignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consPublisher.trim() || !consIsbn.trim() || !consTitle.trim()) return;
    setSaving(true);
    try {
      await schoolBookshopApi.createConsignmentBatch(sessionToken, {
        isbn_entry_id: consBookId || undefined,
        publisher_name: consPublisher.trim(),
        isbn_13: consIsbn.trim(),
        book_title: consTitle.trim(),
        qty_received: Math.max(1, Math.round(Number(consQty || 1))),
        retail_unit_price_minor: kesToMinorInt(Number(consRetailKes || 0)),
        commission_bps: Math.round(Math.max(0, Number(consCommissionPct || 20)) * 100),
        return_deadline_date: consDeadline || undefined,
      });
      onNotify(`Received consignment batch for ${consTitle.trim()}.`, 'ok');
      setConsBookId('');
      setConsIsbn('');
      setConsTitle('');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to receive consignment batch.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const [settleBatchId, setSettleBatchId] = useState('');
  const [settlePayMethod, setSettlePayMethod] = useState<BookshopPaymentMethod>('bank');
  const [settleRef, setSettleRef] = useState('');

  const handleConsignmentEvent = async (batchId: string, eventType: 'SALE' | 'RETURN', qty: number) => {
    setSaving(true);
    try {
      const res = await schoolBookshopApi.recordConsignmentEvent(sessionToken, batchId, {
        event_type: eventType,
        qty,
        payment_method: 'mpesa',
      });
      onNotify(
        eventType === 'SALE'
          ? `Recorded ${qty} consignment sales${res.journal_id ? ` (GL ${res.journal_id})` : ''}.`
          : `Recorded ${qty} returned copies to publisher.`,
        'ok'
      );
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Consignment action failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSettlePublisher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleBatchId) return;
    setSaving(true);
    try {
      const res = await schoolBookshopApi.settleConsignmentBatch(sessionToken, {
        batch_id: settleBatchId,
        payment_method: settlePayMethod,
        payment_reference: settleRef.trim() || undefined,
      });
      onNotify(
        `Settled ${res.settlement.publisher_name} (${fmtKes(res.settlement.gross_publisher_amount_minor)}) · GL ${res.settlement.journal_id || 'posted'}.`,
        'ok'
      );
      setSettleBatchId('');
      setSettleRef('');
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post publisher settlement.', 'err');
    } finally {
      setSaving(false);
    }
  };

  // =========================================================================
  // 5. BULK SCHOOL ORDERS & QUOTATIONS STATE
  // =========================================================================
  const [ordSchoolName, setOrdSchoolName] = useState('');
  const [ordContact, setOrdContact] = useState('');
  const [ordPhone, setOrdPhone] = useState('');
  const [ordKraPin, setOrdKraPin] = useState('');
  const [ordTerm, setOrdTerm] = useState('Term 1');
  const [ordYear, setOrdYear] = useState(String(new Date().getFullYear()));
  const [ordCatalogueId, setOrdCatalogueId] = useState('');
  const [ordDiscountKes, setOrdDiscountKes] = useState('0');
  const [ordDepositKes, setOrdDepositKes] = useState('0');
  const [ordPayMethod, setOrdPayMethod] = useState<BookshopPaymentMethod>('bank');
  const [ordLines, setOrdLines] = useState<
    Array<{
      item_kind: 'ISBN_BOOK' | 'STATIONERY';
      isbn_entry_id?: string;
      stationery_item_id?: string;
      isbn_13?: string;
      description: string;
      qty_ordered: number;
      unit_price_minor: number;
      unit_cost_minor: number;
      tax_exempt?: boolean;
      is_consignment?: boolean;
    }>
  >([]);
  const [ordPickBookId, setOrdPickBookId] = useState('');
  const [ordPickStatId, setOrdPickStatId] = useState('');
  const [ordPickQty, setOrdPickQty] = useState('30');

  const liveOrderTotals = useMemo(() => {
    return computeSchoolOrderTotals({
      lines: ordLines,
      discount_minor: kesToMinorInt(Number(ordDiscountKes || 0)),
      textbook_tax_rate_bps: effTextTaxBps,
      stationery_tax_rate_bps: effStatTaxBps,
    });
  }, [effStatTaxBps, effTextTaxBps, ordDiscountKes, ordLines]);

  const loadCourseIntoQuote = (course: CourseCatalogueRecord) => {
    setOrdCatalogueId(course.id);
    if (course.school_name) setOrdSchoolName(course.school_name);
    setOrdTerm(course.term_label);
    setOrdYear(course.academic_year);
    const headcount = Math.max(1, course.student_headcount_est || 30);
    const isbnById = new Map((data?.isbn_catalogue || []).map((b) => [b.id, b]));
    const statById = new Map((data?.stationery_items || []).map((s) => [s.id, s]));

    const nextLines = (course.items || []).map((it) => {
      const book = it.isbn_entry_id ? isbnById.get(it.isbn_entry_id) : undefined;
      const stat = it.stationery_item_id ? statById.get(it.stationery_item_id) : undefined;
      return {
        item_kind: it.item_kind,
        isbn_entry_id: it.isbn_entry_id || undefined,
        stationery_item_id: it.stationery_item_id || undefined,
        isbn_13: it.isbn_13 || book?.isbn_13 || undefined,
        description: it.item_label,
        qty_ordered: Math.ceil(headcount * it.qty_per_student),
        unit_price_minor: it.unit_price_minor || book?.sell_price_minor || stat?.sell_price_minor || 0,
        unit_cost_minor: book?.unit_cost_minor || stat?.unit_cost_minor || 0,
        tax_exempt: it.item_kind === 'STATIONERY' ? stat?.tax_category === 'EXEMPT' : undefined,
        is_consignment: book?.is_consignment || false,
      };
    });
    setOrdLines(nextLines);
    setSubTab('school_orders');
    onNotify(`Loaded ${nextLines.length} items from ${course.title} (${headcount} learners) into quote builder.`, 'ok');
  };

  const addOrderLineBook = () => {
    const b = (data?.isbn_catalogue || []).find((x) => x.id === ordPickBookId);
    if (!b) return;
    if (b.obsolescence_status !== 'CURRENT') {
      onNotify(`Notice: ${b.title} is flagged ${b.obsolescence_status}. Verify edition before quoting.`, 'err');
    }
    setOrdLines((prev) => [
      ...prev,
      {
        item_kind: 'ISBN_BOOK',
        isbn_entry_id: b.id,
        isbn_13: b.isbn_13,
        description: `${b.title} (${b.edition})`,
        qty_ordered: Math.max(1, Number(ordPickQty || 1)),
        unit_price_minor: b.sell_price_minor,
        unit_cost_minor: b.unit_cost_minor,
        is_consignment: b.is_consignment,
      },
    ]);
  };

  const addOrderLineStationery = () => {
    const s = (data?.stationery_items || []).find((x) => x.id === ordPickStatId);
    if (!s) return;
    setOrdLines((prev) => [
      ...prev,
      {
        item_kind: 'STATIONERY',
        stationery_item_id: s.id,
        description: s.name,
        qty_ordered: Math.max(1, Number(ordPickQty || 1)),
        unit_price_minor: s.sell_price_minor,
        unit_cost_minor: s.unit_cost_minor,
        tax_exempt: s.tax_category === 'EXEMPT',
      },
    ]);
  };

  const handleCreateSchoolOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ordSchoolName.trim() || ordLines.length === 0) return;
    setSaving(true);
    try {
      const res = await schoolBookshopApi.createSchoolOrder(sessionToken, {
        school_name: ordSchoolName.trim(),
        contact_person: ordContact.trim() || undefined,
        contact_phone: ordPhone.trim() || undefined,
        school_kra_pin: ordKraPin.trim().toUpperCase() || undefined,
        catalogue_id: ordCatalogueId || undefined,
        academic_term: ordTerm,
        academic_year: ordYear,
        discount_minor: kesToMinorInt(Number(ordDiscountKes || 0)),
        deposit_paid_minor: kesToMinorInt(Number(ordDepositKes || 0)),
        payment_method: ordPayMethod,
        lines: ordLines,
      });
      onNotify(`Created bulk school quote ${res.order.order_no} (${fmtKes(res.order.quoted_total_minor)}).`, 'ok');
      setOrdSchoolName('');
      setOrdLines([]);
      setOrdDiscountKes('0');
      setOrdDepositKes('0');
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create school order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCollectSchoolDeposit = async (order: SchoolOrderRecord) => {
    const suggestedMinor = Math.min(
      order.balance_due_minor,
      Math.max(100, Math.round((order.quoted_total_minor * effMinDepBps) / 10_000))
    );
    setSaving(true);
    try {
      const res = await schoolBookshopApi.addSchoolOrderDeposit(sessionToken, order.id, {
        deposit_minor: suggestedMinor,
        payment_method: order.payment_method || 'bank',
      });
      onNotify(`Recorded deposit of ${fmtKes(suggestedMinor)} (GL ${res.journal_id}).`, 'ok');
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record school deposit.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleFulfillSchoolOrder = async (order: SchoolOrderRecord, method: BookshopPaymentMethod) => {
    setSaving(true);
    try {
      const res = await schoolBookshopApi.fulfillSchoolOrder(sessionToken, order.id, {
        final_payment_method: method,
      });
      onNotify(`Fulfilled ${order.order_no} and posted GL ${res.fulfillment_journal_id}.`, 'ok');
      await loadBootstrap();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to fulfill school order.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadQuoteTxt = (order: SchoolOrderRecord) => {
    const linesText = (order.lines || [])
      .map(
        (l, idx) =>
          `${idx + 1}. ${l.description}${l.isbn_13 ? ` [ISBN ${l.isbn_13}]` : ''} — Qty ${l.qty_ordered} x ${fmtKes(l.unit_price_minor)} = ${fmtKes(l.line_total_minor)}`
      )
      .join('\n');
    const doc = [
      `SCHOOL BULK SUPPLY QUOTATION: ${order.order_no}`,
      `Institution: ${order.school_name}`,
      `Term: ${order.academic_term} ${order.academic_year}`,
      `Quote Date: ${order.quote_date}`,
      `Status: ${order.status}`,
      '',
      'ITEMS:',
      linesText,
      '',
      `Subtotal: ${fmtKes(order.subtotal_minor)}`,
      `Discount: -${fmtKes(order.discount_minor)}`,
      `Tax: ${fmtKes(order.tax_minor)}`,
      `TOTAL: ${fmtKes(order.quoted_total_minor)}`,
      `Deposit Paid: ${fmtKes(order.deposit_paid_minor)}`,
      `Balance Due: ${fmtKes(order.balance_due_minor)}`,
    ].join('\n');
    const blob = new Blob([doc], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${order.order_no}_${order.school_name.replace(/[^a-z0-9]+/gi, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // =========================================================================
  // 6. POLICY VERIFICATION HANDLER
  // =========================================================================
  const handleVerifyPolicy = async (rule: BookshopPolicyRuleRecord, nextVal?: number) => {
    setSaving(true);
    try {
      await schoolBookshopApi.savePolicy(sessionToken, {
        id: rule.id,
        branch_id: rule.branch_id,
        rule_key: rule.rule_key,
        value_int: nextVal !== undefined ? nextVal : rule.value_int,
        unit: rule.unit,
        effective_from: rule.effective_from,
        effective_to: rule.effective_to,
        verification_status: 'VERIFIED',
        notes: rule.notes || undefined,
      });
      onNotify(`Verified policy rule ${rule.rule_key}.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to verify rule.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const report = data?.report;

  const tabs: Array<{ id: SchoolBookshopSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'isbn_catalogue', label: 'ISBN Import & Catalogue', icon: BookOpen },
    { id: 'course_catalogues', label: 'Class & CBC Lists', icon: GraduationCap },
    { id: 'stationery_stock', label: 'Stationery Stock', icon: Package },
    { id: 'consignment', label: 'Consignment & Publishers', icon: Truck },
    { id: 'school_orders', label: 'Bulk School Quotes', icon: ClipboardCheck },
    { id: 'term_obsolescence', label: 'Terms, Obsolescence & Rules', icon: Calendar },
  ];

  return (
    <div className="space-y-4">
      {/* Header Strip */}
      <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-base font-bold text-[#0F172A] flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-[#1D4ED8]" />
              <span>School &amp; Bookshop ERP Console</span>
            </h2>
            <p className="text-xs text-[#64748B]">
              ISBN import-file cataloguing, CBC class booklists, stationery stock, publisher consignment settlements, bulk school quotes &amp; term/edition controls.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBootstrap()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* KPI Bar (tabular numerals, single elevation) */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="rounded-[6px] border border-[#E2E8F0] p-3">
            <p className="text-[11px] text-[#64748B]">ISBN Catalogue</p>
            <p className="text-base font-mono font-bold text-[#0F172A] mt-0.5 tabular-nums">
              {report?.isbn_summary.total_titles ?? 0} titles
            </p>
            <p className="text-[11px] text-[#64748B] tabular-nums">
              {report?.isbn_summary.total_copies_on_hand ?? 0} copies on hand
            </p>
          </div>
          <div className="rounded-[6px] border border-[#E2E8F0] p-3">
            <p className="text-[11px] text-[#64748B]">Stationery Stock</p>
            <p className="text-base font-mono font-bold text-[#0F172A] mt-0.5 tabular-nums">
              {report?.stationery_summary.total_items ?? 0} SKUs
            </p>
            <p className="text-[11px] text-[#64748B] tabular-nums">
              {fmtKes(report?.stationery_summary.inventory_value_minor ?? 0)} cost
            </p>
          </div>
          <div className="rounded-[6px] border border-[#E2E8F0] p-3">
            <p className="text-[11px] text-[#64748B]">Consignment Payable</p>
            <p className="text-base font-mono font-bold text-[#0F172A] mt-0.5 tabular-nums">
              {fmtKes(report?.consignment_summary.publisher_payable_due_minor ?? 0)}
            </p>
            <p className="text-[11px] text-[#64748B] tabular-nums">
              {report?.consignment_summary.units_sold_unsettled ?? 0} sold unsettled
            </p>
          </div>
          <div className="rounded-[6px] border border-[#E2E8F0] p-3">
            <p className="text-[11px] text-[#64748B]">Bulk School Pipeline</p>
            <p className="text-base font-mono font-bold text-[#0F5132] mt-0.5 tabular-nums">
              {fmtKes(report?.school_orders_summary.open_pipeline_minor ?? 0)}
            </p>
            <p className="text-[11px] text-[#64748B] tabular-nums">
              {(report?.school_orders_summary.open_quotations_count ?? 0) + (report?.school_orders_summary.confirmed_or_partial_count ?? 0)} active orders
            </p>
          </div>
          <div className="rounded-[6px] border border-[#E2E8F0] p-3">
            <p className="text-[11px] text-[#64748B]">Obsolescence Exposure</p>
            <p className="text-base font-mono font-bold text-[#B45309] mt-0.5 tabular-nums">
              {(report?.isbn_summary.obsolete_titles ?? 0) + (report?.isbn_summary.superseded_titles ?? 0)} editions
            </p>
            <p className="text-[11px] text-[#64748B] tabular-nums">
              {fmtKes(report?.isbn_summary.obsolete_stock_value_minor ?? 0)} at risk
            </p>
          </div>
        </div>

        {/* Sub-Tab Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5 border-t border-[#E2E8F0] pt-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[6px] text-xs font-semibold min-w-0 transition-colors ${
                  active
                    ? 'bg-[#0F5132] text-white'
                    : 'border border-[#E2E8F0] bg-[#FFFFFF] text-[#334155] hover:bg-[#F8FAFC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* ===================================================================== */}
      {/* TAB 1: ISBN IMPORT FILE & CATALOGUE                                   */}
      {/* ===================================================================== */}
      {subTab === 'isbn_catalogue' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0F172A]">
                    Import ISBN Catalogue File (.csv, .tsv, .json)
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Catalogue titles are loaded strictly from your verified publisher/bookshop ISBN import file. Required columns: <span className="font-mono">isbn_13</span> (or <span className="font-mono">isbn_10</span>), <span className="font-mono">title</span>, <span className="font-mono">publisher</span>, <span className="font-mono">author</span>, <span className="font-mono">edition</span>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadHeaderTemplate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    CSV Header Template
                  </button>
                  <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    Select ISBN Import File
                    <input
                      type="file"
                      accept=".csv,.tsv,.json,text/csv,text/tab-separated-values,application/json"
                      onChange={handleIsbnFileSelect}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Default Term Demand Marker</span>
                  <MazeSelect
                    value={importDefaultTerm}
                    onChange={(e) => setImportDefaultTerm(e.target.value as TermDemandMarker)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] bg-white"
                  >
                    {Object.entries(TERM_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="block sm:col-span-2">
                  <span className="block font-semibold text-[#334155] mb-1">Import Batch Notes (optional)</span>
                  <input
                    type="text"
                    value={importNotes}
                    onChange={(e) => setImportNotes(e.target.value)}
                    placeholder="e.g. Term 1 KLB & Oxford EA price list file"
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] bg-white"
                  />
                </label>
              </div>

              {importParsed && (
                <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-bold text-[#0F172A]">{importFilename}</span>
                      <span className="text-[#64748B] ml-2 font-mono tabular-nums">
                        {importParsed.file_format} · {importParsed.valid_rows.length} valid · {importParsed.errors.length} rejected
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setImportParsed(null)}
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569]"
                      >
                        Discard
                      </button>
                      <Allow need="inventory.adjust"><button
                        type="button"
                        disabled={saving || importParsed.valid_rows.length === 0}
                        onClick={() => void handleCommitImportBatch()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        {saving ? 'Importing...' : `Import ${importParsed.valid_rows.length} Verified Titles`}
                      </button></Allow>
                    </div>
                  </div>

                  {importParsed.errors.length > 0 && (
                    <div className="rounded-[6px] border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
                      <p className="font-semibold">Rejected rows (invalid ISBN checksum or missing metadata):</p>
                      <ul className="list-disc pl-4 font-mono text-[11px]">
                        {importParsed.errors.slice(0, 8).map((er) => (
                          <li key={`${er.row_number}_${er.raw_isbn}`}>
                            Row {er.row_number} ({er.raw_isbn}): {er.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {importParsed.valid_rows.length > 0 && (
                    <div className="overflow-x-auto max-h-56 border border-[#E2E8F0] rounded-[6px] bg-white">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]">
                            <th className="py-2 px-2.5 text-left font-semibold">ISBN-13</th>
                            <th className="py-2 px-2.5 text-left font-semibold">Title &amp; Edition</th>
                            <th className="py-2 px-2.5 text-left font-semibold">Publisher / Author</th>
                            <th className="py-2 px-2.5 text-left font-semibold">Level / Grade</th>
                            <th className="py-2 px-2.5 text-right font-semibold">Sell Price</th>
                            <th className="py-2 px-2.5 text-right font-semibold">Stock</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {importParsed.valid_rows.slice(0, 20).map((r) => (
                            <tr key={`${r.row_number}_${r.isbn_13}`}>
                              <td className="py-1.5 px-2.5 font-mono text-[#0F172A]">{r.isbn_13}</td>
                              <td className="py-1.5 px-2.5 font-medium text-[#0F172A]">
                                {r.title} · <span className="text-[#64748B]">{r.edition}</span>
                              </td>
                              <td className="py-1.5 px-2.5 text-[#475569]">
                                {r.publisher} · {r.author}
                              </td>
                              <td className="py-1.5 px-2.5 text-[#475569]">
                                {ACADEMIC_LEVEL_LABELS[r.academic_level]} · {r.cbc_grade}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                                {fmtKes(r.sell_price_minor)}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{r.stock_qty}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Filter & Catalogue Table */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#0F172A]">
                ISBN Catalogue ({filteredIsbns.length} of {data?.isbn_catalogue.length ?? 0})
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={isbnSearch}
                    onChange={(e) => setIsbnSearch(e.target.value)}
                    placeholder="Search ISBN, title, publisher, author..."
                    className="pl-8 pr-3 py-1.5 rounded-[6px] border border-[#CBD5E1] w-56"
                  />
                </div>
                <MazeSelect
                  value={filterLevel}
                  onChange={(e) => setFilterLevel(e.target.value)}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                >
                  <option value="ALL">All CBC / Academic Levels</option>
                  {Object.entries(ACADEMIC_LEVEL_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={filterTerm}
                  onChange={(e) => setFilterTerm(e.target.value)}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                >
                  <option value="ALL">All Terms</option>
                  {Object.entries(TERM_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={filterObs}
                  onChange={(e) => setFilterObs(e.target.value)}
                  className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                >
                  <option value="ALL">All Edition Statuses</option>
                  <option value="CURRENT">Current Editions</option>
                  <option value="SUPERSEDED">Superseded</option>
                  <option value="OBSOLETE">Obsolete</option>
                </MazeSelect>
              </div>
            </div>

            {filteredIsbns.length === 0 ? (
              <div className="rounded-[6px] border border-dashed border-[#CBD5E1] p-8 text-center text-xs text-[#64748B]">
                No ISBN entries found. Upload a verified publisher/bookshop ISBN CSV, TSV, or JSON import file above to populate your catalogue.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 text-left font-bold">ISBN &amp; Edition</th>
                      <th className="py-2 text-left font-bold">Title, Author &amp; Publisher</th>
                      <th className="py-2 text-left font-bold">CBC / Academic Level</th>
                      <th className="py-2 text-left font-bold">Term Marker</th>
                      <th className="py-2 text-right font-bold">Price</th>
                      <th className="py-2 text-right font-bold">Copies</th>
                      <th className="py-2 text-left font-bold pl-3">Edition Status</th>
                      {!isReadOnlyRole && <th className="py-2 text-right font-bold">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredIsbns.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 pr-2 font-mono text-[#0F172A]">
                          <div className="font-bold">{b.isbn_13}</div>
                          <div className="text-[11px] text-[#64748B]">{b.edition}</div>
                        </td>
                        <td className="py-2.5 pr-2">
                          <div className="font-semibold text-[#0F172A]">{b.title}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {b.publisher} · {b.author} · {b.subject}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-[#334155]">
                          <div>{ACADEMIC_LEVEL_LABELS[b.academic_level]}</div>
                          <div className="text-[11px] text-[#64748B]">{b.cbc_grade}</div>
                        </td>
                        <td className="py-2.5 pr-2 font-mono text-[11px] text-[#334155]">
                          {TERM_LABELS[b.term_demand_marker]} · {(b.term_demand_multiplier_bps / 10_000).toFixed(1)}x
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums text-[#0F172A]">
                          {fmtKes(b.sell_price_minor)}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                          <span className={b.stock_qty <= b.reorder_level ? 'font-bold text-amber-700' : 'text-[#0F172A]'}>
                            {b.stock_qty}
                          </span>
                          {b.is_consignment && (
                            <span className="block text-[10px] text-[#1D4ED8] font-semibold">Consignment</span>
                          )}
                        </td>
                        <td className="py-2.5 pl-3">
                          <span
                            className={`text-[11px] font-semibold ${
                              b.obsolescence_status === 'CURRENT'
                                ? 'text-[#0F5132]'
                                : b.obsolescence_status === 'SUPERSEDED'
                                  ? 'text-amber-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {b.obsolescence_status}
                          </span>
                          {b.superseded_by_isbn && (
                            <div className="text-[10px] font-mono text-[#64748B]">→ {b.superseded_by_isbn}</div>
                          )}
                        </td>
                        {!isReadOnlyRole && (
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <Allow need="inventory.adjust"><button
                              type="button"
                              onClick={() => openEditIsbn(b)}
                              className="px-2.5 py-1 rounded-[5px] border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-semibold text-[#0F172A]"
                            >
                              Edit / Flag
                            </button></Allow>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Import Batch Audit Trail */}
            {(data?.import_batches.length ?? 0) > 0 && (
              <div className="pt-3 border-t border-[#E2E8F0] space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
                  Recent ISBN Import File Batches
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  {data!.import_batches.slice(0, 6).map((bat) => (
                    <div key={bat.id} className="rounded-[6px] border border-[#E2E8F0] p-2.5">
                      <p className="font-semibold text-[#0F172A] truncate">{bat.filename}</p>
                      <p className="text-[11px] text-[#64748B] font-mono tabular-nums">
                        {bat.file_format} · {bat.imported_rows}/{bat.total_rows} imported · {bat.created_at.slice(0, 10)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Edit / Flag Obsolescence Drawer */}
          {editingIsbn && (
            <section className="rounded-[8px] border border-[#1D4ED8] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#0F172A]">
                  Edit Term Marker &amp; Edition Obsolescence · {editingIsbn.title} ({editingIsbn.isbn_13})
                </h4>
                <button
                  type="button"
                  onClick={() => setEditingIsbn(null)}
                  className="text-xs font-semibold text-[#64748B] hover:text-[#0F172A]"
                >
                  Close
                </button>
              </div>
              <Allow need="inventory.adjust"><form onSubmit={handleSaveIsbnEdit} className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Seasonal Term Marker</span>
                  <MazeSelect
                    value={editTermMarker}
                    onChange={(e) => setEditTermMarker(e.target.value as TermDemandMarker)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  >
                    {Object.entries(TERM_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Term Demand Multiplier (x)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="5"
                    value={editMultX}
                    onChange={(e) => setEditMultX(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Obsolescence Status</span>
                  <MazeSelect
                    value={editObsStatus}
                    onChange={(e) => setEditObsStatus(e.target.value as EditionObsolescenceStatus)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  >
                    <option value="CURRENT">CURRENT (Active Edition)</option>
                    <option value="SUPERSEDED">SUPERSEDED (New Edition Exists)</option>
                    <option value="OBSOLETE">OBSOLETE (Discontinued)</option>
                  </MazeSelect>
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Replacement ISBN-13 / ISBN-10</span>
                  <input
                    type="text"
                    value={editReplacementIsbn}
                    onChange={(e) => setEditReplacementIsbn(e.target.value)}
                    placeholder="Valid ISBN if superseded"
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Copies On Hand</span>
                  <input
                    type="number"
                    min="0"
                    value={editStockQty}
                    onChange={(e) => setEditStockQty(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Sell Price (KES)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editSellKes}
                    onChange={(e) => setEditSellKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block sm:col-span-2">
                  <span className="block font-semibold text-[#334155] mb-1">Obsolescence / Syllabus Note</span>
                  <input
                    type="text"
                    value={editObsReason}
                    onChange={(e) => setEditObsReason(e.target.value)}
                    placeholder="e.g. Replaced by KICD revised CBC 2026 edition"
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  />
                </label>
                <div className="flex items-end gap-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 px-3 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                  >
                    Save Changes
                  </button>
                </div>
              </form></Allow>
            </section>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: COURSE / CLASS / CBC GRADE CATALOGUES                          */}
      {/* ===================================================================== */}
      {subTab === 'course_catalogues' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#0F172A]">
                Build Course, Class or CBC Grade Booklist Catalogue
              </h3>
              <Allow need="inventory.adjust"><form onSubmit={handleSaveCourseCatalogue} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Catalogue Title *</span>
                    <input
                      type="text"
                      required
                      value={catTitle}
                      onChange={(e) => setCatTitle(e.target.value)}
                      placeholder="e.g. Grade 5 Term 1 Complete Booklist"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">School / Institution (optional)</span>
                    <input
                      type="text"
                      value={catSchoolName}
                      onChange={(e) => setCatSchoolName(e.target.value)}
                      placeholder="e.g. St. Mary's Primary or General Public"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Academic / CBC Level</span>
                    <MazeSelect
                      value={catLevel}
                      onChange={(e) => setCatLevel(e.target.value as AcademicLevel)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      {Object.entries(ACADEMIC_LEVEL_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </MazeSelect>
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Class / Course Name *</span>
                    <input
                      type="text"
                      required
                      value={catClass}
                      onChange={(e) => setCatClass(e.target.value)}
                      placeholder="e.g. Grade 5 / Form 3 / BSc Engineering Yr 1"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">Term</span>
                      <input
                        type="text"
                        value={catTerm}
                        onChange={(e) => setCatTerm(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                      />
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">Year</span>
                      <input
                        type="text"
                        value={catYear}
                        onChange={(e) => setCatYear(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Est. Class Headcount</span>
                    <input
                      type="number"
                      min="1"
                      value={catHeadcount}
                      onChange={(e) => setCatHeadcount(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                </div>

                {/* Add ISBN Books or Stationery to Catalogue */}
                <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <div className="flex items-center gap-2">
                      <MazeSelect
                        value={pickBookId}
                        onChange={(e) => setPickBookId(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                      >
                        <option value="">Select imported ISBN title...</option>
                        {(data?.isbn_catalogue || []).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.title} ({b.edition}) · {b.isbn_13} [{b.obsolescence_status}]
                          </option>
                        ))}
                      </MazeSelect>
                      <button
                        type="button"
                        onClick={addBookToCourse}
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-slate-50 font-semibold whitespace-nowrap"
                      >
                        + Add Book
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <MazeSelect
                        value={pickStatId}
                        onChange={(e) => setPickStatId(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                      >
                        <option value="">Select stationery item...</option>
                        {(data?.stationery_items || []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.unit}) · {fmtKes(s.sell_price_minor)}
                          </option>
                        ))}
                      </MazeSelect>
                      <button
                        type="button"
                        onClick={addStationeryToCourse}
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white hover:bg-slate-50 font-semibold whitespace-nowrap"
                      >
                        + Add Stationery
                      </button>
                    </div>
                  </div>

                  {catItems.length > 0 && (
                    <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px] bg-white">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]">
                            <th className="py-1.5 px-2.5 text-left">Item</th>
                            <th className="py-1.5 px-2.5 text-left">Kind</th>
                            <th className="py-1.5 px-2.5 text-right">Qty / Learner</th>
                            <th className="py-1.5 px-2.5 text-right">Unit Price</th>
                            <th className="py-1.5 px-2.5 text-right">Remove</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {catItems.map((it, idx) => (
                            <tr key={`${it.item_label}_${idx}`}>
                              <td className="py-1.5 px-2.5 font-medium text-[#0F172A]">
                                {it.item_label}
                                {it.isbn_13 && <span className="ml-1.5 font-mono text-[10px] text-[#64748B]">{it.isbn_13}</span>}
                              </td>
                              <td className="py-1.5 px-2.5 text-[#64748B]">{it.item_kind}</td>
                              <td className="py-1.5 px-2.5 text-right">
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={it.qty_per_student}
                                  onChange={(e) => {
                                    const q = Math.max(1, Number(e.target.value || 1));
                                    setCatItems((prev) => prev.map((x, i) => (i === idx ? { ...x, qty_per_student: q } : x)));
                                  }}
                                  className="w-16 px-1.5 py-0.5 rounded border border-[#CBD5E1] text-right font-mono"
                                />
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">
                                {fmtKes(it.unit_price_minor)}
                              </td>
                              <td className="py-1.5 px-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => setCatItems((prev) => prev.filter((_, i) => i !== idx))}
                                  className="text-rose-700 font-semibold"
                                >
                                  Remove
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save Course / Class Catalogue
                  </button>
                </div>
              </form></Allow>
            </section>
          )}

          {/* Existing Course Catalogues */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Active Course &amp; Class Catalogues ({data?.course_catalogues.length ?? 0})
            </h3>
            {(data?.course_catalogues.length ?? 0) === 0 ? (
              <p className="text-xs text-[#64748B] py-4">No class or course catalogues defined yet.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data!.course_catalogues.map((c) => {
                  const perStudentMinor = (c.items || []).reduce(
                    (s, it) => s + Math.round(it.qty_per_student * it.unit_price_minor),
                    0
                  );
                  return (
                    <div key={c.id} className="rounded-[8px] border border-[#E2E8F0] p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-[11px] text-[#64748B]">
                            {c.catalogue_code} · {ACADEMIC_LEVEL_LABELS[c.academic_level]}
                          </p>
                          <h4 className="text-sm font-bold text-[#0F172A]">{c.title}</h4>
                          <p className="text-[#64748B]">
                            {c.class_or_course_name} · {c.term_label} {c.academic_year}
                            {c.school_name ? ` · ${c.school_name}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadCourseIntoQuote(c)}
                          className="px-2.5 py-1.5 rounded-[6px] bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-[11px] font-semibold whitespace-nowrap"
                        >
                          Quote {c.student_headcount_est} Learners
                        </button>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 font-mono tabular-nums">
                        <span className="text-[#475569]">{c.items?.length || 0} required items</span>
                        <span className="font-bold text-[#0F5132]">{fmtKes(perStudentMinor)} / student</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: STATIONERY STOCK                                               */}
      {/* ===================================================================== */}
      {subTab === 'stationery_stock' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#0F172A]">Add / Update Stationery Stock Item</h3>
              <Allow need="inventory.adjust"><form onSubmit={handleSaveStationery} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <label className="block lg:col-span-2">
                  <span className="block font-semibold text-[#334155] mb-1">Stationery Item Name *</span>
                  <input
                    type="text"
                    required
                    value={stName}
                    onChange={(e) => setStName(e.target.value)}
                    placeholder="e.g. A4 200-Page Squared Exercise Book (Pack of 12)"
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Category</span>
                  <MazeSelect
                    value={stCategory}
                    onChange={(e) => setStCategory(e.target.value as StationeryCategory)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  >
                    {Object.entries(STATIONERY_CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </MazeSelect>
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Brand</span>
                  <input
                    type="text"
                    value={stBrand}
                    onChange={(e) => setStBrand(e.target.value)}
                    placeholder="e.g. Kartasi, Kasuku, Casio"
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Unit</span>
                    <input
                      type="text"
                      value={stUnit}
                      onChange={(e) => setStUnit(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Pack Qty</span>
                    <input
                      type="number"
                      min="1"
                      value={stPackSize}
                      onChange={(e) => setStPackSize(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                </div>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Opening Stock</span>
                  <input
                    type="number"
                    min="0"
                    value={stQty}
                    onChange={(e) => setStQty(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Reorder Alert</span>
                  <input
                    type="number"
                    min="0"
                    value={stReorder}
                    onChange={(e) => setStReorder(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Cost (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={stCostKes}
                    onChange={(e) => setStCostKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <label className="block">
                  <span className="block font-semibold text-[#334155] mb-1">Sell Price (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={stSellKes}
                    onChange={(e) => setStSellKes(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Term Marker</span>
                    <MazeSelect
                      value={stTerm}
                      onChange={(e) => setStTerm(e.target.value as TermDemandMarker)}
                      className="w-full px-2 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      {Object.entries(TERM_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </MazeSelect>
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">VAT</span>
                    <MazeSelect
                      value={stTaxCat}
                      onChange={(e) => setStTaxCat(e.target.value as 'STANDARD' | 'EXEMPT')}
                      className="w-full px-2 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      <option value="STANDARD">Standard ({(effStatTaxBps / 100).toFixed(0)}%)</option>
                      <option value="EXEMPT">Exempt (0%)</option>
                    </MazeSelect>
                  </label>
                </div>
                <div className="lg:col-span-5 flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save Stationery Stock
                  </button>
                </div>
              </form></Allow>
            </section>
          )}

          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Stationery Inventory ({data?.stationery_items.length ?? 0})
            </h3>
            {(data?.stationery_items.length ?? 0) === 0 ? (
              <p className="text-xs text-[#64748B] py-4">No stationery SKUs recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 text-left font-bold">Item &amp; Code</th>
                      <th className="py-2 text-left font-bold">Category &amp; Brand</th>
                      <th className="py-2 text-left font-bold">Term Marker</th>
                      <th className="py-2 text-right font-bold">Cost / Sell</th>
                      <th className="py-2 text-right font-bold">Stock</th>
                      {!isReadOnlyRole && <th className="py-2 text-right font-bold">Quick Adjust</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data!.stationery_items.map((st) => (
                      <tr key={st.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 pr-2">
                          <div className="font-semibold text-[#0F172A]">{st.name}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">
                            {st.item_code} · {st.unit} ({st.pack_size} pcs)
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-[#475569]">
                          <div>{STATIONERY_CATEGORY_LABELS[st.category]}</div>
                          <div className="text-[11px] text-[#64748B]">
                            {st.brand || 'Unbranded'} · VAT {st.tax_category}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 font-mono text-[11px] text-[#334155]">
                          {TERM_LABELS[st.term_demand_marker]}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                          <div>{fmtKes(st.sell_price_minor)}</div>
                          <div className="text-[11px] text-[#64748B]">Cost {fmtKes(st.unit_cost_minor)}</div>
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                          <span className={st.stock_qty <= st.reorder_level ? 'font-bold text-amber-700' : 'font-bold text-[#0F172A]'}>
                            {st.stock_qty}
                          </span>
                          <span className="block text-[10px] text-[#64748B]">Min {st.reorder_level}</span>
                        </td>
                        {!isReadOnlyRole && (
                          <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                            <Allow need="inventory.adjust"><button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleAdjustStationery(st.id, 10)}
                              className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 font-mono text-[11px] font-semibold"
                            >
                              +10
                            </button></Allow>
                            <Allow need="inventory.adjust"><button
                              type="button"
                              disabled={saving || st.stock_qty <= 0}
                              onClick={() => void handleAdjustStationery(st.id, -1)}
                              className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 font-mono text-[11px] font-semibold"
                            >
                              -1
                            </button></Allow>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: CONSIGNMENT STOCK & PUBLISHER SETTLEMENTS                      */}
      {/* ===================================================================== */}
      {subTab === 'consignment' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0F172A]">Receive Publisher Consignment Stock</h3>
                <Allow need="inventory.adjust"><form onSubmit={handleReceiveConsignment} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <label className="block sm:col-span-2">
                    <span className="block font-semibold text-[#334155] mb-1">Link Imported ISBN Entry (optional)</span>
                    <MazeSelect
                      value={consBookId}
                      onChange={(e) => handleSelectConsignmentBook(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      <option value="">Choose from imported ISBN catalogue or type below...</option>
                      {(data?.isbn_catalogue || []).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.title} · {b.isbn_13} ({b.publisher})
                        </option>
                      ))}
                    </MazeSelect>
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Publisher Name *</span>
                    <input
                      type="text"
                      required
                      value={consPublisher}
                      onChange={(e) => setConsPublisher(e.target.value)}
                      placeholder="Publisher name"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">ISBN-13 / ISBN-10 *</span>
                    <input
                      type="text"
                      required
                      value={consIsbn}
                      onChange={(e) => setConsIsbn(e.target.value)}
                      placeholder="978..."
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block sm:col-span-2">
                    <span className="block font-semibold text-[#334155] mb-1">Book Title *</span>
                    <input
                      type="text"
                      required
                      value={consTitle}
                      onChange={(e) => setConsTitle(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Copies Received</span>
                    <input
                      type="number"
                      min="1"
                      value={consQty}
                      onChange={(e) => setConsQty(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Retail Unit Price (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={consRetailKes}
                      onChange={(e) => setConsRetailKes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Bookshop Margin (%)</span>
                    <input
                      type="number"
                      min="0"
                      max="90"
                      step="0.5"
                      value={consCommissionPct}
                      onChange={(e) => setConsCommissionPct(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Return Deadline</span>
                    <input
                      type="date"
                      value={consDeadline}
                      onChange={(e) => setConsDeadline(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <div className="sm:col-span-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] text-white font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Receive Consignment Batch
                    </button>
                  </div>
                </form></Allow>
              </section>

              {/* Publisher Settlement Run */}
              <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#0F172A]">Post Publisher Consignment Settlement (GL 2015)</h3>
                <p className="text-xs text-[#64748B]">
                  Clears Publisher Consignment Payable (2015) against Cash, M-Pesa, or Bank for sold consignment copies.
                </p>
                <Allow need="ledger.post"><form onSubmit={handleSettlePublisher} className="space-y-3 text-xs">
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Consignment Batch With Unsettled Sales</span>
                    <MazeSelect
                      value={settleBatchId}
                      onChange={(e) => setSettleBatchId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      <option value="">Select consignment batch...</option>
                      {(data?.consignment_batches || [])
                        .filter((b) => computeConsignmentBatchMetrics(b).qty_sold_unsettled > 0)
                        .map((b) => {
                          const m = computeConsignmentBatchMetrics(b);
                          return (
                            <option key={b.id} value={b.id}>
                              {b.batch_no} · {b.publisher_name} ({m.qty_sold_unsettled} copies = {fmtKes(m.publisher_payable_due_minor)})
                            </option>
                          );
                        })}
                    </MazeSelect>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">Payment Method</span>
                      <MazeSelect
                        value={settlePayMethod}
                        onChange={(e) => setSettlePayMethod(e.target.value as BookshopPaymentMethod)}
                        className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                      >
                        <option value="bank">Bank EFT / RTGS (1030)</option>
                        <option value="mpesa">M-Pesa Paybill (1020)</option>
                        <option value="cash">Cash Till (1010)</option>
                      </MazeSelect>
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">EFT / M-Pesa Ref</span>
                      <input
                        type="text"
                        value={settleRef}
                        onChange={(e) => setSettleRef(e.target.value)}
                        placeholder="e.g. EFT-88412"
                        className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={saving || !settleBatchId}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white font-semibold"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    Settle Publisher &amp; Post Ledger
                  </button>
                </form></Allow>
              </section>
            </div>
          )}

          {/* Consignment Batches Table */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Publisher Consignment Batches ({data?.consignment_batches.length ?? 0})
            </h3>
            {(data?.consignment_batches.length ?? 0) === 0 ? (
              <p className="text-xs text-[#64748B] py-4">No consignment batches received yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 text-left font-bold">Batch &amp; Book</th>
                      <th className="py-2 text-left font-bold">Publisher</th>
                      <th className="py-2 text-right font-bold">Rcvd / Sold / Ret / On Hand</th>
                      <th className="py-2 text-right font-bold">Unsettled Payable</th>
                      <th className="py-2 text-left font-bold pl-3">Status</th>
                      {!isReadOnlyRole && <th className="py-2 text-right font-bold">Record Event</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data!.consignment_batches.map((b) => {
                      const m = computeConsignmentBatchMetrics(b);
                      return (
                        <tr key={b.id} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 pr-2">
                            <div className="font-semibold text-[#0F172A]">{b.book_title}</div>
                            <div className="font-mono text-[11px] text-[#64748B]">
                              {b.batch_no} · {b.isbn_13}
                            </div>
                          </td>
                          <td className="py-2.5 pr-2 text-[#334155]">
                            <div>{b.publisher_name}</div>
                            <div className="text-[11px] text-[#64748B]">
                              Margin {(b.commission_bps / 100).toFixed(1)}% · Cost {fmtKes(b.publisher_unit_cost_minor)}
                            </div>
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                            {b.qty_received} / {b.qty_sold} / {b.qty_returned} /{' '}
                            <strong className="text-[#0F172A]">{m.qty_on_hand}</strong>
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                            <div className="font-bold text-[#0F172A]">{fmtKes(m.publisher_payable_due_minor)}</div>
                            <div className="text-[11px] text-[#64748B]">{m.qty_sold_unsettled} unsettled copies</div>
                          </td>
                          <td className="py-2.5 pl-3 font-semibold text-[#334155]">{b.status}</td>
                          {!isReadOnlyRole && (
                            <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={saving || m.qty_on_hand < 1}
                                onClick={() => void handleConsignmentEvent(b.id, 'SALE', 1)}
                                className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-semibold"
                              >
                                Sell 1
                              </button></Allow>
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={saving || m.qty_on_hand < 1}
                                onClick={() => void handleConsignmentEvent(b.id, 'RETURN', Math.min(5, m.qty_on_hand))}
                                className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-semibold"
                              >
                                Return Unsold
                              </button></Allow>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: BULK SCHOOL ORDERS & QUOTATIONS                                */}
      {/* ===================================================================== */}
      {subTab === 'school_orders' && (
        <div className="space-y-4">
          {!isReadOnlyRole && (
            <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#0F172A]">Create Bulk School Quotation / Institutional Order</h3>
              <Allow need="sales.create"><form onSubmit={handleCreateSchoolOrder} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <label className="block sm:col-span-2">
                    <span className="block font-semibold text-[#334155] mb-1">School / Institution Name *</span>
                    <input
                      type="text"
                      required
                      value={ordSchoolName}
                      onChange={(e) => setOrdSchoolName(e.target.value)}
                      placeholder="e.g. Alliance Girls High School"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Bursar / Contact</span>
                    <input
                      type="text"
                      value={ordContact}
                      onChange={(e) => setOrdContact(e.target.value)}
                      placeholder="Contact name"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Phone</span>
                    <input
                      type="text"
                      value={ordPhone}
                      onChange={(e) => setOrdPhone(e.target.value)}
                      placeholder="07..."
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">School KRA PIN</span>
                    <input
                      type="text"
                      value={ordKraPin}
                      onChange={(e) => setOrdKraPin(e.target.value.toUpperCase())}
                      placeholder="Optional"
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono uppercase"
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">Term</span>
                      <input
                        type="text"
                        value={ordTerm}
                        onChange={(e) => setOrdTerm(e.target.value)}
                        className="w-full px-2 py-2 rounded-[6px] border border-[#CBD5E1]"
                      />
                    </label>
                    <label className="block">
                      <span className="block font-semibold text-[#334155] mb-1">Year</span>
                      <input
                        type="text"
                        value={ordYear}
                        onChange={(e) => setOrdYear(e.target.value)}
                        className="w-full px-2 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                  </div>
                </div>

                {/* Add Book or Stationery Line */}
                <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2.5">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                    <label className="md:col-span-2 block">
                      <span className="block text-[10px] font-semibold text-[#64748B] mb-0.5">Bulk Qty</span>
                      <input
                        type="number"
                        min="1"
                        value={ordPickQty}
                        onChange={(e) => setOrdPickQty(e.target.value)}
                        className="w-full px-2 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white font-mono"
                      />
                    </label>
                    <div className="md:col-span-5 flex items-end gap-1.5">
                      <MazeSelect
                        value={ordPickBookId}
                        onChange={(e) => setOrdPickBookId(e.target.value)}
                        className="flex-1 px-2 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                      >
                        <option value="">Add ISBN book line...</option>
                        {(data?.isbn_catalogue || []).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.title} ({b.edition}) · {fmtKes(b.sell_price_minor)} [{b.obsolescence_status}]
                          </option>
                        ))}
                      </MazeSelect>
                      <button
                        type="button"
                        onClick={addOrderLineBook}
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white font-semibold whitespace-nowrap"
                      >
                        + Book
                      </button>
                    </div>
                    <div className="md:col-span-5 flex items-end gap-1.5">
                      <MazeSelect
                        value={ordPickStatId}
                        onChange={(e) => setOrdPickStatId(e.target.value)}
                        className="flex-1 px-2 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white"
                      >
                        <option value="">Add stationery line...</option>
                        {(data?.stationery_items || []).map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {fmtKes(s.sell_price_minor)}
                          </option>
                        ))}
                      </MazeSelect>
                      <button
                        type="button"
                        onClick={addOrderLineStationery}
                        className="px-2.5 py-1.5 rounded-[6px] border border-[#CBD5E1] bg-white font-semibold whitespace-nowrap"
                      >
                        + Stationery
                      </button>
                    </div>
                  </div>

                  {ordLines.length > 0 && (
                    <div className="overflow-x-auto border border-[#E2E8F0] rounded-[6px] bg-white">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]">
                            <th className="py-1.5 px-2.5 text-left">Item</th>
                            <th className="py-1.5 px-2.5 text-right">Qty</th>
                            <th className="py-1.5 px-2.5 text-right">Unit Price (KES)</th>
                            <th className="py-1.5 px-2.5 text-right">Line Total (incl. Tax)</th>
                            <th className="py-1.5 px-2.5 text-right">Remove</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {ordLines.map((ln, idx) => {
                            const comp = liveOrderTotals.line_computations[idx];
                            return (
                              <tr key={`${ln.description}_${idx}`}>
                                <td className="py-1.5 px-2.5 font-medium text-[#0F172A]">
                                  {ln.description}
                                  {ln.isbn_13 && <span className="ml-1.5 font-mono text-[10px] text-[#64748B]">{ln.isbn_13}</span>}
                                </td>
                                <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{ln.qty_ordered}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono tabular-nums">{fmtKes(ln.unit_price_minor)}</td>
                                <td className="py-1.5 px-2.5 text-right font-mono tabular-nums font-semibold">
                                  {fmtKes(comp?.line_total_minor || 0)}
                                </td>
                                <td className="py-1.5 px-2.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setOrdLines((prev) => prev.filter((_, i) => i !== idx))}
                                    className="text-rose-700 font-semibold"
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Bulk Discount (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={ordDiscountKes}
                      onChange={(e) => setOrdDiscountKes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Initial Deposit (KES)</span>
                    <input
                      type="number"
                      min="0"
                      value={ordDepositKes}
                      onChange={(e) => setOrdDepositKes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="block font-semibold text-[#334155] mb-1">Settlement Channel</span>
                    <MazeSelect
                      value={ordPayMethod}
                      onChange={(e) => setOrdPayMethod(e.target.value as BookshopPaymentMethod)}
                      className="w-full px-2.5 py-2 rounded-[6px] border border-[#CBD5E1]"
                    >
                      <option value="bank">School Cheque / Bank EFT</option>
                      <option value="mpesa">M-Pesa Paybill</option>
                      <option value="cash">Cash</option>
                      <option value="credit">Approved School Credit (AR 1100)</option>
                    </MazeSelect>
                  </label>
                  <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-right font-mono tabular-nums">
                    <p className="text-[10px] text-[#64748B]">
                      Tax: {fmtKes(liveOrderTotals.tax_minor)} · Total Quote
                    </p>
                    <p className="text-sm font-bold text-[#0F5132]">
                      {fmtKes(liveOrderTotals.quoted_total_minor)}
                    </p>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving || ordLines.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[6px] bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white font-semibold"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    Save Bulk School Quote / Order
                  </button>
                </div>
              </form></Allow>
            </section>
          )}

          {/* School Orders List */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Institutional Quotations &amp; Orders ({data?.school_orders.length ?? 0})
            </h3>
            {(data?.school_orders.length ?? 0) === 0 ? (
              <p className="text-xs text-[#64748B] py-4">No bulk school quotes or orders recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                      <th className="py-2 text-left font-bold">Order &amp; School</th>
                      <th className="py-2 text-left font-bold">Term / Date</th>
                      <th className="py-2 text-right font-bold">Quote Total</th>
                      <th className="py-2 text-right font-bold">Deposit / Balance</th>
                      <th className="py-2 text-left font-bold pl-3">Status</th>
                      <th className="py-2 text-right font-bold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data!.school_orders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 pr-2">
                          <div className="font-semibold text-[#0F172A]">{ord.school_name}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">
                            {ord.order_no} · {ord.lines?.length || 0} lines
                            {ord.school_kra_pin ? ` · PIN ${ord.school_kra_pin}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-2 text-[#475569]">
                          <div>{ord.academic_term} {ord.academic_year}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">{ord.quote_date}</div>
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums font-bold text-[#0F172A]">
                          {fmtKes(ord.quoted_total_minor)}
                        </td>
                        <td className="py-2.5 pr-2 text-right font-mono tabular-nums">
                          <div className="text-[#0F5132]">Dep {fmtKes(ord.deposit_paid_minor)}</div>
                          <div className="text-[11px] text-[#64748B]">Bal {fmtKes(ord.balance_due_minor)}</div>
                        </td>
                        <td className="py-2.5 pl-3 font-semibold text-[#334155]">{ord.status}</td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                          <button
                            type="button"
                            onClick={() => handleDownloadQuoteTxt(ord)}
                            className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-semibold"
                          >
                            Export Quote
                          </button>
                          {!isReadOnlyRole && ord.status !== 'FULFILLED' && ord.status !== 'CANCELLED' && (
                            <>
                              {ord.balance_due_minor > 0 && (
                                <Allow need="ledger.post"><button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleCollectSchoolDeposit(ord)}
                                  className="px-2 py-1 rounded border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-semibold"
                                >
                                  +{(effMinDepBps / 100).toFixed(0)}% Dep
                                </button></Allow>
                              )}
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleFulfillSchoolOrder(ord, ord.payment_method || 'bank')}
                                className="px-2.5 py-1 rounded bg-[#0F5132] hover:bg-[#0B3D26] text-white text-[11px] font-semibold"
                              >
                                Fulfill &amp; Invoice
                              </button></Allow>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: SEASONAL TERM DEMAND, OBSOLESCENCE & EFFECTIVE-DATED POLICIES  */}
      {/* ===================================================================== */}
      {subTab === 'term_obsolescence' && (
        <div className="space-y-4">
          {/* Term Demand Matrix */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A]">Seasonal School Term Demand Readiness</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2 text-left font-bold">School Term Marker</th>
                    <th className="py-2 text-right font-bold">ISBN Titles</th>
                    <th className="py-2 text-right font-bold">Stationery SKUs</th>
                    <th className="py-2 text-right font-bold">On-Hand Units</th>
                    <th className="py-2 text-right font-bold">Peak Demand Projection</th>
                    <th className="py-2 text-right font-bold">Low-Stock Alerts</th>
                    <th className="py-2 text-right font-bold">Stock Cost Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(report?.term_demand_breakdown || []).map((row) => (
                    <tr key={row.term_marker} className="hover:bg-[#F8FAFC]">
                      <td className="py-2.5 font-semibold text-[#0F172A]">{TERM_LABELS[row.term_marker]}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{row.isbn_count}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{row.stationery_count}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{row.total_stock_units}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-bold text-[#1D4ED8]">
                        {row.projected_peak_units}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">
                        <span className={row.low_stock_count > 0 ? 'font-bold text-amber-700' : 'text-[#64748B]'}>
                          {row.low_stock_count}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{fmtKes(row.stock_value_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Obsolete / Superseded Editions Audit */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-[#B45309]" />
              <span>Edition Obsolescence Queue &amp; GL Write-Downs (5105)</span>
            </h3>
            {(() => {
              const flagged = (data?.isbn_catalogue || []).filter((b) => b.obsolescence_status !== 'CURRENT');
              if (flagged.length === 0) {
                return (
                  <p className="text-xs text-[#64748B] py-2">
                    No editions are currently flagged as SUPERSEDED or OBSOLETE.
                  </p>
                );
              }
              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                        <th className="py-2 text-left font-bold">ISBN &amp; Title</th>
                        <th className="py-2 text-left font-bold">Status &amp; Replacement</th>
                        <th className="py-2 text-right font-bold">Remaining Qty</th>
                        <th className="py-2 text-right font-bold">Cost Exposure</th>
                        {!isReadOnlyRole && <th className="py-2 text-right font-bold">GL Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {flagged.map((b) => (
                        <tr key={b.id}>
                          <td className="py-2.5 pr-2">
                            <div className="font-semibold text-[#0F172A]">{b.title} ({b.edition})</div>
                            <div className="font-mono text-[11px] text-[#64748B]">{b.isbn_13} · {b.publisher}</div>
                          </td>
                          <td className="py-2.5 pr-2">
                            <div className="font-semibold text-amber-700">{b.obsolescence_status}</div>
                            <div className="text-[11px] text-[#64748B]">
                              {b.superseded_by_isbn ? `Replaced by ${b.superseded_by_isbn}` : b.obsolescence_reason || 'Discontinued'}
                            </div>
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono tabular-nums">{b.stock_qty}</td>
                          <td className="py-2.5 pr-2 text-right font-mono tabular-nums font-bold">
                            {fmtKes(Math.round(b.stock_qty * b.unit_cost_minor))}
                          </td>
                          {!isReadOnlyRole && (
                            <td className="py-2.5 text-right">
                              {b.is_consignment ? (
                                <span className="text-[11px] text-[#64748B]">Return to publisher</span>
                              ) : b.stock_qty > 0 ? (
                                <Allow need="ledger.post"><button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void handleObsolescenceWritedown(b)}
                                  className="px-2.5 py-1 rounded bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold"
                                >
                                  Write Down (5105)
                                </button></Allow>
                              ) : (
                                <span className="text-[11px] text-[#0F5132]">Cleared</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </section>

          {/* Effective-Dated Policy Rules Verification */}
          <section className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#0F5132]" />
              <span>Effective-Dated Bookshop Policy &amp; Tax Rules</span>
            </h3>
            <p className="text-xs text-[#64748B]">
              Default rates and term peak calendars are stored as effective-dated database rows marked <span className="font-mono font-semibold">NEEDS_VERIFICATION</span> until confirmed by your bookshop manager or tax accountant.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] uppercase tracking-wider text-[#64748B]">
                    <th className="py-2 text-left font-bold">Rule Key</th>
                    <th className="py-2 text-right font-bold">Value</th>
                    <th className="py-2 text-left font-bold pl-3">Effective From</th>
                    <th className="py-2 text-left font-bold">Status</th>
                    {!isReadOnlyRole && <th className="py-2 text-right font-bold">Verify</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {policies.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 pr-2">
                        <div className="font-mono font-semibold text-[#0F172A]">{p.rule_key}</div>
                        <div className="text-[11px] text-[#64748B]">{p.notes}</div>
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono tabular-nums font-bold">
                        {p.value_int} {p.unit}
                      </td>
                      <td className="py-2.5 pl-3 font-mono text-[#475569]">{p.effective_from}</td>
                      <td className="py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            p.verification_status === 'VERIFIED' ? 'text-[#0F5132]' : 'text-amber-700'
                          }`}
                        >
                          {p.verification_status === 'VERIFIED' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          )}
                          {p.verification_status}
                        </span>
                      </td>
                      {!isReadOnlyRole && (
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {p.verification_status !== 'VERIFIED' && (
                            <Allow need="branches.manage"><button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleVerifyPolicy(p)}
                              className="px-2.5 py-1 rounded border border-[#E2E8F0] hover:bg-[#ECFDF5] hover:border-[#0F5132] text-[11px] font-semibold text-[#0F172A]"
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
          </section>
        </div>
      )}
    </div>
  );
};
