-- ============================================================================
-- seed.sql — Datos base iniciales (idempotente)
-- ============================================================================

INSERT INTO settings (id, store_name, store_tagline, whatsapp_number, exchange_rate, order_seq)
VALUES (
  1,
  'KITSUNE VAULT',
  'Coleccionables, Mangas y Merch Oficial de Anime',
  '584140000000',
  60.00,
  1001
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO categories (name) VALUES
  ('Figuras'),
  ('Mangas'),
  ('Ropa y Hoodies'),
  ('Accesorios')
ON CONFLICT (name) DO NOTHING;

-- Productos de prueba iniciales (solo se insertan si la tabla está vacía)
INSERT INTO products (category_id, name, description, cost_usd, price_usd, stock)
SELECT c.id, v.name, v.description, v.cost_usd, v.price_usd, v.stock
FROM (
  VALUES
    ('Figuras', 'Figura Satoru Gojo — Domain Expansion (18cm)', 'Figura de PVC pintada a mano con base temática de Jujutsu Kaisen.', 18.50, 34.99, 6),
    ('Mangas', 'Manga Chainsaw Man Vol. 1 — Edición Español', 'Tomo 1 en tapa blanda con sobrecubierta y páginas a color iniciales.', 6.20, 12.50, 14),
    ('Ropa y Hoodies', 'Hoodie Akatsuki Nubes Rojas — Algodón Pesado', 'Sudadera unisex con bordado frontal y espalda de alta resistencia.', 19.00, 38.00, 4),
    ('Accesorios', 'Llavero Metálico Katana Nichirin — Tanjiro', 'Aleación de zinc de 14cm con vaina incluida, ideal para mochilas.', 2.10, 6.50, 20),
    ('Figuras', 'Figura Monkey D. Luffy Gear 5 (22cm)', 'Edición coleccionista con efecto de nubes translúcidas en la base.', 24.00, 45.00, 0)
) AS v(cat_name, name, description, cost_usd, price_usd, stock)
JOIN categories c ON c.name = v.cat_name
WHERE NOT EXISTS (SELECT 1 FROM products LIMIT 1);