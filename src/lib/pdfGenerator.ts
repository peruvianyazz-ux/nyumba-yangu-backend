import { jsPDF } from 'jspdf';
import {
  buildStatement,
  formatMoney,
  formatQty,
  summarizeBusiness,
  summarizeElaborateZReport,
  summarizeShiftPayments,
} from '../shared/summaryCore.ts';
import { COPYRIGHT_NOTICE } from '../shared/syncCore.ts';
import type {
  C2bPoolTransaction,
  ElaborateZReportSummary,
  EtimsVendorConfig,
  HouseholdData,
  PosAuditEvent,
  RegisterShift,
  ShiftCashMovement,
  ShiftPaymentSummary,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../shared/types.ts';
import type {
  ArAgeingReport,
  ArCustomerStatement,
} from '../shared/customerLedger/types.ts';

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
  summaryOrReport: ShiftPaymentSummary | ElaborateZReportSummary,
  rangeLabel: string,
  widthMm: 58 | 80 = 80,
  options?: {
    hideProfit?: boolean;
    dvcSrlNo?: string;
    bhfId?: string;
    location?: string;
  }
): void {
  const fontSize = widthMm === 58 ? '10px' : '11px';
  const isElaborate = 'waterfall' in summaryOrReport;

  if (!isElaborate) {
    const summary = summaryOrReport;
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
    return;
  }

  const r = summaryOrReport;
  const wf = r.waterfall;
  const cd = r.cash_drawer;
  const da = r.digital_audit;
  const tax = r.kra_tax;
  const lp = r.loss_prevention;
  const summary = r.shift_summary;

  const rowLine = (label: string, val: string, bold = false) =>
    `<div style="display:flex;justify-content:space-between;gap:6px;${bold ? 'font-weight:700;' : ''}"><span>${escapeHtml(label)}</span><span>${escapeHtml(val)}</span></div>`;

  const denomBlock = cd.denominations
    ? `<div style="margin-top:4px;border-top:1px dotted #94a3b8;padding-top:3px;font-size:9px">
        <div style="font-weight:700">Note Count:</div>
        ${cd.denominations.kes_1000 > 0 ? rowLine(`1000 x ${cd.denominations.kes_1000}`, formatMoney(cd.denominations.kes_1000 * 1000)) : ''}
        ${cd.denominations.kes_500 > 0 ? rowLine(`500 x ${cd.denominations.kes_500}`, formatMoney(cd.denominations.kes_500 * 500)) : ''}
        ${cd.denominations.kes_200 > 0 ? rowLine(`200 x ${cd.denominations.kes_200}`, formatMoney(cd.denominations.kes_200 * 200)) : ''}
        ${cd.denominations.kes_100 > 0 ? rowLine(`100 x ${cd.denominations.kes_100}`, formatMoney(cd.denominations.kes_100 * 100)) : ''}
        ${cd.denominations.kes_50 > 0 ? rowLine(`50 x ${cd.denominations.kes_50}`, formatMoney(cd.denominations.kes_50 * 50)) : ''}
        ${cd.denominations.coins_kes > 0 ? rowLine('Coins', formatMoney(cd.denominations.coins_kes)) : ''}
      </div>`
    : '';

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

  const manualRows = (r.manual_audit_entries || [])
    .slice(0, 12)
    .map(
      (m) => `
      <div style="border-bottom:1px dotted #cbd5e1;padding:2px 0;font-size:9px">
        <div style="display:flex;justify-content:space-between;font-weight:700">
          <span>* ${escapeHtml(m.receipt_no)} (${escapeHtml(m.payment_method.toUpperCase())})</span>
          <span>${escapeHtml(formatMoney(m.amount))}</span>
        </div>
        <div style="color:#475569">Ref: ${escapeHtml(m.reference)} · ${escapeHtml(m.cashier_name)}</div>
        <div style="color:#b45309">${escapeHtml(m.flag_reason)}</div>
      </div>`
    )
    .join('');

  const catRows = (r.category_performance || [])
    .map((c) => rowLine(`${c.category} (${c.share_pct.toFixed(0)}%)`, formatMoney(c.net_revenue)))
    .join('');

  printThermalReceiptDocument(
    `${r.report_type}-Report ${r.z_report_seq} - ${shopName}`,
    `<div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0f172a;font-size:${fontSize};line-height:1.35">
      <div style="text-align:center;border-bottom:1px dashed #334155;padding-bottom:6px;margin-bottom:6px">
        <div style="font-size:13px;font-weight:800">${escapeHtml(shopName)}</div>
        ${options?.location ? `<div style="font-size:9px;color:#475569">${escapeHtml(options.location)}</div>` : ''}
        ${kraPin ? `<div>KRA PIN: ${escapeHtml(kraPin)}</div>` : ''}
        ${options?.dvcSrlNo ? `<div style="font-size:9px">eTIMS Dev: ${escapeHtml(options.dvcSrlNo)}${options?.bhfId ? ` / Bhf ${escapeHtml(options.bhfId)}` : ''}</div>` : ''}
        <div style="font-weight:800;margin-top:3px">${r.report_type === 'Z' ? 'END-OF-DAY Z-REPORT (FINAL)' : 'MID-SHIFT X-REPORT (PREVIEW)'}</div>
        <div style="font-weight:700">${escapeHtml(r.z_report_seq)} · ${escapeHtml(r.register_name)}</div>
        <div style="font-size:9px;color:#475569">${escapeHtml(rangeLabel || r.range_label)}</div>
      </div>

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px;font-size:9px">
        ${r.opened_by ? rowLine('Opened By', r.opened_by) : ''}
        ${r.closed_by ? rowLine('Closed By', r.closed_by) : ''}
        ${rowLine('Printed By', r.printed_by)}
        ${r.active_cashiers.length > 0 ? `<div>Active Cashiers: ${escapeHtml(r.active_cashiers.join(', '))}</div>` : ''}
      </div>

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
        <div style="font-weight:800;margin-bottom:2px">1. SALES & REVENUE WATERFALL</div>
        ${rowLine('Gross Sales (Incl VAT)', formatMoney(wf.gross_sales_incl_vat))}
        ${wf.discounts_given > 0 ? rowLine('Less: Discounts', `-${formatMoney(wf.discounts_given)}`) : ''}
        ${wf.credit_notes_issued > 0 ? rowLine('Less: Returns / CN (R)', `-${formatMoney(wf.credit_notes_issued)}`) : ''}
        ${rowLine('Net Sales (Incl VAT)', formatMoney(wf.net_sales_incl_vat), true)}
        ${wf.credit_sales_on_account > 0 ? rowLine('Less: Credit Given (02)', `-${formatMoney(wf.credit_sales_on_account)}`) : ''}
        ${wf.debt_collections_total > 0 ? rowLine('Plus: Debt Collected', `+${formatMoney(wf.debt_collections_total)}`) : ''}
        ${wf.debt_collections_total > 0 ? `<div style="font-size:9px;color:#475569">  Cash ${escapeHtml(formatMoney(wf.debt_collections_cash))} · M-Pesa ${escapeHtml(formatMoney(wf.debt_collections_mpesa))} · Bank ${escapeHtml(formatMoney(wf.debt_collections_bank))}</div>` : ''}
        ${rowLine('Expected Collections', formatMoney(wf.expected_total_collections), true)}
      </div>

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
        <div style="font-weight:800;margin-bottom:2px">2. CASH DRAWER RECONCILIATION</div>
        ${rowLine('Opening Float', formatMoney(cd.opening_float))}
        ${rowLine('Cash Sales (01)', formatMoney(cd.cash_sales_net))}
        ${cd.cash_debt_collections > 0 ? rowLine('Cash Debt In', formatMoney(cd.cash_debt_collections)) : ''}
        ${cd.float_topups > 0 ? rowLine('Float Top-ups (+)', formatMoney(cd.float_topups)) : ''}
        ${cd.payout_expenses > 0 ? rowLine('Paid Outs (-)', `-${formatMoney(cd.payout_expenses)}`) : ''}
        ${cd.safe_drops > 0 ? rowLine('Safe Drops (-)', `-${formatMoney(cd.safe_drops)}`) : ''}
        ${rowLine('Expected Cash', formatMoney(cd.expected_cash_in_drawer), true)}
        ${
          cd.declared_cash != null
            ? `${rowLine('Declared Cash', formatMoney(cd.declared_cash), true)}
               ${rowLine(
                 `Variance (${cd.variance_status})`,
                 `${cd.cash_variance && cd.cash_variance > 0 ? '+' : ''}${formatMoney(cd.cash_variance || 0)}`,
                 true
               )}`
            : '<div style="font-size:9px;color:#475569">Blind Close pending (X-Report)</div>'
        }
        ${denomBlock}
      </div>

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
        <div style="font-weight:800;margin-bottom:2px">3. DIGITAL, PDQ & BANK</div>
        ${rowLine('M-Pesa Auto (STK/C2B)', formatMoney(da.mpesa_daraja_auto))}
        ${rowLine('M-Pesa Manual*', formatMoney(da.mpesa_manual_til))}
        ${rowLine('Wallets & QR (05)', formatMoney(da.wallet_qr_total))}
        ${rowLine('Bank Card PDQ (04)', formatMoney(summary.cardTotal))}
        ${da.card_acquirers.map((a) => `<div style="font-size:9px;color:#475569">  ${escapeHtml(a.acquirer)} (${a.tx_count}): ${escapeHtml(formatMoney(a.total))}</div>`).join('')}
        ${rowLine('Bank Transfer (06)', formatMoney(summary.bankTransferTotal))}
        ${da.bank_rails.map((b) => `<div style="font-size:9px;color:#475569">  ${escapeHtml(b.channel)}: V ${escapeHtml(formatMoney(b.verified_total))}${b.pending_total > 0 ? ` / Pend ${escapeHtml(formatMoney(b.pending_total))}` : ''}</div>`).join('')}
        ${da.mpesa_unclaimed_pool_count > 0 ? `<div style="margin-top:3px;border:1px solid #334155;padding:3px;font-size:9px;font-weight:700">UNCLAIMED M-PESA C2B: ${da.mpesa_unclaimed_pool_count} tx (${escapeHtml(formatMoney(da.mpesa_unclaimed_pool_total))})</div>` : ''}
      </div>

      ${
        cashierRows
          ? `<table style="width:100%;border-collapse:collapse;font-size:${fontSize};margin-bottom:5px">
              <thead>
                <tr>
                  <th style="text-align:left;padding-bottom:2px;border-bottom:1px solid #334155">Cashier / Staff</th>
                  <th style="text-align:right;padding-bottom:2px;border-bottom:1px solid #334155">Net</th>
                </tr>
              </thead>
              <tbody>${cashierRows}</tbody>
            </table>`
          : ''
      }

      ${
        manualRows
          ? `<div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
              <div style="font-weight:800;margin-bottom:2px">* MANUAL AUDIT ENTRIES (${r.manual_audit_entries.length})</div>
              ${manualRows}
            </div>`
          : ''
      }

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
        <div style="font-weight:800;margin-bottom:2px">4. KRA eTIMS & TAX</div>
        ${rowLine(`Regime (${tax.tax_regime.toUpperCase()})`, tax.etims_mode.toUpperCase())}
        ${rowLine('Band B 16% Base', formatMoney(tax.vat_16_base))}
        ${rowLine('Band B 16% VAT', formatMoney(tax.vat_16_tax), true)}
        ${tax.special_8_base > 0 ? rowLine('Band E 8% VAT', formatMoney(tax.special_8_tax)) : ''}
        ${tax.exempt_sales + tax.zero_rated_sales > 0 ? rowLine('Exempt / Zero (A/C)', formatMoney(tax.exempt_sales + tax.zero_rated_sales)) : ''}
        ${rowLine('Fiscal / Queued / Unfisc', `${tax.fiscalized_count}/${tax.queued_fiscal_count}/${tax.unfiscalized_count}`)}
        ${tax.b2b_pin_invoice_count > 0 ? rowLine(`B2B Buyer-PIN (${tax.b2b_pin_invoice_count})`, formatMoney(tax.b2b_pin_invoice_total)) : ''}
      </div>

      <div style="border-bottom:1px dashed #334155;padding-bottom:5px;margin-bottom:5px">
        <div style="font-weight:800;margin-bottom:2px">5. LOSS PREVENTION & CATEGORIES</div>
        ${rowLine('Voids / CN Returns', `${lp.void_count} (${formatMoney(lp.void_total)}) / ${lp.credit_note_count}`)}
        ${rowLine('Cart Removals', `${lp.cart_removal_count} (${formatMoney(lp.cart_removal_total)})`)}
        ${rowLine('Price Overrides', `${lp.price_override_count} (-${formatMoney(lp.price_override_delta)})`)}
        ${rowLine('No-Sale Drawer Opens', String(lp.no_sale_drawer_opens))}
        ${rowLine('Low Stock SKUs', String(r.low_stock_sku_count))}
        ${!options?.hideProfit ? rowLine('Gross Profit', `${formatMoney(r.profitability.gross_profit)} (${r.profitability.gross_margin_pct.toFixed(1)}%)`, true) : ''}
        ${catRows ? `<div style="margin-top:3px;font-weight:700">Top Categories:</div>${catRows}` : ''}
      </div>

      <div style="padding-top:4px;font-size:9px">
        <div style="margin-top:6px">Cashier Sign: _______________________</div>
        <div style="margin-top:8px">Manager Sign: _______________________</div>
        <div style="margin-top:8px">Variance Note: ______________________</div>
      </div>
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

export interface BusinessSummaryExportOptions {
  allSales?: VendorSale[];
  shift?: RegisterShift | null;
  movements?: ShiftCashMovement[];
  auditEvents?: PosAuditEvent[];
  unclaimedPool?: C2bPoolTransaction[];
  printedBy?: string;
  rangeLabel?: string;
}

export function downloadBusinessSummaryPdf(
  username: string,
  shopName: string,
  skus: VendorSku[],
  restocks: VendorRestockPurchase[],
  sales: VendorSale[],
  startIso?: string | null,
  endIso?: string | null,
  etimsConfig?: Partial<EtimsVendorConfig> | null,
  options?: BusinessSummaryExportOptions
): void {
  const filteredRestocks = filterRange(restocks, startIso, endIso);
  const filteredSales = filterRange(sales, startIso, endIso);
  const sum = summarizeBusiness(skus, filteredRestocks, filteredSales, new Date(), { etimsConfig });
  const zReport = summarizeElaborateZReport({
    skus,
    restocks: filteredRestocks,
    sales: filteredSales,
    allSalesForDebtCollections: options?.allSales || sales,
    shift: options?.shift || null,
    movements: options?.movements || [],
    auditEvents: options?.auditEvents || [],
    unclaimedMpesaPool: options?.unclaimedPool || [],
    etimsConfig,
    startIso,
    endIso,
    rangeLabel: options?.rangeLabel,
    printedBy: options?.printedBy || username,
  });
  const shift = zReport.shift_summary;
  const wf = zReport.waterfall;
  const cd = zReport.cash_drawer;
  const lp = zReport.loss_prevention;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(21, 128, 61);
  doc.rect(0, 0, 210, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    cleanPdfText(
      `Maze Business - ${zReport.report_type === 'Z' ? 'Z-Report' : 'X-Report'} (${zReport.z_report_seq}) & KRA P&L`
    ),
    14,
    14
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const pinLabel = etimsConfig?.tin ? ` | KRA PIN: ${etimsConfig.tin}` : '';
  const devLabel = etimsConfig?.dvc_srl_no ? ` | eTIMS Dev: ${etimsConfig.dvc_srl_no}` : '';
  doc.text(
    cleanPdfText(
      `Vendor: ${shopName || username}${pinLabel}${devLabel} | Register: ${zReport.register_name} | Range: ${zReport.range_label}`
    ),
    14,
    20
  );

  const boxes = [
    ['Gross Sales (Incl. VAT)', formatMoney(wf.gross_sales_incl_vat)],
    ['Net Sales (Ex-VAT)', formatMoney(sum.tax.revenue_net_ex_vat)],
    ['Expected Collections', formatMoney(wf.expected_total_collections)],
    ['Expected Cash in Till', formatMoney(cd.expected_cash_in_drawer)],
    [
      'Blind Close Declared / Var',
      cd.declared_cash != null
        ? `${formatMoney(cd.declared_cash)} (${cd.variance_status})`
        : 'Open Shift (X-Report)',
    ],
    ['Gross Profit / Net Margin', `${formatMoney(sum.gross_profit)} (${sum.tax.net_margin_post_tax_pct.toFixed(1)}%)`],
    ['Output VAT (16%/8%)', formatMoney(sum.tax.output_vat_total)],
    ['Input VAT Claim', formatMoney(sum.tax.input_vat_total)],
    [
      sum.tax.tax_regime === 'turnover_tax' ? 'Turnover Tax (1.5%)' : 'Net VAT Payable',
      formatMoney(
        sum.tax.tax_regime === 'turnover_tax'
          ? sum.tax.turnover_tax_payable
          : sum.tax.net_vat_payable
      ),
    ],
  ];
  let y = 25;
  boxes.forEach((b, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 14 + col * 62;
    const by = y + row * 13;
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(240, 253, 244);
    doc.rect(x, by, 58, 10.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(cleanPdfText(b[0]), x + 2, by + 3.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(b[1]), x + 2, by + 8.6);
  });

  y = 68;
  const writeHeading = (title: string) => {
    if (y > 268) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(cleanPdfText(title), 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
  };
  const writeLine = (txt: string) => {
    if (y > 274) {
      doc.addPage();
      y = 18;
    }
    const lines = doc.splitTextToSize(cleanPdfText(txt), 182) as string[];
    for (const line of lines) {
      if (y > 276) {
        doc.addPage();
        y = 18;
      }
      doc.text(line, 14, y);
      y += 4.4;
    }
  };

  writeHeading('1. Executive Revenue Waterfall & Cash Reconciliation');
  writeLine(
    `Gross Sales: ${formatMoney(wf.gross_sales_incl_vat)} | Less Discounts: ${formatMoney(wf.discounts_given)} | Less Credit Notes: ${formatMoney(wf.credit_notes_issued)} | Net Sales: ${formatMoney(wf.net_sales_incl_vat)}`
  );
  writeLine(
    `Less Credit (02): ${formatMoney(wf.credit_sales_on_account)} | Plus Debt Collected: ${formatMoney(wf.debt_collections_total)} (Cash ${formatMoney(wf.debt_collections_cash)}, M-Pesa ${formatMoney(wf.debt_collections_mpesa)}, Bank ${formatMoney(wf.debt_collections_bank)}) | Expected Collections: ${formatMoney(wf.expected_total_collections)}`
  );
  writeLine(
    `Cash Till: Float ${formatMoney(cd.opening_float)} + Cash Sales ${formatMoney(cd.cash_sales_net)} + Debt ${formatMoney(cd.cash_debt_collections)} + Topups ${formatMoney(cd.float_topups)} - Payouts ${formatMoney(cd.payout_expenses)} - Safe Drops ${formatMoney(cd.safe_drops)} = Expected ${formatMoney(cd.expected_cash_in_drawer)}`
  );

  y += 2;
  writeHeading('2. Payment Channels, KRA eTIMS & Digital Audit');
  writeLine(
    `Cash (01): ${formatMoney(shift.cashTotal)} | M-Pesa Auto (05): ${formatMoney(zReport.digital_audit.mpesa_daraja_auto)} | M-Pesa Manual*: ${formatMoney(zReport.digital_audit.mpesa_manual_til)} | Wallet/QR (05): ${formatMoney(shift.walletQrTotal)} | Card (04): ${formatMoney(shift.cardTotal)} | Bank (06): ${formatMoney(shift.bankTransferTotal)} | Credit (02): ${formatMoney(shift.creditTotal)}`
  );
  writeLine(
    `Regime: ${sum.tax.tax_regime.toUpperCase()} | eTIMS: ${(etimsConfig?.mode || 'disabled').toUpperCase()} | Fiscalized: ${sum.tax.fiscalized_count} | Queued: ${sum.tax.queued_fiscal_count} | Unfiscalized: ${sum.tax.unfiscalized_count} | B2B Buyer-PIN Invoices: ${zReport.kra_tax.b2b_pin_invoice_count} (${formatMoney(zReport.kra_tax.b2b_pin_invoice_total)})`
  );
  if (zReport.digital_audit.mpesa_unclaimed_pool_count > 0) {
    writeLine(
      `UNCLAIMED M-PESA C2B POOL ALERT: ${zReport.digital_audit.mpesa_unclaimed_pool_count} unlinked payments (${formatMoney(zReport.digital_audit.mpesa_unclaimed_pool_total)})`
    );
  }

  y += 2;
  writeHeading('3. Loss Prevention, Risk & Category Performance');
  writeLine(
    `Voids: ${lp.void_count} (${formatMoney(lp.void_total)}) | Cart Line Removals: ${lp.cart_removal_count} (${formatMoney(lp.cart_removal_total)}) | Price Overrides: ${lp.price_override_count} (-${formatMoney(lp.price_override_delta)}) | No-Sale Drawer Opens: ${lp.no_sale_drawer_opens} | Low Stock SKUs: ${zReport.low_stock_sku_count}`
  );
  if (zReport.category_performance.length > 0) {
    writeLine(
      `Top Categories: ${zReport.category_performance.map((c) => `${c.category} ${formatMoney(c.net_revenue)} (${c.share_pct.toFixed(0)}%)`).join(' | ')}`
    );
  }
  if (zReport.manual_audit_entries.length > 0) {
    writeLine(
      `Manual Audit Entries (*): ${zReport.manual_audit_entries
        .slice(0, 6)
        .map((m) => `${m.receipt_no} [${m.reference} ${formatMoney(m.amount)}]`)
        .join('; ')}`
    );
  }

  y += 3;
  writeHeading('4. Recent Sales Ledger');
  const recentSales = filteredSales.slice(0, 22);
  for (const s of recentSales) {
    const cnTag = s.rcpt_ty_cd === 'R' ? ' [CN]' : '';
    const cuTag = s.etims?.cu_invc_no ? ` | CU:${s.etims.cu_invc_no}` : '';
    writeLine(
      `${s.date}${cnTag} | ${s.sku_name} | Qty ${formatQty(s.qty)} | Rev ${formatMoney(s.total)} | Tax ${formatMoney(s.tax_amount || 0)}${cuTag}`
    );
  }

  y += 5;
  if (y > 268) {
    doc.addPage();
    y = 20;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Cashier Sign: _______________________      Manager Sign: _______________________', 14, y);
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
  etimsConfig?: Partial<EtimsVendorConfig> | null,
  options?: BusinessSummaryExportOptions
): void {
  const filteredRestocks = filterRange(restocks, startIso, endIso);
  const filteredSales = filterRange(sales, startIso, endIso);
  const sum = summarizeBusiness(skus, filteredRestocks, filteredSales, new Date(), { etimsConfig });
  const zReport = summarizeElaborateZReport({
    skus,
    restocks: filteredRestocks,
    sales: filteredSales,
    allSalesForDebtCollections: options?.allSales || sales,
    shift: options?.shift || null,
    movements: options?.movements || [],
    auditEvents: options?.auditEvents || [],
    unclaimedMpesaPool: options?.unclaimedPool || [],
    etimsConfig,
    startIso,
    endIso,
    rangeLabel: options?.rangeLabel,
    printedBy: options?.printedBy || username,
  });
  const shift = zReport.shift_summary;
  const wf = zReport.waterfall;
  const cd = zReport.cash_drawer;
  const lp = zReport.loss_prevention;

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

  const manualAuditHtml = zReport.manual_audit_entries.length
    ? `<div style="margin-bottom:14px">
        <h3 style="margin:0 0 6px;font-size:13px">Manual & Pending Verification Entries (${zReport.manual_audit_entries.length})</h3>
        <table style="width:100%;border-collapse:collapse;font-size:11px">
          <thead>
            <tr style="background:#f8fafc;border-bottom:1px solid #cbd5e1">
              <th style="padding:5px;text-align:left">Receipt</th>
              <th style="padding:5px;text-align:left">Cashier</th>
              <th style="padding:5px;text-align:left">Method / Provider</th>
              <th style="padding:5px;text-align:left">Reference</th>
              <th style="padding:5px;text-align:left">Audit Flag</th>
              <th style="padding:5px;text-align:right">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${zReport.manual_audit_entries
              .slice(0, 20)
              .map(
                (m) => `<tr>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0;font-weight:600">${escapeHtml(m.receipt_no)}</td>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0">${escapeHtml(m.cashier_name)}</td>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0">${escapeHtml(m.payment_method.toUpperCase())} (${escapeHtml(m.provider)})</td>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0;font-family:monospace">${escapeHtml(m.reference)}</td>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0;color:#b45309">${escapeHtml(m.flag_reason)}</td>
                  <td style="padding:5px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:600">${escapeHtml(formatMoney(m.amount))}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
    : '';

  printHtmlDocument(
    `Maze Business ${zReport.report_type}-Report (${zReport.z_report_seq}) & KRA Tax Statement`,
    `<div style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:16px">
      <div style="border-top:4px solid #15803D;padding-top:12px;margin-bottom:14px">
        <h1 style="margin:0;font-size:19px">Maze® Business — ${zReport.report_type === 'Z' ? 'End-of-Day Z-Report' : 'Mid-Shift X-Report'} (${escapeHtml(zReport.z_report_seq)}) &amp; KRA P&amp;L</h1>
        <p style="margin:4px 0 0;font-size:12px;color:#475569">Shop: ${escapeHtml(shopName || username)}${etimsConfig?.tin ? ` · KRA PIN: ${escapeHtml(etimsConfig.tin)}` : ''}${etimsConfig?.dvc_srl_no ? ` · eTIMS Dev: ${escapeHtml(etimsConfig.dvc_srl_no)}` : ''} · Register: ${escapeHtml(zReport.register_name)} · Range: ${escapeHtml(zReport.range_label)}</p>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;font-size:12px">
        <div style="border:1px solid #cbd5e1;background:#f8fafc;padding:8px"><strong>Net Sales (Incl. VAT):</strong><br/>${escapeHtml(formatMoney(wf.net_sales_incl_vat))} <span style="font-size:10px;color:#475569">(Gross ${escapeHtml(formatMoney(wf.gross_sales_incl_vat))})</span></div>
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Expected Collections:</strong><br/>${escapeHtml(formatMoney(wf.expected_total_collections))} <span style="font-size:10px;color:#15803D">(Debt In ${escapeHtml(formatMoney(wf.debt_collections_total))})</span></div>
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Post-Tax Net Profit (${sum.tax.net_margin_post_tax_pct.toFixed(1)}%):</strong><br/>${escapeHtml(formatMoney(sum.tax.net_profit_post_tax))}</div>
        <div style="border:1px solid #cbd5e1;background:#ffffff;padding:8px"><strong>Expected Cash in Drawer:</strong><br/>${escapeHtml(formatMoney(cd.expected_cash_in_drawer))}</div>
        <div style="border:1px solid #cbd5e1;background:#ffffff;padding:8px"><strong>Blind Close Declared / Variance:</strong><br/>${cd.declared_cash != null ? `${escapeHtml(formatMoney(cd.declared_cash))} (${escapeHtml(cd.variance_status)} ${escapeHtml(formatMoney(cd.cash_variance || 0))})` : 'Shift Open (X-Report)'}</div>
        <div style="border:1px solid #bae6fd;background:#f0f9ff;padding:8px"><strong>${sum.tax.tax_regime === 'turnover_tax' ? 'Turnover Tax (1.5%)' : 'Net VAT Payable'}:</strong><br/>${escapeHtml(formatMoney(sum.tax.tax_regime === 'turnover_tax' ? sum.tax.turnover_tax_payable : sum.tax.net_vat_payable))}</div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;font-size:11px">
        <div style="border:1px solid #e2e8f0;background:#f8fafc;padding:8px 10px">
          <div style="font-weight:700;margin-bottom:4px">Cash Drawer & Tender Audit</div>
          <div>Float: ${escapeHtml(formatMoney(cd.opening_float))} · Cash Sales: ${escapeHtml(formatMoney(cd.cash_sales_net))} · Topups: ${escapeHtml(formatMoney(cd.float_topups))} · Payouts: -${escapeHtml(formatMoney(cd.payout_expenses))} · Safe Drops: -${escapeHtml(formatMoney(cd.safe_drops))}</div>
          <div style="margin-top:4px">M-Pesa Auto: ${escapeHtml(formatMoney(zReport.digital_audit.mpesa_daraja_auto))} · M-Pesa Manual*: ${escapeHtml(formatMoney(zReport.digital_audit.mpesa_manual_til))} · Card (04): ${escapeHtml(formatMoney(shift.cardTotal))} · Bank (06): ${escapeHtml(formatMoney(shift.bankTransferTotal))} · Credit (02): ${escapeHtml(formatMoney(shift.creditTotal))}</div>
          ${zReport.digital_audit.mpesa_unclaimed_pool_count > 0 ? `<div style="margin-top:4px;color:#b45309;font-weight:700">Unclaimed M-Pesa C2B Pool: ${zReport.digital_audit.mpesa_unclaimed_pool_count} payment(s) (${escapeHtml(formatMoney(zReport.digital_audit.mpesa_unclaimed_pool_total))})</div>` : ''}
        </div>
        <div style="border:1px solid #e2e8f0;background:#f8fafc;padding:8px 10px">
          <div style="font-weight:700;margin-bottom:4px">Loss Prevention & Top Categories</div>
          <div>Voids: ${lp.void_count} (${escapeHtml(formatMoney(lp.void_total))}) · Cart Removals: ${lp.cart_removal_count} (${escapeHtml(formatMoney(lp.cart_removal_total))}) · Price Overrides: ${lp.price_override_count} (-${escapeHtml(formatMoney(lp.price_override_delta))}) · No-Sale Opens: ${lp.no_sale_drawer_opens}</div>
          <div style="margin-top:4px">Discounts: ${escapeHtml(formatMoney(wf.discounts_given))} · Credit Notes (R): ${escapeHtml(formatMoney(wf.credit_notes_issued))} · B2B PIN Invoices: ${zReport.kra_tax.b2b_pin_invoice_count} · Low Stock SKUs: ${zReport.low_stock_sku_count}</div>
          ${zReport.category_performance.length > 0 ? `<div style="margin-top:4px">Top Categories: ${zReport.category_performance.map((c) => `${escapeHtml(c.category)} (${c.share_pct.toFixed(0)}%)`).join(', ')}</div>` : ''}
        </div>
      </div>

      ${manualAuditHtml}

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

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:20px;font-size:11px;color:#334155">
        <div style="border-top:1px solid #94a3b8;padding-top:4px">Cashier Signature &amp; Time</div>
        <div style="border-top:1px solid #94a3b8;padding-top:4px">Manager Verification Signature</div>
        <div style="border-top:1px solid #94a3b8;padding-top:4px">Printed By: ${escapeHtml(zReport.printed_by)}</div>
      </div>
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

function fmtMinorPdf(minor: number): string {
  return formatMoney(Math.trunc(Number(minor || 0)) / 100);
}

export function downloadArAgeingReportPdf(
  report: ArAgeingReport,
  shopName: string,
  kraPin?: string
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const drawChrome = () => {
    doc.setFillColor(21, 128, 61);
    doc.rect(0, 0, 297, 4, 'F');
  };
  drawChrome();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`Accounts Receivable Ageing Report - ${shopName}`), 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    cleanPdfText(
      `As of ${report.as_of_date}${kraPin ? ` | KRA PIN: ${kraPin}` : ''} | Customers: ${report.totals.customer_count} | Open Invoices: ${report.totals.open_invoice_count}`
    ),
    14,
    21
  );

  doc.setFillColor(240, 253, 244);
  doc.roundedRect(14, 25, 269, 12, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(21, 128, 61);
  doc.text(
    cleanPdfText(
      `Current: ${fmtMinorPdf(report.totals.current_minor)}  |  0-30d: ${fmtMinorPdf(report.totals.days_0_30_minor)}  |  31-60d: ${fmtMinorPdf(report.totals.days_31_60_minor)}  |  61-90d: ${fmtMinorPdf(report.totals.days_61_90_minor)}  |  90+d: ${fmtMinorPdf(report.totals.days_90_plus_minor)}  |  Total AR: ${fmtMinorPdf(report.totals.total_outstanding_minor)}`
    ),
    18,
    32.5
  );

  let y = 44;
  const drawHeader = () => {
    doc.setFillColor(21, 128, 61);
    doc.rect(14, y, 269, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text('Customer', 16, y + 4.8);
    doc.text('Status', 78, y + 4.8);
    doc.text('Current', 118, y + 4.8, { align: 'right' });
    doc.text('0-30d', 148, y + 4.8, { align: 'right' });
    doc.text('31-60d', 178, y + 4.8, { align: 'right' });
    doc.text('61-90d', 208, y + 4.8, { align: 'right' });
    doc.text('90+d', 238, y + 4.8, { align: 'right' });
    doc.text('Total Due', 280, y + 4.8, { align: 'right' });
    y += 9;
  };
  drawHeader();

  for (const row of report.customers.filter((c) => c.total_outstanding_minor > 0)) {
    if (y > 188) {
      doc.addPage();
      drawChrome();
      y = 14;
      drawHeader();
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(cleanPdfText(row.customer_name).slice(0, 32), 16, y);
    doc.text(cleanPdfText(row.status), 78, y);
    doc.text(cleanPdfText(fmtMinorPdf(row.current_minor)), 118, y, { align: 'right' });
    doc.text(cleanPdfText(fmtMinorPdf(row.days_0_30_minor)), 148, y, { align: 'right' });
    doc.text(cleanPdfText(fmtMinorPdf(row.days_31_60_minor)), 178, y, { align: 'right' });
    doc.text(cleanPdfText(fmtMinorPdf(row.days_61_90_minor)), 208, y, { align: 'right' });
    doc.text(cleanPdfText(fmtMinorPdf(row.days_90_plus_minor)), 238, y, { align: 'right' });
    doc.setFont('helvetica', 'bold');
    doc.text(cleanPdfText(fmtMinorPdf(row.total_outstanding_minor)), 280, y, { align: 'right' });
    y += 5.5;
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${cleanPdfText(COPYRIGHT_NOTICE)}   |   Page ${p}/${pageCount}`, 148.5, 202, {
      align: 'center',
    });
  }
  doc.save(`ar-ageing-${report.as_of_date}.pdf`);
}

export function downloadCustomerStatementPdf(
  statement: ArCustomerStatement,
  shopName: string,
  kraPin?: string
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const drawChrome = () => {
    doc.setFillColor(21, 128, 61);
    doc.rect(0, 0, 210, 4, 'F');
  };
  drawChrome();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(cleanPdfText(`Customer Statement - ${statement.customer.name}`), 14, 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    cleanPdfText(
      `${shopName}${kraPin ? ` | KRA PIN: ${kraPin}` : ''} | Period: ${statement.from_date} to ${statement.to_date}`
    ),
    14,
    21
  );
  doc.text(
    cleanPdfText(
      `Phone: ${statement.customer.phone || '-'} | Credit Limit: ${fmtMinorPdf(statement.customer.credit_limit_minor)} | Terms: ${statement.customer.payment_terms_days}d | Status: ${statement.customer.status}`
    ),
    14,
    26
  );

  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, 30, 182, 13, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    cleanPdfText(
      `Opening: ${fmtMinorPdf(statement.opening_balance_minor)}   |   Debits: ${fmtMinorPdf(statement.total_debits_minor)}   |   Credits: ${fmtMinorPdf(statement.total_credits_minor)}   |   Closing Due: ${fmtMinorPdf(statement.closing_balance_minor)}`
    ),
    18,
    38
  );

  let y = 49;
  const drawHeader = () => {
    doc.setFillColor(21, 128, 61);
    doc.rect(14, y, 182, 7, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text('Date', 16, y + 4.8);
    doc.text('Ref / Type', 38, y + 4.8);
    doc.text('Description', 72, y + 4.8);
    doc.text('Debit', 142, y + 4.8, { align: 'right' });
    doc.text('Credit', 168, y + 4.8, { align: 'right' });
    doc.text('Balance', 194, y + 4.8, { align: 'right' });
    y += 9;
  };
  drawHeader();

  for (const ln of statement.lines) {
    if (y > 272) {
      doc.addPage();
      drawChrome();
      y = 14;
      drawHeader();
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 41, 59);
    doc.text(cleanPdfText(ln.date), 16, y);
    doc.text(cleanPdfText(`${ln.reference}`).slice(0, 18), 38, y);
    doc.text(cleanPdfText(ln.description).slice(0, 32), 72, y);
    doc.text(ln.debit_minor > 0 ? cleanPdfText(fmtMinorPdf(ln.debit_minor)) : '-', 142, y, {
      align: 'right',
    });
    doc.text(ln.credit_minor > 0 ? cleanPdfText(fmtMinorPdf(ln.credit_minor)) : '-', 168, y, {
      align: 'right',
    });
    doc.setFont('helvetica', 'bold');
    doc.text(cleanPdfText(fmtMinorPdf(ln.running_balance_minor)), 194, y, { align: 'right' });
    y += 5.5;
  }

  const ag = statement.ageing;
  if (y > 255) {
    doc.addPage();
    drawChrome();
    y = 18;
  }
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(21, 128, 61);
  doc.text(
    cleanPdfText(
      `Ageing as of ${statement.as_of_date}: Current ${fmtMinorPdf(ag.current_minor)} | 0-30d ${fmtMinorPdf(ag.days_0_30_minor)} | 31-60d ${fmtMinorPdf(ag.days_31_60_minor)} | 61-90d ${fmtMinorPdf(ag.days_61_90_minor)} | 90+d ${fmtMinorPdf(ag.days_90_plus_minor)}`
    ),
    14,
    y
  );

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
  doc.save(`customer-statement-${statement.customer.id}-${statement.to_date}.pdf`);
}

export function printCustomerStatementSheet(
  statement: ArCustomerStatement,
  shopName: string,
  kraPin?: string
): void {
  const rowsHtml = statement.lines
    .map(
      (ln) => `<tr>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;font-family:monospace">${escapeHtml(ln.date)}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0"><strong>${escapeHtml(ln.reference)}</strong><br/><span style="font-size:10px;color:#64748b">${escapeHtml(ln.doc_type)}</span></td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0">${escapeHtml(ln.description)}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace">${ln.debit_minor > 0 ? escapeHtml(fmtMinorPdf(ln.debit_minor)) : '-'}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;color:#15803d">${ln.credit_minor > 0 ? escapeHtml(fmtMinorPdf(ln.credit_minor)) : '-'}</td>
        <td style="padding:6px;border-bottom:1px solid #e2e8f0;text-align:right;font-family:monospace;font-weight:700">${escapeHtml(fmtMinorPdf(ln.running_balance_minor))}</td>
      </tr>`
    )
    .join('');

  const ag = statement.ageing;
  printHtmlDocument(
    `Customer Statement - ${statement.customer.name}`,
    `<div style="font-family:system-ui,-apple-system,sans-serif;color:#0f172a;padding:16px">
      <div style="border-top:4px solid #15803D;padding-top:12px;margin-bottom:14px">
        <h1 style="margin:0;font-size:19px">Customer Account Statement — ${escapeHtml(statement.customer.name)}</h1>
        <p style="margin:4px 0 0;font-size:12px;color:#475569">${escapeHtml(shopName)}${kraPin ? ` · KRA PIN: ${escapeHtml(kraPin)}` : ''} · Period: ${escapeHtml(statement.from_date)} to ${escapeHtml(statement.to_date)} · Phone: ${escapeHtml(statement.customer.phone || '-')}</p>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px;font-size:12px">
        <div style="border:1px solid #cbd5e1;padding:8px"><strong>Opening Balance:</strong><br/>${escapeHtml(fmtMinorPdf(statement.opening_balance_minor))}</div>
        <div style="border:1px solid #cbd5e1;padding:8px"><strong>Total Debits:</strong><br/>${escapeHtml(fmtMinorPdf(statement.total_debits_minor))}</div>
        <div style="border:1px solid #cbd5e1;padding:8px"><strong>Total Credits:</strong><br/>${escapeHtml(fmtMinorPdf(statement.total_credits_minor))}</div>
        <div style="border:1px solid #bbf7d0;background:#f0fdf4;padding:8px"><strong>Closing Balance Due:</strong><br/><strong>${escapeHtml(fmtMinorPdf(statement.closing_balance_minor))}</strong></div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <thead>
          <tr style="background:#15803D;color:#fff">
            <th style="padding:7px;text-align:left">Date</th>
            <th style="padding:7px;text-align:left">Ref / Doc</th>
            <th style="padding:7px;text-align:left">Description</th>
            <th style="padding:7px;text-align:right">Debit</th>
            <th style="padding:7px;text-align:right">Credit</th>
            <th style="padding:7px;text-align:right">Running Bal</th>
          </tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="6" style="padding:14px;text-align:center">No ledger activity in this date range.</td></tr>'}</tbody>
      </table>
      <div style="margin-top:14px;padding:10px;border:1px solid #e2e8f0;background:#f8fafc;font-size:11px">
        <strong>Ageing Summary (${escapeHtml(statement.as_of_date)}):</strong>
        Current: ${escapeHtml(fmtMinorPdf(ag.current_minor))} ·
        0-30d: ${escapeHtml(fmtMinorPdf(ag.days_0_30_minor))} ·
        31-60d: ${escapeHtml(fmtMinorPdf(ag.days_31_60_minor))} ·
        61-90d: ${escapeHtml(fmtMinorPdf(ag.days_61_90_minor))} ·
        90+d: ${escapeHtml(fmtMinorPdf(ag.days_90_plus_minor))}
      </div>
      <p style="margin-top:18px;font-size:11px;color:#64748b;text-align:center">${escapeHtml(COPYRIGHT_NOTICE)}</p>
    </div>`
  );
}
