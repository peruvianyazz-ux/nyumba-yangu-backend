import {
  runMonteCarloSimulation,
  runWhatIfComparison,
} from './montecarlo.ts';
import type {
  MonteCarloWorkerRequest,
  MonteCarloWorkerResponse,
} from '../shared/simulationLab/types.ts';

export function handleMonteCarloWorkerMessage(
  req: MonteCarloWorkerRequest
): MonteCarloWorkerResponse {
  try {
    if (req.type === 'RUN_MONTE_CARLO') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: runMonteCarloSimulation(req.twin, req.options),
      };
    }
    if (req.type === 'RUN_WHAT_IF_COMPARISON') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: runWhatIfComparison(req.twin, req.levers, req.options),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'RUN_MONTE_CARLO',
      ok: false,
      error: `Unsupported Monte Carlo worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Monte Carlo Web Worker simulation failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<MonteCarloWorkerRequest>) => void) | null;
        postMessage: (msg: MonteCarloWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<MonteCarloWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleMonteCarloWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
