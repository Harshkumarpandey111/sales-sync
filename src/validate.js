const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const MAX_INT = 2147483647;
const MAX_AMOUNT = 1e11;

export const isUuid = (v) => typeof v === 'string' && UUID.test(v);
export const parseShopId = (v) => (/^\d+$/.test(v) && int(Number(v), 1, MAX_INT) ? Number(v) : null);
export const isAmount = (v) => int(v, -MAX_AMOUNT, MAX_AMOUNT);
export const isVersion = (v) => int(v, 0, MAX_INT);

export const isSale = (s) => Boolean(s) && isUuid(s.sale_id) && isAmount(s.amount_paise) &&
  typeof s.deleted === 'boolean' && int(s.client_rev, 1, Number.MAX_SAFE_INTEGER) &&
  isVersion(s.base_web_version);
