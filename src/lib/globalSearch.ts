import { ERP_WORKSPACE_GROUPS } from '../components/erp/erpWorkspaceGroups.ts';

export type MazeSearchPortal =
  | 'consumer'
  | 'business'
  | 'business-finance'
  | 'business-cashier'
  | 'shared'
  | 'cross-portal';
export type MazeBusinessTab =
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'market'
  | 'b2b_inbox'
  | 'summary'
  | 'erp'
  | 'more';

export interface MazeNavigationCommand {
  id: string;
  label: string;
  detail: string;
  keywords: readonly string[];
  portal: MazeSearchPortal;
  target: string;
}

export const MAZE_NAVIGATION_COMMANDS: readonly MazeNavigationCommand[] = [
  { id: 'consumer.calendar', label: 'Calendar', detail: 'Household calendar and events', keywords: ['home', 'schedule', 'events', 'dates'], portal: 'consumer', target: 'consumer:calendar' },
  { id: 'consumer.purchases', label: 'Purchases', detail: 'Purchase history and pantry', keywords: ['shopping', 'receipts', 'pantry', 'items'], portal: 'consumer', target: 'consumer:purchases' },
  { id: 'consumer.planner', label: 'Planner', detail: 'Shopping lists and trips', keywords: ['trip', 'basket', 'list', 'plan'], portal: 'consumer', target: 'consumer:planner' },
  { id: 'consumer.prices', label: 'Market Prices', detail: 'Compare prices and local stores', keywords: ['prices', 'market', 'shops', 'compare'], portal: 'consumer', target: 'consumer:prices' },
  { id: 'consumer.finance', label: 'Finance', detail: 'Household finance tools', keywords: ['money', 'budget', 'expenses', 'cash'], portal: 'consumer', target: 'consumer:finance' },
  { id: 'consumer.summary', label: 'Summary and Reports', detail: 'Household activity and reports', keywords: ['analytics', 'overview', 'insights'], portal: 'consumer', target: 'consumer:summary' },
  { id: 'consumer.more', label: 'Shortcuts and Tools', detail: 'Open the household tools hub', keywords: ['more', 'tools', 'shortcuts', 'hub'], portal: 'consumer', target: 'consumer:more' },
  { id: 'consumer.mall', label: 'Maze Mall', detail: 'Browse stores and marketplace listings', keywords: ['marketplace', 'shop', 'storefront', 'products'], portal: 'consumer', target: 'shared:mall' },

  { id: 'business.inventory', label: 'Inventory', detail: 'Stock, SKUs and catalogue', keywords: ['stock', 'products', 'items', 'catalogue', 'catalog'], portal: 'business', target: 'business:inventory' },
  { id: 'business.sales', label: 'Quick POS', detail: 'Sales counter and checkout', keywords: ['pos', 'till', 'cashier', 'checkout', 'sale'], portal: 'business', target: 'business:sales' },
  { id: 'business.purchases', label: 'Purchases and Restocking', detail: 'Supplier purchases and stock intake', keywords: ['restock', 'receiving', 'suppliers', 'buying'], portal: 'business', target: 'business:purchases' },
  { id: 'business.market', label: 'Market and Storefront', detail: 'Business listings and market prices', keywords: ['marketplace', 'shop', 'store', 'prices', 'offers'], portal: 'business', target: 'business:market' },
  { id: 'business.b2b', label: 'B2B Orders', detail: 'Wholesale orders and business inbox', keywords: ['wholesale', 'bulk', 'orders', 'inbox'], portal: 'business', target: 'business:b2b_inbox' },
  { id: 'business.summary', label: 'Business Summary', detail: 'Business performance and reports', keywords: ['analytics', 'overview', 'performance', 'reports'], portal: 'business', target: 'business:summary' },
  { id: 'business.erp', label: 'ERP and Accounting', detail: 'Ledgers, operations, compliance and planning', keywords: ['accounting', 'finance', 'ledger', 'tax', 'payroll', 'warehouse', 'procurement', 'analytics'], portal: 'business', target: 'business:erp' },
  { id: 'business.more', label: 'Business Tools', detail: 'Open additional business tools', keywords: ['more', 'tools', 'shortcuts', 'hub'], portal: 'business', target: 'business:more' },

  { id: 'shared.messages', label: 'Messages and Support', detail: 'Open chats and support', keywords: ['chat', 'message', 'inbox', 'helpdesk'], portal: 'shared', target: 'shared:messages' },
  { id: 'shared.account', label: 'Account and Settings', detail: 'Profile, preferences and security', keywords: ['profile', 'settings', 'appearance', 'language', 'theme', 'account'], portal: 'shared', target: 'shared:account' },
  { id: 'shared.help', label: 'Help and Guides', detail: 'Guides for using Maze', keywords: ['manual', 'documentation', 'support', 'how to'], portal: 'shared', target: 'shared:help' },
  { id: 'shared.downloads', label: 'Get Maze Apps', detail: 'Desktop and mobile app downloads', keywords: ['install', 'download', 'desktop', 'mobile', 'pwa'], portal: 'shared', target: 'shared:downloads' },
  { id: 'shared.permissions', label: 'Permissions and Devices', detail: 'Device access and permissions', keywords: ['camera', 'location', 'hardware', 'scanner', 'security'], portal: 'shared', target: 'shared:permissions' },

  { id: 'switch.consumer', label: 'Switch to Household', detail: 'Open the consumer workspace', keywords: ['consumer', 'home', 'nyumba yangu'], portal: 'cross-portal', target: 'portal:consumer' },
  { id: 'switch.business', label: 'Switch to Business', detail: 'Open the business workspace', keywords: ['vendor', 'merchant', 'business workspace'], portal: 'cross-portal', target: 'portal:business' },
] as const;

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .trim();
}

