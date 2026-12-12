import type {
  PricingCustomerAnalyticsSuite,
  PricingCustomerDatasetInput,
} from '../pricingCustomerAnalytics/types.ts';

export type AnalyticsScope = 'analytics:read' | 'analytics:ingest';

export type ForecastEntityType = 'sku' | 'category' | 'branch' | 'cash_branch' | 'business';

export type ForecastGranularity = 'day' | 'week' | 'month';

export type CalendarRuleEventType = 'public_holiday' | 'school_term' | 'month_end';

export type ModelRegistryStatus = 'SHADOW' | 'ACTIVE' | 'DEPRECATED';

export interface DailySkuBranchSummaryRow {
  business_id: string;
  branch_id: string;
  business_date: string;
  sku_id: string;
  sku_name: string;
  category: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  qty_adjusted: number;
  revenue_minor: number;
  cogs_minor: number;
  discount_minor: number;
  tax_minor: number;
  gross_profit_minor: number;
  tx_count: number;
  updated_at: string;
}

export interface DailyCategorySummaryRow {
  business_id: string;
  branch_id: string;
  business_date: string;
  category: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  qty_adjusted: number;
  revenue_minor: number;
  cogs_minor: number;
  discount_minor: number;
  tax_minor: number;
  gross_profit_minor: number;
  tx_count: number;
  updated_at: string;
}

export interface DailyCashSummaryRow {
  business_id: string;
  branch_id: string;
  business_date: string;
  cash_in_minor: number;
  mpesa_in_minor: number;
  card_in_minor: number;
  bank_in_minor: number;
  wallet_in_minor: number;
  credit_issued_minor: number;
  cash_out_minor: number;
  mpesa_out_minor: number;
  bank_out_minor: number;
  net_cash_flow_minor: number;
  tx_count: number;
  updated_at: string;
}

export interface ModelRegistryRecord {
  id: string;
  business_id: string;
  model_id: string;
  version: string;
  trained_on_start: string;
  trained_on_end: string;
  parameters_json: string;
  validation_metrics_json: string;
  status: ModelRegistryStatus;
  created_by: string | null;
  created_at: string;
}

export interface ForecastCalendarRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  event_type: CalendarRuleEventType;
  name: string;
  effective_from: string;
  effective_to: string | null;
  weight: number;
  verification_status: 'NEEDS_VERIFICATION' | 'VERIFIED';
  active: boolean;
  notes?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ForecastRecord {
  id: string;
  business_id: string;
  branch_id: string;
  entity_type: ForecastEntityType;
  entity_id: string;
  granularity?: ForecastGranularity;
  horizon: number;
  forecast_date: string;
  p10: number;
  p50: number;
  p90: number;
  model_id: string;
  model_version: string;
  selected_model?: string | null;
  backtest_mape?: number | null;
  backtest_wape?: number | null;
  stockout_days_corrected?: number;
  generated_at: string;
}

export interface AnalyticsApiKeyRecord {
  id: string;
  business_id: string;
  branch_id: string | null;
  name: string;
  key_prefix: string;
  scopes: AnalyticsScope[];
  active: boolean;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_by: string;
  created_at: string;
}

export interface AnalyticsEventLineItem {
  sku_id: string;
  sku_name?: string;
  category?: string;
  qty: number;
  revenue_minor?: number;
  cogs_minor?: number;
  discount_minor?: number;
  tax_minor?: number;
  gross_profit_minor?: number;
  restocked_qty?: number;
  adjusted_qty?: number;
  returned_qty?: number;
}

export interface AnalyticsCashBreakdown {
  cash_in_minor?: number;
  mpesa_in_minor?: number;
  card_in_minor?: number;
  bank_in_minor?: number;
  wallet_in_minor?: number;
  credit_issued_minor?: number;
  cash_out_minor?: number;
  mpesa_out_minor?: number;
  bank_out_minor?: number;
}

