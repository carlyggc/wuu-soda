(() => {
  if (window.__wuuApiWsLoaded) return;
  window.__wuuApiWsLoaded = true;

  const BACKEND_ORIGIN = 'https://wuu-soda.onrender.com';
  const BACKEND_WS_HOST = 'wuu-soda.onrender.com';

  const isLocalHost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.protocol === 'file:';

  window.API_BASE_URL = isLocalHost
    ? 'http://localhost:3000/api'
    : `${BACKEND_ORIGIN}/api`;

  const safeStore = window.wuuSafeStorage || {
    __mem: new Map(),
    get(k) {
      try { return window.localStorage.getItem(k); } catch (_) {}
      try { return window.sessionStorage.getItem(k); } catch (_) {}
      return this.__mem.has(k) ? this.__mem.get(k) : null;
    },
    set(k, v) {
      const val = String(v);
      this.__mem.set(k, val);
      try { window.localStorage.setItem(k, val); } catch (_) {}
      try { window.sessionStorage.setItem(k, val); } catch (_) {}
    },
    remove(k) {
      this.__mem.delete(k);
      try { window.localStorage.removeItem(k); } catch (_) {}
      try { window.sessionStorage.removeItem(k); } catch (_) {}
    }
  };

  window.sellerPin = safeStore.get('wuu_seller_pin') || '';
  window.isSellerUnlocked = false;

  window.state = {
    products: [],
    sales: [],
    purchases: [],
    credits: [],
    settings: {
      owner_name: 'Wuu Soda',
      bank_name: '',
      account_number: '',
      low_stock_limit: 5,
      credit_qr_image: '',
      recovery_emails: []
    }
  };

  function notifyApi(keyOrText, params = {}, type = 'info') {
    if (typeof window.wuuNotify === 'function') {
      return window.wuuNotify(keyOrText, params, type);
    }
    const safeMsg = String(keyOrText ?? '').replace(/Bs\.\s*NaN/gi, 'Bs. 0.00');
    const toastEl = document.getElementById('toastBanner');
    if (toastEl) {
      toastEl.textContent = safeMsg;
      toastEl.classList.remove('hidden');
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3000);
    }
  }

  if (typeof window.showToast !== 'function') {
    window.showToast = notifyApi;
  }

  window.toIsoDate = function toIsoDate(row) {
    if (row.date_str && /^\d{4}-\d{2}-\d{2}$/.test(row.date_str)) {
      return row.date_str;
    }
    if (row.created_at) {
      const d = new Date(row.created_at);
      if (!Number.isNaN(d.getTime())) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      }
    }
    return '';
  };

  window.getComparableTimestamp = function getComparableTimestamp(row) {
    if (row.created_at) {
      const ms = new Date(row.created_at).getTime();
      if (!Number.isNaN(ms)) return ms;
    }
    const iso = window.toIsoDate(row);
    if (iso) {
      const cleanTime = String(row.time_str || '23:59:59').replace(/\s+/g, ' ').trim();
      const ms = new Date(`${iso} ${cleanTime}`).getTime();
      if (!Number.isNaN(ms)) return ms;
      const fallbackMs = new Date(`${iso}T23:59:59`).getTime();
      if (!Number.isNaN(fallbackMs)) return fallbackMs;
    }
    return 0;
  };

  window.getEffectiveUnitCostAt = function getEffectiveUnitCostAt(productId, saleRow) {
    const targetMs = window.getComparableTimestamp(saleRow);
    const prodPurchases = (window.state.purchases || [])
      .filter(p => p.product_id === productId)
      .sort((a, b) => window.getComparableTimestamp(a) - window.getComparableTimestamp(b));

    if (prodPurchases.length > 0 && targetMs > 0) {
      let matchedCost = null;
      for (const p of prodPurchases) {
        if (window.getComparableTimestamp(p) <= targetMs) {
          matchedCost = Number(p.unit_cost || 0);
        } else {
          break;
        }
      }
      if (matchedCost !== null) return matchedCost;
    }

    if (saleRow.unit_cost !== undefined && saleRow.unit_cost !== null && Number(saleRow.unit_cost) > 0) {
      return Number(saleRow.unit_cost);
    }
    const prod = window.state.products.find(p => p.id === productId);
    return prod ? Number(prod.cost_price || 0) : 0;
  };

  window.normalizeSaleMethod = function normalizeSaleMethod(method) {
    if (method === 'QR' || method === 'Transferencia' || method === 'Efectivo') {
      return method;
    }
    return 'Efectivo';
  };

  window.getBaseSaleCost = function getBaseSaleCost(s) {
    const qty = Number(s.qty || 1);
    if (s.product_id) {
      const effUnitCost = window.getEffectiveUnitCostAt(s.product_id, s);
      return Number((effUnitCost * qty).toFixed(2));
    }
    if (s.cost_total !== undefined && s.cost_total !== null) return Number(s.cost_total);
    return Number((Number(s.unit_cost || 0) * qty).toFixed(2));
  };

  window.getSaleCost = function getSaleCost(s) {
    return window.getBaseSaleCost(s);
  };

  window.getSaleProfit = function getSaleProfit(s) {
    const tot = Number(s.total || 0);
    const cost = window.getSaleCost(s);
    return Number((tot - cost).toFixed(2));
  };

  window.sellerHeaders = function sellerHeaders(extra = {}) {
    return { ...extra, 'x-seller-pin': window.sellerPin };
  };

  window.exitSellerMode = function exitSellerMode() {
    window.isSellerUnlocked = false;
    window.sellerPin = '';
    safeStore.remove('wuu_seller_pin');
    const qrBox = document.getElementById('appAccessQrBox');
    if (qrBox) qrBox.innerHTML = '';
    window.applyRoleView();
    window.fetchPublicCatalog();
  };

  window.applyRoleView = function applyRoleView() {
    document.getElementById('buyerHeader')?.classList.toggle('hidden', window.isSellerUnlocked);
    document.getElementById('viewBuyer')?.classList.toggle('hidden', window.isSellerUnlocked);
    document.getElementById('sellerHeader')?.classList.toggle('hidden', !window.isSellerUnlocked);
    document.getElementById('viewSeller')?.classList.toggle('hidden', !window.isSellerUnlocked);
    if (!window.isSellerUnlocked) {
      document.getElementById('lowStockBanner')?.classList.add('hidden');
      const qrBox = document.getElementById('appAccessQrBox');
      if (qrBox) qrBox.innerHTML = '';
    }
  };

  window.switchSellerSubtab = function switchSellerSubtab(tabName) {
    const subtabs = {
      inventory: 'subtabInventory',
      manual: 'subtabManual',
      credits: 'subtabCredits',
      history: 'subtabHistory',
      settings: 'subtabSettings'
    };

    Object.values(subtabs).forEach((btnId) => {
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.className = 'seller-subtab shrink-0 px-3 py-1.5 rounded-xl font-bold text-xs bg-white text-slate-600 border border-slate-200';
      }
    });

    const activeBtn = document.getElementById(subtabs[tabName]);
    if (activeBtn) {
      activeBtn.className = 'seller-subtab shrink-0 px-3 py-1.5 rounded-xl font-bold text-xs bg-slate-900 text-white';
    }

    const panels = {
      inventory: 'panelInventory',
      manual: 'panelManual',
      credits: 'panelCredits',
      history: 'panelHistory',
      settings: 'panelSettings'
    };

    Object.entries(panels).forEach(([key, panelId]) => {
      const panel = document.getElementById(panelId);
      if (panel) {
        panel.classList.toggle('hidden', key !== tabName);
      }
    });
  };

  window.fetchPublicCatalog = async function fetchPublicCatalog() {
    const cachedRaw = safeStore.get('wuu_catalog_cache');
    if (cachedRaw && window.state.products.length === 0) {
      try {
        const cached = JSON.parse(cachedRaw);
        if (Array.isArray(cached.products) && cached.products.length > 0 && typeof window.renderBuyerProducts === 'function') {
          window.state.products = cached.products;
          window.state.settings = cached.settings || window.state.settings;
          window.renderBuyerProducts();
        }
      } catch (_) {}
    }

    try {
      const res = await fetch(`${window.API_BASE_URL}/public/catalog`);
      if (!res.ok) throw new Error('Error de servidor');
      const data = await res.json();
      window.state.products = data.products || [];
      window.state.settings = data.settings || window.state.settings;
      safeStore.set('wuu_catalog_cache', JSON.stringify({
        products: window.state.products,
        settings: window.state.settings
      }));
      if (typeof window.renderBuyerProducts === 'function') {
        window.renderBuyerProducts();
      }
    } catch {
      if (window.state.products.length === 0) {
        notifyApi('serverError', {}, 'error');
      }
    }
  };

  window.fetchSellerBootstrap = async function fetchSellerBootstrap() {
    try {
      const res = await fetch(`${window.API_BASE_URL}/bootstrap`, {
        headers: window.sellerHeaders()
      });
      if (res.status === 401) return window.exitSellerMode();
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${errText}`);
      }
      const data = await res.json();
      window.state = {
        products: data.products || [],
        sales: data.sales || [],
        purchases: data.purchases || [],
        credits: data.credits || [],
        settings: data.settings || window.state.settings
      };
      window.refreshSellerUI();
    } catch (err) {
      console.error('[fetchSellerBootstrap error]:', err);
      notifyApi('serverError', {}, 'error');
    }
  };

  if (typeof window.renderCreditProductSelect !== 'function') {
    window.renderCreditProductSelect = function renderCreditProductSelect() {
      const sel = document.getElementById('creditProductSelect');
      if (!sel || !Array.isArray(window.state?.products)) return;
      const prev = sel.value;
      sel.innerHTML = window.state.products
        .map(p => `<option value="${p.id}">${p.name} (Stock: ${p.stock})</option>`)
        .join('');
      if (prev && window.state.products.some(p => p.id === prev)) sel.value = prev;
    };
  }

  if (typeof window.renderCredits !== 'function') {
    window.renderCredits = function renderCredits() {};
  }

  if (typeof window.saveCreditRecord !== 'function') {
    window.saveCreditRecord = async function saveCreditRecord() {};
  }

  window.refreshSellerUI = function refreshSellerUI() {
    const tasks = [
      window.checkLowStockAlerts,
      window.renderPurchaseProductSelect,
      window.syncPurchaseCalcPreview,
      window.renderSellerInventory,
      window.renderManualSalesForm,
      window.renderCreditProductSelect,
      window.renderCredits,
      window.populatePurchaseSodaFilter,
      window.populateMonthFilter,
      window.renderHistory,
      window.renderSettingsForm
    ];
    tasks.forEach((fn) => {
      try {
        if (typeof fn === 'function') fn();
      } catch (err) {
        console.error(`[refreshSellerUI -> ${fn.name}]:`, err);
      }
    });
  };

  window.renderSafeQrCode = function renderSafeQrCode(targetEl, rawValue, size = 160) {
    if (!targetEl || typeof QRCode === 'undefined') return;
    targetEl.innerHTML = '';
    const text = String(rawValue ?? '').trim();
    if (!text) return;

    if (text.length > 350) {
      console.warn('[QR] Texto demasiado largo para generar QR:', text.length);
      return;
    }

    try {
      new QRCode(targetEl, {
        text,
        width: size,
        height: size,
        correctLevel: QRCode.CorrectLevel.M
      });
    } catch (err) {
      console.error('[QR] Error al generar QR:', err);
    }
  };

  let activeSocket = null;
  let reconnectTimer = null;
  let isInBfcache = false;

  window.connectRealtimeSocket = function connectRealtimeSocket() {
    if (isInBfcache) return;
    if (activeSocket && (activeSocket.readyState === WebSocket.OPEN || activeSocket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const wsProtocol = isLocalHost
      ? (window.location.protocol === 'https:' ? 'wss:' : 'ws:')
      : 'wss:';
    const wsHost = isLocalHost ? 'localhost:3000' : BACKEND_WS_HOST;

    let socket;
    try {
      socket = new WebSocket(`${wsProtocol}//${wsHost}`);
    } catch (_) {
      return;
    }
    activeSocket = socket;

    socket.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'stock_updated' || msg.type === 'catalog_updated') {
          const checkoutOpen = !document.getElementById('checkoutModal')?.classList.contains('hidden');
          if (window.isSellerUnlocked) {
            await window.fetchSellerBootstrap();
          } else {
            await window.fetchPublicCatalog();
          }

          if (checkoutOpen && window.currentCheckout?.productId) {
            const updatedProd = window.state.products.find(p => p.id === window.currentCheckout.productId);
            if (!updatedProd || updatedProd.stock <= 0) {
              if (typeof window.closeCheckoutModal === 'function') window.closeCheckoutModal();
              notifyApi('Esta soda acaba de agotarse.', {}, 'warn');
            } else {
              const stockAvailEl = document.getElementById('modalStockAvailable');
              if (stockAvailEl) stockAvailEl.textContent = `Disp.: ${updatedProd.stock}`;
              if (window.currentCheckout.qty > updatedProd.stock) {
                window.currentCheckout.qty = updatedProd.stock;
                if (typeof window.updateCheckoutDisplay === 'function') window.updateCheckoutDisplay();
              }
            }
          }
        }
      } catch (err) {
        console.error('Error en tiempo real:', err);
      }
    };

    socket.onclose = () => {
      if (activeSocket === socket) activeSocket = null;
      if (!isInBfcache) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(window.connectRealtimeSocket, 2500);
      }
    };

    socket.onerror = () => {
      // Evita ruido duplicado si la pestaña entra en bfcache o el servidor está apagado
    };
  };

  window.addEventListener('pagehide', () => {
    isInBfcache = true;
    clearTimeout(reconnectTimer);
    if (activeSocket) {
      const sock = activeSocket;
      activeSocket = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        if (sock.readyState === WebSocket.OPEN) {
          sock.close(1000, 'Page entered bfcache');
        }
      } catch (_) {}
    }
  });

  window.addEventListener('pageshow', () => {
    isInBfcache = false;
    window.connectRealtimeSocket();
  });
})();