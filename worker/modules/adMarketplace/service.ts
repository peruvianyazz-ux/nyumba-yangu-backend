import type { CoaAccountPostable, PostingJournalInput } from '../../../src/shared/accounting/posting.ts';
import { isPublishedStatus, publishStamp } from './editRules.ts';
import {
  isEnvironmentConfigError,
  isSecuritySecretError,
  isStrictSecretsEnvironment,
  resolveSecretWithKvFallback,
} from '../../../src/shared/runtimeEnv.ts';
import {
  buildAdSpendJournalData,
  buildAdWalletRefundJournalData,
  buildAdWalletTopupJournalData,
  buildEventBoostJournalData,
  computeCampaignRemainingBudgets,
  computeCpaChargeMinor,
  computeTelemetryBillingMinor,
  defaultPlacementSlotForCampaignType,
  evaluateAdBotRisk,
  resolveEffectiveAdConfig,
  signAdClickToken,
  verifyAdClickToken,
} from '../../../src/shared/adMarketplace/engine.ts';
import type {
  AdCampaignRecord,
  AdCampaignStatus,
  AdCampaignType,
  AdConversionRecord,
  AdConversionSource,
  AdDedupBucketRecord,
  AdPaidEventPromoRecord,
  AdPlacementSlot,
  AdPricingModel,
  AdPricingRuleRecord,
  AdTelemetryEventType,
  AdWalletRecord,
  AdWalletTransactionRecord,
  ResolvedAdConfig,
} from '../../../src/shared/adMarketplace/types.ts';
import {
  doesStkCallbackAmountMatch,
  generateCallbackToken,
  hashCallbackToken,
  normalizeKenyaPhone,
  omitCallbackTokenHash,
  verifyCallbackToken,
} from '../../../src/shared/darajaCrypto.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  queryPlatformStkStatus,
  triggerPlatformStkPush,
  type PlatformStkEnvFallback,
  type StoredPlatformStkProfile,
} from '../../../src/shared/platformStk.ts';
import type { Env } from '../../index.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { GuardError } from '../_shared/guards.ts';
import {
  cleanText,
  nextId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

async function sha256Hex(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function ensureAdMarketplaceCoa(
  db: Env['DB'],
  businessId: string,
  nowIso = new Date().toISOString()
): Promise<CoaAccountPostable[]> {
  const coa = await ensureBusinessCoa(db, businessId);
  const has1365 = coa.some((c) => c.account_code === '1365' && c.active && c.is_postable);
  const has5268 = coa.some((c) => c.account_code === '5268' && c.active && c.is_postable);

  if (!has1365) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at
        ) VALUES (?, '1365', 'Prepaid Advertising & Promotion Wallet', 'ASSET', 'DEBIT', 'DEBIT', '1340', 3, 'prepayment', 'core', '["core","ads","prepayment"]', 1, 1, 1, ?)`
      )
      .bind(businessId, nowIso)
      .run()
      .catch(() => undefined);
  }
  if (!has5268) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at
        ) VALUES (?, '5268', 'Advertising & Campaign Marketing Expense', 'EXPENSE', 'DEBIT', 'DEBIT', '5205', 3, 'selling_opex', 'core', '["core","ads","marketing"]', 1, 1, 1, ?)`
      )
      .bind(businessId, nowIso)
      .run()
      .catch(() => undefined);
  }

  if (!has1365 || !has5268) {
    return ensureBusinessCoa(db, businessId);
  }
  return coa;
}

export async function postAdJournalSafe(
  db: Env['DB'],
  opts: {
    businessId: string;
    postingInput: PostingJournalInput;
    idempotencyKey: string;
    extraStatements?: D1Statement[];
    nowIso?: string;
  }
): Promise<string> {
  const existing = await db
    .prepare('SELECT id FROM journal_entries WHERE business_id = ? AND idempotency_key = ? LIMIT 1')
    .bind(opts.businessId, opts.idempotencyKey)
    .first<{ id: string }>()
    .catch(() => null);

  if (existing?.id) {
    if (opts.extraStatements && opts.extraStatements.length > 0) {
      await runBatches(db, opts.extraStatements);
    }
    return existing.id;
  }

  const coa = await ensureAdMarketplaceCoa(db, opts.businessId, opts.nowIso);
  const posted = await postJournal(db, opts.postingInput, opts.idempotencyKey, {
    coa,
    extraStatements: opts.extraStatements,
  });
  return posted.entry.id;
}

export async function loadEffectiveAdConfig(
  db: Env['DB'],
  businessId: string,
  branchId = 'main',
  asOfDate = todayIsoDate()
): Promise<{ rules: AdPricingRuleRecord[]; config: ResolvedAdConfig }> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, notes,
              created_by, created_at, updated_at
       FROM ad_pricing_rules
       WHERE business_id IN (?, '*')
         AND branch_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(businessId, branchId)
    .all<AdPricingRuleRecord>()
    .catch(() => ({ results: [] as AdPricingRuleRecord[] }));

  const rules = res.results || [];
  const config = resolveEffectiveAdConfig(rules, {
    business_id: businessId,
    branch_id: branchId,
    as_of_date: asOfDate,
  });
  return { rules, config };
}

