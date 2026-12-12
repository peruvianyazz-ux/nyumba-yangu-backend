import { handlePersonalFinanceWorkerMessage } from './worker.ts';
import type {
  PersonalFinanceDatasetPayload,
  PersonalFinanceInsightsResult,
  PersonalFinanceWorkerRequest,
  PersonalFinanceWorkerResponse,
} from '../shared/personalFinance/types.ts';

type PendingResolver = {
  resolve: (res: PersonalFinanceWorkerResponse) => void;
  reject: (err: Error) => void;
};

export class PersonalFinanceWorkerClient {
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
        this.worker.onmessage = (event: MessageEvent<PersonalFinanceWorkerResponse>) => {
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
            entry.reject(new Error('Personal Finance Web Worker encountered an error.'));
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
    return `pfw_${Date.now().toString(36)}_${this.seq}`;
  }

  async compute(
    payload: PersonalFinanceDatasetPayload
  ): Promise<PersonalFinanceInsightsResult> {
    if (this.disposed) {
      throw new Error('PersonalFinanceWorkerClient has been disposed.');
    }
    const req: PersonalFinanceWorkerRequest = {
      id: this.nextId(),
      type: 'COMPUTE_PERSONAL_FINANCE_INSIGHTS',
      payload,
    };

    if (!this.worker) {
      const syncRes = handlePersonalFinanceWorkerMessage(req);
      if (!syncRes.ok) {
        throw new Error(syncRes.error);
      }
      return syncRes.result;
    }

    const res = await new Promise<PersonalFinanceWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          resolve(handlePersonalFinanceWorkerMessage(req));
        }
      }, 5000);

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
      entry.reject(new Error('PersonalFinanceWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
