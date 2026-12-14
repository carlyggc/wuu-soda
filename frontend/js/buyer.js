(() => {
  if (window.__wuuBuyerLoaded) return;
  window.__wuuBuyerLoaded = true;

  window.currentCheckout = window.currentCheckout || { productId: null, qty: 1, method: 'QR' };

  function notifyBuyer(keyOrText, params = {}, type = 'info') {
    if (typeof window.wuuNotify === 'function') {
      return window.wuuNotify(keyOrText, params, type);
    }
    if (typeof window.showToast === 'function') {
      return window.showToast(keyOrText, params, type);
    }
  }

  function buildSafeQrPayload(parts) {
    const clean = parts
      .map((v) => String(v ?? '').trim().replace(/\s+/g, ' '))
      .filter(Boolean)
      .join('|');
    return clean.slice(0, 260);
  }

  function drawSafeQr(container, text, size = 220) {
    if (!container) return;
    container.innerHTML = '';
    const payload = String(text || '').trim().slice(0, 260);
    if (!payload || !window.QRCode) return;
    try {
      new QRCode(container, {
        text: payload,
        width: size,
        height: size,
        correctLevel: QRCode.CorrectLevel.M
      });
    } catch (err) {
      console.warn('[QR] No se pudo generar el QR:', err);
      container.innerHTML = '';
    }
  }

  window.renderBuyerProducts = function renderBuyerProducts() {
    const grid = document.getElementById('buyerProductGrid');
    if (!grid) return;
    grid.innerHTML = (window.state?.products || []).map(p => {
      const out = Number(p.stock) <= 0;
      return `
        <div class="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between ${out ? 'opacity-60' : ''}">
          <div>
            <div class="bg-gradient-to-r ${p.color || 'from-rose-500 to-red-600'} p-4 text-white flex items-center justify-between">
              <span class="text-3xl">${p.icon || '🥤'}</span>
              <span class="text-xs font-extrabold bg-black/20 px-2.5 py-1 rounded-full">${out ? 'Agotado' : 'Disponible'}</span>
            </div>
            <div class="p-4">
              <h3 class="font-extrabold text-lg text-slate-900 dark:text-slate-100">${p.name}</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${p.description || ''}</p>
            </div>
          </div>
          <div class="px-4 pb-4 pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <span class="text-2xl font-extrabold text-slate-900 dark:text-slate-100">Bs. ${Number(p.price || 0).toFixed(2)}</span>
            <button type="button" onclick="openCheckoutModal('${p.id}')" ${out ? 'disabled' : ''} class="${out ? 'bg-slate-300 dark:bg-slate-700' : 'bg-rose-600 hover:bg-rose-700'} text-white font-bold text-xs px-4 py-3 rounded-xl">
              ${out ? 'Sin Stock' : 'Pagar / QR'}
            </button>
          </div>
        </div>
      `;
    }).join('');
  };

  window.openCheckoutModal = function openCheckoutModal(productId) {
    const prod = (window.state?.products || []).find(p => p.id === productId);
    if (!prod || Number(prod.stock) <= 0) return;
    window.currentCheckout = { productId: prod.id, qty: 1, method: 'QR' };
    document.getElementById('modalProductBadge').textContent = prod.description || 'Soda';
    document.getElementById('modalProductName').textContent = prod.name;
    document.getElementById('modalStockAvailable').textContent = `Disp.: ${prod.stock}`;
    document.getElementById('checkoutModal').classList.remove('hidden');
    window.selectPaymentMethod('QR');
  };

  window.closeCheckoutModal = function closeCheckoutModal() {
    document.getElementById('checkoutModal').classList.add('hidden');
  };

  window.changeCheckoutQty = function changeCheckoutQty(delta) {
    const prod = (window.state?.products || []).find(p => p.id === window.currentCheckout.productId);
    if (!prod) return;
    const next = window.currentCheckout.qty + delta;
    if (next >= 1 && next <= Number(prod.stock)) {
      window.currentCheckout.qty = next;
      window.updateCheckoutDisplay();
    }
  };

  window.selectPaymentMethod = function selectPaymentMethod(method) {
    window.currentCheckout.method = window.normalizeSaleMethod(method);
    ['QR', 'Transferencia', 'Efectivo'].forEach(m => {
      const id = m === 'QR' ? 'payMethodQR' : m === 'Transferencia' ? 'payMethodTransfer' : 'payMethodCash';
      const btn = document.getElementById(id);
      if (btn) {
        btn.className = m === window.currentCheckout.method
          ? 'py-2 px-2 rounded-xl border-2 border-rose-600 bg-rose-50 text-rose-700 font-extrabold text-xs'
          : 'py-2 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs';
      }
    });
    document.getElementById('paymentViewQR')?.classList.toggle('hidden', window.currentCheckout.method !== 'QR');
    document.getElementById('paymentViewTransfer')?.classList.toggle('hidden', window.currentCheckout.method !== 'Transferencia');
    document.getElementById('paymentViewCash')?.classList.toggle('hidden', window.currentCheckout.method !== 'Efectivo');
    window.updateCheckoutDisplay();
  };

  window.updateCheckoutDisplay = function updateCheckoutDisplay() {
    const prod = (window.state?.products || []).find(p => p.id === window.currentCheckout.productId);
    if (!prod) return;
    const unitPrice = Number(prod.price || 0);
    const total = Number((unitPrice * window.currentCheckout.qty).toFixed(2));
    document.getElementById('modalQty').textContent = window.currentCheckout.qty;
    document.getElementById('modalTotalPrice').textContent = `Bs. ${total.toFixed(2)}`;

    const settings = window.state?.settings || {};
    document.getElementById('transferBankDisplay').textContent = settings.bank_name || 'Banco';
    document.getElementById('transferOwnerDisplay').textContent = settings.owner_name || 'Wuu Soda';
    document.getElementById('transferAccountDisplay').textContent = settings.account_number || '0000';

    const customImg = document.getElementById('customQrPreview');
    const genCont = document.getElementById('generatedQrContainer');
    document.getElementById('qrHintText').textContent = `Bs. ${total.toFixed(2)}`;

    if (settings.credit_qr_image) {
      customImg.src = settings.credit_qr_image;
      customImg.classList.remove('hidden');
      genCont.classList.add('hidden');
    } else {
      customImg.classList.add('hidden');
      genCont.classList.remove('hidden');
      const qrPayload = buildSafeQrPayload([
        'WUU SODA',
        settings.owner_name || 'Wuu Soda',
        settings.account_number ? `CTA:${String(settings.account_number).slice(0, 40)}` : '',
        `${String(prod.name || 'Soda').slice(0, 40)}x${window.currentCheckout.qty}`,
        `Bs.${total.toFixed(2)}`
      ]);
      drawSafeQr(genCont, qrPayload, 220);
    }
  };

  window.copyAccountNumber = function copyAccountNumber() {
    navigator.clipboard?.writeText(window.state?.settings?.account_number || '');
    notifyBuyer('Cuenta copiada.', {}, 'info');
  };

  window.confirmPurchase = async function confirmPurchase() {
    const prod = (window.state?.products || []).find(p => p.id === window.currentCheckout.productId);
    const unitPrice = Number(prod?.price || 0);
    const expectedTotal = Number((unitPrice * window.currentCheckout.qty).toFixed(2));

    const res = await fetch(`${window.API_BASE_URL}/sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        productId: window.currentCheckout.productId,
        qty: window.currentCheckout.qty,
        method: window.normalizeSaleMethod(window.currentCheckout.method),
        unit_price: unitPrice,
        total: expectedTotal
      })
    });
    const data = await res.json();
    if (!res.ok) {
      if (window.isSellerUnlocked) await window.fetchSellerBootstrap();
      else await window.fetchPublicCatalog();
      return notifyBuyer(data.error || 'Error al confirmar', {}, 'error');
    }
    const confirmedTotal = Number(data.total ?? expectedTotal);
    window.closeCheckoutModal();
    notifyBuyer(`Pago de Bs. ${confirmedTotal.toFixed(2)} confirmado.`, {}, 'info');
    if (window.isSellerUnlocked) {
      await window.fetchSellerBootstrap();
    } else {
      await window.fetchPublicCatalog();
    }
  };
})();