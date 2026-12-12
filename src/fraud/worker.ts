import { runAllFraudDetectors } from '../shared/fraud/detectors.ts';
import type { FraudWorkerRequest, FraudWorkerResponse } from '../shared/fraud/types.ts';

export function handleFraudWorkerMessage(req: FraudWorkerRequest): FraudWorkerResponse {
  try {
    if (req.type === 'RUN_FRAUD_SCAN') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: runAllFraudDetectors(req.dataset, req.rules),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'RUN_FRAUD_SCAN',
      ok: false,
      error: `Unsupported Fraud Engine worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error: err instanceof Error ? err.message : 'Fraud & Anomaly Web Worker scan failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<FraudWorkerRequest>) => void) | null;
        postMessage: (msg: FraudWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<FraudWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleFraudWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
