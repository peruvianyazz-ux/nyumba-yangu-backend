import { jsPDF } from 'jspdf';
import {
  buildStatement,
  formatMoney,
  formatQty,
  summarizeBusiness,
  summarizeShiftPayments,
} from '../shared/summaryCore.ts';
import { COPYRIGHT_NOTICE } from '../shared/syncCore.ts';
import type {
  EtimsVendorConfig,
  HouseholdData,
  ShiftPaymentSummary,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';

function cleanPdfText(text: unknown): string {
  return String(text ?? '')
    .replace(/\u2014/g, '-')
    .replace(/\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u00b7/g, ' | ')
    .replace(/\u2192/g, '->');
}

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function printHtmlDocument(title: string, bodyHtml: string, thermalWidthMm?: 58 | 80): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const existing = document.getElementById('maze-print-root');
  if (existing) existing.remove();
  const existingStyle = document.getElementById('maze-thermal-page-style');
  if (existingStyle) existingStyle.remove();

  if (thermalWidthMm) {
    const pageStyle = document.createElement('style');
    pageStyle.id = 'maze-thermal-page-style';
    pageStyle.textContent = `@media print { @page { size: ${thermalWidthMm}mm auto; margin: 2mm; } }`;
    document.head.appendChild(pageStyle);
  }

  const container = document.createElement('div');
  container.id = 'maze-print-root';
  if (thermalWidthMm) {
    container.style.width = `${thermalWidthMm - 4}mm`;
    container.style.margin = '0 auto';
  }
  container.innerHTML = bodyHtml;
  document.body.appendChild(container);

  const prevTitle = document.title;
  document.title = title;

  const cleanup = () => {
    document.title = prevTitle;
    const node = document.getElementById('maze-print-root');
    if (node) node.remove();
    const pStyle = document.getElementById('maze-thermal-page-style');
    if (pStyle) pStyle.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    window.print();
    window.setTimeout(cleanup, 1200);
  }, 60);
}

export function printThermalReceiptDocument(
  title: string,
  receiptHtml: string,
  widthMm: 58 | 80 = 80
): void {
  printHtmlDocument(title, receiptHtml, widthMm);
}

