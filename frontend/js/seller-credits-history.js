let selectedProductIds = new Set();
let selectedPurchaseIds = new Set();
let currentCreditPay = { mode: 'item', creditId: null, customerName: '', maxDebt: 0, method: 'Efectivo' };

function extractCreditCustomerName(saleRow) {
  const raw = String(saleRow?.product_name || '').trim();
  const match = raw.match(/^Abono fiado:\s*(.+)$/i);
  return match ? match[1].trim().toLowerCase() : '';
}

function isCreditPaymentRow(saleRow) {
  return saleRow?.product_id === 'credit-payment' || Boolean(extractCreditCustomerName(saleRow));
}

function getCreditCustomerCostRatio(customerKey) {
  if (!customerKey) return 0;
  const personCredits = (state.credits || []).filter(
    c => String(c.customer_name || '').trim().toLowerCase() === customerKey
  );
  if (!personCredits.length) return 0;

  let totalPriceSum = 0;
  let totalCostSum = 0;

  personCredits.forEach(c => {
    const qty = Math.max(1, Number(c.qty || 1));
    const prod = state.products.find(p => p.id === c.product_id || p.name === c.product_name);
    const unitPrice = prod ? Number(prod.price || 0) : (Number(c.total || 0) / qty);
    const unitCost = prod ? Number(prod.cost_price || 0) : 0;

    if (unitPrice > 0 && unitCost > 0) {
      totalPriceSum += unitPrice * qty;
      totalCostSum += unitCost * qty;
    }
  });

  if (totalPriceSum <= 0 || totalCostSum <= 0) return 0;
  return totalCostSum / totalPriceSum;
}

function getCreditProratedCost(saleRow) {
  const paymentAmount = Number(saleRow?.total || 0);
  if (paymentAmount <= 0) return 0;

  const customerKey = extractCreditCustomerName(saleRow);
  const ratio = getCreditCustomerCostRatio(customerKey);
  if (ratio > 0) {
    return Number((paymentAmount * ratio).toFixed(2));
  }

  const prod = state.products.find(p => p.id === saleRow.product_id);
  const unitPrice = prod ? Number(prod.price || 0) : 0;
  const unitCost = prod ? Number(prod.cost_price || 0) : 0;
  if (unitPrice > 0 && unitCost > 0) {
    return Number((paymentAmount * (unitCost / unitPrice)).toFixed(2));
  }

  return 0;
}

function getSaleCost(s) {
  if (isCreditPaymentRow(s)) {
    return getCreditProratedCost(s);
  }
  if (typeof getBaseSaleCost === 'function') {
    return getBaseSaleCost(s);
  }
  const qty = Number(s.qty || 1);
  return Number((Number(s.unit_cost || 0) * qty).toFixed(2));
}

function getSaleProfit(s) {
  const tot = Number(s.total || 0);
  const cost = getSaleCost(s);
  return Number((tot - cost).toFixed(2));
}

function renderCreditProductSelect() {
  const sel = document.getElementById('creditProductSelect');
  if (!sel) return;
  sel.innerHTML = state.products.map(p =>
    `<option value="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>${p.name} (Bs. ${Number(p.price).toFixed(2)} · Stock: ${p.stock})</option>`
  ).join('');
}

async function saveCreditRecord() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const customerName = document.getElementById('creditCustomerName').value.trim();
  const productId = document.getElementById('creditProductSelect').value;
  const qty = parseInt(document.getElementById('creditQtyInput').value) || 0;
  const note = document.getElementById('creditNoteInput').value.trim();

  if (!customerName) return showToast('Escribe el nombre o apodo de quien lleva al fiado.');
  if (!productId || qty <= 0) return showToast('Selecciona soda y cantidad válida.');

  const res = await fetch(`${API_BASE_URL}/credits`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ customerName, productId, qty, note })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'No se pudo registrar el fiado.');

  document.getElementById('creditCustomerName').value = '';
  document.getElementById('creditQtyInput').value = '1';
  document.getElementById('creditNoteInput').value = '';
  showToast(`Fiado anotado a ${customerName}.`);
  await fetchSellerBootstrap();
}

