import pg from 'pg';
import Redis from 'ioredis';

export const STREAM = 'sales:batches';
export const DEAD = 'sales:dead';
export const GROUP = 'writers';
const CACHE_TTL_SECONDS = 5;

export const newRedis = () => new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

export const newPool = (max) => new pg.Pool({ connectionString: process.env.DATABASE_URL, max });

const SET_IF_NEWER = `
local cur = redis.call('HGET', KEYS[1], 'rev')
if not cur or tonumber(ARGV[1]) >= tonumber(cur) then
  redis.call('HSET', KEYS[1], 'rev', ARGV[1], 'total', ARGV[2])
  redis.call('EXPIRE', KEYS[1], ARGV[3])
end`;

export const cacheKey = (shopId) => `total:${shopId}`;

export const publishTotal = (redis, shopId, { rev, total_paise }) =>
  redis.eval(SET_IF_NEWER, 1, cacheKey(shopId), rev, total_paise, CACHE_TTL_SECONDS);
