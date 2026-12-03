require('dotenv').config();
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
const sqlite3 = require('sqlite3').verbose();
const nodemailer = require('nodemailer');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'wuu_soda.db');
const FRONTEND_DIR = path.join(__dirname, '..', 'frontend');

const db = new sqlite3.Database(DB_PATH);

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(FRONTEND_DIR));

function runSql(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function getSql(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function allSql(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function hashSecret(text) {
  return crypto.createHash('sha256').update(String(text).trim()).digest('hex');
}

const mailTransporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  },
  tls: {
    rejectUnauthorized: false
  }
});

async function initDatabase() {
  await runSql(`
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      price REAL NOT NULL,
      cost_price REAL DEFAULT 0,
      stock INTEGER DEFAULT 0,
      icon TEXT DEFAULT '🥤',
      color TEXT DEFAULT 'from-rose-500 to-red-600',
      qr_image TEXT DEFAULT ''
    )
  `);

  await runSql(`
    CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY,
      product_id TEXT,
      product_name TEXT,
      qty INTEGER DEFAULT 1,
      unit_price REAL DEFAULT 0,
      unit_cost REAL DEFAULT 0,
      total REAL DEFAULT 0,
      method TEXT DEFAULT 'QR',
      date_str TEXT,
      time_str TEXT,
      created_at TEXT
    )
  `);

  await runSql(`
    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY,
      product_id TEXT,
      product_name TEXT,
      qty INTEGER DEFAULT 1,
      total_cost REAL DEFAULT 0,
      unit_cost REAL DEFAULT 0,
      supplier_note TEXT DEFAULT '',
      date_str TEXT,
      time_str TEXT,
      created_at TEXT
    )
  `);

  await runSql(`
    CREATE TABLE IF NOT EXISTS credits (
      id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      product_id TEXT,
      product_name TEXT,
      qty INTEGER DEFAULT 1,
      total REAL DEFAULT 0,
      paid_amount REAL DEFAULT 0,
      status TEXT DEFAULT 'pendiente',
      note TEXT DEFAULT '',
      date_str TEXT,
      time_str TEXT,
      created_at TEXT
    )
  `);

  await runSql(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      owner_name TEXT DEFAULT 'Wuu Soda',
      bank_name TEXT DEFAULT '',
      account_number TEXT DEFAULT '',
      low_stock_limit INTEGER DEFAULT 5,
      credit_qr_image TEXT DEFAULT '',
      seller_pin_hash TEXT DEFAULT '',
      recovery_email TEXT DEFAULT '',
      recovery_emails TEXT DEFAULT '[]',
      reset_code_hash TEXT DEFAULT '',
      reset_code_expires INTEGER DEFAULT 0
    )
  `);

  const alterStatements = [
    `ALTER TABLE settings ADD COLUMN seller_pin_hash TEXT DEFAULT ''`,
    `ALTER TABLE settings ADD COLUMN recovery_email TEXT DEFAULT ''`,
    `ALTER TABLE settings ADD COLUMN recovery_emails TEXT DEFAULT '[]'`,
    `ALTER TABLE settings ADD COLUMN reset_code_hash TEXT DEFAULT ''`,
    `ALTER TABLE settings ADD COLUMN reset_code_expires INTEGER DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN cost_price REAL DEFAULT 0`,
    `ALTER TABLE products ADD COLUMN qr_image TEXT DEFAULT ''`,
    `ALTER TABLE sales ADD COLUMN unit_cost REAL DEFAULT 0`,
    `ALTER TABLE sales ADD COLUMN created_at TEXT DEFAULT ''`
  ];

  for (const stmt of alterStatements) {
    try {
      await runSql(stmt);
    } catch (_) {}
  }

  const settingsRow = await getSql('SELECT id FROM settings WHERE id = 1');
  if (!settingsRow) {
    await runSql(`
      INSERT INTO settings (id, owner_name, bank_name, account_number, low_stock_limit)
      VALUES (1, 'Wuu Soda', '', '', 5)
    `);
  }

  const countRow = await getSql('SELECT COUNT(*) AS c FROM products');
  if (!countRow || countRow.c === 0) {
    const defaults = [
      ['soda-mini', 'Soda Mini', 'Presentación personal', 3, '🥤', 'from-rose-500 to-red-600'],
      ['soda-popular', 'Soda Popular', 'Clásica mediana', 6, '🥤', 'from-red-500 to-rose-700'],
      ['soda-retornable', 'Soda Retornable', 'Familiar retornable', 13, '🍾', 'from-amber-500 to-orange-600']
    ];
    for (const d of defaults) {
      await runSql(`
        INSERT INTO products (id, name, description, price, cost_price, stock, icon, color)
        VALUES (?, ?, ?, ?, 0, 0, ?, ?)
      `, d);
    }
  }
}

// Limpieza automática de ventas mayores a 120 días (4 meses)
async function pruneOldSales() {
  try {
    const cutoff = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    await runSql(`DELETE FROM sales WHERE created_at != '' AND created_at < ?`, [cutoff]);
  } catch (err) {
    console.error('Error en limpieza periódica:', err);
  }
}

function nowParts() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return {
    created_at: now.toISOString(),
    date_str: `${y}-${m}-${d}`,
    time_str: now.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' })
  };
}

function broadcast(type) {
  const payload = JSON.stringify({ type });
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(payload);
  });
}

function parseRecoveryEmails(row) {
  const list = [];
  if (row?.recovery_emails) {
    try {
      const parsed = JSON.parse(row.recovery_emails);
      if (Array.isArray(parsed)) {
        parsed.forEach((e) => {
          const clean = String(e || '').trim().toLowerCase();
          if (clean && !list.includes(clean)) list.push(clean);
        });
      }
    } catch (_) {}
  }
  const legacy = String(row?.recovery_email || '').trim().toLowerCase();
  if (legacy && !list.includes(legacy)) {
    list.unshift(legacy);
  }
  return list;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

async function getValidPinHash() {
  const row = await getSql('SELECT seller_pin_hash FROM settings WHERE id = 1');
  if (row && row.seller_pin_hash) return row.seller_pin_hash;
  return hashSecret(process.env.SELLER_PIN || '1234');
}

async function requireSeller(req, res, next) {
  try {
    const pin = req.header('x-seller-pin');
    const validHash = await getValidPinHash();
    if (!pin || hashSecret(pin) !== validHash) {
      return res.status(401).json({ error: 'PIN inválido o sesión expirada.' });
    }
    next();
  } catch (err) {
    res.status(500).json({ error: 'Error de autenticación.' });
  }
}

async function getSafeSettings(includePrivate = false) {
  const row = (await getSql('SELECT * FROM settings WHERE id = 1')) || {};
  const base = {
    owner_name: row.owner_name || 'Wuu Soda',
    bank_name: row.bank_name || '',
    account_number: row.account_number || '',
    low_stock_limit: Number(row.low_stock_limit || 5),
    credit_qr_image: row.credit_qr_image || ''
  };
  if (includePrivate) {
    base.recovery_emails = parseRecoveryEmails(row);
    base.recovery_email = base.recovery_emails[0] || '';
  }
  return base;
}

// Rutas Públicas (Cliente)
app.get('/api/public/catalog', async (req, res) => {
  try {
    const products = await allSql('SELECT * FROM products');
    const settings = await getSafeSettings(false);
    res.json({ products, settings });
  } catch (err) {
    res.status(500).json({ error: 'Error al cargar catálogo.' });
  }
});

app.post('/api/sales', async (req, res) => {
  try {
    const { productId, qty, method } = req.body;
    const units = Number(qty || 1);
    const prod = await getSql('SELECT * FROM products WHERE id = ?', [productId]);
    if (!prod || prod.stock < units) {
      return res.status(400).json({ error: 'Stock insuficiente' });
    }

    const total = Number((Number(prod.price) * units).toFixed(2));
    const t = nowParts();
    const id = `sale-${Date.now()}`;

    await runSql('UPDATE products SET stock = stock - ? WHERE id = ?', [units, prod.id]);
    await runSql(`
      INSERT INTO sales (id, product_id, product_name, qty, unit_price, unit_cost, total, method, date_str, time_str, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, prod.id, prod.name, units, Number(prod.price), Number(prod.cost_price || 0), total, method || 'QR', t.date_str, t.time_str, t.created_at]);

    broadcast('stock_updated');
    res.json({ id, total });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar venta.' });
  }
});

