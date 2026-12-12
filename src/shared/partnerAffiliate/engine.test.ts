import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluatePartnerStockFreshness,
  parsePartnerCatalogFeed,
  parsePartnerConversionReport,
  validateSafeExternalUrl,
} from './feedParsers.ts';
import {
  attributeConversionToClick,
  buildPartnerAccrualJournalData,
  buildPartnerDeepLink,
  buildPartnerReceiptJournalData,
  buildPartnerReversalJournalData,
  calculatePartnerCommissionMinor,
  computePartnerConversionReversal,
  reconcilePartnerStatement,
  resolveEffectivePartnerCommissionSchedule,
  resolveEffectivePartnerRulesConfig,
  signClickPayload,
  verifySignedClickToken,
} from './engine.ts';
import type {
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerRuleRecord,
} from './types.ts';

test('parses CSV, JSON, and safe XML feeds and blocks SSRF/XXE', () => {
  const csvRes = parsePartnerCatalogFeed(
    'CSV',
    `sku,title,brand,category,unit,price,promo_price,stock,url,image_url,gtin\nSKU-1,"Mumias Sugar, 2kg",Mumias,Pantry,2kg,340.50,315.00,14,https://partner.example.co.ke/p/1,https://cdn.example.co.ke/1.jpg,6161100000018`
  );
  assert.equal(csvRes.items.length, 1);
  assert.equal(csvRes.items[0].price_minor, 34050);
  assert.equal(csvRes.items[0].promo_price_minor, 31500);
  assert.equal(csvRes.items[0].reported_stock_qty, 14);

  const jsonRes = parsePartnerCatalogFeed(
    'JSON',
    JSON.stringify({
      items: [
        {
          external_item_id: 'SKU-2',
          title: 'Elianto Corn Oil 2L',
          category: 'Cooking Oil',
          price_minor: 52000,
          reported_stock_qty: 0,
          external_url: 'https://partner.example.co.ke/p/2',
        },
      ],
    })
  );
  assert.equal(jsonRes.items.length, 1);
  assert.equal(jsonRes.items[0].status, 'OUT_OF_STOCK');

  const xmlRes = parsePartnerCatalogFeed(
    'XML',
    `<catalog><product><id>SKU-3</id><title><![CDATA[Pishori Rice &amp; Beans 2kg]]></title><category>Grains</category><price>420</price><stock>8</stock><url>https://partner.example.co.ke/p/3</url></product></catalog>`
  );
  assert.equal(xmlRes.items.length, 1);
  assert.equal(xmlRes.items[0].price_minor, 42000);
  assert.equal(xmlRes.items[0].title, 'Pishori Rice & Beans 2kg');

  assert.throws(() =>
    parsePartnerCatalogFeed('XML', `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><catalog><item><id>1</id></item></catalog>`)
  );
  assert.equal(validateSafeExternalUrl('http://127.0.0.1:8080/feed.json'), null);
  assert.equal(validateSafeExternalUrl('http://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateSafeExternalUrl('https://feeds.partner.ke/catalog.xml'), 'https://feeds.partner.ke/catalog.xml');
});

test('partner stock is live ONLY when partner feed is fresh within DB TTL', () => {
  const fresh = evaluatePartnerStockFreshness({
    syncedAtIso: '2026-06-15T11:15:00.000Z',
    nowIso: '2026-06-15T12:00:00.000Z',
    freshnessTtlMinutes: 120,
    reportedStockQty: 9,
    listingType: 'partner',
  });
  assert.equal(fresh.stock_is_live, true);
  assert.equal(fresh.freshness_status, 'LIVE');

  const stale = evaluatePartnerStockFreshness({
    syncedAtIso: '2026-06-15T08:00:00.000Z',
    nowIso: '2026-06-15T12:00:00.000Z',
    freshnessTtlMinutes: 120,
    reportedStockQty: 9,
    listingType: 'partner',
  });
  assert.equal(stale.stock_is_live, false);
  assert.equal(stale.freshness_status, 'STALE');

  const affiliate = evaluatePartnerStockFreshness({
    syncedAtIso: '2026-06-15T11:59:00.000Z',
    nowIso: '2026-06-15T12:00:00.000Z',
    freshnessTtlMinutes: 120,
    reportedStockQty: 9,
    listingType: 'affiliate',
  });
  assert.equal(affiliate.stock_is_live, false);
  assert.equal(affiliate.freshness_status, 'AFFILIATE_UNTRACKED');
});

test('signs click tokens, verifies HMAC, builds deep links, and attributes within retention window', async () => {
  const secret = 'test-signing-secret-32-chars-minimum';
  const signed = await signClickPayload(
    {
      click_id: 'clk_1',
      business_id: 'biz_1',
      branch_id: 'main',
      partner_id: 'prt_1',
      partner_item_id: 'item_1',
      canonical_id: 'can_1',
      shopper_hash: 'shp_abc',
      referral_tag: 'TAG_WA',
      issued_at: '2026-06-01T10:00:00.000Z',
      expires_at: '2026-07-01T10:00:00.000Z',
    },
    secret
  );

  const verified = await verifySignedClickToken(signed.click_token, secret);
  assert.equal(verified.valid, true);
  assert.equal(verified.payload?.click_id, 'clk_1');

  const tampered = await verifySignedClickToken(`${signed.click_token}ff`, secret);
  assert.equal(tampered.valid, false);

  const deepLink = buildPartnerDeepLink({
    targetUrl: 'https://shop.partner.ke/item/123',
    partnerCode: 'JUMIA_KE',
    clickToken: signed.click_token,
    referralTag: 'TAG_WA',
  });
  assert.ok(deepLink.includes('maze_ref=JUMIA_KE'));
  assert.ok(deepLink.includes('maze_click='));

  const clickRec: PartnerClickRecord = {
    id: 'clk_1',
    business_id: 'biz_1',
    branch_id: 'main',
    partner_id: 'prt_1',
    partner_item_id: 'item_1',
    canonical_id: 'can_1',
    click_token: signed.click_token,
    signature_hex: signed.signature_hex,
    signature_verified: 1,
    shopper_hash: 'shp_abc',
    referral_tag: 'TAG_WA',
    utm_source: 'maze_partner',
    utm_campaign: null,
    target_url: 'https://shop.partner.ke/item/123',
    deep_link_url: deepLink,
    clicked_at: '2026-06-01T10:00:00.000Z',
    expires_at: '2026-07-01T10:00:00.000Z',
    created_at: '2026-06-01T10:00:00.000Z',
  };

  const inWindow = attributeConversionToClick({
    clicks: [clickRec],
    businessId: 'biz_1',
    partnerId: 'prt_1',
    convertedAtIso: '2026-06-15T12:00:00.000Z',
    retentionWindowDays: 30,
    clickToken: signed.click_token,
  });
  assert.equal(inWindow.matched_click?.id, 'clk_1');
  assert.equal(inWindow.attributed_by, 'SIGNED_CLICK_WINDOW');

  const outOfWindow = attributeConversionToClick({
    clicks: [clickRec],
    businessId: 'biz_1',
    partnerId: 'prt_1',
    convertedAtIso: '2026-07-10T12:00:00.000Z',
    retentionWindowDays: 30,
    clickToken: signed.click_token,
  });
  assert.equal(outOfWindow.matched_click, null);
  assert.equal(outOfWindow.expired_click_found, true);
});

test('effective-dated rules, category commissions, reversals, reconciliation, and balanced ERP journals', () => {
  const rules: PartnerRuleRecord[] = [
    {
      id: 'r1',
      business_id: '*',
      branch_id: '*',
      rule_key: 'PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES',
      value_int: 180,
      unit: 'minutes',
      effective_from: '2025-01-01',
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
  ];
  const cfg = resolveEffectivePartnerRulesConfig(rules, { business_id: 'biz_1' });
  assert.equal(cfg.default_freshness_ttl_minutes, 180);
  assert.equal(cfg.verification_status, 'NEEDS_VERIFICATION');

  const schedules: PartnerCommissionScheduleRecord[] = [
    {
      id: 'sched_default',
      business_id: 'biz_1',
      branch_id: 'main',
      partner_id: 'prt_1',
      category: '*',
      rate_bps: 400, // 4%
      fixed_fee_minor: 0,
      currency: 'KES',
      effective_from: '2026-01-01',
      priority: 100,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
    },
    {
      id: 'sched_elec',
      business_id: 'biz_1',
      branch_id: 'main',
      partner_id: 'prt_1',
      category: 'Electronics',
      rate_bps: 750, // 7.5%
      fixed_fee_minor: 2500, // + KES 25
      currency: 'KES',
      effective_from: '2026-01-01',
      priority: 50,
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];
  const elecSched = resolveEffectivePartnerCommissionSchedule(schedules, {
    partner_id: 'prt_1',
    category: 'Electronics',
    as_of_date: '2026-06-15',
  });
  assert.equal(elecSched?.id, 'sched_elec');

  const calc = calculatePartnerCommissionMinor({
    orderTotalMinor: 100000, // KES 1,000
    schedule: elecSched,
    taxApplicable: false,
    asOfDate: '2026-06-15',
  });
  assert.equal(calc.gross_commission_minor, 10000); // 7500 + 2500 = KES 100

  const accrual = buildPartnerAccrualJournalData({
    journalId: 'j_acc_1',
    businessId: 'biz_1',
    branchId: 'main',
    partnerCode: 'JUMIA_KE',
    conversionId: 'conv_1',
    externalOrderId: 'ORD-100',
    entryDate: '2026-06-15',
    grossCommissionMinor: calc.gross_commission_minor,
    taxMinor: calc.tax_minor,
    idempotencyKey: 'acc_1',
    createdBy: 'system',
    createdAt: '2026-06-15T12:00:00Z',
  });
  assert.ok(accrual);
  assert.equal(accrual.erpEntry.total_debit_kes, 100);
  assert.equal(accrual.erpEntry.total_credit_kes, 100);
  assert.equal(accrual.postingInput.lines[0].account_code, '1100');
  assert.equal(accrual.postingInput.lines[1].account_code, '4045');

  const conv: PartnerConversionRecord = {
    id: 'conv_1',
    business_id: 'biz_1',
    branch_id: 'main',
    partner_id: 'prt_1',
    external_order_id: 'ORD-100',
    click_id: 'clk_1',
    attributed_by: 'SIGNED_CLICK_WINDOW',
    category: 'Electronics',
    currency: 'KES',
    order_total_minor: 100000,
    commission_schedule_id: 'sched_elec',
    commission_rate_bps: 750,
    commission_fixed_minor: 2500,
    gross_commission_minor: 10000,
    tax_minor: 0,
    net_commission_minor: 10000,
    reversed_commission_minor: 0,
    reversed_tax_minor: 0,
    status: 'APPROVED',
    source: 'POSTBACK',
    reversal_reason: null,
    accrual_journal_id: 'j_acc_1',
    reversal_journal_id: null,
    receipt_journal_id: null,
    reconciliation_id: null,
    converted_at: '2026-06-15T12:00:00Z',
    reversed_at: null,
    settled_at: null,
    created_at: '2026-06-15T12:00:00Z',
    updated_at: '2026-06-15T12:00:00Z',
  };

  const revCalc = computePartnerConversionReversal({
    conversion: conv,
    reverseCommissionMinor: 4000,
  });
  assert.equal(revCalc.next_status, 'PARTIAL_REVERSED');
  assert.equal(revCalc.new_net_commission_minor, 6000);

  const reversalJournal = buildPartnerReversalJournalData({
    journalId: 'j_rev_1',
    businessId: 'biz_1',
    branchId: 'main',
    partnerCode: 'JUMIA_KE',
    conversionId: 'conv_1',
    externalOrderId: 'ORD-100',
    reversedJournalId: 'j_acc_1',
    reason: 'Partial item return',
    entryDate: '2026-06-16',
    reverseCommissionMinor: revCalc.reverse_commission_minor,
    reverseTaxMinor: revCalc.reverse_tax_minor,
    idempotencyKey: 'rev_1',
    createdBy: 'system',
    createdAt: '2026-06-16T12:00:00Z',
  });
  assert.ok(reversalJournal);
  assert.equal(reversalJournal.erpEntry.total_debit_kes, 40);
  assert.equal(reversalJournal.postingInput.entry_kind, 'REVERSAL');

  const stmtParsed = parsePartnerConversionReport(
    'CSV',
    `external_order_id,commission_minor,status\nORD-100,6000,APPROVED\nORD-MISSING,2500,APPROVED`
  );
  const recon = reconcilePartnerStatement({
    reconciliationId: 'rec_1',
    businessId: 'biz_1',
    partnerId: 'prt_1',
    mazeConversions: [{ ...conv, net_commission_minor: 6000 }],
    statementLines: stmtParsed.rows,
    nowIso: '2026-06-30T23:59:00Z',
  });
  assert.equal(recon.matched_count, 1);
  assert.equal(recon.unmatched_partner_count, 1);
  assert.equal(recon.variance_minor, 2500);
  assert.equal(recon.status, 'DISPUTED');

  const receiptJournal = buildPartnerReceiptJournalData({
    journalId: 'j_rcpt_1',
    businessId: 'biz_1',
    branchId: 'main',
    partnerCode: 'JUMIA_KE',
    reconciliationId: 'rec_1',
    periodYm: '2026-06',
    settlementChannel: 'mpesa',
    settlementReference: 'MPESA_XYZ123',
    entryDate: '2026-07-02',
    amountMinor: 6000,
    idempotencyKey: 'rcpt_1',
    createdBy: 'system',
    createdAt: '2026-07-02T10:00:00Z',
  });
  assert.ok(receiptJournal);
  assert.equal(receiptJournal.postingInput.lines[0].account_code, '1020');
  assert.equal(receiptJournal.postingInput.lines[1].account_code, '1100');
  assert.equal(receiptJournal.erpEntry.total_debit_kes, 60);
});
