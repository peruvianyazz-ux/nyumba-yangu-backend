import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Layers,
  PackageCheck,
  Percent,
  Plus,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  Tag,
  Truck,
  BarChart3,
} from 'lucide-react';
import {
  createCommerceOrder,
  createCommerceReturnOrExchange,
  fulfillCommerceOrder,
  getConsumerPricesPreview,
  getPublishSwitch,
  listCommerceCustomers,
  listCommerceOrders,
  listCommerceReturns,
  listCoupons,
  listCustomerPrices,
  listPriceLevels,
  listPromotions,
  listReturnReasonCodes,
  listSalesReps,
  listSkuPrices,
  listTerritories,
  quoteCommercePrice,
  togglePromotion,
  updateCustomerCommercialProfile,
  updatePublishSwitch,
  upsertCoupon,
  upsertCustomerPrice,
  upsertPriceLevel,
  upsertPromotion,
  upsertSkuPriceTier,
  type CommerceCustomerRow,
} from '../../lib/commerceApi.ts';
import { enrollLoyaltyCustomer } from '../../lib/crmSalesApi.ts';
import type {
  CommerceOrderChannel,
  CommerceOrderRecord,
  CommerceQuoteSummary,
  CommerceReturnExchangeRecord,
  CouponDiscountType,
  CouponRecord,
  CustomerSpecificPriceRecord,
  PriceLevelChannel,
  PriceLevelRecord,
  PricePublishSettingsRecord,
  PromotionRecord,
  PromotionScopeType,
  PromotionType,
  ReturnReasonCodeRecord,
  SalesRepRecord,
  SalesTerritoryRecord,
  SkuPriceTierRecord,
} from '../../shared/commerce/types.ts';
import type { VendorSku } from '../../shared/types.ts';
import { CommerceReportsPanel } from './CommerceReportsPanel.tsx';
import { CommerceVanRepsPanel } from './CommerceVanRepsPanel.tsx';

