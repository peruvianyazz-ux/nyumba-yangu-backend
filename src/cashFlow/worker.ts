import { computeCashFlowForecast } from '../shared/cashFlow/engine.ts';
import type {
  CashFlowWorkerRequest,
  CashFlowWorkerResponse,
} from '../shared/cashFlow/types.ts';

export function handleCashFlowWorkerMessage(
  req: CashFlowWorkerRequest
): CashFlowWorkerResponse {
  try {
    if (req.type === 'COMPUTE_CASH_FLOW_FORECAST') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: computeCashFlowForecast(req.payload),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'COMPUTE_CASH_FLOW_FORECAST',
      ok: false,
      error: `Unsupported Cash Flow worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error:
        err instanceof Error ? err.message : 'Cash Flow Web Worker computation failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<CashFlowWorkerRequest>) => void) | null;
        postMessage: (msg: CashFlowWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<CashFlowWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleCashFlowWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
