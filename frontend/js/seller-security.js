(() => {
  if (window.__wuuSellerSecurityLoaded) return;
  window.__wuuSellerSecurityLoaded = true;

  let draftRecoveryEmails = [];
  let editingEmailIndex = null;
  let hasUnsavedEmailChanges = false;

  function notifySec(keyOrText, params = {}, type = 'info') {
    if (typeof window.wuuNotify === 'function') {
      return window.wuuNotify(keyOrText, params, type);
    }
    if (typeof window.showToast === 'function') {
      return window.showToast(keyOrText, params, type);
    }
  }

  function writeSellerPinStorage(pinValue) {
    if (window.wuuSafeStorage && typeof window.wuuSafeStorage.set === 'function') {
      window.wuuSafeStorage.set('wuu_seller_pin', pinValue);
      return;
    }
    try {
      sessionStorage.setItem('wuu_seller_pin', pinValue);
    } catch (_) {}
  }

  window.openSellerPinModal = function openSellerPinModal() {
    window.showPinLoginStep();
    const pinInput = document.getElementById('sellerPinInput');
    if (pinInput) pinInput.value = '';
    document.getElementById('sellerPinModal')?.classList.remove('hidden');
    setTimeout(() => pinInput?.focus(), 50);
  };

  window.closeSellerPinModal = function closeSellerPinModal() {
    document.getElementById('sellerPinModal')?.classList.add('hidden');
  };

  window.showPinLoginStep = function showPinLoginStep() {
    document.getElementById('pinLoginStep')?.classList.remove('hidden');
    document.getElementById('pinRecoveryStep')?.classList.add('hidden');
  };

  window.showPinRecoveryStep = function showPinRecoveryStep() {
    document.getElementById('pinLoginStep')?.classList.add('hidden');
    document.getElementById('pinRecoveryStep')?.classList.remove('hidden');
    document.getElementById('recoverConfirmFields')?.classList.add('hidden');
    const codeInp = document.getElementById('recoverCodeInput');
    const newPinInp = document.getElementById('recoverNewPinInput');
    if (codeInp) codeInp.value = '';
    if (newPinInp) newPinInp.value = '';
  };

  window.verifySellerPin = async function verifySellerPin() {
    const pin = (document.getElementById('sellerPinInput')?.value || '').trim();
    if (!pin) return notifySec('Escribe tu PIN.', {}, 'warn');
    try {
      const res = await fetch(`${window.API_BASE_URL}/seller/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin })
      });
      if (!res.ok) return notifySec('PIN incorrecto.', {}, 'error');
      window.sellerPin = pin;
      writeSellerPinStorage(pin);
      window.isSellerUnlocked = true;
      window.closeSellerPinModal();
      window.applyRoleView();
      await window.fetchSellerBootstrap();
    } catch {
      notifySec('Error al validar el PIN.', {}, 'error');
    }
  };

  window.requestPinResetCode = async function requestPinResetCode() {
    const email = (document.getElementById('recoverEmailInput')?.value || '').trim();
    if (!email) return notifySec('Ingresa uno de tus correos registrados.', {}, 'warn');

    const btn = document.getElementById('sendRecoveryCodeBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Enviando...';
    }

    try {
      const res = await fetch(`${window.API_BASE_URL}/seller/request-pin-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await res.json();
      if (!res.ok) return notifySec(data.error || 'No se pudo enviar el código.', {}, 'error');

      document.getElementById('recoverConfirmFields')?.classList.remove('hidden');
      notifySec('Código enviado. Revisa tu bandeja o spam.', {}, 'info');
    } catch {
      notifySec('Error de conexión al enviar el correo.', {}, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Enviar código al correo';
      }
    }
  };

  window.confirmPinReset = async function confirmPinReset() {
    const email = (document.getElementById('recoverEmailInput')?.value || '').trim();
    const code = (document.getElementById('recoverCodeInput')?.value || '').trim();
    const newPin = (document.getElementById('recoverNewPinInput')?.value || '').trim();

    if (!code || newPin.length < 4) {
      return notifySec('Ingresa el código de 6 dígitos y el nuevo PIN.', {}, 'warn');
    }

    const res = await fetch(`${window.API_BASE_URL}/seller/confirm-pin-reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, newPin })
    });
    const data = await res.json();
    if (!res.ok) return notifySec(data.error || 'No se pudo restablecer el PIN.', {}, 'error');

    window.showPinLoginStep();
    const pinInput = document.getElementById('sellerPinInput');
    if (pinInput) pinInput.value = newPin;
    notifySec('PIN actualizado. Ya puedes entrar.', {}, 'info');
  };

  function getSavedEmailsFromState() {
    if (Array.isArray(window.state?.settings?.recovery_emails)) {
      return [...window.state.settings.recovery_emails];
    }
    if (window.state?.settings?.recovery_email) {
      return [window.state.settings.recovery_email];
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

  window.renderRecoveryEmailsList = function renderRecoveryEmailsList() {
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
  };

  window.addRecoveryEmailToList = function addRecoveryEmailToList() {
    const inp = document.getElementById('newRecoveryEmailInput');
    const email = (inp?.value || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return notifySec('Escribe un correo electrónico válido.', {}, 'warn');
    }
    if (draftRecoveryEmails.includes(email)) {
      return notifySec('Ese correo ya está en la lista.', {}, 'warn');
    }
    draftRecoveryEmails.push(email);
    hasUnsavedEmailChanges = true;
    if (inp) inp.value = '';
    window.renderRecoveryEmailsList();
    notifySec('Agregado a la lista. Confirma con tu PIN y pulsa "Guardar Lista".', {}, 'info');
  };

  window.startEditRecoveryEmail = function startEditRecoveryEmail(index) {
    editingEmailIndex = index;
    window.renderRecoveryEmailsList();
  };

  window.cancelEditRecoveryEmail = function cancelEditRecoveryEmail() {
    editingEmailIndex = null;
    window.renderRecoveryEmailsList();
  };

  window.confirmEditRecoveryEmail = function confirmEditRecoveryEmail(index) {
    const inp = document.getElementById(`editEmailInput_${index}`);
    const nextEmail = (inp?.value || '').trim().toLowerCase();
    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      return notifySec('Escribe un correo electrónico válido.', {}, 'warn');
    }
    const duplicate = draftRecoveryEmails.some((item, i) => i !== index && item === nextEmail);
    if (duplicate) {
      return notifySec('Ese correo ya figura en otra fila de la lista.', {}, 'warn');
    }
    draftRecoveryEmails[index] = nextEmail;
    editingEmailIndex = null;
    hasUnsavedEmailChanges = true;
    window.renderRecoveryEmailsList();
    notifySec('Correo editado en la lista. Pulsa "Guardar Lista" para confirmar.', {}, 'info');
  };

  window.removeRecoveryEmailFromList = function removeRecoveryEmailFromList(index) {
    draftRecoveryEmails.splice(index, 1);
    if (editingEmailIndex === index) editingEmailIndex = null;
    hasUnsavedEmailChanges = true;
    window.renderRecoveryEmailsList();
    notifySec('Correo quitado de la lista. Pulsa "Guardar Lista" para confirmar.', {}, 'warn');
  };

  window.revertRecoveryEmailsDraft = function revertRecoveryEmailsDraft() {
    draftRecoveryEmails = getSavedEmailsFromState();
    editingEmailIndex = null;
    hasUnsavedEmailChanges = false;
    window.renderRecoveryEmailsList();
    notifySec('Lista restaurada a lo guardado en la base de datos.', {}, 'info');
  };

  window.saveRecoveryEmails = async function saveRecoveryEmails() {
    if (!window.isSellerUnlocked) return notifySec('sellerRestricted', {}, 'error');
    if (editingEmailIndex !== null) {
      window.confirmEditRecoveryEmail(editingEmailIndex);
      if (editingEmailIndex !== null) return;
    }

    const currentPin = (document.getElementById('emailsConfirmPinInput')?.value || '').trim();
    if (!currentPin) {
      return notifySec('Escribe tu PIN actual para guardar la lista de correos.', {}, 'warn');
    }

    const res = await fetch(`${window.API_BASE_URL}/seller/recovery-emails`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ currentPin, emails: draftRecoveryEmails })
    });
    const data = await res.json();
    if (!res.ok) {
      return notifySec(data.error || 'No se pudieron guardar los correos.', {}, 'error');
    }

    window.state.settings.recovery_emails = Array.isArray(data.recovery_emails) ? data.recovery_emails : [...draftRecoveryEmails];
    window.state.settings.recovery_email = window.state.settings.recovery_emails[0] || '';
    draftRecoveryEmails = [...window.state.settings.recovery_emails];
    hasUnsavedEmailChanges = false;
    const pinConfirm = document.getElementById('emailsConfirmPinInput');
    if (pinConfirm) pinConfirm.value = '';
    window.renderRecoveryEmailsList();
    notifySec(`Guardado en BD (${draftRecoveryEmails.length} correo(s)).`, {}, 'info');
  };

  window.changeSellerPin = async function changeSellerPin() {
    if (!window.isSellerUnlocked) return notifySec('sellerRestricted', {}, 'error');
    const currentPin = (document.getElementById('cfgCurrentPin')?.value || '').trim();
    const newPin = (document.getElementById('cfgNewPin')?.value || '').trim();

    if (!currentPin || newPin.length < 4) {
      return notifySec('Escribe tu PIN actual y un nuevo PIN de al menos 4 dígitos.', {}, 'warn');
    }

    const res = await fetch(`${window.API_BASE_URL}/seller/change-pin`, {
      method: 'POST',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ currentPin, newPin })
    });
    const data = await res.json();
    if (!res.ok) return notifySec(data.error || 'No se pudo cambiar el PIN.', {}, 'error');

    window.sellerPin = newPin;
    writeSellerPinStorage(newPin);
    const curInp = document.getElementById('cfgCurrentPin');
    const newInp = document.getElementById('cfgNewPin');
    if (curInp) curInp.value = '';
    if (newInp) newInp.value = '';
    notifySec('PIN actualizado correctamente.', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.renderSettingsForm = function renderSettingsForm() {
    const ownerEl = document.getElementById('cfgOwnerName');
    const bankEl = document.getElementById('cfgBankName');
    const accEl = document.getElementById('cfgAccountNumber');
    const stockEl = document.getElementById('cfgLowStockLimit');

    const settings = window.state?.settings || {};
    if (ownerEl) ownerEl.value = settings.owner_name || '';
    if (bankEl) bankEl.value = settings.bank_name || '';
    if (accEl) accEl.value = settings.account_number || '';
    if (stockEl) stockEl.value = settings.low_stock_limit || 5;

    const accessInput = document.getElementById('appAccessUrlInput');
    if (accessInput) {
      const curVal = accessInput.value.trim();
      const isLocalOrEmpty = !curVal || /localhost|127\.0\.0\.1|file:/i.test(curVal);
      if (isLocalOrEmpty && window.location.origin && /^https?:/i.test(window.location.origin)) {
        accessInput.value = window.location.origin.slice(0, 180);
      }
    }

    if (!hasUnsavedEmailChanges) {
      draftRecoveryEmails = getSavedEmailsFromState();
      editingEmailIndex = null;
    }
    window.renderRecoveryEmailsList();

    const qrImg = document.getElementById('settingsCreditQrImg');
    const qrEmpty = document.getElementById('settingsCreditQrEmpty');
    const removeBtn = document.getElementById('removeCreditQrBtn');
    if (qrImg && qrEmpty && removeBtn) {
      if (settings.credit_qr_image) {
        qrImg.src = settings.credit_qr_image;
        qrImg.classList.remove('hidden');
        qrEmpty.classList.add('hidden');
        removeBtn.classList.remove('hidden');
      } else {
        qrImg.classList.add('hidden');
        qrEmpty.classList.remove('hidden');
        removeBtn.classList.add('hidden');
      }
    }
  };

  window.saveSettings = async function saveSettings() {
    if (!window.isSellerUnlocked) return notifySec('sellerRestricted', {}, 'error');
    const payload = {
      owner_name: (document.getElementById('cfgOwnerName')?.value || '').trim(),
      bank_name: (document.getElementById('cfgBankName')?.value || '').trim(),
      account_number: (document.getElementById('cfgAccountNumber')?.value || '').trim(),
      low_stock_limit: parseInt(document.getElementById('cfgLowStockLimit')?.value, 10) || 5
    };
    const res = await fetch(`${window.API_BASE_URL}/settings`, {
      method: 'PUT',
      headers: window.sellerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    });
    if (!res.ok) return notifySec('Error al guardar configuración.', {}, 'error');
    notifySec('Configuración guardada en BD.', {}, 'info');
    await window.fetchSellerBootstrap();
  };

  window.generateAppAccessQR = function generateAppAccessQR() {
    if (!window.isSellerUnlocked) return notifySec('Solo el vendedor puede generar el QR.', {}, 'error');
    const rawUrl = (document.getElementById('appAccessUrlInput')?.value || '').trim();
    const box = document.getElementById('appAccessQrBox');
    if (!rawUrl) return notifySec('Ingresa la URL de acceso.', {}, 'warn');
    if (!box) return;

    const safeUrl = rawUrl.slice(0, 260);
    if (rawUrl.length > 260) {
      notifySec('La URL era muy larga y se recortó para generar el QR.', {}, 'warn');
    }

    box.innerHTML = '';
    if (window.QRCode) {
      try {
        new QRCode(box, {
          text: safeUrl,
          width: 220,
          height: 220,
          correctLevel: QRCode.CorrectLevel.M
        });
      } catch (err) {
        console.warn('[QR acceso] No se pudo generar el QR:', err);
        notifySec('No se pudo generar el QR con ese texto.', {}, 'error');
      }
    }
  };

  window.downloadAppAccessQR = function downloadAppAccessQR() {
    if (!window.isSellerUnlocked) return notifySec('Solo el vendedor puede descargar el QR.', {}, 'error');
    const box = document.getElementById('appAccessQrBox');
    if (!box) return;
    const img = box.querySelector('img');
    const canvas = box.querySelector('canvas');
    let dataUrl = '';
    if (img && img.src) dataUrl = img.src;
    else if (canvas) dataUrl = canvas.toDataURL('image/png');
    else return notifySec('Primero genera el QR.', {}, 'warn');

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'Wuu_Soda_Acceso_Cliente.png';
    a.click();
  };
})();