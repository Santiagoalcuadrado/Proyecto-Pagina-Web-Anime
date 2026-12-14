-- ============================================================================
-- schema.sql — Esquema relacional para Neon (PostgreSQL)
-- ============================================================================

BEGIN;

-- 1. Configuración global (fila única garantizada por CHECK id = 1)
CREATE TABLE IF NOT EXISTS settings (
  id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  store_name          VARCHAR(120) NOT NULL DEFAULT 'KITSUNE VAULT',
  store_tagline       VARCHAR(240) NOT NULL DEFAULT 'Coleccionables, Mangas y Merch de Anime',
  whatsapp_number     VARCHAR(30)  NOT NULL DEFAULT '584140000000',
  exchange_rate       NUMERIC(12,2) NOT NULL DEFAULT 60.00 CHECK (exchange_rate > 0),
  admin_password_hash TEXT NOT NULL DEFAULT '',
  order_seq           INTEGER NOT NULL DEFAULT 1001 CHECK (order_seq >= 1),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Categorías
CREATE TABLE IF NOT EXISTS categories (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Productos (sin imágenes; stock en 0 sigue visible en tienda)
CREATE TABLE IF NOT EXISTS products (
  id          SERIAL PRIMARY KEY,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  name        VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  cost_usd    NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (cost_usd >= 0),
  price_usd   NUMERIC(12,2) NOT NULL CHECK (price_usd > 0),
  stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Pedidos web pendientes (Opción A: confirmación manual en /admin)
CREATE TABLE IF NOT EXISTS pending_orders (
  id            SERIAL PRIMARY KEY,
  code          VARCHAR(32) NOT NULL UNIQUE,
  customer_name VARCHAR(150) NOT NULL DEFAULT 'Cliente sin nombre',
  total_usd     NUMERIC(12,2) NOT NULL CHECK (total_usd >= 0),
  total_bs      NUMERIC(12,2) NOT NULL CHECK (total_bs >= 0),
  status        VARCHAR(16) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'confirmed', 'cancelled')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS pending_order_items (
  id             SERIAL PRIMARY KEY,
  order_id       INTEGER NOT NULL REFERENCES pending_orders(id) ON DELETE CASCADE,
  product_id     INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name   VARCHAR(200) NOT NULL,
  qty            INTEGER NOT NULL CHECK (qty > 0),
  unit_price_usd NUMERIC(12,2) NOT NULL CHECK (unit_price_usd >= 0),
  unit_cost_usd  NUMERIC(12,2) NOT NULL CHECK (unit_cost_usd >= 0)
);

-- 5. Ventas definitivas (Web confirmadas + Informales fuera de la web)
CREATE TABLE IF NOT EXISTS sales (
  id               SERIAL PRIMARY KEY,
  code             VARCHAR(32) NOT NULL UNIQUE,
  channel          VARCHAR(16) NOT NULL CHECK (channel IN ('web', 'informal')),
  source           VARCHAR(100) NOT NULL DEFAULT 'Tienda Web',
  customer_name    VARCHAR(150) NOT NULL DEFAULT 'Cliente',
  sale_date        DATE NOT NULL DEFAULT CURRENT_DATE,
  gross_usd        NUMERIC(12,2) NOT NULL CHECK (gross_usd >= 0),
  discount_usd     NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (discount_usd >= 0),
  net_revenue_usd  NUMERIC(12,2) NOT NULL CHECK (net_revenue_usd >= 0),
  total_cost_usd   NUMERIC(12,2) NOT NULL CHECK (total_cost_usd >= 0),
  gross_profit_usd NUMERIC(12,2) NOT NULL,
  exchange_rate    NUMERIC(12,2) NOT NULL CHECK (exchange_rate > 0),
  net_revenue_bs   NUMERIC(12,2) NOT NULL,
  gross_profit_bs  NUMERIC(12,2) NOT NULL,
  note             TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (discount_usd <= gross_usd)
);

CREATE TABLE IF NOT EXISTS sale_items (
  id             SERIAL PRIMARY KEY,
  sale_id        INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id     INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name   VARCHAR(200) NOT NULL,
  qty            INTEGER NOT NULL CHECK (qty > 0),
  unit_price_usd NUMERIC(12,2) NOT NULL CHECK (unit_price_usd >= 0),
  unit_cost_usd  NUMERIC(12,2) NOT NULL CHECK (unit_cost_usd >= 0)
);

-- 6. Pérdidas y mermas de mercancía
CREATE TABLE IF NOT EXISTS losses (
  id             SERIAL PRIMARY KEY,
  loss_date      DATE NOT NULL DEFAULT CURRENT_DATE,
  product_id     INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_name   VARCHAR(200) NOT NULL,
  qty            INTEGER NOT NULL CHECK (qty > 0),
  unit_cost_usd  NUMERIC(12,2) NOT NULL CHECK (unit_cost_usd >= 0),
  total_loss_usd NUMERIC(12,2) NOT NULL CHECK (total_loss_usd >= 0),
  exchange_rate  NUMERIC(12,2) NOT NULL CHECK (exchange_rate > 0),
  total_loss_bs  NUMERIC(12,2) NOT NULL,
  reason         VARCHAR(80) NOT NULL DEFAULT 'Dañado',
  note           TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Gastos operativos externos
CREATE TABLE IF NOT EXISTS expenses (
  id            SERIAL PRIMARY KEY,
  expense_date  DATE NOT NULL DEFAULT CURRENT_DATE,
  concept       VARCHAR(200) NOT NULL,
  category      VARCHAR(80) NOT NULL DEFAULT 'Otro',
  amount_usd    NUMERIC(12,2) NOT NULL CHECK (amount_usd > 0),
  exchange_rate NUMERIC(12,2) NOT NULL CHECK (exchange_rate > 0),
  amount_bs     NUMERIC(12,2) NOT NULL,
  note          TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trigger para actualizar updated_at en products automáticamente
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_products_updated_at ON products;
CREATE TRIGGER trg_products_updated_at
BEFORE UPDATE ON products
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Índices para acelerar filtros de tienda y reportes mensuales
CREATE INDEX IF NOT EXISTS idx_products_category       ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_pending_orders_status   ON pending_orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pending_items_order     ON pending_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_sales_date              ON sales(sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_channel           ON sales(channel);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale         ON sale_items(sale_id);
CREATE INDEX IF NOT EXISTS idx_losses_date             ON losses(loss_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_date           ON expenses(expense_date DESC);

COMMIT;