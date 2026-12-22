import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { call, sale, newShop, drain, redis } from './helpers.js';

after(() => redis.quit());

const upload = async (shop, sales) => {
  assert.equal((await call('POST', `/shops/${shop}/batches`, { sales })).status, 202);
  await drain();
};
const total = async (shop) => (await call('GET', `/shops/${shop}/total`)).body.total_paise;
const edit = (shop, id, amount_paise, expected_web_version) =>
  call('PATCH', `/shops/${shop}/sales/${id}`, { amount_paise, expected_web_version });

test('same batch five times does not change the total', async () => {
  const shop = newShop(), batch = [sale(100), sale(250)];
  for (let i = 0; i < 5; i++) await upload(shop, batch);
  assert.equal(await total(shop), 350);
});

test('old offline edit cannot overwrite a web edit, even with a higher client_rev', async () => {
  const shop = newShop(), s = sale(100);
  await upload(shop, [s]);
  assert.equal((await edit(shop, s.sale_id, 900, 0)).status, 200);
  await upload(shop, [s]);
  await upload(shop, [{ ...s, amount_paise: 50, client_rev: 9 }]);
  assert.equal(await total(shop), 900);
});

test('desktop edit that has seen the web edit is applied', async () => {
  const shop = newShop(), s = sale(100);
  await upload(shop, [s]);
  await edit(shop, s.sale_id, 900, 0);
  await upload(shop, [{ ...s, amount_paise: 700, client_rev: 2, base_web_version: 1 }]);
  assert.equal(await total(shop), 700);
});

test('out-of-order and repeated ids keep the highest revision; delete lowers total', async () => {
  const shop = newShop(), s = sale(100);
  await upload(shop, [{ ...s, amount_paise: 300, client_rev: 3 }, s]);
  await upload(shop, [{ ...s, amount_paise: 200, client_rev: 2 }]);
  assert.equal(await total(shop), 300);
  await upload(shop, [{ ...s, client_rev: 4, deleted: true }]);
  assert.equal(await total(shop), 0);
});

test('stale web edit gets 409, bad input gets 400', async () => {
  const shop = newShop(), s = sale(100);
  await upload(shop, [s]);
  await edit(shop, s.sale_id, 200, 0);
  assert.equal((await edit(shop, s.sale_id, 300, 0)).status, 409);
  assert.equal((await call('POST', `/shops/${shop}/batches`, { sales: [{ ...s, amount_paise: 1.5 }] })).status, 400);
});
