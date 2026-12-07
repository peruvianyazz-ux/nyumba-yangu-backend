import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  minorToMajorNumber,
  type ComparativeStatementLine,
  type FinancialRatioItem,
  type ReportingPackageResult,
} from '../shared/reporting/statementsAndRatios.ts';
import { COPYRIGHT_NOTICE } from '../shared/syncCore.ts';

function cleanPdf(text: unknown): string {
  return String(text ?? '')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u00b7/g, ' | ')
    .replace(/\u2192/g, '->');
}

function fmtMinor(minor: number, currency: string): string {
  const major = minorToMajorNumber(minor);
  return `${currency} ${major.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtRatioVal(r: FinancialRatioItem, currency: string, val: number | null): string {
  if (val === null) return 'N/A';
  if (r.unit === 'pct') return `${val.toFixed(2)}%`;
  if (r.unit === 'days') return `${val.toFixed(1)} days`;
  if (r.unit === 'minor') return `${currency} ${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${val.toFixed(2)}x`;
}

export function exportReportingPackagePdf(opts: {
  shopName: string;
  report: ReportingPackageResult;
}): void {
  const { report } = opts;
  const cur = report.presentation_currency || 'KES';
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 42;

  const ensureSpace = (needed = 22) => {
    if (y + needed > 785) {
      doc.addPage();
      y = 42;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(cleanPdf(`${opts.shopName} - ${report.legal_entity_name}`), 40, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    cleanPdf(
      `Framework: ${report.profit_and_loss.framework}${
        report.profit_and_loss.is_ifrs18_active ? ' + IFRS 18 Presentation' : ''
      } | Period: ${report.from_period_ym}..${report.to_period_ym} vs ${
        report.compare_from_period_ym
      }..${report.compare_to_period_ym}`
    ),
    40,
    y
  );
  y += 13;
  doc.text(
    cleanPdf(
      `Branch Filter: ${report.branch_id || 'All Branches'} | Currency: ${cur} | Policy Verification: ${
        report.active_policy.verification_status
      }`
    ),
    40,
    y
  );
  y += 10;
  doc.setDrawColor(180);
  doc.line(40, y, 555, y);
  y += 18;

  const writeTableHeader = (title: string) => {
    ensureSpace(34);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(cleanPdf(title), 40, y);
    y += 14;
    doc.setFontSize(8.5);
    doc.text('Line Item', 40, y);
    doc.text('Current', 385, y, { align: 'right' });
    doc.text('Comparative', 475, y, { align: 'right' });
    doc.text('Variance', 555, y, { align: 'right' });
    y += 10;
    doc.line(40, y, 555, y);
    y += 12;
  };

  const writeLines = (lines: readonly ComparativeStatementLine[]) => {
    for (const l of lines) {
      ensureSpace(16);
      const isBold = Boolean(l.is_subtotal || l.is_total);
      doc.setFont('helvetica', isBold ? 'bold' : 'normal');
      doc.setFontSize(isBold ? 9 : 8.5);
      const indent = (l.indent || 0) * 10;
      doc.text(cleanPdf(l.label).slice(0, 52), 40 + indent, y);
      doc.text(fmtMinor(l.current_minor, cur), 385, y, { align: 'right' });
      doc.text(fmtMinor(l.comparative_minor, cur), 475, y, { align: 'right' });
      doc.text(fmtMinor(l.variance_minor, cur), 555, y, { align: 'right' });
      y += 14;
    }
    y += 10;
  };

  writeTableHeader(
    `1. Statement of Profit & Loss (${
      report.profit_and_loss.is_ifrs18_active ? 'IFRS 18 Categories' : report.profit_and_loss.framework
    })`
  );
  writeLines(report.profit_and_loss.lines);

  writeTableHeader('2. Statement of Financial Position (Balance Sheet)');
  writeLines(report.balance_sheet.lines);

  writeTableHeader('3. Statement of Cash Flows (Indirect Method)');
  writeLines(report.cash_flow_indirect.lines);

  writeTableHeader('4. Statement of Cash Flows (Direct Method)');
  writeLines(report.cash_flow_direct.lines);

  ensureSpace(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('5. Financial Ratio Library', 40, y);
  y += 16;
  for (const r of report.ratios) {
    ensureSpace(28);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.text(cleanPdf(`[${r.category}] ${r.name}`), 40, y);
    doc.text(fmtRatioVal(r, cur, r.current_value), 470, y, { align: 'right' });
    doc.text(`Comp: ${fmtRatioVal(r, cur, r.comparative_value)}`, 555, y, { align: 'right' });
    y += 11;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.text(cleanPdf(`Formula: ${r.formula} | ${r.definition}`).slice(0, 104), 48, y);
    y += 13;
  }

  ensureSpace(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('6. Notes Pack Skeleton', 40, y);
  y += 16;
  for (const n of report.notes_pack) {
    ensureSpace(34);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(cleanPdf(`${n.note_code}: ${n.title} [${n.verification_status}]`), 40, y);
    if (n.total_current_minor !== 0) {
      doc.text(fmtMinor(n.total_current_minor, cur), 555, y, { align: 'right' });
    }
    y += 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const wrapped = doc.splitTextToSize(cleanPdf(n.narrative), 505) as string[];
    for (const line of wrapped) {
      ensureSpace(12);
      doc.text(line, 48, y);
      y += 11;
    }
    y += 6;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(110);
  doc.text(
    cleanPdf(`${COPYRIGHT_NOTICE} | Generated ${new Date().toISOString().slice(0, 16)}`),
    40,
    816
  );

  doc.save(
    `maze-financial-report-${report.from_period_ym}-to-${report.to_period_ym}.pdf`
  );
}

export function exportReportingPackageExcel(opts: {
  shopName: string;
  report: ReportingPackageResult;
}): void {
  const { report } = opts;
  const wb = XLSX.utils.book_new();
  const cur = report.presentation_currency || 'KES';

  const toSheetRows = (lines: readonly ComparativeStatementLine[]) =>
    lines.map((l) => ({
      Section: l.section,
      Line_Key: l.line_key,
      Description: l.label,
      Note_Ref: l.note_ref || '',
      Current_Amount: minorToMajorNumber(l.current_minor),
      Comparative_Amount: minorToMajorNumber(l.comparative_minor),
      Variance_Amount: minorToMajorNumber(l.variance_minor),
      Variance_Pct: l.variance_bps !== null ? Number((l.variance_bps / 100).toFixed(2)) : null,
      Currency: cur,
      Drilldown_Accounts: l.account_codes.join(', '),
    }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        Entity: report.legal_entity_name,
        Branch_Filter: report.branch_id || 'ALL_BRANCHES',
        Framework: report.profit_and_loss.framework,
        IFRS18_Active: report.profit_and_loss.is_ifrs18_active ? 'YES' : 'NO',
        IFRS18_Effective_From: report.profit_and_loss.ifrs18_effective_from,
        IFRS18_Reason: report.profit_and_loss.ifrs18_activation_reason,
        Current_Range: `${report.from_period_ym}..${report.to_period_ym}`,
        Comparative_Range: `${report.compare_from_period_ym}..${report.compare_to_period_ym}`,
        Compare_Mode: report.compare_mode,
        Period_Days: report.period_days,
        Day_Count_Basis: report.effective_rules.day_count_basis,
        Policy_Verification: report.active_policy.verification_status,
        Statutory_Tax_Rule_Verification: report.effective_rules.statutory_tax_verification,
      },
    ]),
    'Policy_Metadata'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(toSheetRows(report.profit_and_loss.lines)),
    'Profit_and_Loss'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(toSheetRows(report.balance_sheet.lines)),
    'Balance_Sheet'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(toSheetRows(report.cash_flow_indirect.lines)),
    'Cash_Flow_Indirect'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(toSheetRows(report.cash_flow_direct.lines)),
    'Cash_Flow_Direct'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      report.ratios.map((r) => ({
        Category: r.category,
        Ratio: r.name,
        Unit: r.unit,
        Current_Value: r.current_value,
        Comparative_Value: r.comparative_value,
        Variance: r.variance_value,
        Numerator: minorToMajorNumber(r.numerator_minor),
        Denominator: minorToMajorNumber(r.denominator_minor),
        Formula: r.formula,
        Definition: r.definition,
        Interpretation: r.interpretation,
        Drilldown_Accounts: r.drilldown_account_codes.join(', '),
      }))
    ),
    'Financial_Ratios'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      report.notes_pack.map((n) => ({
        Note_Code: n.note_code,
        Title: n.title,
        Framework: n.framework,
        Verification_Status: n.verification_status,
        Current_Total: minorToMajorNumber(n.total_current_minor),
        Comparative_Total: minorToMajorNumber(n.total_comparative_minor),
        Narrative: n.narrative,
        Accounts: n.account_codes.join(', '),
      }))
    ),
    'Notes_Pack'
  );

  const slug = String(opts.shopName || 'maze')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  XLSX.writeFile(
    wb,
    `${slug || 'maze'}-reporting-pack-${report.from_period_ym}-to-${report.to_period_ym}.xlsx`
  );
}
