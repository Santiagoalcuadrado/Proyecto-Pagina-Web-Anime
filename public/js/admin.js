/**
 * public/js/admin.js — Lógica completa del Panel de Administración (/admin)
 * Conectado a Node.js + Neon PostgreSQL mediante Store (public/js/store.js)
 */
(function () {
  'use strict';

  const currentYear = new Date().getFullYear();

  const state = {
    activeTab: 'dashboard',
    monthFilter: Store.todayISO().slice(0, 7),
    yearFilter: String(currentYear),
    inventorySearch: '',
    settings: {
      storeName: '',
      storeTagline: '',
      whatsappNumber: '',
      exchangeRate: 1
    },
    categories: [],
    products: [],
    pendingOrders: [],
    sales: [],
    losses: [],
    expenses: [],
    summary: null,
    monthlySeries: null,
    chartInstance: null
  };

  /* -------------------- Referencias DOM -------------------- */
  const $ = (id) => document.getElementById(id);

  const els = {
    loginScreen: $('loginScreen'),
    adminApp: $('adminApp'),
    loginForm: $('loginForm'),
    adminPasswordInput: $('adminPasswordInput'),
    loginSubmitBtn: $('loginSubmitBtn'),
    loginErrorMsg: $('loginErrorMsg'),

    adminStoreTitle: $('adminStoreTitle'),
    headerRateBadge: $('headerRateBadge'),
    refreshBtn: $('refreshBtn'),
    printReportBtn: $('printReportBtn'),
    logoutBtn: $('logoutBtn'),
    pendingTabBadge: $('pendingTabBadge'),

    monthFilterInput: $('monthFilterInput'),
    clearMonthBtn: $('clearMonthBtn'),
    exportLedgerLink: $('exportLedgerLink'),
    yearSelect: $('yearSelect'),
    kpiGrid: $('kpiGrid'),
    monthlyChartCanvas: $('monthlyChartCanvas'),

    pendingOrdersContainer: $('pendingOrdersContainer'),
    resolvedOrdersBody: $('resolvedOrdersBody'),

    productForm: $('productForm'),
    productFormTitle: $('productFormTitle'),
    prodId: $('prodId'),
    prodName: $('prodName'),
    prodCategory: $('prodCategory'),
    prodStock: $('prodStock'),
    prodCost: $('prodCost'),
    prodPrice: $('prodPrice'),
    prodDesc: $('prodDesc'),
    prodPreviewBox: $('prodPreviewBox'),
    prodSubmitBtn: $('prodSubmitBtn'),
    prodCancelEditBtn: $('prodCancelEditBtn'),
    invSearchInput: $('invSearchInput'),
    productsTableBody: $('productsTableBody'),

    categoryForm: $('categoryForm'),
    newCategoryName: $('newCategoryName'),
    categoriesTableBody: $('categoriesTableBody'),

    informalSaleForm: $('informalSaleForm'),
    infCustomer: $('infCustomer'),
    infSource: $('infSource'),
    infDate: $('infDate'),
    infDiscount: $('infDiscount'),
    infNote: $('infNote'),
    addInformalRowBtn: $('addInformalRowBtn'),
    informalItemsContainer: $('informalItemsContainer'),
    informalTotalsPreview: $('informalTotalsPreview'),
    infSubmitBtn: $('infSubmitBtn'),
    salesTableBody: $('salesTableBody'),

    lossForm: $('lossForm'),
    lossProduct: $('lossProduct'),
    lossCustomNameWrap: $('lossCustomNameWrap'),
    lossCustomName: $('lossCustomName'),
    lossQty: $('lossQty'),
    lossUnitCost: $('lossUnitCost'),
    lossReason: $('lossReason'),
    lossDate: $('lossDate'),
    lossNote: $('lossNote'),
    lossesTableBody: $('lossesTableBody'),

    expenseForm: $('expenseForm'),
    expConcept: $('expConcept'),
    expCategory: $('expCategory'),
    expAmount: $('expAmount'),
    expDate: $('expDate'),
    expNote: $('expNote'),
    expensesTableBody: $('expensesTableBody'),

    settingsForm: $('settingsForm'),
    cfgStoreName: $('cfgStoreName'),
    cfgStoreTagline: $('cfgStoreTagline'),
    cfgWhatsapp: $('cfgWhatsapp'),
    cfgExchangeRate: $('cfgExchangeRate'),

    passwordForm: $('passwordForm'),
    pwdCurrent: $('pwdCurrent'),
    pwdNew: $('pwdNew'),
    pwdConfirm: $('pwdConfirm'),

    toastContainer: $('toastContainer')
  };

  /* -------------------- Utilidades UI -------------------- */
  function showToast(message, isError = false) {
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    els.toastContainer.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function handleApiError(err, fallback = 'Ocurrió un error.') {
    if (err && err.status === 401) {
      showLoginView('Tu sesión expiró. Vuelve a ingresar la clave.');
      return;
    }
    showToast((err && err.message) || fallback, true);
  }

  function showLoginView(errorMsg = '') {
    els.adminApp.classList.add('hidden');
    els.loginScreen.classList.remove('hidden');
    els.adminPasswordInput.value = '';
    if (errorMsg) {
      els.loginErrorMsg.textContent = errorMsg;
      els.loginErrorMsg.classList.remove('hidden');
    } else {
      els.loginErrorMsg.classList.add('hidden');
    }
    els.adminPasswordInput.focus();
  }

  function showAdminView() {
    els.loginScreen.classList.add('hidden');
    els.adminApp.classList.remove('hidden');
  }

  function setActiveTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.panel !== tabName);
    });
  }

  function initStaticControls() {
    const today = Store.todayISO();
    els.monthFilterInput.value = state.monthFilter;
    els.infDate.value = today;
    els.lossDate.value = today;
    els.expDate.value = today;

    const years = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];
    els.yearSelect.innerHTML = years
      .map((y) => `<option value="${y}"${String(y) === state.yearFilter ? ' selected' : ''}>${y}</option>`)
      .join('');
  }

  /* -------------------- Carga de datos desde Neon -------------------- */
  async function loadDashboardData() {
    try {
      const data = await Store.getAdminBootstrap({
        month: state.monthFilter,
        year: state.yearFilter
      });

      state.settings = data.settings;
      state.categories = data.categories || [];
      state.products = data.products || [];
      state.pendingOrders = data.pendingOrders || [];
      state.sales = data.sales || [];
      state.losses = data.losses || [];
      state.expenses = data.expenses || [];
      state.summary = data.summary;
      state.monthlySeries = data.monthlySeries;

      renderAll();
    } catch (err) {
      handleApiError(err, 'No se pudieron cargar los datos del panel.');
    }
  }

  function renderAll() {
    renderHeader();
    renderKpis();
    renderMonthlyChart();
    renderPendingOrders();
    renderCategories();
    renderProducts();
    renderLossProductSelect();
    renderInformalSectionSetup();
    renderSalesTable();
    renderLossesTable();
    renderExpensesTable();
    renderSettingsForm();
  }

  /* -------------------- 1. Cabecera y KPIs -------------------- */
  function renderHeader() {
    els.adminStoreTitle.textContent = `${state.settings.storeName || 'TIENDA'} — Admin`;
    els.headerRateBadge.textContent = `${Store.formatBs(state.settings.exchangeRate)} / $`;
    els.exportLedgerLink.href = Store.getLedgerCsvUrl(state.monthFilter);

    const pendingCount = state.pendingOrders.filter((o) => o.status === 'pending').length;
    els.pendingTabBadge.textContent = String(pendingCount);
  }

  function renderKpis() {
    const s = state.summary;
    if (!s) return;

    const profitClass = s.netProfitUsd >= 0 ? 'positive' : 'negative';
    const rate = state.settings.exchangeRate || 1;

    const cards = [
      {
        label: `Ingresos Netos (${s.salesCount} ventas)`,
        usd: Store.formatUSD(s.netRevenueUsd),
        sub: `${Store.formatBs(s.netRevenueBs)} | Web: ${s.webSalesCount} · Inf: ${s.informalSalesCount}`
      },
      {
        label: 'Ganancia Neta Real',
        usd: Store.formatUSD(s.netProfitUsd),
        sub: Store.formatBs(s.netProfitBs),
        cls: profitClass
      },
      {
        label: 'Costo Mercancía Vendida (COGS)',
        usd: Store.formatUSD(s.cogsUsd),
        sub: `Ganancia Bruta: ${Store.formatUSD(s.grossProfitUsd)}`
      },
      {
        label: 'Pérdidas / Mermas',
        usd: Store.formatUSD(s.lossesUsd),
        sub: Store.formatBs(s.lossesBs),
        cls: s.lossesUsd > 0 ? 'negative' : ''
      },
      {
        label: 'Gastos Operativos',
        usd: Store.formatUSD(s.expensesUsd),
        sub: Store.formatBs(s.expensesBs),
        cls: s.expensesUsd > 0 ? 'negative' : ''
      },
      {
        label: `Capital en Inventario (${s.totalUnitsInStock} uds.)`,
        usd: Store.formatUSD(s.inventoryCostValueUsd),
        sub: `Valor venta: ${Store.formatUSD(s.inventoryRetailValueUsd)} (${Store.formatBs(s.inventoryRetailValueUsd * rate)})`
      }
    ];

    els.kpiGrid.innerHTML = cards
      .map(
        (c) => `
          <div class="kpi-card">
            <div class="kpi-label">${Store.escapeHtml(c.label)}</div>
            <div class="kpi-value ${c.cls || ''}">${c.usd}</div>
            <div class="kpi-sub">${Store.escapeHtml(c.sub)}</div>
          </div>
        `
      )
      .join('');
  }

  function renderMonthlyChart() {
    if (typeof Chart === 'undefined' || !state.monthlySeries) return;
    const ms = state.monthlySeries;

    if (state.chartInstance) {
      state.chartInstance.destroy();
    }

    state.chartInstance = new Chart(els.monthlyChartCanvas, {
      type: 'bar',
      data: {
        labels: ms.labels,
        datasets: [
          {
            label: 'Ingresos Netos ($)',
            data: ms.revenue,
            backgroundColor: 'rgba(56, 189, 248, 0.72)',
            borderRadius: 6
          },
          {
            label: 'Costos + Mermas + Gastos ($)',
            data: ms.costsAndLosses,
            backgroundColor: 'rgba(239, 68, 68, 0.68)',
            borderRadius: 6
          },
          {
            type: 'line',
            label: 'Ganancia Neta ($)',
            data: ms.netProfit,
            borderColor: '#22c55e',
            backgroundColor: '#22c55e',
            tension: 0.25,
            borderWidth: 2.5,
            pointRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: '#cbd5e1' } }
        },
        scales: {
          x: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } },
          y: { ticks: { color: '#94a3b8' }, grid: { color: 'rgba(148,163,184,0.1)' } }
        }
      }
    });
  }

  /* -------------------- 2. Pedidos Web Pendientes -------------------- */
  function renderPendingOrders() {
    const pending = state.pendingOrders.filter((o) => o.status === 'pending');
    const resolved = state.pendingOrders.filter((o) => o.status !== 'pending');

    if (!pending.length) {
      els.pendingOrdersContainer.innerHTML =
        '<div class="muted">No hay pedidos web pendientes por confirmar en este momento.</div>';
    } else {
      els.pendingOrdersContainer.innerHTML = pending
        .map((order) => {
          const itemsHtml = order.items
            .map(
              (it) =>
                `<li><strong>${it.qty}x</strong> ${Store.escapeHtml(it.productName)} — ${Store.formatUSD(it.unitPriceUsd)} c/u</li>`
            )
            .join('');

          return `
            <div class="order-card" data-order-id="${order.id}">
              <div class="order-head">
                <div>
                  <strong>${Store.escapeHtml(order.code)}</strong>
                  <span class="badge badge-pending" style="margin-left: 6px;">Pendiente</span>
                  <div class="muted" style="margin-top: 2px;">
                    Cliente: ${Store.escapeHtml(order.customerName)} · ${new Date(order.createdAt).toLocaleString()}
                  </div>
                </div>
                <div class="text-right">
                  <div style="font-weight: 800; color: var(--adm-gold);">${Store.formatUSD(order.totalUsd)}</div>
                  <div class="muted" style="color: var(--adm-cyan);">${Store.formatBs(order.totalBs)}</div>
                </div>
              </div>

              <ul class="order-items-list">${itemsHtml}</ul>

              <div class="order-confirm-row">
                <div class="field" style="width: 140px;">
                  <label>Descuento (USD)</label>
                  <input type="number" class="order-discount-input" min="0" max="${order.totalUsd}" step="0.01" value="0.00" />
                </div>
                <div class="field" style="flex: 1; min-width: 180px;">
                  <label>Nota de pago / entrega</label>
                  <input type="text" class="order-note-input" placeholder="Ej. Pago Móvil ref. 1234" />
                </div>
                <button type="button" class="btn btn-success" data-action="confirm-order" data-id="${order.id}">
                  Confirmar venta
                </button>
                <button type="button" class="btn btn-danger" data-action="cancel-order" data-id="${order.id}">
                  Cancelar
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (!resolved.length) {
      els.resolvedOrdersBody.innerHTML =
        '<tr><td colspan="5" class="muted">Sin pedidos resueltos todavía.</td></tr>';
    } else {
      els.resolvedOrdersBody.innerHTML = resolved
        .slice(0, 30)
        .map((o) => {
          const detail = o.items.map((i) => `${i.qty}x ${i.productName}`).join(', ');
          const badgeClass = o.status === 'confirmed' ? 'badge-confirmed' : 'badge-cancelled';
          const statusLabel = o.status === 'confirmed' ? 'Confirmado' : 'Cancelado';
          return `
            <tr>
              <td><strong>${Store.escapeHtml(o.code)}</strong></td>
              <td>${Store.escapeHtml(o.customerName)}</td>
              <td>${Store.escapeHtml(detail)}</td>
              <td>${Store.formatUSD(o.totalUsd)} <div class="muted">${Store.formatBs(o.totalBs)}</div></td>
              <td><span class="badge ${badgeClass}">${statusLabel}</span></td>
            </tr>
          `;
        })
        .join('');
    }
  }

  /* -------------------- 3. Categorías e Inventario -------------------- */
  function renderCategories() {
    const selectedVal = els.prodCategory.value;
    els.prodCategory.innerHTML =
      '<option value="">Sin categoría</option>' +
      state.categories
        .map((c) => `<option value="${c.id}">${Store.escapeHtml(c.name)}</option>`)
        .join('');
    if (selectedVal) els.prodCategory.value = selectedVal;

    if (!state.categories.length) {
      els.categoriesTableBody.innerHTML = '<tr><td colspan="2" class="muted">Sin categorías.</td></tr>';
      return;
    }

    els.categoriesTableBody.innerHTML = state.categories
      .map(
        (c) => `
          <tr>
            <td><strong>${Store.escapeHtml(c.name)}</strong></td>
            <td class="text-right">
              <div class="actions-cell" style="justify-content: flex-end;">
                <button type="button" class="btn btn-ghost btn-sm" data-action="rename-cat" data-id="${c.id}" data-name="${Store.escapeHtml(c.name)}">Renombrar</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete-cat" data-id="${c.id}">Eliminar</button>
              </div>
            </td>
          </tr>
        `
      )
      .join('');
  }

  function updateProductPreview() {
    const cost = Number(els.prodCost.value) || 0;
    const price = Number(els.prodPrice.value) || 0;
    const rate = state.settings.exchangeRate || 1;
    const margin = Store.round2(price - cost);
    const priceBs = Store.round2(price * rate);
    els.prodPreviewBox.textContent = `Precio en Bs: ${Store.formatBs(priceBs)} | Margen unitario: ${Store.formatUSD(margin)}`;
  }

  function resetProductForm() {
    els.prodId.value = '';
    els.productForm.reset();
    els.prodStock.value = '0';
    els.prodCost.value = '0.00';
    els.productFormTitle.textContent = 'Nuevo producto';
    els.prodSubmitBtn.textContent = 'Guardar producto';
    els.prodCancelEditBtn.classList.add('hidden');
    updateProductPreview();
  }

  function renderProducts() {
    const catMap = new Map(state.categories.map((c) => [c.id, c.name]));
    const q = state.inventorySearch.trim().toLowerCase();

    const filtered = state.products.filter((p) => {
      if (!q) return true;
      return `${p.name} ${p.description} ${catMap.get(p.categoryId) || ''}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      els.productsTableBody.innerHTML =
        '<tr><td colspan="7" class="muted">No hay productos que coincidan con el filtro.</td></tr>';
      return;
    }

    els.productsTableBody.innerHTML = filtered
      .map((p) => {
        const margin = Store.round2(p.priceUsd - p.costUsd);
        const stockBadge =
          p.stock <= 0
            ? '<span class="badge badge-out">0 (Agotado)</span>'
            : `<strong>${p.stock}</strong>`;

        return `
          <tr>
            <td>
              <strong>${Store.escapeHtml(p.name)}</strong>
              <div class="muted">${Store.escapeHtml(p.description || '')}</div>
            </td>
            <td>${Store.escapeHtml(catMap.get(p.categoryId) || 'Sin categoría')}</td>
            <td>${Store.formatUSD(p.costUsd)}</td>
            <td>
              <strong style="color: var(--adm-gold);">${Store.formatUSD(p.priceUsd)}</strong>
              <div class="muted" style="color: var(--adm-cyan);">${Store.formatBs(p.priceBs)}</div>
            </td>
            <td>${Store.formatUSD(margin)}</td>
            <td>
              <div class="actions-cell" style="align-items: center;">
                <button type="button" class="btn btn-ghost btn-sm" data-action="stock-dec" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>-1</button>
                <span style="min-width: 32px; text-align: center;">${stockBadge}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-action="stock-inc" data-id="${p.id}">+1</button>
              </div>
            </td>
            <td class="text-right">
              <div class="actions-cell" style="justify-content: flex-end;">
                <button type="button" class="btn btn-ghost btn-sm" data-action="edit-prod" data-id="${p.id}">Editar</button>
                <button type="button" class="btn btn-danger btn-sm" data-action="delete-prod" data-id="${p.id}">Eliminar</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  /* -------------------- 4. Ventas Informales y Libro de Ventas -------------------- */
  function buildProductOptionsHtml(selectedId = '') {
    const opts = ['<option value="">— Artículo libre (sin inventario) —</option>'];
    state.products.forEach((p) => {
      const sel = String(p.id) === String(selectedId) ? ' selected' : '';
      opts.push(
        `<option value="${p.id}"${sel}>${Store.escapeHtml(p.name)} (Stock: ${p.stock} | ${Store.formatUSD(p.priceUsd)})</option>`
      );
    });
    return opts.join('');
  }

  function addInformalRow() {
    const row = document.createElement('div');
    row.className = 'informal-row';
    row.innerHTML = `
      <select class="inf-prod-select" style="background: var(--adm-surface-2); color: var(--adm-text); border: 1px solid var(--adm-border); border-radius: 8px; padding: 8px;">
        ${buildProductOptionsHtml()}
      </select>
      <input type="text" class="inf-custom-name" placeholder="Nombre artículo libre" style="background: var(--adm-surface-2); color: var(--adm-text); border: 1px solid var(--adm-border); border-radius: 8px; padding: 8px;" />
      <input type="number" class="inf-qty" min="1" step="1" value="1" title="Cantidad" style="background: var(--adm-surface-2); color: var(--adm-text); border: 1px solid var(--adm-border); border-radius: 8px; padding: 8px;" />
      <input type="number" class="inf-price" min="0" step="0.01" placeholder="Precio $" title="Precio unitario USD" style="background: var(--adm-surface-2); color: var(--adm-text); border: 1px solid var(--adm-border); border-radius: 8px; padding: 8px;" />
      <input type="number" class="inf-cost" min="0" step="0.01" placeholder="Costo $" title="Costo unitario USD" style="background: var(--adm-surface-2); color: var(--adm-text); border: 1px solid var(--adm-border); border-radius: 8px; padding: 8px;" />
      <button type="button" class="btn btn-danger btn-sm inf-remove-row">X</button>
    `;
    els.informalItemsContainer.appendChild(row);
    recalcInformalTotals();
  }

  function renderInformalSectionSetup() {
    const rows = els.informalItemsContainer.querySelectorAll('.informal-row');
    if (rows.length === 0) {
      addInformalRow();
      return;
    }
    rows.forEach((row) => {
      const sel = row.querySelector('.inf-prod-select');
      const prev = sel.value;
      sel.innerHTML = buildProductOptionsHtml(prev);
    });
    recalcInformalTotals();
  }

  function recalcInformalTotals() {
    let gross = 0;
    els.informalItemsContainer.querySelectorAll('.informal-row').forEach((row) => {
      const qty = parseInt(row.querySelector('.inf-qty').value, 10) || 0;
      const price = Number(row.querySelector('.inf-price').value) || 0;
      gross = Store.round2(gross + qty * price);
    });
    const discount = Math.max(0, Number(els.infDiscount.value) || 0);
    const net = Math.max(0, Store.round2(gross - discount));
    const netBs = Store.round2(net * (state.settings.exchangeRate || 1));
    els.informalTotalsPreview.textContent = `Total neto: ${Store.formatUSD(net)} (${Store.formatBs(netBs)})`;
  }

  function renderSalesTable() {
    if (!state.sales.length) {
      els.salesTableBody.innerHTML =
        '<tr><td colspan="7" class="muted">No hay ventas registradas en este período.</td></tr>';
      return;
    }

    els.salesTableBody.innerHTML = state.sales
      .map((s) => {
        const badgeClass = s.channel === 'web' ? 'badge-web' : 'badge-informal';
        const channelLabel = s.channel === 'web' ? 'Web' : s.source || 'Informal';
        const itemsSummary = (s.items || []).map((i) => `${i.qty}x ${i.productName}`).join(', ');
        return `
          <tr>
            <td style="white-space: nowrap;">${Store.escapeHtml(s.date)}</td>
            <td><strong>${Store.escapeHtml(s.code)}</strong></td>
            <td><span class="badge ${badgeClass}">${Store.escapeHtml(channelLabel)}</span></td>
            <td>
              <strong>${Store.escapeHtml(s.customerName)}</strong>
              <div class="muted">${Store.escapeHtml(itemsSummary)}</div>
              ${s.note ? `<div class="muted">Nota: ${Store.escapeHtml(s.note)}</div>` : ''}
            </td>
            <td>
              <strong>${Store.formatUSD(s.netRevenueUsd)}</strong>
              <div class="muted">${Store.formatBs(s.netRevenueBs)}</div>
            </td>
            <td>${Store.formatUSD(s.totalCostUsd)}</td>
            <td>
              <strong style="color: ${s.grossProfitUsd >= 0 ? 'var(--adm-green)' : 'var(--adm-red)'};">${Store.formatUSD(s.grossProfitUsd)}</strong>
              <div class="muted">${Store.formatBs(s.grossProfitBs)}</div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  /* -------------------- 5. Pérdidas y Gastos -------------------- */
  function renderLossProductSelect() {
    const prev = els.lossProduct.value;
    els.lossProduct.innerHTML =
      '<option value="">— Pérdida manual (sin descontar stock) —</option>' +
      state.products
        .map(
          (p) =>
            `<option value="${p.id}">${Store.escapeHtml(p.name)} (Stock: ${p.stock} · Costo: ${Store.formatUSD(p.costUsd)})</option>`
        )
        .join('');
    if (prev) els.lossProduct.value = prev;
    syncLossFieldsFromProduct();
  }

  function syncLossFieldsFromProduct() {
    const pid = Number(els.lossProduct.value);
    const prod = state.products.find((p) => p.id === pid);
    if (prod) {
      els.lossCustomNameWrap.classList.add('hidden');
      els.lossUnitCost.value = prod.costUsd.toFixed(2);
      els.lossUnitCost.readOnly = true;
    } else {
      els.lossCustomNameWrap.classList.remove('hidden');
      els.lossUnitCost.readOnly = false;
    }
  }

  function renderLossesTable() {
    if (!state.losses.length) {
      els.lossesTableBody.innerHTML =
        '<tr><td colspan="5" class="muted">Sin pérdidas registradas en este período.</td></tr>';
      return;
    }

    els.lossesTableBody.innerHTML = state.losses
      .map(
        (l) => `
          <tr>
            <td style="white-space: nowrap;">${Store.escapeHtml(l.date)}</td>
            <td>
              <strong>${l.qty}x ${Store.escapeHtml(l.productName)}</strong>
              ${l.note ? `<div class="muted">${Store.escapeHtml(l.note)}</div>` : ''}
            </td>
            <td>${Store.escapeHtml(l.reason)}</td>
            <td>
              <strong style="color: var(--adm-red);">${Store.formatUSD(l.totalLossUsd)}</strong>
              <div class="muted">${Store.formatBs(l.totalLossBs)}</div>
            </td>
            <td class="text-right">
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-loss" data-id="${l.id}">Eliminar</button>
            </td>
          </tr>
        `
      )
      .join('');
  }

  function renderExpensesTable() {
    if (!state.expenses.length) {
      els.expensesTableBody.innerHTML =
        '<tr><td colspan="5" class="muted">Sin gastos operativos en este período.</td></tr>';
      return;
    }

    els.expensesTableBody.innerHTML = state.expenses
      .map(
        (e) => `
          <tr>
            <td style="white-space: nowrap;">${Store.escapeHtml(e.date)}</td>
            <td>
              <strong>${Store.escapeHtml(e.concept)}</strong>
              ${e.note ? `<div class="muted">${Store.escapeHtml(e.note)}</div>` : ''}
            </td>
            <td>${Store.escapeHtml(e.category)}</td>
            <td>
              <strong style="color: var(--adm-red);">${Store.formatUSD(e.amountUsd)}</strong>
              <div class="muted">${Store.formatBs(e.amountBs)}</div>
            </td>
            <td class="text-right">
              <button type="button" class="btn btn-danger btn-sm" data-action="delete-expense" data-id="${e.id}">Eliminar</button>
            </td>
          </tr>
        `
      )
      .join('');
  }

  /* -------------------- 6. Configuración -------------------- */
  function renderSettingsForm() {
    els.cfgStoreName.value = state.settings.storeName || '';
    els.cfgStoreTagline.value = state.settings.storeTagline || '';
    els.cfgWhatsapp.value = state.settings.whatsappNumber || '';
    els.cfgExchangeRate.value = Number(state.settings.exchangeRate || 0).toFixed(2);
    updateProductPreview();
  }

  /* ==================== EVENTOS ==================== */

  // Login / Logout
  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    els.loginErrorMsg.classList.add('hidden');
    els.loginSubmitBtn.disabled = true;
    els.loginSubmitBtn.textContent = 'Verificando...';

    try {
      await Store.loginAdmin(els.adminPasswordInput.value);
      showAdminView();
      await loadDashboardData();
      showToast('Sesión iniciada correctamente.');
    } catch (err) {
      els.loginErrorMsg.textContent = err.message || 'Clave incorrecta.';
      els.loginErrorMsg.classList.remove('hidden');
    } finally {
      els.loginSubmitBtn.disabled = false;
      els.loginSubmitBtn.textContent = 'Entrar al panel';
    }
  });

  els.logoutBtn.addEventListener('click', async () => {
    await Store.logoutAdmin().catch(() => {});
    showLoginView();
    showToast('Sesión cerrada.');
  });

  // Navegación y filtros
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  });

  els.refreshBtn.addEventListener('click', () => loadDashboardData());
  els.printReportBtn.addEventListener('click', () => window.print());

  els.monthFilterInput.addEventListener('change', (e) => {
    state.monthFilter = e.target.value;
    loadDashboardData();
  });

  els.clearMonthBtn.addEventListener('click', () => {
    state.monthFilter = '';
    els.monthFilterInput.value = '';
    loadDashboardData();
  });

  els.yearSelect.addEventListener('change', (e) => {
    state.yearFilter = e.target.value;
    loadDashboardData();
  });

  // Pedidos pendientes (Confirmar / Cancelar)
  els.pendingOrdersContainer.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const card = btn.closest('.order-card');

    if (btn.dataset.action === 'confirm-order') {
      const discountUsd = Number(card.querySelector('.order-discount-input').value) || 0;
      const note = card.querySelector('.order-note-input').value.trim();
      btn.disabled = true;
      try {
        await Store.confirmPendingOrder(id, { discountUsd, note });
        showToast('Venta confirmada y stock descontado.');
        await loadDashboardData();
      } catch (err) {
        btn.disabled = false;
        handleApiError(err, 'No se pudo confirmar el pedido.');
      }
    }

    if (btn.dataset.action === 'cancel-order') {
      if (!window.confirm('¿Cancelar este pedido pendiente? No afectará el inventario.')) return;
      btn.disabled = true;
      try {
        await Store.cancelPendingOrder(id);
        showToast('Pedido cancelado.');
        await loadDashboardData();
      } catch (err) {
        btn.disabled = false;
        handleApiError(err, 'No se pudo cancelar el pedido.');
      }
    }
  });

  // Productos CRUD
  els.prodCost.addEventListener('input', updateProductPreview);
  els.prodPrice.addEventListener('input', updateProductPreview);
  els.prodCancelEditBtn.addEventListener('click', resetProductForm);
  els.invSearchInput.addEventListener('input', (e) => {
    state.inventorySearch = e.target.value;
    renderProducts();
  });

  els.productForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = els.prodId.value ? Number(els.prodId.value) : null;
    const payload = {
      name: els.prodName.value.trim(),
      categoryId: els.prodCategory.value ? Number(els.prodCategory.value) : null,
      description: els.prodDesc.value.trim(),
      costUsd: Number(els.prodCost.value),
      priceUsd: Number(els.prodPrice.value),
      stock: parseInt(els.prodStock.value, 10) || 0
    };

    els.prodSubmitBtn.disabled = true;
    try {
      if (id) {
        await Store.updateProduct(id, payload);
        showToast('Producto actualizado.');
      } else {
        await Store.createProduct(payload);
        showToast('Producto creado.');
      }
      resetProductForm();
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo guardar el producto.');
    } finally {
      els.prodSubmitBtn.disabled = false;
    }
  });

  els.productsTableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.action;

    if (action === 'stock-inc' || action === 'stock-dec') {
      btn.disabled = true;
      try {
        await Store.adjustStock(id, action === 'stock-inc' ? 1 : -1);
        await loadDashboardData();
      } catch (err) {
        handleApiError(err, 'No se pudo ajustar el stock.');
      }
      return;
    }

    if (action === 'edit-prod') {
      const prod = state.products.find((p) => p.id === id);
      if (!prod) return;
      els.prodId.value = String(prod.id);
      els.prodName.value = prod.name;
      els.prodCategory.value = prod.categoryId ? String(prod.categoryId) : '';
      els.prodStock.value = String(prod.stock);
      els.prodCost.value = prod.costUsd.toFixed(2);
      els.prodPrice.value = prod.priceUsd.toFixed(2);
      els.prodDesc.value = prod.description || '';
      els.productFormTitle.textContent = `Editando: ${prod.name}`;
      els.prodSubmitBtn.textContent = 'Actualizar producto';
      els.prodCancelEditBtn.classList.remove('hidden');
      updateProductPreview();
      els.prodName.focus();
      return;
    }

    if (action === 'delete-prod') {
      if (!window.confirm('¿Eliminar este producto del catálogo? Las ventas históricas se conservarán.')) return;
      try {
        await Store.deleteProduct(id);
        showToast('Producto eliminado.');
        if (String(id) === els.prodId.value) resetProductForm();
        await loadDashboardData();
      } catch (err) {
        handleApiError(err, 'No se pudo eliminar el producto.');
      }
    }
  });

  // Categorías CRUD
  els.categoryForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = els.newCategoryName.value.trim();
    if (!name) return;
    try {
      await Store.createCategory(name);
      els.newCategoryName.value = '';
      showToast('Categoría creada.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo crear la categoría.');
    }
  });

  els.categoriesTableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);

    if (btn.dataset.action === 'rename-cat') {
      const nextName = window.prompt('Nuevo nombre para la categoría:', btn.dataset.name || '');
      if (!nextName || !nextName.trim()) return;
      try {
        await Store.updateCategory(id, nextName.trim());
        showToast('Categoría renombrada.');
        await loadDashboardData();
      } catch (err) {
        handleApiError(err, 'No se pudo renombrar la categoría.');
      }
    }

    if (btn.dataset.action === 'delete-cat') {
      if (!window.confirm('¿Eliminar esta categoría? Los productos pasarán a "Sin categoría".')) return;
      try {
        await Store.deleteCategory(id);
        showToast('Categoría eliminada.');
        await loadDashboardData();
      } catch (err) {
        handleApiError(err, 'No se pudo eliminar la categoría.');
      }
    }
  });

  // Ventas Informales
  els.addInformalRowBtn.addEventListener('click', addInformalRow);
  els.infDiscount.addEventListener('input', recalcInformalTotals);

  els.informalItemsContainer.addEventListener('change', (e) => {
    const row = e.target.closest('.informal-row');
    if (!row) return;
    if (e.target.classList.contains('inf-prod-select')) {
      const pid = Number(e.target.value);
      const prod = state.products.find((p) => p.id === pid);
      const nameInput = row.querySelector('.inf-custom-name');
      const priceInput = row.querySelector('.inf-price');
      const costInput = row.querySelector('.inf-cost');

      if (prod) {
        nameInput.value = prod.name;
        nameInput.disabled = true;
        priceInput.value = prod.priceUsd.toFixed(2);
        costInput.value = prod.costUsd.toFixed(2);
      } else {
        nameInput.value = '';
        nameInput.disabled = false;
        priceInput.value = '';
        costInput.value = '';
      }
      recalcInformalTotals();
    }
  });

  els.informalItemsContainer.addEventListener('input', recalcInformalTotals);

  els.informalItemsContainer.addEventListener('click', (e) => {
    if (!e.target.classList.contains('inf-remove-row')) return;
    const rows = els.informalItemsContainer.querySelectorAll('.informal-row');
    if (rows.length <= 1) {
      showToast('Debe haber al menos una línea en la venta.', true);
      return;
    }
    e.target.closest('.informal-row').remove();
    recalcInformalTotals();
  });

  els.informalSaleForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const items = [];

    els.informalItemsContainer.querySelectorAll('.informal-row').forEach((row) => {
      const pidVal = row.querySelector('.inf-prod-select').value;
      const qty = parseInt(row.querySelector('.inf-qty').value, 10) || 0;
      const unitPriceUsd = row.querySelector('.inf-price').value;
      const unitCostUsd = row.querySelector('.inf-cost').value;
      const productName = row.querySelector('.inf-custom-name').value.trim();

      if (qty > 0 && (pidVal || productName)) {
        items.push({
          productId: pidVal ? Number(pidVal) : null,
          productName,
          qty,
          unitPriceUsd: unitPriceUsd === '' ? undefined : Number(unitPriceUsd),
          unitCostUsd: unitCostUsd === '' ? undefined : Number(unitCostUsd)
        });
      }
    });

    if (!items.length) {
      showToast('Completa al menos un artículo para registrar la venta.', true);
      return;
    }

    els.infSubmitBtn.disabled = true;
    try {
      await Store.registerInformalSale({
        customerName: els.infCustomer.value.trim(),
        source: els.infSource.value,
        date: els.infDate.value,
        discountUsd: Number(els.infDiscount.value) || 0,
        note: els.infNote.value.trim(),
        items
      });

      els.informalSaleForm.reset();
      els.infDate.value = Store.todayISO();
      els.infDiscount.value = '0.00';
      els.informalItemsContainer.innerHTML = '';
      addInformalRow();
      showToast('Venta informal registrada correctamente.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo registrar la venta informal.');
    } finally {
      els.infSubmitBtn.disabled = false;
    }
  });

  // Pérdidas y Gastos
  els.lossProduct.addEventListener('change', syncLossFieldsFromProduct);

  els.lossForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await Store.registerLoss({
        productId: els.lossProduct.value ? Number(els.lossProduct.value) : null,
        customName: els.lossCustomName.value.trim(),
        qty: parseInt(els.lossQty.value, 10),
        unitCostUsd: Number(els.lossUnitCost.value),
        reason: els.lossReason.value,
        date: els.lossDate.value,
        note: els.lossNote.value.trim()
      });
      els.lossForm.reset();
      els.lossDate.value = Store.todayISO();
      els.lossQty.value = '1';
      syncLossFieldsFromProduct();
      showToast('Pérdida registrada.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo registrar la pérdida.');
    }
  });

  els.lossesTableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action="delete-loss"]');
    if (!btn) return;
    if (!window.confirm('¿Eliminar este registro de pérdida? (El stock no se revierte automáticamente).')) return;
    try {
      await Store.deleteLoss(Number(btn.dataset.id));
      showToast('Registro de pérdida eliminado.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo eliminar la pérdida.');
    }
  });

  els.expenseForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await Store.registerExpense({
        concept: els.expConcept.value.trim(),
        category: els.expCategory.value,
        amountUsd: Number(els.expAmount.value),
        date: els.expDate.value,
        note: els.expNote.value.trim()
      });
      els.expenseForm.reset();
      els.expDate.value = Store.todayISO();
      showToast('Gasto operativo registrado.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo registrar el gasto.');
    }
  });

  els.expensesTableBody.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action="delete-expense"]');
    if (!btn) return;
    if (!window.confirm('¿Eliminar este gasto operativo?')) return;
    try {
      await Store.deleteExpense(Number(btn.dataset.id));
      showToast('Gasto eliminado.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo eliminar el gasto.');
    }
  });

  // Configuración y Cambio de Clave
  els.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await Store.updateSettings({
        storeName: els.cfgStoreName.value.trim(),
        storeTagline: els.cfgStoreTagline.value.trim(),
        whatsappNumber: els.cfgWhatsapp.value.trim(),
        exchangeRate: Number(els.cfgExchangeRate.value)
      });
      showToast('Configuración guardada y tienda actualizada en tiempo real.');
      await loadDashboardData();
    } catch (err) {
      handleApiError(err, 'No se pudo guardar la configuración.');
    }
  });

  els.passwordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (els.pwdNew.value !== els.pwdConfirm.value) {
      showToast('Las nuevas claves no coinciden.', true);
      return;
    }
    try {
      await Store.changeAdminPassword(els.pwdCurrent.value, els.pwdNew.value);
      els.passwordForm.reset();
      showToast('Clave maestra actualizada correctamente.');
    } catch (err) {
      handleApiError(err, 'No se pudo actualizar la clave.');
    }
  });

  /* ==================== ARRANQUE ==================== */
  async function boot() {
    initStaticControls();
    try {
      const status = await Store.getAuthStatus();
      if (status && status.authenticated) {
        showAdminView();
        await loadDashboardData();
      } else {
        showLoginView();
      }
    } catch {
      showLoginView('No se pudo conectar con el servidor.');
    }
  }

  boot();
})();