export function printZReportThermal(
  shopName: string,
  kraPin: string | undefined,
  summary: ShiftPaymentSummary,
  rangeLabel: string,
  widthMm: 58 | 80 = 80
): void {
  const fontSize = widthMm === 58 ? '10px' : '11px';
  const breakdownRows = (summary.breakdown || [])
    .map(
      (row) => `
      <tr>
        <td style="padding:3px 0;border-bottom:1px dotted #cbd5e1">
          <div style="font-weight:700">${escapeHtml(row.payment_method.toUpperCase())} (${escapeHtml(row.kra_code)})</div>
          <div style="font-size:9px;color:#475569">${escapeHtml(row.provider)} · ${escapeHtml(row.capture_mode)} (${row.tx_count})</div>
        </td>
        <td style="padding:3px 0;border-bottom:1px dotted #cbd5e1;text-align:right;font-weight:700;vertical-align:top">
          ${escapeHtml(formatMoney(row.total_amount))}
        </td>
      </tr>`
    )
    .join('');

  const cashierRows = (summary.cashierBreakdown || [])
    .map(
      (c) => `
      <tr>
        <td style="padding:3px 0;border-bottom:1px dotted #cbd5e1">
          <div style="font-weight:700">${escapeHtml(c.cashier_name)} (${c.tx_count})</div>
          <div style="font-size:9px;color:#475569">Cash ${escapeHtml(formatMoney(c.cash_amount))} · M-Pesa ${escapeHtml(formatMoney(c.mpesa_amount + c.wallet_amount))} · Bank ${escapeHtml(formatMoney(c.bank_amount))}</div>
        </td>
        <td style="padding:3px 0;border-bottom:1px dotted #cbd5e1;text-align:right;font-weight:700;vertical-align:top">
          ${escapeHtml(formatMoney(c.total_amount))}
        </td>
      </tr>`
    )
    .join('');

  printThermalReceiptDocument(
    `Z-Report - ${shopName}`,
    `<div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;font-size:${fontSize};line-height:1.35">
      <div style="text-align:center;border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        <div style="font-size:13px;font-weight:800">${escapeHtml(shopName)}</div>
        ${kraPin ? `<div>KRA PIN: ${escapeHtml(kraPin)}</div>` : ''}
        <div style="font-weight:700;margin-top:2px">END-OF-DAY Z-REPORT</div>
        <div style="font-size:9px;color:#475569">Range: ${escapeHtml(rangeLabel)}</div>
      </div>
      <div style="border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        <div style="display:flex;justify-content:space-between"><span>Net Revenue</span><strong>${escapeHtml(formatMoney(summary.totalRevenue))}</strong></div>
        <div style="display:flex;justify-content:space-between"><span>Auto-Verified Digital</span><strong>${escapeHtml(formatMoney(summary.autoVerifiedTotal ?? 0))}</strong></div>
        <div style="display:flex;justify-content:space-between"><span>Manual Cashier Audit</span><strong>${escapeHtml(formatMoney(summary.manualAuditTotal ?? 0))}</strong></div>
        <div style="display:flex;justify-content:space-between"><span>Offline Fallback</span><strong>${escapeHtml(formatMoney(summary.offlineManualTotal ?? 0))}</strong></div>
        ${(summary.pendingBankClearanceCount ?? 0) > 0 ? `<div style="display:flex;justify-content:space-between"><span>Pending Bank Clearance (${summary.pendingBankClearanceCount})</span><strong>${escapeHtml(formatMoney(summary.pendingBankClearanceTotal ?? 0))}</strong></div>` : ''}
        ${(summary.creditReceivableBalance ?? 0) > 0 ? `<div style="display:flex;justify-content:space-between"><span>Credit Receivable</span><strong>${escapeHtml(formatMoney(summary.creditReceivableBalance ?? 0))}</strong></div>` : ''}
        <div style="display:flex;justify-content:space-between"><span>Credit Notes (R)</span><span>${escapeHtml(formatMoney(summary.creditNotesTotal))}</span></div>
      </div>
      <div style="border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        <div style="font-weight:700;margin-bottom:2px">KRA pmtTyCd Totals</div>
        <div style="display:flex;justify-content:space-between"><span>01 Cash</span><span>${escapeHtml(formatMoney(summary.kraCash01))}</span></div>
        <div style="display:flex;justify-content:space-between"><span>05 Mobile/QR</span><span>${escapeHtml(formatMoney(summary.kraMobileMoney05))}</span></div>
        <div style="display:flex;justify-content:space-between"><span>04 Card PDQ</span><span>${escapeHtml(formatMoney(summary.kraBankCard04))}</span></div>
        <div style="display:flex;justify-content:space-between"><span>06 Bank / Split</span><span>${escapeHtml(formatMoney(summary.kraMixed06))}</span></div>
        <div style="display:flex;justify-content:space-between"><span>02 Credit</span><span>${escapeHtml(formatMoney(summary.creditTotal))}</span></div>
      </div>
      ${
        cashierRows
          ? `<table style="width:100%;border-collapse:collapse;font-size:${fontSize};margin-bottom:6px">
              <thead>
                <tr>
                  <th style="text-align:left;padding-bottom:3px;border-bottom:1px solid #334155">Cashier / Staff Totals</th>
                  <th style="text-align:right;padding-bottom:3px;border-bottom:1px solid #334155">Total</th>
                </tr>
              </thead>
              <tbody>${cashierRows}</tbody>
            </table>`
          : ''
      }
      <table style="width:100%;border-collapse:collapse;font-size:${fontSize}">
        <thead>
          <tr>
            <th style="text-align:left;padding-bottom:3px;border-bottom:1px solid #334155">Channel / Audit Mode</th>
            <th style="text-align:right;padding-bottom:3px;border-bottom:1px solid #334155">Total</th>
          </tr>
        </thead>
        <tbody>${breakdownRows || '<tr><td colspan="2" style="padding:6px 0;text-align:center">No settled transactions</td></tr>'}</tbody>
      </table>
      <div style="text-align:center;margin-top:8px;font-size:9px;color:#475569">Printed ${escapeHtml(new Date().toLocaleString('en-GB'))}</div>
    </div>`,
    widthMm
  );
}

