import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildConsignmentSaleJournal,
  buildConsignmentSettlementJournal,
  buildObsolescenceWritedownJournal,
  buildSchoolOrderDepositJournal,
  buildSchoolOrderFulfillmentJournal,
  computeBookshopReport,
  computeConsignmentBatchMetrics,
  computeSchoolOrderTotals,
  isValidIsbn10,
  isValidIsbn13,
  isbn10To13,
  parseIsbnImportFile,
  resolveEffectiveBookshopPolicy,
} from './engine.ts';
import type { BookshopPolicyRuleRecord } from './types.ts';

function assertJournalBalanced(journal: ReturnType<typeof buildConsignmentSettlementJournal>) {
  const sumDebit = journal.lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0);
  const sumCredit = journal.lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0);
  assert.ok(sumDebit > 0);
  assert.equal(sumDebit, sumCredit);
}

test('ISBN checksum validation and ISBN-10 to ISBN-13 conversion', () => {
  assert.equal(isValidIsbn13('9780141036144'), true);
  assert.equal(isValidIsbn13('9780141036145'), false);
  assert.equal(isValidIsbn10('0141036141'), true);
  assert.equal(isbn10To13('0141036141'), '9780141036144');
});

test('parseIsbnImportFile parses valid CSV rows and flags missing/invalid ISBN rows without inventing data', () => {
  const csv = [
    'isbn_13,title,publisher,author,edition,academic_level,cbc_grade,subject,unit_cost_kes,sell_price_kes,stock_qty,term_demand_marker,is_consignment',
    '"9780141036144","Sample Reader, Vol 1","Test Press","A. Author","2026 Revised","Grade 7","Grade 7","English",450,650,25,TERM_1,true',
    '1234567890123,Bad Checksum Title,Test Press,B. Author,1st Ed,Grade 4,Grade 4,Math,300,450,10,TERM_2,false',
    '9780141036144,,Test Press,Missing Title,1st Ed,Grade 4,Grade 4,Math,300,450,10,TERM_2,false',
  ].join('\n');

  const res = parseIsbnImportFile({
    filename: 'term1_books.csv',
    content: csv,
  });

  assert.equal(res.file_format, 'CSV');
  assert.equal(res.total_rows, 3);
  assert.equal(res.valid_rows.length, 1);
  assert.equal(res.errors.length, 2);

  const first = res.valid_rows[0];
  assert.equal(first.isbn_13, '9780141036144');
  assert.equal(first.title, 'Sample Reader, Vol 1');
  assert.equal(first.academic_level, 'JUNIOR_SCHOOL_G7_G9');
  assert.equal(first.unit_cost_minor, 45000);
  assert.equal(first.sell_price_minor, 65000);
  assert.equal(first.term_demand_marker, 'TERM_1');
  assert.equal(first.is_consignment, true);
});

test('parseIsbnImportFile supports JSON arrays cleanly', () => {
  const json = JSON.stringify([
    {
      isbn: '0141036141',
      title: 'JSON Textbook',
      publisher: 'Academic Pub',
      author: 'C. Writer',
      edition: '3rd CBC',
      grade: 'Grade 5',
      subject: 'Science',
      cost_minor: 50000,
      sell_price_minor: 72000,
      stock: 12,
      term: 'TERM_2',
    },
  ]);

  const res = parseIsbnImportFile({
    filename: 'catalog.json',
    content: json,
  });

  assert.equal(res.file_format, 'JSON');
  assert.equal(res.valid_rows.length, 1);
  assert.equal(res.valid_rows[0].isbn_13, '9780141036144');
  assert.equal(res.valid_rows[0].isbn_10, '0141036141');
  assert.equal(res.valid_rows[0].academic_level, 'UPPER_PRIMARY_G4_G6');
});

