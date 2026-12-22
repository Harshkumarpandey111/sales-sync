import os from 'node:os';
import { STREAM, DEAD, GROUP, newPool, newRedis, publishTotal } from './common.js';
import { saveBatch } from './store.js';

const CONCURRENCY = 10;
const CLAIM_IDLE_MS = Number(process.env.CLAIM_IDLE_MS || 15000);
const pool = newPool(CONCURRENCY);

async function handle(redis, [id, fields]) {
  const msg = {};
  for (let i = 0; i < fields.length; i += 2) msg[fields[i]] = fields[i + 1];
  try {
    const shopId = Number(msg.shop);
    const totals = await saveBatch(pool, shopId, JSON.parse(msg.sales));

    if (process.env.CRASH_ONCE && await redis.set('crash-drill', 1, 'NX', 'EX', 3600)) process.exit(1);

    await publishTotal(redis, shopId, totals);
  } catch (err) {
    // Data errors never succeed on retry; everything else stays pending.
    if (!/^2[23]/.test(err.code ?? '')) throw err;
    await redis.xadd(DEAD, '*', ...fields, 'error', err.message);
  }
  await redis.multi().xack(STREAM, GROUP, id).xdel(STREAM, id).exec();
}

async function loop(n) {
  const redis = newRedis();
  const me = `${os.hostname()}-${n}`;
  let cursor = '0';
  for (;;) {
    try {
      const [next, claimed] = await redis.xautoclaim(STREAM, GROUP, me, CLAIM_IDLE_MS, cursor, 'COUNT', 1);
      cursor = next;
      let entry = claimed[0];
      if (!entry) {
        const res = await redis.xreadgroup('GROUP', GROUP, me, 'COUNT', 1, 'BLOCK', 1000, 'STREAMS', STREAM, '>');
        entry = res?.[0][1][0];
      }
      if (entry) await handle(redis, entry);
    } catch (err) {
      console.error(err.message);
      if (err.message.startsWith('NOGROUP')) await createGroup(redis).catch(console.error);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

const createGroup = (redis) => redis.xgroup('CREATE', STREAM, GROUP, '0', 'MKSTREAM')
  .catch((e) => { if (!e.message.startsWith('BUSYGROUP')) throw e; });

const setup = newRedis();
await createGroup(setup);
setup.disconnect();
console.log('worker ready');
for (let n = 0; n < CONCURRENCY; n++) loop(n);
