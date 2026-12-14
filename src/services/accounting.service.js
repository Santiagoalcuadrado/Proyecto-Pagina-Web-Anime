'use strict';

const { query, withTransaction } = require('../config/db');
const { AppError } = require('../middlewares/errorHandler');

function round2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function todayISO() {
  const d = new Date();
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function isValidISODate(str) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(str || ''));
}

function isValidYearMonth(str) {
  return /^\d{4}-\d{2}$/.test(String(str || ''));
}

function buildDateFilter(columnName, { month, from, to }) {
  const clauses = [];
  const params = [];

  if (month && isValidYearMonth(month)) {
    params.push(month);
    clauses.push(`TO_CHAR(${columnName}, 'YYYY-MM') = $${params.length}`);
  } else {
    if (from && isValidISODate(from)) {
      params.push(from);
      clauses.push(`${columnName} >= $${params.length}::date`);
    }
    if (to && isValidISODate(to)) {
      params.push(to);
      clauses.push(`${columnName} <= $${params.length}::date`);
    }
  }

  return {
    where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
    params
  };
}

/* ============================================================================
   1. Pedido Web Pendiente (Opción A: valida stock, NO descuenta todavía)
   ============================================================================ */
async function createPendingOrder({ customerName, items }) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('El carrito está vacío.', 400);
  }

  // Consolidar cantidades por producto si llegan repetidos
  const qtyByProduct = new Map();
  for (const raw of items) {
    const productId = Number(raw.productId);
    const qty = parseInt(raw.qty, 10);
    if (!Number.isInteger(productId) || productId <= 0) {
      throw new AppError('Producto inválido en el carrito.', 400);
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new AppError('Las cantidades deben ser mayores a 0.', 400);
    }
    qtyByProduct.set(productId, (qtyByProduct.get(productId) || 0) + qty);
  }

  const productIds = Array.from(qtyByProduct.keys()).sort((a, b) => a - b);

  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query(
      `UPDATE settings
       SET order_seq = order_seq + 1, updated_at = NOW()
       WHERE id = 1
       RETURNING (order_seq - 1) AS seq, exchange_rate, whatsapp_number, store_name`
    );
    if (!settingsRows.length) {
      throw new AppError('Configuración de tienda no inicializada.', 500);
    }

    const cfg = settingsRows[0];
    const exchangeRate = Number(cfg.exchange_rate);

    const { rows: prodRows } = await client.query(
      `SELECT id, name, cost_usd, price_usd, stock
       FROM products
       WHERE id = ANY($1::int[])
       ORDER BY id`,
      [productIds]
    );

    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const normalizedItems = [];
    let totalUsd = 0;

    for (const [productId, qty] of qtyByProduct.entries()) {
      const prod = prodMap.get(productId);
      if (!prod) {
        throw new AppError('Uno de los productos seleccionados ya no está disponible.', 404);
      }
      if (prod.stock < qty) {
        throw new AppError(
          `Stock insuficiente para "${prod.name}". Disponibles: ${prod.stock}.`,
          409
        );
      }

      const unitPriceUsd = round2(prod.price_usd);
      const unitPriceBs = round2(unitPriceUsd * exchangeRate);
      const lineUsd = round2(unitPriceUsd * qty);
      const lineBs = round2(lineUsd * exchangeRate);

      totalUsd = round2(totalUsd + lineUsd);
      normalizedItems.push({
        productId: prod.id,
        productName: prod.name,
        qty,
        unitPriceUsd,
        unitPriceBs,
        lineUsd,
        lineBs,
        unitCostUsd: round2(prod.cost_usd) // Solo se persiste en BD, nunca sale al cliente
      });
    }

    const totalBs = round2(totalUsd * exchangeRate);
    const code = `WEB-${cfg.seq}`;
    const cleanCustomer = String(customerName || '').trim().slice(0, 150) || 'Cliente sin nombre';

    const { rows: orderRows } = await client.query(
      `INSERT INTO pending_orders (code, customer_name, total_usd, total_bs, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING id, code, customer_name, total_usd, total_bs, status, created_at`,
      [code, cleanCustomer, totalUsd, totalBs]
    );
    const order = orderRows[0];

    for (const item of normalizedItems) {
      await client.query(
        `INSERT INTO pending_order_items
           (order_id, product_id, product_name, qty, unit_price_usd, unit_cost_usd)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [order.id, item.productId, item.productName, item.qty, item.unitPriceUsd, item.unitCostUsd]
      );
    }

    // Respuesta pública estrictamente sanitizada (sin cost_usd ni exchange_rate)
    return {
      id: order.id,
      code: order.code,
      customerName: order.customer_name,
      totalUsd: round2(order.total_usd),
      totalBs: round2(order.total_bs),
      whatsappNumber: cfg.whatsapp_number,
      storeName: cfg.store_name,
      items: normalizedItems.map(({ unitCostUsd, ...publicItem }) => publicItem)
    };
  });
}

/* ============================================================================
   2. Confirmar Pedido Web (transacción atómica con SELECT ... FOR UPDATE)
   ============================================================================ */
async function confirmPendingOrder(orderId, { discountUsd = 0, note = '' } = {}) {
  const id = Number(orderId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('ID de pedido inválido.', 400);
  }

  return withTransaction(async (client) => {
    const { rows: orderRows } = await client.query(
      'SELECT * FROM pending_orders WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!orderRows.length) throw new AppError('Pedido no encontrado.', 404);

    const order = orderRows[0];
    if (order.status !== 'pending') {
      throw new AppError('Este pedido ya fue procesado anteriormente.', 409);
    }

    const { rows: orderItems } = await client.query(
      'SELECT * FROM pending_order_items WHERE order_id = $1 ORDER BY id',
      [id]
    );
    if (!orderItems.length) {
      throw new AppError('El pedido no contiene productos.', 400);
    }

    const { rows: settingsRows } = await client.query(
      'SELECT exchange_rate FROM settings WHERE id = 1'
    );
    const exchangeRate = Number(settingsRows[0].exchange_rate);

    const neededByProduct = new Map();
    for (const item of orderItems) {
      if (!item.product_id) {
        throw new AppError(`El producto "${item.product_name}" fue eliminado del catálogo.`, 409);
      }
      neededByProduct.set(item.product_id, (neededByProduct.get(item.product_id) || 0) + item.qty);
    }

    const productIds = Array.from(neededByProduct.keys()).sort((a, b) => a - b);
    const { rows: prodRows } = await client.query(
      `SELECT id, name, cost_usd, stock
       FROM products
       WHERE id = ANY($1::int[])
       ORDER BY id
       FOR UPDATE`,
      [productIds]
    );
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));

    for (const [pid, reqQty] of neededByProduct.entries()) {
      const prod = prodMap.get(pid);
      if (!prod) throw new AppError('Uno de los productos del pedido ya no existe.', 409);
      if (prod.stock < reqQty) {
        throw new AppError(
          `Stock insuficiente para "${prod.name}". Disponibles: ${prod.stock}, requeridos: ${reqQty}.`,
          409
        );
      }
    }

    // Descontar inventario
    for (const [pid, reqQty] of neededByProduct.entries()) {
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [reqQty, pid]);
    }

    const grossUsd = round2(order.total_usd);
    const discount = Math.max(0, round2(discountUsd));
    if (discount > grossUsd) {
      throw new AppError('El descuento no puede superar el total del pedido.', 400);
    }

    let totalCostUsd = 0;
    const finalizedItems = orderItems.map((item) => {
      const prod = prodMap.get(item.product_id);
      const unitCostUsd = round2(prod.cost_usd);
      totalCostUsd = round2(totalCostUsd + unitCostUsd * item.qty);
      return {
        productId: item.product_id,
        productName: item.product_name,
        qty: item.qty,
        unitPriceUsd: round2(item.unit_price_usd),
        unitCostUsd
      };
    });

    const netRevenueUsd = round2(grossUsd - discount);
    const grossProfitUsd = round2(netRevenueUsd - totalCostUsd);
    const netRevenueBs = round2(netRevenueUsd * exchangeRate);
    const grossProfitBs = round2(grossProfitUsd * exchangeRate);

    const { rows: saleRows } = await client.query(
      `INSERT INTO sales (
         code, channel, source, customer_name, sale_date,
         gross_usd, discount_usd, net_revenue_usd, total_cost_usd, gross_profit_usd,
         exchange_rate, net_revenue_bs, gross_profit_bs, note
       )
       VALUES ($1, 'web', 'Tienda Web', $2, CURRENT_DATE, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        order.code,
        order.customer_name,
        grossUsd,
        discount,
        netRevenueUsd,
        totalCostUsd,
        grossProfitUsd,
        exchangeRate,
        netRevenueBs,
        grossProfitBs,
        String(note || '').trim()
      ]
    );
    const sale = saleRows[0];

    for (const item of finalizedItems) {
      await client.query(
        `INSERT INTO sale_items
           (sale_id, product_id, product_name, qty, unit_price_usd, unit_cost_usd)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [sale.id, item.productId, item.productName, item.qty, item.unitPriceUsd, item.unitCostUsd]
      );
    }

    await client.query(
      `UPDATE pending_orders
       SET status = 'confirmed', resolved_at = NOW()
       WHERE id = $1`,
      [id]
    );

    return formatSaleRow(sale, finalizedItems);
  });
}

async function cancelPendingOrder(orderId) {
  const id = Number(orderId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError('ID de pedido inválido.', 400);
  }

  const { rows } = await query(
    `UPDATE pending_orders
     SET status = 'cancelled', resolved_at = NOW()
     WHERE id = $1 AND status = 'pending'
     RETURNING id, code, status, resolved_at`,
    [id]
  );

  if (!rows.length) {
    throw new AppError('Pedido no encontrado o ya fue procesado.', 404);
  }
  return rows[0];
}

/* ============================================================================
   3. Ventas / Compras Informales (Fuera de la web)
   ============================================================================ */
async function registerInformalSale({
  items,
  customerName,
  source = 'Venta directa',
  discountUsd = 0,
  date,
  note = ''
}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new AppError('Agrega al menos un producto a la venta informal.', 400);
  }

  const saleDate = isValidISODate(date) ? date : todayISO();

  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query(
      `UPDATE settings
       SET order_seq = order_seq + 1, updated_at = NOW()
       WHERE id = 1
       RETURNING (order_seq - 1) AS seq, exchange_rate`
    );
    const seq = settingsRows[0].seq;
    const exchangeRate = Number(settingsRows[0].exchange_rate);

    const neededByProduct = new Map();
    for (const item of items) {
      const qty = parseInt(item.qty, 10);
      if (!Number.isInteger(qty) || qty <= 0) {
        throw new AppError('Todas las cantidades deben ser mayores a 0.', 400);
      }
      if (item.productId) {
        const pid = Number(item.productId);
        if (!Number.isInteger(pid) || pid <= 0) {
          throw new AppError('ID de producto inválido.', 400);
        }
        neededByProduct.set(pid, (neededByProduct.get(pid) || 0) + qty);
      }
    }

    const prodMap = new Map();
    if (neededByProduct.size > 0) {
      const productIds = Array.from(neededByProduct.keys()).sort((a, b) => a - b);
      const { rows: prodRows } = await client.query(
        `SELECT id, name, cost_usd, price_usd, stock
         FROM products
         WHERE id = ANY($1::int[])
         ORDER BY id
         FOR UPDATE`,
        [productIds]
      );
      prodRows.forEach((p) => prodMap.set(p.id, p));

      for (const [pid, reqQty] of neededByProduct.entries()) {
        const prod = prodMap.get(pid);
        if (!prod) throw new AppError('Uno de los productos seleccionados ya no existe.', 404);
        if (prod.stock < reqQty) {
          throw new AppError(
            `Stock insuficiente para "${prod.name}". Disponibles: ${prod.stock}.`,
            409
          );
        }
      }

      for (const [pid, reqQty] of neededByProduct.entries()) {
        await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [reqQty, pid]);
      }
    }

    let grossUsd = 0;
    let totalCostUsd = 0;
    const finalItems = items.map((item) => {
      const qty = parseInt(item.qty, 10);
      const pid = item.productId ? Number(item.productId) : null;
      let productName = String(item.productName || '').trim();
      let unitPriceUsd = round2(item.unitPriceUsd);
      let unitCostUsd = round2(item.unitCostUsd);

      if (pid) {
        const prod = prodMap.get(pid);
        productName = prod.name;
        if (item.unitPriceUsd === undefined || item.unitPriceUsd === '') {
          unitPriceUsd = round2(prod.price_usd);
        }
        if (item.unitCostUsd === undefined || item.unitCostUsd === '') {
          unitCostUsd = round2(prod.cost_usd);
        }
      }

      if (!productName) {
        throw new AppError('Todo artículo libre debe tener un nombre.', 400);
      }
      if (unitPriceUsd < 0 || unitCostUsd < 0) {
        throw new AppError('Precios y costos no pueden ser negativos.', 400);
      }

      grossUsd = round2(grossUsd + unitPriceUsd * qty);
      totalCostUsd = round2(totalCostUsd + unitCostUsd * qty);

      return {
        productId: pid,
        productName: productName.slice(0, 200),
        qty,
        unitPriceUsd,
        unitCostUsd
      };
    });

    const discount = Math.max(0, round2(discountUsd));
    if (discount > grossUsd) {
      throw new AppError('El descuento no puede superar el total bruto de la venta.', 400);
    }

    const netRevenueUsd = round2(grossUsd - discount);
    const grossProfitUsd = round2(netRevenueUsd - totalCostUsd);
    const netRevenueBs = round2(netRevenueUsd * exchangeRate);
    const grossProfitBs = round2(grossProfitUsd * exchangeRate);
    const code = `INF-${seq}`;

    const { rows: saleRows } = await client.query(
      `INSERT INTO sales (
         code, channel, source, customer_name, sale_date,
         gross_usd, discount_usd, net_revenue_usd, total_cost_usd, gross_profit_usd,
         exchange_rate, net_revenue_bs, gross_profit_bs, note
       )
       VALUES ($1, 'informal', $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        code,
        String(source || 'Venta directa').trim().slice(0, 100),
        String(customerName || '').trim().slice(0, 150) || 'Cliente informal',
        saleDate,
        grossUsd,
        discount,
        netRevenueUsd,
        totalCostUsd,
        grossProfitUsd,
        exchangeRate,
        netRevenueBs,
        grossProfitBs,
        String(note || '').trim()
      ]
    );
    const sale = saleRows[0];

    for (const item of finalItems) {
      await client.query(
        `INSERT INTO sale_items
           (sale_id, product_id, product_name, qty, unit_price_usd, unit_cost_usd)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [sale.id, item.productId, item.productName, item.qty, item.unitPriceUsd, item.unitCostUsd]
      );
    }

    return {
      sale: formatSaleRow(sale, finalItems),
      touchedInventory: neededByProduct.size > 0
    };
  });
}

/* ============================================================================
   4. Pérdidas / Mermas de Mercancía
   ============================================================================ */
async function registerLoss({ productId, customName, qty, unitCostUsd, reason, date, note = '' }) {
  const quantity = parseInt(qty, 10);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new AppError('La cantidad perdida debe ser mayor a 0.', 400);
  }
  const lossDate = isValidISODate(date) ? date : todayISO();

  return withTransaction(async (client) => {
    const { rows: settingsRows } = await client.query(
      'SELECT exchange_rate FROM settings WHERE id = 1'
    );
    const exchangeRate = Number(settingsRows[0].exchange_rate);

    let pid = null;
    let productName = String(customName || '').trim();
    let cost = round2(unitCostUsd);

    if (productId) {
      pid = Number(productId);
      const { rows: prodRows } = await client.query(
        'SELECT id, name, cost_usd, stock FROM products WHERE id = $1 FOR UPDATE',
        [pid]
      );
      if (!prodRows.length) throw new AppError('Producto no encontrado.', 404);
      const prod = prodRows[0];
      if (prod.stock < quantity) {
        throw new AppError(
          `No puedes registrar ${quantity} unidades perdidas si solo hay ${prod.stock} en stock.`,
          409
        );
      }
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [quantity, pid]);
      productName = prod.name;
      cost = round2(prod.cost_usd);
    } else {
      if (!productName) {
        throw new AppError('Selecciona un producto o escribe la descripción de la pérdida.', 400);
      }
      if (cost < 0) throw new AppError('El costo unitario no puede ser negativo.', 400);
    }

    const totalLossUsd = round2(cost * quantity);
    const totalLossBs = round2(totalLossUsd * exchangeRate);

    const { rows } = await client.query(
      `INSERT INTO losses (
         loss_date, product_id, product_name, qty, unit_cost_usd,
         total_loss_usd, exchange_rate, total_loss_bs, reason, note
       )
       VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        lossDate,
        pid,
        productName.slice(0, 200),
        quantity,
        cost,
        totalLossUsd,
        exchangeRate,
        totalLossBs,
        String(reason || 'Dañado').trim().slice(0, 80),
        String(note || '').trim()
      ]
    );

    return formatLossRow(rows[0]);
  });
}

