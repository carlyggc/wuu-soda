(() => {
  if (window.__wuuNoticesLoaded) return;
  window.__wuuNoticesLoaded = true;

  const safeMemStorage = new Map();
  window.wuuSafeStorage = {
    get(key) {
      try {
        const v = window.localStorage.getItem(key);
        if (v !== null) return v;
      } catch (_) {}
      try {
        const v = window.sessionStorage.getItem(key);
        if (v !== null) return v;
      } catch (_) {}
      return safeMemStorage.has(key) ? safeMemStorage.get(key) : null;
    },
    set(key, value) {
      const str = String(value);
      safeMemStorage.set(key, str);
      try { window.localStorage.setItem(key, str); } catch (_) {}
      try { window.sessionStorage.setItem(key, str); } catch (_) {}
    },
    remove(key) {
      safeMemStorage.delete(key);
      try { window.localStorage.removeItem(key); } catch (_) {}
      try { window.sessionStorage.removeItem(key); } catch (_) {}
    }
  };

  const MESSAGES = {
    serverError: 'Error al conectar con el servidor de Wuu Soda.',
    sellerRestricted: 'Acción disponible solo en Modo Vendedor.',
    dbUpdateError: 'No se pudo actualizar en la base de datos.',
    stockZeroAll: 'Todo el stock quedó en 0 unidades.',
    purchaseMissingQty: 'Ingresa una cantidad mayor a 0.',
    purchaseMissingCost: 'Ingresa el precio del lote.',
    purchaseError: 'No se pudo registrar la compra.',
    purchaseSaved: ({ qty = 0, bottleCost = 0, unitGain = 0 } = {}) =>
      `Compra guardada (+${qty} u.) · Costo/botella: Bs. ${Number(bottleCost).toFixed(2)} · Gana ${Number(unitGain) >= 0 ? '+' : ''}Bs. ${Number(unitGain).toFixed(2)}/u.`,
    csvInvalid: 'El archivo CSV no tiene productos válidos.',
    csvReadError: 'No se pudo leer el archivo CSV.',
    csvEmptyImport: 'No hay productos para importar.',
    csvImported: ({ inserted = 0, updated = 0 } = {}) =>
      `CSV importado (${inserted} nuevo(s), ${updated} actualizado(s)).`,
    manualSalesEmpty: 'Ingresa al menos 1 unidad en alguna soda.',
    manualSalesSaved: 'Venta manual registrada.',
    qrSaveError: 'No se pudo guardar el QR.',
    qrSaved: ({ detected = false } = {}) =>
      detected ? 'QR guardado y encuadrado automáticamente.' : 'QR guardado.',
    qrRemoved: 'QR eliminado.',
    productPriceUpdated: 'Precio de venta actualizado.',
    productCostUpdated: 'Costo por botella actualizado.',
    productMissingFields: 'Completa nombre, precio de venta válido y stock.',
    productCreateError: 'No se pudo crear la soda.',
    productCreated: ({ name = 'Soda', stock = 0, costPrice = 0 } = {}) =>
      `Soda "${name}" creada (${stock} u. · Costo/u.: Bs. ${Number(costPrice).toFixed(2)}).`,
    productDeleted: 'Soda eliminada.',
    fiadoInsufficientStock: 'No hay suficiente stock disponible para este fiado.',
    fiadoCreated: ({ name = 'Cliente', qty = 1, productName = 'Soda', total = 0 } = {}) =>
      `Fiado anotado a ${name}: ${qty}x ${productName} (Bs. ${Number(total).toFixed(2)}).`,
    fiadoUpdated: 'Fiado marcado como pagado.'
  };

  function resolveMessage(keyOrText, params = {}) {
    if (Object.prototype.hasOwnProperty.call(MESSAGES, keyOrText)) {
      const entry = MESSAGES[keyOrText];
      return typeof entry === 'function' ? entry(params) : entry;
    }
    return String(keyOrText ?? '');
  }

  function ensureToastContainer() {
    let container = document.getElementById('wuuToastStack');
    if (container) return container;
    container = document.createElement('div');
    container.id = 'wuuToastStack';
    container.className = 'fixed bottom-5 right-5 z-[9999] flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 pointer-events-none';
    document.body.appendChild(container);
    return container;
  }

  window.wuuNotify = function wuuNotify(keyOrText, params = {}, type = 'info') {
    const rawMsg = resolveMessage(keyOrText, params).replace(/Bs\.\s*NaN/gi, 'Bs. 0.00');
    if (!rawMsg) return;

    const stack = ensureToastContainer();
    const styles = {
      error: 'bg-rose-600 text-white border-rose-500',
      warn: 'bg-amber-500 text-slate-950 border-amber-400',
      info: 'bg-slate-900 dark:bg-slate-800 text-white border-slate-700'
    };
    const cls = styles[type] || styles.info;

    const toast = document.createElement('div');
    toast.className = `pointer-events-auto rounded-2xl border px-4 py-3 text-xs font-extrabold shadow-xl transition-opacity duration-200 ${cls}`;
    toast.textContent = rawMsg;
    stack.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  };

  window.showToast = window.wuuNotify;

  window.wuuConfirm = function wuuConfirm(opts = {}) {
    return new Promise((resolve) => {
      const existing = document.getElementById('wuuConfirmModal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'wuuConfirmModal';
      modal.className = 'fixed inset-0 z-[10000] bg-slate-950/65 flex items-center justify-center p-4';
      const confirmCls = opts.danger
        ? 'bg-rose-600 hover:bg-rose-700 text-white'
        : 'bg-indigo-600 hover:bg-indigo-700 text-white';

      modal.innerHTML = `
        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-5 space-y-4 shadow-2xl">
          <h3 class="text-base font-extrabold text-slate-900 dark:text-slate-100">${opts.title || 'Confirmar'}</h3>
          <p class="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line leading-relaxed">${opts.message || '¿Deseas continuar?'}</p>
          <div class="flex gap-2 pt-1">
            <button id="wuuConfirmCancelBtn" type="button" class="flex-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs py-2.5 rounded-xl">
              ${opts.cancelLabel || 'Cancelar'}
            </button>
            <button id="wuuConfirmOkBtn" type="button" class="flex-1 font-extrabold text-xs py-2.5 rounded-xl ${confirmCls}">
              ${opts.confirmLabel || 'Confirmar'}
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(modal);

      const cleanup = (val) => {
        modal.remove();
        resolve(val);
      };

      modal.querySelector('#wuuConfirmCancelBtn')?.addEventListener('click', () => cleanup(false));
      modal.querySelector('#wuuConfirmOkBtn')?.addEventListener('click', () => cleanup(true));
      modal.addEventListener('click', (e) => {
        if (e.target === modal) cleanup(false);
      });
    });
  };
})();