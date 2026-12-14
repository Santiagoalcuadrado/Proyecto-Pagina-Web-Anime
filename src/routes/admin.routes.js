'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { query } = require('../config/db');
const {
  setAdminCookie,
  clearAdminCookie,
  isRequestAuthenticated,
  requireAdmin,
  loginRateLimiter
} = require('../middlewares/auth');
const { AppError } = require('../middlewares/errorHandler');
const { broadcast } = require('../realtime/sse');
const accounting = require('../services/accounting.service');
const { toCSV } = require('../utils/csv');

const router = express.Router();

/* ============================================================================
   Autenticación (sin usuario, solo clave compleja)
   ============================================================================ */
router.get('/auth/status', async (req, res, next) => {
  try {
    const authenticated = await isRequestAuthenticated(req);
    res.json({ authenticated });
  } catch (err) {
    next(err);
  }
});

router.post('/auth/login', loginRateLimiter, async (req, res, next) => {
  try {
    const password = String(req.body?.password || '');
    if (!password) {
      throw new AppError('Ingresa la clave de administrador.', 400);
    }

    const { rows } = await query('SELECT admin_password_hash FROM settings WHERE id = 1');
    if (!rows.length || !rows[0].admin_password_hash) {
      throw new AppError('Clave de administrador no inicializada.', 500);
    }

    const valid = await bcrypt.compare(password, rows[0].admin_password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Clave incorrecta.' });
    }

    setAdminCookie(res, rows[0].admin_password_hash);
    return res.json({ authenticated: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/auth/logout', (req, res) => {
  clearAdminCookie(res);
  res.json({ ok: true });
});

/* -------- Todas las rutas debajo requieren sesión activa de /admin -------- */
router.use(requireAdmin);

router.post('/auth/password', async (req, res, next) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (newPassword.length < 10) {
      throw new AppError('La nueva clave debe tener al menos 10 caracteres.', 400);
    }

    const { rows } = await query('SELECT admin_password_hash FROM settings WHERE id = 1');
    const valid = await bcrypt.compare(currentPassword, rows[0].admin_password_hash);
    if (!valid) {
      throw new AppError('La clave actual es incorrecta.', 400);
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    await query(
      'UPDATE settings SET admin_password_hash = $1, updated_at = NOW() WHERE id = 1',
      [newHash]
    );

    setAdminCookie(res, newHash);
    res.json({ ok: true, message: 'Clave actualizada correctamente.' });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Carga completa del panel (Settings, Catálogo, Pedidos y Movimientos)
   ============================================================================ */
router.get('/bootstrap', async (req, res, next) => {
  try {
    const month = String(req.query.month || '');
    const year = String(req.query.year || new Date().getFullYear());

    const [
      settingsRes,
      categoriesRes,
      productsRes,
      pendingOrders,
      sales,
      losses,
      expenses,
      summary,
      monthlySeries
    ] = await Promise.all([
      query(
        'SELECT store_name, store_tagline, whatsapp_number, exchange_rate, order_seq FROM settings WHERE id = 1'
      ),
      query('SELECT id, name FROM categories ORDER BY name ASC'),
      query(
        `SELECT
           p.id, p.category_id, p.name, p.description, p.cost_usd, p.price_usd,
           ROUND(p.price_usd * s.exchange_rate, 2) AS price_bs,
           p.stock, p.created_at, p.updated_at
         FROM products p
         CROSS JOIN settings s
         WHERE s.id = 1
         ORDER BY p.id DESC`
      ),
      accounting.listPendingOrders(),
      accounting.listSales({ month }),
      accounting.listLosses({ month }),
      accounting.listExpenses({ month }),
      accounting.getFinancialSummary({ month }),
      accounting.getMonthlySeries(year)
    ]);

    const s = settingsRes.rows[0];
    res.json({
      settings: {
        storeName: s.store_name,
        storeTagline: s.store_tagline,
        whatsappNumber: s.whatsapp_number,
        exchangeRate: accounting.round2(s.exchange_rate),
        orderSeq: s.order_seq
      },
      categories: categoriesRes.rows,
      products: productsRes.rows.map((p) => ({
        id: p.id,
        categoryId: p.category_id,
        name: p.name,
        description: p.description || '',
        costUsd: accounting.round2(p.cost_usd),
        priceUsd: accounting.round2(p.price_usd),
        priceBs: accounting.round2(p.price_bs),
        stock: p.stock
      })),
      pendingOrders,
      sales,
      losses,
      expenses,
      summary,
      monthlySeries
    });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Configuración (tasa de cambio, nombre de tienda, WhatsApp)
   ============================================================================ */
router.put('/settings', async (req, res, next) => {
  try {
    const { storeName, storeTagline, whatsappNumber, exchangeRate } = req.body || {};
    const rate = Number(exchangeRate);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new AppError('La tasa de cambio debe ser mayor a 0.', 400);
    }

    const cleanName = String(storeName || '').trim() || 'MI TIENDA ANIME';
    const cleanTagline = String(storeTagline || '').trim();
    const cleanPhone = String(whatsappNumber || '').replace(/[^\d]/g, '');

    const { rows } = await query(
      `UPDATE settings
       SET store_name = $1,
           store_tagline = $2,
           whatsapp_number = $3,
           exchange_rate = $4,
           updated_at = NOW()
       WHERE id = 1
       RETURNING store_name, store_tagline, whatsapp_number, exchange_rate`,
      [cleanName, cleanTagline, cleanPhone, accounting.round2(rate)]
    );

    broadcast('catalog_updated', { reason: 'settings' });

    const s = rows[0];
    res.json({
      storeName: s.store_name,
      storeTagline: s.store_tagline,
      whatsappNumber: s.whatsapp_number,
      exchangeRate: accounting.round2(s.exchange_rate)
    });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Categorías
   ============================================================================ */
router.post('/categories', async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) throw new AppError('Escribe un nombre para la categoría.', 400);

    const { rows } = await query(
      'INSERT INTO categories (name) VALUES ($1) RETURNING id, name',
      [name.slice(0, 120)]
    );

    broadcast('catalog_updated', { reason: 'category_created' });
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.put('/categories/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const name = String(req.body?.name || '').trim();
    if (!name) throw new AppError('El nombre no puede estar vacío.', 400);

    const { rows } = await query(
      'UPDATE categories SET name = $1 WHERE id = $2 RETURNING id, name',
      [name.slice(0, 120), id]
    );
    if (!rows.length) throw new AppError('Categoría no encontrada.', 404);

    broadcast('catalog_updated', { reason: 'category_updated' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.delete('/categories/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await query('DELETE FROM categories WHERE id = $1', [id]);
    broadcast('catalog_updated', { reason: 'category_deleted' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Productos e Inventario (sin imágenes)
   ============================================================================ */
router.post('/products', async (req, res, next) => {
  try {
    const { name, categoryId, description, costUsd, priceUsd, stock } = req.body || {};
    const cleanName = String(name || '').trim();
    const cost = accounting.round2(costUsd);
    const price = accounting.round2(priceUsd);
    const qty = Math.max(0, parseInt(stock, 10) || 0);
    const catId = categoryId ? Number(categoryId) : null;

    if (!cleanName) throw new AppError('El nombre del producto es obligatorio.', 400);
    if (cost < 0) throw new AppError('El costo no puede ser negativo.', 400);
    if (price <= 0) throw new AppError('El precio de venta debe ser mayor a $0.00.', 400);

    const { rows } = await query(
      `INSERT INTO products (category_id, name, description, cost_usd, price_usd, stock)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, category_id, name, description, cost_usd, price_usd, stock`,
      [catId, cleanName.slice(0, 200), String(description || '').trim(), cost, price, qty]
    );

    broadcast('catalog_updated', { reason: 'product_created' });
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.put('/products/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { name, categoryId, description, costUsd, priceUsd, stock } = req.body || {};
    const cleanName = String(name || '').trim();
    const cost = accounting.round2(costUsd);
    const price = accounting.round2(priceUsd);
    const qty = Math.max(0, parseInt(stock, 10) || 0);
    const catId = categoryId ? Number(categoryId) : null;

    if (!cleanName) throw new AppError('El nombre del producto es obligatorio.', 400);
    if (cost < 0) throw new AppError('El costo no puede ser negativo.', 400);
    if (price <= 0) throw new AppError('El precio de venta debe ser mayor a $0.00.', 400);

    const { rows } = await query(
      `UPDATE products
       SET category_id = $1, name = $2, description = $3, cost_usd = $4, price_usd = $5, stock = $6
       WHERE id = $7
       RETURNING id, category_id, name, description, cost_usd, price_usd, stock`,
      [catId, cleanName.slice(0, 200), String(description || '').trim(), cost, price, qty, id]
    );
    if (!rows.length) throw new AppError('Producto no encontrado.', 404);

    broadcast('catalog_updated', { reason: 'product_updated' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.patch('/products/:id/stock', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const delta = parseInt(req.body?.delta, 10);
    if (!Number.isInteger(delta) || delta === 0) {
      throw new AppError('El ajuste de stock debe ser un número entero distinto de 0.', 400);
    }

    const { rows } = await query(
      `UPDATE products
       SET stock = stock + $1
       WHERE id = $2 AND (stock + $1) >= 0
       RETURNING id, name, stock`,
      [delta, id]
    );

    if (!rows.length) {
      throw new AppError('Producto no encontrado o el stock quedaría por debajo de 0.', 409);
    }

    broadcast('catalog_updated', { reason: 'stock_adjusted' });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    await query('DELETE FROM products WHERE id = $1', [id]);
    broadcast('catalog_updated', { reason: 'product_deleted' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Pedidos Web Pendientes (Confirmar / Cancelar)
   ============================================================================ */
router.post('/orders/:id/confirm', async (req, res, next) => {
  try {
    const sale = await accounting.confirmPendingOrder(req.params.id, {
      discountUsd: req.body?.discountUsd || 0,
      note: req.body?.note || ''
    });
    broadcast('catalog_updated', { reason: 'order_confirmed' });
    res.json(sale);
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:id/cancel', async (req, res, next) => {
  try {
    const cancelled = await accounting.cancelPendingOrder(req.params.id);
    res.json(cancelled);
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Ventas Informales (Fuera de la web)
   ============================================================================ */
router.post('/sales/informal', async (req, res, next) => {
  try {
    const { sale, touchedInventory } = await accounting.registerInformalSale(req.body || {});
    if (touchedInventory) {
      broadcast('catalog_updated', { reason: 'informal_sale' });
    }
    res.status(201).json(sale);
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Pérdidas / Mermas y Gastos Operativos
   ============================================================================ */
router.post('/losses', async (req, res, next) => {
  try {
    const record = await accounting.registerLoss(req.body || {});
    if (record.productId) {
      broadcast('catalog_updated', { reason: 'loss_registered' });
    }
    res.status(201).json(record);
  } catch (err) {
    next(err);
  }
});

router.delete('/losses/:id', async (req, res, next) => {
  try {
    await query('DELETE FROM losses WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post('/expenses', async (req, res, next) => {
  try {
    const record = await accounting.registerExpense(req.body || {});
    res.status(201).json(record);
  } catch (err) {
    next(err);
  }
});

router.delete('/expenses/:id', async (req, res, next) => {
  try {
    await query('DELETE FROM expenses WHERE id = $1', [Number(req.params.id)]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Analítica (KPIs y Serie Mensual)
   ============================================================================ */
router.get('/analytics/summary', async (req, res, next) => {
  try {
    const summary = await accounting.getFinancialSummary({
      month: req.query.month,
      from: req.query.from,
      to: req.query.to
    });
    res.json(summary);
  } catch (err) {
    next(err);
  }
});

router.get('/analytics/monthly', async (req, res, next) => {
  try {
    const series = await accounting.getMonthlySeries(req.query.year);
    res.json(series);
  } catch (err) {
    next(err);
  }
});

/* ============================================================================
   Exportación CSV (Excel) y Respaldo JSON
   ============================================================================ */
router.get('/export/ledger.csv', async (req, res, next) => {
  try {
    const month = String(req.query.month || '');
    const [sales, losses, expenses] = await Promise.all([
      accounting.listSales({ month }),
      accounting.listLosses({ month }),
      accounting.listExpenses({ month })
    ]);

    const headers = [
      'Fecha', 'Tipo', 'Canal/Categoría', 'Código/Concepto', 'Cliente/Detalle',
      'Ingreso USD', 'Descuento USD', 'Costo/Egreso USD', 'Ganancia/Impacto USD',
      'Tasa Bs', 'Impacto Bs', 'Nota'
    ];
    const rows = [];

    sales.forEach((s) => {
      const detail = s.items.map((i) => `${i.qty}x ${i.productName}`).join(' | ');
      rows.push([
        s.date,
        'VENTA',
        s.channel === 'web' ? 'Web' : `Informal (${s.source})`,
        s.code,
        `${s.customerName} — ${detail}`,
        s.netRevenueUsd.toFixed(2),
        s.discountUsd.toFixed(2),
        s.totalCostUsd.toFixed(2),
        s.grossProfitUsd.toFixed(2),
        s.exchangeRate.toFixed(2),
        s.grossProfitBs.toFixed(2),
        s.note
      ]);
    });

    losses.forEach((l) => {
      rows.push([
        l.date,
        'PÉRDIDA/MERMA',
        l.reason,
        l.productName,
        `${l.qty} uds. x $${l.unitCostUsd.toFixed(2)}`,
        '0.00',
        '0.00',
        l.totalLossUsd.toFixed(2),
        (-l.totalLossUsd).toFixed(2),
        l.exchangeRate.toFixed(2),
        (-l.totalLossBs).toFixed(2),
        l.note
      ]);
    });

    expenses.forEach((e) => {
      rows.push([
        e.date,
        'GASTO OPERATIVO',
        e.category,
        e.concept,
        '-',
        '0.00',
        '0.00',
        e.amountUsd.toFixed(2),
        (-e.amountUsd).toFixed(2),
        e.exchangeRate.toFixed(2),
        (-e.amountBs).toFixed(2),
        e.note
      ]);
    });

    const csv = toCSV(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="contabilidad_${month || 'historico'}.csv"`
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.get('/export/inventory.csv', async (req, res, next) => {
  try {
    const { rows: products } = await query(
      `SELECT
         p.name,
         COALESCE(c.name, 'Sin categoría') AS category_name,
         p.description,
         p.stock,
         p.cost_usd,
         p.price_usd,
         ROUND(p.price_usd * s.exchange_rate, 2) AS price_bs
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       CROSS JOIN settings s
       WHERE s.id = 1
       ORDER BY p.name ASC`
    );

    const headers = [
      'Producto', 'Categoría', 'Descripción', 'Stock',
      'Costo Unit. USD', 'Precio Venta USD', 'Precio Bs',
      'Margen Unit. USD', 'Capital en Stock USD'
    ];
    const rows = products.map((p) => {
      const cost = accounting.round2(p.cost_usd);
      const price = accounting.round2(p.price_usd);
      const bs = accounting.round2(p.price_bs);
      return [
        p.name,
        p.category_name,
        p.description || '',
        p.stock,
        cost.toFixed(2),
        price.toFixed(2),
        bs.toFixed(2),
        accounting.round2(price - cost).toFixed(2),
        accounting.round2(p.stock * cost).toFixed(2)
      ];
    });

    const csv = toCSV(headers, rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="inventario_${accounting.todayISO()}.csv"`
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.get('/backup/export', async (req, res, next) => {
  try {
    const [settingsRes, categoriesRes, productsRes, pendingOrders, sales, losses, expenses] =
      await Promise.all([
        query(
          'SELECT store_name, store_tagline, whatsapp_number, exchange_rate, order_seq FROM settings WHERE id = 1'
        ),
        query('SELECT * FROM categories ORDER BY id'),
        query('SELECT * FROM products ORDER BY id'),
        accounting.listPendingOrders(),
        accounting.listSales(),
        accounting.listLosses(),
        accounting.listExpenses()
      ]);

    const payload = {
      exportedAt: new Date().toISOString(),
      settings: settingsRes.rows[0],
      categories: categoriesRes.rows,
      products: productsRes.rows,
      pendingOrders,
      sales,
      losses,
      expenses
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="respaldo_tienda_${accounting.todayISO()}.json"`
    );
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

module.exports = router;