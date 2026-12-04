async function rectifySingleProductStock(id) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const prod = state.products.find(p => p.id === id);
  if (!prod) return;

  const raw = (document.getElementById(`rectifyStockInput_${id}`)?.value || '').trim();
  if (!raw) return showToast('Escribe cuántas unidades sumar/restar (ej. +2, -1) o el stock real.');

  let nextStock;
  if (raw.startsWith('+') || raw.startsWith('-')) {
    const delta = parseInt(raw, 10);
    if (Number.isNaN(delta)) return showToast('Valor de ajuste inválido.');
    nextStock = Math.max(0, Number(prod.stock || 0) + delta);
  } else {
    const exact = parseInt(raw, 10);
    if (Number.isNaN(exact) || exact < 0) return showToast('Ingresa un número válido mayor o igual a 0.');
    nextStock = exact;
  }

  await patchProduct(id, { stock: nextStock });
  showToast(`${prod.name}: stock rectificado a ${nextStock} u.`);
}

async function resetAllStockToZero() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  if (!confirm('¿Poner el stock de todas las sodas en 0 para cargar datos reales?')) return;

  for (const p of state.products) {
    const res = await fetch(`${API_BASE_URL}/products/${encodeURIComponent(p.id)}`, {
      method: 'PATCH',
      headers: sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ stock: 0 })
    });
    if (!res.ok) return showToast(`No se pudo poner en 0 ${p.name}`);
  }
  showToast('Todo el stock quedó en 0.');
  await fetchSellerBootstrap();
}

function renderPurchaseProductSelect() {
  const sel = document.getElementById('purchaseProductSelect');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = state.products.map(p =>
    `<option value="${p.id}">${p.name} (Venta: Bs. ${Number(p.price).toFixed(2)})</option>`
  ).join('');
  if (prev && state.products.some(p => p.id === prev)) sel.value = prev;
}

function syncPurchaseCalcPreview() {
  const sel = document.getElementById('purchaseProductSelect');
  const qty = Math.max(1, parseInt(document.getElementById('purchaseQtyInput')?.value) || 1);
  const totalPaid = Math.max(0, parseFloat(document.getElementById('purchaseTotalCostInput')?.value) || 0);
  const prod = state.products.find(p => p.id === sel?.value);
  const sellPrice = prod ? Number(prod.price) : 0;
  const unitCost = totalPaid / qty;
  const unitProfit = sellPrice - unitCost;
  const totalProfit = unitProfit * qty;
  const boxEl = document.getElementById('purchaseCalcPreview');
  if (boxEl) {
    boxEl.textContent =
      `Cálculo interno: Bs. ${unitCost.toFixed(2)} por soda · Venta: Bs. ${sellPrice.toFixed(2)} c/u · Ganancia estimada: Bs. ${unitProfit.toFixed(2)} c/u (Bs. ${totalProfit.toFixed(2)} en ${qty} sodas)`;
  }
}

async function recordSupplierPurchase() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const productId = document.getElementById('purchaseProductSelect').value;
  const qty = parseInt(document.getElementById('purchaseQtyInput').value) || 0;
  const totalCost = parseFloat(document.getElementById('purchaseTotalCostInput').value);
  const supplierNote = document.getElementById('purchaseNoteInput').value.trim();

  if (!productId || qty <= 0) return showToast('Indica cuántas sodas compraste.');
  if (Number.isNaN(totalCost) || totalCost < 0) return showToast('Indica cuánto te costó lo que compraste.');

  const res = await fetch(`${API_BASE_URL}/purchases`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ productId, qty, totalCost, supplierNote })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'No se pudo registrar la compra.');

  document.getElementById('purchaseTotalCostInput').value = '';
  document.getElementById('purchaseNoteInput').value = '';
  showToast(`Registrado: +${qty} sodas por Bs. ${totalCost.toFixed(2)}.`);
  await fetchSellerBootstrap();
}

function checkLowStockAlerts() {
  if (!isSellerUnlocked) return;
  const limit = Number(state.settings.low_stock_limit) || 5;
  const lowItems = state.products.filter(p => p.stock <= limit);
  const banner = document.getElementById('lowStockBanner');
  const badge = document.getElementById('sellerLowBadge');
  if (lowItems.length > 0) {
    banner.classList.remove('hidden');
    badge.classList.remove('hidden');
    badge.textContent = `Stock bajo: ${lowItems.length}`;
    document.getElementById('lowStockText').textContent =
      `Stock bajo en: ${lowItems.map(i => `${i.name} (${i.stock} u.)`).join(', ')}`;
  } else {
    banner.classList.add('hidden');
    badge.classList.add('hidden');
  }
}

