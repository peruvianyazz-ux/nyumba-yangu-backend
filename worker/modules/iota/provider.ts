/** The only surface the gateway needs from a model vendor. Add another file to add a vendor. */
export interface AiTool {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
}

export interface AiCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface AiResult {
  id: string;
  name: string;
  result: unknown;
}

export interface AiTurn {
  text: string;
  calls: AiCall[];
}

export interface AiSession {
  /** First with no argument, then with the results of the calls the last turn asked for. */
  next(results?: AiResult[]): Promise<AiTurn>;
}

export interface AiProvider {
  start(options: {
    system: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
    message: string;
    tools: AiTool[];
  }): AiSession;
}

export class AiProviderError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
