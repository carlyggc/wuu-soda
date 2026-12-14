(() => {
  if (window.__wuuSellerInventoryLoaded) return;
  window.__wuuSellerInventoryLoaded = true;

  let sellerInventorySearchQuery = '';
  let pendingCsvProducts = [];

  function notifyInv(keyOrText, params = {}, type = 'info') {
    if (typeof window.wuuNotify === 'function') {
      return window.wuuNotify(keyOrText, params, type);
    }
    if (typeof window.showToast === 'function') {
      return window.showToast(keyOrText, params, type);
    }
  }

  function confirmInv(opts) {
    if (typeof window.wuuConfirm === 'function') {
      return window.wuuConfirm(opts);
    }
    return Promise.resolve(window.confirm(opts?.message || '¿Confirmar acción?'));
  }

  (function ensureReponerGoesToInventory() {
    const bannerBtn = document.querySelector('#lowStockBanner button');
    if (bannerBtn) {
      bannerBtn.onclick = (e) => {
        e.preventDefault();
        if (typeof window.openSellerModule === 'function') {
          window.openSellerModule('inventory');
        } else if (typeof window.switchSellerSubtab === 'function') {
          document.getElementById('sellerLauncherGrid')?.classList.add('hidden');
          document.getElementById('sellerActiveBar')?.classList.remove('hidden');
          window.switchSellerSubtab('inventory');
        }
        window.renderSellerInventory();
      };
    }
  })();

  function hideTopInventoryHeaderButtons() {
    const panel = document.getElementById('panelInventory');
    if (!panel) return;
    const firstCard = panel.firstElementChild;
    if (!firstCard || firstCard.id === 'sellerActionBlocksGrid') return;

    firstCard.querySelectorAll('button, label').forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (txt.includes('Registrar Compra') || txt.includes('Nueva Soda') || txt.includes('Importar CSV')) {
        el.classList.add('hidden');
      }
    });
  }

  window.getBottleCostFromLot = function getBottleCostFromLot(lotCost, lotUnits) {
    const totalLot = Math.max(0, Number(lotCost) || 0);
    const units = Math.max(1, parseInt(lotUnits, 10) || 1);
    return Number((totalLot / units).toFixed(2));
  };

  window.getUnitGain = function getUnitGain(sellPrice, bottleCost) {
    return Number((Number(sellPrice || 0) - Number(bottleCost || 0)).toFixed(2));
  };

  function ensurePurchaseModal() {
    let modal = document.getElementById('wuuPurchaseModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'wuuPurchaseModal';
    modal.className = 'fixed inset-0 z-[9998] hidden items-center justify-center bg-slate-950/65 p-4';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <div>
            <h3 class="text-base font-extrabold text-slate-900 dark:text-slate-100">Registrar Compra / Reposición</h3>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">Calcula costo por botella y ganancia por botella del lote.</p>
          </div>
          <button type="button" onclick="closePurchaseModal()"
            class="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs">✕</button>
        </div>

        <div id="wuuPurchaseModalFields" class="space-y-3"></div>

        <div class="flex gap-2 pt-2">
          <button type="button" onclick="closePurchaseModal()"
            class="flex-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 font-bold text-xs py-2.5 rounded-xl">
            Cancelar
          </button>
          <button type="button" onclick="recordSupplierPurchase()"
            class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs py-2.5 rounded-xl">
            Guardar Compra
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    modal.onclick = (ev) => {
      if (ev.target === modal) window.closePurchaseModal();
    };

    return modal;
  }

  function mountPurchaseFieldsIntoModal() {
    const container = document.getElementById('wuuPurchaseModalFields');
    if (!container) return;

    const prodSel = document.getElementById('purchaseProductSelect');
    const qtyInp = document.getElementById('purchaseQtyInput');
    const costInp = document.getElementById('purchaseTotalCostInput');
    const noteInp = document.getElementById('purchaseNoteInput');
    const prevBox = document.getElementById('purchaseCalcPreview');

    if (!prodSel || !qtyInp || !costInp || !noteInp || !prevBox) return;

    container.innerHTML = '';

    const gProd = document.createElement('div');
    gProd.innerHTML = `<label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Soda *</label>`;
    prodSel.className = 'w-full border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-semibold bg-white dark:bg-slate-800 dark:text-slate-100';
    gProd.appendChild(prodSel);

    const rowGrid = document.createElement('div');
    rowGrid.className = 'grid grid-cols-2 gap-2.5';

    const gQty = document.createElement('div');
    gQty.innerHTML = `<label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Unidades del lote *</label>`;
    qtyInp.className = 'w-full border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold bg-white dark:bg-slate-800 dark:text-slate-100';
    gQty.appendChild(qtyInp);

    const gCost = document.createElement('div');
    gCost.innerHTML = `<label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Precio lote completo (Bs.) *</label>`;
    costInp.className = 'w-full border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm font-bold bg-white dark:bg-slate-800 dark:text-slate-100';
    gCost.appendChild(costInp);

    rowGrid.appendChild(gQty);
    rowGrid.appendChild(gCost);

    const gNote = document.createElement('div');
    gNote.innerHTML = `<label class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Nota / Presentación (opcional)</label>`;
    noteInp.className = 'w-full border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:text-slate-100';
    gNote.appendChild(noteInp);

    container.appendChild(gProd);
    container.appendChild(rowGrid);
    container.appendChild(gNote);
    container.appendChild(prevBox);
  }

  window.openPurchaseCardFromBlock = function openPurchaseCardFromBlock() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const box = document.getElementById('purchaseCardBox');
    if (box) box.classList.add('hidden');

    const modal = ensurePurchaseModal();
    mountPurchaseFieldsIntoModal();

    if (typeof window.renderPurchaseProductSelect === 'function') window.renderPurchaseProductSelect();
    if (typeof window.syncPurchaseCalcPreview === 'function') window.syncPurchaseCalcPreview();

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    setTimeout(() => document.getElementById('purchaseQtyInput')?.focus(), 60);
  };

  window.closePurchaseModal = function closePurchaseModal() {
    const modal = document.getElementById('wuuPurchaseModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.triggerCsvImportFromBlock = function triggerCsvImportFromBlock() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const input = document.getElementById('importProductsCsvInput');
    if (input) input.click();
  };

  function ensureRectifyProductModal() {
    let modal = document.getElementById('wuuRectifyProductModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'wuuRectifyProductModal';
    modal.className = 'fixed inset-0 z-[9997] hidden items-center justify-center bg-slate-950/65 p-4 overflow-y-auto';
    modal.innerHTML = `
      <div id="wuuRectifyProductModalBody" class="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 my-auto"></div>
    `;
    document.body.appendChild(modal);
    return modal;
  }

  window.closeRectifyProductModal = function closeRectifyProductModal() {
    const modal = document.getElementById('wuuRectifyProductModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.openRectifyProductModal = function openRectifyProductModal(id) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const prod = (window.state?.products || []).find(p => p.id === id);
    if (!prod) return;

    const modal = ensureRectifyProductModal();
    const body = document.getElementById('wuuRectifyProductModalBody');
    const limit = Number(window.state?.settings?.low_stock_limit) || 5;
    const isLow = Number(prod.stock) <= limit;
    const sellPrice = Number(prod.price || 0);
    const bottleCost = Number(prod.cost_price || 0);
    const unitGain = window.getUnitGain(sellPrice, bottleCost);
    const defaultPackUnits = 24;
    const defaultPackCost = Number((bottleCost * defaultPackUnits).toFixed(2));

    body.innerHTML = `
      <div class="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div>
          <span class="inline-block text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 mb-1">
            Rectificar soda existente
          </span>
          <h3 class="text-base font-extrabold text-slate-900 dark:text-slate-100">${prod.icon || '🥤'} ${prod.name}</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400">
            Stock actual: <strong class="${isLow ? 'text-amber-600' : 'text-emerald-600'}">${prod.stock} u.</strong> · Costo/botella: <strong>Bs. ${bottleCost.toFixed(2)}</strong>
          </p>
        </div>
        <div class="flex items-center gap-2">
          <span id="rectifyHeaderGainBadge" class="text-xs font-extrabold ${unitGain >= 0 ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'} px-2.5 py-1 rounded-full">
            Gana: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.
          </span>
          <button type="button" onclick="closeRectifyProductModal()" class="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 font-bold text-sm px-1.5">✕</button>
        </div>
      </div>

      <div class="space-y-1.5">
        <label class="block text-xs font-bold text-slate-700 dark:text-slate-300">1. Precio de venta al cliente (Bs.)</label>
        <div class="flex gap-2">
          <input id="priceInput_${prod.id}" type="number" step="0.5" value="${sellPrice.toFixed(2)}"
            oninput="updateProductRefCalc('${prod.id}')"
            class="w-full border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-sm font-extrabold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
          <button type="button" onclick="updateProductPrice('${prod.id}')" class="bg-slate-900 dark:bg-rose-600 text-white text-xs font-bold px-4 rounded-xl shrink-0">
            Guardar
          </button>
        </div>
      </div>

      <div class="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="font-bold text-slate-700 dark:text-slate-300">2. Costo por botella según lote del proveedor</span>
          <span id="refCalcPreview_${prod.id}" class="font-bold text-slate-700 dark:text-slate-200 truncate">Costo/botella: Bs. ${bottleCost.toFixed(2)} · Gana: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.</span>
        </div>
        <div class="flex items-center gap-2">
          <input id="refPackCostInput_${prod.id}" type="number" step="0.1" min="0" value="${defaultPackCost.toFixed(2)}"
            oninput="updateProductRefCalc('${prod.id}')" placeholder="Precio lote Bs."
            class="w-28 border border-slate-300 dark:border-slate-600 rounded-xl px-2.5 py-2 text-xs font-extrabold bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400" />
          <span class="text-xs font-bold text-slate-500">÷</span>
          <input id="refPackUnitsInput_${prod.id}" type="number" step="1" min="1" value="${defaultPackUnits}"
            oninput="updateProductRefCalc('${prod.id}')" placeholder="Botellas"
            class="w-24 border border-slate-300 dark:border-slate-600 rounded-xl px-2.5 py-2 text-xs font-extrabold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
          <button type="button" onclick="applyProductReferenceCost('${prod.id}')" class="ml-auto bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl shrink-0">
            Aplicar
          </button>
        </div>
        <p class="text-[11px] text-slate-500 dark:text-slate-400">
          Ingresa el <strong>precio del lote completo</strong> del proveedor (ej. <code>31.20</code>) y las <strong>botellas del lote</strong> (ej. <code>24</code>) para obtener el costo y ganancia por botella.
        </p>
      </div>

      <div class="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
        <label class="block text-xs font-bold text-slate-700 dark:text-slate-300">3. Ajustar o reemplazar stock</label>
        <div class="flex gap-2">
          <input id="rectifyStockInput_${prod.id}" type="text" inputmode="text"
            onkeydown="if(event.key==='Enter') rectifySingleProductStock('${prod.id}')"
            placeholder="Ej. +3, -1 o 20"
            class="w-full border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
          <button type="button" onclick="rectifySingleProductStock('${prod.id}')" class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 rounded-xl shrink-0">
            Aplicar
          </button>
        </div>
        <div class="rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-2 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
          • Con <strong>+</strong> o <strong>-</strong> (<code>+3</code>, <code>-1</code>): <strong>suma o resta</strong> a las ${prod.stock} u. actuales.<br>
          • Sin signo (<code>20</code>): <strong>reemplaza</strong> las ${prod.stock} u. por 20 (pedirá confirmación).
        </div>
      </div>

      <div class="flex justify-end pt-1">
        <button type="button" onclick="closeRectifyProductModal()" class="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200">
          Cerrar
        </button>
      </div>
    `;

    modal.onclick = (ev) => {
      if (ev.target === modal) window.closeRectifyProductModal();
    };

    window.updateProductRefCalc(prod.id);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  function ensureActionBlocksAndSearch(listEl) {
    if (!listEl || !listEl.parentElement) return;
    const parent = listEl.parentElement;

    hideTopInventoryHeaderButtons();

    let blocksWrap = document.getElementById('sellerActionBlocksGrid');
    if (!blocksWrap) {
      blocksWrap = document.createElement('div');
      blocksWrap.id = 'sellerActionBlocksGrid';
      blocksWrap.className = 'mb-4 grid grid-cols-1 sm:grid-cols-3 gap-3';
      blocksWrap.innerHTML = `
        <button type="button" onclick="openPurchaseCardFromBlock()"
          class="group text-left rounded-2xl border border-indigo-200 dark:border-indigo-900/70 bg-white dark:bg-slate-900 hover:border-indigo-500 p-3.5 shadow-sm transition">
          <div class="flex items-center justify-between">
            <span class="text-lg">📦</span>
            <span class="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400">Entrar →</span>
          </div>
          <p class="mt-1.5 text-xs font-extrabold text-slate-900 dark:text-slate-100">+ Registrar Compra</p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400">Suma lote y calcula costo y ganancia/u.</p>
        </button>

        <button type="button" onclick="openAddProductModal()"
          class="group text-left rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 hover:border-rose-500 p-3.5 shadow-sm transition">
          <div class="flex items-center justify-between">
            <span class="text-lg">🥤</span>
            <span class="text-[10px] font-extrabold text-rose-600 dark:text-rose-400">Entrar →</span>
          </div>
          <p class="mt-1.5 text-xs font-extrabold text-slate-900 dark:text-slate-100">+ Nueva Soda</p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400">Crea una soda nueva desde cero.</p>
        </button>

        <button type="button" onclick="triggerCsvImportFromBlock()"
          class="group text-left rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-500 p-3.5 shadow-sm transition">
          <div class="flex items-center justify-between">
            <span class="text-lg">📄</span>
            <span class="text-[10px] font-extrabold text-slate-600 dark:text-slate-300">Entrar →</span>
          </div>
          <p class="mt-1.5 text-xs font-extrabold text-slate-900 dark:text-slate-100">Importar CSV</p>
          <p class="text-[11px] text-slate-500 dark:text-slate-400">Carga varios productos desde archivo.</p>
        </button>
      `;
      parent.insertBefore(blocksWrap, listEl);
    }

    let searchBar = document.getElementById('sellerInventorySearchBar');
    if (!searchBar) {
      searchBar = document.createElement('div');
      searchBar.id = 'sellerInventorySearchBar';
      searchBar.className = 'mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5';
      searchBar.innerHTML = `
        <div class="relative flex-1">
          <input id="sellerInventorySearchInput" type="text" autocomplete="off"
            oninput="handleInventorySearchInput(this.value)"
            placeholder="Buscar soda ya registrada mientras escribes (ej. cola, limón, clásica)..."
            class="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-1.5 pr-8 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
          <button id="clearInventorySearchBtn" type="button" onclick="clearInventorySearch()"
            class="hidden absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 text-xs font-extrabold px-1"
            title="Limpiar búsqueda">✕</button>
        </div>
        <span id="sellerInventoryMatchCount" class="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0"></span>
      `;
      parent.insertBefore(searchBar, listEl);
    }
  }

  window.handleInventorySearchInput = function handleInventorySearchInput(val) {
    sellerInventorySearchQuery = String(val || '');
    const clearBtn = document.getElementById('clearInventorySearchBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !sellerInventorySearchQuery.trim());
    window.renderSellerInventory();
  };

  window.clearInventorySearch = function clearInventorySearch() {
    sellerInventorySearchQuery = '';
    const inp = document.getElementById('sellerInventorySearchInput');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    const clearBtn = document.getElementById('clearInventorySearchBtn');
    if (clearBtn) clearBtn.classList.add('hidden');
    window.renderSellerInventory();
  };

  function normalizeSearchText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  window.rectifySingleProductStock = async function rectifySingleProductStock(id) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const prod = (window.state?.products || []).find(p => p.id === id);
    if (!prod) return;

    const currentStock = Math.max(0, Number(prod.stock || 0));
    const raw = (document.getElementById(`rectifyStockInput_${id}`)?.value || '').trim();
    if (!raw) {
      return notifyInv('Escribe +3 o -1 para sumar/restar, o un número como 20 para reemplazar el stock.', {}, 'warn');
    }

    const isDelta = raw.startsWith('+') || raw.startsWith('-');
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      return notifyInv('Ingresa un número válido (ej. +3, -1 o 20).', {}, 'warn');
    }

    let nextStock;
    if (isDelta) {
      nextStock = Math.max(0, currentStock + parsed);
    } else {
      if (parsed < 0) return notifyInv('El stock no puede ser negativo.', {}, 'warn');
      nextStock = parsed;
      const ok = await confirmInv({
        title: 'Reemplazar stock actual',
        message:
          `Vas a cambiar el stock de "${prod.name}" de ${currentStock} u. a ${nextStock} u.\n` +
          `Este valor NO se suma al stock actual: lo reemplaza por completo.`,
        confirmLabel: `Sí, fijar en ${nextStock} u.`,
        cancelLabel: 'Cancelar',
        danger: true
      });
      if (!ok) return;
    }

    await window.patchProduct(id, { stock: nextStock });
    const inputEl = document.getElementById(`rectifyStockInput_${id}`);
    if (inputEl) inputEl.value = '';
    notifyInv(
      isDelta
        ? `${prod.name}: se aplicó ${parsed >= 0 ? `+${parsed}` : parsed} u. Ahora hay ${nextStock} u.`
        : `${prod.name}: stock reemplazado. Ahora hay ${nextStock} u.`,
      {},
      'info'
    );
  };

  window.updateProductRefCalc = function updateProductRefCalc(id) {
    const prod = (window.state?.products || []).find(p => p.id === id);
    if (!prod) return;

    const sellInputVal = parseFloat(document.getElementById(`priceInput_${id}`)?.value);
    const sellPrice = !Number.isNaN(sellInputVal) && sellInputVal >= 0 ? sellInputVal : Number(prod.price || 0);

    const packCost = Math.max(0, parseFloat(document.getElementById(`refPackCostInput_${id}`)?.value) || 0);
    const packUnits = Math.max(1, parseInt(document.getElementById(`refPackUnitsInput_${id}`)?.value, 10) || 1);
    const bottleCost = window.getBottleCostFromLot(packCost, packUnits);
    const unitGain = window.getUnitGain(sellPrice, bottleCost);

    const previewEl = document.getElementById(`refCalcPreview_${id}`);
    if (previewEl) {
      previewEl.className = 'text-[11px] font-bold rounded-lg px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 truncate';
      previewEl.textContent = `Costo/botella: Bs. ${bottleCost.toFixed(2)} · Gana: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.`;
    }

    const badgeEl = document.getElementById('rectifyHeaderGainBadge');
    if (badgeEl) {
      badgeEl.className = `text-xs font-extrabold ${unitGain >= 0 ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'} px-2.5 py-1 rounded-full`;
      badgeEl.textContent = `Gana: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.`;
    }
  };

  window.applyProductReferenceCost = async function applyProductReferenceCost(id) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const prod = (window.state?.products || []).find(p => p.id === id);
    if (!prod) return;

    const packCost = parseFloat(document.getElementById(`refPackCostInput_${id}`)?.value);
    const packUnits = parseInt(document.getElementById(`refPackUnitsInput_${id}`)?.value, 10);

    if (Number.isNaN(packCost) || packCost < 0) {
      return notifyInv('Escribe el precio del lote completo del proveedor (ej. 31.20).', {}, 'warn');
    }
    if (Number.isNaN(packUnits) || packUnits <= 0) {
      return notifyInv('Escribe cuántas botellas trae el lote (ej. 24, 12 o 8).', {}, 'warn');
    }

    const bottleCost = window.getBottleCostFromLot(packCost, packUnits);
    const sellPrice = Number(prod.price || 0);
    const unitGain = window.getUnitGain(sellPrice, bottleCost);

    if (bottleCost > sellPrice && sellPrice > 0) {
      const ok = await confirmInv({
        title: 'Costo por botella mayor al precio de venta',
        message:
          `Lote de Bs. ${packCost.toFixed(2)} ÷ ${packUnits} botellas = Bs. ${bottleCost.toFixed(2)} por botella ` +
          `(ganancia por unidad: Bs. ${unitGain.toFixed(2)} vs. venta Bs. ${sellPrice.toFixed(2)}).\n` +
          `¿Deseas guardar este costo por botella?`,
        confirmLabel: 'Guardar costo',
        cancelLabel: 'Revisar',
        danger: true
      });
      if (!ok) return;
    }

    const res = await fetch(`${window.API_BASE_URL}/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ cost_price: bottleCost })
    });
    if (!res.ok) return notifyInv('dbUpdateError', {}, 'error');
    notifyInv(`${prod.name}: costo Bs. ${bottleCost.toFixed(2)}/u. · Gana ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.`, {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.resetAllStockToZero = async function resetAllStockToZero() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const ok = await confirmInv({
      title: 'Poner todo el stock en 0',
      message: 'Todas las sodas quedarán con 0 unidades disponibles hasta que registres compras o ajustes.',
      confirmLabel: 'Sí, poner todo en 0',
      cancelLabel: 'Cancelar',
      danger: true
    });
    if (!ok) return;

    for (const p of (window.state?.products || [])) {
      const res = await fetch(`${window.API_BASE_URL}/products/${encodeURIComponent(p.id)}`, {
        method: 'PATCH',
        headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ stock: 0 })
      });
      if (!res.ok) return notifyInv('dbUpdateError', {}, 'error');
    }
    notifyInv('stockZeroAll', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.renderPurchaseProductSelect = function renderPurchaseProductSelect() {
    const sel = document.getElementById('purchaseProductSelect');
    if (!sel) return;
    const products = window.state?.products || [];
    const prev = sel.value;
    sel.innerHTML = products.map(p =>
      `<option value="${p.id}">${p.name} (Venta: Bs. ${Number(p.price || 0).toFixed(2)})</option>`
    ).join('');
    if (prev && products.some(p => p.id === prev)) sel.value = prev;
  };

  window.syncPurchaseCalcPreview = function syncPurchaseCalcPreview() {
    const sel = document.getElementById('purchaseProductSelect');
    const qty = Math.max(1, parseInt(document.getElementById('purchaseQtyInput')?.value, 10) || 1);
    const totalLotCost = Math.max(0, parseFloat(document.getElementById('purchaseTotalCostInput')?.value) || 0);
    const prod = (window.state?.products || []).find(p => p.id === sel?.value);
    const sellPrice = prod ? Number(prod.price || 0) : 0;
    const bottleCost = window.getBottleCostFromLot(totalLotCost, qty);
    const unitGain = window.getUnitGain(sellPrice, bottleCost);

    const boxEl = document.getElementById('purchaseCalcPreview');
    if (boxEl) {
      const isNegative = unitGain < 0;
      boxEl.className = isNegative
        ? 'text-xs font-extrabold rounded-xl p-3 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
        : 'text-xs font-extrabold rounded-xl p-3 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-950 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800';
      boxEl.textContent =
        `Costo/botella: Bs. ${bottleCost.toFixed(2)} · Gana por unidad: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.`;
    }
  };

  window.recordSupplierPurchase = async function recordSupplierPurchase() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const productId = document.getElementById('purchaseProductSelect').value;
    const qty = parseInt(document.getElementById('purchaseQtyInput').value, 10) || 0;
    const totalCost = parseFloat(document.getElementById('purchaseTotalCostInput').value);
    const supplierNote = document.getElementById('purchaseNoteInput').value.trim();

    if (!productId || qty <= 0) return notifyInv('purchaseMissingQty', {}, 'warn');
    if (Number.isNaN(totalCost) || totalCost < 0) return notifyInv('purchaseMissingCost', {}, 'warn');

    const prod = (window.state?.products || []).find(p => p.id === productId);
    const sellPrice = prod ? Number(prod.price || 0) : 0;
    const bottleCost = window.getBottleCostFromLot(totalCost, qty);
    const unitGain = window.getUnitGain(sellPrice, bottleCost);

    const res = await fetch(`${window.API_BASE_URL}/purchases`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ productId, qty, totalCost, supplierNote })
    });
    const data = await res.json();
    if (!res.ok) return notifyInv(data.error || 'purchaseError', {}, 'error');

    document.getElementById('purchaseTotalCostInput').value = '';
    document.getElementById('purchaseNoteInput').value = '';
    window.closePurchaseModal();
    notifyInv('purchaseSaved', { qty, bottleCost, unitGain }, 'info');
    await window.fetchSellerBootstrap();
  };

  window.checkLowStockAlerts = function checkLowStockAlerts() {
    if (!window.isSellerUnlocked) return;
    const limit = Number(window.state?.settings?.low_stock_limit) || 5;
    const lowItems = (window.state?.products || []).filter(p => Number(p.stock) <= limit);
    const banner = document.getElementById('lowStockBanner');
    const badge = document.getElementById('sellerLowBadge');
    if (!banner || !badge) return;
    if (lowItems.length > 0) {
      banner.classList.remove('hidden');
      badge.classList.remove('hidden');
      badge.textContent = `Stock bajo: ${lowItems.length}`;
      document.getElementById('lowStockText').textContent =
        `Stock bajo: ${lowItems.map(i => `${i.name} (${i.stock} u.)`).join(', ')}`;
    } else {
      banner.classList.add('hidden');
      badge.classList.add('hidden');
    }
  };

  window.renderSellerInventory = function renderSellerInventory() {
    const listEl = document.getElementById('sellerInventoryList');
    if (!listEl) return;

    ensureActionBlocksAndSearch(listEl);

    const allProducts = window.state?.products || [];
    const queryNorm = normalizeSearchText(sellerInventorySearchQuery);
    const filteredProducts = queryNorm
      ? allProducts.filter(p =>
          normalizeSearchText(`${p.name || ''} ${p.description || ''}`).includes(queryNorm)
        )
      : allProducts;

    const countEl = document.getElementById('sellerInventoryMatchCount');
    if (countEl) {
      countEl.textContent = queryNorm
        ? `${filteredProducts.length} de ${allProducts.length} coincidencia(s)`
        : `${allProducts.length} soda(s) registradas`;
    }

    const limit = Number(window.state?.settings?.low_stock_limit) || 5;
    listEl.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';

    if (!filteredProducts.length) {
      listEl.className = 'w-full';
      listEl.innerHTML = `
        <div class="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-6 text-center space-y-2">
          <p class="text-xs font-bold text-slate-600 dark:text-slate-300">No se encontraron sodas con "${sellerInventorySearchQuery}".</p>
          <button type="button" onclick="clearInventorySearch()" class="text-xs font-extrabold text-indigo-600 dark:text-indigo-400 hover:underline">
            Mostrar todas las sodas
          </button>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filteredProducts.map(p => {
      const isLow = Number(p.stock) <= limit;
      const sellPrice = Number(p.price || 0);
      const bottleCost = Number(p.cost_price || 0);
      const unitGain = window.getUnitGain(sellPrice, bottleCost);
      const descTag = p.description ? ` · ${p.description}` : '';

      return `
        <div class="bg-white dark:bg-slate-900 border ${isLow ? 'border-amber-400' : 'border-slate-200 dark:border-slate-800'} rounded-2xl p-3.5 shadow-sm flex flex-col justify-between gap-3">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <h3 class="font-extrabold text-sm text-slate-900 dark:text-slate-100 truncate">${p.icon || '🥤'} ${p.name}</h3>
              <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Venta: <strong>Bs. ${sellPrice.toFixed(2)}</strong> · Costo/botella: <strong>Bs. ${bottleCost.toFixed(2)}</strong>${descTag}
              </p>
            </div>
            ${allProducts.length > 1
              ? `<button type="button" onclick="deleteProduct('${p.id}')" title="Eliminar soda" class="text-xs text-slate-400 hover:text-rose-600 font-bold px-1">✕</button>`
              : ''}
          </div>

          <div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-extrabold ${isLow ? 'text-amber-600' : 'text-emerald-600'}">${p.stock} u.</span>
              <span class="text-[10px] font-extrabold ${unitGain >= 0 ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'} px-2 py-0.5 rounded-full">
                Gana: ${unitGain >= 0 ? '+' : ''}Bs. ${unitGain.toFixed(2)}/u.
              </span>
            </div>
            <button type="button" onclick="openRectifyProductModal('${p.id}')"
              class="bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold px-3 py-1.5 rounded-xl shrink-0">
              Rectificar →
            </button>
          </div>
        </div>
      `;
    }).join('');
  };

  function parseProductsCsvText(csvText) {
    const lines = csvText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length < 2) return [];

    const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const headers = lines[0].split(delimiter).map((h) =>
      h
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '_')
    );

    return lines
      .slice(1)
      .map((line) => {
        const cols = line.split(delimiter).map((c) => c.trim().replace(/^"|"$/g, ''));
        const row = {};
        headers.forEach((h, i) => {
          row[h] = cols[i] ?? '';
        });

        const name = String(row.nombre || row.producto || row.name || '').trim();
        const description = String(row.descripcion || row.description || '').trim();
        const stock = Math.max(0, parseInt(row.unidades || row.stock || row.cantidad || '0', 10) || 0);
        const boughtUnitsRaw =
          parseInt(row.unidades_compradas || row.compradas || row.unidades_lote || '0', 10) || 0;
        const boughtUnits = boughtUnitsRaw > 0 ? boughtUnitsRaw : stock;
        const totalPrice =
          Number(String(row.precio_total || row.total || '0').replace(',', '.')) || 0;

        const unitCost =
          boughtUnits > 0 && totalPrice > 0
            ? window.getBottleCostFromLot(totalPrice, boughtUnits)
            : 0;

        const rawPrice = Number(
          String(row.precio_unidad || row.precio || row.price || '0').replace(',', '.')
        );
        const hasExplicitPrice = !Number.isNaN(rawPrice) && rawPrice > 0;

        return {
          name,
          description,
          stock,
          price: hasExplicitPrice ? rawPrice : null,
          unit_cost: unitCost,
          bought_units: boughtUnits,
          total_price: totalPrice,
          icon: '🥤'
        };
      })
      .filter((item) => item.name.length > 0);
  }

  window.openCsvPreviewModal = function openCsvPreviewModal(products) {
    pendingCsvProducts = products;
    const modal = document.getElementById('csvPreviewModal');
    const tbody = document.getElementById('csvPreviewTableBody');
    const summary = document.getElementById('csvPreviewSummary');
    if (!modal || !tbody) return;

    if (summary) {
      summary.textContent = `${products.length} producto(s) listos.`;
    }

    tbody.innerHTML = products
      .map(
        (p) => `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50">
          <td class="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">${p.icon || '🥤'} ${p.name}</td>
          <td class="py-2.5 px-3 text-slate-600 dark:text-slate-400">${p.description || '—'}</td>
          <td class="py-2.5 px-3 text-right font-semibold">${p.stock} u.</td>
          <td class="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">${p.bought_units} u.</td>
          <td class="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300">Bs. ${Number(p.total_price || 0).toFixed(2)}</td>
          <td class="py-2.5 px-3 text-right font-extrabold text-amber-600 dark:text-amber-400">Bs. ${Number(p.unit_cost || 0).toFixed(2)}</td>
        </tr>
      `
      )
      .join('');

    modal.classList.remove('hidden');
  };

  window.closeCsvPreviewModal = function closeCsvPreviewModal() {
    pendingCsvProducts = [];
    const modal = document.getElementById('csvPreviewModal');
    if (modal) modal.classList.add('hidden');
  };

  window.handleProductsCsvUpload = async function handleProductsCsvUpload(event) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const file = event.target?.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const products = parseProductsCsvText(text);

      if (products.length === 0) {
        notifyInv('csvInvalid', {}, 'warn');
        return;
      }

      window.openCsvPreviewModal(products);
    } catch (err) {
      console.error('Error leyendo CSV:', err);
      notifyInv('csvReadError', {}, 'error');
    } finally {
      event.target.value = '';
    }
  };

  window.confirmProductsCsvImport = async function confirmProductsCsvImport() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    if (!pendingCsvProducts.length) return notifyInv('csvEmptyImport', {}, 'warn');

    try {
      const res = await fetch(`${window.API_BASE_URL}/products/import-csv`, {
        method: 'POST',
        headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ products: pendingCsvProducts })
      });
      const data = await res.json();
      if (!res.ok) {
        return notifyInv(data.error || 'No se pudo importar el CSV.', {}, 'error');
      }

      window.closeCsvPreviewModal();
      notifyInv('csvImported', { inserted: data.inserted, updated: data.updated }, 'info');
      await window.fetchSellerBootstrap();
    } catch (err) {
      console.error('Error importando CSV:', err);
      notifyInv('serverError', {}, 'error');
    }
  };

  window.renderManualSalesForm = function renderManualSalesForm() {
    const el = document.getElementById('manualSalesForm');
    if (!el) return;
    el.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3';
    el.innerHTML = (window.state?.products || []).map(p => `
      <div class="flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
        <div class="min-w-0">
          <p class="font-extrabold text-sm text-slate-900 dark:text-slate-100 truncate">${p.icon || '🥤'} ${p.name}</p>
          <p class="text-xs text-slate-500 dark:text-slate-400">Bs. ${Number(p.price || 0).toFixed(2)} · Stock: <strong>${p.stock}</strong></p>
        </div>
        <input type="number" min="0" max="${p.stock}" value="0" data-product-id="${p.id}" oninput="updateManualPreview()" class="manual-qty-input w-20 border border-slate-300 dark:border-slate-600 rounded-xl px-2 py-1.5 text-center font-extrabold text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shrink-0" />
      </div>
    `).join('');
    window.updateManualPreview();
  };

  window.updateManualPreview = function updateManualPreview() {
    let total = 0;
    document.querySelectorAll('.manual-qty-input').forEach(inp => {
      const qty = Math.max(0, parseInt(inp.value, 10) || 0);
      const prod = (window.state?.products || []).find(p => p.id === inp.dataset.productId);
      if (prod) total += qty * Number(prod.price || 0);
    });
    const totalEl = document.getElementById('manualPreviewTotal');
    if (totalEl) totalEl.textContent = `Bs. ${total.toFixed(2)}`;
  };

  window.saveManualSales = async function saveManualSales() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const items = [];
    document.querySelectorAll('.manual-qty-input').forEach(inp => {
      const qty = Math.max(0, parseInt(inp.value, 10) || 0);
      if (qty > 0) items.push({ productId: inp.dataset.productId, qty });
    });
    if (!items.length) return notifyInv('manualSalesEmpty', {}, 'warn');

    const res = await fetch(`${window.API_BASE_URL}/sales/manual`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ items })
    });
    const data = await res.json();
    if (!res.ok) return notifyInv(data.error || 'serverError', {}, 'error');
    notifyInv('manualSalesSaved', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  function processQrFileToDataUrl(file, callback) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const maxWork = 1400;
        let w = img.width, h = img.height;
        if (w > maxWork || h > maxWork) {
          if (w > h) { h = Math.round(h * maxWork / w); w = maxWork; }
          else { w = Math.round(w * maxWork / h); h = maxWork; }
        }

        const srcCanvas = document.createElement('canvas');
        srcCanvas.width = w;
        srcCanvas.height = h;
        const srcCtx = srcCanvas.getContext('2d');
        srcCtx.drawImage(img, 0, 0, w, h);

        let cropX = 0, cropY = 0, cropW = w, cropH = h;
        let detected = false;

        if (window.jsQR) {
          const imageData = srcCtx.getImageData(0, 0, w, h);
          const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
          if (code && code.location) {
            detected = true;
            const pts = [
              code.location.topLeftCorner,
              code.location.topRightCorner,
              code.location.bottomRightCorner,
              code.location.bottomLeftCorner
            ];
            const minX = Math.min(...pts.map(p => p.x));
            const maxX = Math.max(...pts.map(p => p.x));
            const minY = Math.min(...pts.map(p => p.y));
            const maxY = Math.max(...pts.map(p => p.y));
            const boxW = maxX - minX;
            const boxH = maxY - minY;
            const padX = Math.round(boxW * 0.16);
            const padY = Math.round(boxH * 0.16);

            cropX = Math.max(0, Math.floor(minX - padX));
            cropY = Math.max(0, Math.floor(minY - padY));
            const right = Math.min(w, Math.ceil(maxX + padX));
            const bottom = Math.min(h, Math.ceil(maxY + padY));
            cropW = Math.max(50, right - cropX);
            cropH = Math.max(50, bottom - cropY);
          }
        }

        const outSize = 560;
        const outCanvas = document.createElement('canvas');
        outCanvas.width = outSize;
        outCanvas.height = outSize;
        const outCtx = outCanvas.getContext('2d');
        outCtx.fillStyle = '#ffffff';
        outCtx.fillRect(0, 0, outSize, outSize);

        const side = Math.max(cropW, cropH);
        const offsetX = Math.round((side - cropW) / 2);
        const offsetY = Math.round((side - cropH) / 2);

        const tempSquare = document.createElement('canvas');
        tempSquare.width = side;
        tempSquare.height = side;
        const tempCtx = tempSquare.getContext('2d');
        tempCtx.fillStyle = '#ffffff';
        tempCtx.fillRect(0, 0, side, side);
        tempCtx.drawImage(srcCanvas, cropX, cropY, cropW, cropH, offsetX, offsetY, cropW, cropH);

        outCtx.drawImage(tempSquare, 0, 0, side, side, 0, 0, outSize, outSize);
        callback(outCanvas.toDataURL('image/jpeg', 0.92), detected);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  window.uploadBlankCreditQR = function uploadBlankCreditQR(event) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const file = event.target.files[0];
    if (!file) return;
    processQrFileToDataUrl(file, async (dataUrl, detected) => {
      const res = await fetch(`${window.API_BASE_URL}/settings`, {
        method: 'PUT',
        headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ credit_qr_image: dataUrl })
      });
      if (!res.ok) return notifyInv('qrSaveError', {}, 'error');
      notifyInv('qrSaved', { detected }, 'info');
      await window.fetchSellerBootstrap();
    });
  };

  window.removeBlankCreditQR = async function removeBlankCreditQR() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    await fetch(`${window.API_BASE_URL}/settings`, {
      method: 'PUT',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ credit_qr_image: '' })
    });
    notifyInv('qrRemoved', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.patchProduct = async function patchProduct(id, payload) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const res = await fetch(`${window.API_BASE_URL}/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });
    if (!res.ok) return notifyInv('dbUpdateError', {}, 'error');
    await window.fetchSellerBootstrap();
  };

  window.updateProductPrice = async function updateProductPrice(id) {
    const price = parseFloat(document.getElementById(`priceInput_${id}`).value);
    if (isNaN(price) || price <= 0) return notifyInv('Precio de venta inválido.', {}, 'warn');
    await window.patchProduct(id, { price });
    notifyInv('productPriceUpdated', {}, 'info');
  };

  window.updateProductCost = async function updateProductCost(id) {
    const costVal = parseFloat(document.getElementById(`costInput_${id}`)?.value);
    if (Number.isNaN(costVal) || costVal < 0) return notifyInv('Costo por botella inválido.', {}, 'warn');
    const res = await fetch(`${window.API_BASE_URL}/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ cost_price: costVal })
    });
    if (!res.ok) return notifyInv('dbUpdateError', {}, 'error');
    notifyInv('productCostUpdated', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  function clearAddProductForm() {
    const nameEl = document.getElementById('newProdName');
    const descEl = document.getElementById('newProdDesc');
    const priceEl = document.getElementById('newProdPrice');
    const costEl = document.getElementById('newProdCost');
    const stockEl = document.getElementById('newProdStock');

    if (nameEl) nameEl.value = '';
    if (descEl) descEl.value = '';
    if (priceEl) priceEl.value = '';
    if (costEl) {
      costEl.value = '';
      costEl.placeholder = 'Ej. 31.20 (lote completo)';
    }
    if (stockEl) stockEl.value = '';
  }

  window.openAddProductModal = function openAddProductModal() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    clearAddProductForm();
    document.getElementById('addProductModal')?.classList.remove('hidden');
    setTimeout(() => document.getElementById('newProdName')?.focus(), 50);
  };

  window.closeAddProductModal = function closeAddProductModal() {
    clearAddProductForm();
    document.getElementById('addProductModal')?.classList.add('hidden');
  };

  window.addNewProduct = async function addNewProduct() {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const name = (document.getElementById('newProdName')?.value || '').trim();
    const description = (document.getElementById('newProdDesc')?.value || '').trim();
    const price = parseFloat(document.getElementById('newProdPrice')?.value);
    const packTotalCost = Math.max(0, parseFloat(document.getElementById('newProdCost')?.value) || 0);
    const stock = parseInt(document.getElementById('newProdStock')?.value, 10);

    if (!name || Number.isNaN(price) || price <= 0 || Number.isNaN(stock) || stock < 0) {
      return notifyInv('productMissingFields', {}, 'warn');
    }

    const costPrice = stock > 0 ? window.getBottleCostFromLot(packTotalCost, stock) : 0;

    const res = await fetch(`${window.API_BASE_URL}/products`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ name, description, price, costPrice, stock })
    });
    if (!res.ok) return notifyInv('productCreateError', {}, 'error');

    window.closeAddProductModal();
    notifyInv('productCreated', { name, packTotalCost, stock, costPrice }, 'info');
    await window.fetchSellerBootstrap();
  };

  window.deleteProduct = async function deleteProduct(id) {
    if (!window.isSellerUnlocked) return notifyInv('sellerRestricted', {}, 'error');
    const ok = await confirmInv({
      title: 'Eliminar variedad',
      message: '¿Seguro que deseas eliminar esta soda del inventario?',
      confirmLabel: 'Sí, eliminar',
      cancelLabel: 'Cancelar',
      danger: true
    });
    if (!ok) return;
    await fetch(`${window.API_BASE_URL}/products/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: window.sellerHeaders()
    });
    notifyInv('productDeleted', {}, 'info');
    await window.fetchSellerBootstrap();
  };
})();