function renderSellerInventory() {
  const limit = Number(state.settings.low_stock_limit) || 5;
  document.getElementById('sellerInventoryList').innerHTML = state.products.map(p => {
    const isLow = p.stock <= limit;
    const sellPrice = Number(p.price || 0);
    const unitCost = Number(p.cost_price || 0);
    const unitGain = Number((sellPrice - unitCost).toFixed(2));
    return `
      <div class="bg-white dark:bg-slate-900 border ${isLow ? 'border-amber-400' : 'border-slate-200 dark:border-slate-800'} rounded-2xl p-4 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 class="font-extrabold text-base text-slate-900 dark:text-slate-100">${p.icon || '🥤'} ${p.name}</h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">${p.description || ''}</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="text-xs font-extrabold ${unitGain >= 0 ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300'} px-2.5 py-1 rounded-full">
              Ganancia/u.: Bs. ${unitGain.toFixed(2)}
            </span>
            ${state.products.length > 1 ? `<button type="button" onclick="deleteProduct('${p.id}')" class="text-xs text-red-500 font-semibold">Eliminar</button>` : ''}
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div class="bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300">Precio Venta (Bs.)</label>
            <div class="flex gap-1.5">
              <input id="priceInput_${p.id}" type="number" step="0.5" value="${sellPrice.toFixed(2)}" class="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-sm font-extrabold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
              <button type="button" onclick="updateProductPrice('${p.id}')" class="bg-slate-900 dark:bg-rose-600 text-white text-xs font-bold px-3 rounded-lg shrink-0">Guardar</button>
            </div>
          </div>

          <div class="bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <label class="block text-xs font-bold text-slate-700 dark:text-slate-300">Costo Compra/u. (Bs.)</label>
            <div class="flex gap-1.5">
              <input id="costInput_${p.id}" type="number" step="0.1" min="0" value="${unitCost.toFixed(2)}" class="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-sm font-extrabold bg-white dark:bg-slate-900 text-amber-600 dark:text-amber-400" />
              <button type="button" onclick="updateProductCost('${p.id}')" class="bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold px-3 rounded-lg shrink-0">Costo</button>
            </div>
          </div>

          <div class="bg-slate-50 dark:bg-slate-800/70 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-slate-700 dark:text-slate-300">Stock:</span>
              <span class="text-base font-extrabold ${isLow ? 'text-amber-600' : 'text-emerald-600'}">${p.stock} u.</span>
            </div>
            <div class="flex gap-1.5">
              <input id="rectifyStockInput_${p.id}" type="text" inputmode="text"
                onkeydown="if(event.key==='Enter') rectifySingleProductStock('${p.id}')"
                placeholder="+2, -1 o stock..."
                class="w-full border border-slate-300 dark:border-slate-600 rounded-lg px-2 py-1.5 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
              <button type="button" onclick="rectifySingleProductStock('${p.id}')" class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-2.5 rounded-lg shrink-0">
                Ajustar
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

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
          ? Number((totalPrice / boughtUnits).toFixed(2))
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

let pendingCsvProducts = [];

function openCsvPreviewModal(products) {
  pendingCsvProducts = products;
  const modal = document.getElementById('csvPreviewModal');
  const tbody = document.getElementById('csvPreviewTableBody');
  const summary = document.getElementById('csvPreviewSummary');
  if (!modal || !tbody) return;

  if (summary) {
    summary.textContent = `${products.length} producto(s) listos. Costo/u. = Precio total ÷ Unidades compradas.`;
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
}

function closeCsvPreviewModal() {
  pendingCsvProducts = [];
  const modal = document.getElementById('csvPreviewModal');
  if (modal) modal.classList.add('hidden');
}

async function handleProductsCsvUpload(event) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const file = event.target?.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const products = parseProductsCsvText(text);

    if (products.length === 0) {
      showToast('El CSV no tiene filas válidas (revisa la columna nombre).');
      return;
    }

    openCsvPreviewModal(products);
  } catch (err) {
    console.error('Error leyendo CSV:', err);
    showToast('Error al procesar el archivo CSV.');
  } finally {
    event.target.value = '';
  }
}

async function confirmProductsCsvImport() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  if (!pendingCsvProducts.length) return showToast('No hay productos para importar.');

  try {
    const res = await fetch(`${API_BASE_URL}/products/import-csv`, {
      method: 'POST',
      headers: sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ products: pendingCsvProducts })
    });
    const data = await res.json();
    if (!res.ok) {
      return showToast(data.error || 'No se pudo importar el CSV.');
    }

    closeCsvPreviewModal();
    showToast(`Importados: ${data.inserted} nuevos y ${data.updated} actualizados.`);
    await fetchSellerBootstrap();
  } catch (err) {
    console.error('Error importando CSV:', err);
    showToast('Error al guardar los productos en el servidor.');
  }
}

function renderManualSalesForm() {
  document.getElementById('manualSalesForm').innerHTML = state.products.map(p => `
    <div class="flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
      <div>
        <p class="font-extrabold text-sm text-slate-900 dark:text-slate-100">${p.icon || '🥤'} ${p.name}</p>
        <p class="text-xs text-slate-500 dark:text-slate-400">Bs. ${Number(p.price).toFixed(2)} · Stock: <strong>${p.stock}</strong></p>
      </div>
      <input type="number" min="0" max="${p.stock}" value="0" data-product-id="${p.id}" oninput="updateManualPreview()" class="manual-qty-input w-20 border border-slate-300 dark:border-slate-600 rounded-xl px-2.5 py-2 text-center font-extrabold text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
    </div>
  `).join('');
  updateManualPreview();
}

function updateManualPreview() {
  let total = 0;
  document.querySelectorAll('.manual-qty-input').forEach(inp => {
    const qty = Math.max(0, parseInt(inp.value) || 0);
    const prod = state.products.find(p => p.id === inp.dataset.productId);
    if (prod) total += qty * Number(prod.price);
  });
  document.getElementById('manualPreviewTotal').textContent = `Bs. ${total.toFixed(2)}`;
}

async function saveManualSales() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const items = [];
  document.querySelectorAll('.manual-qty-input').forEach(inp => {
    const qty = Math.max(0, parseInt(inp.value) || 0);
    if (qty > 0) items.push({ productId: inp.dataset.productId, qty });
  });
  if (!items.length) return showToast('Ingresa al menos 1 unidad vendida.');

  const res = await fetch(`${API_BASE_URL}/sales/manual`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ items })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'Error al guardar');
  showToast('Venta en efectivo guardada en BD.');
  await fetchSellerBootstrap();
}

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

function uploadBlankCreditQR(event) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const file = event.target.files[0];
  if (!file) return;
  processQrFileToDataUrl(file, async (dataUrl, detected) => {
    const res = await fetch(`${API_BASE_URL}/settings`, {
      method: 'PUT',
      headers: sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ credit_qr_image: dataUrl })
    });
    if (!res.ok) return showToast('Error al guardar el QR general');
    showToast(detected ? 'QR general recortado y guardado.' : 'QR general guardado.');
    await fetchSellerBootstrap();
  });
}

async function removeBlankCreditQR() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  await fetch(`${API_BASE_URL}/settings`, {
    method: 'PUT',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ credit_qr_image: '' })
  });
  showToast('QR general eliminado.');
  await fetchSellerBootstrap();
}

async function patchProduct(id, payload) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const res = await fetch(`${API_BASE_URL}/products/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  });
  if (!res.ok) return showToast('Error al actualizar en BD');
  await fetchSellerBootstrap();
}

