/** Shapes shared by the Iota gateway and its chat panel. */
export type IotaMode = 'business' | 'household' | 'admin';

export const IOTA_MODE_LABELS: Record<IotaMode, string> = {
  business: 'Business Copilot',
  household: 'Household Assistant',
  admin: 'Platform Admin Copilot',
};

export const IOTA_MAX_MESSAGE = 2000;

export interface IotaAction {
  id: string;
  summary: string;
  /** What will change, shown before the person confirms. */
  details?: IotaActionDetail[];
  status: 'pending' | 'done' | 'cancelled' | 'failed' | 'expired';
}

export interface IotaActionDetail {
  label: string;
  value: string;
}

/** How much of the account's allowance is used up, from 0 to 100. */
export interface IotaAllowance {
  day_percent: number;
  month_percent: number;
}

export interface IotaAdminOverview {
  days: number;
  usage: Array<{
    kind: string;
    name: string;
    mode: IotaMode;
    calls: number;
    errors: number;
    avg_ms: number;
    max_ms: number;
  }>;
  defaults: { daily_tokens: number; monthly_usd: number; platform_monthly_usd: number };
  month: { requests: number; tokens: number; cost_usd: number };
  accounts: Array<{
    uid: string;
    username: string;
    requests: number;
    tokens_today: number;
    cost_usd: number;
    daily_tokens: number | null;
    monthly_usd: number | null;
  }>;
  model: { provider: string; name: string; price: { input: number; output: number } } | null;
  data_access: boolean;
}

export interface IotaMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface IotaStatus {
  /** False until the server has a model key. */
  enabled: boolean;
  /** False while Iota may only use help articles. */
  data_access: boolean;
  modes: IotaMode[];
  conversations: Array<{ id: string; title: string; mode: IotaMode; updated: number }>;
  allowance: IotaAllowance;
  /** Chats are removed this long after their last message. */
  keep_days: number;
}

export interface IotaConversation {
  id: string;
  mode: IotaMode;
  messages: IotaMessage[];
  actions: IotaAction[];
}

export interface IotaReply {
  conversation_id: string;
  mode: IotaMode;
  reply: string;
  actions: IotaAction[];
  allowance: IotaAllowance;
}
