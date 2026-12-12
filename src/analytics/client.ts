import { handleAnalyticsWorkerMessage } from './worker.ts';
import type {
  AnalyticsSummaryMetrics,
  AnalyticsWorkerRequest,
  AnalyticsWorkerResponse,
  CashTrendResult,
  ClientForecastSuiteResult,
  DailyCashSummaryRow,
  DailyCategorySummaryRow,
  DailySkuBranchSummaryRow,
  ForecastCalendarRuleRecord,
  ForecastRecord,
  ForecastRiskRow,
  SkuAbcRankingRow,
  SkuStockSnapshot,
} from '../shared/analytics/types.ts';
import type {
  PricingCustomerAnalyticsSuite,
  PricingCustomerDatasetInput,
} from '../shared/pricingCustomerAnalytics/types.ts';

type PendingResolver = {
  resolve: (res: AnalyticsWorkerResponse) => void;
  reject: (err: Error) => void;
};

export class AnalyticsWorkerClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingResolver>();
  private seq = 0;
  private disposed = false;

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (event: MessageEvent<AnalyticsWorkerResponse>) => {
          const msg = event.data;
          if (!msg || typeof msg.id !== 'string') return;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          entry.resolve(msg);
        };
        this.worker.onerror = () => {
          // Reject pending requests and fall back to synchronous execution on subsequent calls
          for (const [id, entry] of this.pending.entries()) {
            this.pending.delete(id);
            entry.reject(new Error('Analytics Web Worker encountered an error.'));
          }
          this.worker?.terminate();
          this.worker = null;
        };
      } catch {
        this.worker = null;
      }
    }
  }

  private nextId(): string {
    this.seq += 1;
    return `aw_${Date.now().toString(36)}_${this.seq}`;
  }

  async send<TRes extends AnalyticsWorkerResponse>(
    buildReq: (id: string) => AnalyticsWorkerRequest
  ): Promise<TRes> {
    if (this.disposed) {
      throw new Error('AnalyticsWorkerClient has been disposed.');
    }
    const req = buildReq(this.nextId());
    if (!this.worker) {
      const syncRes = handleAnalyticsWorkerMessage(req);
      if (!syncRes.ok) {
        throw new Error(syncRes.error);
      }
      return syncRes as TRes;
    }

    const res = await new Promise<AnalyticsWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          // Graceful fallback if worker stalls
          resolve(handleAnalyticsWorkerMessage(req));
        }
      }, 4000);

      this.pending.set(req.id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.worker!.postMessage(req);
    });

    if (!res.ok) {
      throw new Error(res.error);
    }
    return res as TRes;
  }

  async summarizeAggregates(payload: {
    skuRows: DailySkuBranchSummaryRow[];
    categoryRows: DailyCategorySummaryRow[];
    cashRows: DailyCashSummaryRow[];
  }): Promise<AnalyticsSummaryMetrics> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'SUMMARIZE_AGGREGATES'; ok: true }>
    >((id) => ({ id, type: 'SUMMARIZE_AGGREGATES', payload }));
    return res.result;
  }

  async rankSkusAbc(
    skuRows: DailySkuBranchSummaryRow[],
    daysObserved?: number
  ): Promise<SkuAbcRankingRow[]> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'RANK_SKUS_ABC'; ok: true }>
    >((id) => ({ id, type: 'RANK_SKUS_ABC', payload: { skuRows, daysObserved } }));
    return res.result;
  }

  async evaluateForecastRisk(
    forecasts: ForecastRecord[],
    stockLevels: SkuStockSnapshot[]
  ): Promise<ForecastRiskRow[]> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'EVALUATE_FORECAST_RISK'; ok: true }>
    >((id) => ({
      id,
      type: 'EVALUATE_FORECAST_RISK',
      payload: { forecasts, stockLevels },
    }));
    return res.result;
  }

  async computeCashTrend(
    cashRows: DailyCashSummaryRow[],
    forecasts: ForecastRecord[]
  ): Promise<CashTrendResult> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'COMPUTE_CASH_TREND'; ok: true }>
    >((id) => ({
      id,
      type: 'COMPUTE_CASH_TREND',
      payload: { cashRows, forecasts },
    }));
    return res.result;
  }

  async runTsForecasts(payload: {
    skuRows: DailySkuBranchSummaryRow[];
    categoryRows: DailyCategorySummaryRow[];
    stockLevels?: SkuStockSnapshot[];
    calendarRules?: ForecastCalendarRuleRecord[];
    horizonDays?: number;
    maxSkus?: number;
  }): Promise<ClientForecastSuiteResult> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'RUN_TS_FORECASTS'; ok: true }>
    >((id) => ({
      id,
      type: 'RUN_TS_FORECASTS',
      payload,
    }));
    return res.result;
  }

  async runPricingCustomerAnalytics(
    payload: PricingCustomerDatasetInput
  ): Promise<PricingCustomerAnalyticsSuite> {
    const res = await this.send<
      Extract<AnalyticsWorkerResponse, { type: 'RUN_PRICING_CUSTOMER_ANALYTICS'; ok: true }>
    >((id) => ({
      id,
      type: 'RUN_PRICING_CUSTOMER_ANALYTICS',
      payload,
    }));
    return res.result;
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error('AnalyticsWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