/* ============================================================================
   5. Gastos Operativos Externos
   ============================================================================ */
async function registerExpense({ concept, category, amountUsd, date, note = '' }) {
  const cleanConcept = String(concept || '').trim();
  const usd = round2(amountUsd);
  if (!cleanConcept) throw new AppError('Escribe el concepto del gasto.', 400);
  if (usd <= 0) throw new AppError('El monto del gasto debe ser mayor a $0.00.', 400);

  const expenseDate = isValidISODate(date) ? date : todayISO();
  const { rows: settingsRows } = await query('SELECT exchange_rate FROM settings WHERE id = 1');
  const exchangeRate = Number(settingsRows[0].exchange_rate);
  const amountBs = round2(usd * exchangeRate);

  const { rows } = await query(
    `INSERT INTO expenses (
       expense_date, concept, category, amount_usd, exchange_rate, amount_bs, note
     )
     VALUES ($1::date, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      expenseDate,
      cleanConcept.slice(0, 200),
      String(category || 'Otro').trim().slice(0, 80),
      usd,
      exchangeRate,
      amountBs,
      String(note || '').trim()
    ]
  );

  return formatExpenseRow(rows[0]);
}

/* ============================================================================
   6. Resumen Financiero (KPIs) y Serie Mensual para Gráficos
   ============================================================================ */
async function getFinancialSummary(filters = {}) {
  const salesFilter = buildDateFilter('sale_date', filters);
  const lossesFilter = buildDateFilter('loss_date', filters);
  const expensesFilter = buildDateFilter('expense_date', filters);

  const [salesRes, lossesRes, expensesRes, invRes, pendingRes] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS sales_count,
         COUNT(*) FILTER (WHERE channel = 'web')::int AS web_sales_count,
         COUNT(*) FILTER (WHERE channel = 'informal')::int AS informal_sales_count,
         COALESCE(SUM(gross_usd), 0) AS gross_sales_usd,
         COALESCE(SUM(discount_usd), 0) AS discounts_usd,
         COALESCE(SUM(net_revenue_usd), 0) AS net_revenue_usd,
         COALESCE(SUM(net_revenue_bs), 0) AS net_revenue_bs,
         COALESCE(SUM(total_cost_usd), 0) AS cogs_usd,
         COALESCE(SUM(ROUND(total_cost_usd * exchange_rate, 2)), 0) AS cogs_bs
       FROM sales
       ${salesFilter.where}`,
      salesFilter.params
    ),
    query(
      `SELECT
         COALESCE(SUM(total_loss_usd), 0) AS losses_usd,
         COALESCE(SUM(total_loss_bs), 0) AS losses_bs
       FROM losses
       ${lossesFilter.where}`,
      lossesFilter.params
    ),
    query(
      `SELECT
         COALESCE(SUM(amount_usd), 0) AS expenses_usd,
         COALESCE(SUM(amount_bs), 0) AS expenses_bs
       FROM expenses
       ${expensesFilter.where}`,
      expensesFilter.params
    ),
    query(
      `SELECT
         COALESCE(SUM(stock), 0)::int AS total_units,
         COALESCE(SUM(stock * cost_usd), 0) AS inv_cost_usd,
         COALESCE(SUM(stock * price_usd), 0) AS inv_retail_usd
       FROM products`
    ),
    query(`SELECT COUNT(*)::int AS pending_count FROM pending_orders WHERE status = 'pending'`)
  ]);

  const s = salesRes.rows[0];
  const l = lossesRes.rows[0];
  const e = expensesRes.rows[0];
  const inv = invRes.rows[0];
  const p = pendingRes.rows[0];

  const grossSalesUsd = round2(s.gross_sales_usd);
  const discountsUsd = round2(s.discounts_usd);
  const netRevenueUsd = round2(s.net_revenue_usd);
  const netRevenueBs = round2(s.net_revenue_bs);
  const cogsUsd = round2(s.cogs_usd);
  const cogsBs = round2(s.cogs_bs);
  const grossProfitUsd = round2(netRevenueUsd - cogsUsd);

  const lossesUsd = round2(l.losses_usd);
  const lossesBs = round2(l.losses_bs);
  const expensesUsd = round2(e.expenses_usd);
  const expensesBs = round2(e.expenses_bs);

  const netProfitUsd = round2(grossProfitUsd - lossesUsd - expensesUsd);
  const netProfitBs = round2(netRevenueBs - cogsBs - lossesBs - expensesBs);

  return {
    salesCount: s.sales_count,
    webSalesCount: s.web_sales_count,
    informalSalesCount: s.informal_sales_count,
    grossSalesUsd,
    discountsUsd,
    netRevenueUsd,
    netRevenueBs,
    cogsUsd,
    grossProfitUsd,
    lossesUsd,
    lossesBs,
    expensesUsd,
    expensesBs,
    netProfitUsd,
    netProfitBs,
    inventoryCostValueUsd: round2(inv.inv_cost_usd),
    inventoryRetailValueUsd: round2(inv.inv_retail_usd),
    totalUnitsInStock: inv.total_units,
    pendingCount: p.pending_count
  };
}