function renderCredits() {
  const container = document.getElementById('creditsListContainer');
  const summaryBox = document.getElementById('creditPersonSummary');
  if (!container || !summaryBox) return;

  const query = (document.getElementById('creditSearchInput')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('creditStatusFilter')?.value || 'pendiente';
  const credits = state.credits || [];

  const totalsByPerson = new Map();
  credits.forEach(c => {
    const key = String(c.customer_name || '').trim().toLowerCase();
    const pending = Math.max(0, Number(c.total) - Number(c.paid_amount || 0));
    if (!totalsByPerson.has(key)) {
      totalsByPerson.set(key, { name: c.customer_name, pendingTotal: 0, countPending: 0 });
    }
    const entry = totalsByPerson.get(key);
    if (c.status !== 'pagado' && pending > 0.009) {
      entry.pendingTotal = Number((entry.pendingTotal + pending).toFixed(2));
      entry.countPending += 1;
    }
  });

  const filteredCredits = credits.filter(c => {
    const nameMatch = !query || String(c.customer_name || '').toLowerCase().includes(query) || String(c.note || '').toLowerCase().includes(query);
    const pending = Math.max(0, Number(c.total) - Number(c.paid_amount || 0));
    const isPaid = c.status === 'pagado' || pending <= 0.009;
    if (!nameMatch) return false;
    if (statusFilter === 'pendiente') return !isPaid;
    if (statusFilter === 'pagado') return isPaid;
    return true;
  });

  const matchingPersons = Array.from(totalsByPerson.values())
    .filter(p => !query || p.name.toLowerCase().includes(query))
    .filter(p => p.pendingTotal > 0.009);

  if (matchingPersons.length > 0) {
    summaryBox.innerHTML = matchingPersons.slice(0, 6).map(p => {
      const safeName = p.name.replace(/'/g, "\\'");
      return `
        <div class="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-xl p-3 flex flex-col justify-between gap-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <p class="font-extrabold text-sm text-slate-900 dark:text-slate-100">${p.name}</p>
              <p class="text-[11px] text-amber-800 dark:text-amber-300">${p.countPending} fiado(s) pendiente(s)</p>
            </div>
            <div class="text-right">
              <span class="text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400 block">Debe en total</span>
              <span class="text-base font-extrabold text-rose-600">Bs. ${p.pendingTotal.toFixed(2)}</span>
            </div>
          </div>
          <button type="button" onclick="openPersonCreditPayModal('${safeName}', ${p.pendingTotal})"
            class="w-full bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold py-1.5 rounded-lg">
            Abonar / Cancelar Cuenta
          </button>
        </div>
      `;
    }).join('');
  } else {
    summaryBox.innerHTML = `<div class="col-span-full text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3">Sin saldos pendientes para mostrar.</div>`;
  }

  if (!filteredCredits.length) {
    container.innerHTML = `<div class="text-center py-6 text-xs text-slate-400">No hay registros de fiado con ese filtro.</div>`;
    return;
  }

  container.innerHTML = filteredCredits.map(c => {
    const paidSoFar = Number(c.paid_amount || 0);
    const pending = Math.max(0, Number((Number(c.total) - paidSoFar).toFixed(2)));
    const isPaid = c.status === 'pagado' || pending <= 0.009;
    const personTotal = totalsByPerson.get(String(c.customer_name || '').trim().toLowerCase())?.pendingTotal || 0;
    const safeName = c.customer_name.replace(/'/g, "\\'");
    const prod = state.products.find(p => p.id === c.product_id);
    const estCost = Number(((prod ? Number(prod.cost_price || 0) : 0) * Number(c.qty || 1)).toFixed(2));

    return `
      <div class="border ${isPaid ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50' : 'border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900'} rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-0.5">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-extrabold text-sm text-slate-900 dark:text-slate-100">${c.customer_name}</span>
            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}">
              ${isPaid ? 'Cancelado' : (paidSoFar > 0 ? 'Abono parcial' : 'Pendiente')}
            </span>
            <span class="text-[11px] text-slate-500 dark:text-slate-400">${c.date_str} · ${c.time_str}</span>
          </div>
          <p class="text-xs font-semibold text-slate-700 dark:text-slate-300">
            ${c.qty}x ${c.product_name} · Total: <strong>Bs. ${Number(c.total).toFixed(2)}</strong>
            · <span class="text-amber-600 dark:text-amber-400">Costo ref.: Bs. ${estCost.toFixed(2)}</span>
            ${paidSoFar > 0 && !isPaid ? ` · <span class="text-emerald-700 dark:text-emerald-400">Abonado: Bs. ${paidSoFar.toFixed(2)}</span>` : ''}
          </p>
          ${c.note ? `<p class="text-[11px] text-slate-500 dark:text-slate-400">Nota: ${c.note}</p>` : ''}
        </div>

        <div class="flex items-center justify-between sm:justify-end gap-3">
          <div class="text-right">
            <span class="text-[10px] text-slate-500 dark:text-slate-400 block">${isPaid ? 'Pagado' : 'Debe ítem / Total persona'}</span>
            <span class="text-sm font-extrabold ${isPaid ? 'text-emerald-600' : 'text-rose-600'}">
              ${isPaid ? `Bs. ${Number(c.total).toFixed(2)}` : `Bs. ${pending.toFixed(2)} / Bs. ${personTotal.toFixed(2)}`}
            </span>
          </div>
          ${!isPaid ? `
            <button type="button" onclick="openItemCreditPayModal('${c.id}', '${safeName}', ${pending})" class="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-xl shrink-0">
              Abonar / Cancelar
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function openItemCreditPayModal(creditId, customerName, pendingAmount) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  currentCreditPay = {
    mode: 'item',
    creditId,
    customerName,
    maxDebt: Number(pendingAmount),
    method: 'Efectivo'
  };
  document.getElementById('creditPayTitle').textContent = `${customerName} · Ítem puntual`;
  document.getElementById('creditPayCurrentDebt').textContent = `Bs. ${Number(pendingAmount).toFixed(2)}`;
  document.getElementById('creditPayAmountInput').value = Number(pendingAmount).toFixed(2);
  document.getElementById('creditPayModal').classList.remove('hidden');
  selectCreditPayMethod('Efectivo');
  updateCreditPayPreview();
}

function openPersonCreditPayModal(customerName, totalPending) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  currentCreditPay = {
    mode: 'person',
    creditId: null,
    customerName,
    maxDebt: Number(totalPending),
    method: 'Efectivo'
  };
  document.getElementById('creditPayTitle').textContent = `${customerName} · Cuenta acumulada`;
  document.getElementById('creditPayCurrentDebt').textContent = `Bs. ${Number(totalPending).toFixed(2)}`;
  document.getElementById('creditPayAmountInput').value = Number(totalPending).toFixed(2);
  document.getElementById('creditPayModal').classList.remove('hidden');
  selectCreditPayMethod('Efectivo');
  updateCreditPayPreview();
}

function closeCreditPayModal() {
  document.getElementById('creditPayModal').classList.add('hidden');
}

function setFullCreditPayAmount() {
  document.getElementById('creditPayAmountInput').value = currentCreditPay.maxDebt.toFixed(2);
  updateCreditPayPreview();
}

function updateCreditPayPreview() {
  const rawVal = parseFloat(document.getElementById('creditPayAmountInput').value);
  const validPay = Number.isNaN(rawVal) || rawVal < 0 ? 0 : Math.min(rawVal, currentCreditPay.maxDebt);
  const remaining = Math.max(0, Number((currentCreditPay.maxDebt - validPay).toFixed(2)));

  document.getElementById('creditPayRemainingPreview').textContent = `Bs. ${remaining.toFixed(2)}`;
  document.getElementById('creditPayQrAmountTag').textContent = `Bs. ${validPay.toFixed(2)}`;
}

function selectCreditPayMethod(method) {
  currentCreditPay.method = normalizeSaleMethod(method);
  ['Efectivo', 'QR', 'Transferencia'].forEach(m => {
    const id = m === 'Efectivo' ? 'credMethodCash' : m === 'QR' ? 'credMethodQR' : 'credMethodTransfer';
    document.getElementById(id).className = m === currentCreditPay.method
      ? 'py-2 px-2 rounded-xl border-2 border-emerald-600 bg-emerald-50 text-emerald-800 font-extrabold text-xs'
      : 'py-2 px-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs';
  });

  const qrBox = document.getElementById('creditPayQrBox');
  const trBox = document.getElementById('creditPayTransferBox');
  qrBox.classList.toggle('hidden', currentCreditPay.method !== 'QR');
  trBox.classList.toggle('hidden', currentCreditPay.method !== 'Transferencia');

  if (currentCreditPay.method === 'QR') {
    const blankImg = document.getElementById('creditPayBlankQrImg');
    const genDiv = document.getElementById('creditPayGeneratedQr');
    if (state.settings.credit_qr_image) {
      blankImg.src = state.settings.credit_qr_image;
      blankImg.classList.remove('hidden');
      genDiv.classList.add('hidden');
    } else {
      blankImg.classList.add('hidden');
      genDiv.classList.remove('hidden');
      genDiv.innerHTML = '';
      if (window.QRCode) {
        new QRCode(genDiv, {
          text: `WUU SODA FIADO|${state.settings.owner_name}|CTA:${state.settings.account_number}|${currentCreditPay.customerName}`,
          width: 210,
          height: 210
        });
      }
    }
  } else if (currentCreditPay.method === 'Transferencia') {
    document.getElementById('creditTransferBank').textContent = state.settings.bank_name || 'Banco';
    document.getElementById('creditTransferOwner').textContent = state.settings.owner_name || 'Wuu Soda';
    document.getElementById('creditTransferAccount').textContent = state.settings.account_number || '0000';
  }
}

async function submitCreditPayment() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const amount = parseFloat(document.getElementById('creditPayAmountInput').value);
  if (Number.isNaN(amount) || amount <= 0) {
    return showToast('Ingresa un monto válido mayor a 0.');
  }

  const url = currentCreditPay.mode === 'person'
    ? `${API_BASE_URL}/credits/person/pay`
    : `${API_BASE_URL}/credits/${encodeURIComponent(currentCreditPay.creditId)}/pay`;

  const payload = currentCreditPay.mode === 'person'
    ? { customerName: currentCreditPay.customerName, method: currentCreditPay.method, amount }
    : { method: currentCreditPay.method, amount };

  const res = await fetch(url, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'Error al registrar el pago.');

  closeCreditPayModal();
  const rest = Number(data.remainingDebt || 0);
  showToast(rest <= 0.009
    ? `Deuda cancelada completamente (${currentCreditPay.method}).`
    : `Abono registrado. Queda debiendo Bs. ${rest.toFixed(2)}.`
  );
  await fetchSellerBootstrap();
}

function openBlankCreditQrModal() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const container = document.getElementById('blankQrOnlyContainer');
  if (!container) return;
  container.innerHTML = '';

  if (state.settings.credit_qr_image) {
    const img = document.createElement('img');
    img.src = state.settings.credit_qr_image;
    img.alt = 'QR General';
    img.className = 'w-64 h-64 object-contain rounded-xl bg-white mx-auto';
    container.appendChild(img);
  } else if (window.QRCode) {
    new QRCode(container, {
      text: `WUU SODA|${state.settings.owner_name}|CTA:${state.settings.account_number}`,
      width: 220,
      height: 220
    });
  }
  document.getElementById('blankQrOnlyModal').classList.remove('hidden');
}

function toggleProductSelection(productId) {
  if (selectedProductIds.has(productId)) {
    selectedProductIds.delete(productId);
  } else {
    selectedProductIds.add(productId);
  }
  renderHistory();
}

function togglePurchaseSelection(purchaseId) {
  if (selectedPurchaseIds.has(purchaseId)) {
    selectedPurchaseIds.delete(purchaseId);
  } else {
    selectedPurchaseIds.add(purchaseId);
  }
  renderHistory();
}

function clearAllHistorySelections() {
  selectedProductIds.clear();
  selectedPurchaseIds.clear();
  const purchaseSodaSelect = document.getElementById('purchaseSodaFilter');
  if (purchaseSodaSelect) purchaseSodaSelect.value = 'all';
  renderHistory();
}

function getActiveProductFilterSet() {
  const set = new Set(selectedProductIds);
  const sodaFilter = document.getElementById('purchaseSodaFilter')?.value || 'all';
  if (sodaFilter !== 'all') {
    set.add(sodaFilter);
  }
  if (selectedPurchaseIds.size > 0) {
    (state.purchases || []).forEach(p => {
      if (selectedPurchaseIds.has(p.id) && p.product_id) {
        set.add(p.product_id);
      }
    });
  }
  return set;
}

function populatePurchaseSodaFilter() {
  const select = document.getElementById('purchaseSodaFilter');
  if (!select) return;
  const currentVal = select.value;

  const options = [`<option value="all">Todas las sodas</option>`];
  state.products.forEach(p => {
    options.push(`<option value="${p.id}">${p.icon || '🥤'} ${p.name}</option>`);
  });

  const knownIds = new Set(state.products.map(p => p.id));
  const extraProducts = new Map();
  (state.purchases || []).forEach(p => {
    if (p.product_id && !knownIds.has(p.product_id) && !extraProducts.has(p.product_id)) {
      extraProducts.set(p.product_id, p.product_name || p.product_id);
    }
  });
  extraProducts.forEach((name, id) => {
    options.push(`<option value="${id}">${name}</option>`);
  });

  select.innerHTML = options.join('');
  if (Array.from(select.options).some(o => o.value === currentVal)) {
    select.value = currentVal;
  }
}

function populateMonthFilter() {
  const select = document.getElementById('historyMonthFilter');
  if (!select) return;
  const currentVal = select.value;
  const monthsSet = new Set();

  state.sales.forEach(s => {
    const iso = toIsoDate(s);
    if (iso && iso.length >= 7) monthsSet.add(iso.slice(0, 7));
  });

  const sortedMonths = Array.from(monthsSet).sort().reverse();
  select.innerHTML = `<option value="all">Todos los meses</option>` + sortedMonths.map(m => {
    const [y, mo] = m.split('-');
    const labelDate = new Date(Number(y), Number(mo) - 1, 1);
    const label = labelDate.toLocaleDateString('es-BO', { month: 'long', year: 'numeric' });
    return `<option value="${m}">${label.charAt(0).toUpperCase() + label.slice(1)}</option>`;
  }).join('');

  if (sortedMonths.includes(currentVal) || currentVal === 'all') {
    select.value = currentVal;
  }
}

function onMonthFilterChange() {
  const monthVal = document.getElementById('historyMonthFilter').value;
  const fromInput = document.getElementById('historyDateFrom');
  const toInput = document.getElementById('historyDateTo');

  if (monthVal !== 'all') {
    const [y, mo] = monthVal.split('-').map(Number);
    const firstDay = `${monthVal}-01`;
    const lastDayNum = new Date(y, mo, 0).getDate();
    const lastDay = `${monthVal}-${String(lastDayNum).padStart(2, '0')}`;
    fromInput.value = firstDay;
    toInput.value = lastDay;
  }
  renderHistory();
}

function resetHistoryFilters() {
  document.getElementById('historyMonthFilter').value = 'all';
  document.getElementById('historyDateFrom').value = '';
  document.getElementById('historyDateTo').value = '';
  document.getElementById('historyMethodFilter').value = 'all';
  const purchaseSodaSelect = document.getElementById('purchaseSodaFilter');
  if (purchaseSodaSelect) purchaseSodaSelect.value = 'all';
  selectedProductIds.clear();
  selectedPurchaseIds.clear();
  renderHistory();
}

function getFilteredPurchases() {
  const allPurchases = state.purchases || [];
  const sodaFilter = document.getElementById('purchaseSodaFilter')?.value || 'all';

  let list = allPurchases;
  if (sodaFilter !== 'all') {
    list = list.filter(p => p.product_id === sodaFilter);
  }
  if (selectedPurchaseIds.size > 0) {
    return list.filter(p => selectedPurchaseIds.has(p.id));
  }
  if (selectedProductIds.size > 0) {
    return list.filter(p => selectedProductIds.has(p.product_id));
  }
  return list;
}

function getFilteredSales() {
  const monthVal = document.getElementById('historyMonthFilter')?.value || 'all';
  const dateFrom = document.getElementById('historyDateFrom')?.value || '';
  const dateTo = document.getElementById('historyDateTo')?.value || '';
  const methodFilter = document.getElementById('historyMethodFilter')?.value || 'all';
  const activeProds = getActiveProductFilterSet();

  return state.sales.filter(s => {
    const iso = toIsoDate(s);
    const method = normalizeSaleMethod(s.method);

    if (activeProds.size > 0 && !activeProds.has(s.product_id)) return false;
    if (monthVal !== 'all' && !iso.startsWith(monthVal)) return false;
    if (dateFrom && iso < dateFrom) return false;
    if (dateTo && iso > dateTo) return false;
    if (methodFilter !== 'all' && method !== methodFilter) return false;
    return true;
  });
}

function renderPurchasesList() {
  populatePurchaseSodaFilter();

  const box = document.getElementById('purchasesHistoryList');
  const summaryEl = document.getElementById('purchaseRotationSummary');
  if (!box) return;

  const sodaFilter = document.getElementById('purchaseSodaFilter')?.value || 'all';
  const allPurchases = state.purchases || [];

  const sodaPurchases = sodaFilter === 'all'
    ? allPurchases
    : allPurchases.filter(p => p.product_id === sodaFilter);

  const sodaSales = sodaFilter === 'all'
    ? (state.sales || [])
    : (state.sales || []).filter(s => s.product_id === sodaFilter);

  const totalRestocks = sodaPurchases.length;
  const totalBoughtUnits = sodaPurchases.reduce((acc, p) => acc + Number(p.qty || 0), 0);
  const totalSoldUnits = sodaSales.reduce((acc, s) => acc + Number(s.qty || 0), 0);
  const currentStock = sodaFilter === 'all'
    ? state.products.reduce((acc, p) => acc + Number(p.stock || 0), 0)
    : Number(state.products.find(p => p.id === sodaFilter)?.stock || 0);

  if (summaryEl) {
    const sodaLabel = sodaFilter === 'all'
      ? 'Todas las sodas'
      : (state.products.find(p => p.id === sodaFilter)?.name || 'Soda');

    let rotationTag = '';
    if (sodaFilter !== 'all') {
      if (totalBoughtUnits === 0 && totalSoldUnits === 0) {
        rotationTag = ' · Sin movimiento';
      } else if (totalSoldUnits === 0 && totalBoughtUnits > 0) {
        rotationTag = ' · ⚠️ Comprada pero sin ventas aún';
      } else if (totalSoldUnits >= totalBoughtUnits * 0.7) {
        rotationTag = ' · ✅ Buena rotación';
      } else {
        rotationTag = ' · Rotación lenta';
      }
    }

    summaryEl.textContent =
      `${sodaLabel}: ${totalRestocks} reposición(es) · Compradas: ${totalBoughtUnits} u. · Vendidas: ${totalSoldUnits} u. · Stock actual: ${currentStock} u.${rotationTag}`;
  }

  const displayedPurchases = getFilteredPurchases();

  if (!displayedPurchases.length) {
    box.innerHTML = `<div class="py-4 text-center text-slate-400">Sin compras o reposiciones para este filtro.</div>`;
    return;
  }

  box.innerHTML = displayedPurchases.slice(0, 20).map(p => {
    const isSelected = selectedPurchaseIds.has(p.id);
    return `
      <div onclick="togglePurchaseSelection('${p.id}')"
        class="py-2.5 px-2.5 rounded-xl cursor-pointer transition flex flex-wrap items-center justify-between gap-2 ${isSelected ? 'bg-rose-50 dark:bg-rose-950/40 ring-2 ring-rose-400' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="w-4 h-4 rounded border flex items-center justify-center text-[10px] font-extrabold ${isSelected ? 'bg-rose-600 border-rose-600 text-white' : 'border-slate-300 bg-white text-slate-900'}">${isSelected ? '✓' : ''}</span>
          <span class="font-bold text-slate-800 dark:text-slate-200">${p.date_str} ${p.time_str}</span> ·
          <span class="font-extrabold text-indigo-700 dark:text-indigo-400">${p.qty}x ${p.product_name}</span>
          <span class="text-amber-600 dark:text-amber-400 font-semibold">(costo: Bs. ${Number(p.unit_cost).toFixed(2)} c/u)</span>
          ${p.supplier_note ? `<span class="text-slate-400">· ${p.supplier_note}</span>` : ''}
        </div>
        <span class="font-extrabold text-rose-600">Compra: Bs. ${Number(p.total_cost).toFixed(2)}</span>
      </div>
    `;
  }).join('');
}

function renderProfitPerProduct() {
  const box = document.getElementById('profitPerProductRows');
  const banner = document.getElementById('selectedFilterBanner');
  const clearBtn = document.getElementById('clearCardSelectionBtn');
  if (!box) return;

  const sodaFilter = document.getElementById('purchaseSodaFilter')?.value || 'all';
  const hasSelection = selectedProductIds.size > 0 || selectedPurchaseIds.size > 0 || sodaFilter !== 'all';
  if (clearBtn) clearBtn.classList.toggle('hidden', !hasSelection);

  if (banner) {
    if (!hasSelection) {
      banner.textContent = 'Sin selección: mostrando todo el historial';
    } else {
      const names = state.products
        .filter(p => selectedProductIds.has(p.id) || (sodaFilter !== 'all' && p.id === sodaFilter))
        .map(p => p.name);
      const parts = [];
      if (names.length) parts.push(`Sodas: ${names.join(', ')}`);
      if (selectedPurchaseIds.size) parts.push(`${selectedPurchaseIds.size} compra(s) marcadas`);
      banner.textContent = `Filtrado por selección (${parts.join(' · ')}) — clic de nuevo para quitar`;
    }
  }

  box.innerHTML = state.products.map(p => {
    const sell = Number(p.price || 0);
    const cost = Number(p.cost_price || 0);
    const gain = Number((sell - cost).toFixed(2));
    const isSelected = selectedProductIds.has(p.id) || sodaFilter === p.id;
    return `
      <div onclick="toggleProductSelection('${p.id}')"
        class="rounded-xl p-2.5 cursor-pointer transition border ${isSelected ? 'bg-emerald-100 dark:bg-emerald-950 border-emerald-600 ring-2 ring-emerald-500' : 'bg-white dark:bg-slate-900 border-emerald-200 dark:border-emerald-900 hover:border-emerald-400'}">
        <div class="flex items-center justify-between gap-1">
          <p class="font-extrabold text-slate-900 dark:text-slate-100">${p.name}</p>
          <span class="w-4 h-4 rounded border flex items-center justify-center text-[10px] font-extrabold ${isSelected ? 'bg-emerald-700 border-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-900'}">${isSelected ? '✓' : ''}</span>
        </div>
        <p class="text-slate-600 dark:text-slate-400">Costo/u.: <strong class="text-amber-600 dark:text-amber-400">Bs. ${cost.toFixed(2)}</strong> · Venta: <strong class="text-emerald-600">Bs. ${sell.toFixed(2)}</strong></p>
        <p class="font-extrabold ${gain >= 0 ? 'text-emerald-600' : 'text-rose-600'}">Ganancia: Bs. ${gain.toFixed(2)} por soda</p>
      </div>
    `;
  }).join('');
}

function renderHistory() {
  let allProfit = 0;
  state.sales.forEach(s => {
    allProfit += getSaleProfit(s);
  });

  const filteredPurchases = getFilteredPurchases();
  const purchasesTotalFiltered = filteredPurchases.reduce((acc, p) => acc + Number(p.total_cost || 0), 0);

  const rows = getFilteredSales();
  let filteredMoney = 0, filteredUnits = 0, filteredCost = 0, filteredProfit = 0, digitalMoney = 0, cashMoney = 0;

  rows.forEach(s => {
    const tot = Number(s.total);
    const q = Number(s.qty);
    const cTot = getSaleCost(s);
    const prof = getSaleProfit(s);
    const method = normalizeSaleMethod(s.method);
    filteredMoney += tot;
    filteredUnits += q;
    filteredCost += cTot;
    filteredProfit += prof;
    if (method === 'QR' || method === 'Transferencia') digitalMoney += tot;
    else cashMoney += tot;
  });

  document.getElementById('statFilteredMoney').textContent = `Bs. ${filteredMoney.toFixed(2)}`;
  document.getElementById('statFilteredUnits').textContent = `${filteredUnits} sodas`;
  document.getElementById('statCostSold').textContent = `Costo: Bs. ${filteredCost.toFixed(2)}`;
  document.getElementById('statPurchasesTotal').textContent = `Compras: Bs. ${purchasesTotalFiltered.toFixed(2)}`;
  document.getElementById('statNetProfit').textContent = `Bs. ${filteredProfit.toFixed(2)}`;
  document.getElementById('statAllProfit').textContent = `Histórico: Bs. ${allProfit.toFixed(2)}`;
  document.getElementById('statDigitalMoney').textContent = `QR/Tr: Bs. ${digitalMoney.toFixed(2)}`;
  document.getElementById('statCashMoney').textContent = `Efec: Bs. ${cashMoney.toFixed(2)}`;

  const footSale = document.getElementById('footTotalSale');
  const footCost = document.getElementById('footTotalCost');
  const footProfit = document.getElementById('footTotalProfit');
  if (footSale) footSale.textContent = `Bs. ${filteredMoney.toFixed(2)}`;
  if (footCost) footCost.textContent = `Bs. ${filteredCost.toFixed(2)}`;
  if (footProfit) {
    footProfit.textContent = `Bs. ${filteredProfit.toFixed(2)}`;
    footProfit.className = `py-2.5 pl-2 text-right font-extrabold ${filteredProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}`;
  }

  renderProfitPerProduct();
  renderPurchasesList();

  const dateFrom = document.getElementById('historyDateFrom')?.value || '';
  const dateTo = document.getElementById('historyDateTo')?.value || '';
  const monthVal = document.getElementById('historyMonthFilter')?.value || 'all';

  let summaryText = 'Mostrando todas las fechas';
  if (dateFrom || dateTo) {
    summaryText = `Rango: ${dateFrom || 'inicio'} hasta ${dateTo || 'hoy'} (${rows.length} registros)`;
  } else if (monthVal !== 'all') {
    summaryText = `Mes: ${monthVal} (${rows.length} registros)`;
  }
  document.getElementById('historyRangeSummary').textContent = summaryText;

  const tbody = document.getElementById('historyTableBody');
  const emptyMsg = document.getElementById('emptyHistoryMsg');

  if (!rows.length) {
    tbody.innerHTML = '';
    emptyMsg.classList.remove('hidden');
    return;
  }
  emptyMsg.classList.add('hidden');
  tbody.innerHTML = rows.map(s => {
    const iso = toIsoDate(s) || s.date_str;
    const method = normalizeSaleMethod(s.method);
    const cTot = getSaleCost(s);
    const prof = getSaleProfit(s);
    return `
      <tr>
        <td class="py-2.5 pr-2 whitespace-nowrap text-slate-600 dark:text-slate-400">${iso} <span class="text-[10px]">${s.time_str}</span></td>
        <td class="py-2.5 px-2 font-bold text-slate-900 dark:text-slate-100">${s.product_name}</td>
        <td class="py-2.5 px-2 font-bold">${s.qty}</td>
        <td class="py-2.5 px-2"><span class="text-[10px] font-bold bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-full">${method}</span></td>
        <td class="py-2.5 px-2 text-right font-extrabold text-emerald-600">Bs. ${Number(s.total).toFixed(2)}</td>
        <td class="py-2.5 px-2 text-right font-bold text-amber-500">Bs. ${cTot.toFixed(2)}</td>
        <td class="py-2.5 pl-2 text-right font-extrabold ${prof >= 0 ? 'text-emerald-600' : 'text-rose-600'}">Bs. ${prof.toFixed(2)}</td>
      </tr>
    `;
  }).join('');
}

function getReportSummaryData() {
  const rows = getFilteredSales();
  let totalSale = 0;
  let totalCost = 0;
  let totalProfit = 0;

  const mappedRows = rows.map(s => {
    const saleVal = Number(s.total || 0);
    const costVal = getSaleCost(s);
    const profitVal = getSaleProfit(s);
    totalSale += saleVal;
    totalCost += costVal;
    totalProfit += profitVal;

    return {
      dateTime: `${toIsoDate(s) || s.date_str || ''} ${s.time_str || ''}`.trim(),
      detail: String(s.product_name || ''),
      qty: Number(s.qty || 0),
      method: normalizeSaleMethod(s.method),
      sale: saleVal,
      cost: costVal,
      profit: profitVal
    };
  });

  return {
    rows: mappedRows,
    totalSale: Number(totalSale.toFixed(2)),
    totalCost: Number(totalCost.toFixed(2)),
    totalProfit: Number(totalProfit.toFixed(2)),
    rangeLabel: document.getElementById('historyRangeSummary')?.textContent || 'Historial'
  };
}

function openReportPdfPreview() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const report = getReportSummaryData();
  if (!report.rows.length) return showToast('Sin registros para mostrar con el filtro actual.');

  document.getElementById('pdfPreviewSubtitle').textContent = `${report.rangeLabel} · ${report.rows.length} registro(s)`;
  document.getElementById('pdfPrevSale').textContent = `Bs. ${report.totalSale.toFixed(2)}`;
  document.getElementById('pdfPrevCost').textContent = `Bs. ${report.totalCost.toFixed(2)}`;
  document.getElementById('pdfPrevProfit').textContent = `Bs. ${report.totalProfit.toFixed(2)}`;

  document.getElementById('pdfPreviewTableBody').innerHTML = report.rows.map(r => `
    <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/50">
      <td class="py-2 px-3 whitespace-nowrap text-slate-600 dark:text-slate-400">${r.dateTime}</td>
      <td class="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">${r.detail}</td>
      <td class="py-2 px-3 text-right font-semibold">${r.qty}</td>
      <td class="py-2 px-3">${r.method}</td>
      <td class="py-2 px-3 text-right font-extrabold text-emerald-600">Bs. ${r.sale.toFixed(2)}</td>
      <td class="py-2 px-3 text-right font-bold text-amber-500">Bs. ${r.cost.toFixed(2)}</td>
      <td class="py-2 px-3 text-right font-extrabold ${r.profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}">Bs. ${r.profit.toFixed(2)}</td>
    </tr>
  `).join('');

  document.getElementById('pdfPreviewModal').classList.remove('hidden');
}

function closeReportPdfPreview() {
  document.getElementById('pdfPreviewModal')?.classList.add('hidden');
}

function downloadReportPDF() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const report = getReportSummaryData();
  if (!report.rows.length) return showToast('No hay datos para exportar en PDF.');

  const jsPdfCtor = window.jspdf?.jsPDF;
  if (!jsPdfCtor) {
    return showToast('No se cargó la librería PDF. Recarga la página e inténtalo de nuevo.');
  }

  const doc = new jsPdfCtor({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const owner = state.settings?.owner_name || 'Wuu Soda';
  const today = new Date().toISOString().slice(0, 10);

  doc.setFontSize(16);
  doc.text(`Reporte de Ventas, Costos y Ganancias - ${owner}`, 40, 45);

  doc.setFontSize(10);
  doc.setTextColor(90, 90, 90);
  doc.text(`Filtro: ${report.rangeLabel} · Generado: ${today}`, 40, 63);

  doc.setFontSize(11);
  doc.setTextColor(20, 20, 20);
  doc.text(
    `Total Vendido: Bs. ${report.totalSale.toFixed(2)}   |   Costo Total: Bs. ${report.totalCost.toFixed(2)}   |   Ganancia Neta: Bs. ${report.totalProfit.toFixed(2)}`,
    40,
    84
  );

  if (typeof doc.autoTable === 'function') {
    doc.autoTable({
      startY: 100,
      head: [['Fecha / Hora', 'Detalle / Soda', 'Cant.', 'Método', 'Venta', 'Costo', 'Ganancia']],
      body: report.rows.map(r => [
        r.dateTime,
        r.detail,
        String(r.qty),
        r.method,
        `Bs. ${r.sale.toFixed(2)}`,
        `Bs. ${r.cost.toFixed(2)}`,
        `Bs. ${r.profit.toFixed(2)}`
      ]),
      foot: [[
        'TOTAL',
        '',
        '',
        '',
        `Bs. ${report.totalSale.toFixed(2)}`,
        `Bs. ${report.totalCost.toFixed(2)}`,
        `Bs. ${report.totalProfit.toFixed(2)}`
      ]],
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [225, 29, 72] },
      footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' }
    });
  }

  doc.save(`Reporte_Wuu_Soda_${today}.pdf`);
  showToast('PDF descargado correctamente.');
}