export function downloadStatementPdf(
  username: string,
  data: HouseholdData,
  startIso?: string | null,
  endIso?: string | null
): void {
  const stmt = buildStatement(data, startIso, endIso);
  const period =
    stmt.start && stmt.end ? `${stmt.start} to ${stmt.end}` : 'All recorded dates';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const generated = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const drawPageChrome = () => {
    doc.setFillColor(31, 95, 207);
    doc.rect(0, 0, 210, 4, 'F');
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('Maze Home Manager - Expenditure Statement', 14, 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      cleanPdfText(`Account: ${username}   |   Period: ${period}   |   Generated: ${generated}`),
      14,
      21
    );
    doc.setTextColor(15, 23, 42);
  };

  drawPageChrome();

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(242, 246, 253);
  doc.rect(14, 26, 60, 11, 'FD');
  doc.rect(74, 26, 62, 11, 'FD');
  doc.rect(136, 26, 60, 11, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Transactions: ${stmt.count}`, 17, 33);
  doc.text(`Total Spent: ${formatMoney(stmt.total)}`, 77, 33);
  doc.text(`Undated omitted: ${stmt.undated}`, 139, 33);

  const cols = [
    { label: '#', w: 9, align: 'right' as const },
    { label: 'Date', w: 22, align: 'left' as const },
    { label: 'Ref', w: 19, align: 'left' as const },
    { label: 'Item / Brand / Store', w: 62, align: 'left' as const },
    { label: 'Qty', w: 13, align: 'right' as const },
    { label: 'Unit Price', w: 19, align: 'right' as const },
    { label: 'Amount', w: 19, align: 'right' as const },
    { label: 'Running', w: 19, align: 'right' as const },
  ];

  const drawTableHeader = (yPos: number) => {
    doc.setFillColor(31, 95, 207);
    doc.setDrawColor(31, 95, 207);
    doc.rect(14, yPos, 182, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    let x = 14;
    for (const c of cols) {
      const tx = c.align === 'right' ? x + c.w - 1.5 : x + 1.5;
      doc.text(c.label, tx, yPos + 4.8, { align: c.align });
      x += c.w;
    }
    doc.setTextColor(15, 23, 42);
    return yPos + 7;
  };

  let y = drawTableHeader(42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  if (stmt.rows.length === 0) {
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, y, 182, 10);
    doc.text('No dated entries in this period.', 105, y + 6.5, { align: 'center' });
    y += 12;
  } else {
    stmt.rows.forEach((row, idx) => {
      if (y > 268) {
        doc.addPage();
        drawPageChrome();
        y = drawTableHeader(28);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(14, y, 182, 6.2, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(14, y + 6.2, 196, y + 6.2);

      const brandPart = row.brand ? ` [${row.brand}]` : '';
      const storePart = row.store ? ` (${row.store})` : '';
      let label = cleanPdfText(`${row.product}${brandPart}${storePart}`);
      if (label.length > 38) {
        label = `${label.slice(0, 35)}...`;
      }

      const vals = [
        String(row.no),
        row.date,
        row.ref.slice(0, 8),
        label,
        formatQty(row.qty),
        formatMoney(row.unit_price),
        formatMoney(row.total),
        formatMoney(row.running),
      ];

      let x = 14;
      vals.forEach((val, ci) => {
        const col = cols[ci];
        const tx = col.align === 'right' ? x + col.w - 1.5 : x + 1.5;
        doc.text(val, tx, y + 4.3, { align: col.align });
        x += col.w;
      });
      y += 6.2;
    });
  }

  const months = Object.entries(stmt.by_month).sort(([a], [b]) => a.localeCompare(b));
  if (months.length > 0) {
    if (y > 245) {
      doc.addPage();
      drawPageChrome();
      y = 28;
    }
    y += 6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Monthly Totals', 14, y);
    y += 3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    for (const [month, total] of months) {
      if (y > 272) {
        doc.addPage();
        drawPageChrome();
        y = 28;
      }
      doc.setDrawColor(203, 213, 225);
      doc.rect(14, y, 36, 6.5);
      doc.rect(50, y, 48, 6.5);
      doc.text(month, 16, y + 4.5);
      doc.text(formatMoney(total), 96, y + 4.5, { align: 'right' });
      y += 6.5;
    }
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${p} of ${pageCount}  |  ${cleanPdfText(COPYRIGHT_NOTICE)}`, 105, 287, {
      align: 'center',
    });
  }

  doc.save('Maze_Expenditure_Statement.pdf');
}

