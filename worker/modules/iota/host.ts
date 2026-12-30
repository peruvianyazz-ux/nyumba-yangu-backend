/**
 * What Iota borrows from the main Worker, so it reads through the same loaders and writes through
 * the same routes as the rest of Maze. index.ts registers it once.
 */
import type { HouseholdData, VendorSale, VendorSku } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';

export interface IotaHost {
  /** The latest sale lines of one business. */
  sales(env: Env, uid: string): Promise<VendorSale[]>;
  products(env: Env, uid: string): Promise<VendorSku[]>;
  household(env: Env, uid: string): Promise<HouseholdData>;
  /** Runs a normal Maze API request as the signed-in caller, with the caller's own checks. */
  callApi(env: Env, caller: Request, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Response>;
}

let current: IotaHost | null = null;

export function setIotaHost(host: IotaHost): void {
  current = host;
}

export function iotaHost(): IotaHost {
  if (!current) throw new Error('Iota host is not set');
  return current;
}