// Rutas de Autenticación, Cambio de PIN y Recuperación por Correo
app.post('/api/seller/auth', async (req, res) => {
  try {
    const pin = String(req.body?.pin || '').trim();
    const validHash = await getValidPinHash();
    if (!pin || hashSecret(pin) !== validHash) {
      return res.status(401).json({ error: 'PIN incorrecto.' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al validar el PIN.' });
  }
});
app.post('/api/seller/recovery-emails', requireSeller, async (req, res) => {
  try {
    const currentPin = String(req.body?.currentPin || '').trim();
    const rawEmails = Array.isArray(req.body?.emails) ? req.body.emails : [];
    const validHash = await getValidPinHash();

    if (!currentPin || hashSecret(currentPin) !== validHash) {
      return res.status(401).json({ error: 'El PIN actual no coincide.' });
    }

    const cleanEmails = [];
    for (const item of rawEmails) {
      const email = String(item || '').trim().toLowerCase();
      if (!email) continue;
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: `El correo "${email}" no es válido.` });
      }
      if (!cleanEmails.includes(email)) {
        cleanEmails.push(email);
      }
    }

    await runSql(`
      UPDATE settings
      SET recovery_emails = ?,
          recovery_email = ?
      WHERE id = 1
    `, [JSON.stringify(cleanEmails), cleanEmails[0] || '']);

    const updatedRow = await getSql('SELECT recovery_email, recovery_emails FROM settings WHERE id = 1');
    const savedList = parseRecoveryEmails(updatedRow);

    res.json({ ok: true, recovery_emails: savedList });
  } catch (err) {
    console.error('Error guardando correos:', err);
    res.status(500).json({ error: 'Error al guardar correos en la base de datos.' });
  }
});

