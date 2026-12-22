-- "Newest timestamp wins", as often suggested. The till's clock runs 2 days fast.
CREATE TEMP TABLE t (id int PRIMARY KEY, amount int, edited_at timestamptz);
INSERT INTO t VALUES (1, 900, now());                        -- owner's web correction
INSERT INTO t VALUES (1, 100, now() + interval '2 days')     -- OLD offline edit
ON CONFLICT (id) DO UPDATE SET amount = EXCLUDED.amount, edited_at = EXCLUDED.edited_at
WHERE EXCLUDED.edited_at > t.edited_at;
SELECT amount AS "should be 900" FROM t;