async function getMonthlySeries(yearInput) {
  const year = parseInt(yearInput, 10) || new Date().getFullYear();

  const [salesRes, lossesRes, expensesRes] = await Promise.all([
    query(
      `SELECT
         EXTRACT(MONTH FROM sale_date)::int AS m,
         COALESCE(SUM(net_revenue_usd), 0) AS revenue,
         COALESCE(SUM(total_cost_usd), 0) AS cogs
       FROM sales
       WHERE EXTRACT(YEAR FROM sale_date) = $1
       GROUP BY m`,
      [year]
    ),
    query(
      `SELECT
         EXTRACT(MONTH FROM loss_date)::int AS m,
         COALESCE(SUM(total_loss_usd), 0) AS losses
       FROM losses
       WHERE EXTRACT(YEAR FROM loss_date) = $1
       GROUP BY m`,
      [year]
    ),
    query(
      `SELECT
         EXTRACT(MONTH FROM expense_date)::int AS m,
         COALESCE(SUM(amount_usd), 0) AS expenses
       FROM expenses
       WHERE EXTRACT(YEAR FROM expense_date) = $1
       GROUP BY m`,
      [year]
    )
  ]);

  const labels = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const revArr = Array(12).fill(0);
  const cogsArr = Array(12).fill(0);
  const lossArr = Array(12).fill(0);
  const expArr = Array(12).fill(0);

  salesRes.rows.forEach((r) => {
    revArr[r.m - 1] = round2(r.revenue);
    cogsArr[r.m - 1] = round2(r.cogs);
  });
  lossesRes.rows.forEach((r) => {
    lossArr[r.m - 1] = round2(r.losses);
  });
  expensesRes.rows.forEach((r) => {
    expArr[r.m - 1] = round2(r.expenses);
  });

  const costsAndLosses = revArr.map((_, i) => round2(cogsArr[i] + lossArr[i] + expArr[i]));
  const netProfit = revArr.map((rev, i) => round2(rev - costsAndLosses[i]));

  return {
    year: String(year),
    labels,
    revenue: revArr,
    costsAndLosses,
    netProfit
  };
}

