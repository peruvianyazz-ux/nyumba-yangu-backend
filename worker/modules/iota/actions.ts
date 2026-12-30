/**
 * Every change Iota can prepare. A new operation is one entry here: who may use it, how its
 * arguments are checked, what the person is shown, and the ordinary Maze route that carries it out.
 * Nothing runs until the person confirms, and access and arguments are checked again then.
 */
import type { IotaActionDetail } from '../../../src/shared/iota.ts';
import type { Env } from '../../index.ts';
import type { Access } from './access.ts';
import { iotaHost } from './host.ts';

export type Parsed =
  | { args: Record<string, unknown>; summary: string; details: IotaActionDetail[] }
  | { error: string };

export interface ActionKind extends Access {
  kind: string;
  tool: { name: string; description: string; parameters: Record<string, unknown> };
  parse(raw: Record<string, unknown>): Parsed;
  /** Must call a Maze route as the caller, so that route's own checks and records apply. */
  execute(env: Env, caller: Request, args: Record<string, unknown>, actionId: string): Promise<boolean>;
}

const addShoppingItem: ActionKind = {
  kind: 'add_shopping_item',
  modes: ['household'],
  tool: {
    name: 'propose_shopping_item',
    description:
      'Prepare adding an item to the household shopping list. Nothing is added until the person presses Confirm.',
    parameters: {
      type: 'object',
      properties: { product: { type: 'string' }, qty: { type: 'number' } },
      required: ['product'],
    },
  },
  parse(raw) {
    const product = typeof raw.product === 'string' ? raw.product.trim().slice(0, 80) : '';
    const qty = Number(raw.qty ?? 1);
    if (!product || !Number.isFinite(qty) || qty <= 0 || qty > 1000) return { error: 'Give a product and a quantity.' };
    return {
      args: { product, qty },
      summary: `Add ${qty} × ${product} to your shopping list`,
      details: [
        { label: 'Item', value: product },
        { label: 'Quantity', value: String(qty) },
        { label: 'List', value: 'Household shopping list' },
      ],
    };
  },
  async execute(env, caller, args, actionId) {
    const item = {
      id: `iota_${actionId.slice(3, 15)}`,
      product: args.product,
      qty: args.qty,
      est_price: 0,
      trip_id: null,
      picked: false,
      by: 'Iota',
    };
    const res = await iotaHost().callApi(env, caller, 'POST', '/api/sync', {
      changes: [{ kind: 'shopping_items', key: item.id, base: null, new: item }],
    });
    return res.ok;
  },
};

export const ACTIONS: readonly ActionKind[] = [addShoppingItem];

export const actionKind = (kind: string) => ACTIONS.find((action) => action.kind === kind);
