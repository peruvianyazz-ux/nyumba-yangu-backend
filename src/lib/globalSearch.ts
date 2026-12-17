export type MazeSearchPortal = 'consumer' | 'business' | 'shared' | 'cross-portal';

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
    .filter((command) => allowed.has(command.portal))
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
