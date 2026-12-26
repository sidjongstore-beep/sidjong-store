'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const { db, initDatabase, slugify, NOW } = require('./src/db');
const { COUNTRY_CODES, capitalOf } = require('./src/countries');
const { getExchangeRates } = require('./src/rates');
const {
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  generateSessionToken,
  getSessionTokenFromRequest,
  buildSessionCookie,
  clearSessionCookie,
} = require('./src/auth');
const {
  MAX_UPLOAD_BYTES,
  saveImageBuffer,
  saveBase64DataUrl,
  parseMultipartSingleFile,
} = require('./src/upload');
const { notifyOrderByEmail, notifyCustomerReceipt, notifyOrderStatus, notifyPaymentConfirmed } = require('./src/email');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const VALID_ORDER_STATUSES = new Set(['pending', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled']);
const VALID_PAYMENT_STATUSES = new Set(['pending', 'paid', 'failed', 'refunded']);

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function readBody(req, maxBytes = 8 * 1024 * 1024) {
  // Vercel's request helpers may already have read the body
  if (process.env.VERCEL && req.body !== undefined) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    return raw.length > maxBytes ? Promise.reject(new Error('Payload too large')) : Promise.resolve(raw);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req, 8 * 1024 * 1024);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw new Error('Invalid JSON body');
  }
}

// Login throttle: 5 failures from one address locks it for 15 minutes (stored in the database)
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

function clientAddress(req) {
  // X-Forwarded-For can be forged, so it is read only behind a proxy you control
  if (process.env.TRUST_PROXY === '1' || process.env.VERCEL) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}

// Fixed-window counters kept in the database so every serverless instance shares them.
// Many customers in Senegal share one mobile-carrier address, so address limits stay generous.
async function overLimit(key, max, windowMs) {
  const now = Date.now();
  const row = await db.prepare(`
    INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
    RETURNING count, reset_at
  `).get(key, now + windowMs, now, now);
  return row.count > max ? Math.max(1, Math.ceil((row.reset_at - now) / 1000)) : 0;
}

async function rateLimited(req, res, bucket, rules) {
  const address = clientAddress(req);
  if (Math.random() < 0.02) {
    await db.prepare('DELETE FROM rate_limits WHERE reset_at < ?').run(Date.now()).catch(() => {});
  }
  for (const [max, windowMs] of rules) {
    const retryAfter = await overLimit(`${bucket}:${windowMs}:${address}`, max, windowMs);
    if (retryAfter) {
      sendJson(res, 429, { error: 'Trop de demandes. Réessayez un peu plus tard.' }, { 'Retry-After': String(retryAfter) });
      return true;
    }
  }
  return false;
}

// Orders still "pending" and unpaid after this long are cancelled and their stock returned.
// Confirming an order (or marking it paid) in the admin panel keeps it.
const ORDER_EXPIRY_HOURS = 48;
const EXPIRY_CHECK_MS = 5 * 60 * 1000;
let lastExpiryCheck = 0;

async function expireStaleOrders() {
  if (Date.now() - lastExpiryCheck < EXPIRY_CHECK_MS) return;
  lastExpiryCheck = Date.now();
  await db.tx(async (t) => {
    // SKIP LOCKED lets parallel instances share the work without returning stock twice
    const stale = await t.prepare(`
      SELECT id, items_json FROM orders
      WHERE order_status = 'pending' AND payment_status = 'pending'
        AND created_at < to_char(now() AT TIME ZONE 'utc' - interval '${ORDER_EXPIRY_HOURS} hours', 'YYYY-MM-DD HH24:MI:SS')
      ORDER BY id
      LIMIT 50
      FOR UPDATE SKIP LOCKED
    `).all();
    for (const order of stale) {
      for (const item of safeJsonParse(order.items_json, [])) {
        await t.prepare(`UPDATE products SET stock = stock + ?, updated_at = ${NOW} WHERE id = ?`).run(item.qty, item.product_id);
      }
      await t.prepare(`UPDATE orders SET order_status = 'cancelled', updated_at = ${NOW} WHERE id = ?`).run(order.id);
    }
    if (stale.length) console.log(`[SIDJONG] Cancelled ${stale.length} unpaid order(s) older than ${ORDER_EXPIRY_HOURS}h`);
  });
}

const HOUR_MS = 60 * 60 * 1000;
const MAX_QTY_PER_PRODUCT = 10;
const MAX_UNITS_PER_ORDER = 30;
const MAX_PENDING_ORDERS_PER_PHONE = 3;

