/**
 * The only things the model can do: fixed, read-only lookups, and proposing an action for the
 * person to approve. There is no SQL, URL or account argument a model could choose.
 */
import { FAQ_ENTRIES } from '../../../src/shared/faq/index.ts';
import type { IotaMode } from '../../../src/shared/iota.ts';
import { evaluatePermission } from '../../../src/shared/orgRbac/permissions.ts';
import type { Env } from '../../index.ts';
import type { BusinessContext } from '../_shared/guards.ts';
import { iotaHost } from './host.ts';
import type { AiTool } from './provider.ts';

export interface ToolContext {
  env: Env;
  request: Request;
  uid: string;
  mode: IotaMode;
  dataAccess: boolean;
  /** Set in business mode; decides what this person may see. */
  business: BusinessContext | null;
  propose(kind: string, args: Record<string, unknown>, summary: string): Promise<string>;
}

interface Tool extends AiTool {
  modes: IotaMode[];
  /** True when the result carries records from the account. */
  usesData: boolean;
  /** Business permission needed. */
  permission?: string;
  run(ctx: ToolContext, args: Record<string, unknown>): Promise<unknown>;
}

const str = (value: unknown, max = 120) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const money = (value: number) => Math.round(value * 100) / 100;
const NAIROBI_OFFSET_MS = 3 * 3600_000;
const localDay = (ms: number) => new Date(ms + NAIROBI_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Products and sales carry no branch, so as in the app a person may see them when their role
 * grants the permission for the business or for any of their branches.
 */
const mayUse = (ctx: ToolContext, permission: string) =>
  evaluatePermission(ctx.business!, permission).allowed ||
  ctx.business!.branch_ids.some((branch) => evaluatePermission(ctx.business!, permission, branch).allowed);

const words = (value: string): string[] => value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];

export function searchHelp(query: string, mode: IotaMode) {
  const wanted = new Set(words(query));
  return FAQ_ENTRIES.filter((entry) =>
    mode === 'admin' ? true : mode === 'household' ? entry.portal === 'consumer' || entry.portal === 'ads-events' : entry.portal !== 'consumer'
  )
    .map((entry) => {
      const title = words(`${entry.topic} ${entry.questions.join(' ')}`);
      const body = words(`${entry.answer} ${entry.answerSw}`);
      let score = 0;
      for (const word of wanted) score += (title.includes(word) ? 3 : 0) + (body.includes(word) ? 1 : 0);
      return { entry, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ entry }) => ({ question: entry.questions[0], answer: entry.answer, answer_sw: entry.answerSw }));
}