app.post('/api/seller/recovery-emails', requireSeller, async (req, res) => {
  try {
    const currentPin = String(req.body?.currentPin || '').trim();
    const rawEmails = Array.isArray(req.body?.emails) ? req.body.emails : [];
    const validHash = await getValidPinHash();

    if (hashSecret(currentPin) !== validHash) {
      return res.status(401).json({ error: 'El PIN actual no coincide.' });
    }

    const cleanEmails = [];
    for (const item of rawEmails) {
      const email = String(item || '').trim().toLowerCase();
      if (!email) continue;
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: `El correo "${email}" no es válido.` });
      }
      if (!cleanEmails.includes(email)) cleanEmails.push(email);
    }

    await runSql(`
      UPDATE settings
      SET recovery_emails = ?,
          recovery_email = ?
      WHERE id = 1
    `, [JSON.stringify(cleanEmails), cleanEmails[0] || '']);

    res.json({ ok: true, recovery_emails: cleanEmails });
  } catch (err) {
    res.status(500).json({ error: 'Error al guardar correos.' });
  }
});

app.post('/api/seller/change-pin', requireSeller, async (req, res) => {
  try {
    const currentPin = String(req.body?.currentPin || '').trim();
    const newPin = String(req.body?.newPin || '').trim();
    const validHash = await getValidPinHash();

    if (hashSecret(currentPin) !== validHash) {
      return res.status(401).json({ error: 'El PIN actual no coincide.' });
    }
    if (newPin.length < 4) {
      return res.status(400).json({ error: 'El nuevo PIN debe tener al menos 4 dígitos.' });
    }

    await runSql(`UPDATE settings SET seller_pin_hash = ? WHERE id = 1`, [hashSecret(newPin)]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al cambiar el PIN.' });
  }
});

app.post('/api/products/import-csv', requireSeller, async (req, res) => {
  try {
    const items = Array.isArray(req.body?.products) ? req.body.products : [];
    if (items.length === 0) {
      return res.status(400).json({ error: 'No se recibieron productos válidos.' });
    }

    let inserted = 0;
    let updated = 0;

    for (const raw of items) {
      const name = String(raw.name || '').trim();
      if (!name) continue;

      const description = String(raw.description || '').trim();
      const stock = Math.max(0, parseInt(raw.stock, 10) || 0);
      const boughtUnits = Math.max(0, parseInt(raw.bought_units, 10) || 0) || stock;
      const totalPrice = Math.max(0, Number(raw.total_price || 0));
      const unitCost =
        boughtUnits > 0 && totalPrice > 0
          ? Number((totalPrice / boughtUnits).toFixed(2))
          : Math.max(0, Number(raw.unit_cost || 0));

      const hasExplicitPrice =
        raw.price !== null &&
        raw.price !== undefined &&
        raw.price !== '' &&
        !Number.isNaN(Number(raw.price)) &&
        Number(raw.price) > 0;
      const explicitPrice = hasExplicitPrice ? Number(raw.price) : null;
      const icon = String(raw.icon || '🥤').trim() || '🥤';

      const existing = await getSql(
        'SELECT id, price, cost_price, stock, description FROM products WHERE LOWER(TRIM(name)) = LOWER(?)',
        [name]
      );

      let targetId = '';

      if (existing) {
        targetId = existing.id;
        const prevStock = Math.max(0, Number(existing.stock || 0));
        const prevCost = Math.max(0, Number(existing.cost_price || 0));
        const nextStock = prevStock + stock;
        const hasCsvCost = boughtUnits > 0 && totalPrice > 0;
        const nextCost = hasCsvCost
          ? Number((totalPrice / boughtUnits).toFixed(2))
          : prevCost;
        const nextPrice = explicitPrice !== null ? explicitPrice : Number(existing.price || 0);
        const nextDescription = description || existing.description || '';

        await runSql(
          `UPDATE products
           SET description = ?, price = ?, cost_price = ?, stock = ?, icon = ?
           WHERE id = ?`,
          [nextDescription, nextPrice, nextCost, nextStock, icon, existing.id]
        );
        updated++;
      } else {
        const nextPrice = explicitPrice !== null ? explicitPrice : 0;
        const slug = name
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        targetId = `${slug || 'soda'}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

        await runSql(
          `INSERT INTO products (id, name, description, price, cost_price, stock, icon, color)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [targetId, name, description, nextPrice, unitCost, stock, icon, 'from-rose-500 to-red-600']
        );
        inserted++;
      }

      const purchaseQty = boughtUnits > 0 ? boughtUnits : stock;
      if (purchaseQty > 0 && totalPrice > 0) {
        const t = nowParts();
        const purchaseId = `purchase-csv-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const purchaseUnitCost = Number((totalPrice / purchaseQty).toFixed(2));

        await runSql(
          `INSERT INTO purchases (id, product_id, product_name, qty, total_cost, unit_cost, supplier_note, date_str, time_str, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            purchaseId,
            targetId,
            name,
            purchaseQty,
            totalPrice,
            purchaseUnitCost,
            'Importación CSV',
            t.date_str,
            t.time_str,
            t.created_at
          ]
        );
      }
    }

    broadcast('stock_updated');
    res.json({ ok: true, inserted, updated });
  } catch (err) {
    console.error('Error en import-csv:', err);
    res.status(500).json({ error: err?.message || 'Error al importar los productos en la base de datos.' });
  }
});