export async function loadEffectiveTaxRules(
  db: Env['DB'],
  businessId: string
): Promise<TaxRateRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       WHERE business_id IN (?, '*')
         AND active = 1
       ORDER BY effective_from DESC
       LIMIT 40`
    )
    .bind(businessId)
    .all<TaxRateRuleRow>()
    .catch(() => ({ results: [] as TaxRateRuleRow[] }));
  return res.results || [];
}

export async function getOrCreateAdWallet(
  db: Env['DB'],
  businessId: string,
  branchId = 'main',
  nowIso = new Date().toISOString()
): Promise<AdWalletRecord> {
  const existing = await db
    .prepare('SELECT * FROM ad_wallets WHERE business_id = ? AND branch_id = ? LIMIT 1')
    .bind(businessId, branchId)
    .first<AdWalletRecord>()
    .catch(() => null);
  if (existing) return existing;

  const id = nextId('adwal');
  await db
    .prepare(
      `INSERT OR IGNORE INTO ad_wallets (
        id, business_id, branch_id, balance_minor, reserved_minor,
        total_topped_up_minor, total_spent_minor, total_refunded_minor, currency, updated_at
      ) VALUES (?, ?, ?, 0, 0, 0, 0, 0, 'KES', ?)`
    )
    .bind(id, businessId, branchId, nowIso)
    .run();

  const created = await db
    .prepare('SELECT * FROM ad_wallets WHERE business_id = ? AND branch_id = ? LIMIT 1')
    .bind(businessId, branchId)
    .first<AdWalletRecord>();

  if (!created) {
    throw new GuardError(500, 'WALLET_INIT_FAILED', 'Unable to initialize advertising wallet.');
  }
  return created;
}

export async function resolveAdSigningSecret(env: Env): Promise<string> {
  const kvKey = 'sys:ad_click_hmac_key';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'AD_CLICK_SECRET', value: env.AD_CLICK_SECRET },
      { name: 'R2_SIGNING_SECRET', value: env.R2_SIGNING_SECRET },
      { name: 'MAZE_LICENSE_SECRET', value: env.MAZE_LICENSE_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'AD_CLICK_SECRET',
    input: env,
    readExisting: async () => {
      const existing = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return existing?.v;
    },
    generateAndStore: async () => {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const generated = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run()
        .catch(() => undefined);
      const stored = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return stored?.v || generated;
    },
  });
}

async function loadPlatformStkRuntime(env: Env): Promise<{
  storedMap: Record<string, StoredPlatformStkProfile>;
  kekSecret: string;
  envFallback: PlatformStkEnvFallback;
}> {
  let row = await env.DB.prepare(
    'SELECT payload_json FROM platform_config WHERE config_key = ? LIMIT 1'
  )
    .bind('platform_stk_profiles')
    .first<{ payload_json: string }>()
    .catch(() => null);
  if (!row) {
    row = await env.DB.prepare(
      'SELECT value_json AS payload_json FROM platform_config WHERE key = ? LIMIT 1'
    )
      .bind('platform_stk_profiles')
      .first<{ payload_json: string }>()
      .catch(() => null);
  }
  let storedMap: Record<string, StoredPlatformStkProfile> = {};
  if (row?.payload_json) {
    try {
      const parsed = JSON.parse(row.payload_json);
      if (parsed && typeof parsed === 'object') {
        storedMap = parsed as Record<string, StoredPlatformStkProfile>;
      }
    } catch {
      storedMap = {};
    }
  }
  const kvKey = 'sys:daraja_kek';
  const kekSecret = await resolveSecretWithKvFallback({
    chain: [
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'DARAJA_KEK_SECRET',
    input: env,
    readExisting: async () => {
      const kvKek = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return kvKek?.v;
    },
    generateAndStore: async () => {
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      const generated = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      await env.DB.prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run()
        .catch(() => undefined);
      const stored = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return stored?.v || generated;
    },
  });

  const envFallback: PlatformStkEnvFallback = {
    MPESA_ENV: env.MPESA_ENV,
    MPESA_SHORTCODE: env.MPESA_SHORTCODE,
    MPESA_STORE_SHORTCODE: env.MPESA_STORE_SHORTCODE,
    MPESA_SHORTCODE_TYPE: env.MPESA_SHORTCODE_TYPE,
    MPESA_CONSUMER_KEY: env.MPESA_CONSUMER_KEY,
    MPESA_CONSUMER_SECRET: env.MPESA_CONSUMER_SECRET,
    MPESA_PASSKEY: env.MPESA_PASSKEY,
    MPESA_CALLBACK_URL: env.MPESA_CALLBACK_URL,
  };
  return { storedMap, kekSecret, envFallback };
}

export async function getCampaignScoped(
  db: Env['DB'],
  businessId: string,
  campaignId: string
): Promise<AdCampaignRecord> {
  const row = await db
    .prepare('SELECT * FROM ad_campaigns WHERE id = ? AND business_id = ? LIMIT 1')
    .bind(campaignId, businessId)
    .first<AdCampaignRecord>();
  if (!row) {
    throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'Advertising campaign not found.');
  }
  return row;
}

export async function initiateAdWalletTopupStk(opts: {
  env: Env;
  requestUrl: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  phone: string;
  amountMinor: number;
  channel?: 'mpesa' | 'bank';
  mpesaReceiptOverride?: string | null;
  actorUid: string;
  idempotencyKey: string;
}): Promise<{
  wallet: AdWalletRecord;
  transaction: AdWalletTransactionRecord;
  stk_initiated: boolean;
  customer_message: string;
  journal_id?: string | null;
}> {
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const { config } = await loadEffectiveAdConfig(opts.env.DB, opts.businessId, opts.branchId, today);
  const amountMinor = Math.round(Number(opts.amountMinor || 0));
  if (amountMinor < config.min_wallet_topup_minor) {
    throw new GuardError(
      400,
      'TOPUP_BELOW_MINIMUM',
      `Minimum wallet top-up is KES ${(config.min_wallet_topup_minor / 100).toFixed(2)}.`
    );
  }

  const wallet = await getOrCreateAdWallet(opts.env.DB, opts.businessId, opts.branchId, nowIso);
  const txId = nextId('adtx');
  const channel = opts.channel === 'bank' ? 'bank' : 'mpesa';

  // Verified direct settlement (e.g., bank reference or explicit confirmed receipt)
  const verifiedReceipt = cleanText(opts.mpesaReceiptOverride, 64);
  if (verifiedReceipt) {
    const newBalance = wallet.balance_minor + amountMinor;
    const jId = nextId('jrn');
    const coa = await ensureAdMarketplaceCoa(opts.env.DB, opts.businessId, nowIso);
    const jData = buildAdWalletTopupJournalData({
      journalId: jId,
      businessId: opts.businessId,
      branchId: opts.branchId,
      legalEntityId: opts.legalEntityId,
      txId,
      amountMinor,
      mpesaReceipt: verifiedReceipt,
      channel,
      coa,
      entryDate: today,
      createdBy: opts.actorUid,
      createdAt: nowIso,
    });

    const txRecord: AdWalletTransactionRecord = {
      id: txId,
      business_id: opts.businessId,
      branch_id: opts.branchId,
      wallet_id: wallet.id,
      tx_type: 'STK_TOPUP',
      status: 'COMPLETED',
      amount_minor: amountMinor,
      tax_minor: 0,
      balance_after_minor: newBalance,
      campaign_id: null,
      phone: opts.phone || null,
      checkout_request_id: null,
      merchant_request_id: null,
      mpesa_receipt: verifiedReceipt,
      journal_id: jId,
      reference: verifiedReceipt,
      notes: `${channel.toUpperCase()} verified wallet top-up`,
      created_by: opts.actorUid,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const stmts: D1Statement[] = [
      opts.env.DB.prepare(
        `UPDATE ad_wallets
         SET balance_minor = balance_minor + ?,
             total_topped_up_minor = total_topped_up_minor + ?,
             updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).bind(amountMinor, amountMinor, nowIso, wallet.id, opts.businessId),
      opts.env.DB.prepare(
        `INSERT INTO ad_wallet_transactions (
          id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
          balance_after_minor, phone, mpesa_receipt, journal_id, reference, notes,
          idempotency_key, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'STK_TOPUP', 'COMPLETED', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        txRecord.id,
        opts.businessId,
        opts.branchId,
        wallet.id,
        amountMinor,
        newBalance,
        txRecord.phone,
        verifiedReceipt,
        jId,
        verifiedReceipt,
        txRecord.notes,
        opts.idempotencyKey,
        opts.actorUid,
        nowIso,
        nowIso
      ),
    ];

    const finalJournalId = jData
      ? await postAdJournalSafe(opts.env.DB, {
          businessId: opts.businessId,
          postingInput: jData.postingInput,
          idempotencyKey: `ad_topup_${opts.idempotencyKey}`,
          extraStatements: stmts,
          nowIso,
        })
      : (await runBatches(opts.env.DB, stmts), null);

    const updatedWallet = await getOrCreateAdWallet(opts.env.DB, opts.businessId, opts.branchId, nowIso);
    return {
      wallet: updatedWallet,
      transaction: { ...txRecord, journal_id: finalJournalId },
      stk_initiated: false,
      customer_message: `Wallet credited with KES ${(amountMinor / 100).toFixed(2)}.`,
      journal_id: finalJournalId,
    };
  }

  const normalizedPhone = normalizeKenyaPhone(String(opts.phone || ''));
  if (!normalizedPhone || normalizedPhone.length < 10) {
    throw new GuardError(400, 'INVALID_PHONE', 'Enter a valid Safaricom M-Pesa phone number (2547...).');
  }

  const baseUrl = new URL(opts.requestUrl).origin;
  const { storedMap, kekSecret, envFallback } = await loadPlatformStkRuntime(opts.env);
  const amountKesWhole = Math.max(1, Math.round(amountMinor / 100));
  const cbToken = generateCallbackToken();
  const cbHash = hashCallbackToken(cbToken);

  let stkRes: { checkoutRequestId: string; merchantRequestId?: string; customerMessage?: string };
  try {
    stkRes = await triggerPlatformStkPush({
      purpose: 'ads',
      storedMap,
      kekSecret,
      requireExplicitKek: isStrictSecretsEnvironment(opts.env),
      envFallback,
      baseUrl,
      callbackToken: cbToken,
      phone: normalizedPhone,
      amount: amountKesWhole,
      transactionDesc: `Maze Ad Wallet`.slice(0, 20),
    });
  } catch (err) {
    if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
    const code = (err as { code?: string })?.code || 'MPESA_STK_FAILED';
    const status = (err as { status?: number })?.status || 502;
    const msg = err instanceof Error ? err.message : 'M-Pesa STK push failed.';
    throw new GuardError(status, code, msg);
  }

  const txRecord: AdWalletTransactionRecord = {
    id: txId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    wallet_id: wallet.id,
    tx_type: 'STK_TOPUP',
    status: 'PENDING',
    amount_minor: amountMinor,
    tax_minor: 0,
    balance_after_minor: wallet.balance_minor,
    campaign_id: null,
    phone: normalizedPhone,
    checkout_request_id: stkRes.checkoutRequestId,
    merchant_request_id: stkRes.merchantRequestId || null,
    mpesa_receipt: null,
    journal_id: null,
    reference: stkRes.checkoutRequestId,
    notes: 'M-Pesa Express STK top-up pending',
    created_by: opts.actorUid,
    created_at: nowIso,
    updated_at: nowIso,
  };

  await opts.env.DB.prepare(
    `INSERT INTO ad_wallet_transactions (
      id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
      balance_after_minor, phone, checkout_request_id, merchant_request_id, reference, notes,
      idempotency_key, created_by, created_at, updated_at, callback_token_hash
    ) VALUES (?, ?, ?, ?, 'STK_TOPUP', 'PENDING', ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      txRecord.id,
      opts.businessId,
      opts.branchId,
      wallet.id,
      amountMinor,
      wallet.balance_minor,
      normalizedPhone,
      stkRes.checkoutRequestId,
      stkRes.merchantRequestId || null,
      stkRes.checkoutRequestId,
      txRecord.notes,
      opts.idempotencyKey,
      opts.actorUid,
      nowIso,
      nowIso,
      cbHash
    )
    .run();

  return {
    wallet,
    transaction: omitCallbackTokenHash(txRecord),
    stk_initiated: true,
    customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
  };
}