const TOOLS: Tool[] = [
  {
    name: 'search_help',
    description: 'Search the Maze help articles for how to do something in the app.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    modes: ['business', 'household', 'admin'],
    usesData: false,
    async run(ctx, args) {
      return { articles: searchHelp(str(args.query, 300), ctx.mode) };
    },
  },
  {
    name: 'sales_summary',
    description: 'Sales totals, payment methods and best sellers for the last N days (1 to 90).',
    parameters: { type: 'object', properties: { days: { type: 'integer' } } },
    modes: ['business'],
    usesData: true,
    permission: 'reports.view',
    async run(ctx, args) {
      const days = Math.min(90, Math.max(1, Math.trunc(Number(args.days)) || 7));
      const from = localDay(Date.now() - (days - 1) * 86_400_000);
      const all = await iotaHost().sales(ctx.env, ctx.uid);
      const sales = all.filter((sale) => {
        const at = Date.parse(sale.created_at || sale.date || '');
        return Number.isFinite(at) && localDay(at) >= from;
      });
      const methods: Record<string, number> = {};
      const products = new Map<string, { qty: number; total: number }>();
      let total = 0;
      for (const sale of sales) {
        const amount = Number(sale.total) || 0;
        total += amount;
        const method = sale.payment_method || 'unrecorded';
        methods[method] = money((methods[method] || 0) + amount);
        const line = products.get(sale.sku_name) || { qty: 0, total: 0 };
        products.set(sale.sku_name, { qty: line.qty + (Number(sale.qty) || 0), total: money(line.total + amount) });
      }
      return {
        from,
        days,
        currency: 'KES',
        total_sales: money(total),
        sale_lines: sales.length,
        by_payment_method: methods,
        top_products: [...products]
          .sort((a, b) => b[1].total - a[1].total)
          .slice(0, 10)
          .map(([name, line]) => ({ name, ...line })),
        note: all.length >= 2000 ? 'Only the latest 2000 sale lines are available.' : undefined,
      };
    },
  },
  {
    name: 'find_products',
    description: 'Look up products by name, code or barcode: stock and selling price.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    modes: ['business'],
    usesData: true,
    permission: 'sales.read',
    async run(ctx, args) {
      const query = str(args.query).toLowerCase();
      if (!query) return { products: [] };
      const costs = mayUse(ctx, 'reports.view');
      const found = (await iotaHost().products(ctx.env, ctx.uid)).filter((sku) =>
        [sku.name, sku.sku_code, sku.barcode].some((value) => String(value || '').toLowerCase().includes(query))
      );
      return {
        matches: found.length,
        products: found.slice(0, 15).map((sku) => ({
          name: sku.name,
          code: sku.sku_code,
          stock: sku.units_remaining,
          sell_price: sku.sell_price,
          ...(costs ? { cost_price: sku.cost_price } : {}),
        })),
      };
    },
  },
  {
    name: 'low_stock',
    description: 'Products at or below their reorder level.',
    parameters: { type: 'object', properties: {} },
    modes: ['business'],
    usesData: true,
    permission: 'sales.read',
    async run(ctx) {
      const low = (await iotaHost().products(ctx.env, ctx.uid))
        .filter((sku) => Number(sku.units_remaining) <= Number(sku.reorder_level))
        .sort((a, b) => a.units_remaining - b.units_remaining);
      return {
        count: low.length,
        products: low.slice(0, 25).map((sku) => ({
          name: sku.name,
          code: sku.sku_code,
          stock: sku.units_remaining,
          reorder_level: sku.reorder_level,
        })),
      };
    },
  },
  {
    name: 'household_summary',
    description: "This household's purchases for one month (YYYY-MM) and its current shopping list.",
    parameters: { type: 'object', properties: { month: { type: 'string' } } },
    modes: ['household'],
    usesData: true,
    async run(ctx, args) {
      const month = /^\d{4}-\d{2}$/.test(str(args.month)) ? str(args.month) : localDay(Date.now()).slice(0, 7);
      const data = await iotaHost().household(ctx.env, ctx.uid);
      const purchases = (data.purchases || []).filter((p) => String(p.bought || '').startsWith(month));
      const cost = (p: (typeof purchases)[number]) => (Number(p.qty) || 0) * (Number(p.unit_price) || 0);
      const spend = new Map<string, number>();
      for (const p of purchases) {
        spend.set(p.product, money((spend.get(p.product) || 0) + cost(p)));
      }
      return {
        month,
        currency: 'KES',
        total_spent: money(purchases.reduce((sum, p) => sum + cost(p), 0)),
        purchases: purchases.length,
        biggest_items: [...spend].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([name, total]) => ({ name, total })),
        shopping_list: (data.shopping_items || [])
          .filter((item) => !item.picked)
          .slice(0, 40)
          .map((item) => ({ name: item.product, qty: item.qty, est_price: item.est_price })),
      };
    },
  },
  {
    name: 'propose_shopping_item',
    description:
      'Prepare adding an item to the household shopping list. Nothing is added until the person presses Confirm.',
    parameters: {
      type: 'object',
      properties: { product: { type: 'string' }, qty: { type: 'number' } },
      required: ['product'],
    },
    modes: ['household'],
    usesData: false,
    async run(ctx, args) {
      const product = str(args.product, 80);
      const qty = Number(args.qty ?? 1);
      if (!product || !Number.isFinite(qty) || qty <= 0 || qty > 1000) return { error: 'Give a product and a quantity.' };
      await ctx.propose('add_shopping_item', { product, qty }, `Add ${qty} × ${product} to your shopping list`);
      return { status: 'waiting_for_confirmation' };
    },
  },
  {
    name: 'platform_overview',
    description: 'Counts of accounts, listings and events across the platform.',
    parameters: { type: 'object', properties: {} },
    modes: ['admin'],
    usesData: true,
    async run(ctx) {
      // The admin route does its own admin check; only counts are passed on, never records.
      const res = await iotaHost().callApi(ctx.env, ctx.request, 'GET', '/api/admin/overview');
      if (!res.ok) return { error: 'The overview is not available.' };
      const body = (await res.json()) as Record<string, unknown>;
      const counts = (value: unknown): unknown =>
        typeof value === 'number'
          ? value
          : value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(
                Object.entries(value)
                  .map(([key, inner]) => [key, counts(inner)])
                  .filter(([, inner]) => inner !== undefined)
              )
            : undefined;
      return counts(body);
    },
  },
];

export function toolsFor(ctx: ToolContext): Tool[] {
  return TOOLS.filter(
    (tool) =>
      tool.modes.includes(ctx.mode) &&
      (ctx.dataAccess || !tool.usesData) &&
      (!tool.permission || mayUse(ctx, tool.permission))
  );
}