app.post('/api/seller/request-pin-reset', async (req, res) => {
  try {
    const emailInput = String(req.body?.email || '').trim().toLowerCase();
    const row = await getSql('SELECT recovery_email, recovery_emails FROM settings WHERE id = 1');
    const registeredEmails = parseRecoveryEmails(row);

    if (registeredEmails.length === 0) {
      return res.status(400).json({ error: 'Aún no hay correos de verificación registrados.' });
    }
    if (!emailInput || !registeredEmails.includes(emailInput)) {
      return res.status(400).json({ error: 'Ese correo no está registrado para verificación.' });
    }
    if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
      return res.status(500).json({ error: 'El servidor no tiene configurado el envío de correos (SMTP).' });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = Date.now() + 15 * 60 * 1000;

    await runSql(`
      UPDATE settings
      SET reset_code_hash = ?, reset_code_expires = ?
      WHERE id = 1
    `, [hashSecret(code), expiresAt]);

    await mailTransporter.sendMail({
      from: `"Wuu Soda Seguridad" <${process.env.SMTP_USER}>`,
      to: emailInput,
      subject: 'Código de recuperación de PIN - Wuu Soda',
      text: `Tu código para restablecer el PIN de vendedor en Wuu Soda es: ${code}\n\nVence en 15 minutos.`,
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #0f172a;">
          <h2 style="color: #e11d48; margin-bottom: 8px;">Recuperación de PIN · Wuu Soda</h2>
          <p>Usa este código de verificación para crear un nuevo PIN de vendedor:</p>
          <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; background: #f8fafc; border: 1px solid #cbd5e1; padding: 14px 20px; display: inline-block; border-radius: 10px; margin: 12px 0;">
            ${code}
          </div>
          <p style="font-size: 12px; color: #64748b;">Vence en 15 minutos. Si no lo solicitaste, ignora este mensaje.</p>
        </div>
      `
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Error enviando correo:', err);
    res.status(500).json({ error: 'No se pudo enviar el correo. Revisa SMTP_USER y SMTP_PASS.' });
  }
});
app.post('/api/credits/person/pay', requireSeller, async (req, res) => {
  try {
    const customerName = String(req.body?.customerName || '').trim();
    const amount = Number(req.body?.amount || 0);
    const method = String(req.body?.method || 'Efectivo').trim();

    if (!customerName) {
      return res.status(400).json({ error: 'Indica el nombre o apodo del cliente.' });
    }
    if (Number.isNaN(amount) || amount <= 0) {
      return res.status(400).json({ error: 'El monto a pagar debe ser mayor a 0.' });
    }

    const pendingRows = await allSql(
      `SELECT * FROM credits
       WHERE LOWER(TRIM(customer_name)) = LOWER(?)
         AND status != 'pagado'
       ORDER BY created_at ASC`,
      [customerName]
    );

    if (pendingRows.length === 0) {
      return res.status(404).json({ error: 'No hay deuda pendiente para esa persona.' });
    }

    let remainingPayment = Number(amount.toFixed(2));
    let totalApplied = 0;

    for (const row of pendingRows) {
      if (remainingPayment <= 0) break;

      const rowTotal = Number(row.total || 0);
      const rowPaid = Number(row.paid_amount || 0);
      const rowDebt = Math.max(0, Number((rowTotal - rowPaid).toFixed(2)));
      if (rowDebt <= 0) continue;

      const applyNow = Math.min(remainingPayment, rowDebt);
      const nextPaid = Number((rowPaid + applyNow).toFixed(2));
      const nextStatus = nextPaid >= rowTotal - 0.009 ? 'pagado' : 'pendiente';

      await runSql(
        `UPDATE credits SET paid_amount = ?, status = ? WHERE id = ?`,
        [nextPaid, nextStatus, row.id]
      );

      remainingPayment = Number((remainingPayment - applyNow).toFixed(2));
      totalApplied = Number((totalApplied + applyNow).toFixed(2));
    }

    if (totalApplied > 0) {
      const t = nowParts();
      const saleId = `credit-pay-${Date.now()}`;
      await runSql(
        `INSERT INTO sales (id, product_id, product_name, qty, unit_price, unit_cost, total, method, date_str, time_str, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          saleId,
          'credit-payment',
          `Abono fiado: ${customerName}`,
          0,
          totalApplied,
          0,
          totalApplied,
          method,
          t.date_str,
          t.time_str,
          t.created_at
        ]
      );
    }

    broadcast('credits_updated');
    res.json({ ok: true, paid: totalApplied });
  } catch (err) {
    console.error('Error en /api/credits/person/pay:', err);
    res.status(500).json({ error: 'Error al registrar el pago del fiado.' });
  }
});