test('resolveEffectiveBookshopPolicy respects branch priority and effective date range', () => {
  const rules: BookshopPolicyRuleRecord[] = [
    {
      id: 'r1',
      business_id: 'b1',
      branch_id: 'main',
      rule_key: 'STATIONERY_TAX_RATE_BPS',
      value_int: 1600,
      unit: 'bps',
      effective_from: '1970-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: null,
      created_by: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'r2',
      business_id: 'b1',
      branch_id: 'branch_nkr',
      rule_key: 'STATIONERY_TAX_RATE_BPS',
      value_int: 1400,
      unit: 'bps',
      effective_from: '2026-06-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      notes: null,
      created_by: null,
      created_at: '2026-06-01T00:00:00Z',
      updated_at: '2026-06-01T00:00:00Z',
    },
  ];

  const before = resolveEffectiveBookshopPolicy(rules, {
    branch_id: 'branch_nkr',
    rule_key: 'STATIONERY_TAX_RATE_BPS',
    as_of_date: '2026-05-01',
  });
  assert.equal(before?.value_int, 1600);

  const after = resolveEffectiveBookshopPolicy(rules, {
    branch_id: 'branch_nkr',
    rule_key: 'STATIONERY_TAX_RATE_BPS',
    as_of_date: '2026-07-01',
  });
  assert.equal(after?.value_int, 1400);
});

test('consignment metrics and balanced consignment sale + publisher settlement journals', () => {
  const metrics = computeConsignmentBatchMetrics({
    qty_received: 50,
    qty_sold: 22,
    qty_returned: 5,
    qty_settled: 10,
    publisher_unit_cost_minor: 40000,
    retail_unit_price_minor: 55000,
  });

  assert.equal(metrics.qty_on_hand, 23);
  assert.equal(metrics.qty_sold_unsettled, 12);
  assert.equal(metrics.publisher_payable_due_minor, 480000);
  assert.equal(metrics.next_status, 'PARTIALLY_SETTLED');

  const saleJournal = buildConsignmentSaleJournal({
    business_id: 'biz_1',
    entry_date: '2026-01-12',
    event_id: 'ev_1',
    batch_no: 'CON-001',
    publisher_name: 'Test Publisher',
    sale_revenue_minor: 550000,
    publisher_payable_minor: 400000,
    payment_method: 'mpesa',
  });
  assertJournalBalanced(saleJournal);
  assert.equal(saleJournal.lines.some((l) => l.account_code === '2015' && l.credit_minor === 400000), true);

  const settleJournal = buildConsignmentSettlementJournal({
    business_id: 'biz_1',
    entry_date: '2026-01-31',
    settlement_id: 'set_1',
    settlement_no: 'SET-001',
    publisher_name: 'Test Publisher',
    amount_minor: 480000,
    payment_method: 'bank',
  });
  assertJournalBalanced(settleJournal);
  assert.equal(settleJournal.lines[0].account_code, '2015');
  assert.equal(settleJournal.lines[0].debit_minor, 480000);
  assert.equal(settleJournal.lines[1].account_code, '1030');
  assert.equal(settleJournal.lines[1].credit_minor, 480000);
});