/* ============================================================================
   7. Listados y Formateadores (snake_case -> camelCase)
   ============================================================================ */
function formatDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function formatSaleRow(row, items = []) {
  return {
    id: row.id,
    code: row.code,
    channel: row.channel,
    source: row.source,
    customerName: row.customer_name,
    date: formatDateOnly(row.sale_date),
    grossUsd: round2(row.gross_usd),
    discountUsd: round2(row.discount_usd),
    netRevenueUsd: round2(row.net_revenue_usd),
    totalCostUsd: round2(row.total_cost_usd),
    grossProfitUsd: round2(row.gross_profit_usd),
    exchangeRate: round2(row.exchange_rate),
    netRevenueBs: round2(row.net_revenue_bs),
    grossProfitBs: round2(row.gross_profit_bs),
    note: row.note || '',
    items
  };
}

function formatLossRow(row) {
  return {
    id: row.id,
    date: formatDateOnly(row.loss_date),
    productId: row.product_id,
    productName: row.product_name,
    qty: row.qty,
    unitCostUsd: round2(row.unit_cost_usd),
    totalLossUsd: round2(row.total_loss_usd),
    exchangeRate: round2(row.exchange_rate),
    totalLossBs: round2(row.total_loss_bs),
    reason: row.reason,
    note: row.note || ''
  };
}

