const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const SELLER_PIN = String(process.env.SELLER_PIN || '1234');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const defaultDb = {
  products: [
    {
      id: 'prod-1',
      name: 'Soda Clásica',
      description: 'Refrescante y burbujeante',
      price: 5,
      cost_price: 2.5,
      stock: 20,
      icon: '🥤',
      color: 'from-rose-500 to-red-600'
    }
  ],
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

const pinResetCodes = new Map();

function formatNow() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return {
    created_at: now.toISOString(),
    date_str: `${y}-${m}-${d}`,
    time_str: `${hh}:${mm}`
  };
}

function loadDb() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DB_FILE)) {
      fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb, null, 2), 'utf8');
      return structuredClone(defaultDb);
    }
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(defaultDb),
      ...parsed,
      products: Array.isArray(parsed.products) ? parsed.products : defaultDb.products,
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      purchases: Array.isArray(parsed.purchases) ? parsed.purchases : [],
      credits: Array.isArray(parsed.credits) ? parsed.credits : [],
      settings: {
        ...defaultDb.settings,
        ...(parsed.settings || {})
      }
    };
  } catch (err) {
    console.error('[DB load error]:', err);
    return structuredClone(defaultDb);
  }
}

function saveDb(currentDb) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(currentDb, null, 2), 'utf8');
  } catch (err) {
    console.error('[DB save error]:', err);
  }
}

let db = loadDb();
const wsClients = new Set();

function encodeWsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  if (len < 126) {
    return Buffer.concat([Buffer.from([0x81, len]), payload]);
  }
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payload]);
}

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  const frame = encodeWsTextFrame(msg);
  for (const socket of wsClients) {
    try {
      socket.write(frame);
    } catch (_) {
      wsClients.delete(socket);
    }
  }
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-seller-pin'
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > 8 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function getActivePin() {
  return String(db.settings?.seller_pin || SELLER_PIN);
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, x-seller-pin'
    });
    return res.end();
  }

  if (req.method === 'GET' && urlPath === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'wuu-soda-backend' });
  }

  if (req.method === 'GET' && urlPath === '/api/public/catalog') {
    const safeSettings = { ...(db.settings || defaultDb.settings) };
    delete safeSettings.seller_pin;
    return sendJson(res, 200, {
      products: db.products || [],
      settings: safeSettings
    });
  }

  if (req.method === 'POST' && urlPath === '/api/seller/auth') {
    try {
      const body = await readJsonBody(req);
      const candidatePin = String(body.pin ?? req.headers['x-seller-pin'] ?? '');
      if (candidatePin && candidatePin === getActivePin()) {
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 401, { error: 'PIN incorrecto' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/seller/request-pin-reset') {
    try {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const allowed = (db.settings?.recovery_emails || []).map(e => String(e).toLowerCase());
      if (!email || (allowed.length > 0 && !allowed.includes(email))) {
        return sendJson(res, 400, { error: 'Correo no registrado para recuperación.' });
      }
      const code = String(Math.floor(100000 + Math.random() * 900000));
      pinResetCodes.set(email, code);
      console.log(`[PIN RESET CODE] ${email}: ${code}`);
      return sendJson(res, 200, { ok: true, devCode: code });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/seller/confirm-pin-reset') {
    try {
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const code = String(body.code || '').trim();
      const newPin = String(body.newPin || '').trim();
      const savedCode = pinResetCodes.get(email);
      if (!savedCode || savedCode !== code) {
        return sendJson(res, 400, { error: 'Código inválido o vencido.' });
      }
      if (newPin.length < 4) {
        return sendJson(res, 400, { error: 'El PIN debe tener al menos 4 caracteres.' });
      }
      db.settings = { ...(db.settings || defaultDb.settings), seller_pin: newPin };
      pinResetCodes.delete(email);
      saveDb(db);
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && urlPath === '/api/sales') {
    try {
      const body = await readJsonBody(req);
      const prodId = body.productId || body.product_id;
      const qty = Math.max(1, Number(body.qty || 1));
      const prod = prodId ? db.products.find((p) => p.id === prodId) : null;
      if (prod && Number(prod.stock || 0) < qty) {
        return sendJson(res, 400, { error: 'Stock insuficiente' });
      }

      const unitPrice =
        body.unit_price !== undefined && !Number.isNaN(Number(body.unit_price))
          ? Number(body.unit_price)
          : Number(prod?.price || 0);
      const total =
        body.total !== undefined && !Number.isNaN(Number(body.total)) && Number(body.total) > 0
          ? Number(body.total)
          : Number((unitPrice * qty).toFixed(2));

      const nowMeta = formatNow();
      const sale = {
        id: `sale-${Date.now()}`,
        product_id: prodId || '',
        product_name: prod?.name || body.product_name || 'Soda',
        qty,
        unit_price: unitPrice,
        unit_cost: Number(prod?.cost_price || body.unit_cost || 0),
        total,
        method: body.method || 'Efectivo',
        ...nowMeta
      };

      if (prod) {
        prod.stock = Math.max(0, Number(prod.stock || 0) - qty);
      }

      db.sales.unshift(sale);
      saveDb(db);
      broadcast({ type: 'stock_updated' });
      return sendJson(res, 201, sale);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (urlPath.startsWith('/api/')) {
    const pin = String(req.headers['x-seller-pin'] || '');
    if (pin !== getActivePin()) {
      return sendJson(res, 401, { error: 'PIN de vendedor inválido' });
    }

    if (req.method === 'GET' && urlPath === '/api/bootstrap') {
      return sendJson(res, 200, db);
    }

    if (req.method === 'POST' && urlPath === '/api/seller/change-pin') {
      try {
        const body = await readJsonBody(req);
        const currentPin = String(body.currentPin || '');
        const newPin = String(body.newPin || '');
        if (currentPin !== getActivePin()) {
          return sendJson(res, 401, { error: 'PIN actual incorrecto.' });
        }
        if (newPin.length < 4) {
          return sendJson(res, 400, { error: 'El nuevo PIN debe tener al menos 4 caracteres.' });
        }
        db.settings = { ...(db.settings || defaultDb.settings), seller_pin: newPin };
        saveDb(db);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/seller/recovery-emails') {
      try {
        const body = await readJsonBody(req);
        const currentPin = String(body.currentPin || '');
        if (currentPin !== getActivePin()) {
          return sendJson(res, 401, { error: 'PIN incorrecto.' });
        }
        const emails = Array.isArray(body.emails)
          ? body.emails.map(e => String(e).trim().toLowerCase()).filter(Boolean)
          : [];
        db.settings = {
          ...(db.settings || defaultDb.settings),
          recovery_emails: emails,
          recovery_email: emails[0] || ''
        };
        saveDb(db);
        return sendJson(res, 200, { ok: true, recovery_emails: emails });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/products') {
      try {
        const body = await readJsonBody(req);
        const product = {
          id: body.id || `prod-${Date.now()}`,
          name: String(body.name || 'Soda').trim(),
          description: String(body.description || '').trim(),
          price: Number(body.price || 0),
          cost_price: Number(body.costPrice ?? body.cost_price ?? 0),
          stock: Number(body.stock || 0),
          icon: body.icon || '🥤',
          color: body.color || 'from-rose-500 to-red-600'
        };
        db.products.push(product);
        saveDb(db);
        broadcast({ type: 'catalog_updated' });
        return sendJson(res, 201, product);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/products/import-csv') {
      try {
        const body = await readJsonBody(req);
        const list = Array.isArray(body.products) ? body.products : [];
        let inserted = 0;
        let updated = 0;

        for (const item of list) {
          const existing = db.products.find(
            p => String(p.name || '').trim().toLowerCase() === String(item.name || '').trim().toLowerCase()
          );
          if (existing) {
            existing.stock = Number(item.stock ?? existing.stock ?? 0);
            if (item.price !== null && item.price !== undefined && Number(item.price) > 0) {
              existing.price = Number(item.price);
            }
            if (item.unit_cost !== undefined && Number(item.unit_cost) >= 0) {
              existing.cost_price = Number(item.unit_cost);
            }
            if (item.description) existing.description = item.description;
            updated += 1;
          } else {
            db.products.push({
              id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: String(item.name).trim(),
              description: String(item.description || '').trim(),
              price: Number(item.price || 5),
              cost_price: Number(item.unit_cost || 0),
              stock: Number(item.stock || 0),
              icon: item.icon || '🥤',
              color: 'from-rose-500 to-red-600'
            });
            inserted += 1;
          }
        }

        saveDb(db);
        broadcast({ type: 'catalog_updated' });
        return sendJson(res, 200, { ok: true, inserted, updated });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (urlPath.startsWith('/api/products/')) {
      const prodId = decodeURIComponent(urlPath.replace('/api/products/', ''));
      const idx = db.products.findIndex(p => p.id === prodId);
      if (idx === -1) return sendJson(res, 404, { error: 'Producto no encontrado' });

      if (req.method === 'PATCH') {
        try {
          const body = await readJsonBody(req);
          db.products[idx] = { ...db.products[idx], ...body };
          saveDb(db);
          broadcast({ type: 'catalog_updated' });
          return sendJson(res, 200, db.products[idx]);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === 'DELETE') {
        db.products.splice(idx, 1);
        saveDb(db);
        broadcast({ type: 'catalog_updated' });
        return sendJson(res, 200, { ok: true });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/purchases') {
      try {
        const body = await readJsonBody(req);
        const prodId = body.productId || body.product_id;
        const qty = Math.max(1, Number(body.qty || 1));
        const totalCost = Number(body.totalCost ?? body.total_cost ?? body.total ?? 0);
        const unitCost = Number((totalCost / qty).toFixed(2));
        const prod = prodId ? db.products.find((p) => p.id === prodId) : null;
        const nowMeta = formatNow();

        const purchase = {
          id: `purch-${Date.now()}`,
          product_id: prodId || '',
          product_name: prod?.name || body.product_name || 'Soda',
          qty,
          unit_cost: unitCost,
          total_cost: totalCost,
          supplier_note: String(body.supplierNote ?? body.supplier_note ?? '').trim(),
          ...nowMeta
        };

        if (prod) {
          prod.stock = Number(prod.stock || 0) + qty;
          if (!Number.isNaN(unitCost) && unitCost > 0) {
            prod.cost_price = unitCost;
          }
        }

        db.purchases.unshift(purchase);
        saveDb(db);
        broadcast({ type: 'stock_updated' });
        return sendJson(res, 201, purchase);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/sales/manual') {
      try {
        const body = await readJsonBody(req);
        const items = Array.isArray(body.items) ? body.items : [];
        const nowMeta = formatNow();
        const created = [];

        for (const it of items) {
          const qty = Math.max(1, Number(it.qty || 1));
          const prod = db.products.find(p => p.id === it.productId);
          if (!prod) continue;
          const unitPrice = Number(prod.price || 0);
          const total = Number((unitPrice * qty).toFixed(2));
          prod.stock = Math.max(0, Number(prod.stock || 0) - qty);

          const sale = {
            id: `sale-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            product_id: prod.id,
            product_name: prod.name,
            qty,
            unit_price: unitPrice,
            unit_cost: Number(prod.cost_price || 0),
            total,
            method: 'Efectivo',
            ...nowMeta
          };
          db.sales.unshift(sale);
          created.push(sale);
        }

        saveDb(db);
        broadcast({ type: 'stock_updated' });
        return sendJson(res, 201, { ok: true, sales: created });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && urlPath === '/api/credits') {
      try {
        const body = await readJsonBody(req);
        const customerName = String(body.customerName || body.customer_name || '').trim();
        const prodId = body.productId || body.product_id;
        const qty = Math.max(1, Number(body.qty || 1));
        const prod = db.products.find(p => p.id === prodId);
        if (!prod) return sendJson(res, 404, { error: 'Producto no encontrado' });
        if (Number(prod.stock || 0) < qty) {
          return sendJson(res, 400, { error: 'Stock insuficiente para fiar' });
        }

        prod.stock = Math.max(0, Number(prod.stock || 0) - qty);
        const total = Number((Number(prod.price || 0) * qty).toFixed(2));
        const nowMeta = formatNow();

        const credit = {
          id: `cred-${Date.now()}`,
          customer_name: customerName,
          product_id: prod.id,
          product_name: prod.name,
          qty,
          total,
          paid_amount: 0,
          status: 'pendiente',
          note: String(body.note || '').trim(),
          ...nowMeta
        };

        db.credits.unshift(credit);
        saveDb(db);
        broadcast({ type: 'stock_updated' });
        return sendJson(res, 201, credit);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (urlPath.startsWith('/api/credits/') && urlPath.endsWith('/pay')) {
      try {
        const body = await readJsonBody(req);
        const amount = Number(body.amount || 0);
        const method = body.method || 'Efectivo';
        const nowMeta = formatNow();

        if (urlPath === '/api/credits/person/pay') {
          const customerKey = String(body.customerName || '').trim().toLowerCase();
          let remainingToApply = amount;
          const personCredits = db.credits.filter(
            c => String(c.customer_name || '').trim().toLowerCase() === customerKey && c.status !== 'pagado'
          );

          for (const c of personCredits) {
            if (remainingToApply <= 0) break;
            const pending = Math.max(0, Number(c.total || 0) - Number(c.paid_amount || 0));
            const payNow = Math.min(pending, remainingToApply);
            c.paid_amount = Number((Number(c.paid_amount || 0) + payNow).toFixed(2));
            remainingToApply = Number((remainingToApply - payNow).toFixed(2));
            if (c.paid_amount >= Number(c.total || 0) - 0.009) {
              c.status = 'pagado';
            }
          }

          db.sales.unshift({
            id: `sale-cred-${Date.now()}`,
            product_id: 'credit-payment',
            product_name: `Abono fiado: ${body.customerName}`,
            qty: 1,
            total: amount,
            method,
            ...nowMeta
          });

          const totalRemaining = db.credits
            .filter(c => String(c.customer_name || '').trim().toLowerCase() === customerKey && c.status !== 'pagado')
            .reduce((acc, c) => acc + Math.max(0, Number(c.total || 0) - Number(c.paid_amount || 0)), 0);

          saveDb(db);
          broadcast({ type: 'catalog_updated' });
          return sendJson(res, 200, { ok: true, remainingDebt: Number(totalRemaining.toFixed(2)) });
        }

        const creditId = decodeURIComponent(urlPath.replace('/api/credits/', '').replace('/pay', ''));
        const cred = db.credits.find(c => c.id === creditId);
        if (!cred) return sendJson(res, 404, { error: 'Fiado no encontrado' });

        const pending = Math.max(0, Number(cred.total || 0) - Number(cred.paid_amount || 0));
        const payNow = Math.min(pending, amount);
        cred.paid_amount = Number((Number(cred.paid_amount || 0) + payNow).toFixed(2));
        const newPending = Math.max(0, Number((Number(cred.total || 0) - cred.paid_amount).toFixed(2)));
        if (newPending <= 0.009) cred.status = 'pagado';

        db.sales.unshift({
          id: `sale-cred-${Date.now()}`,
          product_id: cred.product_id || 'credit-payment',
          product_name: `Abono fiado: ${cred.customer_name}`,
          qty: 1,
          total: payNow,
          method,
          ...nowMeta
        });

        saveDb(db);
        broadcast({ type: 'catalog_updated' });
        return sendJson(res, 200, { ok: true, remainingDebt: newPending });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'PUT' && urlPath === '/api/settings') {
      try {
        const body = await readJsonBody(req);
        db.settings = {
          ...(db.settings || defaultDb.settings),
          ...body
        };
        saveDb(db);
        broadcast({ type: 'catalog_updated' });
        return sendJson(res, 200, db.settings);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }
  }

  return sendJson(res, 404, { error: 'Ruta no encontrada' });
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n'
    ].join('\r\n')
  );

  wsClients.add(socket);
  socket.on('close', () => wsClients.delete(socket));
  socket.on('error', () => wsClients.delete(socket));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Wuu Soda backend listening on port ${PORT}`);
});