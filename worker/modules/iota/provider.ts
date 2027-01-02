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

export interface AiUsage {
  input: number;
  output: number;
  thought: number;
}

export interface AiTurn {
  text: string;
  calls: AiCall[];
  usage?: AiUsage;
  /** The actual model identifier that answered this turn (may differ from primary on fallback). */
  model?: string;
}

export interface AiSession {
  /**
   * First with no argument, then with the results of the calls the last turn asked for. With
   * onText, the answer is also handed over piece by piece as it is written.
   */
  next(results?: AiResult[], onText?: (piece: string) => void): Promise<AiTurn>;
}

export interface AiRequest {
  system: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
  message: string;
  tools: AiTool[];
}

export interface AiProvider {
  start(request: AiRequest): AiSession;
}

export class AiProviderError extends Error {
  readonly status: number;
  /** A provider-supplied machine code, sanitized before it is persisted. */
  readonly diagnosticCode?: string;
  constructor(status: number, message: string, diagnosticCode?: string) {
    super(message);
    this.status = status;
    this.diagnosticCode = diagnosticCode;
  }
}