function formatExpenseRow(row) {
  return {
    id: row.id,
    date: formatDateOnly(row.expense_date),
    concept: row.concept,
    category: row.category,
    amountUsd: round2(row.amount_usd),
    exchangeRate: round2(row.exchange_rate),
    amountBs: round2(row.amount_bs),
    note: row.note || ''
  };
}

async function listSales(filters = {}) {
  const f = buildDateFilter('sale_date', filters);
  const { rows: saleRows } = await query(
    `SELECT * FROM sales ${f.where} ORDER BY sale_date DESC, id DESC`,
    f.params
  );
  if (!saleRows.length) return [];

  const saleIds = saleRows.map((s) => s.id);
  const { rows: itemRows } = await query(
    `SELECT * FROM sale_items WHERE sale_id = ANY($1::int[]) ORDER BY id`,
    [saleIds]
  );

  const itemsBySale = new Map();
  for (const it of itemRows) {
    if (!itemsBySale.has(it.sale_id)) itemsBySale.set(it.sale_id, []);
    itemsBySale.get(it.sale_id).push({
      id: it.id,
      productId: it.product_id,
      productName: it.product_name,
      qty: it.qty,
      unitPriceUsd: round2(it.unit_price_usd),
      unitCostUsd: round2(it.unit_cost_usd)
    });
  }

  return saleRows.map((s) => formatSaleRow(s, itemsBySale.get(s.id) || []));
}