export function printStatementSheet(
  username: string,
  data: HouseholdData,
  startIso?: string | null,
  endIso?: string | null
): void {
  const stmt = buildStatement(data, startIso, endIso);
  const period = stmt.start && stmt.end ? `${stmt.start} to ${stmt.end}` : 'All recorded dates';
  const rowsHtml = stmt.rows
    .map(
      (r) => `
      <tr>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${r.no}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escapeHtml(r.date)}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escapeHtml(r.product)}${r.brand ? ` [${escapeHtml(r.brand)}]` : ''}${r.store ? ` (${escapeHtml(r.store)})` : ''}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatQty(r.qty))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatMoney(r.unit_price))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600">${escapeHtml(formatMoney(r.total))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatMoney(r.running))}</td>
      </tr>`
    )
    .join('');

  printHtmlDocument(
    'Maze Expenditure Statement',
    `<div style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:16px">
      <div style="border-top:4px solid #1F5FCF;padding-top:12px;margin-bottom:14px">
        <h1 style="margin:0;font-size:20px">Maze® Home Manager — Expenditure Statement</h1>
        <p style="margin:4px 0 0;font-size:12px;color:#475569">Account: ${escapeHtml(username)} · Period: ${escapeHtml(period)}</p>
      </div>
      <div style="display:flex;gap:12px;margin-bottom:14px;font-size:13px">
        <div style="border:1px solid #cbd5e1;padding:8px 12px;flex:1"><strong>Transactions:</strong> ${stmt.count}</div>
        <div style="border:1px solid #cbd5e1;padding:8px 12px;flex:1"><strong>Total Spent:</strong> ${escapeHtml(formatMoney(stmt.total))}</div>
        <div style="border:1px solid #cbd5e1;padding:8px 12px;flex:1"><strong>Undated omitted:</strong> ${stmt.undated}</div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:#1F5FCF;color:#fff">
            <th style="padding:7px;text-align:right">#</th>
            <th style="padding:7px;text-align:left">Date</th>
            <th style="padding:7px;text-align:left">Item / Brand / Store</th>
            <th style="padding:7px;text-align:right">Qty</th>
            <th style="padding:7px;text-align:right">Unit Price</th>
            <th style="padding:7px;text-align:right">Amount</th>
            <th style="padding:7px;text-align:right">Running</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="7" style="padding:14px;text-align:center">No dated entries in this period.</td></tr>'}</tbody>
      </table>
      <p style="margin-top:18px;font-size:11px;color:#64748b;text-align:center">${escapeHtml(COPYRIGHT_NOTICE)}</p>
    </div>`
  );
}

function filterRange<T extends { date: string }>(
  rows: T[],
  startIso?: string | null,
  endIso?: string | null
): T[] {
  return rows.filter((r) => {
    const d = r.date || '';
    if (startIso && d < startIso) return false;
    if (endIso && d > endIso) return false;
    return true;
  });
}

