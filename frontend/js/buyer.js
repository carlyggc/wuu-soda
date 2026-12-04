let currentCheckout = { productId: null, qty: 1, method: 'QR' };

function renderBuyerProducts() {
  const grid = document.getElementById('buyerProductGrid');
  if (!grid) return;
  grid.innerHTML = state.products.map(p => {
    const out = p.stock <= 0;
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
          <span class="text-2xl font-extrabold text-slate-900 dark:text-slate-100">Bs. ${Number(p.price).toFixed(2)}</span>
          <button type="button" onclick="openCheckoutModal('${p.id}')" ${out ? 'disabled' : ''} class="${out ? 'bg-slate-300 dark:bg-slate-700' : 'bg-rose-600 hover:bg-rose-700'} text-white font-bold text-xs px-4 py-3 rounded-xl">
            ${out ? 'Sin Stock' : 'Pagar / QR'}
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function openCheckoutModal(productId) {
  const prod = state.products.find(p => p.id === productId);
  if (!prod || prod.stock <= 0) return;
  currentCheckout = { productId: prod.id, qty: 1, method: 'QR' };
  document.getElementById('modalProductBadge').textContent = prod.description || 'Soda';
  document.getElementById('modalProductName').textContent = prod.name;
  document.getElementById('modalStockAvailable').textContent = `Disp.: ${prod.stock}`;
  document.getElementById('checkoutModal').classList.remove('hidden');
  selectPaymentMethod('QR');
}

function closeCheckoutModal() {
  document.getElementById('checkoutModal').classList.add('hidden');
}

function changeCheckoutQty(delta) {
  const prod = state.products.find(p => p.id === currentCheckout.productId);
  if (!prod) return;
  const next = currentCheckout.qty + delta;
  if (next >= 1 && next <= prod.stock) {
    currentCheckout.qty = next;
    updateCheckoutDisplay();
  }
}

function selectPaymentMethod(method) {
  currentCheckout.method = normalizeSaleMethod(method);
  ['QR', 'Transferencia', 'Efectivo'].forEach(m => {
    const id = m === 'QR' ? 'payMethodQR' : m === 'Transferencia' ? 'payMethodTransfer' : 'payMethodCash';
    document.getElementById(id).className = m === currentCheckout.method
      ? 'py-2 px-2 rounded-xl border-2 border-rose-600 bg-rose-50 text-rose-700 font-extrabold text-xs'
      : 'py-2 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs';
  });
  document.getElementById('paymentViewQR').classList.toggle('hidden', currentCheckout.method !== 'QR');
  document.getElementById('paymentViewTransfer').classList.toggle('hidden', currentCheckout.method !== 'Transferencia');
  document.getElementById('paymentViewCash').classList.toggle('hidden', currentCheckout.method !== 'Efectivo');
  updateCheckoutDisplay();
}

function updateCheckoutDisplay() {
  const prod = state.products.find(p => p.id === currentCheckout.productId);
  if (!prod) return;
  const total = Number(prod.price) * currentCheckout.qty;
  document.getElementById('modalQty').textContent = currentCheckout.qty;
  document.getElementById('modalTotalPrice').textContent = `Bs. ${total.toFixed(2)}`;

  document.getElementById('transferBankDisplay').textContent = state.settings.bank_name || 'Banco';
  document.getElementById('transferOwnerDisplay').textContent = state.settings.owner_name || 'Wuu Soda';
  document.getElementById('transferAccountDisplay').textContent = state.settings.account_number || '0000';

  const customImg = document.getElementById('customQrPreview');
  const genCont = document.getElementById('generatedQrContainer');
  document.getElementById('qrHintText').textContent = `Bs. ${total.toFixed(2)}`;

  if (state.settings.credit_qr_image) {
    customImg.src = state.settings.credit_qr_image;
    customImg.classList.remove('hidden');
    genCont.classList.add('hidden');
  } else {
    customImg.classList.add('hidden');
    genCont.classList.remove('hidden');
    genCont.innerHTML = '';
    if (window.QRCode) {
      new QRCode(genCont, {
        text: `WUU SODA|${state.settings.owner_name}|CTA:${state.settings.account_number}|${prod.name}x${currentCheckout.qty}|Bs.${total.toFixed(2)}`,
        width: 240,
        height: 240
      });
    }
  }
}

function copyAccountNumber() {
  navigator.clipboard?.writeText(state.settings.account_number || '');
  showToast('Cuenta copiada.');
}

async function confirmPurchase() {
  const res = await fetch(`${API_BASE_URL}/sales`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      productId: currentCheckout.productId,
      qty: currentCheckout.qty,
      method: normalizeSaleMethod(currentCheckout.method)
    })
  });
  const data = await res.json();
  if (!res.ok) {
    if (isSellerUnlocked) await fetchSellerBootstrap();
    else await fetchPublicCatalog();
    return showToast(data.error || 'Error al confirmar');
  }
  closeCheckoutModal();
  showToast(`Pago de Bs. ${Number(data.total).toFixed(2)} confirmado.`);
  if (isSellerUnlocked) {
    await fetchSellerBootstrap();
  } else {
    await fetchPublicCatalog();
  }
}