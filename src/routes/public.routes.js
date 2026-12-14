'use strict';

const express = require('express');
const { query } = require('../config/db');
const { sseHandler } = require('../realtime/sse');
const accounting = require('../services/accounting.service');

const router = express.Router();

/**
 * GET /api/public/catalog
 * Devuelve tienda, categorías y productos (incluidos stock = 0).
 * NUNCA expone exchange_rate ni cost_usd.
 */
router.get('/catalog', async (req, res, next) => {
  try {
    const [settingsRes, categoriesRes, productsRes] = await Promise.all([
      query('SELECT store_name, store_tagline, whatsapp_number FROM settings WHERE id = 1'),
      query('SELECT id, name FROM categories ORDER BY name ASC'),
      query(
        `SELECT
           p.id,
           p.category_id,
           p.name,
           p.description,
           p.price_usd,
           ROUND(p.price_usd * s.exchange_rate, 2) AS price_bs,
           p.stock
         FROM products p
         CROSS JOIN settings s
         WHERE s.id = 1
         ORDER BY (p.stock > 0) DESC, p.id DESC`
      )
    ]);

    const store = settingsRes.rows[0] || {
      store_name: 'KITSUNE VAULT',
      store_tagline: '',
      whatsapp_number: ''
    };

    res.json({
      store: {
        storeName: store.store_name,
        storeTagline: store.store_tagline,
        whatsappNumber: store.whatsapp_number
      },
      categories: categoriesRes.rows.map((c) => ({
        id: c.id,
        name: c.name
      })),
      products: productsRes.rows.map((p) => ({
        id: p.id,
        categoryId: p.category_id,
        name: p.name,
        description: p.description || '',
        priceUsd: accounting.round2(p.price_usd),
        priceBs: accounting.round2(p.price_bs),
        stock: p.stock
      }))
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/public/orders
 * Crea un pedido pendiente (Opción A) sin descontar stock todavía.
 */
router.post('/orders', async (req, res, next) => {
  try {
    const { customerName, items } = req.body || {};
    const order = await accounting.createPendingOrder({ customerName, items });
    res.status(201).json(order);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/public/events
 * Canal Server-Sent Events para actualizar catálogo/stock en tiempo real.
 */
router.get('/events', sseHandler);

module.exports = router;