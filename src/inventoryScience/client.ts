import { handleInventoryScienceWorkerMessage } from './worker.ts';
import type {
  InventoryScienceComputeResult,
  InventoryScienceDatasetPayload,
  InventoryScienceWorkerRequest,
  InventoryScienceWorkerResponse,
} from '../shared/inventoryScience/types.ts';

type PendingResolver = {
  resolve: (res: InventoryScienceWorkerResponse) => void;
  reject: (err: Error) => void;
};

export class InventoryScienceWorkerClient {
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
        this.worker.onmessage = (event: MessageEvent<InventoryScienceWorkerResponse>) => {
          const msg = event.data;
          if (!msg || typeof msg.id !== 'string') return;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          entry.resolve(msg);
        };
        this.worker.onerror = () => {
          for (const [id, entry] of this.pending.entries()) {
            this.pending.delete(id);
            entry.reject(new Error('Inventory Science Web Worker encountered an error.'));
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
    return `isw_${Date.now().toString(36)}_${this.seq}`;
  }

  async compute(
    payload: InventoryScienceDatasetPayload
  ): Promise<InventoryScienceComputeResult> {
    if (this.disposed) {
      throw new Error('InventoryScienceWorkerClient has been disposed.');
    }
    const req: InventoryScienceWorkerRequest = {
      id: this.nextId(),
      type: 'COMPUTE_INVENTORY_SCIENCE',
      payload,
    };

    if (!this.worker) {
      const syncRes = handleInventoryScienceWorkerMessage(req);
      if (!syncRes.ok) {
        throw new Error(syncRes.error);
      }
      return syncRes.result;
    }

    const res = await new Promise<InventoryScienceWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          resolve(handleInventoryScienceWorkerMessage(req));
        }
      }, 4500);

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
    return res.result;
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error('InventoryScienceWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