async function updateProductPrice(id) {
  const price = parseFloat(document.getElementById(`priceInput_${id}`).value);
  if (isNaN(price) || price <= 0) return showToast('Precio de venta inválido');
  await patchProduct(id, { price });
  showToast('Precio de venta actualizado en BD.');
}

async function updateProductCost(id) {
  const costVal = parseFloat(document.getElementById(`costInput_${id}`)?.value);
  if (Number.isNaN(costVal) || costVal < 0) return showToast('Costo unitario inválido');
  const res = await fetch(`${API_BASE_URL}/products/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ cost_price: costVal })
  });
  if (!res.ok) return showToast('Error al actualizar el costo');
  showToast('Costo unitario actualizado.');
  await fetchSellerBootstrap();
}

function openAddProductModal() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  document.getElementById('addProductModal').classList.remove('hidden');
}

function closeAddProductModal() {
  document.getElementById('addProductModal').classList.add('hidden');
}

async function addNewProduct() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const name = document.getElementById('newProdName').value.trim();
  const description = document.getElementById('newProdDesc').value.trim();
  const price = parseFloat(document.getElementById('newProdPrice').value);
  const costPrice = Math.max(0, parseFloat(document.getElementById('newProdCost')?.value) || 0);
  const stock = parseInt(document.getElementById('newProdStock').value);
  if (!name || isNaN(price) || price <= 0 || isNaN(stock) || stock < 0) return showToast('Completa bien los datos');

  const res = await fetch(`${API_BASE_URL}/products`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ name, description, price, costPrice, stock })
  });
  if (!res.ok) return showToast('Error al crear');
  if (document.getElementById('newProdCost')) document.getElementById('newProdCost').value = '';
  closeAddProductModal();
  showToast('Variedad agregada.');
  await fetchSellerBootstrap();
}

async function deleteProduct(id) {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  if (!confirm('¿Eliminar esta variedad?')) return;
  await fetch(`${API_BASE_URL}/products/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: sellerHeaders()
  });
  await fetchSellerBootstrap();
}