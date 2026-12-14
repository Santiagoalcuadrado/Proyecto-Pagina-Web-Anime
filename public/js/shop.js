/**
 * public/js/shop.js — Lógica de la tienda pública (/)
 * Sin inicio de sesión, sin imágenes, precios duales sin exponer tasa, checkout por WhatsApp.
 */
(function () {
  'use strict';

  const CART_STORAGE_KEY = 'otaku_vault_public_cart_v1';

  const state = {
    store: {
      storeName: 'TIENDA ANIME',
      storeTagline: '',
      whatsappNumber: ''
    },
    categories: [],
    products: [],
    selectedCategoryId: 'all',
    searchQuery: '',
    cart: loadSavedCart(), // [{ productId, qty }]
    isSubmitting: false
  };

  /* -------------------- Referencias DOM -------------------- */
  const els = {
    storeName: document.getElementById('storeName'),
    storeTagline: document.getElementById('storeTagline'),
    searchInput: document.getElementById('searchInput'),
    categoryPills: document.getElementById('categoryPills'),
    productGrid: document.getElementById('productGrid'),
    openCartBtn: document.getElementById('openCartBtn'),
    closeCartBtn: document.getElementById('closeCartBtn'),
    cartBackdrop: document.getElementById('cartBackdrop'),
    cartDrawer: document.getElementById('cartDrawer'),
    cartCountBadge: document.getElementById('cartCountBadge'),
    cartItemsContainer: document.getElementById('cartItemsContainer'),
    customerNameInput: document.getElementById('customerNameInput'),
    cartTotalUsd: document.getElementById('cartTotalUsd'),
    cartTotalBs: document.getElementById('cartTotalBs'),
    checkoutBtn: document.getElementById('checkoutBtn'),
    clearCartBtn: document.getElementById('clearCartBtn'),
    toastContainer: document.getElementById('toastContainer')
  };

  /* -------------------- Persistencia local del carrito -------------------- */
  function loadSavedCart() {
    try {
      const raw = localStorage.getItem(CART_STORAGE_KEY);
      const parsed = JSON.parse(raw || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed
        .map((item) => ({
          productId: Number(item.productId),
          qty: parseInt(item.qty, 10)
        }))
        .filter((item) => Number.isInteger(item.productId) && item.qty > 0);
    } catch {
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
  }

  function showToast(message, isError = false) {
    const toast = document.createElement('div');
    toast.className = `toast${isError ? ' error' : ''}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3200);
  }

  /* -------------------- Sincronización con catálogo de Neon -------------------- */
  async function loadCatalog(silent = false) {
    try {
      const data = await Store.getPublicCatalog();
      state.store = data.store || state.store;
      state.categories = Array.isArray(data.categories) ? data.categories : [];
      state.products = Array.isArray(data.products) ? data.products : [];

      reconcileCartWithStock();
      renderHeader();
      renderCategories();
      renderProducts();
      renderCart();

      if (silent) {
        showToast('Catálogo actualizado en tiempo real.');
      }
    } catch (err) {
      if (!silent) {
        els.productGrid.innerHTML = `<div class="empty-state">No se pudo cargar el catálogo: ${Store.escapeHtml(err.message)}</div>`;
      }
      showToast(err.message || 'Error cargando el catálogo.', true);
    }
  }

  /**
   * Si el administrador redujo stock o eliminó un producto en tiempo real,
   * ajusta automáticamente el carrito del cliente para evitar cantidades inválidas.
   */
  function reconcileCartWithStock() {
    const prodMap = new Map(state.products.map((p) => [p.id, p]));
    let adjusted = false;

    state.cart = state.cart
      .map((item) => {
        const prod = prodMap.get(item.productId);
        if (!prod || prod.stock <= 0) {
          adjusted = true;
          return null;
        }
        if (item.qty > prod.stock) {
          adjusted = true;
          return { productId: item.productId, qty: prod.stock };
        }
        return item;
      })
      .filter(Boolean);

    if (adjusted) {
      saveCart();
    }
  }

  /* -------------------- Renderizado -------------------- */
  function renderHeader() {
    els.storeName.textContent = state.store.storeName || 'TIENDA ANIME';
    els.storeTagline.textContent = state.store.storeTagline || '';
    document.title = `${state.store.storeName || 'Tienda Anime'} — Catálogo`;
  }

  function renderCategories() {
    // Si la categoría activa ya no existe, volver a "Todos"
    if (
      state.selectedCategoryId !== 'all' &&
      !state.categories.some((c) => String(c.id) === String(state.selectedCategoryId))
    ) {
      state.selectedCategoryId = 'all';
    }

    const pills = [
      `<button type="button" class="pill${state.selectedCategoryId === 'all' ? ' active' : ''}" data-cat="all">Todos (${state.products.length})</button>`
    ];

    state.categories.forEach((cat) => {
      const count = state.products.filter((p) => p.categoryId === cat.id).length;
      const isActive = String(state.selectedCategoryId) === String(cat.id);
      pills.push(
        `<button type="button" class="pill${isActive ? ' active' : ''}" data-cat="${cat.id}">${Store.escapeHtml(cat.name)} (${count})</button>`
      );
    });

    els.categoryPills.innerHTML = pills.join('');
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.products.filter((prod) => {
      if (
        state.selectedCategoryId !== 'all' &&
        String(prod.categoryId) !== String(state.selectedCategoryId)
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = `${prod.name} ${prod.description || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }

  function getQtyInCart(productId) {
    const found = state.cart.find((item) => item.productId === productId);
    return found ? found.qty : 0;
  }

  function renderProducts() {
    const catMap = new Map(state.categories.map((c) => [c.id, c.name]));
    const list = getFilteredProducts();

    if (!list.length) {
      els.productGrid.innerHTML =
        '<div class="empty-state" style="grid-column: 1 / -1;">No se encontraron productos con ese filtro.</div>';
      return;
    }

    els.productGrid.innerHTML = list
      .map((prod) => {
        const isOut = prod.stock <= 0;
        const isLow = prod.stock > 0 && prod.stock <= 3;
        const catName = catMap.get(prod.categoryId) || 'General';
        const inCart = getQtyInCart(prod.id);
        const reachedLimit = !isOut && inCart >= prod.stock;

        const stockBadgeClass = isOut ? 'badge-out' : isLow ? 'badge-low' : 'badge-stock';
        const stockText = isOut ? 'Agotado' : `Disponibles: ${prod.stock}`;

        let btnLabel = 'Agregar al carrito';
        if (isOut) {
          btnLabel = 'Sin stock disponible';
        } else if (reachedLimit) {
          btnLabel = `Máximo en carrito (${inCart})`;
        } else if (inCart > 0) {
          btnLabel = `Agregar otro (${inCart} en carrito)`;
        }

        return `
          <article class="product-card${isOut ? ' is-out' : ''}">
            <div>
              <div class="product-meta">
                <span class="badge badge-cat">${Store.escapeHtml(catName)}</span>
                <span class="badge ${stockBadgeClass}">${stockText}</span>
              </div>
              <h3 class="product-name">${Store.escapeHtml(prod.name)}</h3>
              <p class="product-desc">${Store.escapeHtml(prod.description || 'Producto disponible en catálogo.')}</p>
            </div>

            <div>
              <div class="price-box">
                <span class="price-usd">${Store.formatUSD(prod.priceUsd)}</span>
                <span class="price-bs">${Store.formatBs(prod.priceBs)}</span>
              </div>
              <button
                type="button"
                class="btn ${isOut ? 'btn-ghost' : 'btn-primary'} btn-block"
                data-action="add-to-cart"
                data-id="${prod.id}"
                ${isOut || reachedLimit ? 'disabled' : ''}
              >
                ${btnLabel}
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderCart() {
    const prodMap = new Map(state.products.map((p) => [p.id, p]));
    let totalCount = 0;
    let totalUsd = 0;
    let totalBs = 0;

    const validItems = state.cart
      .map((item) => {
        const prod = prodMap.get(item.productId);
        if (!prod) return null;
        const lineUsd = Store.round2(prod.priceUsd * item.qty);
        const lineBs = Store.round2(prod.priceBs * item.qty);
        totalCount += item.qty;
        totalUsd = Store.round2(totalUsd + lineUsd);
        totalBs = Store.round2(totalBs + lineBs);
        return { prod, qty: item.qty, lineUsd, lineBs };
      })
      .filter(Boolean);

    els.cartCountBadge.textContent = String(totalCount);
    els.cartTotalUsd.textContent = Store.formatUSD(totalUsd);
    els.cartTotalBs.textContent = Store.formatBs(totalBs);
    els.checkoutBtn.disabled = validItems.length === 0 || state.isSubmitting;
    els.clearCartBtn.disabled = validItems.length === 0 || state.isSubmitting;

    if (!validItems.length) {
      els.cartItemsContainer.innerHTML =
        '<div class="empty-state">Tu carrito está vacío. Agrega los productos que desees llevar.</div>';
      return;
    }

    els.cartItemsContainer.innerHTML = validItems
      .map(
        ({ prod, qty, lineUsd, lineBs }) => `
          <div class="cart-item">
            <div class="cart-item-top">
              <span>${Store.escapeHtml(prod.name)}</span>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                data-action="cart-remove"
                data-id="${prod.id}"
                aria-label="Quitar producto"
              >
                Quitar
              </button>
            </div>

            <div style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 10px;">
              Unitario: ${Store.formatUSD(prod.priceUsd)} / ${Store.formatBs(prod.priceBs)}
            </div>

            <div class="cart-item-controls">
              <div class="qty-stepper">
                <button type="button" data-action="cart-dec" data-id="${prod.id}" aria-label="Disminuir cantidad">-</button>
                <span>${qty}</span>
                <button
                  type="button"
                  data-action="cart-inc"
                  data-id="${prod.id}"
                  ${qty >= prod.stock ? 'disabled' : ''}
                  aria-label="Aumentar cantidad"
                >
                  +
                </button>
              </div>

              <div style="text-align: right;">
                <div style="font-weight: 800; color: var(--accent-gold);">${Store.formatUSD(lineUsd)}</div>
                <div style="font-size: 0.82rem; color: var(--accent-cyan); font-weight: 700;">${Store.formatBs(lineBs)}</div>
              </div>
            </div>
          </div>
        `
      )
      .join('');
  }

  /* -------------------- Acciones del Carrito -------------------- */
  function openCart() {
    els.cartBackdrop.classList.add('open');
    els.cartDrawer.classList.add('open');
  }

  function closeCart() {
    els.cartBackdrop.classList.remove('open');
    els.cartDrawer.classList.remove('open');
  }

  function addToCart(productId) {
    const prod = state.products.find((p) => p.id === productId);
    if (!prod || prod.stock <= 0) {
      showToast('Este producto está agotado.', true);
      return;
    }

    const existing = state.cart.find((item) => item.productId === productId);
    if (existing) {
      if (existing.qty >= prod.stock) {
        showToast(`Solo hay ${prod.stock} unidades disponibles.`, true);
        return;
      }
      existing.qty += 1;
    } else {
      state.cart.push({ productId, qty: 1 });
    }

    saveCart();
    renderProducts();
    renderCart();
    showToast(`Agregado: ${prod.name}`);
  }

  function updateCartQty(productId, delta) {
    const idx = state.cart.findIndex((item) => item.productId === productId);
    if (idx === -1) return;

    const prod = state.products.find((p) => p.id === productId);
    const nextQty = state.cart[idx].qty + delta;

    if (nextQty <= 0) {
      state.cart.splice(idx, 1);
    } else if (prod && nextQty > prod.stock) {
      showToast(`Máximo disponible: ${prod.stock} unidades.`, true);
      return;
    } else {
      state.cart[idx].qty = nextQty;
    }

    saveCart();
    renderProducts();
    renderCart();
  }

  function removeFromCart(productId) {
    state.cart = state.cart.filter((item) => item.productId !== productId);
    saveCart();
    renderProducts();
    renderCart();
  }

  function clearCart() {
    state.cart = [];
    saveCart();
    renderProducts();
    renderCart();
  }

  /* -------------------- Checkout por WhatsApp (Opción A) -------------------- */
  function buildWhatsAppMessage(order) {
    const lines = [
      `Hola *${order.storeName || state.store.storeName}*! Quiero realizar el siguiente pedido:`,
      `Pedido: *${order.code}*`
    ];

    if (order.customerName && order.customerName !== 'Cliente sin nombre') {
      lines.push(`Cliente: ${order.customerName}`);
    }

    lines.push('', '*Detalle de productos:*');

    order.items.forEach((item, index) => {
      lines.push(
        `${index + 1}. ${item.productName}`,
        `   Cantidad: ${item.qty} x ${Store.formatUSD(item.unitPriceUsd)} (${Store.formatBs(item.unitPriceBs)})`,
        `   Subtotal: ${Store.formatUSD(item.lineUsd)} | ${Store.formatBs(item.lineBs)}`
      );
    });

    lines.push(
      '',
      `*TOTAL FINAL:* ${Store.formatUSD(order.totalUsd)} / ${Store.formatBs(order.totalBs)}`,
      '',
      'Quedo atento para coordinar el pago y la entrega.'
    );

    return lines.join('\n');
  }

  async function handleCheckout() {
    if (state.isSubmitting || state.cart.length === 0) return;

    state.isSubmitting = true;
    els.checkoutBtn.disabled = true;
    els.checkoutBtn.textContent = 'Preparando pedido...';

    try {
      const customerName = els.customerNameInput.value.trim();
      const order = await Store.createPendingOrder({
        customerName,
        items: state.cart
      });

      const phone = String(order.whatsappNumber || state.store.whatsappNumber || '').replace(/[^\d]/g, '');
      if (!phone) {
        throw new Error('La tienda todavía no tiene un número de WhatsApp configurado.');
      }

      const message = buildWhatsAppMessage(order);
      const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

      // Limpiar carrito local una vez registrado el pedido pendiente
      clearCart();
      els.customerNameInput.value = '';
      closeCart();
      showToast(`Pedido ${order.code} creado. Abriendo WhatsApp...`);

      const popup = window.open(waUrl, '_blank', 'noopener,noreferrer');
      if (!popup) {
        window.location.href = waUrl;
      }
    } catch (err) {
      showToast(err.message || 'No se pudo procesar el pedido.', true);
      // Recargar catálogo por si el stock cambió justo antes de confirmar
      await loadCatalog(false);
    } finally {
      state.isSubmitting = false;
      els.checkoutBtn.textContent = 'Comprar por WhatsApp';
      renderCart();
    }
  }

  /* -------------------- Eventos UI -------------------- */
  els.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderProducts();
  });

  els.categoryPills.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.selectedCategoryId = btn.dataset.cat;
    renderCategories();
    renderProducts();
  });

  els.productGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="add-to-cart"]');
    if (!btn || btn.disabled) return;
    addToCart(Number(btn.dataset.id));
  });

  els.cartItemsContainer.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === 'cart-inc') updateCartQty(id, 1);
    if (btn.dataset.action === 'cart-dec') updateCartQty(id, -1);
    if (btn.dataset.action === 'cart-remove') removeFromCart(id);
  });

  els.openCartBtn.addEventListener('click', openCart);
  els.closeCartBtn.addEventListener('click', closeCart);
  els.cartBackdrop.addEventListener('click', closeCart);
  els.checkoutBtn.addEventListener('click', handleCheckout);
  els.clearCartBtn.addEventListener('click', () => {
    clearCart();
    showToast('Carrito vaciado.');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeCart();
  });

  /* -------------------- Arranque -------------------- */
  loadCatalog(false);
  Store.subscribePublicEvents(() => {
    loadCatalog(true);
  });
})();