import { computeInventoryScience } from '../shared/inventoryScience/engine.ts';
import type {
  InventoryScienceWorkerRequest,
  InventoryScienceWorkerResponse,
} from '../shared/inventoryScience/types.ts';

export function handleInventoryScienceWorkerMessage(
  req: InventoryScienceWorkerRequest
): InventoryScienceWorkerResponse {
  try {
    if (req.type === 'COMPUTE_INVENTORY_SCIENCE') {
      return {
        id: req.id,
        type: req.type,
        ok: true,
        result: computeInventoryScience(req.payload),
      };
    }
    const neverReq = req as { id?: string; type?: string };
    return {
      id: String(neverReq.id || ''),
      type: 'COMPUTE_INVENTORY_SCIENCE',
      ok: false,
      error: `Unsupported Inventory Science worker message: ${String(neverReq.type)}`,
    };
  } catch (err) {
    return {
      id: req.id,
      type: req.type,
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Inventory Science Web Worker computation failed.',
    };
  }
}

const workerScope =
  typeof self !== 'undefined'
    ? (self as unknown as {
        onmessage: ((ev: MessageEvent<InventoryScienceWorkerRequest>) => void) | null;
        postMessage: (msg: InventoryScienceWorkerResponse) => void;
      })
    : null;

if (workerScope && typeof workerScope.postMessage === 'function') {
  workerScope.onmessage = (event: MessageEvent<InventoryScienceWorkerRequest>) => {
    const payload = event.data;
    if (!payload || typeof payload !== 'object' || typeof payload.id !== 'string') {
      return;
    }
    const response = handleInventoryScienceWorkerMessage(payload);
    workerScope.postMessage(response);
  };
}
