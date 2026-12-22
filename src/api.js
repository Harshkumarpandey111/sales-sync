import express from 'express';
import { STREAM, newPool, newRedis, publishTotal, cacheKey } from './common.js';
import { webEdit } from './store.js';
import { parseShopId, isSale, isUuid, isAmount, isVersion } from './validate.js';

const pool = newPool(5);
const redis = newRedis();
const app = express();
app.use(express.json({ limit: '1mb' }));

app.param('shopId', (req, res, next, value) => {
  req.shopId = parseShopId(value);
  if (!req.shopId) return res.status(400).json({ error: 'invalid shop id' });
  next();
});

app.post('/shops/:shopId/batches', async (req, res) => {
  const sales = req.body?.sales;
  if (!Array.isArray(sales) || !sales.length || sales.length > 500 || !sales.every(isSale)) {
    return res.status(400).json({ error: 'sales must be 1-500 valid records' });
  }
  const id = await redis.xadd(STREAM, '*', 'shop', req.shopId, 'sales', JSON.stringify(sales));
  res.status(202).json({ queued: id });
});

app.patch('/shops/:shopId/sales/:saleId', async (req, res) => {
  const { amount_paise, deleted = false, expected_web_version } = req.body ?? {};
  if (!isUuid(req.params.saleId) || !isAmount(amount_paise) ||
      typeof deleted !== 'boolean' || !isVersion(expected_web_version)) {
    return res.status(400).json({ error: 'invalid edit' });
  }
  const r = await webEdit(pool, req.shopId, req.params.saleId,
    { amount_paise, deleted, expected_web_version });
  if (r.status !== 200) return res.status(r.status).json({ error: r.status === 409 ? 'stale version' : 'not found' });
  await publishTotal(redis, req.shopId, r.totals).catch(console.error);
  res.json({ web_version: r.web_version });
});

app.get('/shops/:shopId/web-edits', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT sale_id, amount_paise::float8 AS amount_paise, deleted, web_version
     FROM sales WHERE shop_id = $1 AND web_version > 0`, [req.shopId]);
  res.json(rows);
});

app.get('/shops/:shopId/total', async (req, res) => {
  const cached = await redis.hget(cacheKey(req.shopId), 'total');
  if (cached !== null) return res.json({ total_paise: Number(cached), source: 'cache' });
  const { rows } = await pool.query(
    'SELECT rev, total_paise FROM shop_totals WHERE shop_id = $1', [req.shopId]);
  const totals = rows[0] ?? { rev: 0, total_paise: 0 };
  await publishTotal(redis, req.shopId, totals);
  res.json({ total_paise: Number(totals.total_paise), source: 'db' });
});

app.use((err, req, res, next) => {
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(503).set('Retry-After', '5').json({ error: 'temporarily unavailable' });
});

app.listen(process.env.PORT || 3000, () => console.log('api ready'));