async function listPendingOrders() {
  const { rows: orders } = await query(
    `SELECT * FROM pending_orders
     ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC
     LIMIT 100`
  );
  if (!orders.length) return [];

  const ids = orders.map((o) => o.id);
  const { rows: items } = await query(
    'SELECT * FROM pending_order_items WHERE order_id = ANY($1::int[]) ORDER BY id',
    [ids]
  );

  const itemsByOrder = new Map();
  for (const it of items) {
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
    itemsByOrder.get(it.order_id).push({
      id: it.id,
      productId: it.product_id,
      productName: it.product_name,
      qty: it.qty,
      unitPriceUsd: round2(it.unit_price_usd),
      unitCostUsd: round2(it.unit_cost_usd)
    });
  }

  return orders.map((o) => ({
    id: o.id,
    code: o.code,
    customerName: o.customer_name,
    totalUsd: round2(o.total_usd),
    totalBs: round2(o.total_bs),
    status: o.status,
    createdAt: o.created_at,
    resolvedAt: o.resolved_at,
    items: itemsByOrder.get(o.id) || []
  }));
}

async function listLosses(filters = {}) {
  const f = buildDateFilter('loss_date', filters);
  const { rows } = await query(
    `SELECT * FROM losses ${f.where} ORDER BY loss_date DESC, id DESC`,
    f.params
  );
  return rows.map(formatLossRow);
}

async function listExpenses(filters = {}) {
  const f = buildDateFilter('expense_date', filters);
  const { rows } = await query(
    `SELECT * FROM expenses ${f.where} ORDER BY expense_date DESC, id DESC`,
    f.params
  );
  return rows.map(formatExpenseRow);
}

module.exports = {
  round2,
  todayISO,
  createPendingOrder,
  confirmPendingOrder,
  cancelPendingOrder,
  registerInformalSale,
  registerLoss,
  registerExpense,
  getFinancialSummary,
  getMonthlySeries,
  listSales,
  listPendingOrders,
  listLosses,
  listExpenses
};