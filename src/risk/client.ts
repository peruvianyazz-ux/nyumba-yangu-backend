import { handleRiskWorkerMessage } from './worker.ts';
import type {
  RiskDatasetPayload,
  RiskEngineResult,
  RiskStressShocks,
  RiskWorkerRequest,
  RiskWorkerResponse,
  StressScenarioComparison,
} from '../shared/risk/types.ts';

type PendingResolver = {
  resolve: (res: RiskWorkerResponse) => void;
  reject: (err: Error) => void;
};

export class RiskWorkerClient {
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
        this.worker.onmessage = (event: MessageEvent<RiskWorkerResponse>) => {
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
            entry.reject(new Error('Risk Engine Web Worker encountered an error.'));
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
    return `rkw_${Date.now().toString(36)}_${this.seq}`;
  }

  private async dispatch(req: RiskWorkerRequest): Promise<RiskWorkerResponse> {
    if (this.disposed) {
      throw new Error('RiskWorkerClient has been disposed.');
    }
    if (!this.worker) {
      return handleRiskWorkerMessage(req);
    }

    return new Promise<RiskWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          resolve(handleRiskWorkerMessage(req));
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

  async computeAll(
    payload: RiskDatasetPayload,
    shocks?: Partial<RiskStressShocks>
  ): Promise<RiskEngineResult> {
    const res = await this.dispatch({
      id: this.nextId(),
      type: 'COMPUTE_RISK_ENGINE',
      payload,
      shocks,
    });
    if (!res.ok) throw new Error(res.error);
    if (res.type !== 'COMPUTE_RISK_ENGINE') {
      throw new Error('Unexpected Risk Engine worker response type.');
    }
    return res.result;
  }

  async runStressTest(
    payload: RiskDatasetPayload,
    baseline: RiskEngineResult,
    shocks: RiskStressShocks
  ): Promise<StressScenarioComparison> {
    const res = await this.dispatch({
      id: this.nextId(),
      type: 'RUN_STRESS_TEST',
      payload,
      baseline,
      shocks,
    });
    if (!res.ok) throw new Error(res.error);
    if (res.type !== 'RUN_STRESS_TEST') {
      throw new Error('Unexpected Risk Engine worker response type.');
    }
    return res.result;
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error('RiskWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