app.post('/api/seller/confirm-pin-reset', async (req, res) => {
  try {
    const emailInput = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    const newPin = String(req.body?.newPin || '').trim();

    if (!emailInput || !code || newPin.length < 4) {
      return res.status(400).json({ error: 'Completa el correo, el código de 6 dígitos y el nuevo PIN (mín. 4 dígitos).' });
    }

    const row = await getSql(`
      SELECT recovery_email, recovery_emails, reset_code_hash, reset_code_expires
      FROM settings WHERE id = 1
    `);

    const registeredEmails = parseRecoveryEmails(row);
    if (!registeredEmails.includes(emailInput)) {
      return res.status(400).json({ error: 'Correo inválido.' });
    }
    if (!row?.reset_code_hash || Date.now() > Number(row.reset_code_expires || 0)) {
      return res.status(400).json({ error: 'El código ha expirado. Solicita uno nuevo.' });
    }
    if (hashSecret(code) !== row.reset_code_hash) {
      return res.status(401).json({ error: 'Código incorrecto.' });
    }

    await runSql(`
      UPDATE settings
      SET seller_pin_hash = ?,
          reset_code_hash = '',
          reset_code_expires = 0
      WHERE id = 1
    `, [hashSecret(newPin)]);

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al restablecer el PIN.' });
  }
});

