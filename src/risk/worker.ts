import { computeRiskEngine, runRiskStressTest } from '../shared/risk/engine.ts';
import type { RiskWorkerRequest, RiskWorkerResponse } from '../shared/risk/types.ts';

export function handleRiskWorkerMessage(req: RiskWorkerRequest): RiskWorkerResponse {
  try {
    if (req.type === 'COMPUTE_RISK_ENGINE') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: computeRiskEngine(req.payload, req.shocks),
      };
    }
    if (req.type === 'RUN_STRESS_TEST') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: runRiskStressTest(req.payload, req.baseline, req.shocks),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'COMPUTE_RISK_ENGINE',
      ok: false,
      error: `Unsupported Risk Engine worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error: err instanceof Error ? err.message : 'Risk Engine Web Worker computation failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<RiskWorkerRequest>) => void) | null;
        postMessage: (msg: RiskWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<RiskWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleRiskWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
