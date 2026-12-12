import {
  computeCashTrendForWorker,
  evaluateForecastRiskForWorker,
  rankSkusAbcForWorker,
  summarizeAggregatesForWorker,
} from '../shared/analytics/engine.ts';
import { generateGranularSalesForecasts } from './forecast.ts';
import { computePricingCustomerAnalyticsSuite } from '../shared/pricingCustomerAnalytics/engine.ts';
import type {
  AnalyticsWorkerRequest,
  AnalyticsWorkerResponse,
} from '../shared/analytics/types.ts';

export function handleAnalyticsWorkerMessage(
  req: AnalyticsWorkerRequest
): AnalyticsWorkerResponse {
  try {
    switch (req.type) {
      case 'SUMMARIZE_AGGREGATES':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: summarizeAggregatesForWorker(req.payload),
        };
      case 'RANK_SKUS_ABC':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: rankSkusAbcForWorker(req.payload.skuRows, req.payload.daysObserved),
        };
      case 'EVALUATE_FORECAST_RISK':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: evaluateForecastRiskForWorker(req.payload),
        };
      case 'COMPUTE_CASH_TREND':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: computeCashTrendForWorker(req.payload),
        };
      case 'RUN_TS_FORECASTS':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: generateGranularSalesForecasts(req.payload),
        };
      case 'RUN_PRICING_CUSTOMER_ANALYTICS':
        return {
          id: req.id,
          type: req.type,
          ok: true,
          result: computePricingCustomerAnalyticsSuite(req.payload),
        };
      default: {
        const neverReq = req as { id?: string; type?: string };
        return {
          id: String(neverReq.id || ''),
          type: 'SUMMARIZE_AGGREGATES',
          ok: false,
          error: `Unsupported worker message type: ${String(neverReq.type)}`,
        };
      }
    }
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error: err instanceof Error ? err.message : 'Analytics worker computation failed.',
    };
  }
}

const workerScope = typeof self !== 'undefined' ? (self as unknown as {
  onmessage: ((ev: MessageEvent<AnalyticsWorkerRequest>) => void) | null;
  postMessage: (msg: AnalyticsWorkerResponse) => void;
}) : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<AnalyticsWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleAnalyticsWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
