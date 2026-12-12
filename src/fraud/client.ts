import { handleFraudWorkerMessage } from './worker.ts';
import type {
  FraudDatasetInput,
  FraudDetectorRuleRecord,
  FraudScanResult,
  FraudWorkerRequest,
  FraudWorkerResponse,
} from '../shared/fraud/types.ts';

type PendingResolver = {
  resolve: (res: FraudWorkerResponse) => void;
  reject: (err: Error) => void;
};

export class FraudWorkerClient {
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
        this.worker.onmessage = (event: MessageEvent<FraudWorkerResponse>) => {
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
            entry.reject(new Error('Fraud & Anomaly Web Worker encountered an error.'));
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
    return `fdw_${Date.now().toString(36)}_${this.seq}`;
  }

  private async dispatch(req: FraudWorkerRequest): Promise<FraudWorkerResponse> {
    if (this.disposed) {
      throw new Error('FraudWorkerClient has been disposed.');
    }
    if (!this.worker) {
      return handleFraudWorkerMessage(req);
    }

    return new Promise<FraudWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          resolve(handleFraudWorkerMessage(req));
        }
      }, 6000);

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
  }

  async runScan(
    dataset: FraudDatasetInput,
    rules: FraudDetectorRuleRecord[]
  ): Promise<FraudScanResult> {
    const res = await this.dispatch({
      id: this.nextId(),
      type: 'RUN_FRAUD_SCAN',
      dataset,
      rules,
    });
    if (!res.ok) throw new Error(res.error);
    return res.result;
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error('FraudWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
