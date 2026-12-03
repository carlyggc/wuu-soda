const BACKEND_ORIGIN = 'https://wuu-soda.onrender.com';
const BACKEND_WS_HOST = 'wuu-soda.onrender.com';

const isLocalHost =
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.protocol === 'file:';

const API_BASE_URL = isLocalHost
  ? 'http://localhost:3000/api'
  : `${BACKEND_ORIGIN}/api`;

let sellerPin = sessionStorage.getItem('wuu_seller_pin') || '';
let isSellerUnlocked = false;

let state = {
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

function toIsoDate(row) {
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
}

function getComparableTimestamp(row) {
  if (row.created_at) {
    const ms = new Date(row.created_at).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  const iso = toIsoDate(row);
  if (iso) {
    const cleanTime = String(row.time_str || '23:59:59').replace(/\s+/g, ' ').trim();
    const ms = new Date(`${iso} ${cleanTime}`).getTime();
    if (!Number.isNaN(ms)) return ms;
    const fallbackMs = new Date(`${iso}T23:59:59`).getTime();
    if (!Number.isNaN(fallbackMs)) return fallbackMs;
  }
  return 0;
}

function getEffectiveUnitCostAt(productId, saleRow) {
  const targetMs = getComparableTimestamp(saleRow);
  const prodPurchases = (state.purchases || [])
    .filter(p => p.product_id === productId)
    .sort((a, b) => getComparableTimestamp(a) - getComparableTimestamp(b));

  if (prodPurchases.length > 0 && targetMs > 0) {
    let matchedCost = null;
    for (const p of prodPurchases) {
      if (getComparableTimestamp(p) <= targetMs) {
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
  const prod = state.products.find(p => p.id === productId);
  return prod ? Number(prod.cost_price || 0) : 0;
}

function normalizeSaleMethod(method) {
  if (method === 'QR' || method === 'Transferencia' || method === 'Efectivo') {
    return method;
  }
  return 'Efectivo';
}

function getSaleCost(s) {
  const qty = Number(s.qty || 1);
  if (s.product_id) {
    const effUnitCost = getEffectiveUnitCostAt(s.product_id, s);
    return Number((effUnitCost * qty).toFixed(2));
  }
  if (s.cost_total !== undefined && s.cost_total !== null) return Number(s.cost_total);
  return Number((Number(s.unit_cost || 0) * qty).toFixed(2));
}

function getSaleProfit(s) {
  const tot = Number(s.total || 0);
  const cost = getSaleCost(s);
  return Number((tot - cost).toFixed(2));
}

function sellerHeaders(extra = {}) {
  return { ...extra, 'x-seller-pin': sellerPin };
}

function exitSellerMode() {
  isSellerUnlocked = false;
  sellerPin = '';
  sessionStorage.removeItem('wuu_seller_pin');
  document.getElementById('appAccessQrBox').innerHTML = '';
  applyRoleView();
  fetchPublicCatalog();
}

function applyRoleView() {
  document.getElementById('buyerHeader')?.classList.toggle('hidden', isSellerUnlocked);
  document.getElementById('viewBuyer')?.classList.toggle('hidden', isSellerUnlocked);
  document.getElementById('sellerHeader')?.classList.toggle('hidden', !isSellerUnlocked);
  document.getElementById('viewSeller')?.classList.toggle('hidden', !isSellerUnlocked);
  if (!isSellerUnlocked) {
    document.getElementById('lowStockBanner')?.classList.add('hidden');
    const qrBox = document.getElementById('appAccessQrBox');
    if (qrBox) qrBox.innerHTML = '';
  }
}

function switchSellerSubtab(tabName) {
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
}

async function fetchPublicCatalog() {
  try {
    const res = await fetch(`${API_BASE_URL}/public/catalog`);
    if (!res.ok) throw new Error('Error de servidor');
    const data = await res.json();
    state.products = data.products || [];
    state.settings = data.settings || state.settings;
    renderBuyerProducts();
  } catch {
    showToast('Error al conectar con el backend de Wuu Soda.');
  }
}

async function fetchSellerBootstrap() {
  try {
    const res = await fetch(`${API_BASE_URL}/bootstrap`, {
      headers: sellerHeaders()
    });
    if (res.status === 401) return exitSellerMode();
    if (!res.ok) throw new Error('Error de servidor');
    const data = await res.json();
    state = {
      products: data.products || [],
      sales: data.sales || [],
      purchases: data.purchases || [],
      credits: data.credits || [],
      settings: data.settings || state.settings
    };
    refreshSellerUI();
  } catch {
    showToast('Error al cargar el panel de vendedor.');
  }
}

function refreshSellerUI() {
  checkLowStockAlerts();
  renderPurchaseProductSelect();
  syncPurchaseCalcPreview();
  renderSellerInventory();
  renderManualSalesForm();
  renderCreditProductSelect();
  renderCredits();
  populatePurchaseSodaFilter();
  populateMonthFilter();
  renderHistory();
  renderSettingsForm();
}

let toastTimer;
function showToast(message) {
  console.log('[Toast]:', message);
  const toastEl =
    document.getElementById('toastBanner') ||
    document.getElementById('toastMessage') ||
    document.getElementById('toast');

  if (toastEl) {
    toastEl.textContent = message;
    toastEl.classList.remove('hidden');
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 3000);
    return;
  }

  // Fallback discreto si no hay elemento toast en el DOM
  let floating = document.getElementById('wuuFallbackToast');
  if (!floating) {
    floating = document.createElement('div');
    floating.id = 'wuuFallbackToast';
    floating.className = 'fixed bottom-5 left-1/2 -translate-x-1/2 z-[9999] bg-slate-900 text-white text-xs font-bold px-4 py-2.5 rounded-2xl shadow-lg transition-opacity';
    document.body.appendChild(floating);
  }
  floating.textContent = message;
  floating.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    floating.classList.add('hidden');
  }, 3000);
}

function connectRealtimeSocket() {
  const wsProtocol = isLocalHost
    ? (window.location.protocol === 'https:' ? 'wss:' : 'ws:')
    : 'wss:';
  const wsHost = isLocalHost ? 'localhost:3000' : BACKEND_WS_HOST;

  const socket = new WebSocket(`${wsProtocol}//${wsHost}`);

  socket.onmessage = async (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === 'stock_updated' || msg.type === 'catalog_updated') {
        const checkoutOpen = !document.getElementById('checkoutModal').classList.contains('hidden');
        if (isSellerUnlocked) {
          await fetchSellerBootstrap();
        } else {
          await fetchPublicCatalog();
        }

        if (checkoutOpen && currentCheckout.productId) {
          const updatedProd = state.products.find(p => p.id === currentCheckout.productId);
          if (!updatedProd || updatedProd.stock <= 0) {
            closeCheckoutModal();
            showToast('Esta soda acaba de agotarse.');
          } else {
            document.getElementById('modalStockAvailable').textContent = `Disp.: ${updatedProd.stock}`;
            if (currentCheckout.qty > updatedProd.stock) {
              currentCheckout.qty = updatedProd.stock;
              updateCheckoutDisplay();
            }
          }
        }
      }
    } catch (err) {
      console.error('Error en tiempo real:', err);
    }
  };

  socket.onclose = () => {
    setTimeout(connectRealtimeSocket, 2000);
  };
}
