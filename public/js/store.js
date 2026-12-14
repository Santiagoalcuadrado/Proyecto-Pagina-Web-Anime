/**
 * public/js/store.js — Cliente API conectado a Node.js + Neon PostgreSQL
 * Compartido por la tienda pública (/) y el panel de administración (/admin)
 */
(function (global) {
  'use strict';

  /* -------------------- Utilidades de formato y seguridad -------------------- */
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

  function formatUSD(amount) {
    return (
      '$' +
      round2(amount).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })
    );
  }

  function formatBs(amountBs) {
    return (
      'Bs. ' +
      round2(amountBs).toLocaleString('es-VE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })
    );
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* -------------------- Cliente HTTP base -------------------- */
  async function request(url, options = {}) {
    const config = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    };

    if (options.body !== undefined) {
      config.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
    }

    const res = await fetch(url, config);
    let data = null;
    const contentType = res.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      const text = await res.text();
      data = text ? { message: text } : null;
    }

    if (!res.ok) {
      const err = new Error((data && data.error) || `Error HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    return data;
  }

  /* -------------------- Rutas Públicas (Tienda /) -------------------- */
  function getPublicCatalog() {
    return request('/api/public/catalog');
  }

  function createPendingOrder({ customerName, items }) {
    return request('/api/public/orders', {
      method: 'POST',
      body: { customerName, items }
    });
  }

  /**
   * Suscripción SSE en tiempo real para actualizar catálogo y stock en /.
   */
  function subscribePublicEvents(onCatalogUpdate) {
    if (typeof EventSource === 'undefined') {
      return { close() {} };
    }

    const source = new EventSource('/api/public/events');
    source.addEventListener('catalog_updated', (event) => {
      let payload = {};
      try {
        payload = JSON.parse(event.data || '{}');
      } catch {
        payload = {};
      }
      if (typeof onCatalogUpdate === 'function') {
        onCatalogUpdate(payload);
      }
    });

    return source;
  }

  /* -------------------- Rutas Protegidas (Panel /admin) -------------------- */
  function getAuthStatus() {
    return request('/api/admin/auth/status');
  }

  function loginAdmin(password) {
    return request('/api/admin/auth/login', {
      method: 'POST',
      body: { password }
    });
  }

  function logoutAdmin() {
    return request('/api/admin/auth/logout', { method: 'POST' });
  }

  function changeAdminPassword(currentPassword, newPassword) {
    return request('/api/admin/auth/password', {
      method: 'POST',
      body: { currentPassword, newPassword }
    });
  }

  function getAdminBootstrap({ month = '', year = '' } = {}) {
    const params = new URLSearchParams();
    if (month) params.set('month', month);
    if (year) params.set('year', String(year));
    const qs = params.toString();
    return request(`/api/admin/bootstrap${qs ? `?${qs}` : ''}`);
  }

  function updateSettings(payload) {
    return request('/api/admin/settings', { method: 'PUT', body: payload });
  }

  function createCategory(name) {
    return request('/api/admin/categories', { method: 'POST', body: { name } });
  }

  function updateCategory(id, name) {
    return request(`/api/admin/categories/${id}`, { method: 'PUT', body: { name } });
  }

  function deleteCategory(id) {
    return request(`/api/admin/categories/${id}`, { method: 'DELETE' });
  }

  function createProduct(payload) {
    return request('/api/admin/products', { method: 'POST', body: payload });
  }

  function updateProduct(id, payload) {
    return request(`/api/admin/products/${id}`, { method: 'PUT', body: payload });
  }

  function adjustStock(id, delta) {
    return request(`/api/admin/products/${id}/stock`, {
      method: 'PATCH',
      body: { delta }
    });
  }

  function deleteProduct(id) {
    return request(`/api/admin/products/${id}`, { method: 'DELETE' });
  }

  function confirmPendingOrder(id, payload = {}) {
    return request(`/api/admin/orders/${id}/confirm`, {
      method: 'POST',
      body: payload
    });
  }

  function cancelPendingOrder(id) {
    return request(`/api/admin/orders/${id}/cancel`, { method: 'POST' });
  }

  function registerInformalSale(payload) {
    return request('/api/admin/sales/informal', { method: 'POST', body: payload });
  }

  function registerLoss(payload) {
    return request('/api/admin/losses', { method: 'POST', body: payload });
  }

  function deleteLoss(id) {
    return request(`/api/admin/losses/${id}`, { method: 'DELETE' });
  }

  function registerExpense(payload) {
    return request('/api/admin/expenses', { method: 'POST', body: payload });
  }

  function deleteExpense(id) {
    return request(`/api/admin/expenses/${id}`, { method: 'DELETE' });
  }

  function getSummary({ month = '', from = '', to = '' } = {}) {
    const params = new URLSearchParams();
    if (month) params.set('month', month);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const qs = params.toString();
    return request(`/api/admin/analytics/summary${qs ? `?${qs}` : ''}`);
  }

  function getMonthlySeries(year) {
    const qs = year ? `?year=${encodeURIComponent(year)}` : '';
    return request(`/api/admin/analytics/monthly${qs}`);
  }

  function getLedgerCsvUrl(month = '') {
    return `/api/admin/export/ledger.csv${month ? `?month=${encodeURIComponent(month)}` : ''}`;
  }

  function getInventoryCsvUrl() {
    return '/api/admin/export/inventory.csv';
  }

  function getBackupJsonUrl() {
    return '/api/admin/backup/export';
  }

  /* -------------------- API Pública -------------------- */
  global.Store = {
    round2,
    todayISO,
    formatUSD,
    formatBs,
    escapeHtml,
    getPublicCatalog,
    createPendingOrder,
    subscribePublicEvents,
    getAuthStatus,
    loginAdmin,
    logoutAdmin,
    changeAdminPassword,
    getAdminBootstrap,
    updateSettings,
    createCategory,
    updateCategory,
    deleteCategory,
    createProduct,
    updateProduct,
    adjustStock,
    deleteProduct,
    confirmPendingOrder,
    cancelPendingOrder,
    registerInformalSale,
    registerLoss,
    deleteLoss,
    registerExpense,
    deleteExpense,
    getSummary,
    getMonthlySeries,
    getLedgerCsvUrl,
    getInventoryCsvUrl,
    getBackupJsonUrl
  };
})(window);