CREATE TABLE sales (
  shop_id          INTEGER NOT NULL,
  sale_id          UUID    NOT NULL,
  amount_paise     BIGINT  NOT NULL,
  deleted          BOOLEAN NOT NULL DEFAULT FALSE,
  client_rev       BIGINT  NOT NULL,
  base_web_version INTEGER NOT NULL,
  web_version      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (shop_id, sale_id)
);

CREATE TABLE shop_totals (
  shop_id     INTEGER PRIMARY KEY,
  total_paise BIGINT NOT NULL DEFAULT 0,
  rev         BIGINT NOT NULL DEFAULT 1
);

CREATE TABLE sync_conflicts (
  shop_id      INTEGER NOT NULL,
  sale_id      UUID    NOT NULL,
  client_rev   BIGINT  NOT NULL,
  amount_paise BIGINT  NOT NULL,
  deleted      BOOLEAN NOT NULL,
  PRIMARY KEY (shop_id, sale_id, client_rev)
);