export async function confirmAdWalletTopupTx(opts: {
  env: Env;
  businessId: string;
  txId?: string;
  checkoutRequestId?: string;
  mpesaReceipt?: string | null;
  resultCode?: number;
  resultDesc?: string | null;
  actorUid: string;
  legalEntityId?: string | null;
  queryDarajaIfPending?: boolean;
  requireDarajaQuery?: boolean;
  isCallback?: boolean;
  providedCallbackToken?: string | null;
  callbackAmountProvided?: boolean;
  callbackAmount?: number | null;
}): Promise<{
  wallet: AdWalletRecord;
  transaction: AdWalletTransactionRecord;
  settled_now: boolean;
}> {
  const txRow = opts.txId
    ? await opts.env.DB.prepare(
        'SELECT * FROM ad_wallet_transactions WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(opts.txId, opts.businessId)
        .first<AdWalletTransactionRecord>()
    : opts.checkoutRequestId
      ? await opts.env.DB.prepare(
          'SELECT * FROM ad_wallet_transactions WHERE checkout_request_id = ? LIMIT 1'
        )
          .bind(opts.checkoutRequestId)
          .first<AdWalletTransactionRecord>()
      : null;

  if (!txRow) {
    throw new GuardError(404, 'TOPUP_TX_NOT_FOUND', 'Ad wallet top-up transaction not found.');
  }

  const businessId = txRow.business_id;
  const nowIso = new Date().toISOString();
  const wallet = await getOrCreateAdWallet(opts.env.DB, businessId, txRow.branch_id, nowIso);
  const publicTx = omitCallbackTokenHash(txRow);

  // Strict pending -> final immutability: once COMPLETED, FAILED, or REVERSED, never transition.
  if (txRow.status !== 'PENDING') {
    return { wallet, transaction: publicTx, settled_now: false };
  }

  if (opts.isCallback) {
    if (
      txRow.callback_token_hash &&
      !verifyCallbackToken(opts.providedCallbackToken, txRow.callback_token_hash)
    ) {
      return { wallet, transaction: publicTx, settled_now: false };
    }
    const expectedKes = Math.max(1, Math.round(Number(txRow.amount_minor || 0) / 100));
    if (
      !doesStkCallbackAmountMatch(
        {
          amountProvided: Boolean(opts.callbackAmountProvided),
          amount: opts.callbackAmount ?? null,
        },
        expectedKes
      )
    ) {
      return { wallet, transaction: publicTx, settled_now: false };
    }
  }

  const mustQueryDaraja = Boolean(opts.requireDarajaQuery || opts.isCallback);
  let effectiveCode: number | undefined = mustQueryDaraja ? undefined : opts.resultCode;
  let effectiveReceipt = cleanText(opts.mpesaReceipt, 64);
  let effectiveDesc = cleanText(opts.resultDesc, 200);

  if (mustQueryDaraja || (effectiveCode === undefined && !effectiveReceipt && opts.queryDarajaIfPending)) {
    if (!txRow.checkout_request_id) {
      return { wallet, transaction: publicTx, settled_now: false };
    }
    const { storedMap, kekSecret, envFallback } = await loadPlatformStkRuntime(opts.env);
    const statusRes = await queryPlatformStkStatus({
      purpose: 'ads',
      storedMap,
      kekSecret,
      requireExplicitKek: isStrictSecretsEnvironment(opts.env),
      envFallback,
      checkoutRequestId: txRow.checkout_request_id,
    }).catch((err) => {
      if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
      return null;
    });
    if (!statusRes || statusRes.pending || statusRes.resultCode === undefined) {
      return { wallet, transaction: publicTx, settled_now: false };
    }
    effectiveCode = Number(statusRes.resultCode);
    effectiveDesc = cleanText(statusRes.resultDesc, 200) || effectiveDesc;
    if (effectiveCode === 0 && !effectiveReceipt) {
      effectiveReceipt = txRow.checkout_request_id;
    }
  }

  if (effectiveCode !== undefined && effectiveCode !== 0) {
    await opts.env.DB.prepare(
      `UPDATE ad_wallet_transactions
       SET status = 'FAILED', notes = COALESCE(?, notes), updated_at = ?
       WHERE id = ? AND business_id = ? AND status = 'PENDING'`
    )
      .bind(effectiveDesc || `STK failed (${effectiveCode})`, nowIso, txRow.id, businessId)
      .run();

    const updatedTx = await opts.env.DB.prepare(
      'SELECT * FROM ad_wallet_transactions WHERE id = ? LIMIT 1'
    )
      .bind(txRow.id)
      .first<AdWalletTransactionRecord>();
    return { wallet, transaction: omitCallbackTokenHash(updatedTx || txRow), settled_now: false };
  }

  if (effectiveCode !== 0 && (!effectiveReceipt || mustQueryDaraja)) {
    return { wallet, transaction: publicTx, settled_now: false };
  }

  const finalReceipt = effectiveReceipt || txRow.checkout_request_id || txRow.id;
  const newBalance = wallet.balance_minor + txRow.amount_minor;
  const jId = nextId('jrn');

  // Claim PENDING -> COMPLETED atomically BEFORE crediting ad_wallets or posting GL journals
  const claimRes = (await opts.env.DB.prepare(
    `UPDATE ad_wallet_transactions
     SET status = 'COMPLETED',
         balance_after_minor = ?,
         mpesa_receipt = ?,
         journal_id = ?,
         notes = ?,
         updated_at = ?
     WHERE id = ? AND business_id = ? AND status = 'PENDING'`
  )
    .bind(
      newBalance,
      finalReceipt,
      jId,
      effectiveDesc || `M-Pesa confirmed (${finalReceipt})`,
      nowIso,
      txRow.id,
      businessId
    )
    .run()) as { meta?: { changes?: number } } | undefined;

  if (Number(claimRes?.meta?.changes ?? 0) !== 1) {
    const [curWallet, curTx] = await Promise.all([
      getOrCreateAdWallet(opts.env.DB, businessId, txRow.branch_id, nowIso),
      opts.env.DB.prepare('SELECT * FROM ad_wallet_transactions WHERE id = ? LIMIT 1')
        .bind(txRow.id)
        .first<AdWalletTransactionRecord>(),
    ]);
    return {
      wallet: curWallet,
      transaction: omitCallbackTokenHash(curTx || txRow),
      settled_now: false,
    };
  }

  const coa = await ensureAdMarketplaceCoa(opts.env.DB, businessId, nowIso);
  const jData = buildAdWalletTopupJournalData({
    journalId: jId,
    businessId,
    branchId: txRow.branch_id,
    legalEntityId: opts.legalEntityId,
    txId: txRow.id,
    amountMinor: txRow.amount_minor,
    mpesaReceipt: finalReceipt,
    channel: 'mpesa',
    coa,
    entryDate: nowIso.slice(0, 10),
    createdBy: opts.actorUid,
    createdAt: nowIso,
  });

  const walletStmt = opts.env.DB.prepare(
    `UPDATE ad_wallets
     SET balance_minor = balance_minor + ?,
         total_topped_up_minor = total_topped_up_minor + ?,
         updated_at = ?
     WHERE id = ? AND business_id = ?`
  ).bind(txRow.amount_minor, txRow.amount_minor, nowIso, wallet.id, businessId);

  const postedId = jData
    ? await postAdJournalSafe(opts.env.DB, {
        businessId,
        postingInput: jData.postingInput,
        idempotencyKey: `ad_topup_confirm_${txRow.id}`,
        extraStatements: [walletStmt],
        nowIso,
      })
    : (await runBatches(opts.env.DB, [walletStmt]), null);

  const [updatedWallet, updatedTx] = await Promise.all([
    getOrCreateAdWallet(opts.env.DB, businessId, txRow.branch_id, nowIso),
    opts.env.DB.prepare('SELECT * FROM ad_wallet_transactions WHERE id = ? LIMIT 1')
      .bind(txRow.id)
      .first<AdWalletTransactionRecord>(),
  ]);

  const safeTx = omitCallbackTokenHash(updatedTx || txRow);
  return {
    wallet: updatedWallet,
    transaction: { ...safeTx, journal_id: postedId || safeTx.journal_id },
    settled_now: true,
  };
}

export async function recordAdTelemetry(opts: {
  env: Env;
  campaignId: string;
  eventType: AdTelemetryEventType;
  surface: string;
  placementSlot?: string | null;
  userAgent: string | null;
  clientIp: string | null;
  viewerId?: string | null;
}): Promise<{
  ok: true;
  event_id: string;
  campaign_id: string;
  event_type: AdTelemetryEventType;
  is_bot: boolean;
  bot_reason: string | null;
  billed_minor: number;
  tax_minor: number;
  click_token: string | null;
  journal_id: string | null;
}> {
  const campaign = await opts.env.DB.prepare('SELECT * FROM ad_campaigns WHERE id = ? LIMIT 1')
    .bind(opts.campaignId)
    .first<AdCampaignRecord>();

  if (!campaign) {
    throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found.');
  }

  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const nowSec = Math.floor(Date.now() / 1000);

  const rawFingerprint = opts.viewerId
    ? `vid:${opts.viewerId}`
    : `ip:${opts.clientIp || 'unknown'}|ua:${opts.userAgent || ''}`;
  const [viewerHash, uaHash, { config }, taxRules] = await Promise.all([
    sha256Hex(rawFingerprint),
    sha256Hex(opts.userAgent || 'missing'),
    loadEffectiveAdConfig(opts.env.DB, campaign.business_id, campaign.branch_id, today),
    loadEffectiveTaxRules(opts.env.DB, campaign.business_id),
  ]);

  const bucketKey = `${opts.eventType}::${campaign.id}::${viewerHash}`;
  const existingBucket = await opts.env.DB.prepare(
    'SELECT * FROM ad_dedup_buckets WHERE bucket_key = ? LIMIT 1'
  )
    .bind(bucketKey)
    .first<AdDedupBucketRecord>()
    .catch(() => null);

  const botEval = evaluateAdBotRisk({
    eventType: opts.eventType,
    userAgent: opts.userAgent,
    viewerHash,
    existingBucket,
    nowEpochSec: nowSec,
    config,
  });

  const wallet = await getOrCreateAdWallet(
    opts.env.DB,
    campaign.business_id,
    campaign.branch_id,
    nowIso
  );

  // Only bill active, non-bot events with available wallet balance
  const canBill = !botEval.is_bot && (campaign.status === 'ACTIVE' || campaign.status === 'SCHEDULED');
  const billing = canBill
    ? computeTelemetryBillingMinor({
        campaign,
        eventType: opts.eventType,
        isBot: false,
        walletBalanceMinor: wallet.balance_minor,
        config,
        taxRules,
        todayDate: today,
      })
    : {
        billed_minor: 0,
        tax_minor: 0,
        total_debit_minor: 0,
        next_cpm_micro_units: campaign.cpm_micro_units,
        budget_exhausted: false,
      };

  const eventId = nextId(opts.eventType === 'CLICK' ? 'adclk' : 'adimp');
  let clickToken: string | null = null;
  let attrExpiresIso: string | null = null;
  if (opts.eventType === 'CLICK' && !botEval.is_bot) {
    const attrExpSec = nowSec + config.attribution_window_days * 86_400;
    attrExpiresIso = new Date(attrExpSec * 1000).toISOString();
    const secret = await resolveAdSigningSecret(opts.env);
    clickToken = await signAdClickToken(
      {
        cid: campaign.id,
        bid: campaign.business_id,
        evt: eventId,
        iat: nowSec,
        exp: attrExpSec,
      },
      secret
    );
  }

  const nextWindowStart =
    existingBucket && nowSec - existingBucket.window_start_sec <= 3600
      ? existingBucket.window_start_sec
      : nowSec;
  const nextHitCount =
    existingBucket && nowSec - existingBucket.window_start_sec <= 3600
      ? existingBucket.hit_count + 1
      : 1;
  const bucketExpires = nowSec + Math.max(3600, config.bot_click_cooldown_sec * 2);

  const todaySpentBase =
    campaign.today_spend_date === today ? Math.max(0, campaign.today_spent_minor) : 0;
  const newTodaySpent = todaySpentBase + billing.total_debit_minor;
  const nextStatus: AdCampaignStatus = billing.budget_exhausted ? 'BUDGET_EXHAUSTED' : campaign.status;

  const jId = billing.total_debit_minor > 0 ? nextId('jrn') : null;
  const stmts: D1Statement[] = [
    opts.env.DB.prepare(
      `INSERT INTO ad_dedup_buckets (
        bucket_key, campaign_id, event_type, viewer_hash, window_start_sec, hit_count, last_hit_sec, expires_at_sec
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bucket_key) DO UPDATE SET
        window_start_sec = excluded.window_start_sec,
        hit_count = excluded.hit_count,
        last_hit_sec = excluded.last_hit_sec,
        expires_at_sec = excluded.expires_at_sec`
    ).bind(
      bucketKey,
      campaign.id,
      opts.eventType,
      viewerHash,
      nextWindowStart,
      nextHitCount,
      nowSec,
      bucketExpires
    ),
    opts.env.DB.prepare(
      `INSERT INTO ad_telemetry_events (
        id, business_id, branch_id, campaign_id, event_type, placement_slot, surface,
        viewer_hash, user_agent_hash, is_bot, bot_reason, billed_minor, tax_minor,
        click_token, attribution_expires_at, journal_id, event_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      eventId,
      campaign.business_id,
      campaign.branch_id,
      campaign.id,
      opts.eventType,
      cleanText(opts.placementSlot, 40) || campaign.placement_slot,
      cleanText(opts.surface, 32) || 'mall',
      viewerHash,
      uaHash,
      botEval.is_bot ? 1 : 0,
      botEval.reason,
      billing.billed_minor,
      billing.tax_minor,
      clickToken,
      attrExpiresIso,
      jId,
      today,
      nowIso
    ),
    opts.env.DB.prepare(
      `UPDATE ad_campaigns
       SET impressions_count = impressions_count + ?,
           valid_clicks_count = valid_clicks_count + ?,
           bot_filtered_count = bot_filtered_count + ?,
           spent_minor = spent_minor + ?,
           today_spent_minor = ?,
           today_spend_date = ?,
           cpm_micro_units = ?,
           status = ?,
           last_served_at = ?,
           updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).bind(
      opts.eventType === 'IMPRESSION' && !botEval.is_bot ? 1 : 0,
      opts.eventType === 'CLICK' && !botEval.is_bot ? 1 : 0,
      botEval.is_bot ? 1 : 0,
      billing.total_debit_minor,
      newTodaySpent,
      today,
      billing.next_cpm_micro_units,
      nextStatus,
      nowIso,
      nowIso,
      campaign.id,
      campaign.business_id
    ),
    opts.env.DB.prepare(
      `INSERT INTO ad_daily_metrics (
        campaign_id, business_id, branch_id, metric_date, impressions, valid_clicks,
        bot_filtered, conversions, spend_minor, tax_minor, attributed_revenue_minor, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?)
      ON CONFLICT(campaign_id, metric_date) DO UPDATE SET
        impressions = impressions + excluded.impressions,
        valid_clicks = valid_clicks + excluded.valid_clicks,
        bot_filtered = bot_filtered + excluded.bot_filtered,
        spend_minor = spend_minor + excluded.spend_minor,
        tax_minor = tax_minor + excluded.tax_minor,
        updated_at = excluded.updated_at`
    ).bind(
      campaign.id,
      campaign.business_id,
      campaign.branch_id,
      today,
      opts.eventType === 'IMPRESSION' && !botEval.is_bot ? 1 : 0,
      opts.eventType === 'CLICK' && !botEval.is_bot ? 1 : 0,
      botEval.is_bot ? 1 : 0,
      billing.total_debit_minor,
      billing.tax_minor,
      nowIso
    ),
  ];

  let finalJournalId: string | null = null;
  if (billing.total_debit_minor > 0 && jId) {
    const newWalletBal = Math.max(0, wallet.balance_minor - billing.total_debit_minor);
    const txId = nextId('adtx');
    stmts.push(
      opts.env.DB.prepare(
        `UPDATE ad_wallets
         SET balance_minor = MAX(0, balance_minor - ?),
             total_spent_minor = total_spent_minor + ?,
             updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).bind(
        billing.total_debit_minor,
        billing.total_debit_minor,
        nowIso,
        wallet.id,
        campaign.business_id
      ),
      opts.env.DB.prepare(
        `INSERT INTO ad_wallet_transactions (
          id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
          balance_after_minor, campaign_id, journal_id, reference, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'CAMPAIGN_SPEND', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, 'ad_telemetry', ?, ?)`
      ).bind(
        txId,
        campaign.business_id,
        campaign.branch_id,
        wallet.id,
        billing.total_debit_minor,
        billing.tax_minor,
        newWalletBal,
        campaign.id,
        jId,
        eventId,
        `${campaign.pricing_model} ${opts.eventType.toLowerCase()} billing`,
        nowIso,
        nowIso
      )
    );

    const jData = buildAdSpendJournalData({
      journalId: jId,
      businessId: campaign.business_id,
      branchId: campaign.branch_id,
      campaignId: campaign.id,
      campaignName: campaign.name,
      sourceId: eventId,
      billedMinor: billing.billed_minor,
      taxMinor: billing.tax_minor,
      entryDate: today,
      createdBy: 'ad_marketplace_telemetry',
      createdAt: nowIso,
    });

    if (jData) {
      finalJournalId = await postAdJournalSafe(opts.env.DB, {
        businessId: campaign.business_id,
        postingInput: jData.postingInput,
        idempotencyKey: `ad_spend_${eventId}`,
        extraStatements: stmts,
        nowIso,
      });
    } else {
      await runBatches(opts.env.DB, stmts);
    }
  } else {
    await runBatches(opts.env.DB, stmts);
  }

  return {
    ok: true,
    event_id: eventId,
    campaign_id: campaign.id,
    event_type: opts.eventType,
    is_bot: botEval.is_bot,
    bot_reason: botEval.reason,
    billed_minor: billing.billed_minor,
    tax_minor: billing.tax_minor,
    click_token: clickToken,
    journal_id: finalJournalId,
  };
}

export async function recordAdConversion(opts: {
  env: Env;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  campaignId?: string | null;
  clickToken?: string | null;
  promoCode?: string | null;
  conversionSource: AdConversionSource;
  externalOrderId: string;
  orderTotalMinor: number;
  actorUid: string;
  idempotencyKey: string;
}): Promise<{ conversion: AdConversionRecord; deduplicated: boolean }> {
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const nowSec = Math.floor(Date.now() / 1000);

  let resolvedCampaign: AdCampaignRecord | null = null;
  let clickEventId: string | null = null;
  let attributedBy: AdConversionRecord['attributed_by'] = 'DIRECT_CAMPAIGN';

  if (opts.clickToken) {
    const secret = await resolveAdSigningSecret(opts.env);
    const verified = await verifyAdClickToken(opts.clickToken, secret);
    if (!verified.valid || !verified.payload) {
      throw new GuardError(400, 'INVALID_CLICK_TOKEN', 'Click attribution token signature is invalid.');
    }
    if (verified.payload.bid !== opts.businessId) {
      throw new GuardError(403, 'FORBIDDEN', 'Click token belongs to another business.');
    }
    if (verified.payload.exp < nowSec) {
      throw new GuardError(400, 'CLICK_TOKEN_EXPIRED', 'Click attribution retention window has expired.');
    }
    resolvedCampaign = await getCampaignScoped(opts.env.DB, opts.businessId, verified.payload.cid);
    clickEventId = verified.payload.evt;
    attributedBy = 'CLICK_TOKEN';
  } else if (opts.promoCode) {
    const code = opts.promoCode.trim().toUpperCase();
    resolvedCampaign = await opts.env.DB.prepare(
      `SELECT * FROM ad_campaigns
       WHERE business_id = ? AND UPPER(COALESCE(promo_code, '')) = ?
       ORDER BY updated_at DESC LIMIT 1`
    )
      .bind(opts.businessId, code)
      .first<AdCampaignRecord>();
    if (!resolvedCampaign) {
      throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'No campaign found for promo_code.');
    }
    attributedBy = 'PROMO_CODE';
  } else if (opts.campaignId) {
    resolvedCampaign = await getCampaignScoped(opts.env.DB, opts.businessId, opts.campaignId);
    attributedBy = 'DIRECT_CAMPAIGN';
  } else {
    throw new GuardError(
      400,
      'ATTRIBUTION_TARGET_REQUIRED',
      'Provide click_token, promo_code, or campaign_id.'
    );
  }

  const existing = await opts.env.DB.prepare(
    `SELECT * FROM ad_conversions
     WHERE business_id = ? AND campaign_id = ? AND external_order_id = ? LIMIT 1`
  )
    .bind(opts.businessId, resolvedCampaign.id, opts.externalOrderId)
    .first<AdConversionRecord>()
    .catch(() => null);
  if (existing) {
    return { conversion: existing, deduplicated: true };
  }

  const [{ config }, taxRules, wallet] = await Promise.all([
    loadEffectiveAdConfig(opts.env.DB, opts.businessId, resolvedCampaign.branch_id, today),
    loadEffectiveTaxRules(opts.env.DB, opts.businessId),
    getOrCreateAdWallet(opts.env.DB, opts.businessId, resolvedCampaign.branch_id, nowIso),
  ]);

  const cpaCharge = computeCpaChargeMinor({
    campaign: resolvedCampaign,
    walletBalanceMinor: wallet.balance_minor,
    config,
    taxRules,
    todayDate: today,
  });

  const convId = nextId('adcnv');
  const orderTotalMinor = Math.max(0, Math.round(opts.orderTotalMinor));
  const jId = cpaCharge.total_debit_minor > 0 ? nextId('jrn') : null;

  const convRecord: AdConversionRecord = {
    id: convId,
    business_id: opts.businessId,
    branch_id: resolvedCampaign.branch_id,
    campaign_id: resolvedCampaign.id,
    conversion_source: opts.conversionSource,
    external_order_id: opts.externalOrderId,
    click_event_id: clickEventId,
    click_token: opts.clickToken || null,
    order_total_minor: orderTotalMinor,
    cpa_fee_minor: cpaCharge.cpa_fee_minor,
    tax_minor: cpaCharge.tax_minor,
    attributed_by: attributedBy,
    journal_id: jId,
    converted_at: nowIso,
    created_at: nowIso,
  };

  const todaySpentBase =
    resolvedCampaign.today_spend_date === today
      ? Math.max(0, resolvedCampaign.today_spent_minor)
      : 0;
  const newTodaySpent = todaySpentBase + cpaCharge.total_debit_minor;
  const budgetAfter = computeCampaignRemainingBudgets(
    {
      ...resolvedCampaign,
      spent_minor: resolvedCampaign.spent_minor + cpaCharge.total_debit_minor,
      today_spent_minor: newTodaySpent,
      today_spend_date: today,
    },
    today
  );
  const nextStatus: AdCampaignStatus =
    cpaCharge.total_debit_minor > 0 && budgetAfter.remaining_total_minor <= 0
      ? 'BUDGET_EXHAUSTED'
      : resolvedCampaign.status;

  const stmts: D1Statement[] = [
    opts.env.DB.prepare(
      `INSERT INTO ad_conversions (
        id, business_id, branch_id, campaign_id, conversion_source, external_order_id,
        click_event_id, click_token, order_total_minor, cpa_fee_minor, tax_minor,
        attributed_by, journal_id, idempotency_key, converted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      convRecord.id,
      convRecord.business_id,
      convRecord.branch_id,
      convRecord.campaign_id,
      convRecord.conversion_source,
      convRecord.external_order_id,
      convRecord.click_event_id,
      convRecord.click_token,
      convRecord.order_total_minor,
      convRecord.cpa_fee_minor,
      convRecord.tax_minor,
      convRecord.attributed_by,
      convRecord.journal_id,
      opts.idempotencyKey,
      convRecord.converted_at,
      convRecord.created_at
    ),
    opts.env.DB.prepare(
      `UPDATE ad_campaigns
       SET conversions_count = conversions_count + 1,
           attributed_revenue_minor = attributed_revenue_minor + ?,
           spent_minor = spent_minor + ?,
           today_spent_minor = ?,
           today_spend_date = ?,
           status = ?,
           updated_at = ?
       WHERE id = ? AND business_id = ?`
    ).bind(
      orderTotalMinor,
      cpaCharge.total_debit_minor,
      newTodaySpent,
      today,
      nextStatus,
      nowIso,
      resolvedCampaign.id,
      opts.businessId
    ),
    opts.env.DB.prepare(
      `INSERT INTO ad_daily_metrics (
        campaign_id, business_id, branch_id, metric_date, impressions, valid_clicks,
        bot_filtered, conversions, spend_minor, tax_minor, attributed_revenue_minor, updated_at
      ) VALUES (?, ?, ?, ?, 0, 0, 0, 1, ?, ?, ?, ?)
      ON CONFLICT(campaign_id, metric_date) DO UPDATE SET
        conversions = conversions + 1,
        spend_minor = spend_minor + excluded.spend_minor,
        tax_minor = tax_minor + excluded.tax_minor,
        attributed_revenue_minor = attributed_revenue_minor + excluded.attributed_revenue_minor,
        updated_at = excluded.updated_at`
    ).bind(
      resolvedCampaign.id,
      opts.businessId,
      resolvedCampaign.branch_id,
      today,
      cpaCharge.total_debit_minor,
      cpaCharge.tax_minor,
      orderTotalMinor,
      nowIso
    ),
  ];

  let finalJournalId: string | null = null;
  if (cpaCharge.total_debit_minor > 0 && jId) {
    const newWalletBal = Math.max(0, wallet.balance_minor - cpaCharge.total_debit_minor);
    const txId = nextId('adtx');
    stmts.push(
      opts.env.DB.prepare(
        `UPDATE ad_wallets
         SET balance_minor = MAX(0, balance_minor - ?),
             total_spent_minor = total_spent_minor + ?,
             updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).bind(
        cpaCharge.total_debit_minor,
        cpaCharge.total_debit_minor,
        nowIso,
        wallet.id,
        opts.businessId
      ),
      opts.env.DB.prepare(
        `INSERT INTO ad_wallet_transactions (
          id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
          balance_after_minor, campaign_id, journal_id, reference, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'CAMPAIGN_SPEND', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        txId,
        opts.businessId,
        resolvedCampaign.branch_id,
        wallet.id,
        cpaCharge.total_debit_minor,
        cpaCharge.tax_minor,
        newWalletBal,
        resolvedCampaign.id,
        jId,
        convId,
        `CPA acquisition settlement (${opts.externalOrderId})`,
        opts.actorUid,
        nowIso,
        nowIso
      )
    );

    const jData = buildAdSpendJournalData({
      journalId: jId,
      businessId: opts.businessId,
      branchId: resolvedCampaign.branch_id,
      legalEntityId: opts.legalEntityId,
      campaignId: resolvedCampaign.id,
      campaignName: resolvedCampaign.name,
      sourceId: convId,
      billedMinor: cpaCharge.cpa_fee_minor,
      taxMinor: cpaCharge.tax_minor,
      entryDate: today,
      createdBy: opts.actorUid,
      createdAt: nowIso,
    });
    if (jData) {
      finalJournalId = await postAdJournalSafe(opts.env.DB, {
        businessId: opts.businessId,
        postingInput: jData.postingInput,
        idempotencyKey: `ad_cpa_${convId}`,
        extraStatements: stmts,
        nowIso,
      });
    } else {
      await runBatches(opts.env.DB, stmts);
    }
  } else {
    await runBatches(opts.env.DB, stmts);
  }

  return {
    conversion: { ...convRecord, journal_id: finalJournalId },
    deduplicated: false,
  };
}

/** A client-supplied event id must not name another business's event. */
export async function assertEventNotForeign(
  db: Env['DB'],
  businessId: string,
  eventId: string | null
): Promise<void> {
  if (!eventId) return;
  const foreign = await db
    .prepare(
      `SELECT 1 AS x FROM events WHERE id = ? AND owner_uid <> ?
       UNION ALL
       SELECT 1 AS x FROM erp_events WHERE (id = ? OR consumer_event_id = ?) AND business_id <> ?
       LIMIT 1`
    )
    .bind(eventId, businessId, eventId, eventId, businessId)
    .first<{ x: number }>();
  if (foreign) {
    throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found for this business.');
  }
}

export async function createPaidEventPromoOrder(opts: {
  env: Env;
  requestUrl: string;
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  ownerUid: string;
  eventId: string;
  eventTitle: string;
  county: string;
  eventDate: string;
  venue?: string | null;
  description?: string | null;
  shopName?: string | null;
  paymentMethod: 'WALLET' | 'MPESA_STK';
  phone?: string | null;
  mpesaReceiptOverride?: string | null;
  idempotencyKey: string;
}): Promise<{
  promo: AdPaidEventPromoRecord;
  campaign: AdCampaignRecord;
  wallet: AdWalletRecord;
  stk_initiated: boolean;
  customer_message: string;
}> {
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  await assertEventNotForeign(opts.env.DB, opts.businessId, opts.eventId);
  const [{ config }, taxRules, wallet] = await Promise.all([
    loadEffectiveAdConfig(opts.env.DB, opts.businessId, opts.branchId, today),
    loadEffectiveTaxRules(opts.env.DB, opts.businessId),
    getOrCreateAdWallet(opts.env.DB, opts.businessId, opts.branchId, nowIso),
  ]);

  const feeMinor = Math.max(0, config.event_boost_fee_minor);
  let taxMinor = 0;
  if (config.tax_applicable && feeMinor > 0 && taxRules.length > 0) {
    const r = taxRules.find((tr) => tr.tax_ty_cd === 'B');
    if (r && r.rate_bps > 0) {
      taxMinor = Math.round((feeMinor * r.rate_bps) / 10_000);
    }
  }
  const totalMinor = feeMinor + taxMinor;
  const durationDays = Math.max(1, config.event_boost_duration_days);
  const startsAt = nowIso;
  const expiresAt = new Date(Date.now() + durationDays * 86_400_000).toISOString();

  const promoId = nextId('evprm');
  const campaignId = nextId('adcmp');

  const baseCampaign: AdCampaignRecord = {
    id: campaignId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    name: `Featured Event: ${opts.eventTitle}`,
    campaign_type: 'featured_event',
    placement_slot: 'featured_event_slot',
    pricing_model: 'CPM',
    bid_minor: 0,
    daily_budget_minor: totalMinor,
    total_budget_minor: totalMinor,
    spent_minor: opts.paymentMethod === 'WALLET' || opts.mpesaReceiptOverride ? totalMinor : 0,
    today_spent_minor: opts.paymentMethod === 'WALLET' || opts.mpesaReceiptOverride ? totalMinor : 0,
    today_spend_date: today,
    cpm_micro_units: 0,
    scheduled_start_at: startsAt,
    scheduled_end_at: expiresAt,
    status:
      opts.paymentMethod === 'WALLET' || opts.mpesaReceiptOverride ? 'ACTIVE' : 'PAUSED',
    target_county: opts.county,
    target_town: opts.venue || null,
    radius_km: null,
    target_lat: null,
    target_lng: null,
    target_vertical: 'Events & Planners',
    target_sku_id: null,
    target_service_id: null,
    target_event_id: opts.eventId,
    store_slug: null,
    shop_name: opts.shopName || null,
    promo_code: null,
    discount_pct: 0,
    original_price_minor: null,
    promo_price_minor: null,
    promo_badge: 'Promoted Event',
    creative_title: opts.eventTitle,
    creative_description: opts.description || `${opts.county} · ${opts.eventDate}`,
    creative_image_url: '/assets/event-backdrop.webp',
    cta_label: 'View Event',
    cta_url: null,
    priority_score: 200,
    impressions_count: 0,
    valid_clicks_count: 0,
    bot_filtered_count: 0,
    conversions_count: 0,
    attributed_revenue_minor: 0,
    last_served_at: null,
    created_by: opts.ownerUid,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (opts.paymentMethod === 'WALLET') {
    if (wallet.balance_minor < totalMinor) {
      throw new GuardError(
        400,
        'INSUFFICIENT_AD_WALLET',
        `Ad wallet balance (KES ${(wallet.balance_minor / 100).toFixed(2)}) is below the KES ${(totalMinor / 100).toFixed(2)} event promotion fee.`
      );
    }

    const jId = nextId('jrn');
    const txId = nextId('adtx');
    const newBal = wallet.balance_minor - totalMinor;
    const promo: AdPaidEventPromoRecord = {
      id: promoId,
      business_id: opts.businessId,
      branch_id: opts.branchId,
      owner_uid: opts.ownerUid,
      event_id: opts.eventId,
      event_title: opts.eventTitle,
      county: opts.county,
      event_date: opts.eventDate,
      campaign_id: campaignId,
      fee_minor: feeMinor,
      tax_minor: taxMinor,
      duration_days: durationDays,
      status: 'ACTIVE',
      payment_method: 'WALLET',
      checkout_request_id: null,
      merchant_request_id: null,
      mpesa_receipt: null,
      journal_id: jId,
      starts_at: startsAt,
      expires_at: expiresAt,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const stmts: D1Statement[] = [
      buildInsertCampaignStmt(opts.env.DB, baseCampaign, `ev_cmp_${opts.idempotencyKey}`),
      opts.env.DB.prepare(
        `UPDATE ad_wallets
         SET balance_minor = balance_minor - ?,
             total_spent_minor = total_spent_minor + ?,
             updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).bind(totalMinor, totalMinor, nowIso, wallet.id, opts.businessId),
      opts.env.DB.prepare(
        `INSERT INTO ad_wallet_transactions (
          id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, tax_minor,
          balance_after_minor, campaign_id, journal_id, reference, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'EVENT_BOOST', 'COMPLETED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        txId,
        opts.businessId,
        opts.branchId,
        wallet.id,
        totalMinor,
        taxMinor,
        newBal,
        campaignId,
        jId,
        promoId,
        `Paid consumer event promotion: ${opts.eventTitle}`,
        opts.ownerUid,
        nowIso,
        nowIso
      ),
      buildInsertEventPromoStmt(opts.env.DB, promo, opts.idempotencyKey),
    ];

    const coa = await ensureAdMarketplaceCoa(opts.env.DB, opts.businessId, nowIso);
    const jData = buildEventBoostJournalData({
      journalId: jId,
      businessId: opts.businessId,
      branchId: opts.branchId,
      legalEntityId: opts.legalEntityId,
      promoId,
      eventTitle: opts.eventTitle,
      feeMinor,
      taxMinor,
      paymentMethod: 'WALLET',
      coa,
      entryDate: today,
      createdBy: opts.ownerUid,
      createdAt: nowIso,
    });

    const postedId = jData
      ? await postAdJournalSafe(opts.env.DB, {
          businessId: opts.businessId,
          postingInput: jData.postingInput,
          idempotencyKey: `ad_evt_promo_${opts.idempotencyKey}`,
          extraStatements: stmts,
          nowIso,
        })
      : (await runBatches(opts.env.DB, stmts), null);

    // Best-effort sync consumer `events` & `erp_events` featured flag if those tables exist
    await markEventFeaturedBestEffort(opts.env.DB, opts.businessId, opts.eventId, null, nowIso);

    const updatedWallet = await getOrCreateAdWallet(opts.env.DB, opts.businessId, opts.branchId, nowIso);
    return {
      promo: { ...promo, journal_id: postedId },
      campaign: baseCampaign,
      wallet: updatedWallet,
      stk_initiated: false,
      customer_message: `Event "${opts.eventTitle}" is now Featured across ${opts.county}.`,
    };
  }

  // MPESA_STK path
  const verifiedReceipt = cleanText(opts.mpesaReceiptOverride, 64);
  if (verifiedReceipt) {
    const jId = nextId('jrn');
    const promo: AdPaidEventPromoRecord = {
      id: promoId,
      business_id: opts.businessId,
      branch_id: opts.branchId,
      owner_uid: opts.ownerUid,
      event_id: opts.eventId,
      event_title: opts.eventTitle,
      county: opts.county,
      event_date: opts.eventDate,
      campaign_id: campaignId,
      fee_minor: feeMinor,
      tax_minor: taxMinor,
      duration_days: durationDays,
      status: 'ACTIVE',
      payment_method: 'MPESA_STK',
      checkout_request_id: null,
      merchant_request_id: null,
      mpesa_receipt: verifiedReceipt,
      journal_id: jId,
      starts_at: startsAt,
      expires_at: expiresAt,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const stmts: D1Statement[] = [
      buildInsertCampaignStmt(opts.env.DB, baseCampaign, `ev_cmp_${opts.idempotencyKey}`),
      buildInsertEventPromoStmt(opts.env.DB, promo, opts.idempotencyKey),
    ];
    const coa = await ensureAdMarketplaceCoa(opts.env.DB, opts.businessId, nowIso);
    const jData = buildEventBoostJournalData({
      journalId: jId,
      businessId: opts.businessId,
      branchId: opts.branchId,
      legalEntityId: opts.legalEntityId,
      promoId,
      eventTitle: opts.eventTitle,
      feeMinor,
      taxMinor,
      paymentMethod: 'MPESA_STK',
      mpesaReceipt: verifiedReceipt,
      coa,
      entryDate: today,
      createdBy: opts.ownerUid,
      createdAt: nowIso,
    });
    const postedId = jData
      ? await postAdJournalSafe(opts.env.DB, {
          businessId: opts.businessId,
          postingInput: jData.postingInput,
          idempotencyKey: `ad_evt_promo_${opts.idempotencyKey}`,
          extraStatements: stmts,
          nowIso,
        })
      : (await runBatches(opts.env.DB, stmts), null);

    await markEventFeaturedBestEffort(
      opts.env.DB,
      opts.businessId,
      opts.eventId,
      verifiedReceipt,
      nowIso
    );

    return {
      promo: { ...promo, journal_id: postedId },
      campaign: baseCampaign,
      wallet,
      stk_initiated: false,
      customer_message: `Confirmed (${verifiedReceipt}). Event "${opts.eventTitle}" is now Featured.`,
    };
  }

  const normalizedPhone = normalizeKenyaPhone(String(opts.phone || ''));
  if (!normalizedPhone || normalizedPhone.length < 10) {
    throw new GuardError(400, 'INVALID_PHONE', 'Enter a valid Safaricom M-Pesa phone number.');
  }
  const baseUrl = new URL(opts.requestUrl).origin;
  const { storedMap, kekSecret, envFallback } = await loadPlatformStkRuntime(opts.env);
  const feeKesWhole = Math.max(1, Math.round(totalMinor / 100));
  const cbToken = generateCallbackToken();
  const cbHash = hashCallbackToken(cbToken);

  let stkRes: { checkoutRequestId: string; merchantRequestId?: string; customerMessage?: string };
  try {
    stkRes = await triggerPlatformStkPush({
      purpose: 'events',
      storedMap,
      kekSecret,
      requireExplicitKek: isStrictSecretsEnvironment(opts.env),
      envFallback,
      baseUrl,
      callbackToken: cbToken,
      phone: normalizedPhone,
      amount: feeKesWhole,
      transactionDesc: `Maze Event Boost`.slice(0, 20),
    });
  } catch (err) {
    if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
    const code = (err as { code?: string })?.code || 'MPESA_STK_FAILED';
    const status = (err as { status?: number })?.status || 502;
    throw new GuardError(status, code, err instanceof Error ? err.message : 'M-Pesa STK push failed.');
  }

  const promo: AdPaidEventPromoRecord = {
    id: promoId,
    business_id: opts.businessId,
    branch_id: opts.branchId,
    owner_uid: opts.ownerUid,
    event_id: opts.eventId,
    event_title: opts.eventTitle,
    county: opts.county,
    event_date: opts.eventDate,
    campaign_id: campaignId,
    fee_minor: feeMinor,
    tax_minor: taxMinor,
    duration_days: durationDays,
    status: 'PENDING_PAYMENT',
    payment_method: 'MPESA_STK',
    checkout_request_id: stkRes.checkoutRequestId,
    merchant_request_id: stkRes.merchantRequestId || null,
    mpesa_receipt: null,
    journal_id: null,
    callback_token_hash: cbHash,
    starts_at: startsAt,
    expires_at: expiresAt,
    created_at: nowIso,
    updated_at: nowIso,
  };

  await runBatches(opts.env.DB, [
    buildInsertCampaignStmt(opts.env.DB, baseCampaign, `ev_cmp_${opts.idempotencyKey}`),
    buildInsertEventPromoStmt(opts.env.DB, promo, opts.idempotencyKey),
  ]);

  return {
    promo: omitCallbackTokenHash(promo),
    campaign: baseCampaign,
    wallet,
    stk_initiated: true,
    customer_message: stkRes.customerMessage || 'Check your phone to enter your M-Pesa PIN.',
  };
}

export async function confirmPaidEventPromoStk(opts: {
  env: Env;
  businessId?: string;
  promoId?: string;
  checkoutRequestId?: string;
  mpesaReceipt?: string | null;
  resultCode?: number;
  actorUid: string;
  requireDarajaQuery?: boolean;
  isCallback?: boolean;
  providedCallbackToken?: string | null;
  callbackAmountProvided?: boolean;
  callbackAmount?: number | null;
}): Promise<{ promo: AdPaidEventPromoRecord; activated_now: boolean }> {
  const row = opts.promoId && opts.businessId
    ? await opts.env.DB.prepare(
        'SELECT * FROM ad_paid_event_promos WHERE id = ? AND business_id = ? LIMIT 1'
      )
        .bind(opts.promoId, opts.businessId)
        .first<AdPaidEventPromoRecord>()
    : opts.checkoutRequestId
      ? await opts.env.DB.prepare(
          'SELECT * FROM ad_paid_event_promos WHERE checkout_request_id = ? LIMIT 1'
        )
          .bind(opts.checkoutRequestId)
          .first<AdPaidEventPromoRecord>()
      : null;

  if (!row) {
    throw new GuardError(404, 'EVENT_PROMO_NOT_FOUND', 'Paid event promotion order not found.');
  }
  const publicRow = omitCallbackTokenHash(row);
  if (row.status !== 'PENDING_PAYMENT') {
    return { promo: publicRow, activated_now: false };
  }

  if (opts.isCallback) {
    if (
      row.callback_token_hash &&
      !verifyCallbackToken(opts.providedCallbackToken, row.callback_token_hash)
    ) {
      return { promo: publicRow, activated_now: false };
    }
    const expectedKes = Math.max(1, Math.round((Number(row.fee_minor || 0) + Number(row.tax_minor || 0)) / 100));
    if (
      !doesStkCallbackAmountMatch(
        {
          amountProvided: Boolean(opts.callbackAmountProvided),
          amount: opts.callbackAmount ?? null,
        },
        expectedKes
      )
    ) {
      return { promo: publicRow, activated_now: false };
    }
  }

  const mustQueryDaraja = Boolean(opts.requireDarajaQuery || opts.isCallback);
  let effectiveCode: number | undefined = mustQueryDaraja ? undefined : opts.resultCode;
  let effectiveReceipt = cleanText(opts.mpesaReceipt, 64);

  if (mustQueryDaraja || (effectiveCode === undefined && !effectiveReceipt)) {
    if (!row.checkout_request_id) {
      return { promo: publicRow, activated_now: false };
    }
    const { storedMap, kekSecret, envFallback } = await loadPlatformStkRuntime(opts.env);
    const st = await queryPlatformStkStatus({
      purpose: 'events',
      storedMap,
      kekSecret,
      requireExplicitKek: isStrictSecretsEnvironment(opts.env),
      envFallback,
      checkoutRequestId: row.checkout_request_id,
    }).catch((err) => {
      if (isSecuritySecretError(err) || isEnvironmentConfigError(err)) throw err;
      return null;
    });
    if (!st || st.pending || st.resultCode === undefined) {
      return { promo: publicRow, activated_now: false };
    }
    effectiveCode = Number(st.resultCode);
    if (effectiveCode === 0 && !effectiveReceipt) {
      effectiveReceipt = row.checkout_request_id;
    }
  }

  const nowIso = new Date().toISOString();
  if (effectiveCode !== undefined && effectiveCode !== 0) {
    await opts.env.DB.prepare(
      `UPDATE ad_paid_event_promos SET status = 'FAILED', updated_at = ? WHERE id = ? AND status = 'PENDING_PAYMENT'`
    )
      .bind(nowIso, row.id)
      .run();
    const failedRow = await opts.env.DB.prepare(
      'SELECT * FROM ad_paid_event_promos WHERE id = ? LIMIT 1'
    )
      .bind(row.id)
      .first<AdPaidEventPromoRecord>();
    return { promo: omitCallbackTokenHash(failedRow || row), activated_now: false };
  }

  if (effectiveCode !== 0 && (!effectiveReceipt || mustQueryDaraja)) {
    return { promo: publicRow, activated_now: false };
  }

  const receipt = effectiveReceipt || row.checkout_request_id || row.id;
  const jId = nextId('jrn');
  const totalMinor = row.fee_minor + row.tax_minor;

  // Claim PENDING_PAYMENT -> ACTIVE atomically BEFORE updating campaigns/GL/featured event
  const claimRes = (await opts.env.DB.prepare(
    `UPDATE ad_paid_event_promos
     SET status = 'ACTIVE', mpesa_receipt = ?, journal_id = ?, updated_at = ?
     WHERE id = ? AND business_id = ? AND status = 'PENDING_PAYMENT'`
  )
    .bind(receipt, jId, nowIso, row.id, row.business_id)
    .run()) as { meta?: { changes?: number } } | undefined;

  if (Number(claimRes?.meta?.changes ?? 0) !== 1) {
    const cur = await opts.env.DB.prepare(
      'SELECT * FROM ad_paid_event_promos WHERE id = ? LIMIT 1'
    )
      .bind(row.id)
      .first<AdPaidEventPromoRecord>();
    return { promo: omitCallbackTokenHash(cur || row), activated_now: false };
  }

  const stmts: D1Statement[] = [];
  if (row.campaign_id) {
    stmts.push(
      opts.env.DB.prepare(
        `UPDATE ad_campaigns
         SET status = 'ACTIVE', spent_minor = ?, today_spent_minor = ?, updated_at = ?
         WHERE id = ? AND business_id = ?`
      ).bind(totalMinor, totalMinor, nowIso, row.campaign_id, row.business_id)
    );
  }

  const coa = await ensureAdMarketplaceCoa(opts.env.DB, row.business_id, nowIso);
  const jData = buildEventBoostJournalData({
    journalId: jId,
    businessId: row.business_id,
    branchId: row.branch_id,
    promoId: row.id,
    eventTitle: row.event_title,
    feeMinor: row.fee_minor,
    taxMinor: row.tax_minor,
    paymentMethod: 'MPESA_STK',
    mpesaReceipt: receipt,
    coa,
    entryDate: nowIso.slice(0, 10),
    createdBy: opts.actorUid,
    createdAt: nowIso,
  });

  if (jData) {
    await postAdJournalSafe(opts.env.DB, {
      businessId: row.business_id,
      postingInput: jData.postingInput,
      idempotencyKey: `ad_evt_promo_confirm_${row.id}`,
      extraStatements: stmts,
      nowIso,
    });
  } else if (stmts.length > 0) {
    await runBatches(opts.env.DB, stmts);
  }

  await markEventFeaturedBestEffort(opts.env.DB, row.business_id, row.event_id, receipt, nowIso);

  const updated = await opts.env.DB.prepare(
    'SELECT * FROM ad_paid_event_promos WHERE id = ? LIMIT 1'
  )
    .bind(row.id)
    .first<AdPaidEventPromoRecord>();
  return { promo: omitCallbackTokenHash(updated || row), activated_now: true };
}

async function markEventFeaturedBestEffort(
  db: Env['DB'],
  businessId: string,
  eventId: string,
  receipt: string | null,
  nowIso: string
): Promise<void> {
  await db
    .prepare(
      'UPDATE events SET is_featured = 1, mpesa_receipt = COALESCE(?, mpesa_receipt), updated = ? WHERE id = ? AND owner_uid = ?'
    )
    .bind(receipt, nowIso, eventId, businessId)
    .run()
    .catch(() => undefined);

  await db
    .prepare(
      'UPDATE erp_events SET consumer_featured = 1, consumer_published = 1, updated_at = ? WHERE business_id = ? AND (id = ? OR consumer_event_id = ?)'
    )
    .bind(nowIso, businessId, eventId, eventId)
    .run()
    .catch(() => undefined);
}

export function buildInsertCampaignStmt(
  db: Env['DB'],
  c: AdCampaignRecord,
  idempotencyKey: string | null
): D1Statement {
  const stamp = isPublishedStatus(c.status) ? publishStamp(c.created_at) : null;
  return db
    .prepare(
      `INSERT INTO ad_campaigns (
        id, business_id, branch_id, name, campaign_type, placement_slot, pricing_model,
        bid_minor, daily_budget_minor, total_budget_minor, spent_minor, today_spent_minor,
        today_spend_date, cpm_micro_units, scheduled_start_at, scheduled_end_at, status,
        target_county, target_town, radius_km, target_lat, target_lng, target_vertical,
        target_sku_id, target_service_id, target_event_id, store_slug, shop_name,
        promo_code, discount_pct, original_price_minor, promo_price_minor, promo_badge,
        creative_title, creative_description, creative_image_url, creative_media_type, creative_video_url, cta_label, cta_url,
        priority_score, impressions_count, valid_clicks_count, bot_filtered_count,
        conversions_count, attributed_revenue_minor, last_served_at, idempotency_key,
        created_by, created_at, updated_at, published_at, standard_edit_deadline
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      c.id,
      c.business_id,
      c.branch_id,
      c.name,
      c.campaign_type,
      c.placement_slot,
      c.pricing_model,
      c.bid_minor,
      c.daily_budget_minor,
      c.total_budget_minor,
      c.spent_minor,
      c.today_spent_minor,
      c.today_spend_date || null,
      c.cpm_micro_units,
      c.scheduled_start_at,
      c.scheduled_end_at || null,
      c.status,
      c.target_county || null,
      c.target_town || null,
      c.radius_km ?? null,
      c.target_lat ?? null,
      c.target_lng ?? null,
      c.target_vertical || null,
      c.target_sku_id || null,
      c.target_service_id || null,
      c.target_event_id || null,
      c.store_slug || null,
      c.shop_name || null,
      c.promo_code || null,
      c.discount_pct || 0,
      c.original_price_minor ?? null,
      c.promo_price_minor ?? null,
      c.promo_badge || null,
      c.creative_title,
      c.creative_description || null,
      c.creative_image_url || null,
      c.creative_media_type || 'image',
      c.creative_video_url || null,
      c.cta_label || null,
      c.cta_url || null,
      c.priority_score,
      c.impressions_count,
      c.valid_clicks_count,
      c.bot_filtered_count,
      c.conversions_count,
      c.attributed_revenue_minor,
      c.last_served_at || null,
      idempotencyKey,
      c.created_by || null,
      c.created_at,
      c.updated_at,
      stamp?.published_at ?? null,
      stamp?.standard_edit_deadline ?? null
    );
}

function buildInsertEventPromoStmt(
  db: Env['DB'],
  p: AdPaidEventPromoRecord,
  idempotencyKey: string
): D1Statement {
  return db
    .prepare(
      `INSERT INTO ad_paid_event_promos (
        id, business_id, branch_id, owner_uid, event_id, event_title, county, event_date,
        campaign_id, fee_minor, tax_minor, duration_days, status, payment_method,
        checkout_request_id, merchant_request_id, mpesa_receipt, journal_id,
        starts_at, expires_at, idempotency_key, created_at, updated_at, callback_token_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      p.id,
      p.business_id,
      p.branch_id,
      p.owner_uid,
      p.event_id,
      p.event_title,
      p.county,
      p.event_date,
      p.campaign_id || null,
      p.fee_minor,
      p.tax_minor,
      p.duration_days,
      p.status,
      p.payment_method,
      p.checkout_request_id || null,
      p.merchant_request_id || null,
      p.mpesa_receipt || null,
      p.journal_id || null,
      p.starts_at || null,
      p.expires_at || null,
      idempotencyKey,
      p.created_at,
      p.updated_at,
      p.callback_token_hash || null
    );
}

export function normalizeCampaignType(raw: unknown): AdCampaignType {
  const clean = String(raw || '').trim() as AdCampaignType;
  const allowed: ReadonlySet<AdCampaignType> = new Set([
    'sponsored_product',
    'service',
    'vendor_profile',
    'featured_store',
    'featured_event',
    'banner',
    'geo_promotion',
    'discount_campaign',
  ]);
  if (!allowed.has(clean)) {
    throw new GuardError(400, 'INVALID_CAMPAIGN_TYPE', 'Unsupported campaign_type.');
  }
  return clean;
}

export function normalizePricingModel(raw: unknown): AdPricingModel {
  const clean = String(raw || 'CPC').trim().toUpperCase() as AdPricingModel;
  if (clean !== 'CPC' && clean !== 'CPM' && clean !== 'CPA') {
    throw new GuardError(400, 'INVALID_PRICING_MODEL', 'pricing_model must be CPC, CPM, or CPA.');
  }
  return clean;
}

export function normalizePlacementSlot(raw: unknown, type: AdCampaignType): AdPlacementSlot {
  const clean = String(raw || '').trim() as AdPlacementSlot;
  const allowed: ReadonlySet<AdPlacementSlot> = new Set([
    'hero_banner',
    'featured_store_row',
    'sponsored_product_slot',
    'featured_event_slot',
    'geo_spotlight',
  ]);
  return allowed.has(clean) ? clean : defaultPlacementSlotForCampaignType(type);
}