// Rutas Protegidas (Vendedor)
app.get('/api/bootstrap', requireSeller, async (req, res) => {
  try {
    const products = await allSql('SELECT * FROM products');
    const sales = await allSql('SELECT * FROM sales ORDER BY rowid DESC');
    const purchases = await allSql('SELECT * FROM purchases ORDER BY rowid DESC');
    const credits = await allSql('SELECT * FROM credits ORDER BY rowid DESC');
    const settings = await getSafeSettings(true);
    res.json({ products, sales, purchases, credits, settings });
  } catch (err) {
    res.status(500).json({ error: 'Error al cargar datos del vendedor.' });
  }
});

app.post('/api/products', requireSeller, async (req, res) => {
  try {
    const { name, description, price, costPrice, stock } = req.body;
    const id = `soda-${Date.now()}`;
    await runSql(`
      INSERT INTO products (id, name, description, price, cost_price, stock, icon, color, qr_image)
      VALUES (?, ?, ?, ?, ?, ?, '🥤', 'from-rose-500 to-red-600', '')
    `, [id, String(name).trim(), String(description || '').trim(), Number(price), Number(costPrice || 0), Number(stock || 0)]);

    broadcast('catalog_updated');
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: 'Error al crear soda.' });
  }
});

app.patch('/api/products/:id', requireSeller, async (req, res) => {
  try {
    const prod = await getSql('SELECT * FROM products WHERE id = ?', [req.params.id]);
    if (!prod) return res.status(404).json({ error: 'No encontrado' });

    const nextPrice = req.body.price !== undefined ? Number(req.body.price) : prod.price;
    const nextStock = req.body.stock !== undefined ? Math.max(0, Number(req.body.stock)) : prod.stock;
    const nextQr = req.body.qr_image !== undefined ? req.body.qr_image : prod.qr_image;

    await runSql('UPDATE products SET price = ?, stock = ?, qr_image = ? WHERE id = ?', [nextPrice, nextStock, nextQr, prod.id]);
    broadcast('stock_updated');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar soda.' });
  }
});

