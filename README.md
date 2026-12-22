# Sales sync: cloud side

## Run
    docker compose up --build
    docker compose exec api npm test       # behaviour tests
    docker compose exec api npm run load   # 200 shops x 50 sales, sent 5 times

## Flow
    desktop -> API -> Redis Stream -> worker -> PostgreSQL -> Redis total cache
    web     -> API (edit) ------------------> PostgreSQL

## API
| Method | Path | Purpose |
|---|---|---|
| POST | /shops/:shopId/batches | queue 1-500 sales, returns 202 |
| PATCH | /shops/:shopId/sales/:saleId | web edit (`amount_paise`, `deleted`, `expected_web_version`) |
| GET | /shops/:shopId/web-edits | desktop pulls owner corrections |
| GET | /shops/:shopId/total | dashboard total |

Sale: `{sale_id, amount_paise, deleted, client_rev, base_web_version}`

## Desktop contract
- `sale_id` is a UUID created once, when the sale is made.
- `client_rev` starts at 1 and increases with each local edit of that sale.
- `base_web_version` is the web version the till had **when the user made the edit** (not at upload time). New sale: 0.
- When pulling web edits, the till replaces its local copy, then stores the new version.

## Design decisions
- **Redis Streams** as the queue: durable (AOF, fsync always), with acknowledgements and takeover of unfinished messages. Redis is also the cache, so there is one less service.
- **Idempotency:** primary key `(shop_id, sale_id)`, upsert only if `client_rev` is higher, total recomputed with `SUM` instead of incremented.
- **Old vs new:** version numbers, not device clocks. A desktop edit is applied only if it has seen every web edit. **Web wins** a real conflict; the rejected edit is stored in `sync_conflicts`.
- **Connections:** API pool 5 + worker pool 10 = 15. Extra work waits in the queue or pool. Postgres is capped at 25. If you add replicas, keep the sum of pools under the cap (or add PgBouncer).
- **Deadlocks:** every writer locks the shop's `shop_totals` row first, so writes for one shop run one at a time and different shops run in parallel. Rows are also upserted in `sale_id` order, and deadlock errors are retried.
- **Cache:** written after commit, only if its `rev` is not older than the cached one. 5 s TTL repairs a missed write.

## If a worker crashes halfway
- **Before COMMIT:** Postgres rolls the whole transaction back. The message was not acknowledged, so another worker claims it after 15 s idle and processes it.
- **After COMMIT, before acknowledge:** it is processed again. The upsert changes nothing, the total is recomputed and the cache is refreshed.
- So delivery is at-least-once and the effect is exactly-once. Data errors go to `sales:dead`; other errors are retried.

Crash drill (a fresh stack, or run `docker compose down -v` first):

    CRASH_ONCE=1 docker compose up -d --build
    docker compose exec api npm test     # worker dies once, restarts, tests still pass

## Where AI's code was weak
While removing comments, the AI also deleted the end of a SQL query in `src/store.js`. The API and worker failed at startup with a syntax error. Re-running the tests exposed it; the line was restored and the tests, load test and crash drill passed again.

A second risk: a common AI suggestion is "newest timestamp wins". A till with a fast clock then overwrites the owner's correction. Reproduce:

    docker compose exec -T postgres psql -U app -d sales < demo/weak_timestamp.sql

It returns 100 instead of 900. The fix is `web_version` / `base_web_version` in `src/store.js`, covered by the test "old offline edit cannot overwrite a web edit".

## Limits
- No authentication. Production needs a per-shop token.
- "No 5xx" holds while Redis is up. If the queue is down the API returns 503 rather than accept data it could lose.
- 202 means queued, not saved. A rejected conflict is not reported in the upload response.
- `SUM` per batch grows with a shop's history. At scale, apply the difference between old and new rows inside the same transaction.
- One Redis node with its disk is a single point of failure.
- `/web-edits` is not paginated.
