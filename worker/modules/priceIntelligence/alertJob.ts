import {
  evaluatePriceAlerts,
  kesToMinor,
  resolveEffectivePriceIntelligenceConfig,
  scoreMarketOffer,
} from '../../../src/shared/priceIntelligence/engine.ts';
import type {
  PriceAlertDeliveryRecord,
  PriceAlertRecord,
  PriceIntelligenceRuleRecord,
  RawMarketOfferInput,
  ScoredMarketOffer,
} from '../../../src/shared/priceIntelligence/types.ts';
import type { JobRecord } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import { cleanText, nextId, type D1Statement } from '../_shared/operationsCommon.ts';

interface RawAlertRow {
  id: string;
  business_id: string;
  branch_id: string;
  owner_uid: string;
  canonical_id: string;
  product_name_snapshot: string;
  alert_type: PriceAlertRecord['alert_type'];
  target_price_minor: number | null;
  min_drop_bps: number | null;
  county: string | null;
  town: string | null;
  channel: PriceAlertRecord['channel'];
  recipient_contact: string | null;
  status: PriceAlertRecord['status'];
  baseline_price_minor: number | null;
  last_notified_price_minor: number | null;
  last_triggered_at: string | null;
  created_at: string;
  updated_at: string;
}

interface NetworkListingRow {
  id: string;
  business_id: string;
  branch_id: string;
  canonical_id: string;
  listing_type: RawMarketOfferInput['listing_type'];
  seller_description: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  price_minor: number;
  promo_price_minor: number | null;
  platform_controlled_stock: number;
  reported_available_qty: number | null;
  external_offer_url: string | null;
  is_sponsored: number | null;
  last_price_verified_at: string | null;
  updated_at: string;
  standard_name?: string | null;
  brand?: string | null;
  unit_of_measure?: string | null;
  category?: string | null;
}

interface VendorListingRow {
  id: string;
  vendor_uid: string;
  shop_name: string;
  county: string | null;
  town: string | null;
  product: string;
  brand: string | null;
  category: string | null;
  unit: string | null;
  price: number;
  units_remaining: number;
  updated: string;
  listing_type: string | null;
  canonical_id: string | null;
  canonical_key: string | null;
  affiliate_url: string | null;
  platform_controlled_stock: number | null;
  is_sponsored: number | null;
  last_price_verified_at: string | null;
}

