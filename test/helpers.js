import { randomUUID } from 'node:crypto';
import { STREAM, newRedis } from '../src/common.js';

export const API = process.env.API_URL || 'http://localhost:3000';
export const redis = newRedis();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sale = (amount_paise, extra = {}) =>
  ({ sale_id: randomUUID(), amount_paise, deleted: false, client_rev: 1, base_web_version: 0, ...extra });
export const newShop = () => 1 + Math.floor(Math.random() * 1e9);

export async function call(method, path, body) {
  const res = await fetch(API + path, {
    method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

export async function drain(timeout = 60000) {
  const end = Date.now() + timeout;
  while (await redis.xlen(STREAM)) {
    if (Date.now() > end) throw new Error('queue did not drain');
    await sleep(100);
  }
}
