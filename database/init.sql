CREATE TABLE IF NOT EXISTS stress_items (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  price NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO stress_items (name, category, quantity, price)
SELECT
  'Item-' || g,
  CASE g % 10 WHEN 0 THEN 'cpu' WHEN 1 THEN 'storage' ELSE 'network' END,
  (random() * 1000)::integer,
  (random() * 500)::numeric(12,2)
FROM generate_series(1, 10000) AS g
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS stress_items_category_idx ON stress_items(category);
CREATE INDEX IF NOT EXISTS stress_items_updated_idx ON stress_items(updated_at);
