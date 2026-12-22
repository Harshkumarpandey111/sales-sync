// Lock order for every writer: shop_totals row, then sales. Prevents deadlocks.
export async function withTx(pool, fn, attempts = 3) {
  for (let i = 1; ; i++) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const result = await fn(db);
      await db.query('COMMIT');
      return result;
    } catch (err) {
      await db.query('ROLLBACK').catch(() => {});
      const retryable = err.code === '40P01' || err.code === '40001';
      if (!retryable || i >= attempts) throw err;
    } finally {
      db.release();
    }
  }
}

const lockShop = (db, shopId) => db.query(
  `INSERT INTO shop_totals (shop_id) VALUES ($1)
   ON CONFLICT (shop_id) DO UPDATE SET rev = shop_totals.rev + 1`, [shopId]);

const recomputeTotal = async (db, shopId) => (await db.query(
  `UPDATE shop_totals SET total_paise =
     (SELECT COALESCE(SUM(amount_paise), 0) FROM sales WHERE shop_id = $1 AND NOT deleted)
   WHERE shop_id = $1 RETURNING rev, total_paise`, [shopId])).rows[0];

const INCOMING = `jsonb_to_recordset($2::jsonb) AS i(
  sale_id uuid, amount_paise bigint, deleted boolean, client_rev bigint, base_web_version int)`;

export function saveBatch(pool, shopId, sales) {
  const latest = new Map();
  for (const s of sales) {
    const key = s.sale_id.toLowerCase();
    if (!latest.has(key) || s.client_rev > latest.get(key).client_rev) latest.set(key, s);
  }
  const params = [shopId, JSON.stringify([...latest.values()])];

  return withTx(pool, async (db) => {
    await lockShop(db, shopId);

    await db.query(
      `INSERT INTO sync_conflicts
       SELECT $1, i.sale_id, i.client_rev, i.amount_paise, i.deleted
       FROM ${INCOMING}
       JOIN sales s ON s.shop_id = $1 AND s.sale_id = i.sale_id
       WHERE i.base_web_version < s.web_version AND i.client_rev > s.client_rev
       ON CONFLICT DO NOTHING`, params);

    await db.query(
      `INSERT INTO sales AS s (shop_id, sale_id, amount_paise, deleted, client_rev, base_web_version)
       SELECT $1, i.sale_id, i.amount_paise, i.deleted, i.client_rev, i.base_web_version
       FROM ${INCOMING}
       ORDER BY i.sale_id
       ON CONFLICT (shop_id, sale_id) DO UPDATE SET
         amount_paise = EXCLUDED.amount_paise,
         deleted = EXCLUDED.deleted,
         client_rev = EXCLUDED.client_rev,
         base_web_version = EXCLUDED.base_web_version
       WHERE EXCLUDED.client_rev > s.client_rev
         AND EXCLUDED.base_web_version >= s.web_version`, params);

    return recomputeTotal(db, shopId);
  });
}

class Rollback extends Error {}

export async function webEdit(pool, shopId, saleId, { amount_paise, deleted, expected_web_version }) {
  try {
    return await withTx(pool, async (db) => {
      await lockShop(db, shopId);
      const { rows } = await db.query(
        `UPDATE sales SET amount_paise = $3, deleted = $4, web_version = web_version + 1
         WHERE shop_id = $1 AND sale_id = $2 AND web_version = $5
         RETURNING web_version`,
        [shopId, saleId, amount_paise, deleted, expected_web_version]);
      if (!rows.length) {
        const found = await db.query(
          'SELECT 1 FROM sales WHERE shop_id = $1 AND sale_id = $2', [shopId, saleId]);
        throw Object.assign(new Rollback(), { status: found.rowCount ? 409 : 404 });
      }
      return { status: 200, web_version: rows[0].web_version, totals: await recomputeTotal(db, shopId) };
    });
  } catch (err) {
    if (err instanceof Rollback) return { status: err.status };
    throw err;
  }
}
