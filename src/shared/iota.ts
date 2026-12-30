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
  status: 'pending' | 'done' | 'cancelled' | 'failed' | 'expired';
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
}
