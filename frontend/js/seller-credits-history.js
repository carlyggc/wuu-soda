(() => {
  if (window.__wuuSellerCreditsHistoryModuleLoaded) return;
  window.__wuuSellerCreditsHistoryModuleLoaded = true;

  let historyViewMode = 'all'; // 'all' | 'sales' | 'purchases'
  let selectedHistoryProductId = '';
  let stockModalFilter = 'all'; // 'all' | 'in_stock' | 'low' | 'out'

  const MODULE_TITLES = {
    inventory: '📦 Inventario',
    manual: '🧾 Venta Manual',
    credits: '📒 Fiados / Créditos',
    history: '📊 Historial y Reportes',
    settings: '⚙️ Configuración y QR'
  };

  function notifyCH(keyOrText, params = {}, type = 'info') {
    if (typeof window.wuuNotify === 'function') {
      return window.wuuNotify(keyOrText, params, type);
    }
    if (typeof window.showToast === 'function') {
      return window.showToast(keyOrText, params, type);
    }
  }

  function confirmCH(opts) {
    if (typeof window.wuuConfirm === 'function') {
      return window.wuuConfirm(opts);
    }
    return Promise.resolve(window.confirm(opts?.message || '¿Confirmar acción?'));
  }

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function isFiadoPaymentEntry(row) {
    const rawName = String(row?.product_name || row?.productName || '').trim().toLowerCase();
    return rawName.startsWith('abono fiado') || rawName.startsWith('pago fiado') || Boolean(row?.is_credit_payment);
  }

  // --- MODO NOCTURNO ---
  window.syncThemeButtons = function syncThemeButtons() {
    const isDark = document.documentElement.classList.contains('dark');
    document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
      btn.textContent = isDark ? '☀️ Día' : '🌙 Noche';
    });
  };

  window.toggleDarkMode = function toggleDarkMode() {
    const nextDark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      const val = nextDark ? 'dark' : 'light';
      window.wuuSafeStorage?.set('wuu_theme', val);
      localStorage.setItem('wuu_theme', val);
      sessionStorage.setItem('wuu_theme', val);
    } catch (_) {}
    window.syncThemeButtons();
  };

  // --- NAVEGACIÓN POR BLOQUES Y ACCESOS DIRECTOS ---
  window.backToSellerBlocks = function backToSellerBlocks() {
    document.getElementById('sellerLauncherGrid')?.classList.remove('hidden');
    document.getElementById('sellerActiveBar')?.classList.add('hidden');
    document.getElementById('sellerModulesContainer')?.classList.add('hidden');
  };

  window.openSellerModule = function openSellerModule(tabName, prefillSearch = '') {
    document.getElementById('sellerLauncherGrid')?.classList.add('hidden');
    document.getElementById('sellerActiveBar')?.classList.remove('hidden');
    document.getElementById('sellerModulesContainer')?.classList.remove('hidden');

    const titleEl = document.getElementById('sellerActiveModuleTitle');
    if (titleEl) {
      titleEl.textContent = MODULE_TITLES[tabName] || '';
    }

    if (typeof window.switchSellerSubtab === 'function') {
      window.switchSellerSubtab(tabName);
    }
    if (tabName === 'inventory') window.renderSellerInventory?.();
    if (tabName === 'manual') window.renderManualSalesForm?.();
    if (tabName === 'credits') {
      if (prefillSearch) {
        const searchEl = document.getElementById('creditSearchInput');
        if (searchEl) searchEl.value = prefillSearch;
      }
      window.renderCredits?.();
    }
    if (tabName === 'history') window.renderHistory?.();
    if (tabName === 'settings') window.renderSettingsForm?.();
  };

  window.goToRestockProduct = function goToRestockProduct(productId = '', productName = '') {
    window.closeStockOverviewModal?.();
    window.openSellerModule('inventory');

    setTimeout(() => {
      if (productId) {
        const cardEl =
          document.querySelector(`[data-product-id="${productId}"]`) ||
          document.getElementById(`sellerProductCard_${productId}`) ||
          document.getElementById(`restockQty_${productId}`)?.closest('div');

        if (cardEl) {
          cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          cardEl.classList.add('ring-4', 'ring-amber-400', 'transition-all');
          setTimeout(() => {
            cardEl.classList.remove('ring-4', 'ring-amber-400');
          }, 2200);
        }

        const restockInput =
          document.getElementById(`restockQty_${productId}`) ||
          document.getElementById(`addStockQty_${productId}`) ||
          cardEl?.querySelector('input[type="number"]');

        if (restockInput) {
          restockInput.focus();
          restockInput.select?.();
        }
      }

      if (productName) {
        notifyCH(`Listo para reponer stock de ${productName}.`, {}, 'info');
      }
    }, 120);
  };

  const origExitSellerMode = window.exitSellerMode;
  window.exitSellerMode = function exitSellerModeWrapped() {
    window.backToSellerBlocks();
    if (typeof origExitSellerMode === 'function') origExitSellerMode();
  };

  // --- MODAL ESCALABLE: VISTAZO DE STOCK ACTUAL Y REPOSICIÓN ---
  function getProductUnitCost(prod) {
    const direct = Number(
      prod?.unit_cost ?? prod?.cost_unit ?? prod?.cost ?? prod?.purchase_price ?? 0
    );
    if (direct > 0) return direct;

    // Respaldo: buscar el costo unitario de la compra más reciente de este producto
    const purchases = Array.isArray(window.state?.purchases) ? window.state.purchases : [];
    const prodPurchases = purchases
      .filter((p) => p.product_id === prod?.id)
      .sort((a, b) => (window.getComparableTimestamp?.(b) || 0) - (window.getComparableTimestamp?.(a) || 0));

    if (prodPurchases.length) {
      const last = prodPurchases[0];
      const qty = Number(last.qty || 0);
      const tot = getPurchaseTotalCost(last);
      if (qty > 0 && tot > 0) return Number((tot / qty).toFixed(2));
      if (Number(last.unit_cost || 0) > 0) return Number(last.unit_cost);
    }
    return 0;
  }

  function getStockBreakdownList() {
    const productsList = Array.isArray(window.state?.products) ? window.state.products : [];
    return productsList
      .map((p) => {
        const stock = Math.max(0, Number(p.stock || 0));
        const unitCost = getProductUnitCost(p);
        const unitPrice = Number(p.price || 0);
        return {
          id: p.id,
          name: p.name || 'Soda',
          stock,
          unitCost,
          unitPrice,
          costValue: Number((stock * unitCost).toFixed(2)),
          saleValue: Number((stock * unitPrice).toFixed(2))
        };
      })
      .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
  }

  function ensureStockOverviewModalExists() {
    if (document.getElementById('stockOverviewModal')) return;

    const modalHtml = `
      <div id="stockOverviewModal" class="hidden fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-3xl w-full max-w-2xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
          <!-- Cabecera -->
          <div class="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
            <div>
              <h3 class="text-base sm:text-lg font-black text-slate-900 dark:text-white">📦 Mercadería Actual en Stock</h3>
              <p id="stockModalSummary" class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Revisa tus existencias y repón lotes cuando consigas buen precio o falte producto.
              </p>
            </div>
            <button type="button" onclick="closeStockOverviewModal()"
              class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-extrabold text-slate-700 dark:text-slate-200">
              ✕ Cerrar
            </button>
          </div>

          <!-- Buscador y filtros escalables -->
          <div class="p-3.5 sm:px-5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div class="relative">
              <input id="stockModalSearchInput" type="text" oninput="renderStockOverviewModalList()"
                placeholder="Buscar soda por nombre (ej. Clásica, Mini, Fanta...)"
                class="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <button type="button" id="stockFilterBtn_all" onclick="setStockModalFilter('all')"
                class="px-3 py-1.5 rounded-lg font-extrabold bg-indigo-600 text-white">
                Todos
              </button>
              <button type="button" id="stockFilterBtn_in_stock" onclick="setStockModalFilter('in_stock')"
                class="px-3 py-1.5 rounded-lg font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                Con stock
              </button>
              <button type="button" id="stockFilterBtn_low" onclick="setStockModalFilter('low')"
                class="px-3 py-1.5 rounded-lg font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                Stock bajo (≤ 5)
              </button>
              <button type="button" id="stockFilterBtn_out" onclick="setStockModalFilter('out')"
                class="px-3 py-1.5 rounded-lg font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                Agotados (0)
              </button>
              <button type="button" onclick="goToRestockProduct()"
                class="ml-auto px-3 py-1.5 rounded-lg font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white">
                Ir a Inventario completo →
              </button>
            </div>
          </div>

          <!-- Lista scrolleable escalable -->
          <div id="stockModalList" class="p-4 sm:p-5 overflow-y-auto space-y-2 flex-1"></div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    document.getElementById('stockOverviewModal')?.addEventListener('click', (e) => {
      if (e.target.id === 'stockOverviewModal') {
        window.closeStockOverviewModal();
      }
    });
  }

  window.setStockModalFilter = function setStockModalFilter(filterKey) {
    stockModalFilter = filterKey;
    ['all', 'in_stock', 'low', 'out'].forEach((k) => {
      const btn = document.getElementById(`stockFilterBtn_${k}`);
      if (!btn) return;
      if (k === filterKey) {
        btn.className = 'px-3 py-1.5 rounded-lg font-extrabold bg-indigo-600 text-white';
      } else {
        btn.className = 'px-3 py-1.5 rounded-lg font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700';
      }
    });
    window.renderStockOverviewModalList();
  };

  window.renderStockOverviewModalList = function renderStockOverviewModalList() {
    const listEl = document.getElementById('stockModalList');
    const summaryEl = document.getElementById('stockModalSummary');
    if (!listEl) return;

    const query = normalizeText(document.getElementById('stockModalSearchInput')?.value || '');
    const allItems = getStockBreakdownList();

    const totalUnits = allItems.reduce((s, i) => s + i.stock, 0);
    const totalCostVal = allItems.reduce((s, i) => s + i.costValue, 0);
    const totalSaleVal = allItems.reduce((s, i) => s + i.saleValue, 0);

    if (summaryEl) {
      summaryEl.textContent = `${allItems.length} producto(s) · ${totalUnits} botella(s) en total · Costo: Bs. ${totalCostVal.toFixed(2)} · Venta est.: Bs. ${totalSaleVal.toFixed(2)}`;
    }

    const filtered = allItems.filter((item) => {
      if (stockModalFilter === 'in_stock' && item.stock <= 0) return false;
      if (stockModalFilter === 'low' && (item.stock <= 0 || item.stock > 5)) return false;
      if (stockModalFilter === 'out' && item.stock > 0) return false;
      if (query && !normalizeText(item.name).includes(query)) return false;
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = `
        <div class="rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center text-xs sm:text-sm text-slate-500">
          No hay productos que coincidan con este filtro o búsqueda.
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered
      .map((item) => {
        const isOut = item.stock <= 0;
        const isLow = item.stock > 0 && item.stock <= 5;
        const badgeClass = isOut
          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border-rose-200 dark:border-rose-800'
          : isLow
          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-200 dark:border-amber-800'
          : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';

        const safeIdAttr = String(item.id || '').replace(/'/g, "\\'");
        const safeNameAttr = String(item.name || '').replace(/'/g, "\\'");

        return `
          <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 py-2.5">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-black text-sm text-slate-900 dark:text-slate-100">${item.name}</span>
                <span class="px-2 py-0.5 rounded-full border text-[11px] font-extrabold ${badgeClass}">
                  ${isOut ? 'Agotado · 0 u.' : `${item.stock} u. en stock`}
                </span>
              </div>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Costo/u.: <strong>Bs. ${item.unitCost.toFixed(2)}</strong> · P. Venta: <strong>Bs. ${item.unitPrice.toFixed(2)}</strong> · Valor stock: <strong>Bs. ${item.costValue.toFixed(2)}</strong>
              </p>
            </div>
            <button
              type="button"
              onclick="goToRestockProduct('${safeIdAttr}', '${safeNameAttr}')"
              class="shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl shadow-xs transition-colors"
            >
              + Reponer lote
            </button>
          </div>
        `;
      })
      .join('');
  };

  window.openStockOverviewModal = function openStockOverviewModal(initialFilter = 'all') {
    ensureStockOverviewModalExists();
    const searchEl = document.getElementById('stockModalSearchInput');
    if (searchEl) searchEl.value = '';
    window.setStockModalFilter(initialFilter);
    document.getElementById('stockOverviewModal')?.classList.remove('hidden');
  };

  window.closeStockOverviewModal = function closeStockOverviewModal() {
    document.getElementById('stockOverviewModal')?.classList.add('hidden');
  };

  // --- FIADOS ACUMULADOS POR ALIAS + ABONOS POR PARTES + LIQUIDACIÓN TOTAL ---
  function getCreditTotal(c) {
    if (c.total !== undefined && c.total !== null && !Number.isNaN(Number(c.total))) {
      return Number(c.total);
    }
    return Number((Number(c.qty || 1) * Number(c.unit_price || c.price || 0)).toFixed(2));
  }

  function getCreditPaidAmount(c) {
    const total = getCreditTotal(c);
    if (c.paid || c.is_paid || c.status === 'paid') return total;
    const paidRaw = Number(c.amount_paid ?? c.paid_amount ?? c.abono ?? 0) || 0;
    return Math.min(total, Math.max(0, Number(paidRaw.toFixed(2))));
  }

  function getCreditRemaining(c) {
    const total = getCreditTotal(c);
    const paid = getCreditPaidAmount(c);
    return Math.max(0, Number((total - paid).toFixed(2)));
  }

  async function patchCreditRow(creditId, bodyPayload) {
    const endpoints = [
      {
        url: `${window.API_BASE_URL}/credits/${encodeURIComponent(creditId)}/abono`,
        method: 'POST',
        body: bodyPayload
      },
      {
        url: `${window.API_BASE_URL}/credits/${encodeURIComponent(creditId)}/pay`,
        method: 'PATCH',
        body: bodyPayload
      },
      {
        url: `${window.API_BASE_URL}/credits/${encodeURIComponent(creditId)}`,
        method: 'PATCH',
        body: bodyPayload
      }
    ];

    for (const ep of endpoints) {
      try {
        const res = await fetch(ep.url, {
          method: ep.method,
          headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify(ep.body)
        });
        if (res.ok) return true;
      } catch (_) {}
    }
    return false;
  }

  function getDebtorsGroupedList() {
    const credits = Array.isArray(window.state?.credits) ? window.state.credits : [];
    const groupsMap = new Map();

    credits.forEach((c) => {
      const rawName = String(c.customer_name || c.customerName || 'Cliente').trim();
      const key = normalizeText(rawName) || 'cliente';
      if (!groupsMap.has(key)) {
        groupsMap.set(key, {
          key,
          displayName: rawName,
          rows: [],
          totalAmount: 0,
          paidAmount: 0,
          remainingAmount: 0
        });
      }
      const g = groupsMap.get(key);
      g.rows.push(c);
      g.totalAmount = Number((g.totalAmount + getCreditTotal(c)).toFixed(2));
      g.paidAmount = Number((g.paidAmount + getCreditPaidAmount(c)).toFixed(2));
      g.remainingAmount = Number((g.remainingAmount + getCreditRemaining(c)).toFixed(2));
    });

    return [...groupsMap.values()].sort((a, b) => {
      if (b.remainingAmount > 0 && a.remainingAmount <= 0) return 1;
      if (a.remainingAmount > 0 && b.remainingAmount <= 0) return -1;
      return b.remainingAmount - a.remainingAmount;
    });
  }

  window.openDebtorsSummaryModal = function openDebtorsSummaryModal() {
    const modal = document.getElementById('debtorsSummaryModal');
    const listEl = document.getElementById('debtorsSummaryList');
    const totalEl = document.getElementById('debtorsModalTotal');
    if (!modal || !listEl) return;

    const groups = getDebtorsGroupedList().filter((g) => g.remainingAmount > 0.001);
    const totalDebt = groups.reduce((acc, g) => acc + g.remainingAmount, 0);

    if (totalEl) {
      totalEl.textContent = `Total acumulado por cobrar: Bs. ${totalDebt.toFixed(2)} (${groups.length} deudor(es))`;
    }

    if (!groups.length) {
      listEl.innerHTML = `
        <div class="rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-4 text-center text-sm font-bold text-emerald-700 dark:text-emerald-300">
          ¡No hay deudas pendientes! Todos los fiados están liquidados.
        </div>
      `;
    } else {
      listEl.innerHTML = groups
        .map((g) => {
          const itemsSummary = g.rows
            .filter((r) => getCreditRemaining(r) > 0.001)
            .map((r) => `${Number(r.qty || 1)}x ${r.product_name || r.productName || 'Soda'}`)
            .join(', ');
          const safeNameAttr = g.displayName.replace(/'/g, "\\'");

          return `
            <div class="flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5">
              <div>
                <p class="font-black text-sm sm:text-base text-slate-900 dark:text-slate-100">👤 ${g.displayName}</p>
                <p class="text-xs text-slate-500 dark:text-slate-400">Llevó: ${itemsSummary || 'Consumo pendiente'}</p>
              </div>
              <div class="flex items-center gap-3">
                <div class="text-right">
                  <p class="font-black text-sm sm:text-base text-amber-600 dark:text-amber-400">Debe: Bs. ${g.remainingAmount.toFixed(2)}</p>
                  <p class="text-[11px] text-slate-500">Abonado: Bs. ${g.paidAmount.toFixed(2)}</p>
                </div>
                <button type="button" onclick="closeDebtorsSummaryModal(); openSellerModule('credits', '${safeNameAttr}');"
                  class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold px-3.5 py-2 rounded-xl shadow-xs">
                  Ir a Fiados →
                </button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    modal.classList.remove('hidden');
  };

  window.closeDebtorsSummaryModal = function closeDebtorsSummaryModal() {
    document.getElementById('debtorsSummaryModal')?.classList.add('hidden');
  };

  window.renderCreditProductSelect = function renderCreditProductSelect() {
    const sel = document.getElementById('creditProductSelect');
    if (!sel) return;
    const products = window.state?.products || [];
    const prev = sel.value;
    sel.innerHTML = products
      .map((p) => {
        const stock = Number(p.stock || 0);
        const price = Number(p.price || 0).toFixed(2);
        return `<option value="${p.id}" ${stock <= 0 ? 'disabled' : ''}>${p.name} — Bs. ${price} (${stock} disp.)</option>`;
      })
      .join('');
    if (prev && products.some((p) => p.id === prev)) {
      sel.value = prev;
    }
  };

  window.saveCreditRecord = async function saveCreditRecord() {
    if (!window.isSellerUnlocked) {
      return notifyCH('sellerRestricted', {}, 'error');
    }

    const nameInput = document.getElementById('creditClientName');
    const productSelect = document.getElementById('creditProductSelect');
    const qtyInput = document.getElementById('creditQtyInput');
    const noteInput = document.getElementById('creditNoteInput');

    const customerName = (nameInput?.value || '').trim();
    const productId = productSelect?.value || '';
    const qty = Math.max(1, parseInt(qtyInput?.value, 10) || 0);
    const note = (noteInput?.value || '').trim();

    if (!customerName) {
      return notifyCH('Escribe el nombre o alias del cliente.', {}, 'warn');
    }
    if (!productId || qty <= 0) {
      return notifyCH('Selecciona una soda y una cantidad válida.', {}, 'warn');
    }

    const prod = (window.state?.products || []).find((p) => p.id === productId);
    if (!prod || Number(prod.stock || 0) < qty) {
      return notifyCH('fiadoInsufficientStock', {}, 'warn');
    }

    const unitPrice = Number(prod.price || 0);
    const total = Number((unitPrice * qty).toFixed(2));

    const res = await fetch(`${window.API_BASE_URL}/credits`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        customer_name: customerName,
        customerName,
        productId,
        product_id: productId,
        qty,
        unit_price: unitPrice,
        total,
        amount_paid: 0,
        note
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return notifyCH(data.error || 'No se pudo registrar el fiado.', {}, 'error');
    }

    if (nameInput) nameInput.value = '';
    if (qtyInput) qtyInput.value = '1';
    if (noteInput) noteInput.value = '';

    notifyCH('fiadoCreated', { name: customerName, qty, productName: prod.name, total }, 'info');
    await window.fetchSellerBootstrap();
  };

  window.payAliasPartial = async function payAliasPartial(aliasKey) {
    if (!window.isSellerUnlocked) {
      return notifyCH('sellerRestricted', {}, 'error');
    }
    const inputEl = document.getElementById(`aliasPartialInput_${aliasKey}`);
    const rawVal = parseFloat(String(inputEl?.value ?? '').replace(',', '.'));
    if (Number.isNaN(rawVal) || rawVal <= 0) {
      return notifyCH('Escribe un monto a abonar mayor a 0.', {}, 'warn');
    }

    const allCredits = Array.isArray(window.state?.credits) ? window.state.credits : [];
    const pendingRows = allCredits.filter(
      (c) => normalizeText(c.customer_name || c.customerName || 'cliente') === aliasKey && getCreditRemaining(c) > 0.001
    );
    if (!pendingRows.length) {
      return notifyCH('Esta cuenta ya no tiene saldo pendiente.', {}, 'info');
    }

    const totalRemaining = pendingRows.reduce((s, c) => s + getCreditRemaining(c), 0);
    let toDistribute = Math.min(totalRemaining, Number(rawVal.toFixed(2)));
    const appliedAmount = toDistribute;

    for (const row of pendingRows) {
      if (toDistribute <= 0.001) break;
      const rowRem = getCreditRemaining(row);
      const payForRow = Math.min(rowRem, Number(toDistribute.toFixed(2)));
      const newPaid = Number((getCreditPaidAmount(row) + payForRow).toFixed(2));
      const rowTotal = getCreditTotal(row);
      const isRowPaid = newPaid >= rowTotal - 0.001;

      const ok = await patchCreditRow(row.id, {
        amount: payForRow,
        amount_paid: newPaid,
        paid: isRowPaid,
        status: isRowPaid ? 'paid' : 'pending'
      });
      if (!ok) {
        return notifyCH('No se pudo registrar el abono en el servidor.', {}, 'error');
      }
      toDistribute = Number((toDistribute - payForRow).toFixed(2));
    }

    const leftover = Math.max(0, Number((totalRemaining - appliedAmount).toFixed(2)));
    notifyCH(
      leftover <= 0.001
        ? `Abono de Bs. ${appliedAmount.toFixed(2)} registrado. ¡Deuda acumulada liquidada!`
        : `Abono de Bs. ${appliedAmount.toFixed(2)} aplicado en caja. Saldo pendiente: Bs. ${leftover.toFixed(2)}.`,
      {},
      'info'
    );
    await window.fetchSellerBootstrap();
  };

  window.settleAliasAllCredits = async function settleAliasAllCredits(aliasKey, displayName) {
    if (!window.isSellerUnlocked) {
      return notifyCH('sellerRestricted', {}, 'error');
    }
    const allCredits = Array.isArray(window.state?.credits) ? window.state.credits : [];
    const pendingRows = allCredits.filter(
      (c) => normalizeText(c.customer_name || c.customerName || 'cliente') === aliasKey && getCreditRemaining(c) > 0.001
    );
    if (!pendingRows.length) return;

    const totalRemaining = pendingRows.reduce((s, c) => s + getCreditRemaining(c), 0);
    const ok = await confirmCH({
      title: `Liquidar deuda de ${displayName}`,
      message: `¿Confirmas el pago completo de toda la deuda acumulada de ${displayName} por Bs. ${totalRemaining.toFixed(2)}?`,
      confirmLabel: 'Sí, liquidar todo',
      cancelLabel: 'Cancelar'
    });
    if (!ok) return;

    for (const row of pendingRows) {
      const rowTotal = getCreditTotal(row);
      const rowRem = getCreditRemaining(row);
      const patched = await patchCreditRow(row.id, {
        amount: rowRem,
        amount_paid: rowTotal,
        paid: true,
        status: 'paid'
      });
      if (!patched) {
        return notifyCH('No se pudo liquidar uno de los registros.', {}, 'error');
      }
    }

    notifyCH(`Deuda total de ${displayName} liquidada (Bs. ${totalRemaining.toFixed(2)}).`, {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.renderCredits = function renderCredits() {
    window.renderCreditProductSelect();
    const listEl = document.getElementById('creditsList');
    if (!listEl) return;

    const searchEl = document.getElementById('creditSearchInput');
    const query = normalizeText(searchEl?.value || '');
    const groups = getDebtorsGroupedList();

    const totalPendingAll = groups.reduce((acc, g) => acc + g.remainingAmount, 0);
    const summaryEl = document.getElementById('creditsPendingSummary');
    if (summaryEl) {
      summaryEl.textContent = `Total por cobrar: Bs. ${totalPendingAll.toFixed(2)}`;
    }

    const filteredGroups = query
      ? groups.filter((g) => {
          const itemsText = g.rows
            .map((r) => `${r.product_name || r.productName || ''} ${r.note || ''}`)
            .join(' ');
          return normalizeText(`${g.displayName} ${itemsText}`).includes(query);
        })
      : groups;

    if (!filteredGroups.length) {
      listEl.innerHTML = `
        <div class="bg-slate-50 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-5 text-center text-sm text-slate-500 dark:text-slate-400">
          No hay fiados registrados para mostrar.
        </div>
      `;
      return;
    }

    listEl.innerHTML = filteredGroups
      .map((g) => {
        const isFullyPaid = g.remainingAmount <= 0.001;
        const safeKeyAttr = g.key.replace(/'/g, "\\'");
        const safeNameAttr = g.displayName.replace(/'/g, "\\'");

        const itemsHtml = g.rows
          .map((r) => {
            const qty = Number(r.qty || 1);
            const prodName = r.product_name || r.productName || 'Soda';
            const rowTot = getCreditTotal(r);
            const rowRem = getCreditRemaining(r);
            const dateStr = typeof window.toIsoDate === 'function' ? window.toIsoDate(r) : '';
            return `
              <li class="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                <span class="font-semibold text-slate-700 dark:text-slate-200">
                  • ${qty}x ${prodName}
                  ${r.note ? `<span class="text-slate-400">(${r.note})</span>` : ''}
                  ${dateStr ? `<span class="text-slate-400">· ${dateStr}</span>` : ''}
                </span>
                <span class="font-bold ${rowRem <= 0.001 ? 'text-emerald-600 line-through' : 'text-slate-800 dark:text-slate-200'}">
                  Bs. ${rowTot.toFixed(2)}
                </span>
              </li>
            `;
          })
          .join('');

        return `
          <div class="bg-slate-50/80 dark:bg-slate-800/70 border-2 ${isFullyPaid ? 'border-emerald-200 dark:border-emerald-900/60' : 'border-indigo-200 dark:border-indigo-900/70'} rounded-2xl p-4 space-y-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div class="flex items-center gap-2">
                  <span class="font-black text-base text-slate-900 dark:text-slate-100">👤 ${g.displayName}</span>
                  <span class="text-[11px] font-extrabold px-2.5 py-0.5 rounded-full ${isFullyPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                    ${g.rows.length} consumo(s) acumulado(s)
                  </span>
                </div>
              </div>
              <div class="text-right">
                <p class="font-black text-base ${isFullyPaid ? 'text-emerald-600' : 'text-amber-600 dark:text-amber-400'}">
                  ${isFullyPaid ? `Pagado · Bs. ${g.totalAmount.toFixed(2)}` : `Deuda acumulada: Bs. ${g.remainingAmount.toFixed(2)}`}
                </p>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  Total consumido: Bs. ${g.totalAmount.toFixed(2)} · Abonado: Bs. ${g.paidAmount.toFixed(2)}
                </p>
              </div>
            </div>

            <div class="bg-white dark:bg-slate-900 rounded-xl p-3 border border-slate-200/80 dark:border-slate-700">
              <p class="text-[11px] font-extrabold uppercase tracking-wide text-slate-400 mb-1">Detalle de lo que llevó:</p>
              <ul>${itemsHtml}</ul>
            </div>

            ${!isFullyPaid ? `
              <div class="flex flex-wrap items-center gap-2 pt-1">
                <input id="aliasPartialInput_${g.key}" type="number" step="0.5" min="0.5" max="${g.remainingAmount.toFixed(2)}"
                  placeholder="Abono Bs. (ej. 5.00)"
                  class="w-40 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold bg-white dark:bg-slate-900" />
                <button type="button" onclick="payAliasPartial('${safeKeyAttr}')"
                  class="bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs sm:text-sm px-4 py-2 rounded-xl">
                  Abonar parte
                </button>
                <button type="button" onclick="settleAliasAllCredits('${safeKeyAttr}', '${safeNameAttr}')"
                  class="ml-auto bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm px-4 py-2 rounded-xl shadow-xs">
                  Liquidar toda la deuda (Bs. ${g.remainingAmount.toFixed(2)})
                </button>
              </div>
            ` : ''}
          </div>
        `;
      })
      .join('');
  };

  // --- BUSCADOR ESCALABLE POR NOMBRE DE PRODUCTO ---
  function syncClearProductButton() {
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    const clearBtn = document.getElementById('clearHistoryProductBtn');
    const hasText = Boolean((inputEl?.value || '').trim());
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !hasText && !selectedHistoryProductId);
    }
  }

  window.renderHistoryProductDropdown = function renderHistoryProductDropdown() {
    const dropdown = document.getElementById('historyProductDropdown');
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    if (!dropdown || !inputEl) return;

    const query = normalizeText(inputEl.value || '');
    const products = Array.isArray(window.state?.products) ? window.state.products : [];

    const matches = query
      ? products.filter((p) =>
          normalizeText(`${p.name || ''} ${p.description || ''}`).includes(query)
        )
      : products;

    const allOptionHtml = `
      <button
        type="button"
        onmousedown="event.preventDefault(); selectHistoryProduct('', '');"
        class="w-full text-left px-3 py-2 text-xs sm:text-sm font-extrabold hover:bg-amber-50 dark:hover:bg-slate-800 flex items-center justify-between ${!selectedHistoryProductId && !query ? 'bg-amber-50/80 dark:bg-slate-800 text-amber-800 dark:text-amber-300' : ''}"
      >
        <span>Todas las sodas</span>
        <span class="text-[11px] text-slate-400">${products.length}</span>
      </button>
    `;

    const itemsHtml = matches.length
      ? matches
          .map((p) => {
            const safeName = String(p.name || '').replace(/'/g, "\\'");
            const safeId = String(p.id || '').replace(/'/g, "\\'");
            const isSelected = selectedHistoryProductId === p.id;
            return `
              <button
                type="button"
                onmousedown="event.preventDefault(); selectHistoryProduct('${safeId}', '${safeName}');"
                class="w-full text-left px-3 py-2 text-xs sm:text-sm font-bold hover:bg-amber-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 ${isSelected ? 'bg-amber-100/70 dark:bg-slate-800 text-amber-900 dark:text-amber-300' : ''}"
              >
                <span class="truncate">${p.name}</span>
                <span class="text-[11px] font-semibold text-slate-400 shrink-0">Stock: ${Number(p.stock || 0)}</span>
              </button>
            `;
          })
          .join('')
      : `
        <div class="px-3 py-3 text-xs text-slate-500 dark:text-slate-400 text-center">
          No se encontró ninguna soda con "${inputEl.value}". Se filtrará por texto escrito.
        </div>
      `;

    dropdown.innerHTML = allOptionHtml + itemsHtml;
  };

  window.openHistoryProductDropdown = function openHistoryProductDropdown() {
    window.renderHistoryProductDropdown();
    document.getElementById('historyProductDropdown')?.classList.remove('hidden');
  };

  window.closeHistoryProductDropdown = function closeHistoryProductDropdown() {
    document.getElementById('historyProductDropdown')?.classList.add('hidden');
  };

  window.selectHistoryProduct = function selectHistoryProduct(productId, productName) {
    selectedHistoryProductId = productId || '';
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    if (inputEl) {
      inputEl.value = productName || '';
    }
    syncClearProductButton();
    window.closeHistoryProductDropdown();
    window.renderHistory();
  };

  window.handleHistoryProductSearchInput = function handleHistoryProductSearchInput() {
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    const typed = (inputEl?.value || '').trim();
    const products = Array.isArray(window.state?.products) ? window.state.products : [];
    const exactMatch = products.find((p) => normalizeText(p.name) === normalizeText(typed));
    selectedHistoryProductId = exactMatch ? exactMatch.id : '';
    syncClearProductButton();
    window.openHistoryProductDropdown();
    window.renderHistory();
  };

  window.clearHistoryProductFilter = function clearHistoryProductFilter() {
    selectedHistoryProductId = '';
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    if (inputEl) inputEl.value = '';
    syncClearProductButton();
    window.renderHistory();
  };

  window.populatePurchaseSodaFilter = function populatePurchaseSodaFilter() {
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    const products = Array.isArray(window.state?.products) ? window.state.products : [];
    if (selectedHistoryProductId) {
      const found = products.find((p) => p.id === selectedHistoryProductId);
      if (!found) {
        selectedHistoryProductId = '';
        if (inputEl) inputEl.value = '';
      } else if (inputEl && !inputEl.value.trim()) {
        inputEl.value = found.name;
      }
    }
    syncClearProductButton();
    window.renderHistoryProductDropdown();
  };

  document.addEventListener('click', (e) => {
    const inputEl = document.getElementById('historyPurchaseSodaFilter');
    const dropdown = document.getElementById('historyProductDropdown');
    if (!inputEl || !dropdown) return;
    if (!inputEl.contains(e.target) && !dropdown.contains(e.target)) {
      window.closeHistoryProductDropdown();
    }
  });

  // --- HISTORIAL CONTABLE Y BALANCE DE CAJA ---
  window.setHistoryViewMode = function setHistoryViewMode(mode) {
    historyViewMode = mode;
    const map = {
      all: 'histTabAll',
      sales: 'histTabSales',
      purchases: 'histTabPurchases'
    };
    Object.entries(map).forEach(([k, id]) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      if (k === mode) {
        btn.className = 'px-3.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs font-extrabold';
      } else {
        btn.className = 'px-3.5 py-1.5 rounded-lg text-slate-600 dark:text-slate-300 font-bold';
      }
    });
    window.renderHistory();
  };

  window.clearHistoryDateFilters = function clearHistoryDateFilters() {
    const fromEl = document.getElementById('historyDateFrom');
    const toEl = document.getElementById('historyDateTo');
    const monthEl = document.getElementById('historyMonthFilter');
    const sodaEl = document.getElementById('historyPurchaseSodaFilter');
    if (fromEl) fromEl.value = '';
    if (toEl) toEl.value = '';
    if (monthEl) monthEl.value = '';
    if (sodaEl) sodaEl.value = '';
    selectedHistoryProductId = '';
    syncClearProductButton();
    window.renderHistory();
  };

  window.populateMonthFilter = function populateMonthFilter() {
    const sel = document.getElementById('historyMonthFilter');
    if (!sel) return;
    const prev = sel.value;
    const months = new Set();
    [...(window.state?.sales || []), ...(window.state?.purchases || [])].forEach((row) => {
      const iso = typeof window.toIsoDate === 'function' ? window.toIsoDate(row) : '';
      if (iso && /^\d{4}-\d{2}/.test(iso)) months.add(iso.slice(0, 7));
    });
    const sorted = [...months].sort().reverse();
    sel.innerHTML =
      `<option value="">Todos los meses</option>` +
      sorted.map((m) => `<option value="${m}">${m}</option>`).join('');
    if (prev && sorted.includes(prev)) sel.value = prev;
  };

  function getPurchaseTotalCost(p) {
    if (p.total_cost !== undefined && p.total_cost !== null) return Number(p.total_cost);
    if (p.totalCost !== undefined && p.totalCost !== null) return Number(p.totalCost);
    return Number((Number(p.unit_cost || 0) * Number(p.qty || 0)).toFixed(2));
  }

  function getRowDateTimeLabel(row) {
    const iso = typeof window.toIsoDate === 'function' ? window.toIsoDate(row) : '';
    const timeRaw = String(row.time_str || '').trim();
    if (timeRaw) return `${iso} ${timeRaw}`.trim();
    if (row.created_at) {
      const d = new Date(row.created_at);
      if (!Number.isNaN(d.getTime())) {
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return `${iso} ${hh}:${mm}`.trim();
      }
    }
    return iso || '—';
  }

  function buildFilteredAccountingData() {
    const dateFrom = document.getElementById('historyDateFrom')?.value || '';
    const dateTo = document.getElementById('historyDateTo')?.value || '';
    const monthVal = document.getElementById('historyMonthFilter')?.value || '';
    const sodaInputEl = document.getElementById('historyPurchaseSodaFilter');
    const sodaQuery = normalizeText(sodaInputEl?.value || '');
    const productsList = Array.isArray(window.state?.products) ? window.state.products : [];

    const matchesDateAndMonth = (row) => {
      const iso = typeof window.toIsoDate === 'function' ? window.toIsoDate(row) : '';
      if (dateFrom && (!iso || iso < dateFrom)) return false;
      if (dateTo && (!iso || iso > dateTo)) return false;
      if (monthVal && (!iso || !iso.startsWith(monthVal))) return false;
      return true;
    };

    const matchesProduct = (rowProductId, rowProductName) => {
      if (selectedHistoryProductId) {
        return rowProductId === selectedHistoryProductId;
      }
      if (!sodaQuery) return true;
      const prodObj = productsList.find((p) => p.id === rowProductId);
      const combinedName = normalizeText(`${rowProductName || ''} ${prodObj?.name || ''}`);
      return combinedName.includes(sodaQuery);
    };

    const rawSalesAll = Array.isArray(window.state?.sales) ? window.state.sales : [];

    const creditCashEntries = rawSalesAll
      .filter((s) => isFiadoPaymentEntry(s) && matchesDateAndMonth(s))
      .sort((a, b) => (window.getComparableTimestamp?.(b) || 0) - (window.getComparableTimestamp?.(a) || 0))
      .map((s) => {
        const rawTitle = String(s.product_name || s.productName || 'Abono fiado').trim();
        const clientLabel = rawTitle.replace(/^abono\s+fiado\s*:?\s*/i, '').trim() || 'Cliente';
        const montoAbonado = Number(s.total || 0);
        return {
          fechaHora: getRowDateTimeLabel(s),
          cliente: clientLabel,
          montoAbonado,
          metodo: window.normalizeSaleMethod ? window.normalizeSaleMethod(s.method) : (s.method || 'Efectivo')
        };
      });

    const sales = rawSalesAll
      .filter((s) => {
        if (isFiadoPaymentEntry(s)) return false;
        if (!matchesDateAndMonth(s)) return false;
        const prodName = s.product_name || s.productName || '';
        return matchesProduct(s.product_id, prodName);
      })
      .sort((a, b) => (window.getComparableTimestamp?.(b) || 0) - (window.getComparableTimestamp?.(a) || 0));

    const purchases = (Array.isArray(window.state?.purchases) ? window.state.purchases : [])
      .filter((p) => {
        if (!matchesDateAndMonth(p)) return false;
        const prodName = p.product_name || p.productName || '';
        return matchesProduct(p.product_id, prodName);
      })
      .sort((a, b) => (window.getComparableTimestamp?.(b) || 0) - (window.getComparableTimestamp?.(a) || 0));

    const salesRows = sales.map((s) => {
      const qty = Number(s.qty || 1);
      const totalVenta = Number(s.total || 0);
      const precioUnitario = qty > 0 ? Number((totalVenta / qty).toFixed(2)) : totalVenta;
      const costoTotal = typeof window.getSaleCost === 'function' ? Number(window.getSaleCost(s)) : 0;
      const ganancia = typeof window.getSaleProfit === 'function'
        ? Number(window.getSaleProfit(s))
        : Number((totalVenta - costoTotal).toFixed(2));
      const prod = productsList.find((p) => p.id === s.product_id);
      const producto = s.product_name || s.productName || prod?.name || 'Soda';
      const metodo = window.normalizeSaleMethod ? window.normalizeSaleMethod(s.method) : (s.method || 'Efectivo');
      return {
        fechaHora: getRowDateTimeLabel(s),
        producto,
        qty,
        precioUnitario,
        totalVenta,
        costoTotal,
        ganancia,
        metodo
      };
    });

    const purchaseRows = purchases.map((p) => {
      const qty = Number(p.qty || 0);
      const totalGastado = getPurchaseTotalCost(p);
      const costoUnitario = qty > 0 ? Number((totalGastado / qty).toFixed(2)) : Number(p.unit_cost || 0);
      const prod = productsList.find((pr) => pr.id === p.product_id);
      const producto = p.product_name || p.productName || prod?.name || 'Soda';
      const nota = p.supplier_note || p.note || '';
      return {
        fechaHora: getRowDateTimeLabel(p),
        producto,
        qty,
        costoUnitario,
        totalGastado,
        nota
      };
    });

    const byProductMap = new Map();
    salesRows.forEach((r) => {
      if (!byProductMap.has(r.producto)) {
        byProductMap.set(r.producto, {
          producto: r.producto,
          vendidas: 0,
          totalVendido: 0,
          costoTotal: 0,
          ganancia: 0
        });
      }
      const item = byProductMap.get(r.producto);
      item.vendidas += r.qty;
      item.totalVendido = Number((item.totalVendido + r.totalVenta).toFixed(2));
      item.costoTotal = Number((item.costoTotal + r.costoTotal).toFixed(2));
      item.ganancia = Number((item.ganancia + r.ganancia).toFixed(2));
    });

    const productSummary = [...byProductMap.values()].sort((a, b) => b.totalVendido - a.totalVendido);

    const totalUnidadesVendidas = salesRows.reduce((sum, r) => sum + r.qty, 0);
    const totalVendido = Number(salesRows.reduce((sum, r) => sum + r.totalVenta, 0).toFixed(2));
    const totalCostoVentas = Number(salesRows.reduce((sum, r) => sum + r.costoTotal, 0).toFixed(2));
    const totalGananciaVentas = Number(salesRows.reduce((sum, r) => sum + r.ganancia, 0).toFixed(2));

    const totalUnidadesCompradas = purchaseRows.reduce((sum, p) => sum + p.qty, 0);
    const totalGastadoCompras = Number(purchaseRows.reduce((sum, p) => sum + p.totalGastado, 0).toFixed(2));

    const totalAbonosFiadoCaja = Number(creditCashEntries.reduce((sum, c) => sum + c.montoAbonado, 0).toFixed(2));

    const totalIngresosCaja = Number((totalVendido + totalAbonosFiadoCaja).toFixed(2));
    const saldoCajaPeriodo = Number((totalIngresosCaja - totalGastadoCompras).toFixed(2));

    const debtorsGroups = getDebtorsGroupedList().filter((g) => g.remainingAmount > 0.001);
    const totalPorCobrarFiados = Number(debtorsGroups.reduce((sum, g) => sum + g.remainingAmount, 0).toFixed(2));
    const cantidadDeudores = debtorsGroups.length;

    const stockBreakdown = getStockBreakdownList();
    const stockUnitsTotal = stockBreakdown.reduce((sum, item) => sum + item.stock, 0);
    const lowStockCount = stockBreakdown.filter((item) => item.stock > 0 && item.stock <= 5).length;
    const outOfStockCount = stockBreakdown.filter((item) => item.stock <= 0).length;
    const valorInventarioCosto = Number(stockBreakdown.reduce((sum, item) => sum + item.costValue, 0).toFixed(2));
    const valorInventarioVenta = Number(stockBreakdown.reduce((sum, item) => sum + item.saleValue, 0).toFixed(2));

    const periodLabelParts = [];
    if (dateFrom || dateTo) {
      periodLabelParts.push(`Fechas: ${dateFrom || 'inicio'} a ${dateTo || 'hoy'}`);
    } else if (monthVal) {
      periodLabelParts.push(`Mes: ${monthVal}`);
    } else {
      periodLabelParts.push('Todo el historial');
    }
    if (selectedHistoryProductId) {
      const pName = productsList.find((p) => p.id === selectedHistoryProductId)?.name || selectedHistoryProductId;
      periodLabelParts.push(`Producto: ${pName}`);
    } else if (sodaQuery) {
      periodLabelParts.push(`Búsqueda: "${sodaInputEl.value.trim()}"`);
    }

    return {
      salesRows,
      purchaseRows,
      creditCashEntries,
      productSummary,
      totalUnidadesVendidas,
      totalVendido,
      totalCostoVentas,
      totalGananciaVentas,
      totalUnidadesCompradas,
      totalGastadoCompras,
      totalAbonosFiadoCaja,
      totalIngresosCaja,
      saldoCajaPeriodo,
      totalPorCobrarFiados,
      cantidadDeudores,
      stockBreakdown,
      stockUnitsTotal,
      lowStockCount,
      outOfStockCount,
      valorInventarioCosto,
      valorInventarioVenta,
      periodLabel: periodLabelParts.join(' · ')
    };
  }

  function buildPrintableReportHtml(data, mode) {
    const ownerName = window.state?.settings?.owner_name || 'Wuu Soda';
    const generatedAt = new Date().toLocaleString('es-BO');
    const showSales = mode === 'all' || mode === 'sales';
    const showPurchases = mode === 'all' || mode === 'purchases';

    const salesTableRows = data.salesRows
      .map(
        (r) => `
        <tr>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;">${r.fechaHora}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:700;">${r.producto}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:center;">${r.qty}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">Bs. ${r.precioUnitario.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">Bs. ${r.totalVenta.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;color:#64748b;">Bs. ${r.costoTotal.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:${r.ganancia >= 0 ? '#059669' : '#dc2626'};">Bs. ${r.ganancia.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;">${r.metodo}</td>
        </tr>
      `
      )
      .join('');

    const productSummaryRows = data.productSummary
      .map(
        (p) => `
        <tr>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:700;">${p.producto}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:center;font-weight:700;">${p.vendidas} u.</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;">Bs. ${p.totalVendido.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:${p.ganancia >= 0 ? '#059669' : '#dc2626'};">Bs. ${p.ganancia.toFixed(2)}</td>
        </tr>
      `
      )
      .join('');

    const purchaseTableRows = data.purchaseRows
      .map(
        (p) => `
        <tr>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;">${p.fechaHora}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;font-weight:700;">${p.producto}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:center;">+${p.qty} u.</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;">Bs. ${p.costoUnitario.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:#dc2626;">-Bs. ${p.totalGastado.toFixed(2)}</td>
          <td style="padding:7px 8px;border-bottom:1px solid #e2e8f0;color:#64748b;">${p.nota || '—'}</td>
        </tr>
      `
      )
      .join('');

    const cashCreditsRows = data.creditCashEntries
      .map(
        (c) => `
        <tr>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${c.fechaHora}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-weight:700;">${c.cliente}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;">${c.metodo}</td>
          <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;color:#4f46e5;">+Bs. ${c.montoAbonado.toFixed(2)}</td>
        </tr>
      `
      )
      .join('');

    const stockSummaryText = data.stockBreakdown
      .map((s) => `${s.name}: ${s.stock} u.`)
      .join(' · ');

    return `
      <div style="font-family: system-ui, -apple-system, sans-serif; color: #0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
          <div>
            <h1 style="margin:0;font-size:20px;font-weight:900;">${ownerName} — Balance y Reporte Contable</h1>
            <p style="margin:3px 0 0;font-size:12px;color:#475569;">${data.periodLabel}</p>
          </div>
          <div style="text-align:right;font-size:11px;color:#64748b;">
            <div>Emitido: ${generatedAt}</div>
          </div>
        </div>

        ${showSales ? `
          <h2 style="margin:14px 0 6px;font-size:14px;font-weight:800;color:#0f172a;">1. Resumen de Ventas por Producto</h2>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px;">
            <thead>
              <tr style="background:#f1f5f9;text-align:left;">
                <th style="padding:7px 8px;border-bottom:2px solid #cbd5e1;">Producto</th>
                <th style="padding:7px 8px;border-bottom:2px solid #cbd5e1;text-align:center;">Unidades Vendidas</th>
                <th style="padding:7px 8px;border-bottom:2px solid #cbd5e1;text-align:right;">Total Vendido</th>
                <th style="padding:7px 8px;border-bottom:2px solid #cbd5e1;text-align:right;">Ganancia</th>
              </tr>
            </thead>
            <tbody>
              ${productSummaryRows || `<tr><td colspan="4" style="padding:10px;text-align:center;color:#64748b;">Sin ventas en el período seleccionado.</td></tr>`}
            </tbody>
            <tfoot>
              <tr style="background:#fef3c7;font-weight:900;border-top:2px solid #f59e0b;">
                <td style="padding:8px;">TOTAL AGRUPADO</td>
                <td style="padding:8px;text-align:center;">${data.totalUnidadesVendidas} u.</td>
                <td style="padding:8px;text-align:right;">Bs. ${data.totalVendido.toFixed(2)}</td>
                <td style="padding:8px;text-align:right;color:#059669;">Bs. ${data.totalGananciaVentas.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>

          <h2 style="margin:14px 0 6px;font-size:14px;font-weight:800;color:#0f172a;">2. Detalle Ordenado de Ventas</h2>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:18px;">
            <thead>
              <tr style="background:#ecfdf5;text-align:left;">
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;">Fecha / Hora</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;">Producto</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;text-align:center;">Cant.</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;text-align:right;">P. Venta</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;text-align:right;">Total Venta</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;text-align:right;">Costo</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;text-align:right;">Ganancia</th>
                <th style="padding:7px 8px;border-bottom:2px solid #a7f3d0;">Pago</th>
              </tr>
            </thead>
            <tbody>
              ${salesTableRows || `<tr><td colspan="8" style="padding:10px;text-align:center;color:#64748b;">Sin ventas registradas en este filtro.</td></tr>`}
            </tbody>
            <tfoot>
              <tr style="background:#d1fae5;font-weight:900;border-top:2px solid #10b981;">
                <td colspan="2" style="padding:8px;">TOTAL VENTAS</td>
                <td style="padding:8px;text-align:center;">${data.totalUnidadesVendidas} u.</td>
                <td style="padding:8px;"></td>
                <td style="padding:8px;text-align:right;">Bs. ${data.totalVendido.toFixed(2)}</td>
                <td style="padding:8px;text-align:right;color:#475569;">Bs. ${data.totalCostoVentas.toFixed(2)}</td>
                <td style="padding:8px;text-align:right;color:#059669;">Bs. ${data.totalGananciaVentas.toFixed(2)}</td>
                <td style="padding:8px;"></td>
              </tr>
            </tfoot>
          </table>
        ` : ''}

        ${showPurchases ? `
          <h2 style="margin:14px 0 6px;font-size:14px;font-weight:800;color:#0f172a;">${showSales ? '3.' : '1.'} Registro Ordenado de Compras / Inversión en Mercadería</h2>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:18px;">
            <thead>
              <tr style="background:#fef2f2;text-align:left;">
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;">Fecha / Hora</th>
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;">Producto</th>
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;text-align:center;">Lote</th>
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;text-align:right;">Costo/u.</th>
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;text-align:right;">Total Gastado</th>
                <th style="padding:7px 8px;border-bottom:2px solid #fecaca;">Nota</th>
              </tr>
            </thead>
            <tbody>
              ${purchaseTableRows || `<tr><td colspan="6" style="padding:10px;text-align:center;color:#64748b;">Sin compras registradas en este filtro.</td></tr>`}
            </tbody>
            <tfoot>
              <tr style="background:#fee2e2;font-weight:900;border-top:2px solid #ef4444;">
                <td colspan="2" style="padding:8px;">TOTAL COMPRAS</td>
                <td style="padding:8px;text-align:center;">+${data.totalUnidadesCompradas} u.</td>
                <td style="padding:8px;"></td>
                <td style="padding:8px;text-align:right;color:#dc2626;">-Bs. ${data.totalGastadoCompras.toFixed(2)}</td>
                <td style="padding:8px;"></td>
              </tr>
            </tfoot>
          </table>
        ` : ''}

        ${data.creditCashEntries.length ? `
          <h2 style="margin:14px 0 6px;font-size:14px;font-weight:800;color:#4338ca;">Caja: Cobros y Abonos de Fiados Recibidos</h2>
          <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px;">
            <thead>
              <tr style="background:#eef2ff;text-align:left;">
                <th style="padding:6px 8px;border-bottom:2px solid #c7d2fe;">Fecha / Hora</th>
                <th style="padding:6px 8px;border-bottom:2px solid #c7d2fe;">Cliente</th>
                <th style="padding:6px 8px;border-bottom:2px solid #c7d2fe;">Medio</th>
                <th style="padding:6px 8px;border-bottom:2px solid #c7d2fe;text-align:right;">Ingreso en Caja</th>
              </tr>
            </thead>
            <tbody>${cashCreditsRows}</tbody>
            <tfoot>
              <tr style="background:#e0e7ff;font-weight:900;border-top:2px solid #6366f1;">
                <td colspan="3" style="padding:8px;">TOTAL ABONOS COBRADOS</td>
                <td style="padding:8px;text-align:right;color:#4338ca;">+Bs. ${data.totalAbonosFiadoCaja.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        ` : ''}

        <div style="margin-top:16px;padding:14px;background:#f8fafc;border:2px solid #0f172a;border-radius:10px;font-size:12px;line-height:1.6;">
          <div style="font-size:14px;font-weight:900;margin-bottom:6px;">BALANCE GENERAL DEL NEGOCIO</div>
          <div><strong>1. Ganancia Real por Ventas:</strong> <span style="color:#059669;font-weight:800;">+Bs. ${data.totalGananciaVentas.toFixed(2)}</span> (Vendido: Bs. ${data.totalVendido.toFixed(2)} − Costo de esas botellas: Bs. ${data.totalCostoVentas.toFixed(2)})</div>
          <div><strong>2. Flujo de Caja del Período:</strong> Ingresos en caja (Bs. ${data.totalIngresosCaja.toFixed(2)}) − Compras de mercadería (Bs. ${data.totalGastadoCompras.toFixed(2)}) = <strong style="color:${data.saldoCajaPeriodo >= 0 ? '#059669' : '#dc2626'};">${data.saldoCajaPeriodo >= 0 ? '+' : ''}Bs. ${data.saldoCajaPeriodo.toFixed(2)}</strong></div>
          <div><strong>3. Te deben (Fiados pendientes de cobro):</strong> <span style="color:#d97706;font-weight:800;">Bs. ${data.totalPorCobrarFiados.toFixed(2)}</span> (${data.cantidadDeudores} cliente(s))</div>
          <div><strong>4. Tienes en mercadería (Stock actual):</strong> <span style="color:#4338ca;font-weight:800;">Bs. ${data.valorInventarioCosto.toFixed(2)}</span> al costo (${data.stockUnitsTotal} botellas · valor de venta: Bs. ${data.valorInventarioVenta.toFixed(2)})</div>
          ${stockSummaryText ? `<div style="margin-top:4px;color:#334155;"><strong>Detalle por producto:</strong> ${stockSummaryText}</div>` : ''}
        </div>
      </div>
    `;
  }

  window.openReportPreviewModal = function openReportPreviewModal() {
    const modal = document.getElementById('reportPreviewModal');
    const content = document.getElementById('reportPreviewContent');
    const subtitle = document.getElementById('reportPreviewSubtitle');
    if (!modal || !content) return;

    const data = buildFilteredAccountingData();
    if (subtitle) subtitle.textContent = data.periodLabel;
    content.innerHTML = buildPrintableReportHtml(data, historyViewMode);

    modal.classList.remove('hidden');
  };

  window.closeReportPreviewModal = function closeReportPreviewModal() {
    document.getElementById('reportPreviewModal')?.classList.add('hidden');
  };

  window.exportReportPdfFromPreview = function exportReportPdfFromPreview() {
    const data = buildFilteredAccountingData();
    const reportHtml = buildPrintableReportHtml(data, historyViewMode);
    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) {
      return notifyCH('Permite las ventanas emergentes para exportar el PDF.', {}, 'warn');
    }

    win.document.open();
    win.document.write(`
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8" />
        <title>Balance Wuu Soda</title>
        <style>
          body { margin: 24px; background: #fff; }
          @media print {
            body { margin: 10px; }
          }
        </style>
      </head>
      <body>
        ${reportHtml}
        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 150);
          };
        </script>
      </body>
      </html>
    `);
    win.document.close();
  };

  window.renderHistory = function renderHistory() {
    window.populatePurchaseSodaFilter();
    const bodyEl = document.getElementById('historyAccountingBody');
    if (!bodyEl) return;

    const data = buildFilteredAccountingData();
    const showSales = historyViewMode === 'all' || historyViewMode === 'sales';
    const showPurchases = historyViewMode === 'all' || historyViewMode === 'purchases';

    const productSummaryHtml = showSales ? `
      <div class="bg-amber-50/70 dark:bg-slate-800/70 border border-amber-200 dark:border-slate-700 rounded-2xl p-4 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm sm:text-base font-black text-amber-900 dark:text-amber-300">🥤 Ventas agrupadas por producto (cuántas se vendieron en las fechas)</h3>
          <span class="text-xs font-bold text-slate-500 dark:text-slate-400">${data.periodLabel}</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs sm:text-sm text-left border-collapse">
            <thead>
              <tr class="border-b-2 border-amber-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                <th class="py-2 pr-3 font-extrabold">Producto</th>
                <th class="py-2 px-3 text-center font-extrabold">Unidades Vendidas</th>
                <th class="py-2 px-3 text-right font-extrabold">Total Vendido</th>
                <th class="py-2 pl-3 text-right font-extrabold">Ganancia</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-amber-100 dark:divide-slate-800">
              ${data.productSummary.length ? data.productSummary.map((p) => `
                <tr>
                  <td class="py-2.5 pr-3 font-extrabold text-slate-900 dark:text-slate-100">${p.producto}</td>
                  <td class="py-2.5 px-3 text-center font-black text-indigo-700 dark:text-indigo-300">${p.vendidas} u.</td>
                  <td class="py-2.5 px-3 text-right font-extrabold text-slate-900 dark:text-slate-100">Bs. ${p.totalVendido.toFixed(2)}</td>
                  <td class="py-2.5 pl-3 text-right font-extrabold ${p.ganancia >= 0 ? 'text-emerald-600' : 'text-rose-600'}">Bs. ${p.ganancia.toFixed(2)}</td>
                </tr>
              `).join('') : `
                <tr><td colspan="4" class="py-4 text-center text-slate-500">No hay ventas en este rango.</td></tr>
              `}
            </tbody>
            <tfoot>
              <tr class="border-t-2 border-amber-300 dark:border-slate-600 bg-amber-100/70 dark:bg-slate-800 font-black">
                <td class="py-2.5 pr-3 text-amber-950 dark:text-amber-200">TOTAL AGRUPADO</td>
                <td class="py-2.5 px-3 text-center text-indigo-800 dark:text-indigo-300">${data.totalUnidadesVendidas} u.</td>
                <td class="py-2.5 px-3 text-right text-slate-950 dark:text-white">Bs. ${data.totalVendido.toFixed(2)}</td>
                <td class="py-2.5 pl-3 text-right text-emerald-700 dark:text-emerald-400">Bs. ${data.totalGananciaVentas.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    ` : '';

    const salesTableHtml = showSales ? `
      <div class="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
        <h3 class="text-sm sm:text-base font-black text-emerald-700 dark:text-emerald-400">🟢 Tabla de Ventas (qué se vendió, a cuánto y cuándo)</h3>
        <div class="overflow-x-auto">
          <table class="w-full text-xs sm:text-sm text-left border-collapse">
            <thead>
              <tr class="border-b-2 border-emerald-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                <th class="py-2 pr-2 font-extrabold">Fecha / Hora</th>
                <th class="py-2 px-2 font-extrabold">Producto</th>
                <th class="py-2 px-2 text-center font-extrabold">Cant.</th>
                <th class="py-2 px-2 text-right font-extrabold">Precio Venta</th>
                <th class="py-2 px-2 text-right font-extrabold">Total</th>
                <th class="py-2 px-2 text-right font-extrabold">Costo</th>
                <th class="py-2 px-2 text-right font-extrabold">Ganancia</th>
                <th class="py-2 pl-2 font-extrabold">Pago</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              ${data.salesRows.length ? data.salesRows.map((r) => `
                <tr>
                  <td class="py-2 pr-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">${r.fechaHora}</td>
                  <td class="py-2 px-2 font-extrabold text-slate-900 dark:text-slate-100">${r.producto}</td>
                  <td class="py-2 px-2 text-center font-bold">${r.qty}</td>
                  <td class="py-2 px-2 text-right">Bs. ${r.precioUnitario.toFixed(2)}</td>
                  <td class="py-2 px-2 text-right font-extrabold text-slate-900 dark:text-slate-100">Bs. ${r.totalVenta.toFixed(2)}</td>
                  <td class="py-2 px-2 text-right text-slate-500">Bs. ${r.costoTotal.toFixed(2)}</td>
                  <td class="py-2 px-2 text-right font-extrabold ${r.ganancia >= 0 ? 'text-emerald-600' : 'text-rose-600'}">Bs. ${r.ganancia.toFixed(2)}</td>
                  <td class="py-2 pl-2 text-xs font-bold">${r.metodo}</td>
                </tr>
              `).join('') : `
                <tr><td colspan="8" class="py-4 text-center text-slate-500">No hay ventas en este rango.</td></tr>
              `}
            </tbody>
            <tfoot>
              <tr class="border-t-2 border-emerald-300 dark:border-slate-700 bg-emerald-50/90 dark:bg-slate-800 font-black">
                <td colspan="2" class="py-2.5 pr-2 text-emerald-900 dark:text-emerald-300">TOTAL VENTAS</td>
                <td class="py-2.5 px-2 text-center">${data.totalUnidadesVendidas} u.</td>
                <td class="py-2.5 px-2"></td>
                <td class="py-2.5 px-2 text-right text-slate-950 dark:text-white">Bs. ${data.totalVendido.toFixed(2)}</td>
                <td class="py-2.5 px-2 text-right text-slate-600 dark:text-slate-300">Bs. ${data.totalCostoVentas.toFixed(2)}</td>
                <td class="py-2.5 px-2 text-right text-emerald-700 dark:text-emerald-400">Bs. ${data.totalGananciaVentas.toFixed(2)}</td>
                <td class="py-2.5 pl-2"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    ` : '';

    const purchasesTableHtml = showPurchases ? `
      <div class="bg-white dark:bg-slate-900 border border-rose-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
        <h3 class="text-sm sm:text-base font-black text-rose-700 dark:text-rose-400">📦 Tabla de Compras / Inversión en Mercadería (qué se compró, cuánto costó y cuándo)</h3>
        <div class="overflow-x-auto">
          <table class="w-full text-xs sm:text-sm text-left border-collapse">
            <thead>
              <tr class="border-b-2 border-rose-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
                <th class="py-2 pr-2 font-extrabold">Fecha / Hora</th>
                <th class="py-2 px-2 font-extrabold">Producto</th>
                <th class="py-2 px-2 text-center font-extrabold">Lote</th>
                <th class="py-2 px-2 text-right font-extrabold">Costo/u.</th>
                <th class="py-2 px-2 text-right font-extrabold">Total Gastado</th>
                <th class="py-2 pl-2 font-extrabold">Nota</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
              ${data.purchaseRows.length ? data.purchaseRows.map((p) => `
                <tr>
                  <td class="py-2 pr-2 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">${p.fechaHora}</td>
                  <td class="py-2 px-2 font-extrabold text-slate-900 dark:text-slate-100">${p.producto}</td>
                  <td class="py-2 px-2 text-center font-bold">+${p.qty} u.</td>
                  <td class="py-2 px-2 text-right">Bs. ${p.costoUnitario.toFixed(2)}</td>
                  <td class="py-2 px-2 text-right font-extrabold text-rose-600 dark:text-rose-400">-Bs. ${p.totalGastado.toFixed(2)}</td>
                  <td class="py-2 pl-2 text-xs text-slate-500">${p.nota || '—'}</td>
                </tr>
              `).join('') : `
                <tr><td colspan="6" class="py-4 text-center text-slate-500">No hay compras en este rango.</td></tr>
              `}
            </tbody>
            <tfoot>
              <tr class="border-t-2 border-rose-300 dark:border-slate-700 bg-rose-50/90 dark:bg-slate-800 font-black">
                <td colspan="2" class="py-2.5 pr-2 text-rose-900 dark:text-rose-300">TOTAL COMPRAS</td>
                <td class="py-2.5 px-2 text-center">+${data.totalUnidadesCompradas} u.</td>
                <td class="py-2.5 px-2"></td>
                <td class="py-2.5 px-2 text-right text-rose-700 dark:text-rose-400">-Bs. ${data.totalGastadoCompras.toFixed(2)}</td>
                <td class="py-2.5 pl-2"></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    ` : '';

    const creditCashBoxHtml = data.creditCashEntries.length ? `
      <div class="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-2xl p-4 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm sm:text-base font-black text-indigo-800 dark:text-indigo-300">💵 Caja / Cobros Parciales de Fiados (dinero que ingresó de deudas)</h3>
          <span class="text-xs sm:text-sm font-black text-indigo-700 dark:text-indigo-300">Total cobrado de fiados: +Bs. ${data.totalAbonosFiadoCaja.toFixed(2)}</span>
        </div>
        <div class="divide-y divide-indigo-100 dark:divide-indigo-900/60">
          ${data.creditCashEntries.map((c) => `
            <div class="py-2 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <div>
                <span class="font-extrabold text-slate-900 dark:text-slate-100">Abono parcial / cobro · ${c.cliente}</span>
                <span class="text-xs text-slate-500 dark:text-slate-400"> (${c.metodo} · ${c.fechaHora})</span>
              </div>
              <span class="font-black text-indigo-700 dark:text-indigo-300">+Bs. ${c.montoAbonado.toFixed(2)} en caja</span>
            </div>
          `).join('')}
        </div>
        <div class="pt-2 border-t-2 border-indigo-200 dark:border-indigo-800 flex items-center justify-between font-black text-xs sm:text-sm text-indigo-900 dark:text-indigo-200">
          <span>TOTAL COBRADO DE FIADOS</span>
          <span>+Bs. ${data.totalAbonosFiadoCaja.toFixed(2)}</span>
        </div>
      </div>
    ` : '';

    const stockBadges = [];
    if (data.outOfStockCount > 0) {
      stockBadges.push(`<span class="text-rose-300 font-extrabold">${data.outOfStockCount} agotado(s)</span>`);
    }
    if (data.lowStockCount > 0) {
      stockBadges.push(`<span class="text-amber-300 font-extrabold">${data.lowStockCount} con stock bajo</span>`);
    }

    const balanceCajaHtml = `
      <div class="bg-slate-900 dark:bg-slate-800 text-white rounded-3xl p-4 sm:p-5 space-y-4 shadow-md">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-700 pb-3">
          <div>
            <h3 class="text-base sm:text-lg font-black text-amber-300">⚖️ Balance de Caja y Estado del Negocio</h3>
            <p class="text-xs text-slate-300">Separa lo que ganaste por ventas, el efectivo que moviste en caja, lo que te deben y lo que tienes en mercadería.</p>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <!-- 1. Ganancia real por ventas -->
          <div class="bg-slate-800/90 dark:bg-slate-900/80 border border-emerald-500/40 rounded-2xl p-4 space-y-1.5">
            <p class="text-[11px] font-extrabold text-emerald-300 uppercase">1. Ganancia en Ventas</p>
            <p class="text-2xl font-black text-emerald-400">+Bs. ${data.totalGananciaVentas.toFixed(2)}</p>
            <p class="text-xs text-slate-300">
              Vendido: <strong>Bs. ${data.totalVendido.toFixed(2)}</strong> · Costo de esas botellas: <strong>Bs. ${data.totalCostoVentas.toFixed(2)}</strong>
            </p>
          </div>

          <!-- 2. Flujo de caja (efectivo que entró vs compras) -->
          <div class="bg-slate-800/90 dark:bg-slate-900/80 border border-sky-500/40 rounded-2xl p-4 space-y-1.5">
            <p class="text-[11px] font-extrabold text-sky-300 uppercase">2. Caja (Entradas − Compras)</p>
            <p class="text-2xl font-black ${data.saldoCajaPeriodo >= 0 ? 'text-sky-400' : 'text-rose-400'}">
              ${data.saldoCajaPeriodo >= 0 ? '+' : ''}Bs. ${data.saldoCajaPeriodo.toFixed(2)}
            </p>
            <p class="text-xs text-slate-300">
              Entró (ventas + fiados): <strong>Bs. ${data.totalIngresosCaja.toFixed(2)}</strong> · Salió en compras: <strong>Bs. ${data.totalGastadoCompras.toFixed(2)}</strong>
            </p>
          </div>

          <!-- 3. Lo que te deben (Fiados pendientes) - CLICKEABLE PARA IR A FIADOS -->
          <div
            onclick="openSellerModule('credits')"
            role="button"
            tabindex="0"
            class="cursor-pointer bg-slate-800/90 dark:bg-slate-900/80 border border-amber-500/50 hover:border-amber-400 rounded-2xl p-4 space-y-1.5 transition-all"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="text-[11px] font-extrabold text-amber-300 uppercase">3. Te Deben (Por Cobrar)</p>
              <button
                type="button"
                onclick="event.stopPropagation(); openSellerModule('credits');"
                class="bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-black px-2.5 py-1 rounded-lg transition-colors"
              >
                Ir a Fiados →
              </button>
            </div>
            <p class="text-2xl font-black text-amber-400">Bs. ${data.totalPorCobrarFiados.toFixed(2)}</p>
            <p class="text-xs text-slate-300">
              ${data.cantidadDeudores} cliente(s) con saldo pendiente · Ya cobrado en caja: <strong>+Bs. ${data.totalAbonosFiadoCaja.toFixed(2)}</strong>
            </p>
          </div>

          <!-- 4. Capital en inventario (Mercadería en stock) - COMPACTO Y ABRE LISTA ESCALABLE -->
          <div
            onclick="openStockOverviewModal('all')"
            role="button"
            tabindex="0"
            class="cursor-pointer bg-slate-800/90 dark:bg-slate-900/80 border border-indigo-500/50 hover:border-indigo-400 rounded-2xl p-4 space-y-1.5 transition-all"
          >
            <div class="flex items-center justify-between gap-2">
              <p class="text-[11px] font-extrabold text-indigo-300 uppercase">4. Tienes en Mercadería (Stock Actual)</p>
              <button
                type="button"
                onclick="event.stopPropagation(); openStockOverviewModal('all');"
                class="bg-indigo-500 hover:bg-indigo-400 text-white text-[11px] font-black px-2.5 py-1 rounded-lg transition-colors"
              >
                Ver lista / Reponer →
              </button>
            </div>
            <p class="text-2xl font-black text-indigo-300">Bs. ${data.valorInventarioCosto.toFixed(2)}</p>
            <p class="text-xs text-slate-300">
              <strong>${data.stockUnitsTotal} u.</strong> en ${data.stockBreakdown.length} producto(s) · Venta est.: <strong>Bs. ${data.valorInventarioVenta.toFixed(2)}</strong>
              ${stockBadges.length ? `<br/>${stockBadges.join(' · ')}` : ''}
            </p>
          </div>
        </div>
      </div>
    `;

    bodyEl.innerHTML = productSummaryHtml + salesTableHtml + purchasesTableHtml + creditCashBoxHtml + balanceCajaHtml;
  };
})();