function mapAlertRow(r: RawAlertRow): PriceAlertRecord {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id || 'main',
    owner_uid: r.owner_uid,
    canonical_id: r.canonical_id,
    product_name_snapshot: r.product_name_snapshot,
    alert_type: r.alert_type,
    target_price_minor: r.target_price_minor === null ? null : Math.trunc(Number(r.target_price_minor)),
    min_drop_bps: r.min_drop_bps === null ? null : Math.trunc(Number(r.min_drop_bps)),
    county: r.county,
    town: r.town,
    channel: r.channel,
    recipient_contact: r.recipient_contact,
    status: r.status,
    baseline_price_minor:
      r.baseline_price_minor === null ? null : Math.trunc(Number(r.baseline_price_minor)),
    last_notified_price_minor:
      r.last_notified_price_minor === null
        ? null
        : Math.trunc(Number(r.last_notified_price_minor)),
    last_triggered_at: r.last_triggered_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export async function loadActivePriceIntelligenceRules(
  db: Env['DB'],
  businessId = '*'
): Promise<PriceIntelligenceRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, notes
       FROM price_intelligence_rules
       WHERE active = 1 AND business_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 100`
    )
    .bind(businessId)
    .all<PriceIntelligenceRuleRecord>()
    .catch(() => ({ results: [] as PriceIntelligenceRuleRecord[] }));
  return res.results || [];
}

export async function loadScoredOffersForCanonicals(
  db: Env['DB'],
  canonicalIds: readonly string[],
  asOfIso: string
): Promise<ScoredMarketOffer[]> {
  const cleanIds = Array.from(new Set(canonicalIds.map((c) => c.trim()).filter(Boolean))).slice(
    0,
    40
  );
  if (cleanIds.length === 0) return [];

  const placeholders = cleanIds.map(() => '?').join(', ');
  const [rulesRows, netRes, vendorRes] = await Promise.all([
    loadActivePriceIntelligenceRules(db, '*'),
    db
      .prepare(
        `SELECT l.id, l.business_id, l.branch_id, l.canonical_id, l.listing_type,
                l.seller_description, l.shop_name, l.county, l.town,
                l.price_minor, l.promo_price_minor, l.platform_controlled_stock,
                l.reported_available_qty, l.external_offer_url,
                COALESCE(l.is_sponsored, 0) AS is_sponsored,
                l.last_price_verified_at, l.updated_at,
                c.standard_name, c.brand, c.unit_of_measure, c.category
         FROM commerce_network_listings l
         LEFT JOIN canonical_catalog c ON c.id = l.canonical_id
         WHERE l.status = 'ACTIVE' AND l.canonical_id IN (${placeholders})
         ORDER BY l.price_minor ASC
         LIMIT 150`
      )
      .bind(...cleanIds)
      .all<NetworkListingRow>()
      .catch(() => ({ results: [] as NetworkListingRow[] })),
    db
      .prepare(
        `SELECT id, vendor_uid, shop_name, county, town, product, brand, category, unit,
                price, units_remaining, updated,
                COALESCE(listing_type, 'direct_vendor') AS listing_type,
                canonical_id, canonical_key, affiliate_url,
                COALESCE(platform_controlled_stock, 1) AS platform_controlled_stock,
                COALESCE(is_sponsored, 0) AS is_sponsored,
                last_price_verified_at
         FROM vendor_listings
         WHERE canonical_id IN (${placeholders}) OR canonical_key IN (${placeholders})
         ORDER BY price ASC
         LIMIT 150`
      )
      .bind(...cleanIds, ...cleanIds)
      .all<VendorListingRow>()
      .catch(() => ({ results: [] as VendorListingRow[] })),
  ]);

  const config = resolveEffectivePriceIntelligenceConfig(rulesRows, {
    as_of_date: asOfIso.slice(0, 10),
  });

  const rawOffers: RawMarketOfferInput[] = [];
  for (const r of netRes.results || []) {
    rawOffers.push({
      id: r.id,
      canonical_id: r.canonical_id,
      product_name: r.standard_name || r.seller_description,
      brand: r.brand || null,
      unit: r.unit_of_measure || 'unit',
      category: r.category || null,
      business_id: r.business_id,
      branch_id: r.branch_id || 'main',
      shop_name: r.shop_name,
      county: r.county,
      town: r.town,
      listing_type: r.listing_type || 'direct_vendor',
      price_minor: Math.max(0, Math.trunc(Number(r.price_minor || 0))),
      promo_price_minor:
        r.promo_price_minor !== null && r.promo_price_minor !== undefined
          ? Math.max(0, Math.trunc(Number(r.promo_price_minor)))
          : null,
      reported_available_qty:
        r.reported_available_qty !== null && r.reported_available_qty !== undefined
          ? Number(r.reported_available_qty)
          : null,
      platform_controlled_stock: Boolean(r.platform_controlled_stock),
      last_updated_at: r.last_price_verified_at || r.updated_at,
      is_sponsored: Boolean(r.is_sponsored),
      external_offer_url: r.external_offer_url,
    });
  }

  for (const v of vendorRes.results || []) {
    const canonId = v.canonical_id || v.canonical_key || '';
    if (!canonId) continue;
    rawOffers.push({
      id: v.id,
      canonical_id: canonId,
      product_name: v.product,
      brand: v.brand,
      unit: v.unit || 'unit',
      category: v.category,
      business_id: v.vendor_uid,
      branch_id: 'main',
      shop_name: v.shop_name,
      county: v.county,
      town: v.town,
      listing_type:
        v.listing_type === 'partner' || v.listing_type === 'affiliate'
          ? v.listing_type
          : 'direct_vendor',
      price_minor: kesToMinor(Number(v.price || 0)),
      promo_price_minor: null,
      reported_available_qty: Number(v.units_remaining ?? 0),
      platform_controlled_stock: v.platform_controlled_stock !== 0,
      last_updated_at: v.last_price_verified_at || v.updated,
      is_sponsored: Boolean(v.is_sponsored),
      external_offer_url: v.affiliate_url,
    });
  }

  return rawOffers.map((raw) => scoreMarketOffer(raw, config, asOfIso));
}

export async function dispatchSingleAlertTrigger(
  env: Env,
  opts: {
    alert: PriceAlertRecord;
    offer: ScoredMarketOffer;
    previous_price_minor: number | null;
    message: string;
    idempotency_key: string;
    job_id?: string | null;
    nowIso?: string;
  }
): Promise<{
  delivery: PriceAlertDeliveryRecord;
  deduplicated: boolean;
  child_notification_job_id: string | null;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const deliveryId = nextId('aldel');

  const insertRes = await env.DB.prepare(
    `INSERT OR IGNORE INTO price_alert_deliveries (
      id, alert_id, business_id, branch_id, owner_uid, canonical_id, listing_id,
      shop_name, county, town, triggered_price_minor, previous_price_minor,
      freshness_score_bps, freshness_tier, job_id, channel, delivery_status,
      message, read_at, idempotency_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DELIVERED', ?, NULL, ?, ?)`
  )
    .bind(
      deliveryId,
      opts.alert.id,
      opts.alert.business_id || '__consumer__',
      opts.alert.branch_id || 'main',
      opts.alert.owner_uid,
      opts.alert.canonical_id,
      opts.offer.id,
      opts.offer.shop_name,
      opts.offer.county,
      opts.offer.town,
      opts.offer.effective_price_minor,
      opts.previous_price_minor,
      opts.offer.freshness.score_bps,
      opts.offer.freshness.tier,
      opts.job_id || null,
      opts.alert.channel,
      opts.message,
      opts.idempotency_key,
      nowIso
    )
    .run();

  const inserted = Number(insertRes.meta?.changes ?? 0) > 0;
  const existing = await env.DB.prepare(
    `SELECT * FROM price_alert_deliveries
     WHERE alert_id = ? AND idempotency_key = ?
     LIMIT 1`
  )
    .bind(opts.alert.id, opts.idempotency_key)
    .first<PriceAlertDeliveryRecord>();

  if (inserted) {
    await env.DB.prepare(
      `UPDATE price_alerts
       SET last_notified_price_minor = ?,
           last_triggered_at = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(opts.offer.effective_price_minor, nowIso, nowIso, opts.alert.id)
      .run();
  }

  let childJobId: string | null = null;
  if (inserted && opts.alert.recipient_contact) {
    const bus = new D1JobBus(env.DB);
    if (opts.alert.channel === 'email') {
      const enq = await bus.enqueue({
        business_id: opts.alert.business_id || '__consumer__',
        branch_id: opts.alert.branch_id || 'main',
        type: 'notify_email',
        payload: {
          to: opts.alert.recipient_contact,
          subject: `Maze Price Alert: ${opts.alert.product_name_snapshot}`,
          body: opts.message,
          alert_id: opts.alert.id,
        },
        idempotency_key: `email_${opts.idempotency_key}`,
        run_at: nowIso,
      });
      childJobId = enq.job.id;
    } else if (opts.alert.channel === 'sms') {
      const enq = await bus.enqueue({
        business_id: opts.alert.business_id || '__consumer__',
        branch_id: opts.alert.branch_id || 'main',
        type: 'notify_sms',
        payload: {
          phone: opts.alert.recipient_contact,
          template: 'price_alert',
          message: opts.message,
          alert_id: opts.alert.id,
        },
        idempotency_key: `sms_${opts.idempotency_key}`,
        run_at: nowIso,
      });
      childJobId = enq.job.id;
    }
  }

  return {
    delivery: existing || {
      id: deliveryId,
      alert_id: opts.alert.id,
      business_id: opts.alert.business_id || '__consumer__',
      branch_id: opts.alert.branch_id || 'main',
      owner_uid: opts.alert.owner_uid,
      canonical_id: opts.alert.canonical_id,
      listing_id: opts.offer.id,
      shop_name: opts.offer.shop_name,
      county: opts.offer.county,
      town: opts.offer.town,
      triggered_price_minor: opts.offer.effective_price_minor,
      previous_price_minor: opts.previous_price_minor,
      freshness_score_bps: opts.offer.freshness.score_bps,
      freshness_tier: opts.offer.freshness.tier,
      job_id: opts.job_id || null,
      channel: opts.alert.channel,
      delivery_status: 'DELIVERED',
      message: opts.message,
      read_at: null,
      idempotency_key: opts.idempotency_key,
      created_at: nowIso,
    },
    deduplicated: !inserted,
    child_notification_job_id: childJobId,
  };
}

export async function runPriceAlertEvaluation(
  env: Env,
  opts: {
    canonicalId?: string | null;
    ownerUid?: string | null;
    alertId?: string | null;
    dispatchMode?: 'enqueue_jobs' | 'inline';
    nowIso?: string;
    limit?: number;
  } = {}
): Promise<{
  evaluated_alerts: number;
  triggered_count: number;
  dispatched_jobs: number;
  delivered_inline: number;
  triggers: Array<{
    alert_id: string;
    canonical_id: string;
    shop_name: string;
    triggered_price_minor: number;
    dispatch_job_id: string | null;
    delivery_id: string | null;
  }>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const limit = Math.max(1, Math.min(100, Math.trunc(Number(opts.limit || 50))));

  const clauses = ["status = 'ACTIVE'"];
  const binds: unknown[] = [];
  if (opts.canonicalId) {
    clauses.push('canonical_id = ?');
    binds.push(opts.canonicalId);
  }
  if (opts.ownerUid) {
    clauses.push('owner_uid = ?');
    binds.push(opts.ownerUid);
  }
  if (opts.alertId) {
    clauses.push('id = ?');
    binds.push(opts.alertId);
  }
  binds.push(limit);

  const alertRes = await env.DB.prepare(
    `SELECT * FROM price_alerts
     WHERE ${clauses.join(' AND ')}
     ORDER BY updated_at DESC
     LIMIT ?`
  )
    .bind(...binds)
    .all<RawAlertRow>()
    .catch(() => ({ results: [] as RawAlertRow[] }));

  const alerts = (alertRes.results || []).map(mapAlertRow);
  if (alerts.length === 0) {
    return {
      evaluated_alerts: 0,
      triggered_count: 0,
      dispatched_jobs: 0,
      delivered_inline: 0,
      triggers: [],
    };
  }

  const canonicalIds = alerts.map((a) => a.canonical_id);
  const [rulesRows, offers] = await Promise.all([
    loadActivePriceIntelligenceRules(env.DB, '*'),
    loadScoredOffersForCanonicals(env.DB, canonicalIds, nowIso),
  ]);

  const config = resolveEffectivePriceIntelligenceConfig(rulesRows, {
    as_of_date: nowIso.slice(0, 10),
  });

  const triggers = evaluatePriceAlerts({
    alerts,
    offers,
    config,
    now_iso: nowIso,
  });

  const mode = opts.dispatchMode || 'enqueue_jobs';
  const bus = new D1JobBus(env.DB);
  let dispatchedJobs = 0;
  let deliveredInline = 0;
  const outTriggers: Array<{
    alert_id: string;
    canonical_id: string;
    shop_name: string;
    triggered_price_minor: number;
    dispatch_job_id: string | null;
    delivery_id: string | null;
  }> = [];

  if (mode === 'enqueue_jobs') {
    // D1JobBus.enqueueBatch is capped at 50 inputs; chunk here so the 100-alert
    // evaluation limit cannot silently truncate dispatch jobs.
    const enqueueResults = [];
    for (let offset = 0; offset < triggers.length; offset += 50) {
      const chunk = triggers.slice(offset, offset + 50);
      const results = await bus.enqueueBatch(
        chunk.map((t) => ({
          business_id: t.alert.business_id || '__consumer__',
          branch_id: t.alert.branch_id || 'main',
          type: 'price_alert_dispatch' as const,
          payload: {
            alert: t.alert,
            offer: t.matching_offer,
            previous_price_minor: t.previous_price_minor,
            message: t.delivery_message,
            delivery_idempotency_key: t.idempotency_key,
          },
          idempotency_key: `pad_${t.idempotency_key}`,
          run_at: nowIso,
        }))
      );
      enqueueResults.push(...results);
    }

    for (let i = 0; i < triggers.length; i += 1) {
      const t = triggers[i];
      const enq = enqueueResults[i];
      if (!enq) throw new Error('Price alert dispatch batch returned an incomplete result set.');
      if (!enq.deduplicated) dispatchedJobs += 1;
      outTriggers.push({
        alert_id: t.alert.id,
        canonical_id: t.alert.canonical_id,
        shop_name: t.matching_offer.shop_name,
        triggered_price_minor: t.matching_offer.effective_price_minor,
        dispatch_job_id: enq.job.id,
        delivery_id: null,
      });
    }
  } else {
    // Inline delivery has external notification side effects and intentionally
    // remains per-trigger so each delivery retains its own failure isolation.
    for (const t of triggers) {
      const del = await dispatchSingleAlertTrigger(env, {
        alert: t.alert,
        offer: t.matching_offer,
        previous_price_minor: t.previous_price_minor,
        message: t.delivery_message,
        idempotency_key: t.idempotency_key,
        job_id: null,
        nowIso,
      });
      if (!del.deduplicated) deliveredInline += 1;
      outTriggers.push({
        alert_id: t.alert.id,
        canonical_id: t.alert.canonical_id,
        shop_name: t.matching_offer.shop_name,
        triggered_price_minor: t.matching_offer.effective_price_minor,
        dispatch_job_id: null,
        delivery_id: del.delivery.id,
      });
    }
  }

  return {
    evaluated_alerts: alerts.length,
    triggered_count: triggers.length,
    dispatched_jobs: dispatchedJobs,
    delivered_inline: deliveredInline,
    triggers: outTriggers,
  };
}

export async function processPriceAlertEvalJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<{ output: Record<string, unknown> }> {
  const canonicalId = cleanText(payload.canonical_id, 96);
  const ownerUid = cleanText(payload.owner_uid, 96);
  const alertId = cleanText(payload.alert_id, 96);
  const dispatchInline = Boolean(payload.dispatch_inline);

  const res = await runPriceAlertEvaluation(env, {
    canonicalId,
    ownerUid,
    alertId,
    dispatchMode: dispatchInline ? 'inline' : 'enqueue_jobs',
    nowIso,
  });

  return {
    output: {
      handler: 'price_alert_eval',
      business_id: job.business_id,
      canonical_id: canonicalId,
      evaluated_alerts: res.evaluated_alerts,
      triggered_count: res.triggered_count,
      dispatched_jobs: res.dispatched_jobs,
      delivered_inline: res.delivered_inline,
      processed_at: nowIso,
    },
  };
}

export async function processPriceAlertDispatchJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<{ output: Record<string, unknown> }> {
  const alert = payload.alert as PriceAlertRecord | undefined;
  const offer = payload.offer as ScoredMarketOffer | undefined;
  const message = cleanText(payload.message, 400);
  const idemKey = cleanText(payload.delivery_idempotency_key, 128) || job.idempotency_key;
  const prevMinor =
    payload.previous_price_minor !== null && payload.previous_price_minor !== undefined
      ? Math.trunc(Number(payload.previous_price_minor))
      : null;

  if (!alert?.id || !offer?.id || !message) {
    throw new Error('price_alert_dispatch requires payload.alert, payload.offer, and payload.message');
  }

  const res = await dispatchSingleAlertTrigger(env, {
    alert,
    offer,
    previous_price_minor: prevMinor,
    message,
    idempotency_key: idemKey,
    job_id: job.id,
    nowIso,
  });

  return {
    output: {
      handler: 'price_alert_dispatch',
      alert_id: alert.id,
      delivery_id: res.delivery.id,
      deduplicated: res.deduplicated,
      channel: alert.channel,
      child_notification_job_id: res.child_notification_job_id,
      processed_at: nowIso,
    },
  };
}

export async function enqueuePeriodicPriceAlertEvalJobs(
  db: Env['DB'],
  nowIso: string
): Promise<D1Statement[]> {
  const activeAlertRow = await db
    .prepare("SELECT 1 AS active_flag FROM price_alerts WHERE status = 'ACTIVE' LIMIT 1")
    .first<{ active_flag: number }>()
    .catch(() => null);

  if (!activeAlertRow) {
    return [];
  }

  const hourBucket = nowIso.slice(0, 13);
  const idemKey = `price_alert_sweep:${hourBucket}`;
  const existingSweepRow = await db
    .prepare(
      `SELECT 1 AS exists_flag
       FROM jobs
       WHERE business_id = '__consumer__'
         AND type = 'price_alert_eval'
         AND idempotency_key = ?
       LIMIT 1`
    )
    .bind(idemKey)
    .first<{ exists_flag: number }>()
    .catch(() => null);

  if (existingSweepRow) {
    return [];
  }

  const jobId = `job_palert_${hourBucket.replace(/[^0-9]/g, '')}`.slice(0, 64);

  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO jobs (
          id, business_id, branch_id, type, payload, status, attempts, max_attempts,
          next_run_at, idempotency_key, last_error, created_at, updated_at
        ) VALUES (?, '__consumer__', 'main', 'price_alert_eval', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
      )
      .bind(
        jobId,
        JSON.stringify({ sweep_bucket: hourBucket }),
        nowIso,
        idemKey,
        nowIso,
        nowIso
      ),
  ];
}
