import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { t } from '../../lib/i18n';
import {
  CalendarClock,
  ChefHat,
  Clock,
  Flame,
  Layers,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  TrendingUp,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { foodApi } from '../../lib/foodApi.ts';
import { computeRecipeCostSummary } from '../../shared/food/engine.ts';
import type {
  FoodBootstrapResponse,
  FoodDayPart,
  FoodKdsStatus,
  FoodOrderChannel,
  FoodPaymentMethod,
  FoodRecipeIngredientInput,
  FoodReservationStatus,
  FoodStaffRoleStation,
  FoodWastageReasonCode,
} from '../../shared/food/types.ts';
import type { VendorSku } from '../../shared/types.ts';

interface FoodCafeConsoleProps {
  sessionToken: string;
  businessUid: string;
  skus?: VendorSku[];
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp: () => void;
}

type FoodSubTab =
  | 'pos_tables'
  | 'kds'
  | 'recipes_combos'
  | 'reservations_menu'
  | 'shifts_wastage'
  | 'analytics_rules';

const fmtKes = (minor: number): string =>
  `KES ${(Math.round(Number(minor || 0)) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtPct = (bps: number): string => `${(Number(bps || 0) / 100).toFixed(1)}%`;
const todayIso = () => new Date().toISOString().slice(0, 10);

export const FoodCafeConsole: React.FC<FoodCafeConsoleProps> = ({
  sessionToken,
  skus = [],
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<FoodSubTab>('pos_tables');
  const [data, setData] = useState<FoodBootstrapResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Table creation form
  const [tblCode, setTblCode] = useState('');
  const [tblZone, setTblZone] = useState('Main Dining');
  const [tblSeats, setTblSeats] = useState('4');

  // Order / Tab creation form
  const [ordChannel, setOrdChannel] = useState<FoodOrderChannel>('DINE_IN');
  const [ordTableId, setOrdTableId] = useState('');
  const [ordGuestName, setOrdGuestName] = useState('');
  const [ordGuestPhone, setOrdGuestPhone] = useState('');
  const [ordAddress, setOrdAddress] = useState('');
  const [ordRider, setOrdRider] = useState('');
  const [ordDeliveryFeeKes, setOrdDeliveryFeeKes] = useState('0');
  const [ordPackagingFeeKes, setOrdPackagingFeeKes] = useState('0');
  const [ordRecipeId, setOrdRecipeId] = useState('');
  const [ordComboId, setOrdComboId] = useState('');
  const [ordQty, setOrdQty] = useState('1');
  const [ordModIds, setOrdModIds] = useState<string[]>([]);
  const [ordCart, setOrdCart] = useState<
    Array<{
      item_type: 'RECIPE' | 'COMBO';
      recipe_id?: string;
      combo_id?: string;
      label: string;
      qty: number;
      modifier_ids: string[];
      unit_price_minor: number;
    }>
  >([]);
  const [ordSettleNow, setOrdSettleNow] = useState(false);
  const [ordPayMethod, setOrdPayMethod] = useState<FoodPaymentMethod>('mpesa');

  // Split & settle state
  const [splitCounts, setSplitCounts] = useState<Record<string, string>>({});
  const [settleMethods, setSettleMethods] = useState<Record<string, FoodPaymentMethod>>({});

  // Recipe form
  const [rcpName, setRcpName] = useState('');
  const [rcpCat, setRcpCat] = useState('Main Course');
  const [rcpStation, setRcpStation] = useState('HOT_KITCHEN');
  const [rcpYield, setRcpYield] = useState('1');
  const [rcpYieldUnit, setRcpYieldUnit] = useState('portion');
  const [rcpPriceKes, setRcpPriceKes] = useState('650');
  const [rcpLabourKes, setRcpLabourKes] = useState('0');
  const [rcpIngSkuId, setRcpIngSkuId] = useState('');
  const [rcpIngName, setRcpIngName] = useState('');
  const [rcpIngQty, setRcpIngQty] = useState('0.25');
  const [rcpIngUnit, setRcpIngUnit] = useState('kg');
  const [rcpIngCostKes, setRcpIngCostKes] = useState('400');
  const [rcpIngredients, setRcpIngredients] = useState<FoodRecipeIngredientInput[]>([]);

  // Modifier form
  const [modGroup, setModGroup] = useState('Extras');
  const [modName, setModName] = useState('');
  const [modPriceKes, setModPriceKes] = useState('100');
  const [modSkuId, setModSkuId] = useState('');
  const [modQty, setModQty] = useState('0.05');

  // Combo form
  const [cmbName, setCmbName] = useState('');
  const [cmbPriceKes, setCmbPriceKes] = useState('950');
  const [cmbRecipeIds, setCmbRecipeIds] = useState<string[]>([]);

  // Reservation form
  const [resGuest, setResGuest] = useState('');
  const [resPhone, setResPhone] = useState('');
  const [resParty, setResParty] = useState('4');
  const [resDate, setResDate] = useState(todayIso);
  const [resSlot, setResSlot] = useState('19:30');
  const [resTableId, setResTableId] = useState('');

  // Daily Menu form
  const [dmDate, setDmDate] = useState(todayIso);
  const [dmPart, setDmPart] = useState<FoodDayPart>('ALL_DAY');
  const [dmTitle, setDmTitle] = useState("Today's Kitchen Specials");
  const [dmRecipeId, setDmRecipeId] = useState('');
  const [dmPlanned, setDmPlanned] = useState('25');
  const [dmIs86, setDmIs86] = useState(false);

  // Staff Shift form
  const [shfName, setShfName] = useState('');
  const [shfRole, setShfRole] = useState<FoodStaffRoleStation>('CHEF');
  const [shfDate, setShfDate] = useState(todayIso);
  const [shfStart, setShfStart] = useState('08:00');
  const [shfEnd, setShfEnd] = useState('17:00');

  // Wastage form
  const [wstSkuId, setWstSkuId] = useState('');
  const [wstName, setWstName] = useState('');
  const [wstReason, setWstReason] = useState<FoodWastageReasonCode>('SPOILAGE');
  const [wstQty, setWstQty] = useState('0.5');
  const [wstCostKes, setWstCostKes] = useState('300');

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const res = await foodApi.getBootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load Food & Cafe data.', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, onNotify]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const recipeCostPreview = useMemo(() => {
    if (rcpIngredients.length === 0) return null;
    try {
      return computeRecipeCostSummary({
        ingredients: rcpIngredients,
        yield_qty: Math.max(0.01, Number(rcpYield || 1)),
        menu_price_minor: Math.round(Number(rcpPriceKes || 0) * 100),
        std_labour_minor: Math.round(Number(rcpLabourKes || 0) * 100),
      });
    } catch {
      return null;
    }
  }, [rcpIngredients, rcpYield, rcpPriceKes, rcpLabourKes]);

  const handleAddIngredient = () => {
    const sku = skus.find((s) => s.id === rcpIngSkuId);
    const matId = rcpIngSkuId || `ing_${Date.now()}`;
    const matName = sku?.name || rcpIngName.trim();
    const qtyMilli = Math.round(Number(rcpIngQty || 0) * 1000);
    const unitCostMinor = Math.round(Number(rcpIngCostKes || sku?.cost_price || 0) * 100);
    if (!matName || qtyMilli <= 0) {
      onNotify('Enter ingredient name/SKU and quantity > 0.', 'err');
      return;
    }
    setRcpIngredients((prev) => [
      ...prev,
      {
        material_sku_id: matId,
        material_sku_code: sku?.sku_code || matId,
        material_sku_name: matName,
        unit: rcpIngUnit || 'kg',
        qty_per_batch_milli: qtyMilli,
        waste_scrap_bps: 0,
        std_unit_cost_minor: unitCostMinor,
      },
    ]);
    setRcpIngName('');
  };

  const handleSaveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rcpName.trim() || rcpIngredients.length === 0) {
      onNotify('Recipe name and at least one ingredient are required.', 'err');
      return;
    }
    setBusy(true);
    try {
      await foodApi.saveRecipe(sessionToken, {
        dish_name: rcpName.trim(),
        category: rcpCat,
        station: rcpStation,
        yield_qty: Math.max(0.01, Number(rcpYield || 1)),
        yield_unit: rcpYieldUnit || 'portion',
        menu_price_minor: Math.round(Number(rcpPriceKes || 0) * 100),
        std_labour_minor: Math.round(Number(rcpLabourKes || 0) * 100),
        ingredients: rcpIngredients,
      });
      setRcpName('');
      setRcpIngredients([]);
      onNotify('Recipe saved and synced to BOM engine.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save recipe.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveModifier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modName.trim()) return;
    setBusy(true);
    try {
      const sku = skus.find((s) => s.id === modSkuId);
      await foodApi.saveModifier(sessionToken, {
        group_name: modGroup || 'Extras',
        modifier_name: modName.trim(),
        price_delta_minor: Math.round(Number(modPriceKes || 0) * 100),
        material_sku_id: modSkuId || null,
        material_sku_code: sku?.sku_code || null,
        material_sku_name: sku?.name || null,
        qty_milli: modSkuId ? Math.round(Number(modQty || 0) * 1000) : 0,
        std_unit_cost_minor: sku ? Math.round(Number(sku.cost_price || 0) * 100) : 0,
      });
      setModName('');
      onNotify('Modifier saved.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save modifier.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCombo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmbName.trim() || cmbRecipeIds.length === 0) {
      onNotify('Combo name and at least one recipe are required.', 'err');
      return;
    }
    setBusy(true);
    try {
      await foodApi.saveCombo(sessionToken, {
        name: cmbName.trim(),
        combo_price_minor: Math.round(Number(cmbPriceKes || 0) * 100),
        items: cmbRecipeIds.map((rid) => ({ recipe_id: rid, qty: 1 })),
      });
      setCmbName('');
      setCmbRecipeIds([]);
      onNotify('Combo saved.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save combo.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tblCode.trim()) return;
    setBusy(true);
    try {
      await foodApi.saveTable(sessionToken, {
        table_code: tblCode.trim().toUpperCase(),
        zone: tblZone || 'Main Dining',
        seats: Math.max(1, Number(tblSeats || 4)),
      });
      setTblCode('');
      onNotify('Table saved.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save table.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAddToCart = () => {
    const qty = Math.max(1, Math.round(Number(ordQty || 1)));
    if (ordComboId) {
      const cmb = data?.combos.find((c) => c.id === ordComboId);
      if (!cmb) return;
      setOrdCart((prev) => [
        ...prev,
        {
          item_type: 'COMBO',
          combo_id: cmb.id,
          label: cmb.name,
          qty,
          modifier_ids: ordModIds,
          unit_price_minor: cmb.combo_price_minor,
        },
      ]);
      setOrdComboId('');
      setOrdModIds([]);
      return;
    }
    const rcp = data?.recipes.find((r) => r.id === ordRecipeId) || data?.recipes[0];
    if (!rcp) {
      onNotify('Create a recipe first before adding items to an order.', 'err');
      return;
    }
    setOrdCart((prev) => [
      ...prev,
      {
        item_type: 'RECIPE',
        recipe_id: rcp.id,
        label: rcp.dish_name,
        qty,
        modifier_ids: ordModIds,
        unit_price_minor: rcp.menu_price_minor,
      },
    ]);
    setOrdModIds([]);
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ordCart.length === 0) {
      onNotify('Add at least one dish or combo to the order.', 'err');
      return;
    }
    setBusy(true);
    try {
      await foodApi.createOrder(sessionToken, {
        channel: ordChannel,
        table_id: ordChannel === 'DINE_IN' ? ordTableId || null : null,
        guest_name: ordGuestName || undefined,
        guest_phone: ordGuestPhone || undefined,
        delivery_address: ordChannel === 'DELIVERY' ? ordAddress || undefined : undefined,
        rider_name: ordChannel === 'DELIVERY' ? ordRider || undefined : undefined,
        delivery_fee_minor:
          ordChannel === 'DELIVERY' ? Math.round(Number(ordDeliveryFeeKes || 0) * 100) : 0,
        packaging_fee_minor:
          ordChannel !== 'DINE_IN' ? Math.round(Number(ordPackagingFeeKes || 0) * 100) : 0,
        settle_now: ordSettleNow,
        payment_method: ordPayMethod,
        lines: ordCart.map((c) => ({
          item_type: c.item_type,
          recipe_id: c.recipe_id,
          combo_id: c.combo_id,
          qty: c.qty,
          modifier_ids: c.modifier_ids,
        })),
      });
      setOrdCart([]);
      setOrdGuestName('');
      setOrdAddress('');
      onNotify(
        ordSettleNow ? 'Order settled & ingredients deducted.' : 'Open tab & kitchen ticket created.',
        'ok'
      );
      await loadBootstrap();
      if (ordSettleNow) onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create order.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSplitOrder = async (orderId: string) => {
    const count = Math.max(2, Math.round(Number(splitCounts[orderId] || 2)));
    setBusy(true);
    try {
      await foodApi.splitOrder(sessionToken, { order_id: orderId, split_count: count });
      onNotify(`Bill split into ${count} shares.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to split bill.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSettleOrder = async (orderId: string, splitId?: string) => {
    const method = settleMethods[orderId] || 'mpesa';
    setBusy(true);
    try {
      await foodApi.settleOrder(sessionToken, {
        order_id: orderId,
        split_id: splitId,
        payment_method: method,
      });
      onNotify('Payment posted & stock/COGS updated.', 'ok');
      await loadBootstrap();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to settle payment.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleKdsTransition = async (ticketId: string, status: FoodKdsStatus) => {
    setBusy(true);
    try {
      await foodApi.updateKdsStatus(sessionToken, { ticket_id: ticketId, status });
      onNotify(`Ticket marked ${status}.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update ticket.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resGuest.trim()) return;
    setBusy(true);
    try {
      await foodApi.createReservation(sessionToken, {
        table_id: resTableId || null,
        guest_name: resGuest.trim(),
        guest_phone: resPhone || undefined,
        party_size: Math.max(1, Number(resParty || 2)),
        reservation_date: resDate,
        slot_time: resSlot,
      });
      setResGuest('');
      setResPhone('');
      onNotify('Reservation booked.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to book reservation.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleResStatus = async (resId: string, status: FoodReservationStatus) => {
    setBusy(true);
    try {
      await foodApi.updateReservationStatus(sessionToken, { reservation_id: resId, status });
      onNotify(`Reservation ${status}.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update reservation.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDailyMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    const rcp = data?.recipes.find((r) => r.id === dmRecipeId) || data?.recipes[0];
    if (!rcp) {
      onNotify('Create a recipe first.', 'err');
      return;
    }
    setBusy(true);
    try {
      const existing = data?.daily_menus.find(
        (m) => m.menu_date === dmDate && m.day_part === dmPart
      );
      const prevItems = (existing?.items || []).filter((it) => it.recipe_id !== rcp.id);
      await foodApi.saveDailyMenu(sessionToken, {
        menu_date: dmDate,
        day_part: dmPart,
        title: dmTitle || `${dmDate} ${dmPart} Menu`,
        items: [
          ...prevItems.map((it) => ({
            recipe_id: it.recipe_id || undefined,
            combo_id: it.combo_id || undefined,
            item_name: it.item_name,
            planned_portions: it.planned_portions,
            special_price_minor: it.special_price_minor ?? null,
            is_86: Boolean(it.is_86),
          })),
          {
            recipe_id: rcp.id,
            item_name: rcp.dish_name,
            planned_portions: Math.max(0, Number(dmPlanned || 20)),
            is_86: dmIs86,
          },
        ],
      });
      onNotify('Daily menu updated.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update daily menu.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shfName.trim()) return;
    setBusy(true);
    try {
      await foodApi.saveStaffShift(sessionToken, {
        action: 'SCHEDULE',
        staff_name: shfName.trim(),
        role_station: shfRole,
        shift_date: shfDate,
        scheduled_start: shfStart,
        scheduled_end: shfEnd,
      });
      setShfName('');
      onNotify('Staff shift scheduled.', 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to schedule shift.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleShiftAction = async (id: string, action: 'CLOCK_IN' | 'CLOCK_OUT') => {
    setBusy(true);
    try {
      await foodApi.saveStaffShift(sessionToken, { id, action });
      onNotify(`Shift ${action === 'CLOCK_IN' ? 'clocked in' : 'clocked out'}.`, 'ok');
      await loadBootstrap();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update shift.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordWastage = async (e: React.FormEvent) => {
    e.preventDefault();
    const sku = skus.find((s) => s.id === wstSkuId);
    const matId = wstSkuId || `waste_${Date.now()}`;
    const itemName = sku?.name || wstName.trim();
    const qtyMilli = Math.round(Number(wstQty || 0) * 1000);
    if (!itemName || qtyMilli <= 0) {
      onNotify('Select SKU or enter item name and wastage quantity > 0.', 'err');
      return;
    }
    setBusy(true);
    try {
      await foodApi.recordWastage(sessionToken, {
        item_type: 'INGREDIENT',
        material_sku_id: matId,
        item_name: itemName,
        reason_code: wstReason,
        qty_milli: qtyMilli,
        unit: 'kg',
        unit_cost_minor: Math.round(Number(wstCostKes || sku?.cost_price || 0) * 100),
      });
      setWstName('');
      onNotify('Wastage logged and posted to Shrinkage (5105).', 'ok');
      await loadBootstrap();
      onRefreshErp();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record wastage.', 'err');
    } finally {
      setBusy(false);
    }
  };

  const openTabs = useMemo(
    () => (data?.orders || []).filter((o) => o.tab_status !== 'SETTLED' && o.tab_status !== 'VOIDED'),
    [data]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Food &amp; Cafe Kitchen ERP
            </h2>
            <p className="text-xs text-slate-500">
              Recipes (BOM-linked), auto ingredient deduction, tables, split bills, KDS, shifts, wastage &amp; menu engineering
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadBootstrap()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2">
        {(
          [
            ['pos_tables', 'Tables, Tabs & Channels', UtensilsCrossed],
            ['kds', 'Kitchen Display (KDS)', Flame],
            ['recipes_combos', 'Recipes, Modifiers & Combos', ChefHat],
            ['reservations_menu', 'Reservations & Daily Menu', CalendarClock],
            ['shifts_wastage', 'Staff Shifts & Wastage', Users],
            ['analytics_rules', 'Menu Engineering & Variance', TrendingUp],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              subTab === id
                ? 'bg-[#0F5132] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* 1. TABLES, OPEN TABS, SPLIT BILLS & CHANNELS */}
      {subTab === 'pos_tables' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Floor Tables + New Order */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Floor Tables ({data?.tables.length || 0})
                </h3>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(data?.tables || []).map((t) => (
                  <Allow key={t.id} need="sales.create"><button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setOrdChannel('DINE_IN');
                      setOrdTableId(t.id);
                    }}
                    className={`rounded-lg border p-2 text-left text-xs transition-colors ${
                      ordTableId === t.id
                        ? 'border-[#0F5132] bg-emerald-50'
                        : t.status === 'AVAILABLE'
                          ? 'border-slate-200 bg-white hover:border-slate-300'
                          : 'border-amber-300 bg-amber-50'
                    }`}
                  >
                    <p className="font-bold text-slate-900">{t.table_code}</p>
                    <p className="text-[11px] text-slate-500">
                      {t.zone} · {t.seats}s
                    </p>
                    <span className="inline-block mt-1 text-[10px] font-semibold uppercase text-slate-700">
                      {t.status}
                    </span>
                  </button></Allow>
                ))}
              </div>
              {!isReadOnlyRole && (
                <Allow need="sales.create"><form onSubmit={handleSaveTable} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                  <input
                    value={tblCode}
                    onChange={(e) => setTblCode(e.target.value)}
                    placeholder="T1"
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    value={tblZone}
                    onChange={(e) => setTblZone(e.target.value)}
                    placeholder="Zone"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                  >
                    + Table
                  </button>
                </form></Allow>
              )}
            </div>

            {!isReadOnlyRole && (
              <Allow need="sales.create"><form onSubmit={handlePlaceOrder} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  New Order / Open Tab
                </h3>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as FoodOrderChannel[]).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setOrdChannel(ch)}
                      className={`py-1.5 rounded-lg text-xs font-semibold border ${
                        ordChannel === ch
                          ? 'bg-[#0F5132] text-white border-[#0F5132]'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {ch.replace('_', ' ')}
                    </button>
                  ))}
                </div>

                {ordChannel === 'DINE_IN' && (
                  <MazeSelect
                    value={ordTableId}
                    onChange={(e) => setOrdTableId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="">Walk-in / Counter Tab (No Table)</option>
                    {(data?.tables || []).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.table_code} · {t.zone} ({t.status})
                      </option>
                    ))}
                  </MazeSelect>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={ordGuestName}
                    onChange={(e) => setOrdGuestName(e.target.value)}
                    placeholder="Guest / Customer Name"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    value={ordGuestPhone}
                    onChange={(e) => setOrdGuestPhone(e.target.value)}
                    placeholder="Phone (07...)"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                </div>

                {ordChannel === 'DELIVERY' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={ordAddress}
                      onChange={(e) => setOrdAddress(e.target.value)}
                      placeholder="Delivery Address"
                      className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                    />
                    <input
                      value={ordRider}
                      onChange={(e) => setOrdRider(e.target.value)}
                      placeholder="Rider"
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                    />
                  </div>
                )}

                {ordChannel !== 'DINE_IN' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="number"
                      min="0"
                      value={ordPackagingFeeKes}
                      onChange={(e) => setOrdPackagingFeeKes(e.target.value)}
                      placeholder="Packaging KES"
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                    />
                    {ordChannel === 'DELIVERY' && (
                      <input
                        type="number"
                        min="0"
                        value={ordDeliveryFeeKes}
                        onChange={(e) => setOrdDeliveryFeeKes(e.target.value)}
                        placeholder="Delivery Fee KES"
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                      />
                    )}
                  </div>
                )}

                <div className="grid grid-cols-12 gap-2">
                  <MazeSelect
                    value={ordRecipeId}
                    onChange={(e) => {
                      setOrdRecipeId(e.target.value);
                      setOrdComboId('');
                    }}
                    className="col-span-6 px-2.5 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="">Select Dish Recipe...</option>
                    {(data?.recipes || []).map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.dish_name} ({fmtKes(r.menu_price_minor)})
                      </option>
                    ))}
                  </MazeSelect>
                  <MazeSelect
                    value={ordComboId}
                    onChange={(e) => {
                      setOrdComboId(e.target.value);
                      setOrdRecipeId('');
                    }}
                    className="col-span-4 px-2.5 py-2 rounded-lg border border-slate-200 text-xs bg-white"
                  >
                    <option value="">Or Combo...</option>
                    {(data?.combos || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({fmtKes(c.combo_price_minor)})
                      </option>
                    ))}
                  </MazeSelect>
                  <input
                    type="number"
                    min="1"
                    value={ordQty}
                    onChange={(e) => setOrdQty(e.target.value)}
                    className="col-span-2 px-2 py-2 rounded-lg border border-slate-200 text-xs text-center"
                  />
                </div>

                {(data?.modifiers || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(data?.modifiers || []).map((m) => {
                      const active = ordModIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setOrdModIds((prev) =>
                              active ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                            )
                          }
                          className={`px-2 py-1 rounded-md text-[11px] border ${
                            active
                              ? 'bg-amber-100 border-amber-400 text-amber-900 font-semibold'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          {m.modifier_name} (+{fmtKes(m.price_delta_minor)})
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleAddToCart}
                  className="w-full py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800"
                >
                  + Add Line to Order
                </button>

                {ordCart.length > 0 && (
                  <div className="space-y-1.5 rounded-lg bg-slate-50 p-2.5 text-xs">
                    {ordCart.map((c, idx) => (
                      <div key={idx} className="flex items-center justify-between">
                        <span>
                          {c.qty}x {c.label}
                        </span>
                        <span className="font-mono">
                          {fmtKes(c.unit_price_minor * c.qty)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1 text-xs">
                  <label className="inline-flex items-center gap-1.5 text-slate-700">
                    <input
                      type="checkbox"
                      checked={ordSettleNow}
                      onChange={(e) => setOrdSettleNow(e.target.checked)}
                    />
                    Settle &amp; Deduct Now
                  </label>
                  {ordSettleNow && (
                    <MazeSelect
                      value={ordPayMethod}
                      onChange={(e) => setOrdPayMethod(e.target.value as FoodPaymentMethod)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs bg-white"
                    >
                      <option value="mpesa">M-Pesa</option>
                      <option value="cash">Cash</option>
                      <option value="bank">Bank / Card</option>
                      <option value="credit">{t('vocab.creditDebt')}</option>
                    </MazeSelect>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={busy || ordCart.length === 0}
                  className="w-full py-2 rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] disabled:opacity-50 text-white text-xs font-bold"
                >
                  {ordSettleNow ? 'Place & Settle Order' : 'Send to Kitchen & Open Tab'}
                </button>
              </form></Allow>
            )}
          </div>

          {/* Right: Open Tabs, Split Bills & Recent Orders */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Open Tabs &amp; Split Bills ({openTabs.length})
              </h3>
              {openTabs.length === 0 && (
                <p className="text-xs text-slate-500">No open restaurant tabs right now.</p>
              )}
              <div className="space-y-3">
                {openTabs.map((ord) => (
                  <div key={ord.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900">{ord.order_no}</span>
                        <span className="ml-2 px-2 py-0.5 rounded bg-slate-100 text-[10px] font-semibold text-slate-700">
                          {ord.channel}
                        </span>
                        {ord.table_code && (
                          <span className="ml-1.5 text-xs text-amber-700 font-semibold">
                            Table {ord.table_code}
                          </span>
                        )}
                      </div>
                      <div className="text-right text-xs">
                        <p className="font-bold text-slate-900">
                          Balance: {fmtKes(ord.balance_minor)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Total {fmtKes(ord.total_minor)} · KDS {ord.kds_status}
                        </p>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 space-y-0.5">
                      {(ord.lines || []).map((ln) => (
                        <div key={ln.id} className="flex justify-between">
                          <span>
                            {ln.qty}x {ln.item_name}
                          </span>
                          <span className="font-mono">{fmtKes(ln.line_total_minor)}</span>
                        </div>
                      ))}
                    </div>

                    {/* Splits */}
                    {(ord.splits || []).length > 0 && (
                      <div className="rounded-lg bg-slate-50 p-2 space-y-1.5">
                        {(ord.splits || []).map((sp) => (
                          <div key={sp.id} className="flex items-center justify-between text-xs">
                            <span>
                              {sp.split_label} · {fmtKes(sp.amount_minor)} ({sp.status})
                            </span>
                            {sp.status === 'UNPAID' && !isReadOnlyRole && (
                              <Allow need="sales.create"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSettleOrder(ord.id, sp.id)}
                                className="px-2.5 py-1 rounded bg-[#0F5132] text-white text-[11px] font-semibold"
                              >
                                Pay Share
                              </button></Allow>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {!isReadOnlyRole && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="2"
                            max="12"
                            value={splitCounts[ord.id] || '2'}
                            onChange={(e) =>
                              setSplitCounts((p) => ({ ...p, [ord.id]: e.target.value }))
                            }
                            className="w-14 px-2 py-1 rounded border border-slate-200 text-xs text-center"
                          />
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSplitOrder(ord.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Scissors className="w-3 h-3" /> Split Bill
                          </button></Allow>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <MazeSelect
                            value={settleMethods[ord.id] || 'mpesa'}
                            onChange={(e) =>
                              setSettleMethods((p) => ({
                                ...p,
                                [ord.id]: e.target.value as FoodPaymentMethod,
                              }))
                            }
                            className="px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                          >
                            <option value="mpesa">M-Pesa</option>
                            <option value="cash">Cash</option>
                            <option value="bank">Bank / Card</option>
                            <option value="credit">Credit</option>
                          </MazeSelect>
                          <Allow need="sales.create"><button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSettleOrder(ord.id)}
                            className="px-3 py-1 rounded bg-[#0F5132] text-white text-xs font-semibold"
                          >
                            Settle Full Balance
                          </button></Allow>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. KITCHEN DISPLAY SCREEN (KDS) */}
      {subTab === 'kds' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data?.kds_tickets || []).length === 0 && (
            <div className="col-span-full rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              No kitchen tickets yet.
            </div>
          )}
          {(data?.kds_tickets || []).map((t) => {
            let parsedItems: Array<{ item_name: string; qty: number; modifiers?: Array<{ modifier_name: string }> }> = [];
            try {
              parsedItems = JSON.parse(t.items_json);
            } catch {
              parsedItems = [];
            }
            return (
              <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold text-slate-900">
                      {t.order_no} · {t.station}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {t.channel} {t.table_code ? `· Table ${t.table_code}` : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      t.status === 'READY'
                        ? 'bg-emerald-100 text-emerald-800'
                        : t.status === 'IN_PREP'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {t.status}
                  </span>
                </div>
                <div className="space-y-1 text-xs border-t border-b border-slate-100 py-2">
                  {parsedItems.map((it, i) => (
                    <div key={i}>
                      <span className="font-semibold">
                        {it.qty}x {it.item_name}
                      </span>
                      {it.modifiers && it.modifiers.length > 0 && (
                        <p className="text-[11px] text-amber-700 pl-3">
                          + {it.modifiers.map((m) => m.modifier_name).join(', ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
                {!isReadOnlyRole && t.status !== 'SERVED' && t.status !== 'CANCELLED' && (
                  <div className="flex flex-wrap gap-1.5">
                    {t.status === 'NEW' && (
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleKdsTransition(t.id, 'IN_PREP')}
                        className="flex-1 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold"
                      >
                        Start Prep
                      </button></Allow>
                    )}
                    {(t.status === 'NEW' || t.status === 'IN_PREP') && (
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleKdsTransition(t.id, 'READY')}
                        className="flex-1 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold"
                      >
                        Mark Ready
                      </button></Allow>
                    )}
                    {t.status === 'READY' && (
                      <Allow need="sales.create"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleKdsTransition(t.id, 'SERVED')}
                        className="flex-1 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                      >
                        Served
                      </button></Allow>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 3. RECIPES, MODIFIERS & COMBOS */}
      {subTab === 'recipes_combos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {!isReadOnlyRole && (
            <div className="lg:col-span-5 space-y-4">
              <Allow need="inventory.adjust"><form onSubmit={handleSaveRecipe} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Create Recipe (BOM Costing)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={rcpName}
                    onChange={(e) => setRcpName(e.target.value)}
                    placeholder="Dish Name (e.g. Nyama Choma Platter)"
                    className="sm:col-span-2 px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    value={rcpCat}
                    onChange={(e) => setRcpCat(e.target.value)}
                    placeholder="Category"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    value={rcpStation}
                    onChange={(e) => setRcpStation(e.target.value)}
                    placeholder="Station (HOT_KITCHEN / BAR)"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    step="0.1"
                    value={rcpYield}
                    onChange={(e) => setRcpYield(e.target.value)}
                    placeholder="Yield Qty"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    value={rcpYieldUnit}
                    onChange={(e) => setRcpYieldUnit(e.target.value)}
                    placeholder="Yield Unit"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    value={rcpPriceKes}
                    onChange={(e) => setRcpPriceKes(e.target.value)}
                    placeholder="Menu Price KES"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    value={rcpLabourKes}
                    onChange={(e) => setRcpLabourKes(e.target.value)}
                    placeholder="Batch Labour KES"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <p className="text-[11px] font-bold text-slate-700">Ingredients</p>
                  <div className="grid grid-cols-12 gap-1.5">
                    <MazeSelect
                      value={rcpIngSkuId}
                      onChange={(e) => setRcpIngSkuId(e.target.value)}
                      className="col-span-6 px-2 py-1.5 rounded border border-slate-200 text-xs bg-white"
                    >
                      <option value="">Custom / Pick SKU...</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </MazeSelect>
                    {!rcpIngSkuId && (
                      <input
                        value={rcpIngName}
                        onChange={(e) => setRcpIngName(e.target.value)}
                        placeholder="Ingredient Name"
                        className="col-span-6 px-2 py-1.5 rounded border border-slate-200 text-xs"
                      />
                    )}
                    <input
                      type="number"
                      step="0.001"
                      value={rcpIngQty}
                      onChange={(e) => setRcpIngQty(e.target.value)}
                      placeholder="Qty"
                      className="col-span-3 px-2 py-1.5 rounded border border-slate-200 text-xs"
                    />
                    <input
                      value={rcpIngUnit}
                      onChange={(e) => setRcpIngUnit(e.target.value)}
                      placeholder="Unit"
                      className="col-span-2 px-2 py-1.5 rounded border border-slate-200 text-xs"
                    />
                    <input
                      type="number"
                      value={rcpIngCostKes}
                      onChange={(e) => setRcpIngCostKes(e.target.value)}
                      placeholder="Cost/Unit KES"
                      className="col-span-4 px-2 py-1.5 rounded border border-slate-200 text-xs"
                    />
                    <button
                      type="button"
                      onClick={handleAddIngredient}
                      className="col-span-3 py-1.5 rounded bg-slate-800 text-white text-xs font-semibold"
                    >
                      + Ing
                    </button>
                  </div>
                  {rcpIngredients.map((ing, i) => (
                    <div key={i} className="flex justify-between text-xs bg-slate-50 px-2.5 py-1 rounded">
                      <span>
                        {ing.material_sku_name} ({(ing.qty_per_batch_milli / 1000).toFixed(3)} {ing.unit})
                      </span>
                      <span className="font-mono">{fmtKes(ing.std_unit_cost_minor)}/u</span>
                    </div>
                  ))}
                  {recipeCostPreview && (
                    <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2 text-xs text-emerald-900">
                      Unit Cost: <strong>{fmtKes(recipeCostPreview.unit_cost_minor)}</strong> · Food Cost:{' '}
                      <strong>{fmtPct(recipeCostPreview.food_cost_bps)}</strong> · Margin:{' '}
                      <strong>{fmtKes(recipeCostPreview.margin_minor)}</strong>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 rounded-lg bg-[#0F5132] text-white text-xs font-bold"
                >
                  Save Recipe &amp; Sync BOM
                </button>
              </form></Allow>

              <Allow need="inventory.adjust"><form onSubmit={handleSaveModifier} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Add Modifier / Extra
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={modGroup}
                    onChange={(e) => setModGroup(e.target.value)}
                    placeholder="Group (Toppings/Spice)"
                    className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                  />
                  <input
                    value={modName}
                    onChange={(e) => setModName(e.target.value)}
                    placeholder="Modifier (Extra Cheese)"
                    className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    value={modPriceKes}
                    onChange={(e) => setModPriceKes(e.target.value)}
                    placeholder="Price +KES"
                    className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                  />
                  <MazeSelect
                    value={modSkuId}
                    onChange={(e) => setModSkuId(e.target.value)}
                    className="px-2 py-1.5 rounded border border-slate-200 text-xs bg-white"
                  >
                    <option value="">No SKU deduction</option>
                    {skus.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                {modSkuId && (
                  <input
                    type="number"
                    step="0.001"
                    value={modQty}
                    onChange={(e) => setModQty(e.target.value)}
                    placeholder="Qty deducted per modifier"
                    className="w-full px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                  />
                )}
                <button type="submit" disabled={busy} className="w-full py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                  Save Modifier
                </button>
              </form></Allow>
            </div>
          )}

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Recipes &amp; Food Cost % ({data?.recipes.length || 0})
              </h3>
              <div className="space-y-2">
                {(data?.recipes || []).map((r) => (
                  <div key={r.id} className="rounded-lg border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-slate-900">
                        {r.dish_name}{' '}
                        <span className="text-[11px] font-normal text-slate-500">
                          ({r.category} · {r.station} · BOM {r.bom_id.slice(0, 10)})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Yield: {r.yield_qty} {r.yield_unit} · Ingredients: {(r.ingredients || []).length}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-bold text-slate-900">Menu {fmtKes(r.menu_price_minor)}</p>
                      <p className="text-[11px] text-emerald-700">
                        Cost {fmtKes(r.unit_cost_minor)} · Food Cost {fmtPct(r.food_cost_bps)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {!isReadOnlyRole && (data?.recipes.length || 0) > 0 && (
              <Allow need="inventory.adjust"><form onSubmit={handleSaveCombo} className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> Create Meal Combo
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={cmbName}
                    onChange={(e) => setCmbName(e.target.value)}
                    placeholder="Combo Name (e.g. Lunch Box)"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                  <input
                    type="number"
                    value={cmbPriceKes}
                    onChange={(e) => setCmbPriceKes(e.target.value)}
                    placeholder="Combo Price KES"
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(data?.recipes || []).map((r) => {
                    const picked = cmbRecipeIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() =>
                          setCmbRecipeIds((p) =>
                            picked ? p.filter((x) => x !== r.id) : [...p, r.id]
                          )
                        }
                        className={`px-2 py-1 rounded text-xs border ${
                          picked
                            ? 'bg-emerald-100 border-emerald-500 text-emerald-900 font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                        }`}
                      >
                        {r.dish_name}
                      </button>
                    );
                  })}
                </div>
                <button type="submit" disabled={busy} className="px-4 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold">
                  Save Combo
                </button>
              </form></Allow>
            )}
          </div>
        </div>
      )}

      {/* 4. RESERVATIONS & DAILY MENU */}
      {subTab === 'reservations_menu' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Table Reservations
            </h3>
            {!isReadOnlyRole && (
              <Allow need="sales.create"><form onSubmit={handleCreateReservation} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pb-3 border-b border-slate-100">
                <input
                  value={resGuest}
                  onChange={(e) => setResGuest(e.target.value)}
                  placeholder="Guest Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <input
                  value={resPhone}
                  onChange={(e) => setResPhone(e.target.value)}
                  placeholder="Phone"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <input
                  type="date"
                  value={resDate}
                  onChange={(e) => setResDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <input
                  value={resSlot}
                  onChange={(e) => setResSlot(e.target.value)}
                  placeholder="19:30"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <input
                  type="number"
                  min="1"
                  value={resParty}
                  onChange={(e) => setResParty(e.target.value)}
                  placeholder="Party Size"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <MazeSelect
                  value={resTableId}
                  onChange={(e) => setResTableId(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="">Auto-assign Table</option>
                  {(data?.tables || []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.table_code} ({t.seats} seats)
                    </option>
                  ))}
                </MazeSelect>
                <button type="submit" disabled={busy} className="sm:col-span-2 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold">
                  Book Table
                </button>
              </form></Allow>
            )}
            <div className="space-y-2">
              {(data?.reservations || []).map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {r.guest_name} ({r.party_size} guests)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {r.reservation_date} {r.slot_time} · {r.table_code || 'Unassigned'} · {r.status}
                    </p>
                  </div>
                  {!isReadOnlyRole && r.status === 'BOOKED' && (
                    <div className="flex gap-1">
                      <Allow need="sales.create"><button
                        type="button"
                        onClick={() => void handleResStatus(r.id, 'SEATED')}
                        className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                      >
                        Seat
                      </button></Allow>
                      <Allow need="sales.create"><button
                        type="button"
                        onClick={() => void handleResStatus(r.id, 'CANCELLED')}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px]"
                      >
                        Cancel
                      </button></Allow>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Daily Menu &amp; 86&apos;d Control
            </h3>
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form onSubmit={handleSaveDailyMenu} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pb-3 border-b border-slate-100">
                <input
                  type="date"
                  value={dmDate}
                  onChange={(e) => setDmDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <MazeSelect
                  value={dmPart}
                  onChange={(e) => setDmPart(e.target.value as FoodDayPart)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="ALL_DAY">All Day</option>
                  <option value="BREAKFAST">Breakfast</option>
                  <option value="LUNCH">Lunch</option>
                  <option value="DINNER">Dinner</option>
                </MazeSelect>
                <input
                  value={dmTitle}
                  onChange={(e) => setDmTitle(e.target.value)}
                  placeholder="Menu Title"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <MazeSelect
                  value={dmRecipeId}
                  onChange={(e) => setDmRecipeId(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="">Select Dish...</option>
                  {(data?.recipes || []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.dish_name}
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="number"
                  value={dmPlanned}
                  onChange={(e) => setDmPlanned(e.target.value)}
                  placeholder="Planned Portions"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <label className="sm:col-span-2 inline-flex items-center gap-1.5 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={dmIs86}
                    onChange={(e) => setDmIs86(e.target.checked)}
                  />
                  Mark 86&apos;d (Unavailable for Ordering)
                </label>
                <button type="submit" disabled={busy} className="sm:col-span-2 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                  Publish / Update Daily Menu Item
                </button>
              </form></Allow>
            )}
            <div className="space-y-2">
              {(data?.daily_menus || []).map((dm) => (
                <div key={dm.id} className="rounded-lg border border-slate-200 p-2.5 text-xs space-y-1">
                  <p className="font-bold text-slate-900">
                    {dm.title} ({dm.menu_date} · {dm.day_part})
                  </p>
                  {(dm.items || []).map((it) => (
                    <div key={it.id} className="flex justify-between text-[11px] text-slate-600">
                      <span>
                        {it.item_name} {it.is_86 ? '(86’d)' : ''}
                      </span>
                      <span>
                        {it.sold_portions}/{it.planned_portions} portions
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 5. STAFF SHIFTS & WASTAGE */}
      {subTab === 'shifts_wastage' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> Kitchen &amp; Floor Staff Shifts
            </h3>
            {!isReadOnlyRole && (
              <Allow need="shifts.manage"><form onSubmit={handleSaveShift} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pb-3 border-b border-slate-100">
                <input
                  value={shfName}
                  onChange={(e) => setShfName(e.target.value)}
                  placeholder="Staff Name *"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <MazeSelect
                  value={shfRole}
                  onChange={(e) => setShfRole(e.target.value as FoodStaffRoleStation)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="CHEF">Chef</option>
                  <option value="SOUS_CHEF">Sous Chef</option>
                  <option value="BARISTA">Barista</option>
                  <option value="WAITER">Waiter</option>
                  <option value="CASHIER">Cashier</option>
                  <option value="RIDER">Delivery Rider</option>
                </MazeSelect>
                <input
                  type="date"
                  value={shfDate}
                  onChange={(e) => setShfDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <div className="flex gap-1">
                  <input
                    value={shfStart}
                    onChange={(e) => setShfStart(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded border border-slate-200 text-xs"
                  />
                  <input
                    value={shfEnd}
                    onChange={(e) => setShfEnd(e.target.value)}
                    className="w-1/2 px-2 py-1.5 rounded border border-slate-200 text-xs"
                  />
                </div>
                <button type="submit" disabled={busy} className="sm:col-span-2 py-1.5 rounded-lg bg-[#0F5132] text-white text-xs font-semibold">
                  Schedule Shift
                </button>
              </form></Allow>
            )}
            <div className="space-y-2">
              {(data?.staff_shifts || []).map((s) => (
                <div key={s.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {s.staff_name} · {s.role_station}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {s.shift_date} {s.scheduled_start}-{s.scheduled_end} · {s.status}
                    </p>
                  </div>
                  {!isReadOnlyRole && s.status !== 'COMPLETED' && (
                    <Allow need="shifts.manage"><button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleShiftAction(s.id, s.status === 'ACTIVE' ? 'CLOCK_OUT' : 'CLOCK_IN')
                      }
                      className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold"
                    >
                      {s.status === 'ACTIVE' ? 'Clock Out' : 'Clock In'}
                    </button></Allow>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
              <Trash2 className="w-3.5 h-3.5 text-red-600" /> Kitchen Wastage (GL 5105)
            </h3>
            {!isReadOnlyRole && (
              <Allow need="inventory.adjust"><form onSubmit={handleRecordWastage} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pb-3 border-b border-slate-100">
                <MazeSelect
                  value={wstSkuId}
                  onChange={(e) => setWstSkuId(e.target.value)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="">Custom / Pick Ingredient SKU...</option>
                  {skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={wstReason}
                  onChange={(e) => setWstReason(e.target.value as FoodWastageReasonCode)}
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs bg-white"
                >
                  <option value="SPOILAGE">Spoilage</option>
                  <option value="BURNT_PREP">Burnt / Prep Error</option>
                  <option value="CUSTOMER_RETURN">Customer Return</option>
                  <option value="DROPPED">Dropped / Spilled</option>
                  <option value="EXPIRED">Expired</option>
                </MazeSelect>
                {!wstSkuId && (
                  <input
                    value={wstName}
                    onChange={(e) => setWstName(e.target.value)}
                    placeholder="Item Name *"
                    className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                  />
                )}
                <input
                  type="number"
                  step="0.001"
                  value={wstQty}
                  onChange={(e) => setWstQty(e.target.value)}
                  placeholder="Qty (kg/units)"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <input
                  type="number"
                  value={wstCostKes}
                  onChange={(e) => setWstCostKes(e.target.value)}
                  placeholder="Unit Cost KES"
                  className="px-2.5 py-1.5 rounded border border-slate-200 text-xs"
                />
                <button type="submit" disabled={busy} className="sm:col-span-2 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold">
                  Record Wastage &amp; Post 5105 Journal
                </button>
              </form></Allow>
            )}
            <div className="space-y-2">
              {(data?.wastage || []).map((w) => (
                <div key={w.id} className="rounded-lg border border-slate-200 p-2.5 flex justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">
                      {w.item_name} ({w.reason_code})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {w.wastage_date} · {(w.qty_milli / 1000).toFixed(3)} {w.unit}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-red-700">
                    -{fmtKes(w.loss_value_minor)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. MENU ENGINEERING, THEORETICAL VS ACTUAL & TAX/POLICY RULES */}
      {subTab === 'analytics_rules' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Menu Engineering (Popularity vs Contribution Margin)
            </h3>
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full min-w-[460px] text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 whitespace-nowrap">Dish</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Sold</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Popularity</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Unit Margin</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Food Cost %</th>
                    <th className="py-2 text-right whitespace-nowrap">Quadrant</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.menu_engineering.items || []).map((it) => (
                    <tr key={it.recipe_id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-semibold text-slate-900 whitespace-nowrap">{it.dish_name}</td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{it.qty_sold}</td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{fmtPct(it.popularity_bps)}</td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{fmtKes(it.contribution_margin_minor)}</td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">{fmtPct(it.food_cost_bps)}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-slate-100 font-bold text-[10px] inline-block whitespace-nowrap">
                          {it.quadrant}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Theoretical vs Actual Ingredient Consumption
            </h3>
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full min-w-[460px] text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 whitespace-nowrap">Ingredient</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Theoretical</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Actual + Waste</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">Variance Qty</th>
                    <th className="py-2 text-right whitespace-nowrap">Variance Value</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.theoretical_vs_actual || []).map((row) => (
                    <tr key={row.material_sku_id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                        {row.material_sku_name} ({row.unit})
                      </td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">
                        {(row.theoretical_qty_milli / 1000).toFixed(3)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">
                        {(row.total_actual_qty_milli / 1000).toFixed(3)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono whitespace-nowrap">
                        {(row.variance_qty_milli / 1000).toFixed(3)}
                      </td>
                      <td className="py-2 text-right font-mono font-semibold whitespace-nowrap">
                        {fmtKes(row.variance_cost_minor)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Effective-Dated Tax &amp; Policy Rules
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              {(data?.tax_rules || []).map((tr) => (
                <div
                  key={tr.id}
                  className="rounded-lg border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <span className="min-w-0 flex-1 break-words text-slate-800">
                    {tr.tax_code} · {tr.label} ({fmtPct(tr.rate_bps)})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0 self-start sm:self-center whitespace-nowrap">
                    {tr.verification_status}
                  </span>
                </div>
              ))}
              {(data?.policies || []).map((pr) => (
                <div
                  key={pr.id}
                  className="rounded-lg border border-slate-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <span className="min-w-0 flex-1 break-words text-slate-800">
                    {pr.rule_key}: {pr.value_text || pr.value_int} ({pr.unit})
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0 self-start sm:self-center whitespace-nowrap">
                    {pr.verification_status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