export interface AnalyticsAggregateEventInput {
  event_type:
    | 'SALE_POSTED'
    | 'COMMERCE_ORDER_POSTED'
    | 'COMMERCE_RETURN_POSTED'
    | 'RESTOCK_POSTED'
    | 'INVENTORY_MOVEMENT_POSTED'
    | 'CASH_JOURNAL_POSTED';
  event_id: string;
  business_id: string;
  branch_id: string;
  business_date: string;
  lines?: AnalyticsEventLineItem[];
  cash?: AnalyticsCashBreakdown;
  tx_count_delta?: number;
}

export interface SkuBranchDelta {
  business_id: string;
  branch_id: string;
  business_date: string;
  sku_id: string;
  sku_name: string;
  category: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  qty_adjusted: number;
  revenue_minor: number;
  cogs_minor: number;
  discount_minor: number;
  tax_minor: number;
  gross_profit_minor: number;
  tx_count: number;
}

export interface CategoryDelta {
  business_id: string;
  branch_id: string;
  business_date: string;
  category: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  qty_adjusted: number;
  revenue_minor: number;
  cogs_minor: number;
  discount_minor: number;
  tax_minor: number;
  gross_profit_minor: number;
  tx_count: number;
}

export interface CashDelta {
  business_id: string;
  branch_id: string;
  business_date: string;
  cash_in_minor: number;
  mpesa_in_minor: number;
  card_in_minor: number;
  bank_in_minor: number;
  wallet_in_minor: number;
  credit_issued_minor: number;
  cash_out_minor: number;
  mpesa_out_minor: number;
  bank_out_minor: number;
  net_cash_flow_minor: number;
  tx_count: number;
}

export interface SkuStockSnapshot {
  sku_id: string;
  sku_name?: string;
  category?: string;
  branch_id?: string;
  qty_on_hand: number;
  reorder_level?: number;
}

export interface AnalyticsSummaryMetrics {
  total_revenue_minor: number;
  total_cogs_minor: number;
  total_discount_minor: number;
  total_tax_minor: number;
  total_gross_profit_minor: number;
  gross_margin_bps: number;
  total_qty_sold: number;
  total_qty_returned: number;
  total_qty_restocked: number;
  total_cash_inflow_minor: number;
  total_cash_outflow_minor: number;
  net_cash_flow_minor: number;
  total_transactions: number;
  active_sku_count: number;
  active_category_count: number;
  top_categories: Array<{
    category: string;
    revenue_minor: number;
    gross_profit_minor: number;
    qty_sold: number;
    share_bps: number;
  }>;
}

export interface SkuAbcRankingRow {
  sku_id: string;
  sku_name: string;
  category: string;
  branch_id: string;
  qty_sold: number;
  qty_returned: number;
  qty_restocked: number;
  revenue_minor: number;
  cogs_minor: number;
  gross_profit_minor: number;
  gross_margin_bps: number;
  revenue_share_bps: number;
  cumulative_share_bps: number;
  abc_class: 'A' | 'B' | 'C';
  avg_daily_units: number;
}

export interface ForecastRiskRow {
  forecast_id: string;
  entity_type: ForecastEntityType;
  entity_id: string;
  branch_id: string;
  horizon: number;
  forecast_date: string;
  p10: number;
  p50: number;
  p90: number;
  model_id: string;
  model_version: string;
  stock_on_hand: number | null;
  reorder_level: number | null;
  projected_stock_gap_p50: number | null;
  projected_stock_gap_p90: number | null;
  uncertainty_ratio: number;
  risk_level: 'CRITICAL' | 'WATCH' | 'HEALTHY' | 'INFO';
}