async function getAuthUser(req) {
  const token = getSessionTokenFromRequest(req);
  if (!token) return null;
  const row = await db
    .prepare(`
      SELECT u.id, u.username, u.role, s.expires_at, s.token
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}

function checkSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    return originHost === req.headers.host;
  } catch {
    return false;
  }
}

async function requireAdmin(req, res) {
  if (!['GET', 'HEAD'].includes(req.method) && !checkSameOrigin(req)) {
    sendError(res, 403, 'Invalid request origin');
    return null;
  }
  const user = await getAuthUser(req);
  if (!user) {
    sendError(res, 401, 'Authentication required');
    return null;
  }
  return user;
}

function safeJsonParse(str, fallback) {
  try {
    const parsed = JSON.parse(str);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function formatProduct(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    name_es: row.name_es || row.name,
    name_en: row.name_en || '',
    slug: row.slug,
    category_id: row.category_id,
    subcategory_id: row.subcategory_id,
    category_name: row.category_name || '',
    category_name_es: row.category_name_es || row.category_name || '',
    category_name_en: row.category_name_en || '',
    category_slug: row.category_slug || '',
    subcategory_name: row.subcategory_name || '',
    subcategory_name_es: row.subcategory_name_es || row.subcategory_name || '',
    subcategory_name_en: row.subcategory_name_en || '',
    price_xof: row.price_xof,
    compare_price_xof: row.compare_price_xof,
    description: row.description || '',
    description_es: row.description_es || row.description || '',
    description_en: row.description_en || '',
    stock: row.stock,
    sku: row.sku || '',
    image_url: row.image_url || '',
    gallery: safeJsonParse(row.gallery_json, []),
    specs: safeJsonParse(row.specs_json, []),
    // Left out when empty, so the store falls back to French
    specs_es: safeJsonParse(row.specs_es_json, []).length ? safeJsonParse(row.specs_es_json, []) : undefined,
    specs_en: safeJsonParse(row.specs_en_json, []).length ? safeJsonParse(row.specs_en_json, []) : undefined,
    is_featured: Boolean(row.is_featured),
    is_new: Boolean(row.is_new),
    is_offer: Boolean(row.is_offer),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function formatOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    order_number: row.order_number,
    customer_name: row.customer_name,
    customer_phone: row.customer_phone,
    customer_email: row.customer_email || '',
    lang: row.lang || 'fr',
    zone_id: row.zone_id,
    zone_name: row.zone_name || '',
    country_code: row.country_code || 'SN',
    address: row.address,
    city: row.city || 'Dakar',
    notes: row.notes || '',
    payment_method: row.payment_method,
    payment_method_name: row.payment_method_name || '',
    payment_status: row.payment_status,
    payment_ref: row.payment_ref || '',
    order_status: row.order_status,
    subtotal_xof: row.subtotal_xof,
    delivery_fee_xof: row.delivery_fee_xof,
    total_xof: row.total_xof,
    items: safeJsonParse(row.items_json, []),
    created_at: row.created_at,
    updated_at: row.updated_at,
    expires_at: orderExpiresAt(row),
  };
}

// When expireStaleOrders() will cancel this order (ms since epoch), or null if it is kept
function orderExpiresAt(row) {
  if (row.order_status !== 'pending' || row.payment_status !== 'pending') return null;
  const created = Date.parse(`${String(row.created_at).replace(' ', 'T')}Z`);
  return Number.isFinite(created) ? created + ORDER_EXPIRY_HOURS * HOUR_MS : null;
}

// English texts are saved apart; an empty value makes the store show French
async function saveEnglish(table, id, body, fields) {
  for (const field of fields) {
    const value = body[`${field}_en`];
    if (value === undefined) continue;
    await db.prepare(`UPDATE ${table} SET ${field}_en = ? WHERE id = ?`).run(String(value).trim(), id);
  }
}

async function getCollections(onlyActive) {
  const rows = await db
    .prepare(`SELECT * FROM collections ${onlyActive ? 'WHERE is_active = 1' : ''} ORDER BY sort_order ASC, id ASC`)
    .all();
  return rows.map(({ product_ids_json, ...c }) => ({ ...c, is_active: Boolean(c.is_active), product_ids: safeJsonParse(product_ids_json, []) }));
}

async function saveFeatured(id, body) {
  if (body.is_featured === undefined) return;
  await db.prepare('UPDATE categories SET is_featured = ? WHERE id = ?').run(body.is_featured ? 1 : 0, id);
}

function formatPaymentMethod(row) {
  if (!row) return null;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    name_es: row.name_es || row.name,
    name_en: row.name_en || '',
    details_fr: row.details_fr || '',
    details_es: row.details_es || '',
    details_en: row.details_en || '',
    countries: safeJsonParse(row.countries_json, []),
    requires_ref: Boolean(row.requires_ref),
    sort_order: row.sort_order,
    is_active: Boolean(row.is_active),
  };
}

// Empty name_en / details_en fall back to French, like the rest of the store
function localizedMethodText(method, lang, field) {
  if (lang === 'es') return method[`${field}_es`] || method[`${field}_fr`] || '';
  if (lang === 'en') return method[`${field}_en`] || method[`${field}_fr`] || '';
  return method[`${field}_fr`] || '';
}

function methodAppliesToCountry(method, countryCode) {
  return !method.countries.length || method.countries.includes(countryCode);
}

async function getPaymentMethods(onlyActive = false) {
  const rows = await db
    .prepare(`SELECT * FROM payment_methods ${onlyActive ? 'WHERE is_active = 1' : ''} ORDER BY sort_order ASC, id ASC`)
    .all();
  return rows.map(formatPaymentMethod);
}

function cleanPaymentMethod(body, existing) {
  const pick = (value, max) => String(value ?? '').trim().slice(0, max);
  const name = pick(body.name, 80);
  if (!name) throw new Error('El nombre del método de pago es obligatorio');
  const countries = [
    ...new Set((Array.isArray(body.countries) ? body.countries : []).map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)),
  ];
  if (countries.some((c) => !COUNTRY_CODES.has(c))) throw new Error('País no válido en la lista');
  const active = body.is_active === undefined ? (existing ? existing.is_active : true) : Boolean(body.is_active);
  return {
    name,
    name_es: pick(body.name_es, 80),
    name_en: pick(body.name_en, 80),
    details_fr: pick(body.details_fr, 1000),
    details_es: pick(body.details_es, 1000),
    details_en: pick(body.details_en, 1000),
    countries: countries.sort(),
    requires_ref: body.requires_ref ? 1 : 0,
    sort_order: Math.round(Number(body.sort_order) || 0),
    is_active: active ? 1 : 0,
  };
}

async function saveCountry(id, body) {
  const code = String(body.country_code || '').trim().toUpperCase();
  const safe = COUNTRY_CODES.has(code) ? code : 'SN';
  await db.prepare('UPDATE delivery_zones SET country_code = ? WHERE id = ?').run(safe, id);
}

async function saveSpecs(id, body) {
  for (const lang of ['es', 'en']) {
    const list = body[`specs_${lang}`];
    if (!Array.isArray(list)) continue;
    const clean = list.map((x) => String(x).trim()).filter(Boolean);
    await db.prepare(`UPDATE products SET specs_${lang}_json = ? WHERE id = ?`).run(JSON.stringify(clean), id);
  }
}

async function getSettingsMap() {
  const rows = await db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

async function makeUniqueSlug(table, baseText, excludeId = null, column = 'slug') {
  const base = slugify(baseText);
  let candidate = base;
  let counter = 2;
  while (true) {
    const existing = excludeId
      ? await db.prepare(`SELECT id FROM ${table} WHERE ${column} = ? AND id != ?`).get(candidate, excludeId)
      : await db.prepare(`SELECT id FROM ${table} WHERE ${column} = ?`).get(candidate);
    if (!existing) return candidate;
    candidate = `${base}-${counter++}`;
  }
}

async function generateOrderNumber(t) {
  const year = new Date().getFullYear();
  const rand = crypto.randomInt(1000, 9999);
  const count = (await t.prepare('SELECT COUNT(*) AS cnt FROM orders').get()).cnt + 1001;
  return `SDJ-${year}-${count}-${rand}`.slice(0, 22);
}

function serveFileSafe(res, baseDir, relPath, accept = '') {
  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let fullPath = path.join(baseDir, normalized);
  if (!fullPath.startsWith(path.resolve(baseDir) + path.sep) && fullPath !== path.resolve(baseDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    return false;
  }
  const varies = fs.existsSync(`${fullPath}.webp`);
  if (varies && accept.includes('image/webp')) fullPath = `${fullPath}.webp`;
  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  const cacheControl = ['.html', '.css', '.js'].includes(ext) ? 'no-cache' : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControl,
    ...(varies ? { Vary: 'Accept' } : {}),
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

async function handler(req, res) {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = req.method;

    if (pathname.startsWith('/api/') && pathname !== '/api/health') {
      await initDatabase();
      await expireStaleOrders().catch((err) => console.error('[SIDJONG order expiry]', err.message));
    }

    // ─── PUBLIC API ──────────────────────────────────────────────
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, brand: 'SIDJONG', time: new Date().toISOString() });
    }

    if (pathname === '/api/storefront' && method === 'GET') {
      const settings = await getSettingsMap();
      const categories = (await db
        .prepare(`
          SELECT c.*,
            (SELECT COUNT(*) FROM products p WHERE (p.category_id = c.id OR p.subcategory_id = c.id) AND p.is_active = 1) AS product_count
          FROM categories c
          WHERE c.is_active = 1
          ORDER BY c.parent_id IS NOT NULL, c.sort_order ASC, c.id ASC
        `)
        .all())
        .map((c) => ({ ...c, is_active: Boolean(c.is_active) }));

      const zones = (await db
        .prepare('SELECT * FROM delivery_zones WHERE is_active = 1 ORDER BY sort_order ASC, id ASC')
        .all())
        .map((z) => ({ ...z, is_active: Boolean(z.is_active) }));

      return sendJson(res, 200, {
        settings,
        categories,
        delivery_zones: zones,
        payment_methods: await getPaymentMethods(true),
        collections: await getCollections(true),
        rates: await getExchangeRates(),
      });
    }

    if (pathname === '/api/categories' && method === 'GET') {
      const rows = (await db
        .prepare(`
          SELECT c.*,
            (SELECT COUNT(*) FROM products p WHERE (p.category_id = c.id OR p.subcategory_id = c.id) AND p.is_active = 1) AS product_count
          FROM categories c
          WHERE c.is_active = 1
          ORDER BY c.parent_id IS NOT NULL, c.sort_order ASC, c.id ASC
        `)
        .all())
        .map((c) => ({ ...c, is_active: Boolean(c.is_active) }));
      return sendJson(res, 200, { categories: rows });
    }

    if (pathname === '/api/products' && method === 'GET') {
      const catSlug = urlObj.searchParams.get('category') || '';
      const subSlug = urlObj.searchParams.get('subcategory') || '';
      const q = (urlObj.searchParams.get('q') || '').trim();
      const filter = urlObj.searchParams.get('filter') || ''; // featured, new, offer, instock
      const sort = urlObj.searchParams.get('sort') || 'featured';
      const minPrice = urlObj.searchParams.get('minPrice');
      const maxPrice = urlObj.searchParams.get('maxPrice');

      const where = ['p.is_active = 1'];
      const params = [];

      if (catSlug && catSlug !== 'all') {
        where.push('(c.slug = ? OR sc.slug = ? OR CAST(c.id AS TEXT) = ?)');
        params.push(catSlug, catSlug, catSlug);
      }
      const collSlug = urlObj.searchParams.get('collection') || '';
      if (collSlug) {
        const found = (await getCollections(true)).find((c) => c.slug === collSlug);
        const ids = found && found.product_ids.length ? found.product_ids : [0];
        where.push(`p.id IN (${ids.map(() => '?').join(', ')})`);
        params.push(...ids);
      }
      if (subSlug) {
        where.push('(sc.slug = ? OR CAST(sc.id AS TEXT) = ?)');
        params.push(subSlug, subSlug);
      }
      if (q) {
        const like = `%${q}%`;
        where.push('(p.name ILIKE ? OR p.name_es ILIKE ? OR p.name_en ILIKE ? OR p.description ILIKE ? OR p.sku ILIKE ? OR c.name ILIKE ?)');
        params.push(like, like, like, like, like, like);
      }
      if (filter === 'featured') where.push('p.is_featured = 1');
      if (filter === 'new') where.push('p.is_new = 1');
      if (filter === 'offer') where.push('(p.is_offer = 1 OR (p.compare_price_xof IS NOT NULL AND p.compare_price_xof > p.price_xof))');
      if (filter === 'instock') where.push('p.stock > 0');
      if (minPrice !== null && minPrice !== '' && !Number.isNaN(Number(minPrice))) {
        where.push('p.price_xof >= ?');
        params.push(Number(minPrice));
      }
      if (maxPrice !== null && maxPrice !== '' && !Number.isNaN(Number(maxPrice))) {
        where.push('p.price_xof <= ?');
        params.push(Number(maxPrice));
      }

      let orderBy = 'p.is_featured DESC, p.id DESC';
      if (sort === 'price_asc') orderBy = 'p.price_xof ASC, p.id DESC';
      else if (sort === 'price_desc') orderBy = 'p.price_xof DESC, p.id DESC';
      else if (sort === 'newest') orderBy = 'p.is_new DESC, p.created_at DESC, p.id DESC';
      else if (sort === 'name') orderBy = 'p.name ASC';

      const rows = await db
        .prepare(`
          SELECT p.*,
                 c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          WHERE ${where.join(' AND ')}
          ORDER BY ${orderBy}
        `)
        .all(...params);

      return sendJson(res, 200, { products: rows.map(formatProduct) });
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch && method === 'GET') {
      const key = decodeURIComponent(prodMatch[1]);
      const row = await db
        .prepare(`
          SELECT p.*,
                 c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          WHERE p.is_active = 1 AND (p.slug = ? OR CAST(p.id AS TEXT) = ?)
          LIMIT 1
        `)
        .get(key, key);
      if (!row) return sendError(res, 404, 'Product not found');
      const relatedRows = await db
        .prepare(`
          SELECT p.*,
                 c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          WHERE p.is_active = 1 AND p.id != ? AND (p.category_id = ? OR p.is_featured = 1)
          ORDER BY (p.category_id = ?) DESC, p.is_featured DESC, p.id DESC
          LIMIT 4
        `)
        .all(row.id, row.category_id, row.category_id);

      return sendJson(res, 200, {
        product: formatProduct(row),
        related: relatedRows.map(formatProduct),
      });
    }

    if (pathname === '/api/orders' && method === 'POST') {
      if (await rateLimited(req, res, 'order', [[8, HOUR_MS], [20, 24 * HOUR_MS]])) return;
      const body = await readJson(req);
      const customerName = String(body.customer_name || '').trim();
      const customerPhone = String(body.customer_phone || '').trim();
      const customerEmail = String(body.customer_email || '').trim();
      const address = String(body.address || '').trim();
      const cityInput = String(body.city || '').trim();
      const notes = String(body.notes || '').trim();
      const paymentMethod = String(body.payment_method || '').trim();
      const paymentRef = String(body.payment_ref || '').trim();
      const zoneId = Number(body.zone_id || 0);
      const lang = ['fr', 'es', 'en'].includes(body.lang) ? body.lang : 'fr';
      const rawItems = Array.isArray(body.items) ? body.items : [];

      if (!customerName || customerName.length < 2) return sendError(res, 400, 'Customer name is required');
      if (!customerPhone || customerPhone.length < 6) return sendError(res, 400, 'Valid phone number is required');
      if (!address || address.length < 3) return sendError(res, 400, 'Delivery address is required');
      if (!paymentMethod) return sendError(res, 400, 'Please choose a payment method');
      if (!rawItems.length) return sendError(res, 400, 'Cart is empty');
      if (rawItems.length > 30) return sendError(res, 400, 'Too many items in one order');
      const phoneDigits = customerPhone.replace(/\D/g, '');
      if (phoneDigits.length < 7 || phoneDigits.length > 15) return sendError(res, 400, 'Valid phone number is required');
      if (
        customerName.length > 100 || customerPhone.length > 30 || customerEmail.length > 200 ||
        address.length > 300 || cityInput.length > 100 || notes.length > 1000 || paymentRef.length > 100
      ) {
        return sendError(res, 400, 'One of the fields is too long');
      }

      // Merge repeated lines so the per-product cap cannot be bypassed
      const qtyByProduct = new Map();
      for (const item of rawItems) {
        const pid = Number(item?.product_id || item?.id) || 0;
        const qty = Math.max(1, Math.floor(Number(item?.qty || 1)) || 1);
        qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + qty);
      }
      let totalUnits = 0;
      for (const qty of qtyByProduct.values()) {
        if (qty > MAX_QTY_PER_PRODUCT) {
          return sendError(res, 400, `Maximum ${MAX_QTY_PER_PRODUCT} unités par produit. Contactez-nous pour une commande en gros.`);
        }
        totalUnits += qty;
      }
      if (totalUnits > MAX_UNITS_PER_ORDER) {
        return sendError(res, 400, `Maximum ${MAX_UNITS_PER_ORDER} articles par commande. Contactez-nous pour une commande en gros.`);
      }

      // Unpaid orders hold stock, so one phone number can only keep a few open at a time
      const openForPhone = (await db
        .prepare("SELECT COUNT(*) AS cnt FROM orders WHERE regexp_replace(customer_phone, '\\D', '', 'g') = ? AND order_status = 'pending'")
        .get(phoneDigits)).cnt;
      if (openForPhone >= MAX_PENDING_ORDERS_PER_PHONE) {
        return sendError(res, 429, 'Vous avez déjà des commandes en attente. Nous vous contacterons pour les confirmer avant d’en passer une nouvelle.');
      }

      const zone = await db.prepare('SELECT * FROM delivery_zones WHERE id = ? AND is_active = 1').get(zoneId || 0);
      if (!zone) return sendError(res, 400, 'Please select a valid delivery zone');
      const paymentRow = await db.prepare('SELECT * FROM payment_methods WHERE code = ? AND is_active = 1').get(paymentMethod);
      const paymentMethodRow = formatPaymentMethod(paymentRow);
      if (!paymentMethodRow || !methodAppliesToCountry(paymentMethodRow, zone.country_code)) {
        return sendError(res, 400, 'This payment method is not available for the selected delivery country');
      }
      const city = cityInput || capitalOf(zone.country_code) || 'Dakar';

      // Recalculate totals strictly server-side inside transaction
      let orderResult;
      try {
        orderResult = await db.tx(async (t) => {
        const verifiedItems = [];
        let subtotal = 0;

        for (const [pid, qty] of qtyByProduct) {
          const prod = await t.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(pid);
          if (!prod) throw new Error('One of the products in your cart is no longer available.');
          if (prod.stock < qty) throw new Error(`Insufficient stock for "${prod.name}". Available: ${prod.stock}.`);

          subtotal += prod.price_xof * qty;
          verifiedItems.push({
            product_id: prod.id,
            name: prod.name,
            name_es: prod.name_es || prod.name,
            name_en: prod.name_en || prod.name,
            price_xof: prod.price_xof,
            qty,
            image_url: prod.image_url,
          });

          const taken = await t
            .prepare(`UPDATE products SET stock = stock - ?, updated_at = ${NOW} WHERE id = ? AND stock >= ?`)
            .run(qty, prod.id, qty);
          if (!taken.changes) throw new Error(`Insufficient stock for "${prod.name}".`);
        }

        const deliveryFee =
          zone.free_above_xof && subtotal >= zone.free_above_xof ? 0 : zone.fee_xof;
        const total = subtotal + deliveryFee;
        const orderNumber = await generateOrderNumber(t);

        const info = await t
          .prepare(`
            INSERT INTO orders (
              order_number, customer_name, customer_phone, customer_email, lang,
              zone_id, zone_name, country_code, address, city, notes,
              payment_method, payment_method_name, payment_status, payment_ref, order_status,
              subtotal_xof, delivery_fee_xof, total_xof, items_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, 'pending', ?, ?, ?, ?)
            RETURNING id
          `)
          .run(
            orderNumber,
            customerName,
            customerPhone,
            customerEmail,
            lang,
            zone.id,
            zone.name,
            zone.country_code,
            address,
            city,
            notes,
            paymentMethod,
            paymentMethodRow.name,
            paymentRef,
            subtotal,
            deliveryFee,
            total,
            JSON.stringify(verifiedItems)
          );

          return formatOrder(await t.prepare('SELECT * FROM orders WHERE id = ?').get(info.lastInsertRowid));
        });
      } catch (err) {
        return sendError(res, 400, err.message || 'Could not create order');
      }

      const settings = await getSettingsMap();
      const notifyOrder = {
        ...orderResult,
        payment_method_name: localizedMethodText(paymentMethodRow, lang, 'name') || paymentMethodRow.name,
        payment_method_details: localizedMethodText(paymentMethodRow, lang, 'details'),
      };
      await Promise.all([
        notifyOrderByEmail(notifyOrder, settings),
        notifyCustomerReceipt(notifyOrder, settings, lang),
      ]);
      return sendJson(res, 201, {
        order: orderResult,
        payment_info: {
          code: paymentMethodRow.code,
          name: localizedMethodText(paymentMethodRow, lang, 'name') || paymentMethodRow.name,
          details: localizedMethodText(paymentMethodRow, lang, 'details'),
          requires_ref: paymentMethodRow.requires_ref,
          wave_number: settings.wave_number || settings.phone_display,
          wave_name: settings.wave_name || 'SIDJONG',
          orange_money_number: settings.orange_money_number || settings.phone_display,
          orange_money_code: settings.orange_money_code || '#144*391#',
          whatsapp_number: settings.whatsapp_number,
        },
      });
    }

    if (pathname === '/api/contact' && method === 'POST') {
      if (await rateLimited(req, res, 'contact', [[3, 10 * 60 * 1000], [10, 24 * HOUR_MS]])) return;
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      const email = String(body.email || '').trim();
      const subject = String(body.subject || '').trim();
      const message = String(body.message || '').trim();
      if (!name || !message) return sendError(res, 400, 'Name and message are required');
      if (name.length > 100 || phone.length > 30 || email.length > 200 || subject.length > 200 || message.length > 5000) {
        return sendError(res, 400, 'Message trop long.');
      }

      const info = await db
        .prepare('INSERT INTO contact_messages (name, phone, email, subject, message) VALUES (?, ?, ?, ?, ?) RETURNING id')
        .run(name, phone, email, subject, message);

      return sendJson(res, 201, { ok: true, id: Number(info.lastInsertRowid) });
    }

    // ─── AUTH API ────────────────────────────────────────────────
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJson(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const address = clientAddress(req);
      let attempts = await db.prepare('SELECT count, until FROM login_attempts WHERE address = ?').get(address);
      if (attempts && attempts.until < Date.now()) {
        await db.prepare('DELETE FROM login_attempts WHERE address = ?').run(address);
        attempts = undefined;
      }
      if (attempts && attempts.count >= LOGIN_MAX_FAILS) {
        return sendError(res, 429, 'Too many attempts. Try again in 15 minutes.');
      }
      const user = await db.prepare('SELECT * FROM users WHERE username = ?').get(username);
      if (!user || !verifyPassword(password, user.password_hash)) {
        await db.prepare(`
          INSERT INTO login_attempts (address, count, until) VALUES (?, 1, ?)
          ON CONFLICT (address) DO UPDATE SET count = login_attempts.count + 1, until = excluded.until
        `).run(address, Date.now() + LOGIN_LOCK_MS);
        return sendError(res, 401, 'Invalid credentials');
      }
      await db.prepare('DELETE FROM login_attempts WHERE address = ?').run(address);
      await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      const token = generateSessionToken();
      const expiresAt = Date.now() + SESSION_TTL_MS;
      await db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, user.id, expiresAt);
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      return sendJson(
        res,
        200,
        { user: { id: user.id, username: user.username, role: user.role } },
        { 'Set-Cookie': buildSessionCookie(token, Math.floor(SESSION_TTL_MS / 1000), isHttps) }
      );
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const token = getSessionTokenFromRequest(req);
      if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const user = await getAuthUser(req);
      if (!user) return sendError(res, 401, 'Not authenticated');
      return sendJson(res, 200, { user: { id: user.id, username: user.username, role: user.role } });
    }

    if (pathname === '/api/auth/password' && method === 'POST') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const currentPassword = String(body.current_password || '');
      const newPassword = String(body.new_password || '');
      if (newPassword.length < 8) return sendError(res, 400, 'New password must be at least 8 characters');
      const userRow = await db.prepare('SELECT * FROM users WHERE id = ?').get(admin.id);
      if (!userRow || !verifyPassword(currentPassword, userRow.password_hash)) {
        return sendError(res, 400, 'Current password is incorrect');
      }
      await db.tx(async (t) => {
        await t.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), admin.id);
        // Sign out every other device; this one keeps its session
        await t.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(admin.id, admin.token);
      });
      return sendJson(res, 200, { ok: true });
    }

    // ─── ADMIN API ───────────────────────────────────────────────
    if (pathname === '/api/admin/dashboard' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      // Order dates are stored in UTC, which is also Senegal's local time
      const days = [];
      for (let back = 9; back >= 0; back--) {
        days.push(new Date(Date.now() - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10));
      }

      // Every dashboard figure comes from one batch of grouped queries run in
      // parallel, instead of ~25 queries awaited one after another
      const [counts, dailyRows, recentRows, lowStockRows, validOrders, products, categories] = await Promise.all([
        db
          .prepare(`
            SELECT
              (SELECT COUNT(*) FROM products) AS total_products,
              (SELECT COUNT(*) FROM products WHERE is_active = 1) AS active_products,
              (SELECT COUNT(*) FROM products WHERE is_active = 1 AND stock <= 5) AS low_stock_products,
              (SELECT COUNT(*) FROM categories WHERE parent_id IS NULL) AS total_categories,
              (SELECT COUNT(*) FROM categories WHERE parent_id IS NOT NULL) AS total_subcategories,
              (SELECT COUNT(*) FROM orders) AS total_orders,
              (SELECT COUNT(*) FROM orders WHERE order_status = 'pending') AS pending_orders,
              (SELECT COALESCE(SUM(total_xof), 0) FROM orders WHERE order_status != 'cancelled') AS revenue_xof,
              (SELECT COUNT(*) FROM contact_messages WHERE status = 'new') AS unread_messages,
              (SELECT COUNT(*) FROM orders WHERE left(created_at, 10) = left(${NOW}, 10)) AS today_orders,
              (SELECT COALESCE(SUM(total_xof), 0) FROM orders WHERE left(created_at, 10) = left(${NOW}, 10) AND order_status != 'cancelled') AS today_sales_xof
          `)
          .get(),
        db
          .prepare("SELECT left(created_at, 10) AS day, COUNT(*) AS cnt FROM orders WHERE order_status != 'cancelled' AND left(created_at, 10) >= ? GROUP BY day")
          .all(days[0]),
        db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 6').all(),
        db
          .prepare(`
            SELECT p.*, c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug
            FROM products p
            LEFT JOIN categories c ON c.id = p.category_id
            WHERE p.stock <= 10
            ORDER BY p.stock ASC
            LIMIT 6
          `)
          .all(),
        db.prepare("SELECT order_status, payment_method, items_json FROM orders WHERE order_status != 'cancelled'").all(),
        db.prepare('SELECT id, category_id FROM products').all(),
        db.prepare('SELECT id, name, name_es FROM categories WHERE parent_id IS NULL ORDER BY sort_order ASC, id ASC').all(),
      ]);

      const stats = {
        total_products: counts.total_products,
        active_products: counts.active_products,
        low_stock_products: counts.low_stock_products,
        total_categories: counts.total_categories,
        total_subcategories: counts.total_subcategories,
        total_orders: counts.total_orders,
        pending_orders: counts.pending_orders,
        revenue_xof: counts.revenue_xof,
        unread_messages: counts.unread_messages,
      };
      const today = { orders: counts.today_orders, sales_xof: counts.today_sales_xof };
      const recentOrders = recentRows.map(formatOrder);
      const lowStock = lowStockRows.map(formatProduct);

      const ordersByDay = new Map(dailyRows.map((r) => [r.day, r.cnt]));
      const daily = days.map((date) => ({ date, orders: ordersByDay.get(date) || 0 }));

      const productCategory = new Map(products.map((p) => [p.id, p.category_id]));
      const units = new Map();
      const payments = {};
      for (const order of validOrders) {
        payments[order.payment_method] = (payments[order.payment_method] || 0) + 1;
        for (const item of safeJsonParse(order.items_json, [])) {
          const categoryId = productCategory.get(item.product_id);
          if (categoryId) units.set(categoryId, (units.get(categoryId) || 0) + Number(item.qty || 0));
        }
      }
      const categorySales = categories
        .map((c) => ({ name: c.name_es || c.name, units: units.get(c.id) || 0 }))
        .sort((a, b) => b.units - a.units)
        .slice(0, 4);

      return sendJson(res, 200, {
        stats,
        recent_orders: recentOrders,
        low_stock: lowStock,
        today,
        daily,
        delivered_orders: validOrders.filter((o) => o.order_status === 'delivered').length,
        valid_orders: validOrders.length,
        category_sales: categorySales,
        payments,
      });
    }

    // Admin upload image
    if (pathname === '/api/admin/upload' && method === 'POST') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const contentType = req.headers['content-type'] || '';
      try {
        let imageUrl;
        if (contentType.includes('multipart/form-data')) {
          const raw = await readBody(req, MAX_UPLOAD_BYTES + 1024 * 1024);
          const { buffer, mime } = parseMultipartSingleFile(raw, contentType);
          imageUrl = await saveImageBuffer(UPLOADS_DIR, buffer, mime);
        } else {
          const body = await readJson(req);
          imageUrl = await saveBase64DataUrl(UPLOADS_DIR, body.data_url);
        }
        return sendJson(res, 201, { url: imageUrl });
      } catch (err) {
        return sendError(res, 400, err.message || 'Upload failed');
      }
    }

    // Admin categories CRUD
    if (pathname === '/api/admin/categories' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const rows = (await db
        .prepare(`
          SELECT c.*,
            (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id OR p.subcategory_id = c.id) AS product_count
          FROM categories c
          ORDER BY c.parent_id IS NOT NULL, c.sort_order ASC, c.id ASC
        `)
        .all())
        .map((c) => ({ ...c, is_active: Boolean(c.is_active) }));
      return sendJson(res, 200, { categories: rows });
    }

    if (pathname === '/api/admin/categories' && method === 'POST') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      if (!name) return sendError(res, 400, 'Category name is required');
      const slug = await makeUniqueSlug('categories', body.slug || name);
      const parentId = body.parent_id ? Number(body.parent_id) : null;
      const info = await db
        .prepare(`
          INSERT INTO categories (name, name_es, slug, description, description_es, image_url, parent_id, sort_order, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          RETURNING id
        `)
        .run(
          name,
          String(body.name_es || name).trim(),
          slug,
          String(body.description || '').trim(),
          String(body.description_es || '').trim(),
          String(body.image_url || '').trim(),
          parentId,
          Number(body.sort_order || 0),
          body.is_active === false ? 0 : 1
        );
      await saveEnglish('categories', info.lastInsertRowid, body, ['name', 'description']);
      await saveFeatured(info.lastInsertRowid, body);
      const created = await db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, { category: { ...created, is_active: Boolean(created.is_active) } });
    }

    const adminCatMatch = pathname.match(/^\/api\/admin\/categories\/(\d+)$/);
    if (adminCatMatch && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminCatMatch[1]);
      const existing = await db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
      if (!existing) return sendError(res, 404, 'Category not found');
      const body = await readJson(req);
      const name = String(body.name ?? existing.name).trim();
      if (!name) return sendError(res, 400, 'Category name is required');
      const slug = body.slug
        ? await makeUniqueSlug('categories', body.slug, id)
        : existing.slug;
      const parentId = body.parent_id === null || body.parent_id === '' ? null : (body.parent_id !== undefined ? Number(body.parent_id) : existing.parent_id);
      if (parentId === id) return sendError(res, 400, 'Category cannot be its own parent');

      await db.prepare(`
        UPDATE categories
        SET name = ?, name_es = ?, slug = ?, description = ?, description_es = ?,
            image_url = ?, parent_id = ?, sort_order = ?, is_active = ?
        WHERE id = ?
      `).run(
        name,
        String(body.name_es ?? existing.name_es).trim(),
        slug,
        String(body.description ?? existing.description).trim(),
        String(body.description_es ?? existing.description_es).trim(),
        String(body.image_url ?? existing.image_url).trim(),
        parentId,
        body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
        body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
        id
      );
      await saveEnglish('categories', id, body, ['name', 'description']);
      await saveFeatured(id, body);
      const updated = await db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
      return sendJson(res, 200, { category: { ...updated, is_active: Boolean(updated.is_active) } });
    }

    if (adminCatMatch && method === 'DELETE') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminCatMatch[1]);
      await db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    // Admin products CRUD
    if (pathname === '/api/admin/products' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const rows = await db
        .prepare(`
          SELECT p.*,
                 c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          ORDER BY p.id DESC
        `)
        .all();
      return sendJson(res, 200, { products: rows.map(formatProduct) });
    }

    if (pathname === '/api/admin/products' && method === 'POST') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      if (!name) return sendError(res, 400, 'Product name is required');
      const priceXof = Math.max(0, Math.round(Number(body.price_xof || 0)));
      const compareXof =
        body.compare_price_xof !== null && body.compare_price_xof !== '' && body.compare_price_xof !== undefined
          ? Math.max(0, Math.round(Number(body.compare_price_xof)))
          : null;
      const slug = await makeUniqueSlug('products', body.slug || name);
      const gallery = Array.isArray(body.gallery)
        ? body.gallery.filter((x) => typeof x === 'string' && x.trim())
        : [];
      const specs = Array.isArray(body.specs)
        ? body.specs.map((x) => String(x).trim()).filter(Boolean)
        : [];
      const imageUrl = String(body.image_url || gallery[0] || '').trim();
      if (imageUrl && !gallery.includes(imageUrl)) gallery.unshift(imageUrl);

      const info = await db
        .prepare(`
          INSERT INTO products (
            name, name_es, slug, category_id, subcategory_id,
            price_xof, compare_price_xof, description, description_es,
            stock, sku, image_url, gallery_json, specs_json,
            is_featured, is_new, is_offer, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          RETURNING id
        `)
        .run(
          name,
          String(body.name_es || name).trim(),
          slug,
          body.category_id ? Number(body.category_id) : null,
          body.subcategory_id ? Number(body.subcategory_id) : null,
          priceXof,
          compareXof,
          String(body.description || '').trim(),
          String(body.description_es || body.description || '').trim(),
          Math.max(0, Math.floor(Number(body.stock || 0))),
          String(body.sku || '').trim(),
          imageUrl,
          JSON.stringify(gallery),
          JSON.stringify(specs),
          body.is_featured ? 1 : 0,
          body.is_new ? 1 : 0,
          body.is_offer ? 1 : 0,
          body.is_active === false ? 0 : 1
        );

      await saveEnglish('products', info.lastInsertRowid, body, ['name', 'description']);
      await saveSpecs(info.lastInsertRowid, body);
      const created = await db
        .prepare(`
          SELECT p.*, c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          WHERE p.id = ?
        `)
        .get(info.lastInsertRowid);
      return sendJson(res, 201, { product: formatProduct(created) });
    }

    const adminProdMatch = pathname.match(/^\/api\/admin\/products\/(\d+)$/);
    if (adminProdMatch && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminProdMatch[1]);
      const existing = await db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!existing) return sendError(res, 404, 'Product not found');
      const body = await readJson(req);

      const name = String(body.name ?? existing.name).trim();
      if (!name) return sendError(res, 400, 'Product name is required');
      const priceXof = body.price_xof !== undefined ? Math.max(0, Math.round(Number(body.price_xof))) : existing.price_xof;
      const compareXof =
        body.compare_price_xof === '' || body.compare_price_xof === null
          ? null
          : body.compare_price_xof !== undefined
          ? Math.max(0, Math.round(Number(body.compare_price_xof)))
          : existing.compare_price_xof;

      const gallery = Array.isArray(body.gallery)
        ? body.gallery.filter((x) => typeof x === 'string' && x.trim())
        : safeJsonParse(existing.gallery_json, []);
      const specs = Array.isArray(body.specs)
        ? body.specs.map((x) => String(x).trim()).filter(Boolean)
        : safeJsonParse(existing.specs_json, []);
      const imageUrl = body.image_url !== undefined ? String(body.image_url || '').trim() : existing.image_url;
      if (imageUrl && !gallery.includes(imageUrl)) gallery.unshift(imageUrl);

      const catId = body.category_id === '' || body.category_id === null ? null : body.category_id !== undefined ? Number(body.category_id) : existing.category_id;
      const subId = body.subcategory_id === '' || body.subcategory_id === null ? null : body.subcategory_id !== undefined ? Number(body.subcategory_id) : existing.subcategory_id;

      await db.prepare(`
        UPDATE products SET
          name = ?, name_es = ?, category_id = ?, subcategory_id = ?,
          price_xof = ?, compare_price_xof = ?, description = ?, description_es = ?,
          stock = ?, sku = ?, image_url = ?, gallery_json = ?, specs_json = ?,
          is_featured = ?, is_new = ?, is_offer = ?, is_active = ?, updated_at = ${NOW}
        WHERE id = ?
      `).run(
        name,
        String(body.name_es ?? existing.name_es).trim(),
        catId,
        subId,
        priceXof,
        compareXof,
        String(body.description ?? existing.description).trim(),
        String(body.description_es ?? existing.description_es).trim(),
        body.stock !== undefined ? Math.max(0, Math.floor(Number(body.stock))) : existing.stock,
        String(body.sku ?? existing.sku).trim(),
        imageUrl,
        JSON.stringify(gallery),
        JSON.stringify(specs),
        body.is_featured !== undefined ? (body.is_featured ? 1 : 0) : existing.is_featured,
        body.is_new !== undefined ? (body.is_new ? 1 : 0) : existing.is_new,
        body.is_offer !== undefined ? (body.is_offer ? 1 : 0) : existing.is_offer,
        body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
        id
      );

      await saveEnglish('products', id, body, ['name', 'description']);
      await saveSpecs(id, body);
      const updated = await db
        .prepare(`
          SELECT p.*, c.name AS category_name, c.name_es AS category_name_es, c.name_en AS category_name_en, c.slug AS category_slug,
                 sc.name AS subcategory_name, sc.name_es AS subcategory_name_es, sc.name_en AS subcategory_name_en
          FROM products p
          LEFT JOIN categories c ON c.id = p.category_id
          LEFT JOIN categories sc ON sc.id = p.subcategory_id
          WHERE p.id = ?
        `)
        .get(id);
      return sendJson(res, 200, { product: formatProduct(updated) });
    }

    if (adminProdMatch && method === 'DELETE') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminProdMatch[1]);
      await db.prepare('DELETE FROM products WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    // Admin orders CRUD
    if (pathname === '/api/admin/orders' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const status = urlObj.searchParams.get('status') || '';
      const rows =
        status && VALID_ORDER_STATUSES.has(status)
          ? await db.prepare('SELECT * FROM orders WHERE order_status = ? ORDER BY id DESC').all(status)
          : await db.prepare('SELECT * FROM orders ORDER BY id DESC').all();
      return sendJson(res, 200, { orders: rows.map(formatOrder) });
    }

    const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/(\d+)$/);
    if (adminOrderMatch && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminOrderMatch[1]);
      const existing = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      if (!existing) return sendError(res, 404, 'Order not found');
      const body = await readJson(req);
      const nextStatus = body.order_status && VALID_ORDER_STATUSES.has(body.order_status) ? body.order_status : existing.order_status;
      const nextPayStatus = body.payment_status && VALID_PAYMENT_STATUSES.has(body.payment_status) ? body.payment_status : existing.payment_status;
      const nextRef = body.payment_ref !== undefined ? String(body.payment_ref).trim() : existing.payment_ref;

      // Cancelling returns the items to stock; reopening a cancelled order takes them again
      try {
        await db.tx(async (t) => {
          // lock the order so two clicks cannot return the stock twice
          const current = await t.prepare('SELECT order_status, items_json FROM orders WHERE id = ? FOR UPDATE').get(id);
          const wasCancelled = current.order_status === 'cancelled';
          const isCancelled = nextStatus === 'cancelled';
          if (wasCancelled !== isCancelled) {
            for (const item of safeJsonParse(current.items_json, [])) {
              const prod = await t.prepare('SELECT name, stock FROM products WHERE id = ? FOR UPDATE').get(item.product_id);
              if (!prod) continue; // product deleted since the order
              if (!isCancelled && prod.stock < item.qty) {
                throw new Error(`Stock insuficiente para reactivar el pedido: "${prod.name}" (quedan ${prod.stock}).`);
              }
              await t.prepare(`UPDATE products SET stock = stock + ?, updated_at = ${NOW} WHERE id = ?`)
                .run(isCancelled ? item.qty : -item.qty, item.product_id);
            }
          }
          await t.prepare(`
            UPDATE orders SET order_status = ?, payment_status = ?, payment_ref = ?, updated_at = ${NOW}
            WHERE id = ?
          `).run(nextStatus, nextPayStatus, nextRef, id);
        });
      } catch (err) {
        return sendError(res, 400, err.message);
      }

      const updated = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      const orderResult = formatOrder(updated);
      const statusChanged = nextStatus !== existing.order_status;
      const paymentConfirmed = nextPayStatus === 'paid' && nextPayStatus !== existing.payment_status;
      let customerNotified = false;
      if (statusChanged || paymentConfirmed) {
        const settings = await getSettingsMap();
        const methodRow = await db.prepare('SELECT * FROM payment_methods WHERE code = ?').get(existing.payment_method);
        if (methodRow) {
          const m = formatPaymentMethod(methodRow);
          orderResult.payment_method_name = localizedMethodText(m, orderResult.lang, 'name') || orderResult.payment_method_name;
          orderResult.payment_method_details = localizedMethodText(m, orderResult.lang, 'details');
        }
        const results = await Promise.all([
          statusChanged ? notifyOrderStatus(orderResult, settings, existing.order_status) : null,
          paymentConfirmed ? notifyPaymentConfirmed(orderResult, settings) : null,
        ]);
        customerNotified = results.some((r) => r && r.sent);
      }
      return sendJson(res, 200, { order: orderResult, customer_notified: customerNotified });
    }

    // Admin delivery zones CRUD
    const collMatch = pathname.match(/^\/api\/admin\/collections(?:\/(\d+))?$/);
    if (collMatch) {
      if (!(await requireAdmin(req, res))) return;
      const id = collMatch[1] ? Number(collMatch[1]) : null;
      if (method === 'GET' && !id) return sendJson(res, 200, { collections: await getCollections(false) });
      if (method === 'DELETE' && id) {
        await db.prepare('DELETE FROM collections WHERE id = ?').run(id);
        return sendJson(res, 200, { ok: true });
      }
      if ((method === 'POST' && !id) || (method === 'PUT' && id)) {
        const body = await readJson(req);
        const name = String(body.name || '').trim();
        if (!name) return sendError(res, 400, 'Collection name is required');
        const ids = (Array.isArray(body.product_ids) ? body.product_ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
        const values = [name, String(body.name_es || '').trim(), String(body.name_en || '').trim(), JSON.stringify(ids), Math.round(Number(body.sort_order) || 0), body.is_active === false ? 0 : 1];
        if (id) {
          await db.prepare('UPDATE collections SET name = ?, name_es = ?, name_en = ?, product_ids_json = ?, sort_order = ?, is_active = ? WHERE id = ?').run(...values, id);
        } else {
          const slug = await makeUniqueSlug('collections', name);
          await db.prepare('INSERT INTO collections (name, name_es, name_en, product_ids_json, sort_order, is_active, slug) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').run(...values, slug);
        }
        return sendJson(res, 200, { ok: true });
      }
      return sendError(res, 405, 'Method not allowed');
    }

    // Payment methods the owner adds per country (Wave, cash, mobile money, bank transfer…)
    if (pathname === '/api/admin/payments') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      if (method === 'GET') {
        return sendJson(res, 200, { payment_methods: await getPaymentMethods(false) });
      }
      if (method === 'POST') {
        const body = await readJson(req);
        let data;
        try {
          data = cleanPaymentMethod(body, null);
        } catch (err) {
          return sendError(res, 400, err.message);
        }
        const code = await makeUniqueSlug('payment_methods', data.name, null, 'code');
        const info = await db
          .prepare(`
            INSERT INTO payment_methods
              (code, name, name_es, name_en, details_fr, details_es, details_en, countries_json, requires_ref, sort_order, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id
          `)
          .run(
            code, data.name, data.name_es, data.name_en,
            data.details_fr, data.details_es, data.details_en,
            JSON.stringify(data.countries), data.requires_ref, data.sort_order, data.is_active
          );
        const created = await db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(info.lastInsertRowid);
        return sendJson(res, 201, { payment_method: formatPaymentMethod(created) });
      }
      return sendError(res, 405, 'Method not allowed');
    }

    const adminPaymentMatch = pathname.match(/^\/api\/admin\/payments\/(\d+)$/);
    if (adminPaymentMatch) {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminPaymentMatch[1]);
      const existing = await db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(id);
      if (!existing) return sendError(res, 404, 'Payment method not found');
      if (method === 'PUT') {
        const body = await readJson(req);
        let data;
        try {
          data = cleanPaymentMethod(body, existing);
        } catch (err) {
          return sendError(res, 400, err.message);
        }
        await db
          .prepare(`
            UPDATE payment_methods
            SET name = ?, name_es = ?, name_en = ?, details_fr = ?, details_es = ?, details_en = ?,
                countries_json = ?, requires_ref = ?, sort_order = ?, is_active = ?, updated_at = ${NOW}
            WHERE id = ?
          `)
          .run(
            data.name, data.name_es, data.name_en,
            data.details_fr, data.details_es, data.details_en,
            JSON.stringify(data.countries), data.requires_ref, data.sort_order, data.is_active, id
          );
        const updated = await db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(id);
        return sendJson(res, 200, { payment_method: formatPaymentMethod(updated) });
      }
      if (method === 'DELETE') {
        await db.prepare('DELETE FROM payment_methods WHERE id = ?').run(id);
        return sendJson(res, 200, { ok: true });
      }
      return sendError(res, 405, 'Method not allowed');
    }

    if (pathname === '/api/admin/zones' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const rows = await db.prepare('SELECT * FROM delivery_zones ORDER BY sort_order ASC, id ASC').all();
      return sendJson(res, 200, { zones: rows.map((z) => ({ ...z, is_active: Boolean(z.is_active) })) });
    }

    if (pathname === '/api/admin/zones' && method === 'POST') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const name = String(body.name || '').trim();
      if (!name) return sendError(res, 400, 'Zone name is required');
      const info = await db
        .prepare(`
          INSERT INTO delivery_zones (name, name_es, areas, fee_xof, free_above_xof, estimated_time, estimated_time_es, sort_order, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          RETURNING id
        `)
        .run(
          name,
          String(body.name_es || name).trim(),
          String(body.areas || '').trim(),
          Math.max(0, Math.round(Number(body.fee_xof || 0))),
          body.free_above_xof ? Math.max(0, Math.round(Number(body.free_above_xof))) : null,
          String(body.estimated_time || '').trim(),
          String(body.estimated_time_es || body.estimated_time || '').trim(),
          Number(body.sort_order || 0),
          body.is_active === false ? 0 : 1
        );
      await saveEnglish('delivery_zones', info.lastInsertRowid, body, ['name', 'estimated_time']);
      await saveCountry(info.lastInsertRowid, body);
      const created = await db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, { zone: { ...created, is_active: Boolean(created.is_active) } });
    }

    const adminZoneMatch = pathname.match(/^\/api\/admin\/zones\/(\d+)$/);
    if (adminZoneMatch && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const id = Number(adminZoneMatch[1]);
      const existing = await db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(id);
      if (!existing) return sendError(res, 404, 'Zone not found');
      const body = await readJson(req);
      await db.prepare(`
        UPDATE delivery_zones
        SET name = ?, name_es = ?, areas = ?, fee_xof = ?, free_above_xof = ?,
            estimated_time = ?, estimated_time_es = ?, sort_order = ?, is_active = ?
        WHERE id = ?
      `).run(
        String(body.name ?? existing.name).trim(),
        String(body.name_es ?? existing.name_es).trim(),
        String(body.areas ?? existing.areas).trim(),
        body.fee_xof !== undefined ? Math.max(0, Math.round(Number(body.fee_xof))) : existing.fee_xof,
        body.free_above_xof === '' || body.free_above_xof === null
          ? null
          : body.free_above_xof !== undefined
          ? Math.max(0, Math.round(Number(body.free_above_xof)))
          : existing.free_above_xof,
        String(body.estimated_time ?? existing.estimated_time).trim(),
        String(body.estimated_time_es ?? existing.estimated_time_es).trim(),
        body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order,
        body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active,
        id
      );
      await saveEnglish('delivery_zones', id, body, ['name', 'estimated_time']);
      await saveCountry(id, body);
      const updated = await db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(id);
      return sendJson(res, 200, { zone: { ...updated, is_active: Boolean(updated.is_active) } });
    }

    if (adminZoneMatch && method === 'DELETE') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      await db.prepare('DELETE FROM delivery_zones WHERE id = ?').run(Number(adminZoneMatch[1]));
      return sendJson(res, 200, { ok: true });
    }

    // Everything the admin still has to act on: orders awaiting validation and unread contact messages
    if (pathname === '/api/admin/notifications' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const [pendingRows, unread] = await Promise.all([
        db.prepare("SELECT * FROM orders WHERE order_status = 'pending' ORDER BY id DESC").all(),
        db.prepare("SELECT COUNT(*) AS cnt FROM contact_messages WHERE status = 'new'").get(),
      ]);
      return sendJson(res, 200, {
        pending_orders: pendingRows.map(formatOrder),
        unread_messages: unread.cnt,
      });
    }

    // Admin contact messages
    if (pathname === '/api/admin/messages' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const rows = await db.prepare('SELECT * FROM contact_messages ORDER BY id DESC').all();
      return sendJson(res, 200, { messages: rows });
    }

    const adminMsgMatch = pathname.match(/^\/api\/admin\/messages\/(\d+)$/);
    if (adminMsgMatch && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const status = body.status === 'read' ? 'read' : 'new';
      await db.prepare('UPDATE contact_messages SET status = ? WHERE id = ?').run(status, Number(adminMsgMatch[1]));
      return sendJson(res, 200, { ok: true });
    }

    // Admin settings
    if (pathname === '/api/admin/settings' && method === 'GET') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      return sendJson(res, 200, {
        settings: await getSettingsMap(),
        email_notifications_ready: Boolean(String(process.env.RESEND_API_KEY || '').trim()),
      });
    }

    if (pathname === '/api/admin/settings' && method === 'PUT') {
      const admin = await requireAdmin(req, res);
      if (!admin) return;
      const body = await readJson(req);
      const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [key, val] of Object.entries(body)) {
        if (!/^[a-z0-9_]{1,64}$/.test(key)) continue;
        let value = String(val ?? '');
        if (key === 'storefront_countries_json' && value.trim()) {
          let codes = [];
          try { codes = JSON.parse(value); } catch { codes = []; }
          const valid = Array.isArray(codes)
            ? [...new Set(codes.map((c) => String(c || '').trim().toUpperCase()).filter((c) => COUNTRY_CODES.has(c)))]
            : [];
          if (!valid.length) return sendError(res, 400, 'La lista de países de la tienda no es válida');
          value = JSON.stringify(valid);
        }
        await upsert.run(key, value);
      }
      return sendJson(res, 200, { settings: await getSettingsMap() });
    }

    // ─── STATIC FILES & PAGES ────────────────────────────────────
    if (pathname.startsWith('/uploads/')) {
      const rel = pathname.slice('/uploads/'.length);
      if (serveFileSafe(res, UPLOADS_DIR, rel)) return;
      res.writeHead(404);
      return res.end('Not found');
    }

    if (pathname === '/admin' || pathname === '/admin/') {
      return serveFileSafe(res, PUBLIC_DIR, 'admin.html') ? undefined : sendError(res, 404, 'Admin page missing');
    }

    if (pathname === '/' || pathname === '/index.html') {
      return serveFileSafe(res, PUBLIC_DIR, 'index.html');
    }

    // Try exact static asset in public/
    if (pathname !== '/' && serveFileSafe(res, PUBLIC_DIR, pathname.slice(1), req.headers.accept)) {
      return;
    }

    // SPA fallback for storefront routes (/shop, /product/..., /cart, /contact)
    if (!pathname.startsWith('/api/') && !path.extname(pathname)) {
      return serveFileSafe(res, PUBLIC_DIR, 'index.html');
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error('[SIDJONG Server Error]', err);
    if (!res.headersSent) {
      sendError(res, 500, 'Internal server error');
    }
  }
}

module.exports = handler;

if (require.main === module) {
  http.createServer(handler).listen(PORT, HOST, () => {
    console.log(`\n  SIDJONG Storefront running at: http://localhost:${PORT}`);
    console.log(`  SIDJONG Admin Panel running at: http://localhost:${PORT}/admin\n`);
  });
}
