import { computePersonalFinanceInsights } from '../shared/personalFinance/engine.ts';
import type {
  PersonalFinanceWorkerRequest,
  PersonalFinanceWorkerResponse,
} from '../shared/personalFinance/types.ts';

export function handlePersonalFinanceWorkerMessage(
  req: PersonalFinanceWorkerRequest
): PersonalFinanceWorkerResponse {
  try {
    if (req.type === 'COMPUTE_PERSONAL_FINANCE_INSIGHTS') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: computePersonalFinanceInsights(req.payload),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS',
      ok: false,
      error: `Unsupported Personal Finance worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Personal Finance Web Worker computation failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<PersonalFinanceWorkerRequest>) => void) | null;
        postMessage: (msg: PersonalFinanceWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<PersonalFinanceWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handlePersonalFinanceWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