app.delete('/api/products/:id', requireSeller, async (req, res) => {
  try {
    await runSql('DELETE FROM products WHERE id = ?', [req.params.id]);
    broadcast('catalog_updated');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar soda.' });
  }
});

app.post('/api/purchases', requireSeller, async (req, res) => {
  try {
    const { productId, qty, totalCost, supplierNote } = req.body;
    const prod = await getSql('SELECT * FROM products WHERE id = ?', [productId]);
    if (!prod) return res.status(404).json({ error: 'Soda no encontrada' });

    const units = Number(qty);
    const cost = Number(totalCost);
    const unitCost = Number((cost / units).toFixed(2));
    const t = nowParts();
    const id = `pur-${Date.now()}`;

    await runSql('UPDATE products SET stock = stock + ?, cost_price = ? WHERE id = ?', [units, unitCost, prod.id]);
    await runSql(`
      INSERT INTO purchases (id, product_id, product_name, qty, total_cost, unit_cost, supplier_note, date_str, time_str, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, prod.id, prod.name, units, cost, unitCost, supplierNote || '', t.date_str, t.time_str, t.created_at]);

    broadcast('stock_updated');
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar compra.' });
  }
});

app.post('/api/sales/manual', requireSeller, async (req, res) => {
  try {
    const items = req.body.items || [];
    const t = nowParts();

    for (const item of items) {
      const prod = await getSql('SELECT * FROM products WHERE id = ?', [item.productId]);
      const units = Number(item.qty || 0);
      if (!prod || prod.stock < units) {
        return res.status(400).json({ error: `Stock insuficiente en ${prod?.name || 'soda'}` });
      }
    }

    for (const item of items) {
      const prod = await getSql('SELECT * FROM products WHERE id = ?', [item.productId]);
      const units = Number(item.qty || 0);
      await runSql('UPDATE products SET stock = stock - ? WHERE id = ?', [units, prod.id]);
      await runSql(`
        INSERT INTO sales (id, product_id, product_name, qty, unit_price, unit_cost, total, method, date_str, time_str, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'Efectivo', ?, ?, ?)
      `, [
        `sale-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        prod.id,
        prod.name,
        units,
        Number(prod.price),
        Number(prod.cost_price || 0),
        Number((Number(prod.price) * units).toFixed(2)),
        t.date_str,
        t.time_str,
        t.created_at
      ]);
    }

    broadcast('stock_updated');
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar ventas en efectivo.' });
  }
});

app.post('/api/credits', requireSeller, async (req, res) => {
  try {
    const { customerName, productId, qty, note } = req.body;
    const prod = await getSql('SELECT * FROM products WHERE id = ?', [productId]);
    const units = Number(qty || 1);
    if (!prod || prod.stock < units) {
      return res.status(400).json({ error: 'Stock insuficiente' });
    }
    const t = nowParts();
    const id = `cred-${Date.now()}`;
    const total = Number((Number(prod.price) * units).toFixed(2));

    await runSql('UPDATE products SET stock = stock - ? WHERE id = ?', [units, prod.id]);
    await runSql(`
      INSERT INTO credits (id, customer_name, product_id, product_name, qty, total, paid_amount, status, note, date_str, time_str, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'pendiente', ?, ?, ?, ?)
    `, [id, String(customerName).trim(), prod.id, prod.name, units, total, note || '', t.date_str, t.time_str, t.created_at]);

    broadcast('stock_updated');
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: 'Error al registrar fiado.' });
  }
});

