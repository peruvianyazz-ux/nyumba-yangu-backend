import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type { FixedAssetRegisterReportResponse } from './fixedAssetsApi.ts';

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function minorToKesNum(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function exportAssetRegisterCsv(
  shopName: string,
  report: FixedAssetRegisterReportResponse
): void {
  const headers = [
    'Asset Code',
    'Asset Name',
    'Category',
    'Location / Branch',
    'Purchase Date',
    'Method',
    'Life (Months)',
    'Cost (KES)',
    'Net Revaluation (KES)',
    'Accumulated Dep (KES)',
    'Impairment (KES)',
    'Carrying NBV (KES)',
    'Tax WDV (KES)',
    'Reval Reserve (KES)',
    'Status',
    'Last Depreciated',
  ];
  const rows = report.register.map((a) => [
    a.asset_code || a.id,
    a.name,
    a.category_label,
    a.location_label,
    a.purchase_date,
    a.depreciation_method,
    a.useful_life_months,
    minorToKesNum(a.cost_minor).toFixed(2),
    minorToKesNum(a.net_revaluation_minor).toFixed(2),
    minorToKesNum(a.accumulated_dep_minor).toFixed(2),
    minorToKesNum(a.impairment_loss_minor).toFixed(2),
    minorToKesNum(a.carrying_amount_minor).toFixed(2),
    minorToKesNum(a.tax_wdv_minor).toFixed(2),
    minorToKesNum(a.revaluation_reserve_minor).toFixed(2),
    a.status,
    a.last_depreciated_ym || 'Pending',
  ]);
  const csv = [headers, ...rows]
    .map((line) => line.map(escapeCsvCell).join(','))
    .join('\n');
  const slug = (shopName || 'maze').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerDownload(
    `${slug}-asset-register-${report.period_ym}.csv`,
    new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  );
}

export function exportDepreciationScheduleCsv(
  shopName: string,
  report: FixedAssetRegisterReportResponse
): void {
  const headers = [
    'Schedule Type',
    'Period (YYYY-MM)',
    'Asset Code',
    'Asset Name',
    'Method',
    'Opening NBV (KES)',
    'Depreciation (KES)',
    'Closing NBV (KES)',
    'Journal ID',
  ];
  const assetById = new Map(report.register.map((a) => [a.id, a]));
  const postedRows = report.posted_depreciation_history.map((h) => {
    const asset = assetById.get(h.asset_id);
    return [
      'POSTED',
      h.period_ym,
      asset?.asset_code || h.asset_id,
      asset?.name || h.asset_id,
      h.method,
      minorToKesNum(h.opening_nbv_minor).toFixed(2),
      minorToKesNum(h.depreciation_minor).toFixed(2),
      minorToKesNum(h.closing_nbv_minor).toFixed(2),
      h.journal_id || '',
    ];
  });
  const projectedRows = report.projected_depreciation_schedule.map((p) => [
    'PROJECTED',
    p.period_ym,
    p.asset_code,
    p.asset_name,
    p.method,
    minorToKesNum(p.opening_nbv_minor).toFixed(2),
    minorToKesNum(p.depreciation_minor).toFixed(2),
    minorToKesNum(p.closing_nbv_minor).toFixed(2),
    '',
  ]);
  const csv = [headers, ...postedRows, ...projectedRows]
    .map((line) => line.map(escapeCsvCell).join(','))
    .join('\n');
  const slug = (shopName || 'maze').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  triggerDownload(
    `${slug}-depreciation-schedule-${report.period_ym}.csv`,
    new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  );
}

export function exportFixedAssetsWorkbook(
  shopName: string,
  report: FixedAssetRegisterReportResponse
): void {
  const wb = XLSX.utils.book_new();

  const registerSheet = XLSX.utils.json_to_sheet(
    report.register.map((a) => ({
      'Asset Code': a.asset_code || a.id,
      Name: a.name,
      Category: a.category_label,
      Location: a.location_label,
      'Purchase Date': a.purchase_date,
      Method: a.depreciation_method,
      'Life (Months)': a.useful_life_months,
      'Cost (KES)': minorToKesNum(a.cost_minor),
      'Net Revaluation (KES)': minorToKesNum(a.net_revaluation_minor),
      'Accum Dep (KES)': minorToKesNum(a.accumulated_dep_minor),
      'Impairment (KES)': minorToKesNum(a.impairment_loss_minor),
      'Carrying NBV (KES)': minorToKesNum(a.carrying_amount_minor),
      'Tax WDV (KES)': minorToKesNum(a.tax_wdv_minor),
      'Reval Reserve (KES)': minorToKesNum(a.revaluation_reserve_minor),
      Status: a.status,
    }))
  );
  XLSX.utils.book_append_sheet(wb, registerSheet, 'Asset Register');

  const scheduleSheet = XLSX.utils.json_to_sheet(
    report.projected_depreciation_schedule.map((p) => ({
      Period: p.period_ym,
      'Asset Code': p.asset_code,
      'Asset Name': p.asset_name,
      Method: p.method,
      'Opening NBV (KES)': minorToKesNum(p.opening_nbv_minor),
      'Depreciation (KES)': minorToKesNum(p.depreciation_minor),
      'Closing NBV (KES)': minorToKesNum(p.closing_nbv_minor),
    }))
  );
  XLSX.utils.book_append_sheet(wb, scheduleSheet, 'Depreciation Schedule');

  const leaseSheet = XLSX.utils.json_to_sheet(
    report.leases.map((l) => ({
      'Lease Code': l.lease_code,
      Lessor: l.lessor_name,
      Asset: l.asset_description,
      'Start Date': l.start_date,
      'Term (Months)': l.term_months,
      'Initial ROU (KES)': minorToKesNum(l.initial_rou_minor),
      'ROU Accum Dep (KES)': minorToKesNum(l.rou_accum_dep_minor),
      'Lease Liability Bal (KES)': minorToKesNum(l.liability_balance_minor),
      Status: l.status,
    }))
  );
  XLSX.utils.book_append_sheet(wb, leaseSheet, 'IFRS 16 Leases');

  const slug = (shopName || 'maze').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  XLSX.writeFile(wb, `${slug}-fixed-assets-${report.period_ym}.xlsx`);
}

export function exportFixedAssetsPdf(
  shopName: string,
  report: FixedAssetRegisterReportResponse
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  let y = 44;

  const ensureSpace = (needed = 24) => {
    if (y + needed > 790) {
      doc.addPage();
      y = 44;
    }
  };

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`${shopName || 'Maze Business'} - Fixed Asset Register & Schedule`, 40, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Period: ${report.period_ym} | Projected Horizon: ${report.horizon_months} months | Total Assets: ${report.register.length}`,
    40,
    y
  );
  y += 14;
  doc.line(40, y, 555, y);
  y += 18;

  doc.setFont('helvetica', 'bold');
  doc.text('Asset Register Summary (KES)', 40, y);
  y += 14;
  doc.setFontSize(8.5);
  doc.text('Code & Name', 40, y);
  doc.text('Method', 235, y);
  doc.text('Cost', 345, y, { align: 'right' });
  doc.text('Accum Dep', 435, y, { align: 'right' });
  doc.text('NBV', 550, y, { align: 'right' });
  y += 12;

  doc.setFont('helvetica', 'normal');
  for (const a of report.register.slice(0, 80)) {
    ensureSpace(15);
    doc.text(`${a.asset_code || a.id} ${a.name}`.slice(0, 36), 40, y);
    doc.text(a.depreciation_method.replace(/_/g, ' ').slice(0, 14), 235, y);
    doc.text(minorToKesNum(a.cost_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 345, y, { align: 'right' });
    doc.text(minorToKesNum(a.accumulated_dep_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 435, y, { align: 'right' });
    doc.text(minorToKesNum(a.carrying_amount_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 550, y, { align: 'right' });
    y += 13;
  }

  y += 12;
  ensureSpace(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Projected Depreciation Schedule (KES)', 40, y);
  y += 14;
  doc.setFontSize(8.5);
  doc.text('Period', 40, y);
  doc.text('Asset', 110, y);
  doc.text('Opening NBV', 370, y, { align: 'right' });
  doc.text('Dep Charge', 460, y, { align: 'right' });
  doc.text('Closing NBV', 550, y, { align: 'right' });
  y += 12;

  doc.setFont('helvetica', 'normal');
  for (const p of report.projected_depreciation_schedule.slice(0, 80)) {
    ensureSpace(15);
    doc.text(p.period_ym, 40, y);
    doc.text(`${p.asset_code} ${p.asset_name}`.slice(0, 34), 110, y);
    doc.text(minorToKesNum(p.opening_nbv_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 370, y, { align: 'right' });
    doc.text(minorToKesNum(p.depreciation_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 460, y, { align: 'right' });
    doc.text(minorToKesNum(p.closing_nbv_minor).toLocaleString(undefined, { minimumFractionDigits: 2 }), 550, y, { align: 'right' });
    y += 13;
  }

  doc.save(`maze-fixed-assets-${report.period_ym}.pdf`);
}