export function downloadBusinessSummaryPdf(
  username: string,
  shopName: string,
  skus: VendorSku[],
  restocks: VendorRestockPurchase[],
  sales: VendorSale[],
  startIso?: string | null,
  endIso?: string | null,
  etimsConfig?: Partial<EtimsVendorConfig> | null
): void {
  const filteredRestocks = filterRange(restocks, startIso, endIso);
  const filteredSales = filterRange(sales, startIso, endIso);
  const sum = summarizeBusiness(skus, filteredRestocks, filteredSales, new Date(), { etimsConfig });
  const shift = summarizeShiftPayments(filteredSales);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 0, 210, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('Maze Business - P&L, KRA Tax & Stock Statement', 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const pinLabel = etimsConfig?.tin ? ` | KRA PIN: ${etimsConfig.tin}` : '';
  doc.text(
    cleanPdfText(
      `Vendor: ${shopName || username} (${username})${pinLabel} | Range: ${startIso || 'All'} to ${endIso || 'All'}`
    ),
    14,
    21
  );

  const boxes = [
    ['Gross Revenue', formatMoney(sum.revenue_total)],
    ['Net Sales (Ex-VAT)', formatMoney(sum.tax.revenue_net_ex_vat)],
    ['Gross Profit', formatMoney(sum.gross_profit)],
    ['Output VAT', formatMoney(sum.tax.output_vat_total)],
    ['Input VAT Claim', formatMoney(sum.tax.input_vat_total)],
    [
      sum.tax.tax_regime === 'turnover_tax' ? 'Turnover Tax (1.5%)' : 'Net VAT Payable',
      formatMoney(
        sum.tax.tax_regime === 'turnover_tax'
          ? sum.tax.turnover_tax_payable
          : sum.tax.net_vat_payable
      ),
    ],
    ['Post-Tax Net Profit', `${formatMoney(sum.tax.net_profit_post_tax)} (${sum.tax.net_margin_post_tax_pct.toFixed(1)}%)`],
    ['Stock Value (Retail)', formatMoney(sum.stock_valuation_retail)],
    ['Units in Stock', formatQty(sum.total_units)],
  ];
  let y = 28;
  boxes.forEach((b, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 14 + col * 62;
    const by = y + row * 14;
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(240, 253, 244);
    doc.rect(x, by, 58, 11, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(b[0], x + 2, by + 4);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(b[1]), x + 2, by + 9.2);
  });

  y = 75;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('KRA Tax Bands & Payment Channels', 14, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    cleanPdfText(
      `Regime: ${sum.tax.tax_regime.toUpperCase()} | eTIMS: ${(etimsConfig?.mode || 'disabled').toUpperCase()} | Fiscalized: ${sum.tax.fiscalized_count} | Queued: ${sum.tax.queued_fiscal_count}`
    ),
    14,
    y
  );
  y += 5;
  doc.text(
    cleanPdfText(
      `VAT 16% Base: ${formatMoney(sum.tax.vat_16_base)} (Tax ${formatMoney(sum.tax.vat_16_tax)}) | Special 8%: ${formatMoney(sum.tax.special_8_tax)} | Exempt/Zero: ${formatMoney(sum.tax.exempt_sales + sum.tax.zero_rated_sales)}`
    ),
    14,
    y
  );
  y += 5;
  doc.text(
    cleanPdfText(
      `Cash (01): ${formatMoney(shift.cashTotal)} | M-Pesa (05): ${formatMoney(shift.mpesaTotal)} | Wallet/QR (05): ${formatMoney(shift.walletQrTotal)} | Card (04): ${formatMoney(shift.cardTotal)} | Bank (06): ${formatMoney(shift.bankTransferTotal)} | Credit (02): ${formatMoney(shift.creditTotal)}`
    ),
    14,
    y
  );
  y += 5;
  doc.text(
    cleanPdfText(
      `Z-Report Audit: Auto-Verified ${formatMoney(shift.autoVerifiedTotal ?? 0)} | Manual Entry ${formatMoney(shift.manualAuditTotal ?? 0)} | Offline Fallback ${formatMoney(shift.offlineManualTotal ?? 0)}`
    ),
    14,
    y
  );

  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Recent Sales Ledger', 14, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const recentSales = filteredSales.slice(0, 26);
  for (const s of recentSales) {
    if (y > 274) {
      doc.addPage();
      y = 18;
    }
    const cnTag = s.rcpt_ty_cd === 'R' ? ' [CN]' : '';
    const cuTag = s.etims?.cu_invc_no ? ` | CU:${s.etims.cu_invc_no}` : '';
    doc.text(
      cleanPdfText(
        `${s.date}${cnTag} | ${s.sku_name} | Qty ${formatQty(s.qty)} | Rev ${formatMoney(s.total)} | Tax ${formatMoney(s.tax_amount || 0)}${cuTag}`
      ),
      14,
      y
    );
    y += 5.5;
  }

  doc.save('Maze_Business_Summary.pdf');
}

export function printBusinessSheet(
  username: string,
  shopName: string,
  skus: VendorSku[],
  restocks: VendorRestockPurchase[],
  sales: VendorSale[],
  startIso?: string | null,
  endIso?: string | null,
  etimsConfig?: Partial<EtimsVendorConfig> | null
): void {
  const filteredRestocks = filterRange(restocks, startIso, endIso);
  const filteredSales = filterRange(sales, startIso, endIso);
  const sum = summarizeBusiness(skus, filteredRestocks, filteredSales, new Date(), { etimsConfig });
  const shift = summarizeShiftPayments(filteredSales);
  const rowsHtml = filteredSales
    .slice(0, 60)
    .map(
      (s) => `<tr>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escapeHtml(s.date)}${s.rcpt_ty_cd === 'R' ? ' <span style="color:#b91c1c;font-weight:700">[CN]</span>' : ''}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escapeHtml(s.sku_name)}${s.etims?.cu_invc_no ? `<div style="font-size:10px;color:#475569">CU: ${escapeHtml(s.etims.cu_invc_no)}</div>` : ''}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatQty(s.qty))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatMoney(s.total))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right">${escapeHtml(formatMoney(s.tax_amount || 0))}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;color:#15803D;font-weight:600">${escapeHtml(formatMoney(s.profit))}</td>
      </tr>`
    )
    .join('');

  printHtmlDocument(
    'Maze Business P&L & KRA Tax Statement',
    `<div style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:16px">
      <div style="border-top:4px solid #15803D;padding-top:12px;margin-bottom:14px">
        <h1 style="margin:0;font-size:20px">Maze® Business — Profit, Loss, KRA Tax & Inventory Statement</h1>
        <p style="margin:4px 0 0;font-size:12px;color:#475569">Shop: ${escapeHtml(shopName || username)}${etimsConfig?.tin ? ` · KRA PIN: ${escapeHtml(etimsConfig.tin)}` : ''} · Regime: ${escapeHtml(sum.tax.tax_regime.toUpperCase())} · Range: ${escapeHtml(startIso || 'All')} to ${escapeHtml(endIso || 'All')}</p>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;font-size:12px">
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Gross Revenue:</strong><br/>${escapeHtml(formatMoney(sum.revenue_total))}</div>
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Ex-VAT Net Sales:</strong><br/>${escapeHtml(formatMoney(sum.tax.revenue_net_ex_vat))}</div>
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Post-Tax Net Profit (${sum.tax.net_margin_post_tax_pct.toFixed(1)}%):</strong><br/>${escapeHtml(formatMoney(sum.tax.net_profit_post_tax))}</div>
        <div style="border:1px solid #bae6fd;background:#f0f9ff;padding:8px"><strong>Output VAT (16%/8%):</strong><br/>${escapeHtml(formatMoney(sum.tax.output_vat_total))}</div>
        <div style="border:1px solid #bae6fd;background:#f0f9ff;padding:8px"><strong>Deductible Input VAT:</strong><br/>${escapeHtml(formatMoney(sum.tax.input_vat_total))}</div>
        <div style="border:1px solid #bae6fd;background:#f0f9ff;padding:8px"><strong>${sum.tax.tax_regime === 'turnover_tax' ? 'Turnover Tax (1.5%)' : 'Net VAT Payable'}:</strong><br/>${escapeHtml(formatMoney(sum.tax.tax_regime === 'turnover_tax' ? sum.tax.turnover_tax_payable : sum.tax.net_vat_payable))}</div>
      </div>
      <div style="border:1px solid #e2e8f0;background:#f8fafc;padding:8px 10px;margin-bottom:14px;font-size:11px;color:#334155">
        <div><strong>Payment Channels:</strong> Cash (01) ${escapeHtml(formatMoney(shift.cashTotal))} · M-Pesa (05) ${escapeHtml(formatMoney(shift.mpesaTotal))} · Wallet/QR (05) ${escapeHtml(formatMoney(shift.walletQrTotal))} · Bank Card (04) ${escapeHtml(formatMoney(shift.cardTotal))} · Bank Transfer (06) ${escapeHtml(formatMoney(shift.bankTransferTotal))} · Credit (02) ${escapeHtml(formatMoney(shift.creditTotal))}</div>
        <div style="margin-top:4px"><strong>Z-Report Audit:</strong> Auto-Verified Digital ${escapeHtml(formatMoney(shift.autoVerifiedTotal ?? 0))} · Manual Cashier Entry ${escapeHtml(formatMoney(shift.manualAuditTotal ?? 0))} · Offline Fallback ${escapeHtml(formatMoney(shift.offlineManualTotal ?? 0))}${(shift.pendingBankClearanceCount ?? 0) > 0 ? ` · Pending Bank Clearance ${escapeHtml(formatMoney(shift.pendingBankClearanceTotal ?? 0))}` : ''}</div>
        ${(shift.cashierBreakdown || []).length > 0 ? `<div style="margin-top:4px"><strong>By Staff / Till:</strong> ${(shift.cashierBreakdown || []).map((c) => `${escapeHtml(c.cashier_name)} (${c.tx_count}): ${escapeHtml(formatMoney(c.total_amount))}`).join(' · ')}</div>` : ''}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:#15803D;color:#fff">
            <th style="padding:7px;text-align:left">Date</th>
            <th style="padding:7px;text-align:left">SKU / Product</th>
            <th style="padding:7px;text-align:right">Qty</th>
            <th style="padding:7px;text-align:right">Revenue</th>
            <th style="padding:7px;text-align:right">Tax</th>
            <th style="padding:7px;text-align:right">Gross Profit</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="6" style="padding:14px;text-align:center">No sales recorded in this range.</td></tr>'}</tbody>
      </table>
      <p style="margin-top:18px;font-size:11px;color:#64748b;text-align:center">${escapeHtml(COPYRIGHT_NOTICE)}</p>
    </div>`
  );
}

export function downloadTextPdf(
  title: string,
  subtitle: string,
  sections: Array<{ heading: string; body: string }>,
  filename: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const drawChrome = () => {
    doc.setFillColor(31, 95, 207);
    doc.rect(0, 0, 210, 4, 'F');
  };

  drawChrome();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(title), 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(cleanPdfText(subtitle), 14, 21);

  let y = 30;
  for (const sec of sections) {
    if (y > 265) {
      doc.addPage();
      drawChrome();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(31, 95, 207);
    doc.text(cleanPdfText(sec.heading), 14, y);
    y += 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(cleanPdfText(sec.body), 182) as string[];
    for (const line of lines) {
      if (y > 276) {
        doc.addPage();
        drawChrome();
        y = 18;
      }
      doc.text(line, 14, y);
      y += 5;
    }
    y += 4;
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`${cleanPdfText(COPYRIGHT_NOTICE)}   |   Page ${p}/${pageCount}`, 105, 287, {
      align: 'center',
    });
  }

  doc.save(filename);
}
