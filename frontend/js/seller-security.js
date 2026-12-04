let draftRecoveryEmails = [];
let editingEmailIndex = null;
let hasUnsavedEmailChanges = false;

function writeSellerPinStorage(pinValue) {
  if (window.wuuSafeStorage && typeof window.wuuSafeStorage.set === 'function') {
    window.wuuSafeStorage.set('wuu_seller_pin', pinValue);
    return;
  }
  try {
    sessionStorage.setItem('wuu_seller_pin', pinValue);
  } catch (_) {}
}

function openSellerPinModal() {
  showPinLoginStep();
  document.getElementById('sellerPinInput').value = '';
  document.getElementById('sellerPinModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('sellerPinInput').focus(), 50);
}

function closeSellerPinModal() {
  document.getElementById('sellerPinModal').classList.add('hidden');
}

function showPinLoginStep() {
  document.getElementById('pinLoginStep').classList.remove('hidden');
  document.getElementById('pinRecoveryStep').classList.add('hidden');
}

function showPinRecoveryStep() {
  document.getElementById('pinLoginStep').classList.add('hidden');
  document.getElementById('pinRecoveryStep').classList.remove('hidden');
  document.getElementById('recoverConfirmFields').classList.add('hidden');
  document.getElementById('recoverCodeInput').value = '';
  document.getElementById('recoverNewPinInput').value = '';
}

async function verifySellerPin() {
  const pin = document.getElementById('sellerPinInput').value.trim();
  if (!pin) return showToast('Escribe tu PIN.');
  try {
    const res = await fetch(`${API_BASE_URL}/seller/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });
    if (!res.ok) return showToast('PIN incorrecto.');
    sellerPin = pin;
    writeSellerPinStorage(pin);
    isSellerUnlocked = true;
    closeSellerPinModal();
    applyRoleView();
    await fetchSellerBootstrap();
  } catch {
    showToast('Error al validar el PIN.');
  }
}

async function requestPinResetCode() {
  const email = document.getElementById('recoverEmailInput').value.trim();
  if (!email) return showToast('Ingresa uno de tus correos registrados.');

  const btn = document.getElementById('sendRecoveryCodeBtn');
  btn.disabled = true;
  btn.textContent = 'Enviando...';

  try {
    const res = await fetch(`${API_BASE_URL}/seller/request-pin-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (!res.ok) return showToast(data.error || 'No se pudo enviar el código.');

    document.getElementById('recoverConfirmFields').classList.remove('hidden');
    showToast('Código enviado. Revisa tu bandeja o spam.');
  } catch {
    showToast('Error de conexión al enviar el correo.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Enviar código al correo';
  }
}

async function confirmPinReset() {
  const email = document.getElementById('recoverEmailInput').value.trim();
  const code = document.getElementById('recoverCodeInput').value.trim();
  const newPin = document.getElementById('recoverNewPinInput').value.trim();

  if (!code || newPin.length < 4) {
    return showToast('Ingresa el código de 6 dígitos y el nuevo PIN.');
  }

  const res = await fetch(`${API_BASE_URL}/seller/confirm-pin-reset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code, newPin })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'No se pudo restablecer el PIN.');

  showPinLoginStep();
  document.getElementById('sellerPinInput').value = newPin;
  showToast('PIN actualizado. Ya puedes entrar.');
}

function getSavedEmailsFromState() {
  if (Array.isArray(state.settings?.recovery_emails)) {
    return [...state.settings.recovery_emails];
  }
  if (state.settings?.recovery_email) {
    return [state.settings.recovery_email];
  }
  return [];
}

function updateUnsavedEmailsBadge() {
  const notice = document.getElementById('unsavedEmailsNotice');
  const countBadge = document.getElementById('recoveryEmailsCount');
  const savedCount = getSavedEmailsFromState().length;

  if (notice) {
    notice.classList.toggle('hidden', !hasUnsavedEmailChanges);
  }
  if (countBadge) {
    countBadge.textContent = hasUnsavedEmailChanges
      ? `${draftRecoveryEmails.length} en borrador (${savedCount} en BD)`
      : `${draftRecoveryEmails.length} guardado(s)`;
  }
}

function renderRecoveryEmailsList() {
  const box = document.getElementById('recoveryEmailsList');
  if (!box) return;

  updateUnsavedEmailsBadge();

  if (!draftRecoveryEmails.length) {
    box.innerHTML = `
      <div class="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-3 text-center text-xs text-slate-400">
        No hay correos en la lista. Escribe uno abajo y pulsa "+ Agregar correo".
      </div>
    `;
    return;
  }

  box.innerHTML = draftRecoveryEmails.map((email, idx) => {
    if (editingEmailIndex === idx) {
      return `
        <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-300 dark:border-indigo-800 rounded-xl p-2.5">
          <input id="editEmailInput_${idx}" type="email" value="${email}"
            onkeydown="if(event.key==='Enter'){ event.preventDefault(); confirmEditRecoveryEmail(${idx}); } if(event.key==='Escape'){ cancelEditRecoveryEmail(); }"
            class="flex-1 border border-indigo-300 dark:border-indigo-700 rounded-lg px-2.5 py-1.5 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100" />
          <div class="flex gap-1.5 justify-end">
            <button type="button" onclick="confirmEditRecoveryEmail(${idx})"
              class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] px-3 py-1.5 rounded-lg">
              Listo
            </button>
            <button type="button" onclick="cancelEditRecoveryEmail()"
              class="bg-white dark:bg-slate-800 hover:bg-slate-100 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 font-bold text-[11px] px-2.5 py-1.5 rounded-lg">
              Cancelar
            </button>
          </div>
        </div>
      `;
    }

    return `
      <div class="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 text-xs">
        <div class="flex items-center gap-2 min-w-0">
          <span class="font-bold text-slate-800 dark:text-slate-200 truncate">${email}</span>
          ${idx === 0
            ? '<span class="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full shrink-0">Principal</span>'
            : '<span class="text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-full shrink-0">Secundario</span>'}
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button type="button" onclick="startEditRecoveryEmail(${idx})"
            class="text-indigo-600 dark:text-indigo-400 hover:underline font-bold text-[11px]">
            Editar
          </button>
          <button type="button" onclick="removeRecoveryEmailFromList(${idx})"
            class="text-rose-600 dark:text-rose-400 hover:underline font-bold text-[11px]">
            Eliminar
          </button>
        </div>
      </div>
    `;
  }).join('');

  if (editingEmailIndex !== null) {
    setTimeout(() => {
      const inp = document.getElementById(`editEmailInput_${editingEmailIndex}`);
      if (inp) { inp.focus(); inp.select(); }
    }, 20);
  }
}

function addRecoveryEmailToList() {
  const inp = document.getElementById('newRecoveryEmailInput');
  const email = (inp?.value || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return showToast('Escribe un correo electrónico válido.');
  }
  if (draftRecoveryEmails.includes(email)) {
    return showToast('Ese correo ya está en la lista.');
  }
  draftRecoveryEmails.push(email);
  hasUnsavedEmailChanges = true;
  inp.value = '';
  renderRecoveryEmailsList();
  showToast('Agregado a la lista. Confirma con tu PIN y pulsa "Guardar Lista".');
}

function startEditRecoveryEmail(index) {
  editingEmailIndex = index;
  renderRecoveryEmailsList();
}

function cancelEditRecoveryEmail() {
  editingEmailIndex = null;
  renderRecoveryEmailsList();
}

function confirmEditRecoveryEmail(index) {
  const inp = document.getElementById(`editEmailInput_${index}`);
  const nextEmail = (inp?.value || '').trim().toLowerCase();
  if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
    return showToast('Escribe un correo electrónico válido.');
  }
  const duplicate = draftRecoveryEmails.some((item, i) => i !== index && item === nextEmail);
  if (duplicate) {
    return showToast('Ese correo ya figura en otra fila de la lista.');
  }
  draftRecoveryEmails[index] = nextEmail;
  editingEmailIndex = null;
  hasUnsavedEmailChanges = true;
  renderRecoveryEmailsList();
  showToast('Correo editado en la lista. Pulsa "Guardar Lista" para confirmar.');
}

function removeRecoveryEmailFromList(index) {
  draftRecoveryEmails.splice(index, 1);
  if (editingEmailIndex === index) editingEmailIndex = null;
  hasUnsavedEmailChanges = true;
  renderRecoveryEmailsList();
  showToast('Correo quitado de la lista. Pulsa "Guardar Lista" para confirmar.');
}

function revertRecoveryEmailsDraft() {
  draftRecoveryEmails = getSavedEmailsFromState();
  editingEmailIndex = null;
  hasUnsavedEmailChanges = false;
  renderRecoveryEmailsList();
  showToast('Lista restaurada a lo guardado en la base de datos.');
}

async function saveRecoveryEmails() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  if (editingEmailIndex !== null) {
    confirmEditRecoveryEmail(editingEmailIndex);
    if (editingEmailIndex !== null) return;
  }

  const currentPin = document.getElementById('emailsConfirmPinInput').value.trim();
  if (!currentPin) {
    return showToast('Escribe tu PIN actual para guardar la lista de correos.');
  }

  const res = await fetch(`${API_BASE_URL}/seller/recovery-emails`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ currentPin, emails: draftRecoveryEmails })
  });
  const data = await res.json();
  if (!res.ok) {
    return showToast(data.error || 'No se pudieron guardar los correos.');
  }

  state.settings.recovery_emails = Array.isArray(data.recovery_emails) ? data.recovery_emails : [...draftRecoveryEmails];
  state.settings.recovery_email = state.settings.recovery_emails[0] || '';
  draftRecoveryEmails = [...state.settings.recovery_emails];
  hasUnsavedEmailChanges = false;
  document.getElementById('emailsConfirmPinInput').value = '';
  renderRecoveryEmailsList();
  showToast(`Guardado en BD (${draftRecoveryEmails.length} correo(s)).`);
}

async function changeSellerPin() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const currentPin = document.getElementById('cfgCurrentPin').value.trim();
  const newPin = document.getElementById('cfgNewPin').value.trim();

  if (!currentPin || newPin.length < 4) {
    return showToast('Escribe tu PIN actual y un nuevo PIN de al menos 4 dígitos.');
  }

  const res = await fetch(`${API_BASE_URL}/seller/change-pin`, {
    method: 'POST',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ currentPin, newPin })
  });
  const data = await res.json();
  if (!res.ok) return showToast(data.error || 'No se pudo cambiar el PIN.');

  sellerPin = newPin;
  writeSellerPinStorage(newPin);
  document.getElementById('cfgCurrentPin').value = '';
  document.getElementById('cfgNewPin').value = '';
  showToast('PIN actualizado correctamente.');
  await fetchSellerBootstrap();
}

function renderSettingsForm() {
  document.getElementById('cfgOwnerName').value = state.settings.owner_name || '';
  document.getElementById('cfgBankName').value = state.settings.bank_name || '';
  document.getElementById('cfgAccountNumber').value = state.settings.account_number || '';
  document.getElementById('cfgLowStockLimit').value = state.settings.low_stock_limit || 5;

  const accessInput = document.getElementById('appAccessUrlInput');
  if (accessInput) {
    const curVal = accessInput.value.trim();
    const isLocalOrEmpty = !curVal || /localhost|127\.0\.0\.1|file:/i.test(curVal);
    if (isLocalOrEmpty && window.location.origin && /^https?:/i.test(window.location.origin)) {
      accessInput.value = window.location.origin;
    }
  }

  if (!hasUnsavedEmailChanges) {
    draftRecoveryEmails = getSavedEmailsFromState();
    editingEmailIndex = null;
  }
  renderRecoveryEmailsList();

  const qrImg = document.getElementById('settingsCreditQrImg');
  const qrEmpty = document.getElementById('settingsCreditQrEmpty');
  const removeBtn = document.getElementById('removeCreditQrBtn');
  if (state.settings.credit_qr_image) {
    qrImg.src = state.settings.credit_qr_image;
    qrImg.classList.remove('hidden');
    qrEmpty.classList.add('hidden');
    removeBtn.classList.remove('hidden');
  } else {
    qrImg.classList.add('hidden');
    qrEmpty.classList.remove('hidden');
    removeBtn.classList.add('hidden');
  }
}

async function saveSettings() {
  if (!isSellerUnlocked) return showToast('Acceso restringido al vendedor.');
  const payload = {
    owner_name: document.getElementById('cfgOwnerName').value.trim(),
    bank_name: document.getElementById('cfgBankName').value.trim(),
    account_number: document.getElementById('cfgAccountNumber').value.trim(),
    low_stock_limit: parseInt(document.getElementById('cfgLowStockLimit').value) || 5
  };
  await fetch(`${API_BASE_URL}/settings`, {
    method: 'PUT',
    headers: sellerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload)
  });
  showToast('Configuración guardada en BD.');
  await fetchSellerBootstrap();
}

function generateAppAccessQR() {
  if (!isSellerUnlocked) return showToast('Solo el vendedor puede generar el QR.');
  const url = document.getElementById('appAccessUrlInput').value.trim();
  const box = document.getElementById('appAccessQrBox');
  if (!url) return showToast('Ingresa la URL de acceso.');
  box.innerHTML = '';
  if (window.QRCode) {
    new QRCode(box, {
      text: url,
      width: 220,
      height: 220
    });
  }
}

function downloadAppAccessQR() {
  if (!isSellerUnlocked) return showToast('Solo el vendedor puede descargar el QR.');
  const box = document.getElementById('appAccessQrBox');
  const img = box.querySelector('img');
  const canvas = box.querySelector('canvas');
  let dataUrl = '';
  if (img && img.src) dataUrl = img.src;
  else if (canvas) dataUrl = canvas.toDataURL('image/png');
  else return showToast('Primero genera el QR.');

  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = 'Wuu_Soda_Acceso_Cliente.png';
  a.click();
}