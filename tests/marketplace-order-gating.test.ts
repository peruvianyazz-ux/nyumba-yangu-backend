import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

/**
 * F-02 regression tests for the Node runtime (server.ts route level).
 *
 * POST /api/marketplace/orders and POST /api/marketplace/claims stay open for
 * anonymous storefront shoppers, but are budgeted per IP and (for orders) per
 * destination phone BEFORE any order row is written or any vendor Daraja STK
 * push is initiated. A request carrying a valid session token skips the guest
 * budgets; a stale token degrades to the throttled guest flow.
 */

async function bootNodeServer() {
  process.env.MAZE_NO_LISTEN = '1';
  process.env.ENVIRONMENT = 'local';
  process.env.NODE_ENV = 'development';
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f02-kv-'));
  process.env.HOUSEHOLD_DATA_DIR = dataDir;
  const { default: app } = await import('../server.ts');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;
  const post = (routePath: string, body: Record<string, unknown>, ip: string) =>
    fetch(`http://127.0.0.1:${port}${routePath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      body: JSON.stringify(body),
    });
  return { server, post, dataDir };
}

test('Node runtime: anonymous marketplace orders are budgeted per phone and per IP', async () => {
  const { server, post, dataDir } = await bootNodeServer();
  try {
    const groups = [{ business_id: 'no_such_vendor', items: [{ sku_id: 'sku_x', qty: 1 }] }];
    // The store has no such vendor, so ungated requests fall through the gate
    // and fail with 400 from business logic - proving the route is reachable
    // and not locked out for anonymous shoppers.
    const statuses: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await post('/api/marketplace/orders', {
        shopper_name: 'Amina Route',
        shopper_phone: '0712000001',
        groups,
      }, '10.0.0.1');
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, [400, 400, 400]);
    // Per-phone budget is 3 per window: the 4th anonymous attempt with the
    // same destination phone is rejected before any order write.
    const phoneLimited = await post('/api/marketplace/orders', {
      shopper_name: 'Amina Route',
      shopper_phone: '0712000001',
      groups,
    }, '10.0.0.1');
    assert.equal(phoneLimited.status, 429);
    assert.ok(Number(phoneLimited.headers.get('retry-after') || 0) > 0);

    // Per-IP budget is 12 per window: rotating phones cannot bypass it.
    for (let i = 5; i <= 13; i += 1) {
      const res = await post('/api/marketplace/orders', {
        shopper_name: 'Rotating Shopper',
        shopper_phone: `0712000${String(i).padStart(3, '0')}`,
        groups,
      }, '10.0.0.1');
      assert.equal(res.status, 400, `request ${i} should reach business logic`);
    }
    const ipLimited = await post('/api/marketplace/orders', {
      shopper_name: 'Rotating Shopper',
      shopper_phone: '0712000099',
      groups,
    }, '10.0.0.1');
    assert.equal(ipLimited.status, 429, 'the 13th anonymous attempt from one IP must be throttled');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Node runtime: anonymous marketplace claims share the per-IP guest budget', async () => {
  const { server, post, dataDir } = await bootNodeServer();
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const res = await post('/api/marketplace/claims', {
        business_id: 'no_such_vendor',
        shopper_phone: `0713000${String(i).padStart(3, '0')}`,
        discount_pct: 10,
      }, '10.0.0.2');
      statuses.push(res.status);
    }
    // Ungated claims fall through to the existing 404 vendor lookup.
    assert.ok(statuses.every((s) => s === 404), JSON.stringify(statuses));
    const limited = await post('/api/marketplace/claims', {
      business_id: 'no_such_vendor',
      shopper_phone: '0713000099',
      discount_pct: 10,
    }, '10.0.0.2');
    assert.equal(limited.status, 429, 'the 11th anonymous claim from one IP must be throttled');
  } finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