interface CommerceEngineConsoleProps {
  sessionToken: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type CommerceSubTab = 'pricing' | 'orders' | 'promos' | 'returns' | 'van_reps' | 'reports';

function fmtKes(minor: number | null | undefined): string {
  const v = Math.trunc(Number(minor || 0)) / 100;
  return `KES ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const CommerceEngineConsole: React.FC<CommerceEngineConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<CommerceSubTab>('pricing');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Core state
  const [publishSetting, setPublishSetting] = useState<PricePublishSettingsRecord | null>(null);
  const [consumerPreview, setConsumerPreview] = useState<
    Array<{
      sku_id: string;
      sku_code: string;
      name: string;
      category: string;
      base_sell_price_minor: number;
      units_remaining: number;
      visible: boolean;
      regular_price_minor?: number;
      promo_price_minor?: number | null;
      published_price_minor: number;
      wholesale_tiers: Array<{ min_qty: number; unit_price_minor: number }>;
    }>
  >([]);
  const [priceLevels, setPriceLevels] = useState<PriceLevelRecord[]>([]);
  const [skuTiers, setSkuTiers] = useState<SkuPriceTierRecord[]>([]);
  const [customerPrices, setCustomerPrices] = useState<CustomerSpecificPriceRecord[]>([]);
  const [customers, setCustomers] = useState<CommerceCustomerRow[]>([]);
  const [promotions, setPromotions] = useState<PromotionRecord[]>([]);
  const [coupons, setCoupons] = useState<CouponRecord[]>([]);
  const [orders, setOrders] = useState<CommerceOrderRecord[]>([]);
  const [reasonCodes, setReasonCodes] = useState<ReturnReasonCodeRecord[]>([]);
  const [returnsList, setReturnsList] = useState<CommerceReturnExchangeRecord[]>([]);
  const [territories, setTerritories] = useState<SalesTerritoryRecord[]>([]);
  const [reps, setReps] = useState<SalesRepRecord[]>([]);

  // Publish switch form
  const [pubEnabled, setPubEnabled] = useState(true);
  const [pubLevelId, setPubLevelId] = useState('');
  const [pubPromos, setPubPromos] = useState(true);
  const [pubTiers, setPubTiers] = useState(false);
  const [pubHideOos, setPubHideOos] = useState(false);

  // Price level form
  const [lvlCode, setLvlCode] = useState('');
  const [lvlName, setLvlName] = useState('');
  const [lvlChannel, setLvlChannel] = useState<PriceLevelChannel>('WHOLESALE');
  const [lvlAdjBps, setLvlAdjBps] = useState('-1000');
  const [lvlMinQty, setLvlMinQty] = useState('1');

  // SKU tier form
  const [tierLevelId, setTierLevelId] = useState('');
  const [tierSkuId, setTierSkuId] = useState('');
  const [tierMinQty, setTierMinQty] = useState('10');
  const [tierPriceKes, setTierPriceKes] = useState('90');

  // Customer price & credit profile form
  const [cpCustId, setCpCustId] = useState('');
  const [cpSkuId, setCpSkuId] = useState('');
  const [cpMinQty, setCpMinQty] = useState('1');
  const [cpPriceKes, setCpPriceKes] = useState('');
  const [cpDiscPct, setCpDiscPct] = useState('0');
  const [profLimitKes, setProfLimitKes] = useState('50000');
  const [profTermsDays, setProfTermsDays] = useState('30');
  const [profPriceLevelId, setProfPriceLevelId] = useState('');
  const [profTerritoryId, setProfTerritoryId] = useState('');
  const [profRepId, setProfRepId] = useState('');
  const [profCreditHold, setProfCreditHold] = useState(false);

  // Order builder form
  const [ordChannel, setOrdChannel] = useState<CommerceOrderChannel>('RETAIL');
  const [ordPriceLevelId, setOrdPriceLevelId] = useState('');
  const [ordCustomerId, setOrdCustomerId] = useState('');
  const [ordRepId, setOrdRepId] = useState('');
  const [ordCouponCode, setOrdCouponCode] = useState('');
  const [ordPayMethod, setOrdPayMethod] = useState('cash');
  const [ordLoyaltyPts, setOrdLoyaltyPts] = useState('0');
  const [ordGiftCode, setOrdGiftCode] = useState('');
  const [ordGiftKes, setOrdGiftKes] = useState('0');
  const [ordLayawayId, setOrdLayawayId] = useState('');
  const [ordLayawayKes, setOrdLayawayKes] = useState('0');
  const [ordImmediateFulfill, setOrdImmediateFulfill] = useState(false);
  const [ordLines, setOrdLines] = useState<Array<{ sku_id: string; qty: string }>>([
    { sku_id: '', qty: '1' },
  ]);
  const [quoteResult, setQuoteResult] = useState<CommerceQuoteSummary | null>(null);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollName, setEnrollName] = useState('');
  const [enrollPhone, setEnrollPhone] = useState('');
  const [enrollEmail, setEnrollEmail] = useState('');

  // Promotion & Coupon forms
  const [promoCode, setPromoCode] = useState('');
  const [promoName, setPromoName] = useState('');
  const [promoType, setPromoType] = useState<PromotionType>('PCT_BPS');
  const [promoScope, setPromoScope] = useState<PromotionScopeType>('ALL');
  const [promoScopeRef, setPromoScopeRef] = useState('');
  const [promoDiscBps, setPromoDiscBps] = useState('1000');
  const [promoDiscMinor, setPromoDiscMinor] = useState('0');
  const [promoBuyQty, setPromoBuyQty] = useState('2');
  const [promoGetQty, setPromoGetQty] = useState('1');
  const [promoMinQty, setPromoMinQty] = useState('1');
  const [promoStart, setPromoStart] = useState(todayIso());
  const [promoEnd, setPromoEnd] = useState(addDaysIso(30));

  const [cpnCode, setCpnCode] = useState('');
  const [cpnName, setCpnName] = useState('');
  const [cpnType, setCpnType] = useState<CouponDiscountType>('PCT_BPS');
  const [cpnVal, setCpnVal] = useState('500');
  const [cpnMinOrderKes, setCpnMinOrderKes] = useState('0');
  const [cpnMaxUses, setCpnMaxUses] = useState('100');
  const [cpnPerCust, setCpnPerCust] = useState('1');
  const [cpnStart, setCpnStart] = useState(todayIso());
  const [cpnEnd, setCpnEnd] = useState(addDaysIso(30));

  // Return & Exchange form
  const [retKind, setRetKind] = useState<'RETURN' | 'EXCHANGE'>('RETURN');
  const [retOrderId, setRetOrderId] = useState('');
  const [retCustomerId, setRetCustomerId] = useState('');
  const [retReasonCode, setRetReasonCode] = useState('');
  const [retRefundMethod, setRetRefundMethod] = useState('cash');
  const [retSkuId, setRetSkuId] = useState('');
  const [retQty, setRetQty] = useState('1');
  const [retExSkuId, setRetExSkuId] = useState('');
  const [retExQty, setRetExQty] = useState('1');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        getPublishSwitch(sessionToken),
        getConsumerPricesPreview(sessionToken),
        listPriceLevels(sessionToken),
        listSkuPrices(sessionToken),
        listCustomerPrices(sessionToken),
        listCommerceCustomers(sessionToken),
        listPromotions(sessionToken),
        listCoupons(sessionToken),
        listCommerceOrders(sessionToken),
        listReturnReasonCodes(sessionToken),
        listCommerceReturns(sessionToken),
        listTerritories(sessionToken),
        listSalesReps(sessionToken),
      ]);

      const [
        swRes,
        prevRes,
        lvlRes,
        tierRes,
        cpRes,
        custRes,
        promoRes,
        cpnRes,
        ordRes,
        rsnRes,
        retRes,
        terrRes,
        repRes,
      ] = results;

      if (swRes.status === 'fulfilled' && swRes.value.effective) {
        setPublishSetting(swRes.value.effective);
        setPubEnabled(Number(swRes.value.effective.publish_consumer_prices) === 1);
        setPubLevelId(swRes.value.effective.published_price_level_id || '');
        setPubPromos(Number(swRes.value.effective.publish_promo_prices) === 1);
        setPubTiers(Number(swRes.value.effective.publish_wholesale_tiers) === 1);
        setPubHideOos(Number(swRes.value.effective.hide_out_of_stock) === 1);
      }
      if (prevRes.status === 'fulfilled') setConsumerPreview(prevRes.value.items || []);
      if (lvlRes.status === 'fulfilled') setPriceLevels(lvlRes.value.price_levels || []);
      if (tierRes.status === 'fulfilled') setSkuTiers(tierRes.value.sku_prices || []);
      if (cpRes.status === 'fulfilled') setCustomerPrices(cpRes.value.customer_prices || []);
      if (custRes.status === 'fulfilled') setCustomers(custRes.value.customers || []);
      if (promoRes.status === 'fulfilled') setPromotions(promoRes.value.promotions || []);
      if (cpnRes.status === 'fulfilled') setCoupons(cpnRes.value.coupons || []);
      if (ordRes.status === 'fulfilled') setOrders(ordRes.value.orders || []);
      if (rsnRes.status === 'fulfilled') setReasonCodes(rsnRes.value.reason_codes || []);
      if (retRes.status === 'fulfilled') setReturnsList(retRes.value.returns || []);
      if (terrRes.status === 'fulfilled') setTerritories(terrRes.value.territories || []);
      if (repRes.status === 'fulfilled') setReps(repRes.value.reps || []);

      if (rsnRes.status === 'fulfilled' && !retReasonCode && rsnRes.value.reason_codes?.length) {
        setRetReasonCode(rsnRes.value.reason_codes[0].reason_code);
      }
      if (lvlRes.status === 'fulfilled' && !tierLevelId && lvlRes.value.price_levels?.length) {
        setTierLevelId(lvlRes.value.price_levels[0].id);
      }
      if (skus.length > 0) {
        if (!tierSkuId) setTierSkuId(skus[0].id);
        if (!retSkuId) setRetSkuId(skus[0].id);
        if (ordLines.length === 1 && !ordLines[0].sku_id) {
          setOrdLines([{ sku_id: skus[0].id, qty: '1' }]);
        }
      }

      const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      const allFailed = results.every((r) => r.status === 'rejected');
      if (allFailed && firstFailure) {
        const msg = firstFailure.reason instanceof Error ? firstFailure.reason.message : 'Unable to load commerce data.';
        onNotify(msg, 'err');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load commerce workspace.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Sync customer commercial profile form when selecting a customer
  useEffect(() => {
    if (!cpCustId) return;
    const cust = customers.find((c) => c.id === cpCustId);
    if (!cust) return;
    const prof = cust.commercial_profile;
    setProfLimitKes(String(Math.round((prof?.credit_limit_minor ?? cust.credit_limit_minor ?? 0) / 100)));
    setProfTermsDays(String(prof?.payment_terms_days ?? cust.payment_terms_days ?? 30));
    setProfPriceLevelId(prof?.price_level_id || '');
    setProfTerritoryId(prof?.territory_id || '');
    setProfRepId(prof?.rep_id || '');
    setProfCreditHold(Boolean(prof?.credit_hold));
  }, [cpCustId, customers]);

  const handleSavePublishSwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await updatePublishSwitch(sessionToken, {
        publish_consumer_prices: pubEnabled,
        published_price_level_id: pubLevelId || null,
        publish_promo_prices: pubPromos,
        publish_wholesale_tiers: pubTiers,
        hide_out_of_stock: pubHideOos,
      });
      onNotify(
        `Consumer price switch saved (${res.sync_summary.updated_listings} live, ${res.sync_summary.hidden_listings} hidden).`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update publish switch.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePriceLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lvlCode.trim() || !lvlName.trim()) return;
    setBusy(true);
    try {
      await upsertPriceLevel(sessionToken, {
        level_code: lvlCode.trim().toUpperCase(),
        name: lvlName.trim(),
        channel: lvlChannel,
        adjustment_bps: Math.trunc(Number(lvlAdjBps || 0)),
        min_order_qty: Math.max(1, Number(lvlMinQty || 1)),
      });
      setLvlCode('');
      setLvlName('');
      onNotify('Price level saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save price level.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSkuTier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tierLevelId || !tierSkuId) return;
    setBusy(true);
    try {
      await upsertSkuPriceTier(sessionToken, {
        price_level_id: tierLevelId,
        sku_id: tierSkuId,
        tier_min_qty: Math.max(1, Number(tierMinQty || 1)),
        unit_price_minor: Math.max(0, Math.round(Number(tierPriceKes || 0) * 100)),
      });
      onNotify('SKU price tier saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save SKU tier.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomerPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cpCustId) return;
    setBusy(true);
    try {
      const unitMinor = cpPriceKes.trim() ? Math.round(Number(cpPriceKes) * 100) : null;
      const discBps = Math.round(Number(cpDiscPct || 0) * 100);
      await upsertCustomerPrice(sessionToken, {
        customer_id: cpCustId,
        sku_id: cpSkuId || null,
        min_qty: Math.max(1, Number(cpMinQty || 1)),
        unit_price_minor: unitMinor,
        discount_bps: discBps,
      });
      onNotify('Customer-specific price override saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save customer price.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCommercialProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cpCustId) return;
    setBusy(true);
    try {
      await updateCustomerCommercialProfile(sessionToken, cpCustId, {
        price_level_id: profPriceLevelId || null,
        territory_id: profTerritoryId || null,
        rep_id: profRepId || null,
        credit_limit_minor: Math.max(0, Math.round(Number(profLimitKes || 0) * 100)),
        payment_terms_days: Math.max(0, Math.trunc(Number(profTermsDays || 30))),
        credit_hold: profCreditHold,
      });
      onNotify('Customer credit terms & commercial profile updated.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update credit profile.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const buildOrderLineInputs = () => {
    return ordLines
      .filter((l) => l.sku_id && Number(l.qty) > 0)
      .map((l) => {
        const sku = skus.find((s) => s.id === l.sku_id);
        return {
          sku_id: l.sku_id,
          sku_name: sku?.name || l.sku_id,
          category: sku?.category || 'General',
          qty: Number(l.qty),
          base_sell_price_minor: Math.round(Number(sku?.sell_price || 0) * 100),
          unit_cost_minor: Math.round(Number(sku?.cost_price || 0) * 100),
        };
      });
  };

  const handlePreviewQuote = async () => {
    const lines = buildOrderLineInputs();
    if (lines.length === 0) return;
    setBusy(true);
    try {
      const res = await quoteCommercePrice(sessionToken, {
        customer_id: ordCustomerId || null,
        price_level_id: ordPriceLevelId || null,
        coupon_code: ordCouponCode.trim() || null,
        lines,
      });
      setQuoteResult(res.quote);
      onNotify('Live price quote updated.', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to quote price.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = ordLines
      .filter((l) => l.sku_id && Number(l.qty) > 0)
      .map((l) => ({ sku_id: l.sku_id, qty: Number(l.qty) }));
    if (validLines.length === 0) return;
    setBusy(true);
    try {
      const res = await createCommerceOrder(sessionToken, {
        channel: ordChannel,
        customer_id: ordCustomerId || null,
        price_level_id: ordPriceLevelId || null,
        rep_id: ordRepId || null,
        coupon_code: ordCouponCode.trim() || null,
        payment_method: ordPayMethod,
        loyalty_redeem_points: Math.max(0, Math.trunc(Number(ordLoyaltyPts || 0))),
        gift_card_code: ordGiftCode.trim() || null,
        gift_card_applied_minor: Math.max(0, Math.round(Number(ordGiftKes || 0) * 100)),
        layaway_id: ordLayawayId.trim() || null,
        layaway_applied_minor: Math.max(0, Math.round(Number(ordLayawayKes || 0) * 100)),
        immediate_fulfillment: ordImmediateFulfill,
        lines: validLines,
      });
      onNotify(`Order ${res.order.order_no} posted to ledger (${fmtKes(res.order.total_minor)}).`, 'ok');
      setQuoteResult(null);
      setOrdCouponCode('');
      setOrdLoyaltyPts('0');
      setOrdGiftCode('');
      setOrdGiftKes('0');
      setOrdLayawayId('');
      setOrdLayawayKes('0');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post commerce order.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleEnrollCustomerForOrder = async () => {
    if (!enrollName.trim() || isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await enrollLoyaltyCustomer(
        {
          name: enrollName.trim(),
          phone: enrollPhone.trim() || undefined,
          email: enrollEmail.trim() || undefined,
        },
        sessionToken
      );
      setOrdCustomerId(res.customer.id);
      setEnrollName('');
      setEnrollPhone('');
      setEnrollEmail('');
      setEnrollOpen(false);
      onNotify(`${res.customer.name} added & enrolled for loyalty points.`, 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to enroll customer.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleFulfill = async (orderId: string, mode: 'CREATE_PICK_LIST' | 'COUNTER_HANDOVER') => {
    setBusy(true);
    try {
      const res = await fulfillCommerceOrder(sessionToken, orderId, mode);
      onNotify(
        mode === 'CREATE_PICK_LIST'
          ? `Pick list ${res.pick_list_id || ''} created for order.`
          : 'Order handed over at counter (FULFILLED).',
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Fulfillment update failed.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoCode.trim() || !promoName.trim()) {
      onNotify('Enter both a promo code and offer name.', 'err');
      return;
    }
    if (promoEnd < promoStart) {
      onNotify('End date must be on or after the start date.', 'err');
      return;
    }
    if (promoScope !== 'ALL' && !promoScopeRef.trim()) {
      onNotify(`Select or enter a target ${promoScope.toLowerCase()} for this promotion.`, 'err');
      return;
    }
    setBusy(true);
    try {
      await upsertPromotion(sessionToken, {
        promo_code: promoCode.trim().toUpperCase(),
        name: promoName.trim(),
        promo_type: promoType,
        scope_type: promoScope,
        scope_ref: promoScopeRef.trim() || null,
        discount_bps: Math.max(0, Math.trunc(Number(promoDiscBps || 0))),
        discount_minor: Math.max(0, Math.trunc(Number(promoDiscMinor || 0))),
        buy_qty: Math.max(0, Number(promoBuyQty || 0)),
        get_qty: Math.max(0, Number(promoGetQty || 0)),
        min_qty: Math.max(1, Number(promoMinQty || 1)),
        start_date: promoStart,
        end_date: promoEnd,
        stackable: true,
      });
      setPromoCode('');
      setPromoName('');
      onNotify('Promotion saved & synced to live Mall listings.', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save promotion.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePromo = async (promo: PromotionRecord) => {
    setBusy(true);
    try {
      const nextActive = Number(promo.active) !== 1;
      await togglePromotion(sessionToken, promo.id, nextActive);
      onNotify(nextActive ? `${promo.promo_code} activated.` : `${promo.promo_code} paused.`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update promotion status.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cpnCode.trim() || !cpnName.trim()) return;
    setBusy(true);
    try {
      const valNum = Math.max(0, Math.trunc(Number(cpnVal || 0)));
      await upsertCoupon(sessionToken, {
        coupon_code: cpnCode.trim().toUpperCase(),
        name: cpnName.trim(),
        discount_type: cpnType,
        discount_bps: cpnType === 'PCT_BPS' ? valNum : 0,
        discount_minor: cpnType === 'FIXED_MINOR' ? valNum : 0,
        min_order_minor: Math.max(0, Math.round(Number(cpnMinOrderKes || 0) * 100)),
        max_uses: cpnMaxUses.trim() ? Math.max(1, Math.trunc(Number(cpnMaxUses))) : null,
        per_customer_limit: Math.max(1, Math.trunc(Number(cpnPerCust || 1))),
        start_date: cpnStart,
        end_date: cpnEnd,
      });
      setCpnCode('');
      setCpnName('');
      onNotify('Coupon saved.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save coupon.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!retSkuId || !retReasonCode) return;
    setBusy(true);
    try {
      const res = await createCommerceReturnOrExchange(sessionToken, {
        return_kind: retKind,
        original_order_id: retOrderId || null,
        customer_id: retCustomerId || null,
        reason_code: retReasonCode,
        refund_method: retRefundMethod,
        return_lines: [{ sku_id: retSkuId, qty: Math.max(1, Number(retQty || 1)) }],
        exchange_lines:
          retKind === 'EXCHANGE' && retExSkuId
            ? [{ sku_id: retExSkuId, qty: Math.max(1, Number(retExQty || 1)) }]
            : [],
      });
      onNotify(
        `${res.return_record.return_no} posted (${res.return_record.settlement_direction}: ${fmtKes(res.return_record.net_settlement_minor)}).`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post return/exchange.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: CommerceSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'pricing', label: 'Pricing & Publish Switch', icon: <Tag className="w-3.5 h-3.5" /> },
    { id: 'orders', label: 'Orders & Fulfilment', icon: <ShoppingCart className="w-3.5 h-3.5" /> },
    { id: 'promos', label: 'Promos & Coupons', icon: <Percent className="w-3.5 h-3.5" /> },
    { id: 'returns', label: 'Returns & Exchanges', icon: <RotateCcw className="w-3.5 h-3.5" /> },
    { id: 'van_reps', label: 'Reps, Commissions & Vans', icon: <Truck className="w-3.5 h-3.5" /> },
    { id: 'reports', label: 'Margin & Basket Reports', icon: <BarChart3 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="border border-slate-200 bg-white rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Retail &amp; Wholesale Commerce
          </h2>
          <p className="text-xs text-slate-500">
            Multi-level pricing, consumer publishing switch, promos &amp; coupons, credit limits, van route accounting, returns &amp; margin analytics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border ${
              subTab === t.id
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'pricing' && (
        <div className="space-y-4">
          {/* Consumer Price Publishing Switch */}
          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Eye className="w-4 h-4 text-slate-700" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Consumer App Price-Publishing Switch
                  </h3>
                  <p className="text-xs text-slate-500">
                    Controls whether prices are visible in the consumer app and which price level / tiers are published.
                  </p>
                </div>
              </div>
              {publishSetting && (
                <span className="text-[11px] font-medium px-2 py-0.5 border border-slate-200 rounded bg-slate-50 text-slate-700">
                  {publishSetting.verification_status} &middot; Effective {publishSetting.effective_from}
                </span>
              )}
            </div>

            <Allow need="branches.manage"><form onSubmit={handleSavePublishSwitch} className="grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <label className="flex items-center gap-2 text-xs text-slate-800 border border-slate-200 rounded px-2.5 py-2">
                <input
                  type="checkbox"
                  checked={pubEnabled}
                  onChange={(e) => setPubEnabled(e.target.checked)}
                />
                Publish Prices
              </label>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Published Price Level
                </label>
                <MazeSelect
                  value={pubLevelId}
                  onChange={(e) => setPubLevelId(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="">Default Level</option>
                  {priceLevels.map((lvl) => (
                    <option key={lvl.id} value={lvl.id}>
                      {lvl.level_code} — {lvl.name} ({lvl.adjustment_bps >= 0 ? '+' : ''}
                      {(lvl.adjustment_bps / 100).toFixed(1)}%)
                    </option>
                  ))}
                </MazeSelect>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-800 border border-slate-200 rounded px-2.5 py-2">
                <input
                  type="checkbox"
                  checked={pubPromos}
                  onChange={(e) => setPubPromos(e.target.checked)}
                />
                Show Promo Prices
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-800 border border-slate-200 rounded px-2.5 py-2">
                <input
                  type="checkbox"
                  checked={pubTiers}
                  onChange={(e) => setPubTiers(e.target.checked)}
                />
                Show Wholesale Tiers
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-800 border border-slate-200 rounded px-2.5 py-2">
                <input
                  type="checkbox"
                  checked={pubHideOos}
                  onChange={(e) => setPubHideOos(e.target.checked)}
                />
                Hide Out of Stock
              </label>

              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-3 py-2 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Save &amp; Sync Feed
              </button>
            </form></Allow>

            {consumerPreview.length > 0 && (
              <div className="overflow-x-auto border-t border-slate-200 pt-2">
                <div className="text-[11px] font-medium text-slate-500 mb-1">
                  Live Consumer Storefront Price Preview ({consumerPreview.length} SKUs)
                </div>
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b border-slate-200">
                      <th className="py-1.5 pr-3">SKU</th>
                      <th className="py-1.5 pr-3 text-right">Base Price</th>
                      <th className="py-1.5 pr-3 text-right">Published Price</th>
                      <th className="py-1.5 pr-3 text-right">Stock</th>
                      <th className="py-1.5">Consumer Visibility</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consumerPreview.slice(0, 8).map((item) => (
                      <tr key={item.sku_id} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 font-medium text-slate-900">{item.name}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">
                          {fmtKes(item.base_sell_price_minor)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums font-medium text-slate-900">
                          {item.visible ? fmtKes(item.published_price_minor) : 'Hidden'}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums text-slate-600">
                          {item.units_remaining}
                        </td>
                        <td className="py-1.5">
                          <span
                            className={`text-[11px] font-medium ${
                              item.visible ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {item.visible ? 'PUBLISHED' : 'HIDDEN'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            )}
          </div>

          {/* Price Levels & Tiered SKU Prices */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Price Levels ({priceLevels.length})
                </h3>
              </div>
              <Allow need="branches.manage"><form onSubmit={handleCreatePriceLevel} className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <input
                  value={lvlCode}
                  onChange={(e) => setLvlCode(e.target.value)}
                  placeholder="Code (e.g. VIP)"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                />
                <input
                  value={lvlName}
                  onChange={(e) => setLvlName(e.target.value)}
                  placeholder="Level Name"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                />
                <MazeSelect
                  value={lvlChannel}
                  onChange={(e) => setLvlChannel(e.target.value as PriceLevelChannel)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="RETAIL">RETAIL</option>
                  <option value="WHOLESALE">WHOLESALE</option>
                  <option value="VIP">VIP</option>
                  <option value="DISTRIBUTOR">DISTRIBUTOR</option>
                  <option value="CONSUMER">CONSUMER</option>
                </MazeSelect>
                <input
                  type="number"
                  value={lvlAdjBps}
                  onChange={(e) => setLvlAdjBps(e.target.value)}
                  placeholder="Adj bps (-1000 = -10%)"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  value={lvlMinQty}
                  onChange={(e) => setLvlMinQty(e.target.value)}
                  placeholder="Min Qty"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || isReadOnlyRole}
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Level
                </button>
              </form></Allow>

              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {priceLevels.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{l.level_code}</span>{' '}
                      <span className="text-slate-600">{l.name}</span>{' '}
                      <span className="text-[11px] text-slate-500">({l.channel})</span>
                    </div>
                    <div className="tabular-nums text-slate-700">
                      {l.adjustment_bps >= 0 ? '+' : ''}
                      {(l.adjustment_bps / 100).toFixed(2)}% &middot; Min {l.min_order_qty}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                SKU Volume / Tier Prices ({skuTiers.length})
              </h3>
              <Allow need="sales.discount"><form onSubmit={handleCreateSkuTier} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <MazeSelect
                  value={tierLevelId}
                  onChange={(e) => setTierLevelId(e.target.value)}
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                  required
                >
                  <option value="">Price Level</option>
                  {priceLevels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.level_code}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={tierSkuId}
                  onChange={(e) => setTierSkuId(e.target.value)}
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                  required
                >
                  <option value="">Select SKU</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  min="1"
                  value={tierMinQty}
                  onChange={(e) => setTierMinQty(e.target.value)}
                  placeholder="Min Qty"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.01"
                    value={tierPriceKes}
                    onChange={(e) => setTierPriceKes(e.target.value)}
                    placeholder="Price KES"
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy || isReadOnlyRole}
                    className="px-2.5 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800"
                  >
                    Add
                  </button>
                </div>
              </form></Allow>

              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {skuTiers.map((t) => {
                  const skuName = skus.find((s) => s.id === t.sku_id)?.name || t.sku_id;
                  const lvlCodeRow = priceLevels.find((l) => l.id === t.price_level_id)?.level_code || t.price_level_id;
                  return (
                    <div
                      key={t.id}
                      className="flex items-center justify-between border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                    >
                      <div className="text-slate-900">
                        <span className="font-medium">{skuName}</span> &middot;{' '}
                        <span className="text-slate-500">{lvlCodeRow}</span>
                      </div>
                      <div className="tabular-nums font-medium text-slate-800">
                        {t.tier_min_qty}+ units @ {fmtKes(t.unit_price_minor)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Customer Credit Terms & Customer-Specific Pricing */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Customer Credit Limits, Terms &amp; Commercial Profile
              </h3>
              <Allow need="sales.create"><form onSubmit={handleSaveCommercialProfile} className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <MazeSelect
                  value={cpCustId}
                  onChange={(e) => setCpCustId(e.target.value)}
                  className="col-span-2 sm:col-span-3 border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                >
                  <option value="">Select AR Customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Limit {fmtKes(c.credit_limit_minor)} &middot; {c.status})
                    </option>
                  ))}
                </MazeSelect>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">Credit Limit (KES)</label>
                  <input
                    type="number"
                    value={profLimitKes}
                    onChange={(e) => setProfLimitKes(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">Terms (Days)</label>
                  <input
                    type="number"
                    value={profTermsDays}
                    onChange={(e) => setProfTermsDays(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-0.5">Price Level</label>
                  <MazeSelect
                    value={profPriceLevelId}
                    onChange={(e) => setProfPriceLevelId(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs"
                  >
                    <option value="">Default</option>
                    {priceLevels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.level_code}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <MazeSelect
                  value={profTerritoryId}
                  onChange={(e) => setProfTerritoryId(e.target.value)}
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                >
                  <option value="">Territory (Optional)</option>
                  {territories.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={profRepId}
                  onChange={(e) => setProfRepId(e.target.value)}
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                >
                  <option value="">Sales Rep (Optional)</option>
                  {reps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <label className="flex items-center gap-1.5 text-xs text-slate-700 border border-slate-200 rounded px-2 py-1.5">
                  <input
                    type="checkbox"
                    checked={profCreditHold}
                    onChange={(e) => setProfCreditHold(e.target.checked)}
                  />
                  Credit Hold
                </label>
                <button
                  type="submit"
                  disabled={busy || !cpCustId || isReadOnlyRole}
                  className="col-span-2 sm:col-span-3 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Customer Commercial Terms
                </button>
              </form></Allow>
            </div>

            <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Customer-Specific Contract Prices ({customerPrices.length})
              </h3>
              <Allow need="sales.discount"><form onSubmit={handleCreateCustomerPrice} className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <MazeSelect
                  value={cpCustId}
                  onChange={(e) => setCpCustId(e.target.value)}
                  className="col-span-2 border border-slate-300 rounded px-2 py-1.5 text-xs"
                  required
                >
                  <option value="">Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={cpSkuId}
                  onChange={(e) => setCpSkuId(e.target.value)}
                  className="col-span-2 border border-slate-300 rounded px-2 py-1.5 text-xs"
                >
                  <option value="">All SKUs / Discount Only</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  min="1"
                  value={cpMinQty}
                  onChange={(e) => setCpMinQty(e.target.value)}
                  placeholder="Min Qty"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  value={cpPriceKes}
                  onChange={(e) => setCpPriceKes(e.target.value)}
                  placeholder="Unit KES"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  step="0.1"
                  value={cpDiscPct}
                  onChange={(e) => setCpDiscPct(e.target.value)}
                  placeholder="Disc %"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={busy || !cpCustId || isReadOnlyRole}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Save Override
                </button>
              </form></Allow>

              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {customerPrices.map((cp) => {
                  const custName = customers.find((c) => c.id === cp.customer_id)?.name || cp.customer_id;
                  const skuName = cp.sku_id ? skus.find((s) => s.id === cp.sku_id)?.name || cp.sku_id : 'All SKUs';
                  return (
                    <div
                      key={cp.id}
                      className="flex items-center justify-between border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                    >
                      <div className="text-slate-900">
                        <span className="font-medium">{custName}</span> &middot; {skuName}
                      </div>
                      <div className="tabular-nums text-slate-700">
                        {cp.unit_price_minor != null
                          ? fmtKes(cp.unit_price_minor)
                          : `${(cp.discount_bps / 100).toFixed(1)}% off`}{' '}
                        (min {cp.min_qty})
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'orders' && (
        <div className="space-y-4">
          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Create Retail / Wholesale Order (Quote &amp; Balanced Checkout)
            </h3>
            <Allow need="sales.create"><form onSubmit={handleCreateOrder} className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                <MazeSelect
                  value={ordChannel}
                  onChange={(e) => setOrdChannel(e.target.value as CommerceOrderChannel)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="RETAIL">RETAIL</option>
                  <option value="WHOLESALE">WHOLESALE</option>
                  <option value="CONSUMER">CONSUMER</option>
                </MazeSelect>
                <MazeSelect
                  value={ordPriceLevelId}
                  onChange={(e) => setOrdPriceLevelId(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="">Auto Price Level</option>
                  {priceLevels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.level_code}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={ordCustomerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setOrdCustomerId(nextId);
                    if (!nextId) setOrdLoyaltyPts('0');
                  }}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={ordRepId}
                  onChange={(e) => setOrdRepId(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="">No Sales Rep</option>
                  {reps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.full_name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={ordPayMethod}
                  onChange={(e) => setOrdPayMethod(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                >
                  <option value="cash">Cash</option>
                  <option value="mpesa">M-Pesa</option>
                  <option value="bank">Bank Transfer</option>
                  <option value="credit">Customer Credit (AR)</option>
                </MazeSelect>
              </div>

              {!isReadOnlyRole && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setEnrollOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {enrollOpen ? 'Hide Loyalty Enrollment' : 'New Loyalty Customer'}
                  </button>
                  {enrollOpen && (
                    <div className="w-full rounded border border-emerald-200 bg-emerald-50/50 p-2.5 grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <input
                        type="text"
                        placeholder="Customer Name *"
                        value={enrollName}
                        onChange={(e) => setEnrollName(e.target.value)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                      />
                      <input
                        type="tel"
                        placeholder="Phone (07...)"
                        value={enrollPhone}
                        onChange={(e) => setEnrollPhone(e.target.value)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                      />
                      <input
                        type="email"
                        placeholder="Email (optional)"
                        value={enrollEmail}
                        onChange={(e) => setEnrollEmail(e.target.value)}
                        className="border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy || !enrollName.trim()}
                        onClick={() => void handleEnrollCustomerForOrder()}
                        className="rounded bg-emerald-700 text-white px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                      >
                        Add &amp; Enroll
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                {ordLines.map((ln, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <MazeSelect
                      value={ln.sku_id}
                      onChange={(e) =>
                        setOrdLines((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, sku_id: e.target.value } : p))
                        )
                      }
                      className="flex-1 border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                      required
                    >
                      <option value="">Select SKU...</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} (Stock: {s.units_remaining} &middot; KES {s.sell_price})
                        </option>
                      ))}
                    </MazeSelect>
                    <input
                      type="number"
                      min="1"
                      value={ln.qty}
                      onChange={(e) =>
                        setOrdLines((prev) =>
                          prev.map((p, i) => (i === idx ? { ...p, qty: e.target.value } : p))
                        )
                      }
                      className="w-24 border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                    />
                    {ordLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setOrdLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-2 py-1.5 text-xs border border-slate-200 rounded text-slate-600 hover:bg-slate-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setOrdLines((prev) => [...prev, { sku_id: skus[0]?.id || '', qty: '1' }])
                  }
                  className="text-xs font-medium text-slate-700 hover:text-slate-900"
                >
                  + Add Line
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-center">
                <input
                  value={ordCouponCode}
                  onChange={(e) => setOrdCouponCode(e.target.value)}
                  placeholder="Coupon Code"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  disabled={!ordCustomerId}
                  value={ordCustomerId ? ordLoyaltyPts : '0'}
                  onChange={(e) => setOrdLoyaltyPts(e.target.value)}
                  placeholder={ordCustomerId ? 'Redeem Pts' : 'Select customer for pts'}
                  title={
                    ordCustomerId
                      ? 'Loyalty points to redeem on this order'
                      : 'Select a customer account to redeem loyalty points'
                  }
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs disabled:bg-slate-100 disabled:text-slate-400"
                />
                <input
                  value={ordGiftCode}
                  onChange={(e) => setOrdGiftCode(e.target.value)}
                  placeholder="Gift Card Code"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  value={ordGiftKes}
                  onChange={(e) => setOrdGiftKes(e.target.value)}
                  placeholder="Gift KES"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <input
                  value={ordLayawayId}
                  onChange={(e) => setOrdLayawayId(e.target.value)}
                  placeholder="Layaway Plan ID"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  value={ordLayawayKes}
                  onChange={(e) => setOrdLayawayKes(e.target.value)}
                  placeholder="Layaway KES"
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={ordImmediateFulfill}
                    onChange={(e) => setOrdImmediateFulfill(e.target.checked)}
                  />
                  Immediate Counter Fulfilment
                </label>
                <div className="flex items-center gap-2">
                  <Allow need="sales.read"><button
                    type="button"
                    onClick={() => void handlePreviewQuote()}
                    disabled={busy}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded text-slate-700 hover:bg-slate-50"
                  >
                    Preview Quote
                  </button></Allow>
                  <button
                    type="submit"
                    disabled={busy || isReadOnlyRole}
                    className="px-4 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Post Order &amp; Journal
                  </button>
                </div>
              </div>
            </form></Allow>

            {quoteResult && (
              <div className="border border-slate-200 bg-slate-50 rounded p-3 text-xs grid grid-cols-2 sm:grid-cols-6 gap-2 tabular-nums">
                <div>
                  <div className="text-slate-500">Gross</div>
                  <div className="font-semibold">{fmtKes(quoteResult.gross_subtotal_minor)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Tier + Promo Disc</div>
                  <div className="font-semibold text-amber-700">
                    -{fmtKes(quoteResult.tier_discount_minor + quoteResult.promo_discount_minor)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Coupon</div>
                  <div className="font-semibold text-amber-700">
                    -{fmtKes(quoteResult.coupon_discount_minor)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Tax</div>
                  <div className="font-semibold">{fmtKes(quoteResult.tax_minor)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Order Total</div>
                  <div className="font-semibold text-slate-900">{fmtKes(quoteResult.total_minor)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Est. Gross Margin</div>
                  <div className="font-semibold text-emerald-700">
                    {fmtKes(quoteResult.gross_margin_minor)}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Commerce Orders ({orders.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-1.5 pr-3">Order #</th>
                    <th className="py-1.5 pr-3">Channel / Pay</th>
                    <th className="py-1.5 pr-3 text-right">Total</th>
                    <th className="py-1.5 pr-3 text-right">Discounts</th>
                    <th className="py-1.5 pr-3 text-right">Margin</th>
                    <th className="py-1.5 pr-3">Fulfilment</th>
                    <th className="py-1.5">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        <div>{o.order_no}</div>
                        <div className="text-[11px] text-slate-500">{o.order_date}</div>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {o.channel} / {o.payment_method.toUpperCase()}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums font-medium">
                        {fmtKes(o.total_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-600">
                        {fmtKes(o.tier_discount_minor + o.promo_discount_minor + o.coupon_discount_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-emerald-700">
                        {fmtKes(o.gross_margin_minor)}
                      </td>
                      <td className="py-2 pr-3">
                        <span className="text-[11px] font-medium px-2 py-0.5 border border-slate-200 rounded">
                          {o.fulfillment_status}
                        </span>
                      </td>
                      <td className="py-2 flex gap-1.5">
                        {o.fulfillment_status === 'PENDING' && (
                          <>
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy || isReadOnlyRole}
                              onClick={() => void handleFulfill(o.id, 'CREATE_PICK_LIST')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-50"
                            >
                              <PackageCheck className="w-3 h-3" />
                              Pick List
                            </button></Allow>
                            <Allow need="sales.create"><button
                              type="button"
                              disabled={busy || isReadOnlyRole}
                              onClick={() => void handleFulfill(o.id, 'COUNTER_HANDOVER')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] border border-slate-300 rounded hover:bg-slate-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Handover
                            </button></Allow>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                  {orders.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-500">
                        No commerce orders posted yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'promos' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Date-Bounded Promotions ({promotions.length})
            </h3>
            <Allow need="sales.discount"><form onSubmit={handleCreatePromo} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                placeholder="Promo Code (e.g. BULK10)"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              />
              <input
                value={promoName}
                onChange={(e) => setPromoName(e.target.value)}
                placeholder="Promotion Name"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              />
              <MazeSelect
                value={promoType}
                onChange={(e) => setPromoType(e.target.value as PromotionType)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="PCT_BPS">Percent Discount (bps)</option>
                <option value="FIXED_MINOR">Fixed Minor Units</option>
                <option value="VOLUME_TIER">Volume Tier</option>
                <option value="BUY_X_GET_Y">Buy X Get Y</option>
              </MazeSelect>
              <MazeSelect
                value={promoScope}
                onChange={(e) => {
                  setPromoScope(e.target.value as PromotionScopeType);
                  setPromoScopeRef('');
                }}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All SKUs</option>
                <option value="CATEGORY">Category</option>
                <option value="SKU">Specific SKU</option>
                <option value="PRICE_LEVEL">Price Level</option>
              </MazeSelect>
              {promoScope === 'SKU' ? (
                <MazeSelect
                  value={promoScopeRef}
                  onChange={(e) => setPromoScopeRef(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                >
                  <option value="">Choose Product SKU...</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (KES {s.sell_price})
                    </option>
                  ))}
                </MazeSelect>
              ) : promoScope === 'CATEGORY' ? (
                <MazeSelect
                  value={promoScopeRef}
                  onChange={(e) => setPromoScopeRef(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                >
                  <option value="">Choose Category...</option>
                  {Array.from(new Set(skus.map((s) => s.category).filter(Boolean))).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </MazeSelect>
              ) : promoScope === 'PRICE_LEVEL' ? (
                <MazeSelect
                  value={promoScopeRef}
                  onChange={(e) => setPromoScopeRef(e.target.value)}
                  className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  required
                >
                  <option value="">Choose Price Level...</option>
                  {priceLevels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.level_code} — {l.name}
                    </option>
                  ))}
                </MazeSelect>
              ) : (
                <input
                  value={promoScopeRef}
                  onChange={(e) => setPromoScopeRef(e.target.value)}
                  placeholder="Applies to all active SKUs"
                  disabled
                  className="border border-slate-200 bg-slate-50 text-slate-400 rounded px-2.5 py-1.5 text-xs"
                />
              )}
              <label className="block">
                <span className="block text-[10px] font-medium text-slate-500 mb-0.5">Discount % (e.g. 15)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="95"
                  value={promoDiscBps ? String(Number(promoDiscBps) / 100) : '0'}
                  onChange={(e) => {
                    const pct = Math.max(0, Math.min(95, Number(e.target.value || 0)));
                    setPromoDiscBps(String(Math.round(pct * 100)));
                  }}
                  placeholder="10"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block">
                <span className="block text-[10px] font-medium text-slate-500 mb-0.5">Fixed Off KES (optional)</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={promoDiscMinor ? String(Number(promoDiscMinor) / 100) : '0'}
                  onChange={(e) => {
                    const kes = Math.max(0, Number(e.target.value || 0));
                    setPromoDiscMinor(String(Math.round(kes * 100)));
                  }}
                  placeholder="0"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="block text-[10px] font-medium text-slate-500 mb-0.5">Minimum Quantity</span>
                <input
                  type="number"
                  min="1"
                  value={promoMinQty}
                  onChange={(e) => setPromoMinQty(e.target.value)}
                  placeholder="Min Qty"
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </label>
              {promoType === 'BUY_X_GET_Y' && (
                <>
                  <input
                    type="number"
                    value={promoBuyQty}
                    onChange={(e) => setPromoBuyQty(e.target.value)}
                    placeholder="Buy Qty"
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    value={promoGetQty}
                    onChange={(e) => setPromoGetQty(e.target.value)}
                    placeholder="Get Free Qty"
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  />
                </>
              )}
              <label className="block">
                <span className="block text-[10px] font-medium text-slate-500 mb-0.5">Start Date</span>
                <input
                  type="date"
                  value={promoStart}
                  onChange={(e) => setPromoStart(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block">
                <span className="block text-[10px] font-medium text-slate-500 mb-0.5">End Date</span>
                <input
                  type="date"
                  value={promoEnd}
                  onChange={(e) => setPromoEnd(e.target.value)}
                  className="w-full border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                />
              </label>
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="sm:col-span-2 px-3 py-2 text-xs font-semibold rounded bg-[#ea580c] text-white hover:bg-[#c2410c] disabled:opacity-50"
              >
                Save Promotion
              </button>
            </form></Allow>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {promotions.map((p) => {
                const isActive = Number(p.active) === 1;
                const targetName =
                  p.scope_type === 'SKU'
                    ? skus.find((s) => s.id === p.scope_ref)?.name || p.scope_ref
                    : p.scope_ref;
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 border border-slate-200 rounded px-2.5 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {p.promo_code} — {p.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {p.start_date} to {p.end_date} &middot; {p.scope_type}
                        {targetName ? `: ${targetName}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="tabular-nums font-semibold text-[#dc2626]">
                        {p.promo_type === 'FIXED_MINOR'
                          ? fmtKes(p.discount_minor)
                          : p.promo_type === 'BUY_X_GET_Y'
                            ? `Buy ${p.buy_qty} Get ${p.get_qty}`
                            : `${(p.discount_bps / 100).toFixed(1)}% off`}
                      </div>
                      <Allow need="sales.discount"><button
                        type="button"
                        disabled={busy || isReadOnlyRole}
                        onClick={() => handleTogglePromo(p)}
                        className={`px-2 py-1 rounded text-[11px] font-semibold ${
                          isActive
                            ? 'bg-[#15803d] text-white hover:bg-[#166534]'
                            : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                        }`}
                      >
                        {isActive ? 'Live' : 'Paused'}
                      </button></Allow>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Coupons ({coupons.length})
            </h3>
            <Allow need="sales.discount"><form onSubmit={handleCreateCoupon} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                value={cpnCode}
                onChange={(e) => setCpnCode(e.target.value)}
                placeholder="Coupon Code (e.g. SAVE5)"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              />
              <input
                value={cpnName}
                onChange={(e) => setCpnName(e.target.value)}
                placeholder="Coupon Description"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              />
              <MazeSelect
                value={cpnType}
                onChange={(e) => setCpnType(e.target.value as CouponDiscountType)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="PCT_BPS">Percent (bps)</option>
                <option value="FIXED_MINOR">Fixed Minor</option>
              </MazeSelect>
              <input
                type="number"
                value={cpnVal}
                onChange={(e) => setCpnVal(e.target.value)}
                placeholder={cpnType === 'PCT_BPS' ? 'bps (500 = 5%)' : 'minor units'}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />
              <input
                type="number"
                value={cpnMinOrderKes}
                onChange={(e) => setCpnMinOrderKes(e.target.value)}
                placeholder="Min Order KES"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="number"
                  value={cpnMaxUses}
                  onChange={(e) => setCpnMaxUses(e.target.value)}
                  placeholder="Max uses"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  value={cpnPerCust}
                  onChange={(e) => setCpnPerCust(e.target.value)}
                  placeholder="Per cust"
                  className="border border-slate-300 rounded px-2 py-1.5 text-xs"
                />
              </div>
              <input
                type="date"
                value={cpnStart}
                onChange={(e) => setCpnStart(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />
              <input
                type="date"
                value={cpnEnd}
                onChange={(e) => setCpnEnd(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="sm:col-span-2 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800"
              >
                Save Coupon
              </button>
            </form></Allow>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {coupons.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {c.coupon_code} — {c.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {c.start_date} to {c.end_date} &middot; Uses {c.uses_count}
                      {c.max_uses != null ? `/${c.max_uses}` : ''}
                    </div>
                  </div>
                  <div className="tabular-nums font-medium text-slate-800">
                    {c.discount_type === 'FIXED_MINOR'
                      ? fmtKes(c.discount_minor)
                      : `${(c.discount_bps / 100).toFixed(1)}%`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'returns' && (
        <div className="space-y-4">
          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Process Return or Exchange (Reason Codes &amp; Shrinkage / Restock Posting)
            </h3>
            <Allow need="sales.void"><form onSubmit={handleCreateReturn} className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
              <MazeSelect
                value={retKind}
                onChange={(e) => setRetKind(e.target.value as 'RETURN' | 'EXCHANGE')}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="RETURN">RETURN (Refund / Credit)</option>
                <option value="EXCHANGE">EXCHANGE (Swap SKU)</option>
              </MazeSelect>

              <MazeSelect
                value={retReasonCode}
                onChange={(e) => setRetReasonCode(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              >
                {reasonCodes.map((r) => (
                  <option key={r.id} value={r.reason_code}>
                    {r.reason_code} — {r.label} ({r.restock_allowed ? 'Restock' : 'Shrinkage'})
                  </option>
                ))}
              </MazeSelect>

              <MazeSelect
                value={retOrderId}
                onChange={(e) => setRetOrderId(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="">Original Order (Optional)</option>
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.order_no} ({fmtKes(o.total_minor)})
                  </option>
                ))}
              </MazeSelect>

              <MazeSelect
                value={retRefundMethod}
                onChange={(e) => setRetRefundMethod(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="bank">Bank</option>
              </MazeSelect>

              <MazeSelect
                value={retSkuId}
                onChange={(e) => setRetSkuId(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                required
              >
                <option value="">Returned SKU...</option>
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    Return: {s.name}
                  </option>
                ))}
              </MazeSelect>

              <input
                type="number"
                min="1"
                value={retQty}
                onChange={(e) => setRetQty(e.target.value)}
                placeholder="Return Qty"
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              />

              {retKind === 'EXCHANGE' && (
                <>
                  <MazeSelect
                    value={retExSkuId}
                    onChange={(e) => setRetExSkuId(e.target.value)}
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                    required
                  >
                    <option value="">Replacement SKU...</option>
                    {skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        Exchange: {s.name}
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="1"
                    value={retExQty}
                    onChange={(e) => setRetExQty(e.target.value)}
                    placeholder="Exchange Qty"
                    className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
                  />
                </>
              )}

              <MazeSelect
                value={retCustomerId}
                onChange={(e) => setRetCustomerId(e.target.value)}
                className="border border-slate-300 rounded px-2.5 py-1.5 text-xs"
              >
                <option value="">Customer (Optional)</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </MazeSelect>

              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="px-3 py-1.5 text-xs font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Post Return / Exchange
              </button>
            </form></Allow>
          </div>

          <div className="border border-slate-200 bg-white rounded-lg p-4 space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Returns &amp; Exchanges Ledger ({returnsList.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="py-1.5 pr-3">Doc #</th>
                    <th className="py-1.5 pr-3">Kind &amp; Reason</th>
                    <th className="py-1.5 pr-3 text-right">Return Val</th>
                    <th className="py-1.5 pr-3 text-right">Exchange Val</th>
                    <th className="py-1.5 pr-3 text-right">Restock / Shrinkage</th>
                    <th className="py-1.5">Net Settlement</th>
                  </tr>
                </thead>
                <tbody>
                  {returnsList.map((r) => (
                    <tr key={r.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        <div>{r.return_no}</div>
                        <div className="text-[11px] text-slate-500">{r.return_date}</div>
                      </td>
                      <td className="py-2 pr-3 text-slate-700">
                        {r.return_kind} &middot; {r.reason_code} (KRA {r.kra_rfd_rsn_cd})
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {fmtKes(r.return_total_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {fmtKes(r.exchange_total_minor)}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-slate-600">
                        {fmtKes(r.restock_cost_minor)} / {fmtKes(r.shrinkage_cost_minor)}
                      </td>
                      <td className="py-2 font-medium text-slate-900 tabular-nums">
                        {r.settlement_direction} ({fmtKes(r.net_settlement_minor)})
                      </td>
                    </tr>
                  ))}
                  {returnsList.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No returns or exchanges recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {subTab === 'van_reps' && (
        <CommerceVanRepsPanel
          sessionToken={sessionToken}
          skus={skus}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={onRefreshErp}
        />
      )}

      {subTab === 'reports' && (
        <CommerceReportsPanel sessionToken={sessionToken} onNotify={onNotify} />
      )}
    </div>
  );
};
