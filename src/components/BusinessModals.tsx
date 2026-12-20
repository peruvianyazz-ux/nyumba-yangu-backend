import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  CreditCard,
  FileWarning,
  KeyRound,
  Lock,
  MessageCircle,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  buildCategoryTaxTemplateForVertical,
  ETIMS_PAYMENT_LABELS,
  ETIMS_TAX_TYPE_LABELS,
  formatKraDateAndTime,
  formatKraHyphenatedCode,
  getKraRefundReasonSpec,
  isValidKraPin,
  KRA_REFUND_REASONS,
  normalizeKraRefundReasonCode,
} from '../shared/etims.ts';
import { getEtimsComplianceBadge } from '../shared/etims/compliance.ts';
import { buildCbkKeQrPayload } from '../shared/darajaCrypto.ts';
import {
  CARD_SCHEMES,
  KENYA_PDQ_ACQUIRERS,
  defaultCardTerminals,
} from '../shared/cardEcr.ts';
import { formatDisplayDate, formatMoney, formatQty, formatZReportWhatsAppDigest, computeCashDenominationsTotal } from '../shared/summaryCore.ts';
import { printThermalReceiptDocument, printZReportThermal } from '../lib/pdfGenerator.ts';
import { ApiHttpError } from '../lib/api.ts';
import { compressProductPhotoHd } from '../lib/imageCompression.ts';
import { CameraPhotoModal } from './CameraPhotoModal.tsx';
import { ProductThumbnail, resolveRenderableMediaUrl } from './ProductThumbnail.tsx';
import type {
  BankSettlementStatus,
  BankTransferRail,
  BusinessEntitlementSummary,
  BusinessTaxRegime,
  CardTerminalMode,
  CardTerminalProfile,
  CashDenominations,
  CategoryTaxRule,
  CloudEcrProviderId,
  DarajaEnv,
  DarajaShortcodeType,
  ElaborateZReportSummary,
  EtimsIntegrationMode,
  EtimsQueueItem,
  EtimsReceiptMetadata,
  EtimsVendorConfig,
  KraRefundReasonCode,
  KraTaxTypeCode,
  MerchantCardEcrConfig,
  MerchantDarajaConfig,
  RegisterShift,
  SaleCaptureMode,
  SalePaymentMethod,
  ScheduledTaxRule,
  ShiftCashMovement,
  ShiftCashMovementType,
  VendorRestockPurchase,
  VendorSale,
  VendorStaffMember,
  VendorStaffRole,
} from '../shared/types.ts';

function buildQrSvgData(value: string): { size: number; path: string } | null {
  const clean = String(value || '').trim();
  if (!clean) return null;
  try {
    const qr = QRCode.create(clean, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const parts: string[] = [];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (data[y * size + x]) {
          parts.push(`M${x} ${y}h1v1h-1z`);
        }
      }
    }
    return { size, path: parts.join('') };
  } catch {
    return null;
  }
}

export const QrSvgGraphic: React.FC<{
  value: string;
  label?: string;
  sizePx?: number;
}> = ({ value, label = 'QR Code', sizePx = 112 }) => {
  const qr = useMemo(() => buildQrSvgData(value), [value]);
  if (!qr) return null;
  return (
    <svg
      width={sizePx}
      height={sizePx}
      viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
      role="img"
      aria-label={label}
      className="bg-white rounded-lg border border-slate-200 p-1 shrink-0"
    >
      <rect x={-2} y={-2} width={qr.size + 4} height={qr.size + 4} fill="#ffffff" />
      <path d={qr.path} fill="#0f172a" />
    </svg>
  );
};

export interface PosReceiptData {
  receiptId?: string;
  receiptNo: string;
  date: string;
  shopName: string;
  shopPhone?: string;
  kraPin?: string;
  location: string;
  cashierName: string;
  paymentMethod: SalePaymentMethod;
  captureMode?: SaleCaptureMode;
  paymentProvider?: string;
  paymentReference?: string;
  bankRail?: BankTransferRail;
  settlementStatus?: BankSettlementStatus;
  customerName?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsBalance?: number;
  customerPhone?: string;
  customerKraPin?: string;
  creditDueDate?: string;
  creditPaidAmount?: number;
  cashAmount?: number;
  mpesaAmount?: number;
  cardAmount?: number;
  walletAmount?: number;
  bankAmount?: number;
  tenderedCash?: number;
  total: number;
  taxableAmount?: number;
  taxAmount?: number;
  rcptTyCd?: 'S' | 'R';
  rfdRsnCd?: KraRefundReasonCode;
  rfdRsnLabel?: string;
  orgInvcNo?: number | string;
  refundRestocked?: boolean;
  etims?: EtimsReceiptMetadata;
  paymentQrPayload?: string;
  lines: Array<{
    saleId?: string;
    skuId?: string;
    name: string;
    qty: number;
    unit: string;
    unitPrice: number;
    lineTotal: number;
    imageUrl?: string;
    taxTyCd?: KraTaxTypeCode;
    taxableAmount?: number;
    taxAmount?: number;
  }>;
}

function escapeReceiptHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const PosReceiptModal: React.FC<{
  receipt: PosReceiptData | null;
  saving?: boolean;
  etimsConfigured?: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
  onFiscalize?: (receiptId: string) => Promise<void>;
  onOpenCreditNote?: (receipt: PosReceiptData) => void;
  onIssueCreditNote?: (receiptId: string, reason: string) => Promise<void>;
}> = ({
  receipt,
  saving = false,
  etimsConfigured = false,
  onClose,
  onNotify,
  onFiscalize,
  onOpenCreditNote,
  onIssueCreditNote,
}) => {
  const [creditReason, setCreditReason] = useState('');
  const [confirmCredit, setConfirmCredit] = useState(false);
  const [thermalWidth, setThermalWidth] = useState<80 | 58>(80);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const qrValue = receipt?.etims?.qr_url || receipt?.paymentQrPayload || '';
  useEffect(() => {
    let active = true;
    if (!qrValue) {
      setQrDataUrl('');
      return;
    }
    void QRCode.toDataURL(qrValue, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#000000', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qrValue]);

  if (!receipt) return null;

  const receiptCustomerFirstName = receipt.customerName?.trim().split(/\s+/)[0] || '';
  const showLoyaltySummary = Boolean(receiptCustomerFirstName) && receipt.loyaltyPointsBalance !== undefined;
  const isCreditNote = receipt.rcptTyCd === 'R' || receipt.etims?.rcpt_ty_cd === 'R';
  const complianceBadge = getEtimsComplianceBadge({
    mode: receipt.etims?.mode,
    status: receipt.etims?.status,
    cuInvcNo: receipt.etims?.cu_invc_no,
    rcptTyCd: isCreditNote ? 'R' : 'S',
    queuedOffline: receipt.etims?.queued_offline,
  });
  const isFiscalized = complianceBadge.isCompliantTaxInvoice;
  const hasEtimsActive = Boolean(receipt.etims && receipt.etims.mode !== 'disabled');
  const isProvisionalOffline = complianceBadge.isProvisionalOffline;
  const canFiscalize =
    Boolean(onFiscalize) &&
    Boolean(receipt.receiptId) &&
    etimsConfigured &&
    !isFiscalized &&
    !isCreditNote;
  const canCreditNote =
    (Boolean(onOpenCreditNote) || Boolean(onIssueCreditNote)) &&
    Boolean(receipt.receiptId) &&
    !isCreditNote;

  const changeDue =
    !isCreditNote &&
    (receipt.paymentMethod === 'cash' || receipt.paymentMethod === 'split') &&
    typeof receipt.tenderedCash === 'number' &&
    receipt.tenderedCash > receipt.total
      ? Math.round((receipt.tenderedCash - receipt.total) * 100) / 100
      : 0;

  const paymentMeta =
    ETIMS_PAYMENT_LABELS[receipt.paymentMethod] || ETIMS_PAYMENT_LABELS.cash;

  const signFactor = isCreditNote ? -1 : 1;
  const totalTaxable =
    typeof receipt.taxableAmount === 'number'
      ? Math.abs(receipt.taxableAmount) * signFactor
      : receipt.lines.reduce((acc, l) => acc + Math.abs(l.taxableAmount ?? l.lineTotal), 0) * signFactor;
  const totalTax =
    typeof receipt.taxAmount === 'number'
      ? Math.abs(receipt.taxAmount) * signFactor
      : receipt.lines.reduce((acc, l) => acc + Math.abs(l.taxAmount ?? 0), 0) * signFactor;
  const signedGrandTotal = Math.abs(receipt.total) * signFactor;

  const bandSummary = (['B', 'E', 'A', 'C', 'D'] as KraTaxTypeCode[])
    .map((band) => {
      const matching = receipt.lines.filter((l) => (l.taxTyCd || 'B') === band);
      const base =
        matching.reduce((acc, l) => acc + Math.abs(Number(l.taxableAmount ?? l.lineTotal ?? 0)), 0) *
        signFactor;
      const tax =
        matching.reduce((acc, l) => acc + Math.abs(Number(l.taxAmount ?? 0)), 0) * signFactor;
      return {
        band,
        label: ETIMS_TAX_TYPE_LABELS[band]?.shortLabel || band,
        base: Math.round(base * 100) / 100,
        tax: Math.round(tax * 100) / 100,
        count: matching.length,
      };
    })
    .filter((b) => b.count > 0 && (b.base !== 0 || b.tax !== 0));

  const splitBreakdownLines =
    receipt.paymentMethod === 'split'
      ? [
          ...(receipt.cashAmount ? [{ label: 'Cash (01)', amount: receipt.cashAmount }] : []),
          ...(receipt.mpesaAmount ? [{ label: 'M-Pesa (05)', amount: receipt.mpesaAmount }] : []),
          ...(receipt.cardAmount ? [{ label: 'Bank Card (04)', amount: receipt.cardAmount }] : []),
          ...(receipt.walletAmount ? [{ label: 'Wallet/QR (05)', amount: receipt.walletAmount }] : []),
          ...(receipt.bankAmount ? [{ label: 'Bank Transfer (06)', amount: receipt.bankAmount }] : []),
        ]
      : [];

  const kraTimestamp = formatKraDateAndTime(
    receipt.etims?.fiscalized_at,
    `${receipt.date || new Date().toISOString().slice(0, 10)}T12:00:00`
  );
  const resolvedRefundReason = isCreditNote
    ? getKraRefundReasonSpec(receipt.rfdRsnCd || receipt.etims?.rfd_rsn_cd)
    : null;
  const resolvedOrigCuInv =
    receipt.orgInvcNo ?? receipt.etims?.org_invc_no ?? null;

  const buildPlainText = () => {
    const lines = [
      receipt.shopName,
      ...(receipt.location ? [receipt.location] : []),
      ...(receipt.shopPhone ? [`TEL: ${receipt.shopPhone}`] : []),
      ...(receipt.kraPin ? [`PIN: ${receipt.kraPin}`] : []),
      '--------------------------------',
      `*** ${complianceBadge.documentTitle} ***`,
      ...(!isFiscalized ? [complianceBadge.bannerText] : []),
      ...(isCreditNote
        ? [
            '*** CREDIT NOTE ***',
            `CN No: ${receipt.receiptNo}`,
            `Original CU Inv No: ${resolvedOrigCuInv || '—'}`,
            ...(resolvedRefundReason ? [`Refund Reason: ${resolvedRefundReason.label}`] : []),
          ]
        : [`RECEIPT NO: ${receipt.receiptNo}`]),
      `Date: ${kraTimestamp.dateLabel}  Time: ${kraTimestamp.timeLabel}`,
      `Cashier: ${receipt.cashierName}`,
      ...(receiptCustomerFirstName
        ? [`Customer: ${receiptCustomerFirstName}${receipt.customerPhone ? ` (${receipt.customerPhone})` : ''}`]
        : []),
      ...(receipt.customerKraPin ? [`Customer PIN: ${receipt.customerKraPin}`] : []),
      ...(receipt.creditDueDate ? [`Credit Due Date: ${receipt.creditDueDate}`] : []),
      '--------------------------------',
      ...receipt.lines.map((l) => {
        const q = isCreditNote ? -Math.abs(l.qty) : l.qty;
        const tot = isCreditNote ? -Math.abs(l.lineTotal) : l.lineTotal;
        return `${l.name}${l.taxTyCd ? ` [${l.taxTyCd}]` : ''} x${formatQty(q)} ${l.unit} @ ${formatMoney(Math.abs(l.unitPrice))} = ${formatMoney(tot)}`;
      }),
      '--------------------------------',
      ...bandSummary.map(
        (b) => `Tax [${b.band}] ${b.label}: Base ${formatMoney(b.base)} | VAT ${formatMoney(b.tax)}`
      ),
      ...(totalTax !== 0
        ? [
            `Taxable Amt: ${formatMoney(totalTaxable)}`,
            `VAT / Tax:   ${formatMoney(totalTax)}`,
          ]
        : []),
      `${isCreditNote ? 'TOTAL REFUND' : 'TOTAL'}: ${formatMoney(signedGrandTotal)}`,
      ...(showLoyaltySummary
        ? [`Loyalty points earned: +${Math.max(0, Number(receipt.loyaltyPointsEarned || 0))}`, `New points balance: ${Math.max(0, Number(receipt.loyaltyPointsBalance || 0))}`]
        : []),
      `${isCreditNote ? 'Refund Method' : 'Tender'}: ${paymentMeta.label} (${paymentMeta.kraLabel})${
        receipt.paymentProvider ? ` · ${receipt.paymentProvider}` : ''
      }${receipt.paymentReference ? ` · Ref: ${receipt.paymentReference}` : ''}`,
      ...splitBreakdownLines.map((s) => `  - ${s.label}: ${formatMoney(s.amount)}`),
      ...(changeDue > 0
        ? [`Tendered: ${formatMoney(receipt.tenderedCash || 0)} | Change Due: ${formatMoney(changeDue)}`]
        : []),
      '--------------------------------',
      ...(isFiscalized && receipt.etims
        ? [
            'KRA SCU INFORMATION',
            `Date: ${kraTimestamp.dateLabel}  Time: ${kraTimestamp.timeLabel}`,
            `SCU ID: ${receipt.etims.sdc_id || '—'}`,
            `CU Invoice No: ${receipt.etims.cu_invc_no || '—'}`,
            ...(receipt.etims.intrl_data
              ? [`Internal Data: ${formatKraHyphenatedCode(receipt.etims.intrl_data)}`]
              : []),
            ...(receipt.etims.rcpt_sign
              ? [`Receipt Sign: ${formatKraHyphenatedCode(receipt.etims.rcpt_sign)}`]
              : []),
            ...(receipt.etims.qr_url ? [`Verify: ${receipt.etims.qr_url}`] : []),
          ]
        : [
            `eTIMS Status: ${complianceBadge.badgeText}`,
            complianceBadge.bannerText,
          ]),
      'Thank you for shopping with us!',
    ];
    return lines.join('\n');
  };

  const handlePrintThermal = () => {
    const fontSize = thermalWidth === 58 ? '10px' : '11px';
    const qrTarget = receipt.etims?.qr_url || receipt.paymentQrPayload || '';
    const qrSvg = qrTarget ? buildQrSvgData(qrTarget) : null;
    const qrSizePx = thermalWidth === 58 ? 92 : 116;
    const qrCaption = receipt.etims?.qr_url ? 'Scan to Verify KRA eTIMS' : 'Scan to Pay QR';

    const html = `<div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;font-size:${fontSize};line-height:1.35">
      <div style="text-align:center;border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        <div style="font-size:${thermalWidth === 58 ? '12px' : '14px'};font-weight:800">${escapeReceiptHtml(receipt.shopName)}</div>
        ${receipt.location ? `<div style="font-size:9px;color:#334155">${escapeReceiptHtml(receipt.location)}</div>` : ''}
        ${receipt.shopPhone ? `<div>TEL: ${escapeReceiptHtml(receipt.shopPhone)}</div>` : ''}
        ${receipt.kraPin ? `<div style="font-weight:700">PIN: ${escapeReceiptHtml(receipt.kraPin)}</div>` : ''}
      </div>
      ${
        isCreditNote
          ? `<div style="text-align:center;border:1.5px solid #0f172a;padding:4px;margin-bottom:6px;font-weight:800;letter-spacing:0.06em">CREDIT NOTE</div>
             <div style="font-size:10px;border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
               <div><strong>CN No:</strong> ${escapeReceiptHtml(receipt.receiptNo)}</div>
               <div><strong>Original CU Inv No:</strong> ${escapeReceiptHtml(resolvedOrigCuInv || '—')}</div>
               ${resolvedRefundReason ? `<div><strong>Refund Reason:</strong> ${escapeReceiptHtml(resolvedRefundReason.label)}</div>` : ''}
               <div>Date: ${escapeReceiptHtml(kraTimestamp.dateLabel)} ${escapeReceiptHtml(kraTimestamp.timeLabel)}</div>
               <div>Cashier: ${escapeReceiptHtml(receipt.cashierName)}</div>
             </div>`
          : `<div style="font-size:10px;border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
               <div><strong>RECEIPT NO:</strong> ${escapeReceiptHtml(receipt.receiptNo)}</div>
               <div>Date: ${escapeReceiptHtml(kraTimestamp.dateLabel)} &nbsp; Time: ${escapeReceiptHtml(kraTimestamp.timeLabel)}</div>
               <div>Cashier: ${escapeReceiptHtml(receipt.cashierName)}</div>
               ${receiptCustomerFirstName ? `<div>Customer: ${escapeReceiptHtml(receiptCustomerFirstName)}${receipt.customerPhone ? ` (${escapeReceiptHtml(receipt.customerPhone)})` : ''}</div>` : ''}
               ${receipt.customerKraPin ? `<div>Customer PIN: ${escapeReceiptHtml(receipt.customerKraPin)}</div>` : ''}
             </div>`
      }
      <div style="border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        ${receipt.lines
          .map((l) => {
            const signedQty = isCreditNote ? -Math.abs(l.qty) : l.qty;
            const signedTotal = isCreditNote ? -Math.abs(l.lineTotal) : l.lineTotal;
            return `<div style="margin-bottom:4px">
              <div style="font-weight:700">${escapeReceiptHtml(l.name)}${l.taxTyCd ? ` [${escapeReceiptHtml(l.taxTyCd)}]` : ''}</div>
              <div style="display:flex;justify-content:space-between">
                <span>${escapeReceiptHtml(formatQty(signedQty))} ${escapeReceiptHtml(l.unit)} x ${escapeReceiptHtml(formatMoney(Math.abs(l.unitPrice)))}</span>
                <strong>${escapeReceiptHtml(formatMoney(signedTotal))}</strong>
              </div>
            </div>`;
          })
          .join('')}
      </div>
      <div style="border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        ${bandSummary
          .map(
            (b) => `<div style="display:flex;justify-content:space-between;font-size:9px">
              <span>Band [${escapeReceiptHtml(b.band)}] ${escapeReceiptHtml(b.label)}</span>
              <span>${escapeReceiptHtml(formatMoney(b.base))} / VAT ${escapeReceiptHtml(formatMoney(b.tax))}</span>
            </div>`
          )
          .join('')}
        ${
          totalTax !== 0
            ? `<div style="display:flex;justify-content:space-between;margin-top:2px"><span>Taxable (Ex-VAT)</span><span>${escapeReceiptHtml(formatMoney(totalTaxable))}</span></div>
               <div style="display:flex;justify-content:space-between"><span>Output VAT</span><span>${escapeReceiptHtml(formatMoney(totalTax))}</span></div>`
            : ''
        }
        <div style="display:flex;justify-content:space-between;font-size:${thermalWidth === 58 ? '12px' : '13px'};font-weight:800;margin-top:3px">
          <span>${isCreditNote ? 'TOTAL REFUND' : 'TOTAL'}</span>
          <span>${escapeReceiptHtml(formatMoney(signedGrandTotal))}</span>
        </div>
        ${showLoyaltySummary ? `<div style="display:flex;justify-content:space-between;margin-top:4px"><span>Points earned</span><strong>+${Math.max(0, Number(receipt.loyaltyPointsEarned || 0))}</strong></div><div style="display:flex;justify-content:space-between"><span>New points balance</span><strong>${Math.max(0, Number(receipt.loyaltyPointsBalance || 0))}</strong></div>` : ''}
        <div style="display:flex;justify-content:space-between;margin-top:3px"><span>${isCreditNote ? 'Refund Tender' : 'Tender'}</span><strong>${escapeReceiptHtml(paymentMeta.label)} (${escapeReceiptHtml(paymentMeta.kraCode)})</strong></div>
        ${receipt.paymentProvider ? `<div style="display:flex;justify-content:space-between"><span>Channel</span><span>${escapeReceiptHtml(receipt.paymentProvider)}</span></div>` : ''}
        ${receipt.paymentReference ? `<div style="display:flex;justify-content:space-between"><span>Ref / Auth</span><strong>${escapeReceiptHtml(receipt.paymentReference)}</strong></div>` : ''}
        ${receipt.settlementStatus === 'pending_clearance' ? `<div style="display:flex;justify-content:space-between;font-weight:700"><span>Settlement</span><span>PENDING CLEARANCE</span></div>` : receipt.settlementStatus === 'verified' ? `<div style="display:flex;justify-content:space-between"><span>Settlement</span><span>VERIFIED RECEIVED</span></div>` : ''}
        ${splitBreakdownLines
          .map(
            (s) => `<div style="display:flex;justify-content:space-between;font-size:9px"><span>${escapeReceiptHtml(s.label)}</span><span>${escapeReceiptHtml(formatMoney(s.amount))}</span></div>`
          )
          .join('')}
        ${changeDue > 0 ? `<div style="display:flex;justify-content:space-between;font-weight:700"><span>Change Due</span><span>${escapeReceiptHtml(formatMoney(changeDue))}</span></div>` : ''}
        ${receipt.creditDueDate ? `<div style="display:flex;justify-content:space-between"><span>Due Date</span><strong>${escapeReceiptHtml(formatDisplayDate(receipt.creditDueDate))}</strong></div>` : ''}
      </div>
      ${
        isFiscalized && receipt.etims
          ? `<div style="border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px;font-size:9px">
              <div style="font-weight:800;text-align:center;margin-bottom:2px">KRA SCU INFORMATION</div>
              <div style="display:flex;justify-content:space-between"><span>Date: ${escapeReceiptHtml(kraTimestamp.dateLabel)}</span><span>Time: ${escapeReceiptHtml(kraTimestamp.timeLabel)}</span></div>
              <div>SCU ID: <strong>${escapeReceiptHtml(receipt.etims.sdc_id || '—')}</strong></div>
              <div>CU Invoice No: <strong>${escapeReceiptHtml(receipt.etims.cu_invc_no || '—')}</strong></div>
              ${receipt.etims.intrl_data ? `<div style="word-break:break-all">Internal Data: ${escapeReceiptHtml(formatKraHyphenatedCode(receipt.etims.intrl_data))}</div>` : ''}
              ${receipt.etims.rcpt_sign ? `<div style="word-break:break-all">Receipt Sign: ${escapeReceiptHtml(formatKraHyphenatedCode(receipt.etims.rcpt_sign))}</div>` : ''}
            </div>`
          : `<div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px;text-align:center;font-size:9px;font-weight:700">${escapeReceiptHtml(complianceBadge.documentTitle)}<div style="font-weight:500">${escapeReceiptHtml(complianceBadge.bannerText)}</div></div>`
      }
      ${
        qrDataUrl
          ? `<div style="text-align:center;margin:6px 0">
              <img src="${qrDataUrl}" alt="Verification QR Code" width="${qrSizePx}" height="${qrSizePx}" style="display:inline-block;background:#fff;border:1px solid #e2e8f0;padding:2px" />
              <div style="font-size:9px">${escapeReceiptHtml(qrCaption)}</div>
            </div>`
          : qrSvg
            ? `<div style="text-align:center;margin:6px 0">
                <svg width="${qrSizePx}" height="${qrSizePx}" viewBox="-2 -2 ${qrSvg.size + 4} ${qrSvg.size + 4}" xmlns="http://www.w3.org/2000/svg" style="display:inline-block;background:#fff">
                  <rect x="-2" y="-2" width="${qrSvg.size + 4}" height="${qrSvg.size + 4}" fill="#ffffff"/>
                  <path d="${qrSvg.path}" fill="#000000"/>
                </svg>
                <div style="font-size:9px">${escapeReceiptHtml(qrCaption)}</div>
              </div>`
            : ''
      }
      <div style="text-align:center;margin-top:6px;font-size:9px">Thank you for shopping with us!</div>
    </div>`;
    printThermalReceiptDocument(`${receipt.receiptNo} (${thermalWidth}mm)`, html, thermalWidth);
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={isCreditNote ? 'KRA Credit Note' : 'POS Sale Receipt'}
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-2xl mx-auto w-full flex-1 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {isFiscalized
                  ? isCreditNote
                    ? 'KRA Credit Note'
                    : 'Compliant KRA Tax Invoice'
                  : isCreditNote
                    ? 'Provisional Credit Receipt'
                    : 'Provisional Receipt'}
              </h3>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                  isFiscalized
                    ? 'bg-[#ECF9F0] text-[#248F3B]'
                    : complianceBadge.canonicalStatus === 'rejected'
                      ? 'bg-red-50 text-[#D92B2B]'
                      : 'bg-amber-50 text-[#D97706]'
                }`}
              >
                {complianceBadge.badgeText}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-mono">{receipt.receiptNo}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs font-mono bg-[#F5F7FA]">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            {isCreditNote && (
              <div className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] text-amber-950 space-y-0.5 text-center">
                <p className="font-extrabold tracking-wide">CREDIT NOTE (rcptTyCd: R)</p>
                <p className="text-[10px]">
                  Original CU Inv No: <strong>{resolvedOrigCuInv || '—'}</strong>
                </p>
                {resolvedRefundReason && (
                  <p className="text-[10px]">
                    Reason: <strong>{resolvedRefundReason.label}</strong>
                    {receipt.refundRestocked === false ? ' (No Stock Restock)' : ''}
                  </p>
                )}
              </div>
            )}

            <div className="text-center border-b border-dashed border-slate-300 pb-2.5">
              <p className="text-sm font-bold text-slate-900">{receipt.shopName}</p>
              {receipt.location && <p className="text-[11px] text-slate-500">{receipt.location}</p>}
              {receipt.shopPhone && (
                <p className="text-[11px] text-slate-700">TEL: {receipt.shopPhone}</p>
              )}
              {receipt.kraPin && (
                <p className="text-[11px] font-semibold text-slate-800">PIN: {receipt.kraPin}</p>
              )}
              <p className="text-[11px] text-slate-500 mt-1">
                {kraTimestamp.dateLabel} {kraTimestamp.timeLabel} · Cashier: {receipt.cashierName}
              </p>
            </div>

            {(receiptCustomerFirstName || receipt.customerKraPin) && (
              <div className="border-b border-dashed border-slate-200 pb-2 text-[11px] text-slate-700 space-y-0.5">
                {receiptCustomerFirstName && (
                  <div className="flex justify-between">
                    <span>Customer</span>
                    <span className="font-semibold">
                      {receiptCustomerFirstName}
                      {receipt.customerPhone ? ` · ${receipt.customerPhone}` : ''}
                    </span>
                  </div>
                )}
                {receipt.customerKraPin && (
                  <div className="flex justify-between">
                    <span>Customer PIN</span>
                    <span className="font-semibold">{receipt.customerKraPin}</span>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              {receipt.lines.map((line, i) => {
                const signedQty = isCreditNote ? -Math.abs(line.qty) : line.qty;
                const signedLineTotal = isCreditNote ? -Math.abs(line.lineTotal) : line.lineTotal;
                return (
                  <div key={`${line.name}-${i}`} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ProductThumbnail
                        title={line.name}
                        imageUrl={line.imageUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {line.name}{' '}
                          {line.taxTyCd && (
                            <span className="text-[10px] font-bold text-slate-500">
                              [{line.taxTyCd}]
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {formatQty(signedQty)} {line.unit} × {formatMoney(Math.abs(line.unitPrice))}
                        </p>
                      </div>
                    </div>
                    <span className="font-semibold text-slate-900 shrink-0 tabular-nums">
                      {formatMoney(signedLineTotal)}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1">
              {bandSummary.map((b) => (
                <div key={b.band} className="flex justify-between text-[10px] text-slate-500">
                  <span>
                    Tax Band [{b.band}] ({b.label})
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(b.base)} · VAT {formatMoney(b.tax)}
                  </span>
                </div>
              ))}
              {(totalTax !== 0 || receipt.lines.some((l) => l.taxTyCd === 'B' || l.taxTyCd === 'E')) && (
                <>
                  <div className="flex justify-between text-[11px] text-slate-600 pt-0.5">
                    <span>Taxable Base (Ex-VAT)</span>
                    <span className="tabular-nums">{formatMoney(totalTaxable)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600">
                    <span>Output VAT / Tax</span>
                    <span className="tabular-nums">{formatMoney(totalTax)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between text-sm font-bold text-slate-900 pt-0.5">
                <span>{isCreditNote ? 'TOTAL REFUND' : 'TOTAL'}</span>
                <span className="tabular-nums">{formatMoney(signedGrandTotal)}</span>
              </div>
              {showLoyaltySummary && (
                <div className="border-t border-dotted border-slate-200 pt-1 text-[11px] text-slate-700 space-y-0.5">
                  <div className="flex justify-between"><span>Points earned</span><strong>+{Math.max(0, Number(receipt.loyaltyPointsEarned || 0))}</strong></div>
                  <div className="flex justify-between"><span>New points balance</span><strong>{Math.max(0, Number(receipt.loyaltyPointsBalance || 0))}</strong></div>
                </div>
              )}
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>{isCreditNote ? 'Refund Method' : 'Tender'}</span>
                <span className="uppercase font-semibold">
                  {paymentMeta.label} ({paymentMeta.kraCode})
                </span>
              </div>
              {receipt.paymentProvider && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Channel</span>
                  <span>{receipt.paymentProvider}</span>
                </div>
              )}
              {receipt.paymentReference && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Ref / Auth</span>
                  <span className="font-semibold">{receipt.paymentReference}</span>
                </div>
              )}
              {splitBreakdownLines.length > 0 && (
                <div className="border-t border-dotted border-slate-200 pt-1 space-y-0.5">
                  {splitBreakdownLines.map((s) => (
                    <div key={s.label} className="flex justify-between text-[11px] text-slate-600">
                      <span>Split · {s.label}</span>
                      <span className="tabular-nums">{formatMoney(s.amount)}</span>
                    </div>
                  ))}
                </div>
              )}
              {receipt.settlementStatus && (
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-600">Bank Settlement</span>
                  <span
                    className={`font-bold uppercase ${
                      receipt.settlementStatus === 'pending_clearance'
                        ? 'text-[#B45309]'
                        : 'text-[#248F3B]'
                    }`}
                  >
                    {receipt.settlementStatus === 'pending_clearance'
                      ? 'Pending Clearance'
                      : 'Verified Received'}
                  </span>
                </div>
              )}
              {receipt.creditDueDate && (
                <div className="flex justify-between text-[11px] text-slate-600">
                  <span>Payment Due Date</span>
                  <span className="font-semibold">{formatDisplayDate(receipt.creditDueDate)}</span>
                </div>
              )}
              {changeDue > 0 && (
                <div className="flex justify-between text-[11px] font-bold text-[#2EAB48]">
                  <span>Change Due</span>
                  <span>{formatMoney(changeDue)}</span>
                </div>
              )}
            </div>

            {(isFiscalized || hasEtimsActive || receipt.paymentQrPayload) && (
              <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-2">
                {isFiscalized && receipt.etims ? (
                  <div className="space-y-0.5 text-[10px] text-slate-700">
                    <p className="font-bold text-slate-900 text-center">
                      KRA SCU INFORMATION
                    </p>
                    <div className="flex justify-between">
                      <span>Date: {kraTimestamp.dateLabel}</span>
                      <span>Time: {kraTimestamp.timeLabel}</span>
                    </div>
                    <p>SCU ID: <strong>{receipt.etims.sdc_id || '—'}</strong></p>
                    <p>CU Invoice No: <strong>{receipt.etims.cu_invc_no || '—'}</strong></p>
                    {receipt.etims.intrl_data && (
                      <p className="break-all">
                        Internal Data: {formatKraHyphenatedCode(receipt.etims.intrl_data)}
                      </p>
                    )}
                    {receipt.etims.rcpt_sign && (
                      <p className="break-all">
                        Receipt Sign: {formatKraHyphenatedCode(receipt.etims.rcpt_sign)}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[10px] font-bold text-[#B45309] text-center">
                    {complianceBadge.documentTitle}
                    <span className="block font-normal mt-0.5">{complianceBadge.bannerText}</span>
                    {receipt.etims?.error_message ? (
                      <span className="block font-normal mt-0.5 text-[#D92B2B]">{receipt.etims.error_message}</span>
                    ) : null}
                  </div>
                )}

                {(qrDataUrl || receipt.etims?.qr_url || receipt.paymentQrPayload) && (
                  <div className="flex flex-col items-center gap-1 pt-1">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={receipt.etims?.qr_url ? 'KRA eTIMS Verification QR Code' : 'Payment QR Code'}
                        width={112}
                        height={112}
                        className="bg-white rounded-lg border border-slate-200 p-1"
                      />
                    ) : (
                      <QrSvgGraphic
                        value={receipt.etims?.qr_url || receipt.paymentQrPayload || ''}
                        label="Verification QR Code"
                        sizePx={112}
                      />
                    )}
                    <span className="text-[10px] text-slate-500">
                      {receipt.etims?.qr_url ? 'Scan to Verify KRA eTIMS' : 'Scan to Pay QR'}
                    </span>
                  </div>
                )}
              </div>
            )}

            <p className="text-center text-[10px] text-slate-500 pt-1">
              Thank you for shopping with us!
            </p>
          </div>

          {!onOpenCreditNote && confirmCredit && canCreditNote && receipt.receiptId && onIssueCreditNote && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-2 font-sans">
              <p className="text-xs font-bold text-amber-950">
                Issue KRA Credit Note (Returns Stock &amp; Reverses Output VAT)
              </p>
              <input
                type="text"
                value={creditReason}
                onChange={(e) => setCreditReason(e.target.value)}
                placeholder="Reason (e.g. Customer return / Wrong item)"
                className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCredit(false)}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    await onIssueCreditNote(receipt.receiptId!, creditReason.trim() || 'Customer return');
                    setConfirmCredit(false);
                    setCreditReason('');
                  }}
                  className="px-3 py-1 rounded-lg bg-[#D97706] text-white text-xs font-semibold"
                >
                  {saving ? 'Issuing...' : 'Confirm Credit Note'}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-white">
          {canFiscalize && receipt.receiptId && onFiscalize && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onFiscalize(receipt.receiptId!)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] text-xs font-semibold text-[#248F3B] hover:bg-[#DDF5E4] min-h-[38px]"
            >
              <QrCode className="w-3.5 h-3.5" />
              Fiscalize eTIMS
            </button>
          )}
          {canCreditNote && !confirmCredit && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (onOpenCreditNote) {
                  onOpenCreditNote(receipt);
                } else {
                  setConfirmCredit(true);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-xs font-semibold text-[#B45309] hover:bg-amber-100 min-h-[38px]"
            >
              <FileWarning className="w-3.5 h-3.5" />
              Issue Credit Note
            </button>
          )}
          <a
            href={`https://wa.me/?text=${encodeURIComponent(buildPlainText())}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              navigator.clipboard?.writeText(buildPlainText());
              onNotify('Receipt formatted for WhatsApp and copied to clipboard');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] text-xs font-semibold text-[#248F3B] hover:bg-[#DDF5E4] min-h-[38px]"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            WhatsApp Receipt
          </a>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(buildPlainText());
              onNotify('Receipt text copied');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Text
          </button>
          <div className="inline-flex rounded-xl border border-slate-300 overflow-hidden text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setThermalWidth(80)}
              className={`px-2.5 py-1.5 ${
                thermalWidth === 80 ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'
              }`}
            >
              80mm
            </button>
            <button
              type="button"
              onClick={() => setThermalWidth(58)}
              className={`px-2.5 py-1.5 ${
                thermalWidth === 58 ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'
              }`}
            >
              58mm
            </button>
          </div>
          <button
            type="button"
            onClick={handlePrintThermal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <Printer className="w-3.5 h-3.5" />
            Print ({thermalWidth}mm)
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export interface CreditNoteModalProps {
  open: boolean;
  receipt: PosReceiptData | null;
  existingSales: VendorSale[];
  etimsConfig: EtimsVendorConfig;
  saving: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    receipt_id: string;
    rfd_rsn_cd: KraRefundReasonCode;
    reason: string;
    refund_payment_method: SalePaymentMethod;
    items: Array<{ sale_id?: string; sku_id?: string; qty: number }>;
  }) => Promise<void>;
}

export const CreditNoteModal: React.FC<CreditNoteModalProps> = ({
  open,
  receipt,
  existingSales,
  etimsConfig,
  saving,
  onClose,
  onSubmit,
}) => {
  const [rfdRsnCd, setRfdRsnCd] = useState<KraRefundReasonCode>('06');
  const [reasonNote, setReasonNote] = useState('');
  const [refundMethod, setRefundMethod] = useState<SalePaymentMethod>('cash');
  const [lineQtys, setLineQtys] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const lineRows = useMemo(() => {
    if (!receipt) return [];
    const origReceiptId = receipt.receiptId || '';
    const priorCredits = origReceiptId
      ? existingSales.filter(
          (s) => s.rcpt_ty_cd === 'R' && s.credit_note_of_receipt_id === origReceiptId
        )
      : [];
    const refundedMap = new Map<string, number>();
    for (const cr of priorCredits) {
      const key = cr.credit_note_of_sale_id || cr.sku_id;
      refundedMap.set(key, (refundedMap.get(key) || 0) + Math.abs(cr.qty));
    }
    return receipt.lines.map((line, idx) => {
      const key = line.saleId || line.skuId || `line_${idx}`;
      const already =
        (line.saleId ? refundedMap.get(line.saleId) : undefined) ??
        (line.skuId ? refundedMap.get(line.skuId) : undefined) ??
        0;
      const origQty = Math.abs(line.qty);
      const remainingQty = Math.max(0, Math.round((origQty - already) * 1000) / 1000);
      return {
        key,
        saleId: line.saleId,
        skuId: line.skuId,
        name: line.name,
        unit: line.unit,
        unitPrice: Math.abs(line.unitPrice),
        origQty,
        remainingQty,
        taxTyCd: line.taxTyCd || 'B',
      };
    });
  }, [existingSales, receipt]);

  useEffect(() => {
    if (open && receipt) {
      setRfdRsnCd('06');
      setReasonNote('');
      setRefundMethod(
        receipt.paymentMethod === 'split' || receipt.paymentMethod === 'credit'
          ? 'cash'
          : receipt.paymentMethod || 'cash'
      );
      const initQtys: Record<string, string> = {};
      for (const r of lineRows) {
        initQtys[r.key] = r.remainingQty > 0 ? String(r.remainingQty) : '0';
      }
      setLineQtys(initQtys);
      setError('');
    }
  }, [open, receipt, lineRows]);

  if (!open || !receipt || !receipt.receiptId) return null;

  const reasonSpec = getKraRefundReasonSpec(rfdRsnCd);
  const etimsActive = etimsConfig.mode !== 'disabled' && isValidKraPin(etimsConfig.tin);
  const hasSignedOriginal = Boolean(
    receipt.etims?.cu_invc_no &&
      (receipt.etims.status === 'fiscalized' || receipt.etims.status === 'vscu_signed')
  );
  const blockedByUnsignedOriginal = etimsActive && !hasSignedOriginal;
  const totalRefundAmount = lineRows.reduce((acc, r) => {
    const q = Math.max(0, Math.min(r.remainingQty, Number(lineQtys[r.key] || 0) || 0));
    return acc + Math.round(q * r.unitPrice * 100) / 100;
  }, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (blockedByUnsignedOriginal) {
      setError('Original receipt must be fiscalized with a KRA CU Invoice Number first.');
      return;
    }
    const selectedItems = lineRows
      .map((r) => ({
        sale_id: r.saleId,
        sku_id: r.skuId,
        qty: Math.round(Math.max(0, Number(lineQtys[r.key] || 0) || 0) * 1000) / 1000,
        remaining: r.remainingQty,
        name: r.name,
      }))
      .filter((x) => x.qty > 0);

    if (selectedItems.length === 0) {
      setError('Enter a refund quantity greater than 0 for at least one line item.');
      return;
    }
    for (const item of selectedItems) {
      if (item.qty > item.remaining + 0.0001) {
        setError(`Cannot refund more than ${item.remaining} remaining unit(s) of "${item.name}".`);
        return;
      }
    }

    try {
      await onSubmit({
        receipt_id: receipt.receiptId!,
        rfd_rsn_cd: rfdRsnCd,
        reason: reasonNote.trim() || reasonSpec.label,
        refund_payment_method: refundMethod,
        items: selectedItems.map(({ sale_id, sku_id, qty }) => ({
          ...(sale_id ? { sale_id } : {}),
          ...(sku_id ? { sku_id } : {}),
          qty,
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue Credit Note');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Issue KRA eTIMS Credit Note"
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-3xl mx-auto w-full flex-1 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileWarning className="w-4 h-4 text-[#D97706]" />
              Issue KRA Credit Note
            </h3>
            <p className="text-xs text-slate-500 font-mono">
              Receipt {receipt.receiptNo}
              {receipt.etims?.cu_invc_no ? ` · CU Inv #${receipt.etims.cu_invc_no}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close credit note dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs flex-1 min-h-0">
          {blockedByUnsignedOriginal && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[#D92B2B] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Original receipt is not fiscalized yet</p>
                <p className="text-[11px]">
                  KRA eTIMS requires a signed original CU Invoice Number before submitting a Credit Note. Sync your eTIMS queue first.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[#D92B2B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                KRA Refund Reason Code (rfdRsnCd) *
              </label>
              <select
                value={rfdRsnCd}
                onChange={(e) => setRfdRsnCd(normalizeKraRefundReasonCode(e.target.value))}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-semibold text-slate-900"
              >
                {KRA_REFUND_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1">{reasonSpec.description}</p>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Refund Payout Method
              </label>
              <select
                value={refundMethod}
                onChange={(e) => setRefundMethod(e.target.value as SalePaymentMethod)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-semibold text-slate-900"
              >
                <option value="cash">Cash (01)</option>
                <option value="mpesa">M-Pesa (05)</option>
                <option value="bank_transfer">Bank Transfer (06)</option>
                <option value="card">Bank Card Reversal (04)</option>
              </select>
            </div>
          </div>

          {!reasonSpec.restocksInventory && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 text-[11px] font-semibold">
              Damaged / Wasted Goods ({reasonSpec.code}) — returned quantity will NOT be added back to sellable inventory.
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="font-bold text-slate-700 uppercase tracking-wide text-[11px]">
                Select Partial or Full Refund Quantities
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, string> = {};
                    for (const r of lineRows) next[r.key] = String(r.remainingQty);
                    setLineQtys(next);
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Full Refund
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, string> = {};
                    for (const r of lineRows) next[r.key] = '0';
                    setLineQtys(next);
                  }}
                  className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Zero All
                </button>
              </div>
            </div>

            <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/70">
              {lineRows.map((row) => {
                const qtyNum = Math.max(
                  0,
                  Math.min(row.remainingQty, Number(lineQtys[row.key] || 0) || 0)
                );
                const lineAmt = Math.round(qtyNum * row.unitPrice * 100) / 100;
                return (
                  <div
                    key={row.key}
                    className="p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900 truncate">
                        {row.name}{' '}
                        <span className="text-[10px] text-slate-500">[{row.taxTyCd}]</span>
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Sold {formatQty(row.origQty)} {row.unit} · Remaining refundable:{' '}
                        <strong>{formatQty(row.remainingQty)}</strong> @ {formatMoney(row.unitPrice)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={0}
                        max={row.remainingQty}
                        step="any"
                        disabled={row.remainingQty <= 0}
                        value={lineQtys[row.key] ?? '0'}
                        onChange={(e) =>
                          setLineQtys((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                        aria-label={`Refund quantity for ${row.name}`}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-right font-mono font-bold"
                      />
                      <span className="w-24 text-right font-mono font-bold text-slate-900 tabular-nums">
                        -{formatMoney(lineAmt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Optional Note (Customer / Audit Reference)
            </label>
            <input
              type="text"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder={`e.g. ${reasonSpec.label}`}
              className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between">
            <span className="font-semibold text-slate-700">Credit Note Total Refund</span>
            <span className="text-base font-extrabold font-mono text-[#D97706] tabular-nums">
              -{formatMoney(totalRefundAmount)}
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || blockedByUnsignedOriginal || totalRefundAmount <= 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#D97706] hover:bg-[#B45309] text-white text-xs font-bold disabled:opacity-50"
            >
              <FileWarning className="w-3.5 h-3.5" />
              {saving ? 'Issuing Credit Note...' : 'Submit KRA Credit Note'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const StaffManagerModal: React.FC<{
  open: boolean;
  staff: VendorStaffMember[];
  saving: boolean;
  entitlements?: BusinessEntitlementSummary | null;
  onGoToPlans?: () => void;
  onClose: () => void;
  onSaveStaff: (payload: {
    action: 'save' | 'delete';
    id?: string;
    name?: string;
    role?: VendorStaffRole;
    pin?: string;
    active?: boolean;
  }) => Promise<void>;
  onLockToCashier: (member: VendorStaffMember) => void;
  onIssueCredentials?: (member: VendorStaffMember) => Promise<{ company_id: string; password: string }>;
}> = ({ open, staff, saving, entitlements, onGoToPlans, onClose, onSaveStaff, onLockToCashier, onIssueCredentials }) => {
  const [editId, setEditId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<VendorStaffRole>('cashier');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [quotaError, setQuotaError] = useState(false);
  // Company sign-in credentials are shown once, then cleared from the screen.
  const [issued, setIssued] = useState<{ name: string; company_id: string; password: string } | null>(null);
  const [issueError, setIssueError] = useState('');
  const [issuingId, setIssuingId] = useState('');

  if (!open) return null;

  const issueCredentials = async (member: VendorStaffMember) => {
    if (!onIssueCredentials) return;
    setIssueError('');
    setIssuingId(member.id);
    try {
      const res = await onIssueCredentials(member);
      setIssued({ name: member.name, company_id: res.company_id, password: res.password });
    } catch (err) {
      setIssued(null);
      setIssueError(err instanceof Error ? err.message : 'Could not issue a company ID');
    } finally {
      setIssuingId('');
    }
  };

  const resetForm = () => {
    setEditId('');
    setName('');
    setRole('cashier');
    setPin('');
    setError('');
    setQuotaError(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Enter staff member name');
      return;
    }
    if (!editId && !/^\d{4}$/.test(pin.trim())) {
      setError('Enter a 4-digit numeric PIN');
      return;
    }
    if (pin.trim() && !/^\d{4}$/.test(pin.trim())) {
      setError('PIN must be exactly 4 digits');
      return;
    }
    try {
      await onSaveStaff({
        action: 'save',
        ...(editId ? { id: editId } : {}),
        name: name.trim(),
        role,
        ...(pin.trim() ? { pin: pin.trim() } : {}),
        active: true,
      });
      resetForm();
    } catch (err) {
      const isQuota =
        (err instanceof ApiHttpError && err.status === 402) ||
        (err instanceof Error && /upgrade|plan allows|single-user/i.test(err.message));
      setQuotaError(isQuota);
      setError(err instanceof Error ? err.message : 'Failed to save staff member');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Shop Staff and 4-Digit Till PINs"
    >
      {(issued || issueError) && (
        <div role="status" className="max-w-4xl mx-auto w-full px-5 pt-4">
          {issued && (
            <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] p-4 space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                Company ID for {issued.name}
              </p>
              <p className="text-sm font-mono text-slate-900">
                ID: <span data-testid="issued-company-id">{issued.company_id}</span>
              </p>
              <p className="text-sm font-mono text-slate-900">
                Password: <span data-testid="issued-password">{issued.password}</span>
              </p>
              <p className="text-xs text-slate-600">
                Shown once. Give both to {issued.name} now. Issuing a new ID later replaces this one.
              </p>
              <button
                type="button"
                onClick={() => setIssued(null)}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-800 font-semibold"
              >
                Done, hide these
              </button>
            </div>
          )}
          {issueError && <p className="text-sm text-red-600">{issueError}</p>}
        </div>
      )}
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-4xl mx-auto w-full flex-1 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#2EAB48]" />
              Shop Staff &amp; 4-Digit Till PINs
            </h3>
            <p className="text-xs text-slate-500">
              Add cashiers or managers. Cashiers are restricted to Quick POS &amp; receipt generation only.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close staff modal"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 flex-1 min-h-0">
          {entitlements && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                entitlements.exempt
                  ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B]'
                  : entitlements.max_users !== null && entitlements.max_users <= 1
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
            >
              <div className="space-y-0.5">
                <p className="font-bold">
                  {entitlements.exempt
                    ? `EXEMPT · Unlimited Staff & Tills (${
                        entitlements.exempt_reason === 'admin' ? 'Admin' : 'Test Account'
                      })`
                    : `${entitlements.effective_tier.toUpperCase()} Plan Staff Quota`}
                </p>
                {!entitlements.exempt && (
                  <p className="text-[11px] font-mono tabular-nums">
                    Users/Tills: {entitlements.active_cashier_count} / {entitlements.max_users ?? '∞'} · Managers:{' '}
                    {entitlements.active_manager_count} / {entitlements.max_managers ?? '∞'}
                  </p>
                )}
              </div>
              {!entitlements.exempt && onGoToPlans && (
                <button
                  type="button"
                  onClick={onGoToPlans}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 shrink-0"
                >
                  Upgrade Plan
                </button>
              )}
            </div>
          )}

          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Configured Staff ({staff.length})
            </h4>
            {staff.some((m) => m.status === 'paused_by_downgrade') && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950">
                Extra cashiers or managers paused after plan expiry retain their 4-digit PINs and sales history, and are automatically restored when your subscription is renewed.
              </div>
            )}
            {staff.length === 0 ? (
              <p className="text-xs text-slate-500 rounded-xl border border-dashed border-slate-300 p-4 text-center">
                No cashiers added yet. Add a 4-digit PIN below to lock counter devices to Cashier Mode.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {staff.map((m) => {
                  const isPausedByDowngrade = m.status === 'paused_by_downgrade';
                  return (
                  <div
                    key={m.id}
                    className={`p-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
                      isPausedByDowngrade ? 'bg-amber-50/40' : ''
                    }`}
                  >
                    <div>
                      <p className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>{m.name}</span>
                        <span className="font-semibold text-[#2EAB48] uppercase text-[10px]">
                          {m.role}
                        </span>
                        {isPausedByDowngrade && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-bold uppercase text-[10px]">
                            Paused (Plan Limit)
                          </span>
                        )}
                      </p>
                      <p className="text-slate-500">
                        {isPausedByDowngrade
                          ? 'Paused by downgrade (auto-restores on renewal)'
                          : m.active
                          ? 'Active PIN enabled'
                          : 'Inactive'}{' '}
                        · Added {new Date(m.created).toLocaleDateString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {m.active && !isPausedByDowngrade && (
                        <button
                          type="button"
                          onClick={() => onLockToCashier(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#ECF9F0] border border-[#BCE6C6] text-[#248F3B] font-semibold hover:bg-[#DDF5E4]"
                        >
                          <Lock className="w-3 h-3" />
                          Switch Counter
                        </button>
                      )}
                      {onIssueCredentials && (
                        <button
                          type="button"
                          onClick={() => void issueCredentials(m)}
                          disabled={issuingId === m.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-60"
                        >
                          {issuingId === m.id ? 'Issuing...' : 'Issue company ID'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditId(m.id);
                          setName(m.name);
                          setRole(m.role);
                          setPin('');
                        }}
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 font-medium"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onSaveStaff({ action: 'delete', id: m.id })}
                        aria-label={`Remove ${m.name}`}
                        className="p-1.5 rounded-xl border border-slate-200 text-slate-400 hover:text-[#D92B2B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3"
          >
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5 text-[#2EAB48]" />
              {editId ? 'Update Staff Member' : 'Add Cashier / Manager'}
            </h4>
            {error && (
              <div className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-1.5">
                <p>{error}</p>
                {quotaError && onGoToPlans && (
                  <button
                    type="button"
                    onClick={onGoToPlans}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#D92B2B] text-white text-[11px] font-bold hover:opacity-90"
                  >
                    View Subscription Plans
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Staff Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Faith Wanjiku"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as VendorStaffRole)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                >
                  <option value="cashier">Cashier (Quick POS Only)</option>
                  <option value="manager">Manager (Full Access)</option>
                  <option value="accountant">Accountant (Read-Only ERP &amp; Summary)</option>
                  <option value="auditor">Auditor (Read-Only Statements &amp; Audit)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  4-Digit PIN {editId ? '(Optional)' : '*'}
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D+/g, '').slice(0, 4))}
                  placeholder="e.g. 1234"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono tracking-widest"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              {editId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                >
                  Cancel Edit
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : editId ? 'Update Staff' : 'Save Staff PIN'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export const PinSwitchModal: React.FC<{
  open: boolean;
  isLocked: boolean;
  activeCashierName?: string;
  onClose: () => void;
  onVerify: (payload: { pin?: string; password?: string }) => Promise<void>;
}> = ({ open, isLocked, activeCashierName, onClose, onVerify }) => {
  const [mode, setMode] = useState<'pin' | 'password'>('pin');
  const [pin, setPin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (mode === 'pin' && !/^\d{4}$/.test(pin.trim())) {
      setError('Enter a 4-digit Till PIN');
      return;
    }
    if (mode === 'password' && !password) {
      setError('Enter the shop Owner account password');
      return;
    }
    setBusy(true);
    try {
      await onVerify(mode === 'pin' ? { pin: pin.trim() } : { password });
      setPin('');
      setPassword('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Switch Cashier or Unlock Owner Mode"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-[#0A0A0A] rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-lg mx-auto my-auto w-full p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              {isLocked ? (
                <Unlock className="w-4 h-4 text-[#2EAB48]" />
              ) : (
                <Lock className="w-4 h-4 text-[#2EAB48]" />
              )}
              {isLocked ? 'Switch Cashier / Unlock' : 'Lock Counter with Till PIN'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isLocked
                ? `Active till operator: ${activeCashierName}. Enter a Manager PIN or Owner password to restore full access, or another Cashier PIN to switch shift.`
                : 'Enter a Cashier 4-digit PIN (e.g. 1234) to lock this device strictly to the Quick POS counter.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PIN modal"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMode('pin');
              setError('');
            }}
            className={`py-2 px-3 rounded-xl border text-xs font-semibold ${
              mode === 'pin'
                ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            4-Digit Till PIN
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('password');
              setError('');
            }}
            className={`py-2 px-3 rounded-xl border text-xs font-semibold ${
              mode === 'password'
                ? 'bg-[#2EAB48] border-[#2EAB48] text-white'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            Owner Password
          </button>
        </div>

        {error && (
          <p className="text-xs text-[#D92B2B] bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {mode === 'pin' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              4-Digit Staff PIN
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              autoFocus
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D+/g, '').slice(0, 4))}
              placeholder="••••"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-center font-mono text-lg tracking-widest"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Shop Owner Account Password
            </label>
            <input
              type="password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter account password"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {busy ? 'Checking...' : isLocked ? 'Verify & Switch' : 'Lock Counter'}
          </button>
        </div>
      </form>
    </div>
  );
};

export const EditSaleModal: React.FC<{
  sale: VendorSale | null;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_price: number;
    date: string;
    note: string;
    payment_method: SalePaymentMethod;
    cash_amount?: number;
    mpesa_amount?: number;
    card_amount?: number;
    wallet_amount?: number;
    bank_amount?: number;
    payment_provider?: string;
    payment_reference?: string;
    bank_rail?: BankTransferRail;
    settlement_status?: BankSettlementStatus;
    customer_name?: string;
    customer_phone?: string;
    customer_kra_pin?: string;
    credit_due_date?: string;
    paid: boolean;
  }) => Promise<void>;
}> = ({ sale, saving, onClose, onSave }) => {
  const [qty, setQty] = useState(sale ? String(sale.qty) : '1');
  const [unitPrice, setUnitPrice] = useState(sale ? String(sale.unit_price) : '0');
  const [date, setDate] = useState(sale?.date || '');
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>(
    sale?.payment_method || 'cash'
  );
  const [paymentProvider, setPaymentProvider] = useState(sale?.payment_provider || '');
  const [paymentReference, setPaymentReference] = useState(sale?.payment_reference || '');
  const [bankRail, setBankRail] = useState<BankTransferRail>(sale?.bank_rail || 'PesaLink');
  const [settlementStatus, setSettlementStatus] = useState<BankSettlementStatus>(
    sale?.settlement_status || 'verified'
  );
  const [customerName, setCustomerName] = useState(sale?.customer_name || '');
  const [customerPhone, setCustomerPhone] = useState(sale?.customer_phone || '');
  const [customerKraPin, setCustomerKraPin] = useState(sale?.customer_kra_pin || '');
  const [creditDueDate, setCreditDueDate] = useState(sale?.credit_due_date || '');
  const [note, setNote] = useState(sale?.note || '');
  const [paid, setPaid] = useState(sale?.paid !== false);

  React.useEffect(() => {
    if (sale) {
      setQty(String(sale.qty));
      setUnitPrice(String(sale.unit_price));
      setDate(sale.date);
      setPaymentMethod(sale.payment_method || 'cash');
      setPaymentProvider(sale.payment_provider || '');
      setPaymentReference(sale.payment_reference || '');
      setBankRail(sale.bank_rail || 'PesaLink');
      setSettlementStatus(sale.settlement_status || 'verified');
      setCustomerName(sale.customer_name || '');
      setCustomerPhone(sale.customer_phone || '');
      setCustomerKraPin(sale.customer_kra_pin || '');
      setCreditDueDate(sale.credit_due_date || '');
      setNote(sale.note || '');
      setPaid(sale.paid !== false);
    }
  }, [sale]);

  if (!sale) return null;

  const isFiscalLocked =
    sale.etims?.status === 'fiscalized' ||
    sale.etims?.status === 'vscu_signed' ||
    sale.etims?.status === 'credit_note' ||
    sale.rcpt_ty_cd === 'R';

  const total = Math.max(0, Number(qty || 0)) * Math.max(0, Number(unitPrice || 0));

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Sale Entry"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (isFiscalLocked) return;
          await onSave({
            action: 'update',
            id: sale.id,
            qty: Math.max(0.01, Number(qty || 1)),
            unit_price: Math.max(0, Number(unitPrice || 0)),
            date,
            note: note.trim(),
            payment_method: paymentMethod,
            payment_provider: paymentProvider.trim() || undefined,
            payment_reference: paymentReference.trim().toUpperCase() || undefined,
            ...(paymentMethod === 'bank_transfer'
              ? { bank_rail: bankRail, settlement_status: settlementStatus }
              : {}),
            customer_name: customerName.trim() || undefined,
            customer_phone: customerPhone.trim() || undefined,
            customer_kra_pin: customerKraPin.trim().toUpperCase() || undefined,
            ...(paymentMethod === 'credit' && creditDueDate
              ? { credit_due_date: creditDueDate }
              : {}),
            paid: paymentMethod === 'credit' ? paid : true,
          });
        }}
        className="bg-white dark:bg-[#0A0A0A] rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-2xl mx-auto my-auto w-full p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Edit Sale Record</h3>
            <p className="text-xs text-slate-500">
              {sale.sku_name} (Stock reconciles automatically)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit sale"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isFiscalLocked && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2">
            <Lock className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">KRA eTIMS Fiscalized Receipt Locked</p>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Fiscalized KRA receipts cannot be altered directly. Open the Receipt and choose{' '}
                <strong>Credit Note</strong> to reverse stock and VAT cleanly.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
            <input
              type="number"
              min="0.01"
              step="any"
              disabled={isFiscalLocked}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Unit Price (KES)
            </label>
            <input
              type="number"
              min="0"
              step="any"
              disabled={isFiscalLocked}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
            <input
              type="date"
              disabled={isFiscalLocked}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Payment</label>
            <select
              disabled={isFiscalLocked}
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs bg-white disabled:bg-slate-100"
            >
              <option value="cash">Cash</option>
              <option value="mpesa">M-Pesa</option>
              <option value="card">Bank Card (Visa/Mastercard)</option>
              <option value="wallet_qr">Wallet / Scan QR</option>
              <option value="bank_transfer">Bank Transfer / PesaLink</option>
              <option value="split">Split / Mixed Tender</option>
              <option value="credit">Credit</option>
            </select>
          </div>
        </div>

        {(paymentMethod === 'card' ||
          paymentMethod === 'wallet_qr' ||
          paymentMethod === 'bank_transfer' ||
          paymentMethod === 'mpesa') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Provider / Bank
              </label>
              <input
                type="text"
                disabled={isFiscalLocked}
                value={paymentProvider}
                onChange={(e) => setPaymentProvider(e.target.value)}
                placeholder="e.g. Visa, KCB, Apple Pay"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Ref / Auth Code
              </label>
              <input
                type="text"
                disabled={isFiscalLocked}
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g. RRN / M-Pesa Code"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-mono disabled:bg-slate-100"
              />
            </div>
          </div>
        )}

        {paymentMethod === 'bank_transfer' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Transfer Rail
              </label>
              <select
                disabled={isFiscalLocked}
                value={bankRail}
                onChange={(e) => setBankRail(e.target.value as BankTransferRail)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs bg-white disabled:bg-slate-100"
              >
                <option value="PesaLink">PesaLink (Instant)</option>
                <option value="Internal Transfer">Internal Bank Transfer</option>
                <option value="EFT">EFT</option>
                <option value="RTGS">RTGS</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Settlement Status
              </label>
              <select
                disabled={isFiscalLocked}
                value={settlementStatus}
                onChange={(e) => setSettlementStatus(e.target.value as BankSettlementStatus)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs bg-white disabled:bg-slate-100"
              >
                <option value="verified">Verified Received</option>
                <option value="pending_clearance">Pending Clearance</option>
              </select>
            </div>
          </div>
        )}

        {paymentMethod === 'credit' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                disabled={isFiscalLocked}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs disabled:bg-slate-100"
              />
              <input
                type="text"
                disabled={isFiscalLocked}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Customer phone (optional)"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs disabled:bg-slate-100"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
              <input
                type="date"
                disabled={isFiscalLocked}
                value={creditDueDate}
                onChange={(e) => setCreditDueDate(e.target.value)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-mono disabled:bg-slate-100"
              />
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isFiscalLocked}
                  checked={paid}
                  onChange={(e) => setPaid(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#2EAB48]"
                />
                Credit Settled / Paid
              </label>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Buyer KRA PIN (Optional)
          </label>
          <input
            type="text"
            disabled={isFiscalLocked}
            value={customerKraPin}
            onChange={(e) => setCustomerKraPin(e.target.value.toUpperCase())}
            placeholder="e.g. A001234567B"
            className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-mono uppercase disabled:bg-slate-100"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Note</label>
          <input
            type="text"
            disabled={isFiscalLocked}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs disabled:bg-slate-100"
          />
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-200">
          <span className="text-xs font-bold text-slate-900 font-mono">
            Total: {formatMoney(total)}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Close
            </button>
            {!isFiscalLocked && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
              >
                <Check className="w-3.5 h-3.5" />
                Save Changes
              </button>
            )}
          </div>
        </div>
      </form>
    </div>
  );
};

export const EditRestockModal: React.FC<{
  restock: VendorRestockPurchase | null;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    action: 'update';
    id: string;
    qty: number;
    unit_cost: number;
    supplier: string;
    date: string;
    note: string;
    payment_status: 'paid' | 'credit';
    paid: boolean;
  }) => Promise<void>;
}> = ({ restock, saving, onClose, onSave }) => {
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [supplier, setSupplier] = useState('');
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const [payStatus, setPayStatus] = useState<'paid' | 'credit'>('paid');

  React.useEffect(() => {
    if (restock) {
      setQty(String(restock.qty));
      setUnitCost(String(restock.unit_cost));
      setSupplier(restock.supplier || '');
      setDate(restock.date || '');
      setNote(restock.note || '');
      setPayStatus(restock.payment_status === 'credit' && !restock.paid ? 'credit' : 'paid');
    }
  }, [restock]);

  if (!restock) return null;

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Restock Entry"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({
            action: 'update',
            id: restock.id,
            qty: Math.max(0.01, Number(qty || 1)),
            unit_cost: Math.max(0, Number(unitCost || 0)),
            supplier: supplier.trim() || 'Direct Supplier',
            date,
            note: note.trim(),
            payment_status: payStatus,
            paid: payStatus === 'paid',
          });
        }}
        className="bg-white dark:bg-[#0A0A0A] rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-2xl mx-auto my-auto w-full p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">Edit Restock Entry</h3>
            <p className="text-xs text-slate-500">
              {restock.item_name} (Adjusts SKU stock automatically)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit restock"
            className="p-1 text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Qty</label>
            <input
              type="number"
              min="0.01"
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Unit Cost (KES)
            </label>
            <input
              type="number"
              min="0"
              step="any"
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Supplier</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Payment Status
            </label>
            <select
              value={payStatus}
              onChange={(e) => setPayStatus(e.target.value as 'paid' | 'credit')}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs bg-white"
            >
              <option value="paid">Paid</option>
              <option value="credit">Supplier Credit</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Date &amp; Note</label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
            />
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note"
              className="min-h-[38px] rounded-xl border border-slate-300 px-3 text-xs"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
          >
            <Check className="w-3.5 h-3.5" />
            Save Changes
          </button>
        </div>
      </form>
    </div>
  );
};

export const EtimsSettingsModal: React.FC<{
  open: boolean;
  config: EtimsVendorConfig;
  queue: EtimsQueueItem[];
  saving: boolean;
  businessType?: string;
  onClose: () => void;
  onSaveConfig: (payload: {
    mode: EtimsIntegrationMode;
    tax_regime: BusinessTaxRegime;
    tin: string;
    bhf_id?: string;
    dvc_srl_no?: string;
    env?: 'sandbox' | 'production';
    clear_cmc_key?: boolean;
    vscu_endpoint_url?: string;
    default_tax_ty_cd?: KraTaxTypeCode;
    prices_tax_inclusive?: boolean;
    catering_or_levy_pct?: number;
    auto_fiscalize_pos?: boolean;
    category_tax_rules?: Record<string, CategoryTaxRule>;
    scheduled_tax_rules?: ScheduledTaxRule[];
  }) => Promise<void>;
  onInitDevice?: (payload: {
    tin: string;
    bhf_id: string;
    dvc_srl_no: string;
    env: 'sandbox' | 'production';
  }) => Promise<{ ok: boolean; message: string; sdc_id?: string; mrc_no?: string }>;
  onTestConnection?: (payload: {
    mode: EtimsIntegrationMode;
    tin: string;
    bhf_id: string;
    env: 'sandbox' | 'production';
    vscu_endpoint_url?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  onSyncQueue: () => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}> = ({
  open,
  config,
  queue,
  saving,
  businessType,
  onClose,
  onSaveConfig,
  onInitDevice,
  onTestConnection,
  onSyncQueue,
  onNotify,
}) => {
  const [activeSection, setActiveSection] = useState<'general' | 'categories' | 'scheduled'>('general');
  const [mode, setMode] = useState<EtimsIntegrationMode>(config.mode || 'disabled');
  const [taxRegime, setTaxRegime] = useState<BusinessTaxRegime>(
    config.tax_regime || 'vat_registered'
  );
  const [tin, setTin] = useState(config.tin || '');
  const [bhfId, setBhfId] = useState(config.bhf_id || '00');
  const [dvcSrlNo, setDvcSrlNo] = useState(config.dvc_srl_no || '');
  const [env, setEnv] = useState<'sandbox' | 'production'>(config.env || 'sandbox');
  const [clearCmcKey, setClearCmcKey] = useState(false);
  const [vscuUrl, setVscuUrl] = useState(config.vscu_endpoint_url || 'http://127.0.0.1:8088');
  const [defaultTaxTyCd, setDefaultTaxTyCd] = useState<KraTaxTypeCode>(
    config.default_tax_ty_cd || 'B'
  );
  const [pricesTaxInclusive, setPricesTaxInclusive] = useState(
    config.prices_tax_inclusive !== false
  );
  const [levyPct, setLevyPct] = useState(String(config.catering_or_levy_pct || 0));
  const [autoFiscalizePos, setAutoFiscalizePos] = useState(config.auto_fiscalize_pos !== false);
  const [categoryRules, setCategoryRules] = useState<Record<string, CategoryTaxRule>>(
    () => ({ ...(config.category_tax_rules || {}) })
  );
  const [scheduledRules, setScheduledRules] = useState<ScheduledTaxRule[]>(
    () => [...(config.scheduled_tax_rules || [])]
  );
  const [newCatName, setNewCatName] = useState('');
  const [newCatTaxCd, setNewCatTaxCd] = useState<KraTaxTypeCode>('B');
  const [newCatNote, setNewCatNote] = useState('');
  const [newSchedName, setNewSchedName] = useState('');
  const [newSchedDate, setNewSchedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newSchedCat, setNewSchedCat] = useState('');
  const [newSchedTaxCd, setNewSchedTaxCd] = useState<KraTaxTypeCode>('B');
  const [initBusy, setInitBusy] = useState(false);
  const [initStatus, setInitStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testBusy, setTestBusy] = useState(false);
  const [oscuProbeMsg, setOscuProbeMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [vscuProbeMsg, setVscuProbeMsg] = useState('');
  const [error, setError] = useState('');

  React.useEffect(() => {
    if (open) {
      setActiveSection('general');
      setMode(config.mode || 'disabled');
      const reg = config.tax_regime || 'vat_registered';
      setTaxRegime(reg);
      setTin(config.tin || '');
      setBhfId(config.bhf_id || '00');
      setDvcSrlNo(config.dvc_srl_no || '');
      setEnv(config.env || 'sandbox');
      setClearCmcKey(false);
      setVscuUrl(config.vscu_endpoint_url || 'http://127.0.0.1:8088');
      setDefaultTaxTyCd(
        reg === 'non_vat' || reg === 'turnover_tax' ? 'D' : config.default_tax_ty_cd || 'B'
      );
      setPricesTaxInclusive(config.prices_tax_inclusive !== false);
      setLevyPct(String(config.catering_or_levy_pct || 0));
      setAutoFiscalizePos(config.auto_fiscalize_pos !== false);
      setCategoryRules({ ...(config.category_tax_rules || {}) });
      setScheduledRules([...(config.scheduled_tax_rules || [])]);
      setNewCatName('');
      setNewCatTaxCd('B');
      setNewCatNote('');
      setNewSchedName('');
      setNewSchedDate(new Date().toISOString().slice(0, 10));
      setNewSchedCat('');
      setNewSchedTaxCd('B');
      setInitStatus(null);
      setOscuProbeMsg(null);
      setVscuProbeMsg('');
      setError('');
    }
  }, [config, open]);

  if (!open) return null;

  const isNonVatOrTot = taxRegime === 'non_vat' || taxRegime === 'turnover_tax';
  const pendingQueue = queue.filter((q) => q.status !== 'synced');

  const handleInitOscuDevice = async () => {
    setError('');
    setInitStatus(null);
    const cleanTin = tin.trim().toUpperCase();
    if (!isValidKraPin(cleanTin)) {
      setError('Enter a valid 11-character KRA PIN (e.g. P051234567A) first.');
      return;
    }
    if (!dvcSrlNo.trim()) {
      setError('Enter your KRA Device Serial Number (dvcSrlNo) first.');
      return;
    }
    if (!onInitDevice) return;
    setInitBusy(true);
    try {
      const res = await onInitDevice({
        tin: cleanTin,
        bhf_id: bhfId.trim() || '00',
        dvc_srl_no: dvcSrlNo.trim(),
        env,
      });
      setInitStatus({ ok: res.ok, text: res.message });
      if (res.ok) setClearCmcKey(false);
    } catch (err) {
      setInitStatus({
        ok: false,
        text: err instanceof Error ? err.message : 'OSCU device initialization failed.',
      });
    } finally {
      setInitBusy(false);
    }
  };

  const handleTestOscu = async () => {
    setOscuProbeMsg(null);
    if (!onTestConnection) return;
    setTestBusy(true);
    try {
      const res = await onTestConnection({
        mode: 'oscu',
        tin: tin.trim().toUpperCase(),
        bhf_id: bhfId.trim() || '00',
        env,
      });
      setOscuProbeMsg({ ok: res.ok, text: res.message });
    } catch (err) {
      setOscuProbeMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'OSCU connection check failed.',
      });
    } finally {
      setTestBusy(false);
    }
  };

  const handleTestVscu = async () => {
    const cleanUrl = vscuUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl) {
      setVscuProbeMsg('Enter a local VSCU daemon URL first (e.g. http://127.0.0.1:8088).');
      return;
    }
    setVscuProbeMsg('Testing local VSCU daemon...');
    if (onTestConnection) {
      void onTestConnection({
        mode: 'vscu',
        tin: tin.trim().toUpperCase(),
        bhf_id: bhfId.trim() || '00',
        env,
        vscu_endpoint_url: cleanUrl,
      }).catch(() => undefined);
    }
    try {
      const controller = new AbortController();
      const t = window.setTimeout(() => controller.abort(), 3500);
      const resp = await fetch(`${cleanUrl}/selectInitOsdcInfo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tin: tin.trim().toUpperCase(),
          bhfId: bhfId.trim() || '00',
          dvcSrlNo: dvcSrlNo.trim(),
        }),
        signal: controller.signal,
      });
      window.clearTimeout(t);
      setVscuProbeMsg(
        resp.ok
          ? `Connected to VSCU daemon (${resp.status})`
          : `VSCU responded with HTTP ${resp.status}`
      );
    } catch (err) {
      setVscuProbeMsg(
        err instanceof Error
          ? `Could not reach VSCU from this browser (${err.message}). Ensure KRA VSCU JAR is running on LAN/localhost with HTTPS or Private Network permission enabled.`
          : 'Could not reach local VSCU daemon.'
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanTin = tin.trim().toUpperCase();
    if (mode !== 'disabled' && !isValidKraPin(cleanTin)) {
      setError('Enter a valid 11-character KRA PIN (e.g. P051234567A or A001234567B).');
      return;
    }
    try {
      await onSaveConfig({
        mode,
        tax_regime: taxRegime,
        tin: cleanTin,
        bhf_id: bhfId.trim() || '00',
        dvc_srl_no: dvcSrlNo.trim(),
        env,
        ...(clearCmcKey ? { clear_cmc_key: true } : {}),
        vscu_endpoint_url: vscuUrl.trim() || 'http://127.0.0.1:8088',
        default_tax_ty_cd: isNonVatOrTot ? 'D' : defaultTaxTyCd,
        prices_tax_inclusive: pricesTaxInclusive,
        catering_or_levy_pct: Math.max(0, Math.min(25, Number(levyPct || 0) || 0)),
        auto_fiscalize_pos: autoFiscalizePos,
        category_tax_rules: categoryRules,
        scheduled_tax_rules: scheduledRules,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save eTIMS settings');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="KRA eTIMS OSCU and VSCU Tax Configuration"
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-4xl mx-auto w-full flex-1 flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#2EAB48]" />
              KRA eTIMS Integration (OSCU / VSCU) &amp; Tax Settings
            </h3>
            <p className="text-xs text-slate-500">
              Choose Cloud OSCU API or On-Premise VSCU Signing Daemon, tax regime, and default VAT bands.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close eTIMS settings"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs flex-1 min-h-0">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[#D92B2B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 3-Layer Tax Engine Section Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-slate-200">
            {[
              { id: 'general' as const, label: 'General & OSCU/VSCU' },
              {
                id: 'categories' as const,
                label: `Category Inheritance (${Object.keys(categoryRules).length})`,
              },
              {
                id: 'scheduled' as const,
                label: `Finance Act Schedule (${scheduledRules.length})`,
              },
            ].map((sec) => (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveSection(sec.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  activeSection === sec.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {sec.label}
              </button>
            ))}
          </div>

          {activeSection === 'general' && (
            <div className="space-y-4">

          {/* Integration Mode */}
          <div className="space-y-1.5">
            <label className="block font-bold text-slate-700 uppercase tracking-wide text-[11px]">
              Integration Mode
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'disabled',
                    title: 'Disabled',
                    desc: 'Standard receipts without KRA eTIMS signing',
                  },
                  {
                    id: 'oscu',
                    title: 'OSCU (Cloud API)',
                    desc: 'Direct cloud-to-KRA fiscal signing via Device Init',
                  },
                  {
                    id: 'vscu',
                    title: 'VSCU (Local Daemon)',
                    desc: 'Local/LAN KRA VSCU JAR bridge + offline queue',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    mode === opt.id
                      ? 'border-[#2EAB48] bg-[#ECF9F0] text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <p className="font-bold text-xs">{opt.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Tax Regime & KRA Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Business Tax Regime</label>
              <select
                value={taxRegime}
                onChange={(e) => {
                  const nextReg = e.target.value as BusinessTaxRegime;
                  setTaxRegime(nextReg);
                  if (nextReg === 'non_vat' || nextReg === 'turnover_tax') {
                    setDefaultTaxTyCd('D');
                  }
                }}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3"
              >
                <option value="vat_registered">VAT Registered (16% / 8% / 0% / Exempt)</option>
                <option value="turnover_tax">Turnover Tax (TOT 1.5% on Gross Sales)</option>
                <option value="non_vat">Non-VAT / Small Micro Business (0% VAT)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">KRA PIN (TIN)</label>
              <input
                type="text"
                value={tin}
                onChange={(e) => setTin(e.target.value.toUpperCase())}
                placeholder="P051234567A"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-mono uppercase"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Branch ID (bhfId)</label>
              <input
                type="text"
                value={bhfId}
                onChange={(e) => setBhfId(e.target.value)}
                placeholder="00"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Device Serial (dvcSrlNo)
              </label>
              <input
                type="text"
                value={dvcSrlNo}
                onChange={(e) => setDvcSrlNo(e.target.value)}
                placeholder="e.g. MAZE-TILL-01"
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">KRA Environment</label>
              <select
                value={env}
                onChange={(e) => setEnv(e.target.value as 'sandbox' | 'production')}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3"
              >
                <option value="sandbox">KRA Sandbox (Testing)</option>
                <option value="production">KRA Production (Live)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Default SKU Tax Code
              </label>
              <select
                value={isNonVatOrTot ? 'D' : defaultTaxTyCd}
                disabled={isNonVatOrTot}
                onChange={(e) => setDefaultTaxTyCd(e.target.value as KraTaxTypeCode)}
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 disabled:bg-slate-100 disabled:text-slate-600"
              >
                {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.label}
                  </option>
                ))}
              </select>
              {isNonVatOrTot && (
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Locked to D (Non-VAT) for Non-VAT / TOT regime.
                </p>
              )}
            </div>
          </div>

          {mode === 'oscu' && (
            <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0]/60 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[#248F3B]" />
                    OSCU Communication Key (cmcKey — Provisioned via KRA)
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Fetched securely from KRA <span className="font-mono">/selectInitOsdcInfo</span> and stored XChaCha20-encrypted on the server.
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                    config.has_cmc_key && !clearCmcKey
                      ? 'bg-[#2EAB48] text-white'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {config.has_cmc_key && !clearCmcKey
                    ? `Active (${config.cmc_key_masked || '••••••••'})`
                    : clearCmcKey
                      ? 'Marked for Clear'
                      : 'Not Initialized'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onInitDevice && (
                  <button
                    type="button"
                    disabled={initBusy || saving}
                    onClick={() => void handleInitOscuDevice()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white font-bold text-xs disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {initBusy ? 'Initializing...' : 'Initialize Device & Fetch cmcKey'}
                  </button>
                )}
                {onTestConnection && (
                  <button
                    type="button"
                    disabled={testBusy || saving}
                    onClick={() => void handleTestOscu()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#BCE6C6] bg-white text-[#248F3B] font-semibold text-xs hover:bg-[#ECF9F0] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${testBusy ? 'animate-spin' : ''}`} />
                    {testBusy ? 'Testing...' : 'Test Connection'}
                  </button>
                )}
                {config.has_cmc_key && (
                  <button
                    type="button"
                    onClick={() => setClearCmcKey((v) => !v)}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold ${
                      clearCmcKey
                        ? 'border-[#D92B2B] bg-red-50 text-[#D92B2B]'
                        : 'border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    {clearCmcKey ? 'Will Clear Key' : 'Clear Key'}
                  </button>
                )}
              </div>

              {initStatus && (
                <p
                  className={`text-[11px] font-medium ${
                    initStatus.ok ? 'text-[#248F3B]' : 'text-[#D92B2B]'
                  }`}
                >
                  {initStatus.text}
                </p>
              )}
              {oscuProbeMsg && (
                <p
                  className={`text-[11px] font-medium ${
                    oscuProbeMsg.ok ? 'text-[#248F3B]' : 'text-[#D92B2B]'
                  }`}
                >
                  {oscuProbeMsg.text}
                </p>
              )}
            </div>
          )}

          {mode === 'vscu' && (
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3.5 space-y-2">
              <label className="block font-bold text-slate-800">
                VSCU Local Signing Daemon URL (Browser / Desktop LAN Bridge)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  value={vscuUrl}
                  onChange={(e) => setVscuUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8088"
                  className="flex-1 min-w-[200px] min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 font-mono"
                />
                <button
                  type="button"
                  onClick={() => void handleTestVscu()}
                  className="px-3 py-1.5 rounded-xl border border-sky-300 bg-white text-xs font-semibold text-sky-800 hover:bg-sky-50"
                >
                  Test Connection
                </button>
              </div>
              <p className="text-[11px] text-sky-900 leading-relaxed">
                Non-<span className="font-mono">127.0.0.1</span> LAN IPs (e.g.{' '}
                <span className="font-mono">192.168.1.50:8088</span>) called from an HTTPS tab require local HTTPS on your VSCU JAR or enabling Private Network Access / insecure-localhost in your browser settings.
              </p>
              {vscuProbeMsg && <p className="text-[11px] text-slate-700">{vscuProbeMsg}</p>}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={pricesTaxInclusive}
                onChange={(e) => setPricesTaxInclusive(e.target.checked)}
                className="rounded border-slate-300 text-[#2EAB48]"
              />
              Shelf Prices VAT-Inclusive
            </label>
            <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoFiscalizePos}
                onChange={(e) => setAutoFiscalizePos(e.target.checked)}
                className="rounded border-slate-300 text-[#2EAB48]"
              />
              Auto-Fiscalize POS Checkouts
            </label>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                Catering / Tourism Levy (%)
              </label>
              <input
                type="number"
                min="0"
                max="25"
                step="0.5"
                value={levyPct}
                onChange={(e) => setLevyPct(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
              />
            </div>
          </div>

          {/* Pending / Failed Queue */}
          <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">
                  eTIMS Fiscal Queue ({pendingQueue.length} pending · Last Inv #{config.last_invc_no || 0})
                </p>
                {config.last_synced_at && (
                  <p className="text-[11px] text-slate-500">
                    Last KRA sync: {new Date(config.last_synced_at).toLocaleString()}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={saving || pendingQueue.length === 0}
                onClick={async () => {
                  await onSyncQueue();
                  onNotify('Synced pending eTIMS queue');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sync Queue ({pendingQueue.length})
              </button>
            </div>
            {queue.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1.5">
                {queue.slice(0, 15).map((q) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-slate-900">
                        #{q.invc_no} ({q.receipt_no})
                      </span>{' '}
                      <span className="text-slate-600">
                        [{q.rcpt_ty_cd}] · {formatMoney(q.total_amt)}
                      </span>
                      {q.last_error && (
                        <p className="text-[10px] text-[#D92B2B] truncate">{q.last_error}</p>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                        q.status === 'synced'
                          ? 'bg-[#ECF9F0] text-[#248F3B]'
                          : q.status === 'failed'
                            ? 'bg-red-50 text-[#D92B2B]'
                            : 'bg-amber-50 text-[#D97706]'
                      }`}
                    >
                      {q.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
            </div>
          )}

          {activeSection === 'categories' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                <div>
                  <p className="font-bold text-slate-900">
                    Layer 2: Category Tax Inheritance Matrix
                  </p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Every SKU inherits its category&apos;s tax code automatically unless explicitly overridden on the SKU.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const starter = buildCategoryTaxTemplateForVertical(
                      businessType || 'Supermarket & Mini-Mart'
                    );
                    setCategoryRules((prev) => ({ ...starter, ...prev }));
                    onNotify(
                      `Applied Kenya VAT starter rules for ${businessType || 'your shop'} (${Object.keys(starter).length} categories).`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Apply Starter Rules ({businessType || 'Store'})
                </button>
              </div>

              {/* Add new category rule */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Category (e.g. Animal Feed & Minerals)"
                  className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={newCatTaxCd}
                  onChange={(e) => setNewCatTaxCd(e.target.value as KraTaxTypeCode)}
                  className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={newCatNote}
                  onChange={(e) => setNewCatNote(e.target.value)}
                  placeholder="Note (e.g. VAT Exempt)"
                  className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const cat = newCatName.trim();
                    if (!cat) return;
                    setCategoryRules((prev) => ({
                      ...prev,
                      [cat]: {
                        category: cat,
                        tax_ty_cd: newCatTaxCd,
                        note: newCatNote.trim() || undefined,
                        updated: new Date().toISOString().slice(0, 10),
                      },
                    }));
                    setNewCatName('');
                    setNewCatNote('');
                  }}
                  className="sm:col-span-1 inline-flex items-center justify-center rounded-lg bg-slate-900 text-white px-2 py-1.5 font-semibold hover:bg-slate-800"
                >
                  Add
                </button>
              </div>

              {Object.keys(categoryRules).length === 0 ? (
                <p className="text-[11px] text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                  No category rules defined yet. Click &quot;Apply Starter Rules&quot; above to seed Kenya VAT classifications in one click.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                  {Object.entries(categoryRules).map(([catKey, rule]) => (
                    <div
                      key={catKey}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900 truncate">{rule.category || catKey}</p>
                        {rule.note && (
                          <p className="text-[11px] text-slate-500 truncate">{rule.note}</p>
                        )}
                      </div>
                      <select
                        value={rule.tax_ty_cd}
                        onChange={(e) =>
                          setCategoryRules((prev) => ({
                            ...prev,
                            [catKey]: {
                              ...rule,
                              tax_ty_cd: e.target.value as KraTaxTypeCode,
                              updated: new Date().toISOString().slice(0, 10),
                            },
                          }))
                        }
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold"
                      >
                        {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                          <option key={t.code} value={t.code}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setCategoryRules((prev) => {
                            const next = { ...prev };
                            delete next[catKey];
                            return next;
                          })
                        }
                        aria-label={`Remove ${catKey} rule`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-[#D92B2B] hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeSection === 'scheduled' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <p className="font-bold text-slate-900">
                  Layer 3: Finance Act &amp; Effective-Date Tax Rules
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Schedule rate changes ahead of KRA Finance Act commencement dates. Rules apply automatically on POS sales from their effective date onward (leave category blank for store-wide).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <input
                  type="text"
                  value={newSchedName}
                  onChange={(e) => setNewSchedName(e.target.value)}
                  placeholder="Rule title (e.g. Finance Act Zero-Rate)"
                  className="sm:col-span-4 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <input
                  type="date"
                  value={newSchedDate}
                  onChange={(e) => setNewSchedDate(e.target.value)}
                  className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono"
                />
                <input
                  type="text"
                  value={newSchedCat}
                  onChange={(e) => setNewSchedCat(e.target.value)}
                  placeholder="Category (blank = all)"
                  className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                />
                <select
                  value={newSchedTaxCd}
                  onChange={(e) => setNewSchedTaxCd(e.target.value as KraTaxTypeCode)}
                  className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                >
                  {Object.values(ETIMS_TAX_TYPE_LABELS).map((t) => (
                    <option key={t.code} value={t.code}>
                      Band {t.code} ({t.ratePct}%)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const name = newSchedName.trim();
                    if (!name || !newSchedDate) return;
                    setScheduledRules((prev) => [
                      ...prev,
                      {
                        id: `sched_${Date.now().toString(36)}`,
                        name,
                        effective_from: newSchedDate,
                        category: newSchedCat.trim() || undefined,
                        tax_ty_cd: newSchedTaxCd,
                        active: true,
                      },
                    ]);
                    setNewSchedName('');
                    setNewSchedCat('');
                  }}
                  className="sm:col-span-1 inline-flex items-center justify-center rounded-lg bg-slate-900 text-white px-2 py-1.5 font-semibold hover:bg-slate-800"
                >
                  Add
                </button>
              </div>

              {scheduledRules.length === 0 ? (
                <p className="text-[11px] text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-xl">
                  No scheduled tax rules configured.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                  {scheduledRules.map((sr) => (
                    <div
                      key={sr.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                    >
                      <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sr.active}
                          onChange={(e) =>
                            setScheduledRules((prev) =>
                              prev.map((x) => (x.id === sr.id ? { ...x, active: e.target.checked } : x))
                            )
                          }
                          className="rounded border-slate-300 text-[#2EAB48]"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{sr.name}</p>
                          <p className="text-[11px] text-slate-500 font-mono">
                            Effective {sr.effective_from} · {sr.category ? `Category: ${sr.category}` : 'Store-wide'}
                          </p>
                        </div>
                      </label>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono font-semibold text-[11px]">
                        Band {sr.tax_ty_cd} ({ETIMS_TAX_TYPE_LABELS[sr.tax_ty_cd]?.ratePct ?? 0}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => setScheduledRules((prev) => prev.filter((x) => x.id !== sr.id))}
                        aria-label={`Delete scheduled rule ${sr.name}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-[#D92B2B] hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save eTIMS Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export interface DarajaSetupWizardModalProps {
  open: boolean;
  config: MerchantDarajaConfig;
  shopName: string;
  saving: boolean;
  onClose: () => void;
  onSaveConfig: (payload: {
    enabled?: boolean;
    env?: DarajaEnv;
    shortcode_type?: DarajaShortcodeType;
    shortcode?: string;
    store_shortcode?: string;
    account_reference_prefix?: string;
    static_qr_image_url?: string;
    consumer_key?: string;
    consumer_secret?: string;
    passkey?: string;
    clear_credentials?: boolean;
  }) => Promise<void>;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export const DarajaSetupWizardModal: React.FC<DarajaSetupWizardModalProps> = ({
  open,
  config,
  shopName,
  saving,
  onClose,
  onSaveConfig,
  onNotify,
}) => {
  const [darajaEnabled, setDarajaEnabled] = useState(Boolean(config.enabled));
  const [env, setEnv] = useState<DarajaEnv>(config.env || 'sandbox');
  const [shortcodeType, setShortcodeType] = useState<DarajaShortcodeType>(
    config.shortcode_type || 'till'
  );
  const [shortcode, setShortcode] = useState(config.shortcode || '');
  const [storeShortcode, setStoreShortcode] = useState(config.store_shortcode || '');
  const [accountRefPrefix, setAccountRefPrefix] = useState(
    config.account_reference_prefix || ''
  );
  const [staticQrUrl, setStaticQrUrl] = useState(config.static_qr_image_url || '');
  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [passkey, setPasskey] = useState('');
  const [error, setError] = useState('');
  const [qrCameraOpen, setQrCameraOpen] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    setDarajaEnabled(Boolean(config.enabled));
    setEnv(config.env || 'sandbox');
    setShortcodeType(config.shortcode_type || 'till');
    setShortcode(config.shortcode || '');
    setStoreShortcode(config.store_shortcode || '');
    setAccountRefPrefix(config.account_reference_prefix || '');
    setStaticQrUrl(config.static_qr_image_url || '');
    setConsumerKey('');
    setConsumerSecret('');
    setPasskey('');
    setError('');
  }, [open, config]);

  if (!open) return null;

  const callbackUrl =
    config.callback_url ||
    (config.webhook_token && typeof window !== 'undefined'
      ? `${window.location.origin}/api/mpesa/shop-callback/${config.webhook_token}`
      : '');
  const c2bConfirmationUrl =
    config.c2b_confirmation_url ||
    (config.webhook_token && typeof window !== 'undefined'
      ? `${window.location.origin}/api/mpesa/c2b/${config.webhook_token}`
      : '');

  const localQrPreview = shortcode.trim()
    ? buildCbkKeQrPayload({
        shortcode: shortcode.trim(),
        shortcodeType,
        shopName: shopName || 'Maze Shop',
        reference: accountRefPrefix.trim() || undefined,
      })
    : '';

  const handleAttachQrFile = async (file: File) => {
    setError('');
    try {
      const compressed = await compressProductPhotoHd(file);
      setStaticQrUrl(compressed.dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process static QR poster image.');
    }
  };

  const handleUploadQrImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    void handleAttachQrFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (darajaEnabled && !shortcode.trim()) {
      setError('Enter your Safaricom Paybill, Till, or Store Shortcode to enable STK Push.');
      return;
    }
    if (
      darajaEnabled &&
      !(
        (consumerKey.trim() || config.has_consumer_key) &&
        (consumerSecret.trim() || config.has_consumer_secret) &&
        (passkey.trim() || config.has_passkey)
      )
    ) {
      setError('Provide Consumer Key, Consumer Secret, and Lipa na M-Pesa Passkey (or disable Auto-STK to use Simple Till QR mode).');
      return;
    }
    try {
      await onSaveConfig({
        enabled: darajaEnabled,
        env,
        shortcode_type: shortcodeType,
        shortcode: shortcode.trim(),
        store_shortcode: shortcodeType === 'till' ? storeShortcode.trim() : '',
        account_reference_prefix: accountRefPrefix.trim(),
        static_qr_image_url: staticQrUrl.trim(),
        ...(consumerKey.trim() ? { consumer_key: consumerKey.trim() } : {}),
        ...(consumerSecret.trim() ? { consumer_secret: consumerSecret.trim() } : {}),
        ...(passkey.trim() ? { passkey: passkey.trim() } : {}),
        ...(consumerKey.trim() && consumerSecret.trim() && passkey.trim()
          ? { clear_credentials: true }
          : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save M-Pesa settings');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Shop M-Pesa Daraja and QR Setup"
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-4xl mx-auto w-full flex-1 overflow-y-auto p-5 sm:p-8 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-[#2EAB48]" />
              Shop M-Pesa Till, QR &amp; Daraja STK Setup
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Funds settle directly into your own M-Pesa Paybill, Till, or Pochi — never held by Maze®.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close M-Pesa Daraja setup"
            className="p-2 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-[#D92B2B]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Small Shop Mode: Till / Paybill / Pochi + QR */}
          <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">
                  Step 1 — Merchant Shortcode &amp; Scan-to-Pay QR (All Shops)
                </p>
                <p className="text-[11px] text-slate-500">
                  Small shops without Daraja API keys can still show Till/Paybill details &amp; Scan-to-Pay QR on receipts and POS checkout.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Channel Type</label>
                <select
                  value={shortcodeType}
                  onChange={(e) => setShortcodeType(e.target.value as DarajaShortcodeType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-semibold"
                >
                  <option value="till">Buy Goods (Till)</option>
                  <option value="paybill">Paybill</option>
                  <option value="pochi">Pochi la Biashara</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {shortcodeType === 'paybill'
                    ? 'Paybill Shortcode'
                    : shortcodeType === 'pochi'
                      ? 'Pochi Phone / Shortcode'
                      : 'Till / Store Shortcode'}
                </label>
                <input
                  type="text"
                  value={shortcode}
                  onChange={(e) => setShortcode(e.target.value)}
                  placeholder={shortcodeType === 'pochi' ? '07XXXXXXXX' : 'e.g. 174379'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Account Ref Prefix (Paybill)
                </label>
                <input
                  type="text"
                  value={accountRefPrefix}
                  onChange={(e) => setAccountRefPrefix(e.target.value)}
                  placeholder="e.g. SHOP"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                />
              </div>
            </div>

            {shortcodeType === 'till' && !(env === 'sandbox' && shortcode.trim() === '174379') && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Store / Head Office Shortcode{' '}
                  <span className="font-normal text-slate-500">
                    (optional — required for Buy Goods Till STK &amp; Dynamic QR CPI if different from Till number)
                  </span>
                </label>
                <input
                  type="text"
                  value={storeShortcode}
                  onChange={(e) => setStoreShortcode(e.target.value)}
                  placeholder="Leave blank if Store & Till numbers are the same"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>
            )}

            {env === 'sandbox' && shortcodeType === 'till' && shortcode.trim() === '174379' && (
              <p className="text-[11px] text-[#248F3B] font-medium">
                Safaricom Sandbox shortcode 174379 automatically runs in Paybill test mode (CustomerPayBillOnline) for STK Push.
              </p>
            )}

            {darajaEnabled && shortcodeType === 'pochi' && (
              <p className="text-[11px] text-amber-700 font-medium">
                Safaricom Daraja STK Push requires a registered Paybill or Buy Goods Store/Till shortcode; Pochi numbers work via Scan-to-Pay QR.
              </p>
            )}

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 pt-1">
              {localQrPreview && (
                <QrSvgGraphic
                  value={localQrPreview}
                  label={`${shortcodeType.toUpperCase()} QR`}
                  sizePx={84}
                />
              )}
              <div className="flex-1 w-full space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">
                    Optional Official Lipa na M-Pesa QR Poster
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-semibold cursor-pointer hover:bg-slate-50">
                      <Upload className="w-3 h-3" />
                      Upload Poster
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleUploadQrImage}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setQrCameraOpen(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-semibold hover:bg-slate-50"
                    >
                      <Camera className="w-3 h-3 text-[#0F5132]" />
                      Take Photo
                    </button>
                    {staticQrUrl && (
                      <button
                        type="button"
                        onClick={() => setStaticQrUrl('')}
                        className="px-2 py-1 rounded-lg border border-red-200 bg-white text-[#D92B2B] font-semibold"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                {staticQrUrl && (
                  <div className="flex items-center gap-2.5">
                    {resolveRenderableMediaUrl(staticQrUrl) && (
                      <img
                        src={resolveRenderableMediaUrl(staticQrUrl)!}
                        alt="Attached QR poster preview"
                        className="w-10 h-10 rounded-lg border border-slate-200 bg-white object-contain shrink-0"
                      />
                    )}
                    <p className="text-[11px] text-[#248F3B] font-semibold">
                      Custom static QR poster attached for Wallet / QR checkout.
                    </p>
                  </div>
                )}
              </div>
            </div>
            <CameraPhotoModal
              open={qrCameraOpen}
              title="Take QR Poster Photo"
              subtitle="Capture your printed Lipa na M-Pesa Till or Paybill QR stand"
              onClose={() => setQrCameraOpen(false)}
              onCapture={handleAttachQrFile}
            />
          </div>

          {/* Verified Business Mode: Encrypted BYO Safaricom Daraja API */}
          <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0]/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-[#248F3B]" />
                  Step 2 — Direct Daraja API STK Push (Encrypted Tenant Vault)
                </p>
                <p className="text-[11px] text-slate-600">
                  Credentials are encrypted at rest (XChaCha20-Poly1305) on the server and never sent back to browsers.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 font-bold text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={darajaEnabled}
                  onChange={(e) => setDarajaEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-[#2EAB48]"
                />
                Enable Auto-STK Push
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Daraja Environment</label>
                <select
                  value={env}
                  onChange={(e) => setEnv(e.target.value as DarajaEnv)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-semibold"
                >
                  <option value="sandbox">Sandbox (Testing)</option>
                  <option value="production">Production (Live Go-Live)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Consumer Key{' '}
                  {config.has_consumer_key && (
                    <span className="text-[#248F3B] font-mono">
                      (Saved {config.consumer_key_masked || '••••'})
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={consumerKey}
                  onChange={(e) => setConsumerKey(e.target.value)}
                  placeholder={
                    config.has_consumer_key
                      ? 'Leave blank to keep saved Consumer Key'
                      : 'Paste Daraja Consumer Key'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Consumer Secret{' '}
                  {config.has_consumer_secret && (
                    <span className="text-[#248F3B] font-mono">(Saved)</span>
                  )}
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={consumerSecret}
                  onChange={(e) => setConsumerSecret(e.target.value)}
                  placeholder={
                    config.has_consumer_secret
                      ? 'Leave blank to keep saved Consumer Secret'
                      : 'Paste Daraja Consumer Secret'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Lipa na M-Pesa Passkey{' '}
                  {config.has_passkey && (
                    <span className="text-[#248F3B] font-mono">
                      (Saved {config.passkey_masked || '••••'})
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={passkey}
                  onChange={(e) => setPasskey(e.target.value)}
                  placeholder={
                    config.has_passkey
                      ? 'Leave blank to keep saved Passkey'
                      : 'Paste Online Passkey'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            {(callbackUrl || c2bConfirmationUrl) && (
              <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-2">
                {callbackUrl && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-bold text-slate-700">
                      Your Shop&apos;s Unique Safaricom STK Callback URL
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[10px] bg-slate-100 px-2 py-1 rounded break-all select-all">
                        {callbackUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(callbackUrl);
                          onNotify('Shop Daraja STK callback URL copied');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        Copy
                      </button>
                    </div>
                  </div>
                )}
                {c2bConfirmationUrl && (
                  <div className="space-y-1 pt-1 border-t border-slate-100">
                    <p className="text-[11px] font-bold text-slate-700">
                      C2B Till / Paybill Confirmation &amp; Validation URL (Auto-Verify Incoming QR/M-Pesa)
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[10px] bg-slate-100 px-2 py-1 rounded break-all select-all">
                        {c2bConfirmationUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(c2bConfirmationUrl);
                          onNotify('Shop Daraja C2B confirmation URL copied');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        Copy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {(config.has_consumer_key || config.has_consumer_secret || config.has_passkey) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    await onSaveConfig({
                      enabled: false,
                      clear_credentials: true,
                      shortcode: shortcode.trim(),
                      shortcode_type: shortcodeType,
                    });
                    setDarajaEnabled(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50"
                >
                  Clear Encrypted API Keys
                </button>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save M-Pesa Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export interface CardEcrSetupModalProps {
  open: boolean;
  config: MerchantCardEcrConfig;
  saving: boolean;
  onClose: () => void;
  onSaveConfig: (payload: {
    default_terminal_id?: string;
    terminals?: CardTerminalProfile[];
    cloud_provider?: CloudEcrProviderId;
    cloud_env?: DarajaEnv;
    cloud_endpoint_url?: string;
    local_bridge_url?: string;
    auto_complete_on_approval?: boolean;
    api_key?: string;
    api_secret?: string;
    clear_credentials?: boolean;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const CardEcrSetupModal: React.FC<CardEcrSetupModalProps> = ({
  open,
  config,
  saving,
  onClose,
  onSaveConfig,
  onNotify,
}) => {
  const [terminals, setTerminals] = useState<CardTerminalProfile[]>(() =>
    config.terminals && config.terminals.length > 0 ? config.terminals : defaultCardTerminals()
  );
  const [defaultTerminalId, setDefaultTerminalId] = useState<string>(
    config.default_terminal_id || config.terminals?.[0]?.id || 'term_kcb_manual'
  );
  const [cloudProvider, setCloudProvider] = useState<CloudEcrProviderId>(
    config.cloud_provider || 'pesapal_sabi'
  );
  const [cloudEnv, setCloudEnv] = useState<DarajaEnv>(config.cloud_env || 'sandbox');
  const [cloudEndpointUrl, setCloudEndpointUrl] = useState<string>(config.cloud_endpoint_url || '');
  const [localBridgeUrl, setLocalBridgeUrl] = useState<string>(
    config.local_bridge_url || 'http://127.0.0.1:9191/ecr/charge'
  );
  const [autoComplete, setAutoComplete] = useState<boolean>(
    Boolean(config.auto_complete_on_approval)
  );
  const [apiKey, setApiKey] = useState<string>('');
  const [apiSecret, setApiSecret] = useState<string>('');
  const [errMsg, setErrMsg] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setTerminals(
      config.terminals && config.terminals.length > 0 ? config.terminals : defaultCardTerminals()
    );
    setDefaultTerminalId(
      config.default_terminal_id || config.terminals?.[0]?.id || 'term_kcb_manual'
    );
    setCloudProvider(config.cloud_provider || 'pesapal_sabi');
    setCloudEnv(config.cloud_env || 'sandbox');
    setCloudEndpointUrl(config.cloud_endpoint_url || '');
    setLocalBridgeUrl(config.local_bridge_url || 'http://127.0.0.1:9191/ecr/charge');
    setAutoComplete(Boolean(config.auto_complete_on_approval));
    setApiKey('');
    setApiSecret('');
    setErrMsg('');
  }, [open, config]);

  if (!open) return null;

  const callbackUrl = config.callback_url || '';

  const addTerminal = () => {
    const idx = terminals.length + 1;
    const id = `term_${Date.now().toString(36)}_${idx}`;
    setTerminals((prev) => [
      ...prev,
      {
        id,
        label: `Counter ${idx} - PDQ`,
        mode: 'manual',
        acquirer_bank: 'KCB PDQ',
        default_scheme: 'Visa',
        active: true,
      },
    ]);
  };

  const updateTerminal = (id: string, patch: Partial<CardTerminalProfile>) => {
    setTerminals((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const removeTerminal = (id: string) => {
    if (terminals.length <= 1) return;
    setTerminals((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (defaultTerminalId === id && next[0]) {
        setDefaultTerminalId(next[0].id);
      }
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    const cleanedTerminals = terminals
      .map((t) => ({
        ...t,
        label: t.label.trim() || t.acquirer_bank || 'PDQ Terminal',
        acquirer_bank: t.acquirer_bank.trim() || 'KCB PDQ',
      }))
      .filter((t) => Boolean(t.label));
    if (cleanedTerminals.length === 0) {
      setErrMsg('Add at least one PDQ terminal profile for this shop.');
      return;
    }
    try {
      await onSaveConfig({
        default_terminal_id: defaultTerminalId || cleanedTerminals[0].id,
        terminals: cleanedTerminals,
        cloud_provider: cloudProvider,
        cloud_env: cloudEnv,
        cloud_endpoint_url: cloudEndpointUrl.trim(),
        local_bridge_url: localBridgeUrl.trim(),
        auto_complete_on_approval: autoComplete,
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        ...(apiSecret.trim() ? { api_secret: apiSecret.trim() } : {}),
      });
      setApiKey('');
      setApiSecret('');
      onNotify('Card & PDQ terminal settings saved');
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to save Card & PDQ settings');
    }
  };

  return (
    <div className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto">
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-4xl mx-auto w-full flex-1 overflow-hidden flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#0284C7]" />
              Shop Card &amp; PDQ Terminal Setup (Modes A / B / C)
            </h3>
            <p className="text-[11px] text-slate-500">
              Bank PDQ settlements go directly to your merchant account. All modes reconcile to KRA eTIMS Code 04 (Card).
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto text-xs">
          {errMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[#D92B2B]">
              {errMsg}
            </div>
          )}

          {/* Section 1: Accepted Shop PDQ Terminals */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900">
                  Step 1 — Accepted Counter PDQ Terminals (Mode A, B, or C)
                </p>
                <p className="text-[11px] text-slate-500">
                  Configure the KCB, Equity, Absa, NCBA, Co-op, Pesapal Sabi, or DPO PDQ terminals at your counters.
                </p>
              </div>
              <button
                type="button"
                onClick={addTerminal}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-white text-sky-700 font-semibold hover:bg-sky-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add PDQ
              </button>
            </div>

            <div className="space-y-2.5">
              {terminals.map((term) => {
                const isDefault = defaultTerminalId === term.id;
                return (
                  <div
                    key={term.id}
                    className={`rounded-xl border p-3 bg-white space-y-2 ${
                      isDefault ? 'border-sky-300 ring-1 ring-sky-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name="defaultCardTerminal"
                            checked={isDefault}
                            onChange={() => setDefaultTerminalId(term.id)}
                          />
                          Default
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={term.active !== false}
                            onChange={(e) => updateTerminal(term.id, { active: e.target.checked })}
                          />
                          Active
                        </label>
                      </div>
                      {terminals.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeTerminal(term.id)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#D92B2B] hover:underline"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Counter Label
                        </label>
                        <input
                          type="text"
                          value={term.label}
                          onChange={(e) => updateTerminal(term.id, { label: e.target.value })}
                          placeholder="Counter 1 - Equity PDQ"
                          className="w-full rounded-lg border border-slate-300 px-2 py-1.5"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Integration Mode
                        </label>
                        <select
                          value={term.mode}
                          onChange={(e) =>
                            updateTerminal(term.id, { mode: e.target.value as CardTerminalMode })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-semibold"
                        >
                          <option value="manual">Mode A — Standalone PDQ</option>
                          <option value="ecr_cloud">Mode B — Cloud-Push ECR</option>
                          <option value="ecr_local">Mode C — Local LAN / USB</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Acquirer / Bank
                        </label>
                        <select
                          value={term.acquirer_bank}
                          onChange={(e) =>
                            updateTerminal(term.id, { acquirer_bank: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                        >
                          {KENYA_PDQ_ACQUIRERS.map((bank) => (
                            <option key={bank} value={bank}>
                              {bank}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Default Scheme
                        </label>
                        <select
                          value={term.default_scheme || 'Visa'}
                          onChange={(e) =>
                            updateTerminal(term.id, { default_scheme: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                        >
                          {CARD_SCHEMES.map((scheme) => (
                            <option key={scheme} value={scheme}>
                              {scheme}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                          Terminal ID / Serial (Optional)
                        </label>
                        <input
                          type="text"
                          value={term.terminal_serial || ''}
                          onChange={(e) =>
                            updateTerminal(term.id, { terminal_serial: e.target.value })
                          }
                          placeholder="e.g. TID-882104 / Sabi SN"
                          className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
                        />
                      </div>
                      {term.mode === 'ecr_local' && (
                        <div>
                          <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                            Override Local Bridge URL (Optional)
                          </label>
                          <input
                            type="text"
                            value={term.local_bridge_url || ''}
                            onChange={(e) =>
                              updateTerminal(term.id, { local_bridge_url: e.target.value })
                            }
                            placeholder="http://127.0.0.1:9191/ecr/charge"
                            className="w-full rounded-lg border border-slate-300 px-2 py-1.5 font-mono"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 2: Mode B Cloud-Push ECR (Encrypted Tenant Vault) */}
          <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-slate-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-sky-700" />
                  Step 2 — Mode B Cloud-Push ECR Vault (Optional)
                </p>
                <p className="text-[11px] text-slate-600">
                  Push the KES cart amount straight from Maze POS to a smart terminal (e.g. Pesapal Sabi / DPO). API keys are encrypted at rest with XChaCha20-Poly1305.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoComplete}
                  onChange={(e) => setAutoComplete(e.target.checked)}
                />
                Auto-complete sale on ECR approval
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cloud ECR Provider</label>
                <select
                  value={cloudProvider}
                  onChange={(e) => setCloudProvider(e.target.value as CloudEcrProviderId)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-semibold"
                >
                  <option value="pesapal_sabi">Pesapal Sabi / API 3.0</option>
                  <option value="dpo_pay">DPO Pay / Custom Gateway</option>
                  <option value="cellulant">Cellulant Tingg</option>
                  <option value="custom_cloud_ecr">Custom HTTPS Cloud ECR Middleware</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Cloud ECR Environment</label>
                <select
                  value={cloudEnv}
                  onChange={(e) => setCloudEnv(e.target.value as DarajaEnv)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-semibold"
                >
                  <option value="sandbox">Sandbox (Includes Test Simulator Tap)</option>
                  <option value="production">Production (Live PDQ)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 mb-1">
                  Custom HTTPS Cloud ECR Endpoint URL{' '}
                  <span className="font-normal text-slate-500">
                    (Optional — required for DPO / Cellulant / Bank Middleware; Pesapal Sabi works with API keys alone)
                  </span>
                </label>
                <input
                  type="url"
                  value={cloudEndpointUrl}
                  onChange={(e) => setCloudEndpointUrl(e.target.value)}
                  placeholder="https://ecr.yourgateway.co.ke/api/v1/terminal/charge"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  API / Consumer Key{' '}
                  {config.has_api_key && (
                    <span className="text-[#248F3B] font-mono">
                      (Saved {config.api_key_masked || '••••'})
                    </span>
                  )}
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={config.has_api_key ? 'Leave blank to keep saved Key' : 'Paste API / Consumer Key'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  API / Consumer Secret{' '}
                  {config.has_api_secret && <span className="text-[#248F3B] font-mono">(Saved)</span>}
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder={config.has_api_secret ? 'Leave blank to keep saved Secret' : 'Paste API / Consumer Secret'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                />
              </div>
            </div>

            {callbackUrl && (
              <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
                <p className="text-[11px] font-bold text-slate-700">
                  Shop&apos;s Unique Card ECR Webhook Callback URL
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 text-[10px] bg-slate-100 px-2 py-1 rounded break-all select-all">
                    {callbackUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(callbackUrl);
                      onNotify('Shop Card ECR webhook URL copied');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
              </div>
            )}

            {(config.has_api_key || config.has_api_secret) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    await onSaveConfig({
                      clear_credentials: true,
                      default_terminal_id: defaultTerminalId,
                      terminals,
                      cloud_provider: cloudProvider,
                      cloud_env: cloudEnv,
                    });
                    onNotify('Encrypted Cloud ECR keys cleared');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-red-200 bg-white text-[#D92B2B] text-[11px] font-semibold hover:bg-red-50"
                >
                  Clear Encrypted Cloud ECR Keys
                </button>
              </div>
            )}
          </div>

          {/* Section 3: Mode C Local Hardware Bridge (LAN / USB Serial) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
            <p className="font-bold text-slate-900">
              Step 3 — Mode C Local USB / LAN PDQ Bridge (Supermarket Tills)
            </p>
            <p className="text-[11px] text-slate-600">
              For wired PAX/Ingenico/Verifone bank terminals running a local ECR daemon on the counter PC or Electron POS, enter the localhost bridge URL (strictly restricted to <code className="bg-slate-200 px-1 rounded">127.0.0.1</code> / <code className="bg-slate-200 px-1 rounded">localhost</code>).
            </p>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Local Hardware Bridge URL</label>
              <input
                type="text"
                value={localBridgeUrl}
                onChange={(e) => setLocalBridgeUrl(e.target.value)}
                placeholder="http://127.0.0.1:9191/ecr/charge"
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold"
            >
              <Check className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Card & PDQ Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const CustomerQrDisplayModal: React.FC<{
  open: boolean;
  shopName: string;
  shortcode?: string;
  shortcodeType?: DarajaShortcodeType;
  amount: number;
  providerLabel: string;
  reference?: string;
  qrCodeBase64?: string;
  staticQrImageUrl?: string;
  qrPayload: string;
  isOnline: boolean;
  verifiedTx?: { transId: string; amount: number; payer?: string } | null;
  onClose: () => void;
  onRefreshCheck?: () => void;
  onNotify: (msg: string) => void;
}> = ({
  open,
  shopName,
  shortcode,
  shortcodeType = 'till',
  amount,
  providerLabel,
  reference,
  qrCodeBase64,
  staticQrImageUrl,
  qrPayload,
  isOnline,
  verifiedTx,
  onClose,
  onRefreshCheck,
  onNotify,
}) => {
  if (!open) return null;

  const isPaid = Boolean(verifiedTx);

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Customer Scan-to-Pay Display"
    >
      <div className="bg-white dark:bg-[#0A0A0A] rounded-3xl border border-slate-200 dark:border-neutral-800 max-w-lg mx-auto my-auto w-full p-6 space-y-4 text-center">
        <div className="flex items-start justify-between gap-2 text-left">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {providerLabel || 'CBK KE-QR / M-Pesa'}
            </p>
            <h3 className="text-xl font-extrabold text-slate-900 leading-tight">{shopName}</h3>
            {shortcode && (
              <p className="text-xs font-mono text-slate-600 mt-0.5">
                {shortcodeType.toUpperCase()} No: <strong>{shortcode}</strong>
                {reference ? ` · Ref: ${reference}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer QR display"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#ECF9F0] border border-[#BCE6C6] py-3 px-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#248F3B]">
            Amount Due
          </p>
          <p className="text-3xl font-black text-slate-900 tabular-nums mt-0.5">
            {formatMoney(amount)}
          </p>
        </div>

        {!isOnline && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 font-medium">
            Offline mode: Static CBK KE-QR shown — customer may need to confirm KES {formatMoney(amount)} in their wallet app.
          </div>
        )}

        <div className="flex flex-col items-center justify-center py-2">
          {qrCodeBase64 ? (
            <img
              src={
                qrCodeBase64.startsWith('data:')
                  ? qrCodeBase64
                  : `data:image/png;base64,${qrCodeBase64}`
              }
              alt="Dynamic Safaricom Scan-to-Pay QR"
              className="w-60 h-60 rounded-2xl border-2 border-slate-200 bg-white p-2"
            />
          ) : staticQrImageUrl ? (
            <img
              src={staticQrImageUrl}
              alt="Shop Lipa na M-Pesa QR Poster"
              className="w-60 h-60 rounded-2xl border-2 border-slate-200 bg-white object-contain p-1"
            />
          ) : (
            <QrSvgGraphic value={qrPayload} label="Customer Scan-to-Pay QR" sizePx={240} />
          )}
        </div>

        <div
          className={`rounded-xl border px-3 py-2.5 text-xs font-bold flex items-center justify-center gap-2 ${
            isPaid
              ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B]'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          {isPaid ? (
            <>
              <Check className="w-4 h-4" />
              <span>
                PAID — Ref {verifiedTx?.transId} ({formatMoney(verifiedTx?.amount || amount)})
                {verifiedTx?.payer ? ` · ${verifiedTx.payer}` : ''}
              </span>
            </>
          ) : (
            <>
              <RefreshCw className={`w-4 h-4 ${isOnline ? 'animate-spin' : ''}`} />
              <span>
                {isOnline
                  ? 'Waiting for M-Pesa / C2B payment confirmation...'
                  : 'Scan QR and read back customer SMS confirmation'}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {onRefreshCheck && isOnline && !isPaid && (
            <button
              type="button"
              onClick={onRefreshCheck}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Check Incoming Now
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(qrPayload);
              onNotify('CBK KE-QR payload copied');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy QR Code
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-bold"
          >
            {isPaid ? 'Done' : 'Back to POS'}
          </button>
        </div>
      </div>
    </div>
  );
};

export interface ShiftControlModalProps {
  open: boolean;
  mode: 'open' | 'movement' | 'close';
  activeShift: RegisterShift | null;
  shiftMovements: ShiftCashMovement[];
  closedZReport: ElaborateZReportSummary | null;
  shopName: string;
  kraPin?: string;
  dvcSrlNo?: string;
  bhfId?: string;
  location?: string;
  operatorName: string;
  hideProfit?: boolean;
  saving: boolean;
  onChangeMode: (nextMode: 'open' | 'movement' | 'close') => void;
  onClose: () => void;
  onOpenShift: (payload: { register_name: string; opening_float_kes: number }) => Promise<void>;
  onRecordMovement: (payload: {
    type: ShiftCashMovementType;
    amount_kes: number;
    reason: string;
    authorized_by?: string;
  }) => Promise<void>;
  onBlindCloseShift: (payload: {
    declared_cash_kes: number;
    denominations: CashDenominations;
    closing_notes?: string;
    verified_by_name?: string;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const ShiftControlModal: React.FC<ShiftControlModalProps> = ({
  open,
  mode,
  activeShift,
  shiftMovements,
  closedZReport,
  shopName,
  kraPin,
  dvcSrlNo,
  bhfId,
  location,
  operatorName,
  hideProfit,
  saving,
  onChangeMode,
  onClose,
  onOpenShift,
  onRecordMovement,
  onBlindCloseShift,
  onNotify,
}) => {
  const [registerName, setRegisterName] = useState('Counter 1');
  const [openingFloat, setOpeningFloat] = useState('0');
  const [moveType, setMoveType] = useState<ShiftCashMovementType>('PAYOUT_EXPENSE');
  const [moveAmount, setMoveAmount] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const [moveAuthBy, setMoveAuthBy] = useState('');
  const [denominations, setDenominations] = useState<CashDenominations>({
    kes_1000: 0,
    kes_500: 0,
    kes_200: 0,
    kes_100: 0,
    kes_50: 0,
    coins_kes: 0,
  });
  const [manualCountOverride, setManualCountOverride] = useState('');
  const [closingNotes, setClosingNotes] = useState('');
  const [verifiedBy, setVerifiedBy] = useState('');
  const [formErr, setFormErr] = useState('');

  useEffect(() => {
    if (!open) return;
    setFormErr('');
    setMoveAmount('');
    setMoveReason('');
    setClosingNotes('');
    setManualCountOverride('');
    setDenominations({
      kes_1000: 0,
      kes_500: 0,
      kes_200: 0,
      kes_100: 0,
      kes_50: 0,
      coins_kes: 0,
    });
  }, [open, mode]);

  const denomSubtotal = useMemo(() => computeCashDenominationsTotal(denominations), [denominations]);
  const countedCashTotal = useMemo(() => {
    if (denomSubtotal > 0) return denomSubtotal;
    const raw = Number(manualCountOverride || 0);
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : 0;
  }, [denomSubtotal, manualCountOverride]);

  const activeMovements = useMemo(
    () =>
      activeShift
        ? shiftMovements.filter((m) => m.shift_id === activeShift.id)
        : [],
    [activeShift, shiftMovements]
  );

  const zDigest = useMemo(
    () =>
      closedZReport
        ? formatZReportWhatsAppDigest(shopName, closedZReport, { hideProfit })
        : '',
    [closedZReport, hideProfit, shopName]
  );

  if (!open) return null;

  const handleOpenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    const fl = Math.max(0, Number(openingFloat || 0));
    if (!Number.isFinite(fl)) {
      setFormErr('Enter a valid opening float amount in KES.');
      return;
    }
    try {
      await onOpenShift({
        register_name: registerName.trim() || 'Counter 1',
        opening_float_kes: fl,
      });
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Unable to open shift.');
    }
  };

  const handleMoveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    const amt = Number(moveAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormErr('Amount must be greater than KES 0.');
      return;
    }
    if (moveReason.trim().length < 2) {
      setFormErr('Enter a brief reason (e.g. Milk & tokens, Safe drop to manager).');
      return;
    }
    try {
      await onRecordMovement({
        type: moveType,
        amount_kes: amt,
        reason: moveReason.trim(),
        authorized_by: moveAuthBy.trim() || undefined,
      });
      setMoveAmount('');
      setMoveReason('');
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to save till cash movement.');
    }
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    try {
      await onBlindCloseShift({
        declared_cash_kes: countedCashTotal,
        denominations,
        closing_notes: closingNotes.trim() || undefined,
        verified_by_name: verifiedBy.trim() || undefined,
      });
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to close shift.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 w-full h-full bg-[#F8F8F8] dark:bg-black flex flex-col overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Register Shift & Blind Close Control"
    >
      <div className="bg-white dark:bg-[#0A0A0A] border-x border-slate-200 dark:border-neutral-800 max-w-3xl mx-auto w-full flex-1 overflow-y-auto p-5 sm:p-8 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {closedZReport
                ? `Shift Closed — ${closedZReport.z_report_seq}`
                : activeShift
                  ? `${activeShift.z_report_seq} · ${activeShift.register_name}`
                  : 'Open Register Shift'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {closedZReport
                ? 'Blind close completed and expected vs declared variance computed.'
                : activeShift
                  ? `Opened ${formatDisplayDate(activeShift.opened_at.slice(0, 10))} by ${activeShift.opened_by_name} · Float ${formatMoney(activeShift.opening_float_kes)}`
                  : `Operator: ${operatorName} — Set opening cash float before taking counter payments.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shift modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {closedZReport ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500 font-semibold">Expected Drawer Cash</p>
                <p className="text-base font-bold text-slate-900 mt-1 tabular-nums font-mono">
                  {formatMoney(closedZReport.cash_drawer.expected_cash_in_drawer)}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-slate-500 font-semibold">Counted Declared Cash</p>
                <p className="text-base font-bold text-slate-900 mt-1 tabular-nums font-mono">
                  {formatMoney(closedZReport.cash_drawer.declared_cash ?? 0)}
                </p>
              </div>
              <div
                className={`rounded-xl border p-3 ${
                  closedZReport.cash_drawer.variance_status === 'BALANCED'
                    ? 'border-[#BCE6C6] bg-[#ECF9F0]'
                    : closedZReport.cash_drawer.variance_status === 'OVER'
                      ? 'border-amber-200 bg-amber-50'
                      : 'border-red-200 bg-red-50'
                }`}
              >
                <p className="font-semibold text-slate-700">
                  Variance ({closedZReport.cash_drawer.variance_status})
                </p>
                <p className="text-base font-bold mt-1 tabular-nums font-mono text-slate-900">
                  {closedZReport.cash_drawer.cash_variance && closedZReport.cash_drawer.cash_variance > 0
                    ? '+'
                    : ''}
                  {formatMoney(closedZReport.cash_drawer.cash_variance ?? 0)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">Net Sales (Incl. VAT)</span>
                <strong className="tabular-nums font-mono">
                  {formatMoney(closedZReport.waterfall.net_sales_incl_vat)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Expected Collections (incl. Debt In)</span>
                <strong className="tabular-nums font-mono">
                  {formatMoney(closedZReport.waterfall.expected_total_collections)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">M-Pesa Auto / Manual*</span>
                <span className="tabular-nums font-mono">
                  {formatMoney(closedZReport.digital_audit.mpesa_daraja_auto)} /{' '}
                  {formatMoney(closedZReport.digital_audit.mpesa_manual_til)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Manual Entries to Verify (*)</span>
                <strong className="tabular-nums font-mono text-[#B45309]">
                  {closedZReport.manual_audit_entries.length}
                </strong>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(zDigest);
                  onNotify('Z-Report WhatsApp digest copied to clipboard');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Owner Digest
              </button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(zDigest)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] text-xs font-bold text-[#248F3B] hover:bg-emerald-100"
              >
                Share to WhatsApp
              </a>
              <button
                type="button"
                onClick={() =>
                  printZReportThermal(
                    shopName,
                    kraPin,
                    closedZReport,
                    closedZReport.range_label,
                    80,
                    { hideProfit, dvcSrlNo, bhfId, location }
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-bold"
              >
                <Printer className="w-3.5 h-3.5" />
                Print 80mm Z-Report
              </button>
            </div>
          </div>
        ) : (
          <>
            {activeShift && (
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => onChangeMode('movement')}
                  className={`px-3 py-1.5 rounded-lg ${
                    mode === 'movement'
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Payout / Safe Drop
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMode('close')}
                  className={`px-3 py-1.5 rounded-lg ${
                    mode === 'close'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Blind Close Shift
                </button>
              </div>
            )}

            {formErr && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 font-medium">
                {formErr}
              </div>
            )}

            {(mode === 'open' || !activeShift) && (
              <form onSubmit={handleOpenSubmit} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Register / Till Name
                    </label>
                    <input
                      type="text"
                      value={registerName}
                      onChange={(e) => setRegisterName(e.target.value)}
                      placeholder="Counter 1 / Main Till"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Opening Cash Float (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={openingFloat}
                      onChange={(e) => setOpeningFloat(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {saving ? 'Opening...' : 'Open Register Shift'}
                  </button>
                </div>
              </form>
            )}

            {activeShift && mode === 'movement' && (
              <form onSubmit={handleMoveSubmit} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Movement Type
                    </label>
                    <select
                      value={moveType}
                      onChange={(e) => setMoveType(e.target.value as ShiftCashMovementType)}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
                    >
                      <option value="PAYOUT_EXPENSE">Cash Payout / Expense (-)</option>
                      <option value="SAFE_DROP">Safe Drop to Manager (-)</option>
                      <option value="FLOAT_TOPUP">Float Top-Up / Change (+)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Amount (KES)
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="any"
                      required
                      value={moveAmount}
                      onChange={(e) => setMoveAmount(e.target.value)}
                      placeholder="e.g. 500"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Reason / Description
                    </label>
                    <input
                      type="text"
                      required
                      value={moveReason}
                      onChange={(e) => setMoveReason(e.target.value)}
                      placeholder="e.g. Carrier bags, Milk, Manager safe drop"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Authorized By (Optional)
                    </label>
                    <input
                      type="text"
                      value={moveAuthBy}
                      onChange={(e) => setMoveAuthBy(e.target.value)}
                      placeholder="Supervisor / Owner"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                {activeMovements.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 max-h-36 overflow-y-auto">
                    <p className="text-[11px] font-bold uppercase text-slate-600">
                      Movements This Shift ({activeMovements.length})
                    </p>
                    {activeMovements.map((mv) => (
                      <div key={mv.id} className="flex justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 truncate">
                          <strong>{mv.type.replace('_', ' ')}</strong> · {mv.reason} ({mv.recorded_by_name})
                        </span>
                        <span className="font-mono font-bold tabular-nums shrink-0">
                          {mv.type === 'FLOAT_TOPUP' ? '+' : '-'}
                          {formatMoney(mv.amount_kes)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {saving ? 'Recording...' : 'Record Drawer Movement'}
                  </button>
                </div>
              </form>
            )}

            {activeShift && mode === 'close' && (
              <form onSubmit={handleCloseSubmit} className="space-y-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-slate-700">
                  <strong>Blind Close Mode:</strong> Count physical notes and coins in the cash drawer before viewing expected till totals. Variance will be computed automatically on close.
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      ['kes_1000', 'KES 1,000 Notes', 1000],
                      ['kes_500', 'KES 500 Notes', 500],
                      ['kes_200', 'KES 200 Notes', 200],
                      ['kes_100', 'KES 100 Notes', 100],
                      ['kes_50', 'KES 50 Notes', 50],
                    ] as const
                  ).map(([field, label, mult]) => (
                    <div key={field} className="rounded-xl border border-slate-200 bg-white p-2.5">
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        {label}
                      </label>
                      <div className="flex items-center justify-between gap-2">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={denominations[field] || ''}
                          placeholder="0"
                          onChange={(e) =>
                            setDenominations((prev) => ({
                              ...prev,
                              [field]: Math.max(0, Math.floor(Number(e.target.value || 0))),
                            }))
                          }
                          className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                        />
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {formatMoney((denominations[field] || 0) * mult)}
                        </span>
                      </div>
                    </div>
                  ))}
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      Coins Total (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={denominations.coins_kes || ''}
                      placeholder="0"
                      onChange={(e) =>
                        setDenominations((prev) => ({
                          ...prev,
                          coins_kes: Math.max(0, Number(e.target.value || 0)),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono tabular-nums"
                    />
                  </div>
                </div>

                {denomSubtotal === 0 && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Or Enter Total Counted Cash Directly (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={manualCountOverride}
                      onChange={(e) => setManualCountOverride(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                )}

                <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0] px-3.5 py-2.5 flex items-center justify-between">
                  <span className="font-bold text-[#248F3B]">Counted Physical Cash Declared</span>
                  <span className="text-lg font-extrabold text-slate-900 font-mono tabular-nums">
                    {formatMoney(countedCashTotal)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Verified By Manager (Optional)
                    </label>
                    <input
                      type="text"
                      value={verifiedBy}
                      onChange={(e) => setVerifiedBy(e.target.value)}
                      placeholder="Supervisor / Owner name"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Closing Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={closingNotes}
                      onChange={(e) => setClosingNotes(e.target.value)}
                      placeholder="Any variance explanation..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {saving ? 'Closing Shift...' : 'Confirm Blind Close & Issue Z-Report'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};