function scoreCommand(command: MazeNavigationCommand, query: string): number | null {
  const title = normalizeSearchText(command.label);
  const detail = normalizeSearchText(command.detail);
  const keywords = command.keywords.map(normalizeSearchText);
  const searchable = [title, detail, ...keywords].join(' ');
  const tokens = query.split(/\s+/).filter(Boolean);
  if (!tokens.every((token) => searchable.includes(token))) return null;

  if (title === query) return 0;
  if (title.startsWith(query)) return 1;
  if (title.includes(query)) return 2;
  if (keywords.some((keyword) => keyword.startsWith(query))) return 3;
  if (keywords.some((keyword) => keyword.includes(query))) return 4;
  return 5;
}

export function searchMazeNavigationCommands(
  rawQuery: string,
  availablePortals: readonly MazeSearchPortal[] = ['consumer', 'business', 'shared', 'cross-portal'],
  limit = 12
): MazeNavigationCommand[] {
  const allowed = new Set(availablePortals);
  const normalizedQuery = normalizeSearchText(rawQuery);
  const ranked = MAZE_NAVIGATION_COMMANDS
    .filter((command) => {
      if (allowed.has(command.portal)) return true;
      if (command.portal !== 'business') return false;
      if (allowed.has('business-finance')) {
        return command.target === 'business:erp' || command.target === 'business:summary';
      }
      if (allowed.has('business-cashier')) {
        return command.target === 'business:sales';
      }
      return false;
    })
    .map((command, index) => ({
      command,
      index,
      score: normalizedQuery ? scoreCommand(command, normalizedQuery) : index,
    }))
    .filter((entry): entry is { command: MazeNavigationCommand; index: number; score: number } =>
      entry.score !== null
    )
    .sort((a, b) => a.score - b.score || a.index - b.index);

  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.min(50, Math.floor(limit))) : 12;
  return ranked.slice(0, safeLimit).map((entry) => entry.command);
}

export const ERP_WORKSPACE_COMMANDS: readonly MazeNavigationCommand[] = ERP_WORKSPACE_GROUPS.flatMap(
  (group) =>
    group.workspaces.map((id) => ({
      id: `business.erp.${id}`,
      label: id
        .split('_')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' '),
      detail: `${group.label} · ERP workspace`,
      keywords: ['erp', group.label.toLowerCase(), id, id.replace(/_/g, ' ')],
      portal: 'business' as const,
      target: `business:erp:${id}`,
    }))
);

export function searchErpWorkspaceCommands(
  rawQuery: string,
  availablePortals: readonly MazeSearchPortal[] = ['consumer', 'business', 'shared', 'cross-portal'],
  limit = 16
): MazeNavigationCommand[] {
  const allowed = new Set(availablePortals);
  if (!allowed.has('business') && !allowed.has('business-finance')) {
    return [];
  }
  const normalizedQuery = normalizeSearchText(rawQuery);
  const ranked = ERP_WORKSPACE_COMMANDS.map((command, index) => ({
    command,
    index,
    score: normalizedQuery ? scoreCommand(command, normalizedQuery) : index,
  }))
    .filter((entry): entry is { command: MazeNavigationCommand; index: number; score: number } =>
      entry.score !== null
    )
    .sort((a, b) => a.score - b.score || a.index - b.index);

  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.min(60, Math.floor(limit))) : 16;
  return ranked.slice(0, safeLimit).map((entry) => entry.command);
}