export interface CashTrendResult {
  avg_daily_inflow_minor: number;
  avg_daily_outflow_minor: number;
  avg_daily_net_minor: number;
  volatility_minor: number;
  daily_series: Array<{
    business_date: string;
    inflow_minor: number;
    outflow_minor: number;
    net_cash_flow_minor: number;
    rolling_7d_net_minor: number;
  }>;
  forecast_band: Array<{
    forecast_date: string;
    horizon: number;
    p10: number;
    p50: number;
    p90: number;
  }>;
}

export interface ClientForecastIntervalRow {
  entity_type: 'sku' | 'category' | 'branch' | 'business';
  entity_id: string;
  entity_label?: string;
  branch_id: string;
  granularity: ForecastGranularity;
  period_key: string;
  forecast_date: string;
  horizon: number;
  p10: number;
  p50: number;
  p90: number;
  is_monetary: boolean;
  selected_model: string;
  backtest_wape: number;
  backtest_mape: number;
  stockout_days_corrected: number;
}

export interface ClientForecastSuiteResult {
  generated_at: string;
  forecasts: ClientForecastIntervalRow[];
  series_summaries: Array<{
    entity_type: 'sku' | 'category' | 'branch' | 'business';
    entity_id: string;
    entity_label?: string;
    branch_id: string;
    selected_model: string;
    backtest_wape: number;
    backtest_mape: number;
    stockout_days_corrected: number;
    history_days: number;
    candidates: Array<{
      model: string;
      wape: number;
      mape: number;
      mae: number;
      coverage80: number;
    }>;
  }>;
}

export type AnalyticsWorkerRequest =
  | {
      id: string;
      type: 'SUMMARIZE_AGGREGATES';
      payload: {
        skuRows: DailySkuBranchSummaryRow[];
        categoryRows: DailyCategorySummaryRow[];
        cashRows: DailyCashSummaryRow[];
      };
    }
  | {
      id: string;
      type: 'RANK_SKUS_ABC';
      payload: {
        skuRows: DailySkuBranchSummaryRow[];
        daysObserved?: number;
      };
    }
  | {
      id: string;
      type: 'EVALUATE_FORECAST_RISK';
      payload: {
        forecasts: ForecastRecord[];
        stockLevels: SkuStockSnapshot[];
      };
    }
  | {
      id: string;
      type: 'COMPUTE_CASH_TREND';
      payload: {
        cashRows: DailyCashSummaryRow[];
        forecasts: ForecastRecord[];
      };
    }
  | {
      id: string;
      type: 'RUN_TS_FORECASTS';
      payload: {
        skuRows: DailySkuBranchSummaryRow[];
        categoryRows: DailyCategorySummaryRow[];
        stockLevels?: SkuStockSnapshot[];
        calendarRules?: ForecastCalendarRuleRecord[];
        horizonDays?: number;
        maxSkus?: number;
      };
    }
  | {
      id: string;
      type: 'RUN_PRICING_CUSTOMER_ANALYTICS';
      payload: PricingCustomerDatasetInput;
    };

export type AnalyticsWorkerResponse =
  | {
      id: string;
      type: 'SUMMARIZE_AGGREGATES';
      ok: true;
      result: AnalyticsSummaryMetrics;
    }
  | {
      id: string;
      type: 'RANK_SKUS_ABC';
      ok: true;
      result: SkuAbcRankingRow[];
    }
  | {
      id: string;
      type: 'EVALUATE_FORECAST_RISK';
      ok: true;
      result: ForecastRiskRow[];
    }
  | {
      id: string;
      type: 'COMPUTE_CASH_TREND';
      ok: true;
      result: CashTrendResult;
    }
  | {
      id: string;
      type: 'RUN_TS_FORECASTS';
      ok: true;
      result: ClientForecastSuiteResult;
    }
  | {
      id: string;
      type: 'RUN_PRICING_CUSTOMER_ANALYTICS';
      ok: true;
      result: PricingCustomerAnalyticsSuite;
    }
  | {
      id: string;
      type: AnalyticsWorkerRequest['type'];
      ok: false;
      error: string;
    };
