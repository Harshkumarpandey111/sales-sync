import assert from 'node:assert/strict';
import pg from 'pg';
import { call, sale, newShop, drain, redis, sleep } from './helpers.js';

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let peak = 0, running = true;
const monitor = (async () => {
  while (running) {
    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type = 'client backend'");
    peak = Math.max(peak, rows[0].n);
    await sleep(20);
  }
})();
const deadlocks = async () => (await db.query(
  'SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()')).rows[0].n;

const before = await deadlocks();
const base = newShop();
const shops = Array.from({ length: 200 }, (_, i) =>
  ({ id: base + i, sales: Array.from({ length: 50 }, () => sale(100)) }));

const statuses = {};
const start = Date.now();
for (let round = 0; round < 5; round++) {
  await Promise.all(shops.map(async (s) => {
    const { status } = await call('POST', `/shops/${s.id}/batches`, { sales: s.sales });
    statuses[status] = (statuses[status] || 0) + 1;
  }));
}
await drain(120000);
const seconds = (Date.now() - start) / 1000;

const { rows } = await db.query(
  'SELECT count(*)::int AS n, sum(amount_paise)::int AS total FROM sales WHERE shop_id >= $1 AND shop_id < $2',
  [base, base + 200]);
for (const s of shops) {
  assert.equal((await call('GET', `/shops/${s.id}/total`)).body.total_paise, 5000);
}
await sleep(1000);
const newDeadlocks = await deadlocks() - before;
running = false;
await monitor;

console.log({ statuses, rows: rows[0].n, total: rows[0].total, peakConnections: peak, newDeadlocks, seconds });
assert.deepEqual(statuses, { 202: 1000 });
assert.equal(rows[0].n, 10000);
assert.equal(rows[0].total, 1000000);
assert.ok(peak <= 25);
assert.equal(newDeadlocks, 0);
console.log('PASS');
await db.end();
await redis.quit();
