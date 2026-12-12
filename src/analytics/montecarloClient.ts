import { handleMonteCarloWorkerMessage } from './montecarloWorker.ts';
import type {
  BusinessDigitalTwin,
  MonteCarloSimulationSummary,
  MonteCarloWorkerRequest,
  MonteCarloWorkerResponse,
  WhatIfScenarioLevers,
  WhatIfSimulationResult,
} from '../shared/simulationLab/types.ts';

type PendingResolver = {
  resolve: (res: MonteCarloWorkerResponse) => void;
  reject: (err: Error) => void;
};

export interface MonteCarloClientRunOptions {
  seed?: number;
  runs?: number;
  isMobile?: boolean;
  maxMobileRuns?: number;
}

export class MonteCarloWorkerClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingResolver>();
  private seq = 0;
  private disposed = false;

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./montecarloWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (event: MessageEvent<MonteCarloWorkerResponse>) => {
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
            entry.reject(new Error('Monte Carlo Web Worker encountered an error.'));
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
    return `mcw_${Date.now().toString(36)}_${this.seq}`;
  }

  private async dispatch(req: MonteCarloWorkerRequest): Promise<MonteCarloWorkerResponse> {
    if (this.disposed) {
      throw new Error('MonteCarloWorkerClient has been disposed.');
    }
    if (!this.worker) {
      return handleMonteCarloWorkerMessage(req);
    }

    return new Promise<MonteCarloWorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(req.id)) {
          this.pending.delete(req.id);
          resolve(handleMonteCarloWorkerMessage(req));
        }
      }, 12_000);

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

  async runSimulation(
    twin: BusinessDigitalTwin,
    options?: MonteCarloClientRunOptions
  ): Promise<MonteCarloSimulationSummary> {
    const res = await this.dispatch({
      id: this.nextId(),
      type: 'RUN_MONTE_CARLO',
      twin,
      options,
    });
    if (!res.ok) throw new Error(res.error);
    if (res.type !== 'RUN_MONTE_CARLO') {
      throw new Error('Unexpected Monte Carlo worker response type.');
    }
    return res.result;
  }

  async runWhatIfComparison(
    twin: BusinessDigitalTwin,
    levers: WhatIfScenarioLevers,
    options?: MonteCarloClientRunOptions
  ): Promise<WhatIfSimulationResult> {
    const res = await this.dispatch({
      id: this.nextId(),
      type: 'RUN_WHAT_IF_COMPARISON',
      twin,
      levers,
      options,
    });
    if (!res.ok) throw new Error(res.error);
    if (res.type !== 'RUN_WHAT_IF_COMPARISON') {
      throw new Error('Unexpected Monte Carlo comparison worker response type.');
    }
    return res.result;
  }

  dispose(): void {
    this.disposed = true;
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error('MonteCarloWorkerClient disposed.'));
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