test('school bulk order totals, deposit journal, fulfillment journal, and obsolescence write-down journal stay balanced', () => {
  const totals = computeSchoolOrderTotals({
    lines: [
      { item_kind: 'ISBN_BOOK', qty_ordered: 100, unit_price_minor: 50000 },
      { item_kind: 'STATIONERY', qty_ordered: 100, unit_price_minor: 10000 },
    ],
    discount_minor: 200000,
    textbook_tax_rate_bps: 0,
    stationery_tax_rate_bps: 1600,
  });

  assert.equal(totals.subtotal_minor, 6000000);
  assert.equal(totals.tax_minor, 160000);
  assert.equal(totals.quoted_total_minor, 5960000);

  const depJournal = buildSchoolOrderDepositJournal({
    business_id: 'biz_1',
    entry_date: '2026-01-05',
    deposit_event_id: 'dep_1',
    order_id: 'ord_1',
    order_no: 'SCHQ-001',
    school_name: 'Academy Alpha',
    deposit_minor: 2500000,
    payment_method: 'bank',
  });
  assertJournalBalanced(depJournal);
  assert.equal(depJournal.lines[1].account_code, '2310');

  const fulJournal = buildSchoolOrderFulfillmentJournal({
    business_id: 'biz_1',
    entry_date: '2026-01-15',
    order: {
      id: 'ord_1',
      order_no: 'SCHQ-001',
      school_name: 'Academy Alpha',
      quoted_total_minor: totals.quoted_total_minor,
      tax_minor: totals.tax_minor,
      deposit_paid_minor: 2500000,
      payment_method: 'bank',
    },
    owned_cogs_minor: 3200000,
    consignment_payable_minor: 600000,
  });
  assertJournalBalanced(fulJournal);
  assert.equal(fulJournal.lines.some((l) => l.account_code === '4025'), true);
  assert.equal(fulJournal.lines.some((l) => l.account_code === '2015' && l.credit_minor === 600000), true);

  const obsJournal = buildObsolescenceWritedownJournal({
    business_id: 'biz_1',
    entry_date: '2026-02-01',
    writedown_id: 'obs_1',
    isbn_13: '9780141036144',
    title: 'Superseded Edition',
    writedown_minor: 150000,
  });
  assertJournalBalanced(obsJournal);
  assert.equal(obsJournal.lines[0].account_code, '5105');
});

test('computeBookshopReport aggregates ISBN obsolescence, stationery, consignment, and term demand', () => {
  const report = computeBookshopReport({
    as_of_date: '2026-01-10',
    isbn_entries: [
      {
        id: 'i1',
        business_id: 'b1',
        branch_id: 'main',
        isbn_13: '9780141036144',
        isbn_10: null,
        sku_id: null,
        title: 'Current Book',
        publisher: 'Pub A',
        author: 'Auth A',
        edition: '2026',
        publication_year: 2026,
        academic_level: 'UPPER_PRIMARY_G4_G6',
        cbc_grade: 'Grade 5',
        subject: 'Math',
        curriculum: 'CBC',
        unit_cost_minor: 30000,
        sell_price_minor: 45000,
        stock_qty: 20,
        reorder_level: 10,
        is_consignment: false,
        term_demand_marker: 'TERM_1',
        term_demand_multiplier_bps: 15000,
        obsolescence_status: 'CURRENT',
        superseded_by_isbn: null,
        obsolescence_reason: null,
        obsolete_since_date: null,
        import_batch_id: null,
        source_origin: 'IMPORT_FILE',
        created_by: null,
        created_at: '',
        updated_at: '',
      },
      {
        id: 'i2',
        business_id: 'b1',
        branch_id: 'main',
        isbn_13: '9780141036151',
        isbn_10: null,
        sku_id: null,
        title: 'Old Edition Book',
        publisher: 'Pub A',
        author: 'Auth B',
        edition: '2018',
        publication_year: 2018,
        academic_level: 'KCSE_SECONDARY',
        cbc_grade: 'Form 2',
        subject: 'History',
        curriculum: '8-4-4',
        unit_cost_minor: 25000,
        sell_price_minor: 40000,
        stock_qty: 4,
        reorder_level: 5,
        is_consignment: true,
        term_demand_marker: 'TERM_2',
        term_demand_multiplier_bps: 10000,
        obsolescence_status: 'OBSOLETE',
        superseded_by_isbn: '9780141036144',
        obsolescence_reason: 'Curriculum replaced',
        obsolete_since_date: '2026-01-01',
        import_batch_id: null,
        source_origin: 'IMPORT_FILE',
        created_by: null,
        created_at: '',
        updated_at: '',
      },
    ],
    stationery_items: [],
    consignment_batches: [],
    settlements: [],
    school_orders: [],
  });

  assert.equal(report.isbn_summary.total_titles, 2);
  assert.equal(report.isbn_summary.current_titles, 1);
  assert.equal(report.isbn_summary.obsolete_titles, 1);
  assert.equal(report.isbn_summary.obsolete_stock_value_minor, 100000);
  const t1 = report.term_demand_breakdown.find((r) => r.term_marker === 'TERM_1');
  assert.equal(t1?.projected_peak_units, 30);
});
