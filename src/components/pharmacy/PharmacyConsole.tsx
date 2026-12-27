import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  FileText,
  Pill,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ThermometerSnowflake,
  Upload,
  Users,
} from 'lucide-react';
import { pharmacyApi, type DispensePreviewResponse } from '../../lib/pharmacyApi.ts';
import { storageApi } from '../../lib/storageApi.ts';
import { kesToMinorInt, minorToKesDisplay } from '../../shared/pharmacy/engine.ts';
import type {
  PharmacyBootstrapPayload,
  PharmacyDispensePaymentMethod,
  PharmacyDispenseSchedule,
  PharmacyDosageForm,
  PharmacyIntakePaymentMethod,
  PharmacyMedicineRecord,
  PharmacyPolicyRuleKey,
  PharmacyPractitionerRoleCode,
  PharmacyRecallNotifStatus,
  PharmacyStorageCondition,
  PharmacyVerificationStatus,
  PharmacyWriteoffReason,
} from '../../shared/pharmacy/types.ts';

export type PharmacySubTab =
  | 'dispensary_pos'
  | 'medicines_batches'
  | 'prescriptions_patients'
  | 'controlled_register'
  | 'interactions_csv'
  | 'cold_chain_recalls'
  | 'credentials_policies';

interface PharmacyConsoleProps {
  sessionToken?: string | null;
  shopName?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: PharmacySubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const SCHEDULE_LABELS: Record<PharmacyDispenseSchedule, string> = {
  OTC: 'OTC — Over the Counter',
  PHARMACY_ONLY: 'P — Pharmacy Only',
  RX_ONLY: 'POM / Rx — Prescription Only',
  CONTROLLED: 'DDA / Controlled Substance',
};

const DOSAGE_FORM_LABELS: Record<PharmacyDosageForm, string> = {
  TABLET: 'Tablet',
  CAPSULE: 'Capsule',
  SYRUP_SUSPENSION: 'Syrup / Oral Suspension',
  INJECTION: 'Injection / Vial',
  CREAM_OINTMENT: 'Cream / Ointment / Gel',
  DROPS: 'Eye / Ear / Nasal Drops',
  INHALER: 'Inhaler / Nebuliser',
  SUPPOSITORY: 'Suppository / Pessary',
  POWDER_SACHET: 'Powder / Sachet',
  MEDICAL_DEVICE: 'Medical Device / Dressing',
  SUPPLEMENT: 'Supplement / Vitamin',
  OTHER: 'Other Dosage Form',
};

const STORAGE_LABELS: Record<PharmacyStorageCondition, string> = {
  AMBIENT_15_25C: 'Ambient Shelf (15–25°C)',
  COOL_8_15C: 'Cool Store (8–15°C)',
  COLD_CHAIN_2_8C: 'Cold Chain Fridge (2–8°C)',
  FROZEN_BELOW_0C: 'Freezer (< 0°C)',
  CONTROLLED_SAFE: 'Locked Controlled Safe',
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const PharmacyConsole: React.FC<PharmacyConsoleProps> = ({
  sessionToken,
  shopName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<PharmacySubTab>(
    initialSubTab || 'dispensary_pos'
  );
  const [data, setData] = useState<PharmacyBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await pharmacyApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to load Pharmacy ERP workspace.',
        'err'
      );
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- Dispensary POS & FEFO Checkout State ---
  const [cartLines, setCartLines] = useState<Array<{ medicine_id: string; qty: number }>>([]);
  const [addMedId, setAddMedId] = useState('');
  const [addQty, setAddQty] = useState('1');
  const [dispPatientId, setDispPatientId] = useState('');
  const [dispWalkInName, setDispWalkInName] = useState('');
  const [dispRxId, setDispRxId] = useState('');
  const [dispIsRefill, setDispIsRefill] = useState(false);
  const [dispNextRefillDate, setDispNextRefillDate] = useState('');
  const [dispStaffId, setDispStaffId] = useState('');
  const [dispMethod, setDispMethod] = useState<PharmacyDispensePaymentMethod>('mpesa');
  const [dispNotes, setDispNotes] = useState('');
  const [preview, setPreview] = useState<DispensePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [pharmacistConfirmed, setPharmacistConfirmed] = useState(false);
  const [confirmStaffId, setConfirmStaffId] = useState('');
  const [confirmNote, setConfirmNote] = useState('');

  // --- Medicine Master Form (Empty user-supplied registration defaults) ---
  const [editMedId, setEditMedId] = useState('');
  const [medGeneric, setMedGeneric] = useState('');
  const [medBrand, setMedBrand] = useState('');
  const [medStrength, setMedStrength] = useState('');
  const [medForm, setMedForm] = useState<PharmacyDosageForm>('TABLET');
  const [medPackSize, setMedPackSize] = useState('1x10 blister');
  const [medBaseUnit, setMedBaseUnit] = useState('strip');
  const [medUnitsPerPack, setMedUnitsPerPack] = useState('10');
  const [medTherapeutic, setMedTherapeutic] = useState('');
  const [medSchedule, setMedSchedule] = useState<PharmacyDispenseSchedule>('OTC');
  const [medStorage, setMedStorage] = useState<PharmacyStorageCondition>('AMBIENT_15_25C');
  const [medColdChain, setMedColdChain] = useState(false);
  const [medRegBody, setMedRegBody] = useState('');
  const [medRegNo, setMedRegNo] = useState('');
  const [medVerif, setMedVerif] = useState<PharmacyVerificationStatus>('NEEDS_VERIFICATION');
  const [medCostKes, setMedCostKes] = useState('120');
  const [medPriceKes, setMedPriceKes] = useState('180');
  const [medApplyVat, setMedApplyVat] = useState(false);
  const [medSearch, setMedSearch] = useState('');

  // --- Batch Intake Form ---
  const [batMedId, setBatMedId] = useState('');
  const [batNo, setBatNo] = useState('');
  const [batLot, setBatLot] = useState('');
  const [batSupplier, setBatSupplier] = useState('');
  const [batExpiry, setBatExpiry] = useState('');
  const [batQty, setBatQty] = useState('20');
  const [batUnitName, setBatUnitName] = useState('Main Dispensary Shelf');
  const [batCostKes, setBatCostKes] = useState('120');
  const [batPriceKes, setBatPriceKes] = useState('180');
  const [batMethod, setBatMethod] = useState<PharmacyIntakePaymentMethod>('mpesa');
  const [woQtyMap, setWoQtyMap] = useState<Record<string, string>>({});
  const [woReasonMap, setWoReasonMap] = useState<Record<string, PharmacyWriteoffReason>>({});

  // --- Patient & Prescription (with R2 attachment) Forms ---
  const [patName, setPatName] = useState('');
  const [patPhone, setPatPhone] = useState('');
  const [patIdRef, setPatIdRef] = useState('');
  const [patDob, setPatDob] = useState('');
  const [patAllergyNotes, setPatAllergyNotes] = useState('');
  const [patAllergensCsv, setPatAllergensCsv] = useState('');
  const [patChronic, setPatChronic] = useState('');

  const [rxPatientId, setRxPatientId] = useState('');
  const [rxPrescriber, setRxPrescriber] = useState('');
  const [rxPrescriberReg, setRxPrescriberReg] = useState('');
  const [rxFacility, setRxFacility] = useState('');
  const [rxMaxRefills, setRxMaxRefills] = useState('0');
  const [rxNextRefill, setRxNextRefill] = useState('');
  const [rxExpiry, setRxExpiry] = useState('');
  const [rxMedId, setRxMedId] = useState('');
  const [rxQty, setRxQty] = useState('1');
  const [rxDosage, setRxDosage] = useState('1 tab TDS for 5 days');
  const [rxAttachmentDataUrl, setRxAttachmentDataUrl] = useState('');
  const [rxAttachmentFilename, setRxAttachmentFilename] = useState('');

  // --- Drug Interaction CSV Import State (Table ships empty) ---
  const [csvText, setCsvText] = useState('');

  // --- Cold Chain & Recall State ---
  const [ccUnit, setCcUnit] = useState('Vaccine & Insulin Fridge 1');
  const [ccTempC, setCcTempC] = useState('5.0');
  const [ccAutoQuarantine, setCcAutoQuarantine] = useState(false);
  const [ccNotes, setCcNotes] = useState('');
  const [ccAckMap, setCcAckMap] = useState<Record<string, string>>({});

  const [recBatchId, setRecBatchId] = useState('');
  const [recReason, setRecReason] = useState('');
  const [recSource, setRecSource] = useState('SUPPLIER_NOTICE');
  const [notifRefundMap, setNotifRefundMap] = useState<Record<string, string>>({});
  const [notifRetQtyMap, setNotifRetQtyMap] = useState<Record<string, string>>({});

  // --- Practitioner Credentials & Premises Licences State ---
  const [prName, setPrName] = useState('');
  const [prRole, setPrRole] = useState<PharmacyPractitionerRoleCode>('pharmacist');
  const [prBody, setPrBody] = useState('');
  const [prLicNo, setPrLicNo] = useState('');
  const [prExpiry, setPrExpiry] = useState('');
  const [prVerif, setPrVerif] = useState<PharmacyVerificationStatus>('NEEDS_VERIFICATION');

  const [licType, setLicType] = useState('PREMISES_REGISTRATION');
  const [licAuthority, setLicAuthority] = useState('');
  const [licNo, setLicNo] = useState('');
  const [licHolder, setLicHolder] = useState('');
  const [licExpiry, setLicExpiry] = useState('');
  const [licVerif, setLicVerif] = useState<PharmacyVerificationStatus>('NEEDS_VERIFICATION');
  const [licFileDataUrl, setLicFileDataUrl] = useState('');
  const [licFileName, setLicFileName] = useState('');

  const [polKey, setPolKey] = useState<PharmacyPolicyRuleKey>('PHARMACY_NEAR_EXPIRY_ALERT_DAYS');
  const [polVal, setPolVal] = useState('60');
  const [polText, setPolText] = useState('');
  const [polFrom, setPolFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [polVerif, setPolVerif] = useState<PharmacyVerificationStatus>('VERIFIED');
  const [polNotes, setPolNotes] = useState('');

  useEffect(() => {
    if (!data) return;
    if (data.medicines.length > 0 && !addMedId) setAddMedId(data.medicines[0].id);
    if (data.medicines.length > 0 && !batMedId) {
      setBatMedId(data.medicines[0].id);
      setBatCostKes(String(minorToKesDisplay(data.medicines[0].default_cost_minor)));
      setBatPriceKes(String(minorToKesDisplay(data.medicines[0].default_price_minor)));
    }
    if (data.medicines.length > 0 && !rxMedId) setRxMedId(data.medicines[0].id);
    if (data.patients.length > 0 && !rxPatientId) setRxPatientId(data.patients[0].id);
    if (data.practitioners.length > 0 && !dispStaffId) setDispStaffId(data.practitioners[0].staff_id);
  }, [data, addMedId, batMedId, rxMedId, rxPatientId, dispStaffId]);

  const medMap = useMemo(
    () => new Map((data?.medicines || []).map((m) => [m.id, m])),
    [data?.medicines]
  );
  const patientMap = useMemo(
    () => new Map((data?.patients || []).map((p) => [p.id, p])),
    [data?.patients]
  );

  // Run live FEFO + Advisory Allergy & Interaction preview whenever cart or patient changes
  useEffect(() => {
    if (cartLines.length === 0) {
      setPreview(null);
      setPharmacistConfirmed(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void pharmacyApi
      .previewDispense(
        {
          patient_id: dispPatientId || null,
          items: cartLines,
        },
        sessionToken
      )
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
          setPharmacistConfirmed(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          onNotify(err instanceof Error ? err.message : 'Unable to preview FEFO/warnings.', 'err');
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cartLines, dispPatientId, sessionToken, onNotify]);

  const handleAddToCart = () => {
    if (!addMedId) return;
    const q = Math.max(1, Math.trunc(Number(addQty || 1)));
    setCartLines((prev) => {
      const existing = prev.find((x) => x.medicine_id === addMedId);
      if (existing) {
        return prev.map((x) =>
          x.medicine_id === addMedId ? { ...x, qty: x.qty + q } : x
        );
      }
      return [...prev, { medicine_id: addMedId, qty: q }];
    });
  };

  const handleCheckoutDispense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartLines.length === 0) {
      onNotify('Add at least one medicine to the dispensary cart.', 'err');
      return;
    }
    if (preview?.requires_pharmacist_confirmation && !pharmacistConfirmed) {
      onNotify('Pharmacist confirmation is required when clinical warnings are present.', 'err');
      return;
    }
    setSaving(true);
    try {
      const staff = (data?.practitioners || []).find((p) => p.staff_id === dispStaffId);
      const confirmStaff = (data?.practitioners || []).find(
        (p) => p.staff_id === confirmStaffId
      );
      const res = await pharmacyApi.dispense(
        {
          patient_id: dispPatientId || null,
          patient_name: dispWalkInName.trim() || undefined,
          prescription_id: dispRxId || null,
          is_refill: dispIsRefill,
          next_refill_date: dispNextRefillDate || undefined,
          payment_method: dispMethod,
          dispensed_by_staff_id: dispStaffId || undefined,
          dispensed_by_staff_name: staff?.staff_name || undefined,
          pharmacist_confirmed: pharmacistConfirmed,
          pharmacist_confirm_staff_id: confirmStaffId || undefined,
          pharmacist_confirm_by: confirmStaff?.staff_name || undefined,
          pharmacist_confirm_note: confirmNote.trim() || undefined,
          notes: dispNotes.trim() || undefined,
          items: cartLines,
        },
        sessionToken
      );
      onNotify(
        `Dispensed ${res.dispense.dispense_no} (${fmtKes(res.dispense.total_minor)}) by ${res.dispense.dispensed_by_staff_name}.`,
        'ok'
      );
      setCartLines([]);
      setPreview(null);
      setPharmacistConfirmed(false);
      setConfirmNote('');
      setDispNotes('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Dispense failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMedicine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!medGeneric.trim() || !medBrand.trim()) {
      onNotify('Enter both generic (INN) name and brand name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await pharmacyApi.saveMedicine(
        {
          id: editMedId || undefined,
          generic_name: medGeneric.trim(),
          brand_name: medBrand.trim(),
          strength: medStrength.trim(),
          dosage_form: medForm,
          pack_size_label: medPackSize.trim() || '1x10',
          base_unit_name: medBaseUnit.trim() || 'unit',
          units_per_pack: Math.max(1, Math.trunc(Number(medUnitsPerPack || 1))),
          therapeutic_class: medTherapeutic.trim(),
          dispense_schedule: medSchedule,
          cold_chain_required: medColdChain || medStorage === 'COLD_CHAIN_2_8C',
          storage_condition: medStorage,
          registration_body: medRegBody.trim(),
          registration_no: medRegNo.trim(),
          verification_status: medVerif,
          default_cost_minor: kesToMinorInt(Number(medCostKes || 0)),
          default_price_minor: kesToMinorInt(Number(medPriceKes || 0)),
          apply_vat: medApplyVat,
        },
        sessionToken
      );
      onNotify(`Saved medicine ${res.medicine.brand_name} (${res.medicine.generic_name}).`, 'ok');
      setEditMedId('');
      setMedGeneric('');
      setMedBrand('');
      setMedStrength('');
      setMedRegBody('');
      setMedRegNo('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save medicine.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batMedId || !batNo.trim() || !batExpiry) {
      onNotify('Select medicine, batch number, and expiry date.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await pharmacyApi.receiveBatch(
        {
          medicine_id: batMedId,
          batch_no: batNo.trim(),
          lot_no: batLot.trim() || undefined,
          supplier_name: batSupplier.trim() || undefined,
          expiry_date: batExpiry,
          storage_unit_name: batUnitName.trim() || undefined,
          initial_qty: Math.max(1, Math.trunc(Number(batQty || 1))),
          unit_cost_minor: kesToMinorInt(Number(batCostKes || 0)),
          unit_price_minor: kesToMinorInt(Number(batPriceKes || 0)),
          payment_method: batMethod,
        },
        sessionToken
      );
      onNotify(`Batch ${res.batch.batch_no} received (${res.batch.initial_qty} units).`, 'ok');
      setBatNo('');
      setBatLot('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to receive batch.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePatient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patName.trim()) {
      onNotify('Enter patient full name.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await pharmacyApi.savePatient(
        {
          full_name: patName.trim(),
          phone: patPhone.trim() || undefined,
          national_id_or_ref: patIdRef.trim() || undefined,
          date_of_birth: patDob || undefined,
          allergy_notes: patAllergyNotes.trim(),
          allergens_csv: patAllergensCsv.trim(),
          chronic_conditions: patChronic.trim(),
        },
        sessionToken
      );
      onNotify(`Saved patient ${res.patient.full_name} (${res.patient.patient_no}).`, 'ok');
      setPatName('');
      setPatPhone('');
      setPatAllergyNotes('');
      setPatAllergensCsv('');
      setPatChronic('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save patient.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxPatientId || !rxPrescriber.trim() || !rxMedId) {
      onNotify('Select patient, prescriber name, and medicine.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await pharmacyApi.savePrescription(
        {
          patient_id: rxPatientId,
          prescriber_name: rxPrescriber.trim(),
          prescriber_reg_no: rxPrescriberReg.trim(),
          prescriber_facility: rxFacility.trim(),
          expiry_date: rxExpiry || undefined,
          max_refills: Math.max(0, Math.trunc(Number(rxMaxRefills || 0))),
          next_refill_date: rxNextRefill || undefined,
          attachment_data_url: rxAttachmentDataUrl || undefined,
          attachment_filename: rxAttachmentFilename || undefined,
          items: [
            {
              medicine_id: rxMedId,
              prescribed_qty: Math.max(1, Math.trunc(Number(rxQty || 1))),
              dosage_instructions: rxDosage.trim(),
            },
          ],
        },
        sessionToken
      );
      onNotify(`Prescription ${res.prescription.rx_no} saved.`, 'ok');
      setRxPrescriber('');
      setRxAttachmentDataUrl('');
      setRxAttachmentFilename('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save prescription.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) {
      onNotify('Paste or select a drug-interaction CSV file first.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await pharmacyApi.importInteractionsCsv({ csv_text: csvText }, sessionToken);
      onNotify(
        `Imported ${res.imported_count} drug interaction pair(s)${res.error_count ? ` (${res.error_count} skipped)` : ''}.`,
        'ok'
      );
      setCsvText('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenR2Document = async (docId: string) => {
    try {
      const res = await storageApi.createSignedUrl(docId, undefined, sessionToken);
      const url = res.url;
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.click();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to open R2 attachment.', 'err');
    }
  };

  const summary = data?.summary;
  const filteredMeds = useMemo(() => {
    const q = medSearch.trim().toLowerCase();
    return (data?.medicines || []).filter(
      (m) =>
        !q ||
        m.generic_name.toLowerCase().includes(q) ||
        m.brand_name.toLowerCase().includes(q) ||
        m.medicine_code.toLowerCase().includes(q) ||
        m.therapeutic_class.toLowerCase().includes(q)
    );
  }, [data?.medicines, medSearch]);

  const loadMedForEdit = (m: PharmacyMedicineRecord) => {
    setEditMedId(m.id);
    setMedGeneric(m.generic_name);
    setMedBrand(m.brand_name);
    setMedStrength(m.strength);
    setMedForm(m.dosage_form);
    setMedPackSize(m.pack_size_label);
    setMedBaseUnit(m.base_unit_name);
    setMedUnitsPerPack(String(m.units_per_pack));
    setMedTherapeutic(m.therapeutic_class);
    setMedSchedule(m.dispense_schedule);
    setMedStorage(m.storage_condition);
    setMedColdChain(m.cold_chain_required === 1);
    setMedRegBody(m.registration_body);
    setMedRegNo(m.registration_no);
    setMedVerif(m.verification_status);
    setMedCostKes(String(minorToKesDisplay(m.default_cost_minor)));
    setMedPriceKes(String(minorToKesDisplay(m.default_price_minor)));
    setMedApplyVat(m.apply_vat === 1);
  };

  return (
    <div className="space-y-5 text-slate-900">
      {/* Header & KPI Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-700 uppercase tracking-wide">
              <Pill className="w-4 h-4" />
              <span>{shopName || 'Pharmacy & Chemists'} · Clinical Dispensary ERP</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">
              FEFO Dispensary, Controlled Register, Cold Chain &amp; Pharmacovigilance
            </h2>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh Data</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 pt-3 border-t border-slate-200 text-xs">
          <div>
            <p className="text-[11px] uppercase text-slate-500">Drug Stock (1210)</p>
            <p className="text-sm font-bold font-mono tabular-nums">
              {summary ? fmtKes(summary.stock_value_minor) : 'KES 0.00'}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-slate-500">Expiry Watch</p>
            <p className="text-sm font-bold font-mono tabular-nums">
              {summary
                ? `${summary.near_expiry_batches_count} near · ${summary.expired_batches_count} exp`
                : '0 near'}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-slate-500">Cold-Chain Alerts</p>
            <p
              className={`text-sm font-bold font-mono tabular-nums ${
                (summary?.cold_chain_out_of_range_unack_count || 0) > 0
                  ? 'text-rose-700'
                  : 'text-emerald-700'
              }`}
            >
              {summary?.cold_chain_out_of_range_unack_count ?? 0} unacked
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-slate-500">Active Recalls</p>
            <p className="text-sm font-bold font-mono tabular-nums">
              {summary ? `${summary.active_recalls_count} (${summary.pending_recall_notifs_count} pending)` : '0'}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-slate-500">Interaction Pairs</p>
            <p className="text-sm font-bold font-mono tabular-nums">
              {summary?.interactions_count ?? 0} imported
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase text-slate-500">Licence / Staff Alerts</p>
            <p
              className={`text-sm font-bold font-mono tabular-nums ${
                (summary?.credential_or_licence_alerts_count || 0) > 0
                  ? 'text-amber-700'
                  : 'text-slate-900'
              }`}
            >
              {summary?.credential_or_licence_alerts_count ?? 0} alerts
            </p>
          </div>
        </div>

        {/* Subtabs */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-200">
          {(
            [
              ['dispensary_pos', 'Dispensary Checkout (FEFO)'],
              ['medicines_batches', 'Medicine Master & Batches'],
              ['prescriptions_patients', 'Patients, Allergies & Rx (R2)'],
              ['controlled_register', 'Controlled Register'],
              ['interactions_csv', 'Interactions CSV Import'],
              ['cold_chain_recalls', 'Cold Chain & Recalls'],
              ['credentials_policies', 'Licences, Staff & Rules'],
            ] as Array<[PharmacySubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                subTab === id
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. DISPENSARY POS (FEFO + ALLERGY/INTERACTION WARNINGS + PHARMACIST CONFIRMATION) */}
      {subTab === 'dispensary_pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Allow need="sales.create"><form
            onSubmit={(e) => void handleCheckoutDispense(e)}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Dispensary Checkout — Enforced FEFO &amp; Clinical Warnings
              </h3>
              <span className="text-[11px] font-mono text-teal-700">
                {data?.resolved_policy.enforce_fefo_at_checkout ? 'FEFO Strictly Enforced' : 'Manual Batch Allowed'}
              </span>
            </div>

            {/* Patient, Rx, Staff */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Patient Record (Allergy Check)
                </label>
                <MazeSelect
                  value={dispPatientId}
                  onChange={(e) => setDispPatientId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Walk-in Patient (No Allergy Record)</option>
                  {(data?.patients || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.patient_no})
                      {p.allergens_csv || p.allergy_notes ? ' · ALLERGY NOTE' : ''}
                    </option>
                  ))}
                </MazeSelect>
              </div>
              {!dispPatientId ? (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Walk-in Patient Name
                  </label>
                  <input
                    value={dispWalkInName}
                    onChange={(e) => setDispWalkInName(e.target.value)}
                    placeholder="Walk-in Patient"
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]">
                  <span className="font-semibold text-slate-700">Recorded Allergies: </span>
                  <span className="text-rose-700 font-medium">
                    {patientMap.get(dispPatientId)?.allergy_notes ||
                      patientMap.get(dispPatientId)?.allergens_csv ||
                      'None recorded'}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Prescription / Refill Reference
                </label>
                <MazeSelect
                  value={dispRxId}
                  onChange={(e) => setDispRxId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">No Prescription Linked (OTC / Direct)</option>
                  {(data?.prescriptions || []).map((rx) => (
                    <option key={rx.id} value={rx.id}>
                      {rx.rx_no} · {rx.patient_name} (Refills {rx.refills_used}/{rx.max_refills})
                    </option>
                  ))}
                </MazeSelect>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Dispensing Staff (Named Audit)
                </label>
                <MazeSelect
                  value={dispStaffId}
                  onChange={(e) => setDispStaffId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Current Signed-In Staff</option>
                  {(data?.practitioners || []).map((pr) => (
                    <option key={pr.id} value={pr.staff_id}>
                      {pr.staff_name} ({pr.role_code})
                    </option>
                  ))}
                </MazeSelect>
              </div>
            </div>

            {dispRxId && (
              <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={dispIsRefill}
                    onChange={(e) => setDispIsRefill(e.target.checked)}
                  />
                  <span>Dispense as Prescription Refill</span>
                </label>
                {dispIsRefill && (
                  <input
                    type="date"
                    value={dispNextRefillDate}
                    onChange={(e) => setDispNextRefillDate(e.target.value)}
                    placeholder="Next Eligible Refill Date"
                    className="px-2 py-1 rounded border border-slate-300 bg-white font-mono"
                  />
                )}
              </div>
            )}

            {/* Add Medicine Line */}
            <div className="flex flex-wrap gap-2 items-center pt-2 border-t border-slate-200">
              <MazeSelect
                value={addMedId}
                onChange={(e) => setAddMedId(e.target.value)}
                className="flex-1 min-w-[200px] px-2.5 py-2 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="">-- Select Medicine --</option>
                {(data?.medicines || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.brand_name} ({m.generic_name} {m.strength}) · {m.dispense_schedule} · {fmtKes(m.default_price_minor)}
                  </option>
                ))}
              </MazeSelect>
              <input
                type="number"
                min="1"
                value={addQty}
                onChange={(e) => setAddQty(e.target.value)}
                className="w-20 px-2.5 py-2 text-xs rounded-lg border border-slate-300 font-mono"
              />
              <button
                type="button"
                onClick={handleAddToCart}
                disabled={isReadOnlyRole || !addMedId}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            {/* Cart & Automatic FEFO Allocation Preview */}
            {cartLines.length > 0 && (
              <div className="space-y-2">
                {cartLines.map((line) => {
                  const med = medMap.get(line.medicine_id);
                  const alloc = preview?.allocations.find((a) => a.medicine_id === line.medicine_id);
                  return (
                    <div
                      key={line.medicine_id}
                      className="border border-slate-200 rounded-lg p-2.5 text-xs flex items-start justify-between gap-3"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {med?.brand_name} ({med?.generic_name} {med?.strength}) × {line.qty}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Schedule: {med?.dispense_schedule} · Form: {med?.dosage_form} ({med?.pack_size_label})
                        </p>
                        {alloc ? (
                          <div className="mt-1 space-y-0.5 text-[11px] text-teal-800 font-mono">
                            {alloc.slices.map((s) => (
                              <div key={s.batch_id}>
                                FEFO Batch {s.batch_no} (Exp {s.expiry_date}) · {s.qty} × {fmtKes(s.unit_price_minor)}
                              </div>
                            ))}
                          </div>
                        ) : previewLoading ? (
                          <p className="text-[11px] text-slate-400">Checking FEFO batch allocation...</p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCartLines((prev) => prev.filter((x) => x.medicine_id !== line.medicine_id))
                        }
                        className="text-xs text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Advisory Interaction & Allergy Warnings (Always Requires Pharmacist Confirmation) */}
            {preview && preview.warnings.length > 0 && (
              <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-amber-900 font-bold text-xs">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    Clinical Warning Engine (Advisory Only — Pharmacist Confirmation Mandatory)
                  </span>
                </div>
                <div className="space-y-1.5">
                  {preview.warnings.map((w, i) => (
                    <div
                      key={`${w.warning_type}_${i}`}
                      className="rounded border border-amber-300 bg-white p-2 text-xs"
                    >
                      <p className="font-bold text-rose-800">
                        [{w.warning_type} · {w.severity}] {w.title}
                      </p>
                      <p className="text-slate-700 mt-0.5">{w.detail}</p>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-amber-200 space-y-2 text-xs">
                  <label className="flex items-start gap-2 font-semibold text-amber-950">
                    <input
                      type="checkbox"
                      checked={pharmacistConfirmed}
                      onChange={(e) => setPharmacistConfirmed(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm as a registered pharmacist that I have reviewed the allergy/interaction warning(s) above and counselled the patient.
                    </span>
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <MazeSelect
                      value={confirmStaffId}
                      onChange={(e) => setConfirmStaffId(e.target.value)}
                      className="px-2.5 py-1.5 rounded border border-amber-300 bg-white"
                    >
                      <option value="">Confirming Pharmacist (Self / Current)</option>
                      {(data?.practitioners || [])
                        .filter(
                          (p) =>
                            p.role_code === 'pharmacist' ||
                            p.role_code === 'manager' ||
                            p.role_code === 'owner'
                        )
                        .map((p) => (
                          <option key={p.id} value={p.staff_id}>
                            {p.staff_name} ({p.licence_no || 'No Licence No'})
                          </option>
                        ))}
                    </MazeSelect>
                    <input
                      value={confirmNote}
                      onChange={(e) => setConfirmNote(e.target.value)}
                      placeholder="Pharmacist clinical override note..."
                      className="px-2.5 py-1.5 rounded border border-amber-300 bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-xs">
              <MazeSelect
                value={dispMethod}
                onChange={(e) => setDispMethod(e.target.value as PharmacyDispensePaymentMethod)}
                className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank / Card</option>
                <option value="credit">Patient Credit (1100)</option>
              </MazeSelect>
              <input
                value={dispNotes}
                onChange={(e) => setDispNotes(e.target.value)}
                placeholder="Counseling / dosage note"
                className="px-2.5 py-2 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={
                  saving ||
                  isReadOnlyRole ||
                  cartLines.length === 0 ||
                  Boolean(preview?.requires_pharmacist_confirmation && !pharmacistConfirmed)
                }
                className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
              >
                Complete Dispense (FEFO)
              </button>
            </div>
          </form></Allow>

          {/* Recent Dispensing Log by Named Staff */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Recent Dispensing Audit Trail (Named Staff &amp; Batches)
            </h3>
            {(data?.dispenses || []).length === 0 ? (
              <p className="text-xs text-slate-500">No dispensing records recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {(data?.dispenses || []).map((d) => (
                  <div key={d.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold font-mono text-slate-900">{d.dispense_no}</span>
                      <span className="font-bold font-mono text-teal-700">{fmtKes(d.total_minor)}</span>
                    </div>
                    <p className="text-slate-700">
                      Patient: <span className="font-semibold">{d.patient_name}</span>
                      {d.prescription_no ? ` · Rx ${d.prescription_no}` : ''}
                      {d.is_refill ? ` (Refill #${d.refill_number})` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Dispensed by <span className="font-semibold text-slate-700">{d.dispensed_by_staff_name}</span> ({d.dispensed_by_role}) · {d.dispense_date}
                    </p>
                    {d.pharmacist_confirmed === 1 && (
                      <p className="text-[11px] text-amber-800 font-medium">
                        Confirmed by {d.pharmacist_confirm_by}: {d.pharmacist_confirm_note || 'Reviewed'}
                      </p>
                    )}
                    {(d.lines || []).map((l) => (
                      <p key={l.id} className="text-[11px] font-mono text-slate-600">
                        • {l.brand_name} ({l.generic_name}) × {l.qty} · Batch {l.batch_no} (Exp {l.expiry_date})
                      </p>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. MEDICINE MASTER & BATCH/LOT/EXPIRY MANAGEMENT */}
      {subTab === 'medicines_batches' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Medicine Master Form */}
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => void handleSaveMedicine(e)}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {editMedId ? 'Edit Medicine Master' : 'Register Medicine (Generic + Brand + Form)'}
                </h3>
                {editMedId && (
                  <button
                    type="button"
                    onClick={() => setEditMedId('')}
                    className="text-xs text-slate-500 underline"
                  >
                    New Entry
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={medGeneric}
                  onChange={(e) => setMedGeneric(e.target.value)}
                  placeholder="Generic / INN Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={medBrand}
                  onChange={(e) => setMedBrand(e.target.value)}
                  placeholder="Brand Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={medStrength}
                  onChange={(e) => setMedStrength(e.target.value)}
                  placeholder="Strength (e.g. 500mg / 100ml)"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <MazeSelect
                  value={medForm}
                  onChange={(e) => setMedForm(e.target.value as PharmacyDosageForm)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {Object.entries(DOSAGE_FORM_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  value={medPackSize}
                  onChange={(e) => setMedPackSize(e.target.value)}
                  placeholder="Pack Size (e.g. Box 3x10)"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    value={medBaseUnit}
                    onChange={(e) => setMedBaseUnit(e.target.value)}
                    placeholder="Unit (strip)"
                    className="px-2 py-1.5 rounded border border-slate-300"
                  />
                  <input
                    type="number"
                    min="1"
                    value={medUnitsPerPack}
                    onChange={(e) => setMedUnitsPerPack(e.target.value)}
                    placeholder="Units/pack"
                    className="px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <MazeSelect
                  value={medSchedule}
                  onChange={(e) => setMedSchedule(e.target.value as PharmacyDispenseSchedule)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {Object.entries(SCHEDULE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={medStorage}
                  onChange={(e) => {
                    const next = e.target.value as PharmacyStorageCondition;
                    setMedStorage(next);
                    if (next === 'COLD_CHAIN_2_8C') setMedColdChain(true);
                  }}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  {Object.entries(STORAGE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  value={medTherapeutic}
                  onChange={(e) => setMedTherapeutic(e.target.value)}
                  placeholder="Therapeutic Class"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={medRegNo}
                  onChange={(e) => setMedRegNo(e.target.value)}
                  placeholder="User-Supplied PPB Reg No (Optional)"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={medRegBody}
                  onChange={(e) => setMedRegBody(e.target.value)}
                  placeholder="Registration Body (e.g. PPB)"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <MazeSelect
                  value={medVerif}
                  onChange={(e) => setMedVerif(e.target.value as PharmacyVerificationStatus)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
                <input
                  type="number"
                  step="0.01"
                  value={medCostKes}
                  onChange={(e) => setMedCostKes(e.target.value)}
                  placeholder="Default Cost KES"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  value={medPriceKes}
                  onChange={(e) => setMedPriceKes(e.target.value)}
                  placeholder="Default Price KES"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex gap-4">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={medColdChain}
                      onChange={(e) => setMedColdChain(e.target.checked)}
                    />
                    <span>Cold-Chain Tracked</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={medApplyVat}
                      onChange={(e) => setMedApplyVat(e.target.checked)}
                    />
                    <span>Apply Dispensary VAT Rule</span>
                  </label>
                </div>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="px-4 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
                >
                  Save Medicine
                </button>
              </div>
            </form></Allow>

            {/* Batch / Lot Intake Form */}
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => void handleReceiveBatch(e)}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Receive Batch / Lot Intake (1210 Drugs Inventory)
              </h3>
              <MazeSelect
                value={batMedId}
                onChange={(e) => {
                  setBatMedId(e.target.value);
                  const m = medMap.get(e.target.value);
                  if (m) {
                    setBatCostKes(String(minorToKesDisplay(m.default_cost_minor)));
                    setBatPriceKes(String(minorToKesDisplay(m.default_price_minor)));
                  }
                }}
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                <option value="">-- Select Medicine --</option>
                {(data?.medicines || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.brand_name} ({m.generic_name} {m.strength}) · {m.dispense_schedule}
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={batNo}
                  onChange={(e) => setBatNo(e.target.value)}
                  placeholder="Batch Number *"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
                <input
                  value={batLot}
                  onChange={(e) => setBatLot(e.target.value)}
                  placeholder="Lot Number"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
                <input
                  value={batSupplier}
                  onChange={(e) => setBatSupplier(e.target.value)}
                  placeholder="Pharma Wholesaler / Supplier"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <div>
                  <label className="block text-[10px] text-slate-500">Expiry Date *</label>
                  <input
                    type="date"
                    value={batExpiry}
                    onChange={(e) => setBatExpiry(e.target.value)}
                    className="w-full px-2.5 py-1 rounded border border-slate-300 font-mono"
                  />
                </div>
                <input
                  type="number"
                  min="1"
                  value={batQty}
                  onChange={(e) => setBatQty(e.target.value)}
                  placeholder="Qty"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
                <input
                  value={batUnitName}
                  onChange={(e) => setBatUnitName(e.target.value)}
                  placeholder="Shelf / Fridge Name"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  type="number"
                  step="0.01"
                  value={batCostKes}
                  onChange={(e) => setBatCostKes(e.target.value)}
                  placeholder="Unit Cost KES"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  value={batPriceKes}
                  onChange={(e) => setBatPriceKes(e.target.value)}
                  placeholder="Unit Price KES"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <MazeSelect
                  value={batMethod}
                  onChange={(e) => setBatMethod(e.target.value as PharmacyIntakePaymentMethod)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="mpesa">Paid via M-Pesa</option>
                  <option value="cash">Paid via Cash</option>
                  <option value="bank">Paid via Bank</option>
                  <option value="credit">Wholesaler Credit (2010)</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole || !batMedId}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  Receive Batch
                </button>
              </div>
            </form></Allow>
          </div>

          {/* Catalogue Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Medicine Master ({filteredMeds.length})
              </h3>
              <input
                value={medSearch}
                onChange={(e) => setMedSearch(e.target.value)}
                placeholder="Search generic, brand, therapeutic class..."
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 w-64"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Generic &amp; Brand</th>
                    <th className="py-2 pr-3">Strength / Form / Pack</th>
                    <th className="py-2 pr-3">Schedule &amp; Storage</th>
                    <th className="py-2 pr-3">Registration</th>
                    <th className="py-2 pr-3">Price</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredMeds.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 pr-3">
                        <p className="font-bold text-slate-900">{m.brand_name}</p>
                        <p className="text-[11px] text-slate-600">{m.generic_name}</p>
                      </td>
                      <td className="py-2 pr-3">
                        {m.strength} · {m.dosage_form} · {m.pack_size_label} ({m.units_per_pack} {m.base_unit_name})
                      </td>
                      <td className="py-2 pr-3">
                        <span className="font-semibold">{m.dispense_schedule}</span>
                        <span className="block text-[11px] text-slate-500">{m.storage_condition}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px]">
                        {m.registration_no ? `${m.registration_body} ${m.registration_no}` : 'Empty'}{' '}
                        <span className="block text-amber-700">{m.verification_status}</span>
                      </td>
                      <td className="py-2 pr-3 font-mono">{fmtKes(m.default_price_minor)}</td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => loadMedForEdit(m)}
                          className="text-teal-700 font-semibold hover:underline"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Batches FEFO Queue + Quarantine / Write-Off */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              FEFO Batch &amp; Expiry Register ({data?.batches.length ?? 0})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">Medicine</th>
                    <th className="py-2 pr-3">Batch / Lot</th>
                    <th className="py-2 pr-3">Expiry</th>
                    <th className="py-2 pr-3">Remaining</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Controls (Quarantine / Write-Off)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.batches || []).map((b) => {
                    const med = medMap.get(b.medicine_id);
                    return (
                      <tr key={b.id}>
                        <td className="py-2 pr-3 font-semibold">
                          {med?.brand_name || b.medicine_id}
                          <span className="block text-[11px] font-normal text-slate-500">
                            {med?.generic_name} · {b.storage_unit_name}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono">
                          {b.batch_no} {b.lot_no ? `/ ${b.lot_no}` : ''}
                        </td>
                        <td className="py-2 pr-3 font-mono">{b.expiry_date}</td>
                        <td className="py-2 pr-3 font-mono">
                          {b.remaining_qty} / {b.initial_qty}
                        </td>
                        <td className="py-2 pr-3 font-semibold">
                          <span
                            className={
                              b.status === 'RECALLED' || b.status === 'EXPIRED'
                                ? 'text-rose-700'
                                : b.status === 'NEAR_EXPIRY' || b.status === 'QUARANTINED'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-2 flex flex-wrap items-center gap-1.5">
                          {b.status !== 'RECALLED' && b.remaining_qty > 0 && (
                            <>
                              <Allow need="inventory.adjust"><button
                                type="button"
                                disabled={saving || isReadOnlyRole}
                                onClick={() =>
                                  void pharmacyApi
                                    .setBatchStatus(
                                      b.id,
                                      { status: b.status === 'QUARANTINED' ? 'ACTIVE' : 'QUARANTINED' },
                                      sessionToken
                                    )
                                    .then(() => {
                                      onNotify(`Updated batch ${b.batch_no} status.`, 'ok');
                                      return loadData();
                                    })
                                    .catch((e) =>
                                      onNotify(e instanceof Error ? e.message : 'Status update failed', 'err')
                                    )
                                }
                                className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-50"
                              >
                                {b.status === 'QUARANTINED' ? 'Release' : 'Quarantine'}
                              </button></Allow>
                              <input
                                type="number"
                                min="1"
                                max={b.remaining_qty}
                                value={woQtyMap[b.id] || ''}
                                onChange={(e) =>
                                  setWoQtyMap((p) => ({ ...p, [b.id]: e.target.value }))
                                }
                                placeholder="Qty"
                                className="w-14 px-1.5 py-1 rounded border border-slate-300 font-mono"
                              />
                              <MazeSelect
                                value={woReasonMap[b.id] || 'EXPIRED'}
                                onChange={(e) =>
                                  setWoReasonMap((p) => ({
                                    ...p,
                                    [b.id]: e.target.value as PharmacyWriteoffReason,
                                  }))
                                }
                                className="px-1.5 py-1 rounded border border-slate-300 bg-white"
                              >
                                <option value="EXPIRED">EXPIRED (5106)</option>
                                <option value="COLD_CHAIN_FAILURE">COLD_CHAIN_FAILURE (5105)</option>
                                <option value="DAMAGED">DAMAGED (5105)</option>
                                <option value="RECALLED_DISPOSAL">RECALLED_DISPOSAL</option>
                              </MazeSelect>
                              <Allow need="inventory.adjust"><button
                                type="button"
                                disabled={saving || isReadOnlyRole || !woQtyMap[b.id]}
                                onClick={() =>
                                  void pharmacyApi
                                    .writeOffBatch(
                                      b.id,
                                      {
                                        qty: Math.max(1, Math.trunc(Number(woQtyMap[b.id] || 0))),
                                        reason_code: woReasonMap[b.id] || 'EXPIRED',
                                      },
                                      sessionToken
                                    )
                                    .then((res) => {
                                      onNotify(
                                        `Written off ${res.writeoff.qty} units (${res.writeoff.writeoff_no}).`,
                                        'ok'
                                      );
                                      onRefreshErp?.();
                                      return loadData();
                                    })
                                    .catch((e) =>
                                      onNotify(e instanceof Error ? e.message : 'Write-off failed', 'err')
                                    )
                                }
                                className="px-2 py-1 rounded bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-50"
                              >
                                Write Off
                              </button></Allow>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 3. PATIENTS (ALLERGY NOTES) & PRESCRIPTIONS (R2 ATTACHMENTS & REFILLS) */}
      {subTab === 'prescriptions_patients' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Patient & Allergy Profile */}
            <Allow need="sales.create"><form
              onSubmit={(e) => void handleSavePatient(e)}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Patient Record &amp; Allergy Profile
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={patName}
                  onChange={(e) => setPatName(e.target.value)}
                  placeholder="Patient Full Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={patPhone}
                  onChange={(e) => setPatPhone(e.target.value)}
                  placeholder="Phone Number"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={patIdRef}
                  onChange={(e) => setPatIdRef(e.target.value)}
                  placeholder="National ID / SHA Ref"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  type="date"
                  value={patDob}
                  onChange={(e) => setPatDob(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
              </div>
              <input
                value={patAllergensCsv}
                onChange={(e) => setPatAllergensCsv(e.target.value)}
                placeholder="Allergen Keywords CSV (e.g. penicillin, amoxicillin, sulfa)"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300"
              />
              <textarea
                rows={2}
                value={patAllergyNotes}
                onChange={(e) => setPatAllergyNotes(e.target.value)}
                placeholder="Detailed allergy notes & reaction history..."
                className="w-full px-2.5 py-1.5 rounded border border-slate-300"
              />
              <input
                value={patChronic}
                onChange={(e) => setPatChronic(e.target.value)}
                placeholder="Chronic conditions (e.g. Hypertension, Diabetes)"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="px-4 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
              >
                Save Patient &amp; Allergies
              </button>
            </form></Allow>

            {/* Prescription Capture with R2 Attachment & Refills */}
            <Allow need="sales.create"><form
              onSubmit={(e) => void handleSaveRx(e)}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Capture Prescription (R2 Attachment &amp; Refill Allowance)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={rxPatientId}
                  onChange={(e) => setRxPatientId(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="">-- Select Patient --</option>
                  {(data?.patients || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.patient_no})
                    </option>
                  ))}
                </MazeSelect>
                <input
                  value={rxPrescriber}
                  onChange={(e) => setRxPrescriber(e.target.value)}
                  placeholder="Prescriber Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={rxPrescriberReg}
                  onChange={(e) => setRxPrescriberReg(e.target.value)}
                  placeholder="Prescriber KMPDC/NCK Reg No"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={rxFacility}
                  onChange={(e) => setRxFacility(e.target.value)}
                  placeholder="Clinic / Hospital Facility"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <MazeSelect
                  value={rxMedId}
                  onChange={(e) => setRxMedId(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-300 bg-white"
                >
                  <option value="">-- Prescribed Medicine --</option>
                  {(data?.medicines || []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.brand_name} ({m.generic_name} {m.strength})
                    </option>
                  ))}
                </MazeSelect>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    type="number"
                    min="1"
                    value={rxQty}
                    onChange={(e) => setRxQty(e.target.value)}
                    placeholder="Qty"
                    className="px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    value={rxMaxRefills}
                    onChange={(e) => setRxMaxRefills(e.target.value)}
                    placeholder="Max Refills"
                    className="px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
                <input
                  value={rxDosage}
                  onChange={(e) => setRxDosage(e.target.value)}
                  placeholder="Dosage instructions"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  <input
                    type="date"
                    value={rxNextRefill}
                    onChange={(e) => setRxNextRefill(e.target.value)}
                    title="Next eligible refill date"
                    className="px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                  <input
                    type="date"
                    value={rxExpiry}
                    onChange={(e) => setRxExpiry(e.target.value)}
                    title="Prescription expiry date"
                    className="px-2 py-1.5 rounded border border-slate-300 font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-teal-700" />
                  <span>
                    {rxAttachmentFilename
                      ? `R2 Attached: ${rxAttachmentFilename}`
                      : 'Attach Prescription Image / PDF (R2)'}
                  </span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void readFileAsDataUrl(f).then((url) => {
                        setRxAttachmentDataUrl(url);
                        setRxAttachmentFilename(f.name);
                      });
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole || !rxPatientId || !rxMedId}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Prescription
                </button>
              </div>
            </form></Allow>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                Patients &amp; Allergy Alerts ({data?.patients.length ?? 0})
              </h3>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(data?.patients || []).map((p) => (
                  <div key={p.id} className="border border-slate-200 rounded-lg p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{p.full_name}</span>
                      <span className="font-mono text-slate-500">{p.patient_no}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {p.phone || 'No phone'} {p.chronic_conditions ? `· ${p.chronic_conditions}` : ''}
                    </p>
                    {(p.allergens_csv || p.allergy_notes) && (
                      <p className="text-[11px] text-rose-700 font-semibold mt-1">
                        Allergy: {p.allergy_notes || p.allergens_csv}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                Captured Prescriptions &amp; Refill Tracker ({data?.prescriptions.length ?? 0})
              </h3>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(data?.prescriptions || []).map((rx) => (
                  <div key={rx.id} className="border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold font-mono text-slate-900">
                        {rx.rx_no} · {rx.patient_name}
                      </span>
                      <span className="font-semibold text-teal-700">
                        Refills {rx.refills_used}/{rx.max_refills} · {rx.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Prescriber: {rx.prescriber_name} ({rx.prescriber_reg_no || 'No reg'}) · {rx.rx_date}
                    </p>
                    {rx.attachment_doc_id && (
                      <Allow need="sync.read"><button
                        type="button"
                        onClick={() => void handleOpenR2Document(rx.attachment_doc_id!)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                      >
                        <FileText className="w-3 h-3" />
                        <span>View R2 Attachment ({rx.attachment_filename || rx.attachment_doc_id})</span>
                      </button></Allow>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. CONTROLLED MEDICINE REGISTER */}
      {subTab === 'controlled_register' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Controlled Medicine Register (Append-Only Ledger)
              </h3>
              <p className="text-xs text-slate-500">
                Every receipt, dispense, and write-off on CONTROLLED medicines is recorded with running balance and named pharmacist sign-off.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Entry No &amp; Date</th>
                  <th className="py-2 pr-3">Medicine &amp; Batch</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Qty Δ</th>
                  <th className="py-2 pr-3">Balance After</th>
                  <th className="py-2 pr-3">Patient / Prescriber / Rx</th>
                  <th className="py-2">Staff &amp; Pharmacist Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(data?.controlled_register || []).map((row) => {
                  const med = medMap.get(row.medicine_id);
                  return (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 font-mono">
                        {row.entry_no}
                        <span className="block text-[11px] text-slate-500">{row.entry_date}</span>
                      </td>
                      <td className="py-2 pr-3">
                        <span className="font-semibold">{med?.brand_name || row.medicine_id}</span>
                        <span className="block text-[11px] font-mono text-slate-500">
                          Batch {row.batch_no}
                        </span>
                      </td>
                      <td className="py-2 pr-3 font-semibold">{row.transaction_type}</td>
                      <td
                        className={`py-2 pr-3 font-mono font-bold ${
                          row.qty_delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {row.qty_delta >= 0 ? `+${row.qty_delta}` : row.qty_delta}
                      </td>
                      <td className="py-2 pr-3 font-mono font-bold">{row.balance_after}</td>
                      <td className="py-2 pr-3">
                        {row.patient_name || 'Stock Movement'}
                        {row.prescriber_name ? ` · Dr. ${row.prescriber_name}` : ''}
                        {row.prescription_no ? ` (${row.prescription_no})` : ''}
                      </td>
                      <td className="py-2">
                        {row.dispensed_by_staff_name}
                        {row.verified_by_pharmacist ? (
                          <span className="block text-[11px] text-teal-700">
                            Verified: {row.verified_by_pharmacist}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. INTERACTION TABLE (SHIPPED EMPTY) + CSV IMPORT */}
      {subTab === 'interactions_csv' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={(e) => void handleImportCsv(e)}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900">
              Drug Interaction Table — CSV Import Only
            </h3>
            <p className="text-slate-600">
              Shipped completely empty by design: no synthetic clinical interactions are preloaded. Import your verified clinical reference CSV (`molecule_a,molecule_b,severity,clinical_summary,management_note,source_reference`).
            </p>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-slate-50 cursor-pointer font-semibold">
              <Upload className="w-3.5 h-3.5 text-teal-700" />
              <span>Load CSV File</span>
              <input
                type="file"
                accept=".csv,text/csv,text/plain"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void file.text().then((txt) => setCsvText(txt));
                }}
              />
            </label>
            <textarea
              rows={8}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="molecule_a,molecule_b,severity,clinical_summary,management_note,source_reference"
              className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono text-[11px]"
            />
            <button
              type="submit"
              disabled={saving || isReadOnlyRole || !csvText.trim()}
              className="w-full py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
            >
              Import Interactions CSV
            </button>
          </form></Allow>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Imported Interaction Rules ({data?.interactions.length ?? 0})
            </h3>
            {(data?.interactions || []).length === 0 ? (
              <p className="text-xs text-slate-500">
                Table is empty. Import a pharmacist-verified CSV dataset to activate drug-drug interaction warnings at checkout.
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {(data?.interactions || []).map((it) => (
                  <div key={it.id} className="border border-slate-200 rounded-lg p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {it.molecule_a} + {it.molecule_b}
                      </span>
                      <span className="font-mono font-bold text-amber-800">{it.severity}</span>
                    </div>
                    <p className="text-slate-700 mt-0.5">{it.clinical_summary}</p>
                    {(it.management_note || it.source_reference) && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {it.management_note} {it.source_reference ? `· Source: ${it.source_reference}` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. COLD CHAIN LOGS & RECALL TRACEABILITY */}
      {subTab === 'cold_chain_recalls' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Cold-Chain Logger */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <ThermometerSnowflake className="w-4 h-4 text-teal-700" />
              <span>Cold-Chain Temperature Logs (Out-of-Range Alerts)</span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Effective threshold:{' '}
              {((data?.resolved_policy.cold_chain_min_temp_c_x10 ?? 20) / 10).toFixed(1)}°C to{' '}
              {((data?.resolved_policy.cold_chain_max_temp_c_x10 ?? 80) / 10).toFixed(1)}°C
            </p>
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => {
                e.preventDefault();
                setSaving(true);
                void pharmacyApi
                  .logColdChain(
                    {
                      storage_unit_name: ccUnit.trim(),
                      temperature_c: Number(ccTempC),
                      quarantine_affected_on_excursion: ccAutoQuarantine,
                      notes: ccNotes.trim() || undefined,
                    },
                    sessionToken
                  )
                  .then((res) => {
                    onNotify(
                      res.alert_summary
                        ? `EXCURSION ALERT: ${res.alert_summary}`
                        : `Cold-chain reading ${(res.log.temperature_c_x10 / 10).toFixed(1)}°C logged within range.`,
                      res.alert_summary ? 'err' : 'ok'
                    );
                    setCcNotes('');
                    return loadData();
                  })
                  .catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Cold-chain log failed.', 'err')
                  )
                  .finally(() => setSaving(false));
              }}
              className="space-y-2"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={ccUnit}
                  onChange={(e) => setCcUnit(e.target.value)}
                  placeholder="Fridge / Storage Unit"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  type="number"
                  step="0.1"
                  value={ccTempC}
                  onChange={(e) => setCcTempC(e.target.value)}
                  placeholder="Temp (°C)"
                  className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
                />
              </div>
              <input
                value={ccNotes}
                onChange={(e) => setCcNotes(e.target.value)}
                placeholder="Reading note / sensor check"
                className="w-full px-2.5 py-1.5 rounded border border-slate-300"
              />
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ccAutoQuarantine}
                    onChange={(e) => setCcAutoQuarantine(e.target.checked)}
                  />
                  <span>Quarantine cold-chain batches if out-of-range</span>
                </label>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-50"
                >
                  Log Temperature
                </button>
              </div>
            </form></Allow>

            <div className="space-y-2 max-h-72 overflow-y-auto pt-2 border-t border-slate-200">
              {(data?.cold_chain_logs || []).map((l) => (
                <div
                  key={l.id}
                  className={`border rounded-lg p-2.5 space-y-1 ${
                    l.out_of_range === 1 ? 'border-rose-300 bg-rose-50' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{l.storage_unit_name}</span>
                    <span
                      className={`font-mono font-bold ${
                        l.out_of_range === 1 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {(l.temperature_c_x10 / 10).toFixed(1)}°C{' '}
                      {l.out_of_range === 1 ? '(OUT OF RANGE)' : '(OK)'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Recorded by {l.recorded_by_name} · {l.recorded_at}
                  </p>
                  {l.out_of_range === 1 && l.alert_acknowledged === 0 && (
                    <div className="flex gap-1.5 pt-1">
                      <input
                        value={ccAckMap[l.id] || ''}
                        onChange={(e) =>
                          setCcAckMap((p) => ({ ...p, [l.id]: e.target.value }))
                        }
                        placeholder="Corrective action..."
                        className="flex-1 px-2 py-1 rounded border border-rose-300 bg-white"
                      />
                      <Allow need="inventory.adjust"><button
                        type="button"
                        disabled={saving || isReadOnlyRole}
                        onClick={() =>
                          void pharmacyApi
                            .ackColdChain(
                              l.id,
                              {
                                corrective_action:
                                  ccAckMap[l.id]?.trim() || 'Checked fridge seal and stock.',
                              },
                              sessionToken
                            )
                            .then(() => {
                              onNotify('Cold-chain excursion acknowledged.', 'ok');
                              return loadData();
                            })
                            .catch((e) =>
                              onNotify(e instanceof Error ? e.message : 'Ack failed.', 'err')
                            )
                        }
                        className="px-2.5 py-1 rounded bg-rose-700 text-white font-semibold"
                      >
                        Acknowledge
                      </button></Allow>
                    </div>
                  )}
                  {l.alert_acknowledged === 1 && (
                    <p className="text-[11px] text-emerald-800">
                      Ack by {l.acknowledged_by}: {l.corrective_action}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Batch Recall Tracing & Patient Returns */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Ban className="w-4 h-4 text-rose-700" />
              <span>Recall Tracing by Batch &amp; Affected Patient Returns</span>
            </h3>
            <Allow need="inventory.adjust"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!recBatchId || !recReason.trim()) {
                  onNotify('Select batch and enter recall reason.', 'err');
                  return;
                }
                setSaving(true);
                void pharmacyApi
                  .initiateRecall(
                    {
                      batch_id: recBatchId,
                      recall_reason: recReason.trim(),
                      recall_source: recSource,
                    },
                    sessionToken
                  )
                  .then((res) => {
                    onNotify(
                      `Recall ${res.recall.recall_no} initiated · ${res.affected_notifications.length} patient(s) traced.`,
                      'ok'
                    );
                    setRecReason('');
                    return loadData();
                  })
                  .catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Recall failed.', 'err')
                  )
                  .finally(() => setSaving(false));
              }}
              className="space-y-2"
            >
              <MazeSelect
                value={recBatchId}
                onChange={(e) => setRecBatchId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                <option value="">-- Select Batch to Recall &amp; Block --</option>
                {(data?.batches || [])
                  .filter((b) => b.status !== 'RECALLED')
                  .map((b) => {
                    const med = medMap.get(b.medicine_id);
                    return (
                      <option key={b.id} value={b.id}>
                        {b.batch_no} · {med?.brand_name || b.medicine_id} (Exp {b.expiry_date})
                      </option>
                    );
                  })}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={recReason}
                  onChange={(e) => setRecReason(e.target.value)}
                  placeholder="Recall reason *"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
                <input
                  value={recSource}
                  onChange={(e) => setRecSource(e.target.value)}
                  placeholder="Source (Supplier / PPB Alert)"
                  className="px-2.5 py-1.5 rounded border border-slate-300"
                />
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole || !recBatchId}
                className="px-4 py-1.5 rounded-lg bg-rose-700 text-white font-semibold hover:bg-rose-800 disabled:opacity-50"
              >
                Initiate Recall &amp; Trace Patients
              </button>
            </form></Allow>

            <div className="space-y-2 max-h-72 overflow-y-auto pt-2 border-t border-slate-200">
              {(data?.recalls || []).map((rec) => {
                const notifs = (data?.recall_notifications || []).filter(
                  (n) => n.recall_id === rec.id
                );
                return (
                  <div key={rec.id} className="border border-rose-200 rounded-lg p-2.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold font-mono">
                        {rec.recall_no} · Batch {rec.batch_no}
                      </span>
                      <span className="font-semibold text-rose-700">
                        {rec.status} · {rec.affected_patients_count} traced
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">{rec.recall_reason}</p>
                    {notifs.map((n) => (
                      <div key={n.id} className="bg-slate-50 rounded p-2 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            {n.patient_name} ({n.qty_dispensed} units)
                          </span>
                          <span className="font-mono text-[11px]">{n.status}</span>
                        </div>
                        {n.status !== 'RETURNED_REPLACED' && (
                          <div className="flex flex-wrap gap-1.5">
                            <input
                              type="number"
                              min="0"
                              max={n.qty_dispensed}
                              value={notifRetQtyMap[n.id] ?? String(n.qty_dispensed)}
                              onChange={(e) =>
                                setNotifRetQtyMap((p) => ({ ...p, [n.id]: e.target.value }))
                              }
                              className="w-16 px-1.5 py-1 rounded border border-slate-300 font-mono"
                              placeholder="Qty"
                            />
                            <input
                              type="number"
                              min="0"
                              value={notifRefundMap[n.id] ?? '0'}
                              onChange={(e) =>
                                setNotifRefundMap((p) => ({ ...p, [n.id]: e.target.value }))
                              }
                              className="w-24 px-1.5 py-1 rounded border border-slate-300 font-mono"
                              placeholder="Refund KES"
                            />
                            <Allow need="inventory.adjust"><button
                              type="button"
                              disabled={saving || isReadOnlyRole}
                              onClick={() =>
                                void pharmacyApi
                                  .updateRecallNotification(
                                    rec.id,
                                    n.id,
                                    {
                                      status: 'RETURNED_REPLACED',
                                      returned_qty: Math.trunc(
                                        Number(notifRetQtyMap[n.id] ?? n.qty_dispensed)
                                      ),
                                      refund_minor: kesToMinorInt(
                                        Number(notifRefundMap[n.id] || 0)
                                      ),
                                      refund_method: 'mpesa',
                                      resolve_recall: true,
                                    },
                                    sessionToken
                                  )
                                  .then(() => {
                                    onNotify(`Recall return logged for ${n.patient_name}.`, 'ok');
                                    onRefreshErp?.();
                                    return loadData();
                                  })
                                  .catch((err) =>
                                    onNotify(err instanceof Error ? err.message : 'Return failed', 'err')
                                  )
                              }
                              className="px-2.5 py-1 rounded bg-slate-900 text-white font-semibold"
                            >
                              Record Return &amp; Refund
                            </button></Allow>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 7. LICENCES, PRACTITIONER CREDENTIALS & EFFECTIVE-DATED POLICY RULES */}
      {subTab === 'credentials_policies' && (
        <div className="space-y-4 text-xs">
          {/* Active Alerts Banner */}
          {(data?.credential_licence_alerts || []).length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 space-y-1.5">
              <p className="font-bold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700" />
                <span>
                  Licence &amp; Practitioner Credential Expiry / Verification Alerts ({data?.credential_licence_alerts.length})
                </span>
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {(data?.credential_licence_alerts || []).map((al) => (
                  <div key={al.id} className="bg-white border border-amber-200 rounded p-2">
                    <span className="font-bold text-slate-900">
                      [{al.alert_level}] {al.label}
                    </span>
                    <span className="block text-[11px] text-slate-600">
                      {al.holder_or_authority} · No: {al.licence_no || 'Missing'} · Exp:{' '}
                      {al.expiry_date || 'Not set'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Staff Practitioner Credentials */}
            <Allow need="staff.manage"><form
              onSubmit={(e) => {
                e.preventDefault();
                if (!prName.trim()) return;
                setSaving(true);
                void pharmacyApi
                  .savePractitioner(
                    {
                      staff_name: prName.trim(),
                      role_code: prRole,
                      credential_body: prBody.trim(),
                      licence_no: prLicNo.trim(),
                      expiry_date: prExpiry || undefined,
                      verification_status: prVerif,
                    },
                    sessionToken
                  )
                  .then((res) => {
                    onNotify(`Saved credential for ${res.practitioner.staff_name}.`, 'ok');
                    setPrName('');
                    setPrLicNo('');
                    return loadData();
                  })
                  .catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Save failed.', 'err')
                  )
                  .finally(() => setSaving(false));
              }}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-teal-700" />
                <span>Dispensary Staff Roles &amp; Practitioner Credentials</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={prName}
                  onChange={(e) => setPrName(e.target.value)}
                  placeholder="Staff Full Name *"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <MazeSelect
                  value={prRole}
                  onChange={(e) => setPrRole(e.target.value as PharmacyPractitionerRoleCode)}
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300 bg-white"
                >
                  <option value="pharmacist">pharmacist (Full Rx + Controlled + Confirm)</option>
                  <option value="pharm_tech">pharm_tech (Rx + Pharmacy-Only)</option>
                  <option value="cashier">cashier (OTC Only when enforced)</option>
                  <option value="manager">manager</option>
                  <option value="owner">owner</option>
                </MazeSelect>
                <input
                  value={prBody}
                  onChange={(e) => setPrBody(e.target.value)}
                  placeholder="Credential Body (e.g. PPB)"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  value={prLicNo}
                  onChange={(e) => setPrLicNo(e.target.value)}
                  placeholder="Practice Licence No (Empty by default)"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  type="date"
                  value={prExpiry}
                  onChange={(e) => setPrExpiry(e.target.value)}
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300 font-mono"
                />
                <MazeSelect
                  value={prVerif}
                  onChange={(e) => setPrVerif(e.target.value as PharmacyVerificationStatus)}
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300 bg-white"
                >
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="px-4 py-1.5 rounded-lg bg-teal-700 text-white font-semibold"
              >
                Save Staff Credential
              </button>
            </form></Allow>

            {/* Premises Pharmacy Licences */}
            <Allow need="branches.manage"><form
              onSubmit={(e) => {
                e.preventDefault();
                setSaving(true);
                void pharmacyApi
                  .saveLicence(
                    {
                      licence_type: licType.trim() || 'PREMISES_REGISTRATION',
                      authority_name: licAuthority.trim(),
                      licence_no: licNo.trim(),
                      holder_name: licHolder.trim(),
                      expiry_date: licExpiry || undefined,
                      attachment_data_url: licFileDataUrl || undefined,
                      attachment_filename: licFileName || undefined,
                      verification_status: licVerif,
                    },
                    sessionToken
                  )
                  .then(() => {
                    onNotify('Premises licence record saved.', 'ok');
                    setLicNo('');
                    setLicFileDataUrl('');
                    setLicFileName('');
                    return loadData();
                  })
                  .catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Save failed.', 'err')
                  )
                  .finally(() => setSaving(false));
              }}
              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
            >
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                <span>Premises &amp; Regulatory Licences (Empty Defaults)</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={licType}
                  onChange={(e) => setLicType(e.target.value)}
                  placeholder="Licence Type (e.g. PREMISES_REGISTRATION)"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  value={licAuthority}
                  onChange={(e) => setLicAuthority(e.target.value)}
                  placeholder="Authority (e.g. PPB / County)"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  value={licNo}
                  onChange={(e) => setLicNo(e.target.value)}
                  placeholder="Licence Number (User-Supplied)"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  value={licHolder}
                  onChange={(e) => setLicHolder(e.target.value)}
                  placeholder="Superintendent / Holder"
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300"
                />
                <input
                  type="date"
                  value={licExpiry}
                  onChange={(e) => setLicExpiry(e.target.value)}
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300 font-mono"
                />
                <MazeSelect
                  value={licVerif}
                  onChange={(e) => setLicVerif(e.target.value as PharmacyVerificationStatus)}
                  className="w-full min-w-0 px-2.5 py-2 rounded border border-slate-300 bg-white"
                >
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-teal-700" />
                  <span>{licFileName || 'Attach Certificate Scan (R2)'}</span>
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      void readFileAsDataUrl(f).then((url) => {
                        setLicFileDataUrl(url);
                        setLicFileName(f.name);
                      });
                    }}
                  />
                </label>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  Save Licence
                </button>
              </div>
            </form></Allow>
          </div>

          {/* Effective-Dated Pharmacy Policy Rules */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Effective-Dated Pharmacy Policy Rules (Never Hardcoded; Seeded NEEDS_VERIFICATION)
            </h3>
            <Allow need="branches.manage"><form
              onSubmit={(e) => {
                e.preventDefault();
                setSaving(true);
                void pharmacyApi
                  .savePolicy(
                    {
                      rule_key: polKey,
                      value_int: Math.trunc(Number(polVal || 0)),
                      text_value: polText.trim() || null,
                      effective_from: polFrom,
                      verification_status: polVerif,
                      notes: polNotes.trim() || undefined,
                    },
                    sessionToken
                  )
                  .then(() => {
                    onNotify(`Saved effective-dated rule ${polKey}.`, 'ok');
                    return loadData();
                  })
                  .catch((err) =>
                    onNotify(err instanceof Error ? err.message : 'Policy update failed.', 'err')
                  )
                  .finally(() => setSaving(false));
              }}
              className="grid grid-cols-1 sm:grid-cols-6 gap-2"
            >
              <MazeSelect
                value={polKey}
                onChange={(e) => setPolKey(e.target.value as PharmacyPolicyRuleKey)}
                className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 bg-white"
              >
                <option value="PHARMACY_DISPENSE_VAT_RATE_BPS">PHARMACY_DISPENSE_VAT_RATE_BPS</option>
                <option value="PHARMACY_DISPENSE_VAT_TAX_TY_CD">PHARMACY_DISPENSE_VAT_TAX_TY_CD</option>
                <option value="PHARMACY_NEAR_EXPIRY_ALERT_DAYS">PHARMACY_NEAR_EXPIRY_ALERT_DAYS</option>
                <option value="PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10">PHARMACY_COLD_CHAIN_MIN_TEMP_C_X10</option>
                <option value="PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10">PHARMACY_COLD_CHAIN_MAX_TEMP_C_X10</option>
                <option value="PHARMACY_LICENCE_EXPIRY_ALERT_DAYS">PHARMACY_LICENCE_EXPIRY_ALERT_DAYS</option>
                <option value="PHARMACY_REQUIRE_PHARMACIST_FOR_RX">PHARMACY_REQUIRE_PHARMACIST_FOR_RX</option>
                <option value="PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED">PHARMACY_REQUIRE_PHARMACIST_FOR_CONTROLLED</option>
                <option value="PHARMACY_ALLOW_CASHIER_OTC_ONLY">PHARMACY_ALLOW_CASHIER_OTC_ONLY</option>
                <option value="PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX">PHARMACY_REQUIRE_PRESCRIPTION_FOR_RX</option>
                <option value="PHARMACY_ENFORCE_FEFO_AT_CHECKOUT">PHARMACY_ENFORCE_FEFO_AT_CHECKOUT</option>
              </MazeSelect>
              <input
                type="number"
                value={polVal}
                onChange={(e) => setPolVal(e.target.value)}
                placeholder="Value Int"
                className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
              />
              <input
                value={polText}
                onChange={(e) => setPolText(e.target.value)}
                placeholder="Text (optional)"
                className="px-2.5 py-1.5 rounded border border-slate-300"
              />
              <input
                type="date"
                value={polFrom}
                onChange={(e) => setPolFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-slate-300 font-mono"
              />
              <div className="flex gap-1.5">
                <MazeSelect
                  value={polVerif}
                  onChange={(e) => setPolVerif(e.target.value as PharmacyVerificationStatus)}
                  className="px-2 py-1.5 rounded border border-slate-300 bg-white flex-1"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="px-3 py-1.5 rounded bg-slate-900 text-white font-semibold"
                >
                  Save
                </button>
              </div>
            </form></Allow>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2">
              {(data?.policy_rules || []).map((r) => (
                <div
                  key={r.id}
                  className="border border-slate-200 rounded-lg p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 overflow-hidden"
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-bold text-slate-900 break-all block">
                      {r.rule_key}
                    </span>
                    <span className="block text-[11px] text-slate-500 break-words">
                      From {r.effective_from} · {r.notes}
                    </span>
                  </div>
                  <div className="sm:text-right font-mono shrink-0 flex sm:flex-col items-center sm:items-end gap-2 sm:gap-0.5">
                    <span className="font-bold text-slate-900">
                      {r.text_value || r.value_int}
                    </span>
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                        r.verification_status === 'VERIFIED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {r.verification_status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