async function applyPaymentToCredits(targets, amount, method) {
  let remainingPay = Number(amount);
  const t = nowParts();

  for (const c of targets) {
    if (remainingPay <= 0) break;
    const debt = Math.max(0, Number(c.total) - Number(c.paid_amount || 0));
    const payHere = Math.min(debt, remainingPay);
    let nextPaid = Number((Number(c.paid_amount || 0) + payHere).toFixed(2));
    let nextStatus = c.status;
    if (nextPaid >= Number(c.total) - 0.009) {
      nextPaid = Number(c.total);
      nextStatus = 'pagado';
    }
    remainingPay = Number((remainingPay - payHere).toFixed(2));

    await runSql('UPDATE credits SET paid_amount = ?, status = ? WHERE id = ?', [nextPaid, nextStatus, c.id]);
    await runSql(`
      INSERT INTO sales (id, product_id, product_name, qty, unit_price, unit_cost, total, method, date_str, time_str, created_at)
      VALUES (?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?)
    `, [
      `sale-cred-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      c.product_id,
      `${c.product_name} (Fiado: ${c.customer_name})`,
      payHere,
      payHere,
      method || 'Efectivo',
      t.date_str,
      t.time_str,
      t.created_at
    ]);
  }
}

app.post('/api/credits/:id/pay', requireSeller, async (req, res) => {
  try {
    const credit = await getSql('SELECT * FROM credits WHERE id = ?', [req.params.id]);
    if (!credit) return res.status(404).json({ error: 'Fiado no encontrado' });

    await applyPaymentToCredits([credit], req.body.amount, req.body.method);
    const updated = await getSql('SELECT * FROM credits WHERE id = ?', [req.params.id]);
    const remainingDebt = Math.max(0, Number((Number(updated.total) - Number(updated.paid_amount || 0)).toFixed(2)));
    res.json({ remainingDebt });
  } catch (err) {
    res.status(500).json({ error: 'Error al abonar fiado.' });
  }
});

app.post('/api/credits/person/pay', requireSeller, async (req, res) => {
  try {
    const nameKey = String(req.body.customerName || '').trim().toLowerCase();
    const allPending = await allSql(`SELECT * FROM credits WHERE status != 'pagado'`);
    const targets = allPending.filter((c) => String(c.customer_name || '').trim().toLowerCase() === nameKey);

    await applyPaymentToCredits(targets, req.body.amount, req.body.method);

    const afterPending = (await allSql(`SELECT * FROM credits WHERE status != 'pagado'`))
      .filter((c) => String(c.customer_name || '').trim().toLowerCase() === nameKey);
    const remainingDebt = afterPending.reduce(
      (acc, c) => acc + Math.max(0, Number(c.total) - Number(c.paid_amount || 0)),
      0
    );
    res.json({ remainingDebt: Number(remainingDebt.toFixed(2)) });
  } catch (err) {
    res.status(500).json({ error: 'Error al abonar cuenta.' });
  }
});

app.put('/api/settings', requireSeller, async (req, res) => {
  try {
    const current = (await getSql('SELECT * FROM settings WHERE id = 1')) || {};
    const owner_name = req.body.owner_name !== undefined ? req.body.owner_name : current.owner_name;
    const bank_name = req.body.bank_name !== undefined ? req.body.bank_name : current.bank_name;
    const account_number = req.body.account_number !== undefined ? req.body.account_number : current.account_number;
    const low_stock_limit = req.body.low_stock_limit !== undefined ? Number(req.body.low_stock_limit) : current.low_stock_limit;
    const credit_qr_image = req.body.credit_qr_image !== undefined ? req.body.credit_qr_image : current.credit_qr_image;

    await runSql(`
      UPDATE settings
      SET owner_name = ?, bank_name = ?, account_number = ?, low_stock_limit = ?, credit_qr_image = ?
      WHERE id = 1
    `, [owner_name, bank_name, account_number, low_stock_limit, credit_qr_image]);

    broadcast('catalog_updated');
    res.json(await getSafeSettings(true));
  } catch (err) {
    res.status(500).json({ error: 'Error al guardar configuración.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

initDatabase()
  .then(async () => {
    await pruneOldSales();
    setInterval(pruneOldSales, 24 * 60 * 60 * 1000);
    server.listen(PORT, () => {
      console.log(`Wuu Soda Backend + WebSocket escuchando en puerto ${PORT} (BD: ${DB_PATH})`);
    });
  })
  .catch((err) => {
    console.error('Error iniciando la base de datos:', err);
    process.exit(1);
  });