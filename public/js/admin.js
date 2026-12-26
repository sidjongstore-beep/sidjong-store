/* ═══════════════════════════════════════════════════════════════
   SIDJONG Private Admin Panel Controller
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const state = {
    user: null,
    tab: 'dashboard',
    categories: [],
    products: [],
    orders: [],
    zones: [],
    paymentMethods: [],
    messages: [],
    pendingOrders: [],
    knownPendingIds: null,
    notifyTimer: null,
    settings: {},
    productSearch: '',
    orderFilter: '',
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fcfa(n) {
    return `${Math.round(Number(n || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
  }

  function toast(msg, isError = false) {
    const el = document.getElementById('toast-box');
    el.textContent = msg;
    el.style.borderLeftColor = isError ? '#dc2626' : '#e4ee6b';
    el.classList.remove('hide');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add('hide'), 3000);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/auth/login') {
      showLogin();
      throw new Error('Sesión expirada');
    }
    if (!res.ok) throw new Error(data.error || 'Error en la operación');
    return data;
  }

  function openModal(title, html) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = html;
    document.getElementById('modal-backdrop').classList.remove('hide');
  }

  function closeModal() {
    document.getElementById('modal-backdrop').classList.add('hide');
    document.getElementById('modal-body').innerHTML = '';
  }

  function showLogin() {
    stopNotifications();
    state.user = null;
    state.knownPendingIds = null;
    document.getElementById('login-screen').classList.remove('hide');
    document.getElementById('admin-shell').classList.add('hide');
  }

  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.outerHTML = window.icon(el.dataset.icon, Number(el.dataset.size || 18));
  });

  function showShell(user) {
    state.user = user;
    document.getElementById('admin-user-pill').textContent = user.username.charAt(0).toUpperCase();
    document.getElementById('admin-user-pill').title = user.username;
    document.getElementById('login-screen').classList.add('hide');
    document.getElementById('admin-shell').classList.remove('hide');
    switchTab(state.tab);
    startNotifications();
  }

  // Phone photos are several MB; scale them down before uploading
  async function shrinkImage(file) {
    if (file.type === 'image/gif') return file;
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d');
      const toBlob = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.82));
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let blob = await toBlob('image/webp');
      if (!blob || blob.type !== 'image/webp') {
        // No WebP encoder: use JPEG, on white so transparency does not turn black
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        blob = await toBlob('image/jpeg');
      }
      return blob && blob.size < file.size ? blob : file;
    } catch {
      return file;
    }
  }

  async function uploadImageFile(file) {
    const fd = new FormData();
    fd.append('file', await shrinkImage(file), file.name);
    const data = await api('/api/admin/upload', { method: 'POST', body: fd });
    return data.url;
  }

  const TAB_TITLES = {
    dashboard: 'Resumen de la tienda',
    products: 'Gestión de productos',
    categories: 'Categorías y subcategorías',
    orders: 'Pedidos de clientes',
    zones: 'Zonas de envío y métodos de pago',
    messages: 'Mensajes y pedidos por validar',
    settings: 'Ajustes y seguridad',
  };

  const ORDER_STATUS_LABELS = {
    pending: ['Pendiente', 'pill-amber'],
    confirmed: ['Confirmado', 'pill-blue'],
    preparing: ['En preparación', 'pill-navy'],
    shipped: ['Enviado', 'pill-blue'],
    delivered: ['Entregado', 'pill-green'],
    cancelled: ['Cancelado', 'pill-red'],
  };

  const PAY_STATUS_LABELS = {
    pending: ['Pendiente', 'pill-amber'],
    paid: ['Pagado', 'pill-green'],
    failed: ['Fallido', 'pill-red'],
    refunded: ['Reembolsado', 'pill-navy'],
  };

  const PAY_METHOD_LABELS = {
    wave: 'Wave',
    orange_money: 'Orange Money',
    cod: 'Contra entrega',
  };

  const ADMIN_COUNTRIES = Array.isArray(window.SIDJONG_COUNTRIES) ? window.SIDJONG_COUNTRIES : [];
  const adminRegionNames = (() => {
    try { return new Intl.DisplayNames(['es'], { type: 'region' }); } catch { return null; }
  })();
  const adminCountryName = (code) => {
    try { return adminRegionNames?.of(code) || code; } catch { return code; }
  };
  const adminFlag = (code, cls = 'flag') =>
    `<img class="${cls}" src="/flags/${String(code || 'sn').toLowerCase()}.svg" alt="" width="20" height="15" loading="lazy" />`;
  const adminInitials = (text) => String(text || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('');
  const sortedCountries = () =>
    ADMIN_COUNTRIES.map((c) => ({ code: c.code, name: adminCountryName(c.code) })).sort((a, b) => a.name.localeCompare(b.name, 'es'));

  async function loadPaymentMethods() {
    const data = await api('/api/admin/payments');
    state.paymentMethods = data.payment_methods || [];
    return state.paymentMethods;
  }

  // Live name from the payment methods list, then the name saved with the order, then old defaults
  function payName(code, fallbackName = '') {
    const live = state.paymentMethods.find((m) => m.code === code);
    return (live && (live.name_es || live.name)) || fallbackName || PAY_METHOD_LABELS[code] || code;
  }

  async function switchTab(tab) {
    state.tab = tab;
    document.getElementById('topbar-title').textContent = TAB_TITLES[tab] || 'SIDJONG';
    document.getElementById('topbar-date').textContent = new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Dakar' });
    document.querySelectorAll('.nav-item[data-tab]').forEach((b) =>
      b.classList.toggle('active', b.dataset.tab === tab)
    );
    document.getElementById('admin-sidebar').classList.remove('open');
    if (['dashboard', 'orders', 'messages', 'zones'].includes(tab)) await loadPaymentMethods().catch(() => {});

    if (tab === 'dashboard') await renderDashboard();
    else if (tab === 'products') await renderProducts();
    else if (tab === 'categories') await renderCategories();
    else if (tab === 'orders') await renderOrders();
    else if (tab === 'zones') await renderZones();
    else if (tab === 'messages') await renderMessages();
    else if (tab === 'settings') await renderSettings();
  }

  // Headline numbers, as on the dashboard, above each list page
  function statRow(items) {
    return `<div class="stats-grid">${items
      .map(([label, value]) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div></div>`)
      .join('')}</div>`;
  }

  // ─── 1. Dashboard ────────────────────────────────────────────
  async function renderDashboard() {
    const content = document.getElementById('admin-content');
    if (!content.childElementCount) {
      content.innerHTML = '<div class="panel"><p class="card-empty">Cargando resumen…</p></div>';
    }
    const data = await api('/api/admin/dashboard');
    const s = data.stats;
    setBadges(s);

    const kpi = (label, value, unit = '') => `
      <div class="kpi">
        <div class="kpi-label">${label}</div>
        <div class="kpi-value">${value}${unit ? `<small>${unit}</small>` : ''}</div>
      </div>`;
    const go = (tab, label) =>
      `<button type="button" class="round-btn" data-go="${tab}" aria-label="${label}" title="${label}">${window.icon('arrowUpRight', 16)}</button>`;
    const head = (title, sub, tab, label) => `
      <div class="card-head"><div><h3>${title}</h3><p>${sub}</p></div>${go(tab, label)}</div>`;

    // Orders per day: busiest day dark, today lime
    const max = Math.max(1, ...data.daily.map((d) => d.orders));
    const bars = data.daily
      .map((d, i) => {
        const isToday = i === data.daily.length - 1;
        const tone = isToday ? 'lime' : d.orders === 0 ? 'empty' : d.orders === max ? 'dark' : d.orders > max / 2 ? 'mid' : 'light';
        return `
          <div class="bar-col ${isToday ? 'today' : ''}" title="${d.date}: ${d.orders} pedido(s)">
            <div class="bar-track"><div class="bar ${tone}" style="height:${d.orders ? Math.max(24, (d.orders / max) * 100) : 100}%">${d.orders || ''}</div></div>
            <span>${d.date.slice(8)}/${d.date.slice(5, 7)}</span>
          </div>`;
      })
      .join('');
    const periodTotal = data.daily.reduce((sum, d) => sum + d.orders, 0);

    const tones = ['dark', 'mid', 'light', 'pale'];
    const tiles = data.category_sales
      .map((c, i) => `<div class="tile ${tones[i]}"><span>${esc(c.name)}</span><b>${c.units}</b></div>`)
      .join('');

    const paid = Object.entries(data.payments).sort((x, y) => y[1] - x[1]);
    const paidTotal = paid.reduce((sum, [, n]) => sum + n, 0);
    const payTiles = paidTotal
      ? `<div class="pay-map">${paid
          .map(([method, n], i) => `<div class="tile ${['dark', 'mid', 'lime'][i]}"><b>${Math.round((n / paidTotal) * 100)}%</b><span>${esc(payName(method))}</span></div>`)
          .join('')}</div>`
      : '<p class="card-empty">Sin pedidos todavía.</p>';

    const orders = data.recent_orders.slice(0, 4)
      .map((o) => {
        const [lbl, cls] = ORDER_STATUS_LABELS[o.order_status] || [o.order_status, 'pill-navy'];
        const initials = o.customer_name.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('').toUpperCase();
        return `
          <li>
            <span class="when">${esc((o.created_at || '').slice(11, 16))}<small>${esc((o.created_at || '').slice(8, 10))}/${esc((o.created_at || '').slice(5, 7))}</small></span>
            <span class="avatar">${esc(initials)}</span>
            <strong>${esc(o.customer_name)}</strong>
            <span class="extra">${esc(payName(o.payment_method, o.payment_method_name))}</span>
            <span class="extra">${esc(o.zone_name)}</span>
            <span class="amount">${esc(fcfa(o.total_xof))}<span class="pill ${cls}">${esc(lbl)}</span></span>
          </li>`;
      })
      .join('');

    const low = data.low_stock
      .map((p) => `<li><img class="thumb" src="${esc(p.image_url || '/images/cat-mobile.png')}" alt="" /><strong>${esc(p.name)}</strong><span class="pill ${p.stock <= 5 ? 'pill-red' : 'pill-amber'}">${p.stock} uds.</span></li>`)
      .join('');

    content.innerHTML = `
      <div class="stats-grid">
        ${kpi('Pedidos hoy', data.today.orders)}
        ${kpi('Ventas hoy', esc(fcfa(data.today.sales_xof).replace(' FCFA', '')), 'FCFA')}
        ${kpi('Pedidos pendientes', s.pending_orders)}
        ${kpi('Productos activos', s.active_products)}
      </div>

      <div class="dash-grid">
        <section class="card span-8">
          ${head('Actividad de pedidos', 'Pedidos por día, últimos 10 días', 'orders', 'Ver pedidos')}
          <div class="bars">${bars}</div>
          <div class="legend">
            <span><i class="mid"></i><b>${periodTotal}</b> en 10 días</span>
            <span><i class="lime"></i><b>${data.daily[data.daily.length - 1].orders}</b> hoy</span>
            <span><i class="light"></i><b>${data.delivered_orders}</b> de ${data.valid_orders} entregados (total)</span>
          </div>
        </section>
        <section class="card span-4">
          ${head('Categorías', 'Unidades vendidas', 'categories', 'Ver categorías')}
          <div class="tile-grid">${tiles}</div>
        </section>
        <section class="card span-4">
          ${head('Formas de pago', `Total vendido: ${esc(fcfa(s.revenue_xof))}`, 'orders', 'Ver pedidos')}
          ${payTiles}
        </section>
        <section class="card span-8">
          ${head('Últimos pedidos', `${s.total_orders} en total`, 'orders', 'Ver pedidos')}
          ${orders ? `<ul class="order-list">${orders}</ul>` : '<p class="card-empty">Sin pedidos todavía.</p>'}
        </section>
        <section class="card span-12">
          ${head('Stock bajo', 'Productos con 10 unidades o menos', 'products', 'Ver productos')}
          ${low ? `<ul class="low-list">${low}</ul>` : '<p class="card-empty">Todo el inventario tiene stock suficiente.</p>'}
        </section>
      </div>
    `;

    content.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.go)));
  }

  function setBadges(stats) {
    // The bell counts unread contact messages plus orders still waiting to be validated
    const count = (Number(stats.unread_messages) || 0) + (Number(stats.pending_orders) || 0);
    const badge = document.getElementById('msg-badge');
    badge.textContent = count;
    badge.classList.toggle('hide', !count);
    document.getElementById('bell-dot').classList.toggle('hide', !count);
  }

  // ─── Order notifications ─────────────────────────────────────
  const NOTIFY_POLL_MS = 20000;

  function markPendingOrders(pending) {
    state.knownPendingIds = new Set(pending.map((o) => o.id));
  }

  async function refreshNotifications({ announce = true } = {}) {
    try {
      const data = await api('/api/admin/notifications');
      const pending = data.pending_orders || [];
      setBadges({ unread_messages: data.unread_messages, pending_orders: pending.length });

      // Orders that were not pending the last time we looked are new for the admin
      const fresh = announce && state.knownPendingIds
        ? pending.filter((o) => !state.knownPendingIds.has(o.id))
        : [];
      markPendingOrders(pending);
      state.pendingOrders = pending;

      if (fresh.length) {
        const first = fresh[0];
        toast(
          fresh.length === 1
            ? `Nuevo pedido ${first.order_number}: ${first.customer_name} · ${fcfa(first.total_xof)}`
            : `${fresh.length} pedidos nuevos por validar`
        );
        if (state.tab === 'messages') await renderMessages();
      }
    } catch {
      // Session expiry shows the login screen (which stops polling); network errors retry on the next poll
    }
  }

  function stopNotifications() {
    clearInterval(state.notifyTimer);
    state.notifyTimer = null;
  }

  function startNotifications() {
    stopNotifications();
    state.knownPendingIds = null;
    refreshNotifications({ announce: false });
    state.notifyTimer = setInterval(() => {
      if (!document.hidden) refreshNotifications();
    }, NOTIFY_POLL_MS);
  }

  // ─── 2. Products CRUD ────────────────────────────────────────
  async function renderProducts() {
    const [pData, cData] = await Promise.all([api('/api/admin/products'), api('/api/admin/categories')]);
    state.products = pData.products || [];
    state.categories = cData.categories || [];

    const q = state.productSearch.toLowerCase().trim();
    const filtered = q
      ? state.products.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.name_es || '').toLowerCase().includes(q) ||
            (p.sku || '').toLowerCase().includes(q) ||
            (p.category_name || '').toLowerCase().includes(q)
        )
      : state.products;

    const content = document.getElementById('admin-content');
    content.innerHTML = `
      ${statRow([
        ['Productos', state.products.length],
        ['Visibles', state.products.filter((p) => p.is_active).length],
        ['Stock bajo', state.products.filter((p) => p.stock > 0 && p.stock <= 10).length],
        ['Agotados', state.products.filter((p) => p.stock <= 0).length],
      ])}
      <div class="panel">
        <div class="panel-head">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <input id="prod-search-input" value="${esc(state.productSearch)}" placeholder="Buscar por nombre, SKU o categoría…" class="toolbar-input" />
            <span class="pill pill-navy">${filtered.length} producto(s)</span>
          </div>
          <button type="button" class="btn btn-primary" id="new-product-btn">+ Añadir producto</button>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Imagen</th><th>Producto</th><th>Categoría</th><th>Precio (FCFA)</th><th>Stock</th><th>Estado</th><th>Acciones</th></tr>
            </thead>
            <tbody>
              ${filtered
                .map(
                  (p) => `<tr>
                    <td><img class="thumb" src="${esc(p.image_url || '/images/cat-mobile.png')}" alt="" /></td>
                    <td>
                      <strong>${esc(p.name)}</strong>
                      <div style="font-size:0.78rem;color:var(--muted);">
                        ${p.sku ? `SKU: ${esc(p.sku)} · ` : ''}
                        ${p.is_featured ? 'Destacado ' : ''}
                        ${p.is_new ? 'Nuevo ' : ''}
                        ${p.is_offer ? 'Oferta' : ''}
                      </div>
                    </td>
                    <td>${esc(p.category_name || '—')}</td>
                    <td>
                      <strong>${esc(fcfa(p.price_xof))}</strong>
                      ${p.compare_price_xof ? `<br><small style="color:var(--muted);text-decoration:line-through;">${esc(fcfa(p.compare_price_xof))}</small>` : ''}
                    </td>
                    <td><span class="pill ${p.stock <= 0 ? 'pill-red' : p.stock <= 5 ? 'pill-amber' : 'pill-green'}">${p.stock}</span></td>
                    <td><span class="pill ${p.is_active ? 'pill-green' : 'pill-red'}">${p.is_active ? 'Visible' : 'Oculto'}</span></td>
                    <td>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}">Editar</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-prod="${p.id}">Eliminar</button>
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('prod-search-input').addEventListener('input', (e) => {
      state.productSearch = e.target.value;
      const pos = e.target.selectionStart;
      renderProducts().then(() => {
        const inp = document.getElementById('prod-search-input');
        if (inp) {
          inp.focus();
          try { inp.setSelectionRange(pos, pos); } catch {}
        }
      });
    });
    document.getElementById('new-product-btn').addEventListener('click', () => openProductModal(null));
    content.querySelectorAll('[data-edit-prod]').forEach((b) =>
      b.addEventListener('click', () => {
        const prod = state.products.find((x) => x.id === Number(b.dataset.editProd));
        openProductModal(prod);
      })
    );
    content.querySelectorAll('[data-del-prod]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('¿Seguro que deseas eliminar este producto?')) return;
        await api(`/api/admin/products/${b.dataset.delProd}`, { method: 'DELETE' });
        toast('Producto eliminado');
        renderProducts();
      })
    );
  }

  function openProductModal(prod) {
    const isEdit = Boolean(prod);
    const parents = state.categories.filter((c) => !c.parent_id);
    const subs = state.categories.filter((c) => c.parent_id);
    const specsText = Array.isArray(prod?.specs) ? prod.specs.join('\n') : '';
    const gallery = Array.isArray(prod?.gallery) ? [...prod.gallery] : [];

    openModal(
      isEdit ? `Editar producto` : 'Nuevo producto',
      `
      <form id="product-form">
        <div class="field full">
          <label>Fotos del producto (puedes elegir varias)</label>
          <div class="upload-box">
            <img id="pf-preview" class="upload-preview" src="${esc(prod?.image_url || '/images/cat-mobile.png')}" />
            <div style="flex:1;display:grid;gap:8px;">
              <input type="file" id="pf-file" accept="image/*" multiple />
              <input id="pf-image-url" value="${esc(prod?.image_url || '')}" placeholder="O pega una ruta /images/... o /uploads/..." />
            </div>
          </div>
          <div class="gallery-list" id="pf-gallery"></div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>Nombre (Francés — Senegal) *</label>
            <input id="pf-name" required value="${esc(prod?.name || '')}" placeholder="Ej: Chargeur Rapide 65W" />
          </div>
          <div class="field">
            <label>Nombre (Español opcional)</label>
            <input id="pf-name-es" value="${esc(prod?.name_es || '')}" placeholder="Ej: Cargador Rápido 65W" />
          </div>
          <div class="field"><label>Nombre (Inglés)</label><input id="pf-name-en" value="${esc(prod?.name_en || '')}" /></div>
          <div class="field">
            <label>Categoría principal</label>
            <select id="pf-cat">
              <option value="">— Sin categoría —</option>
              ${parents.map((c) => `<option value="${c.id}" ${prod?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Subcategoría</label>
            <select id="pf-sub">
              <option value="">— Ninguna —</option>
              ${subs.map((s) => `<option value="${s.id}" ${prod?.subcategory_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Precio de venta (FCFA / XOF) *</label>
            <input id="pf-price" type="number" required min="0" value="${esc(prod?.price_xof ?? '')}" placeholder="14500" />
          </div>
          <div class="field">
            <label>Precio anterior tachado (FCFA, opcional)</label>
            <input id="pf-compare" type="number" min="0" value="${esc(prod?.compare_price_xof ?? '')}" placeholder="18500" />
          </div>
          <div class="field">
            <label>Stock disponible *</label>
            <input id="pf-stock" type="number" required min="0" value="${esc(prod?.stock ?? 10)}" />
          </div>
          <div class="field">
            <label>SKU / Referencia</label>
            <input id="pf-sku" value="${esc(prod?.sku || '')}" placeholder="SDJ-MOB-010" />
          </div>
          <div class="field full">
            <label>Descripción (Francés)</label>
            <textarea id="pf-desc" rows="3">${esc(prod?.description || '')}</textarea>
          </div>
          <div class="field full">
            <label>Descripción (Español opcional)</label>
            <textarea id="pf-desc-es" rows="2">${esc(prod?.description_es || '')}</textarea>
          </div>
          <div class="field full"><label>Descripción (Inglés)</label><textarea id="pf-desc-en" rows="2">${esc(prod?.description_en || '')}</textarea></div>
          <div class="field full">
            <label>Características clave (una por línea)</label>
            <textarea id="pf-specs" rows="3" placeholder="Puissance : 65W&#10;Garantie : 12 mois">${esc(specsText)}</textarea>
          </div>
          <div class="field full"><label>Características (Español), una por línea</label><textarea id="pf-specs-es" rows="3">${esc((prod?.specs_es || []).join('\n'))}</textarea></div>
          <div class="field full"><label>Características (Inglés), una por línea</label><textarea id="pf-specs-en" rows="3">${esc((prod?.specs_en || []).join('\n'))}</textarea></div>
        </div>

        <div class="check-row">
          <label><input type="checkbox" id="pf-featured" ${prod?.is_featured ? 'checked' : ''} /> ${window.icon('star', 16)} Destacado</label>
          <label><input type="checkbox" id="pf-new" ${prod?.is_new ? 'checked' : ''} /> ${window.icon('zap', 16)} Novedad</label>
          <label><input type="checkbox" id="pf-offer" ${prod?.is_offer ? 'checked' : ''} /> ${window.icon('fire', 16)} Oferta</label>
          <label><input type="checkbox" id="pf-active" ${prod?.is_active !== false ? 'checked' : ''} /> ${window.icon('eye', 16)} Visible en tienda</label>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="pf-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear producto'}</button>
        </div>
      </form>
      `
    );

    const preview = document.getElementById('pf-preview');
    const urlInput = document.getElementById('pf-image-url');
    // gallery[0] is the main photo
    if (prod?.image_url) {
      const at = gallery.indexOf(prod.image_url);
      if (at > -1) gallery.splice(at, 1);
      gallery.unshift(prod.image_url);
    }

    function drawGallery() {
      urlInput.value = gallery[0] || '';
      preview.src = gallery[0] || '/images/cat-mobile.png';
      const box = document.getElementById('pf-gallery');
      box.innerHTML = gallery
        .map(
          (url, i) => `<figure>
            <img src="${esc(url)}" alt="" />
            ${i === 0
              ? '<span class="pill pill-amber">Principal</span>'
              : `<button type="button" class="btn btn-outline btn-sm" data-main="${i}">Principal</button>`}
            <button type="button" class="btn btn-danger btn-sm" data-remove="${i}">Quitar</button>
          </figure>`
        )
        .join('');
      box.querySelectorAll('[data-main]').forEach((b) =>
        b.addEventListener('click', () => {
          gallery.unshift(...gallery.splice(Number(b.dataset.main), 1));
          drawGallery();
        })
      );
      box.querySelectorAll('[data-remove]').forEach((b) =>
        b.addEventListener('click', () => {
          gallery.splice(Number(b.dataset.remove), 1);
          drawGallery();
        })
      );
    }
    drawGallery();

    document.getElementById('pf-file').addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      if (!files.length) return;
      const submit = document.querySelector('#product-form button[type=submit]');
      submit.disabled = true;
      try {
        toast('Subiendo…');
        for (const file of files) {
          gallery.push(await uploadImageFile(file));
          drawGallery();
        }
        toast('Fotos subidas correctamente');
      } catch (err) {
        toast(err.message, true);
      }
      submit.disabled = false;
      e.target.value = '';
    });
    urlInput.addEventListener('change', () => {
      const url = urlInput.value.trim();
      if (!url) return;
      const at = gallery.indexOf(url);
      if (at > -1) gallery.splice(at, 1);
      gallery.unshift(url);
      drawGallery();
    });
    document.getElementById('pf-cancel').addEventListener('click', closeModal);

    document.getElementById('product-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const specs = document
        .getElementById('pf-specs')
        .value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const imageUrl = urlInput.value.trim();
      const finalGallery = imageUrl ? [imageUrl, ...gallery.filter((x) => x !== imageUrl)] : [];

      const payload = {
        name: document.getElementById('pf-name').value.trim(),
        name_es: document.getElementById('pf-name-es').value.trim(),
        name_en: document.getElementById('pf-name-en').value.trim(),
        category_id: document.getElementById('pf-cat').value || null,
        subcategory_id: document.getElementById('pf-sub').value || null,
        price_xof: Number(document.getElementById('pf-price').value || 0),
        compare_price_xof: document.getElementById('pf-compare').value === '' ? null : Number(document.getElementById('pf-compare').value),
        stock: Number(document.getElementById('pf-stock').value || 0),
        sku: document.getElementById('pf-sku').value.trim(),
        description: document.getElementById('pf-desc').value.trim(),
        description_es: document.getElementById('pf-desc-es').value.trim(),
        description_en: document.getElementById('pf-desc-en').value.trim(),
        image_url: imageUrl,
        gallery: finalGallery,
        specs,
        specs_es: document.getElementById('pf-specs-es').value.split('\n'),
        specs_en: document.getElementById('pf-specs-en').value.split('\n'),
        is_featured: document.getElementById('pf-featured').checked,
        is_new: document.getElementById('pf-new').checked,
        is_offer: document.getElementById('pf-offer').checked,
        is_active: document.getElementById('pf-active').checked,
      };

      try {
        if (isEdit) {
          await api(`/api/admin/products/${prod.id}`, { method: 'PUT', body: JSON.stringify(payload) });
          toast('Producto actualizado');
        } else {
          await api('/api/admin/products', { method: 'POST', body: JSON.stringify(payload) });
          toast('Producto creado');
        }
        closeModal();
        renderProducts();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // ─── 3. Categories CRUD ──────────────────────────────────────
  async function renderCategories() {
    const data = await api('/api/admin/categories');
    state.categories = data.categories || [];
    const parents = state.categories.filter((c) => !c.parent_id);

    const content = document.getElementById('admin-content');
    content.innerHTML = `
      ${statRow([
        ['Categorías', state.categories.filter((c) => !c.parent_id).length],
        ['Subcategorías', state.categories.filter((c) => c.parent_id).length + state.categories.reduce((n, c) => n + (c.subcategories || []).length, 0)],
      ])}
      <div class="panel">
        <div class="panel-head">
          <div>
            <h3>Categorías y subcategorías dinámicas</h3>
            <small style="color:var(--muted);">Todo cambio aquí actualiza al instante el menú y la portada de la tienda.</small>
          </div>
          <button type="button" class="btn btn-primary" id="new-cat-btn">+ Añadir categoría</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Imagen</th><th>Nombre</th><th>Tipo</th><th>Orden</th><th>Productos</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>
              ${parents
                .map((c) => {
                  const subs = state.categories.filter((s) => s.parent_id === c.id);
                  return `
                    <tr>
                      <td><img class="thumb" src="${esc(c.image_url || '/images/cat-others.png')}" /></td>
                      <td><strong>${esc(c.name)}</strong><br><small style="color:var(--muted);">${esc(c.name_es || '')}</small></td>
                      <td><span class="pill pill-navy">Principal</span></td>
                      <td>${c.sort_order}</td>
                      <td>${c.product_count || 0}</td>
                      <td><span class="pill ${c.is_active ? 'pill-green' : 'pill-red'}">${c.is_active ? 'Activa' : 'Oculta'}</span></td>
                      <td>
                        <div style="display:flex;gap:6px;">
                          <button type="button" class="btn btn-outline btn-sm" data-edit-cat="${c.id}">Editar</button>
                          <button type="button" class="btn btn-danger btn-sm" data-del-cat="${c.id}">Eliminar</button>
                        </div>
                      </td>
                    </tr>
                    ${subs
                      .map(
                        (s) => `<tr class="sub-row">
                          <td></td>
                          <td style="padding-left:24px;">${window.icon('arrowElbow', 15)} ${esc(s.name)} <small style="color:var(--muted);">(${esc(s.name_es || '')})</small></td>
                          <td><span class="pill pill-blue">Subcategoría</span></td>
                          <td>${s.sort_order}</td>
                          <td>${s.product_count || 0}</td>
                          <td><span class="pill ${s.is_active ? 'pill-green' : 'pill-red'}">${s.is_active ? 'Activa' : 'Oculta'}</span></td>
                          <td>
                            <div style="display:flex;gap:6px;">
                              <button type="button" class="btn btn-outline btn-sm" data-edit-cat="${s.id}">Editar</button>
                              <button type="button" class="btn btn-danger btn-sm" data-del-cat="${s.id}">Eliminar</button>
                            </div>
                          </td>
                        </tr>`
                      )
                      .join('')}
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('new-cat-btn').addEventListener('click', () => openCategoryModal(null));
    content.querySelectorAll('[data-edit-cat]').forEach((b) =>
      b.addEventListener('click', () => openCategoryModal(state.categories.find((x) => x.id === Number(b.dataset.editCat))))
    );
    content.querySelectorAll('[data-del-cat]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta categoría? Los productos quedarán sin categoría asignada.')) return;
        await api(`/api/admin/categories/${b.dataset.delCat}`, { method: 'DELETE' });
        toast('Categoría eliminada');
        renderCategories();
      })
    );
    await renderCollections(content);
  }

  async function renderCollections(content) {
    const { collections } = await api('/api/admin/collections');
    const { products } = await api('/api/admin/products');
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="panel-head">
        <div><h3>Colecciones</h3><small style="color:var(--muted);">Grupos de productos de cualquier categoría que aparecen en la portada.</small></div>
        <button type="button" class="btn btn-primary" data-new>+ Añadir colección</button>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Nombre</th><th>Orden</th><th>Productos</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${collections.map((c) => `<tr>
          <td><strong>${esc(c.name)}</strong></td><td>${c.sort_order}</td><td>${c.product_ids.length}</td>
          <td><span class="pill ${c.is_active ? 'pill-green' : 'pill-red'}">${c.is_active ? 'Visible' : 'Oculta'}</span></td>
          <td><button type="button" class="btn btn-outline btn-sm" data-edit="${c.id}">Editar</button>
              <button type="button" class="btn btn-danger btn-sm" data-del="${c.id}">Eliminar</button></td>
        </tr>`).join('') || '<tr><td colspan="5">Todavía no hay colecciones.</td></tr>'}</tbody>
      </table></div>`;
    content.appendChild(panel);
    panel.querySelector('[data-new]').addEventListener('click', () => openCollectionModal(null, products));
    panel.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openCollectionModal(collections.find((c) => c.id === Number(b.dataset.edit)), products)));
    panel.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta colección? Los productos no se borran.')) return;
        await api(`/api/admin/collections/${b.dataset.del}`, { method: 'DELETE' });
        toast('Colección eliminada');
        renderCategories();
      }));
  }

  function openCollectionModal(coll, products) {
    const field = (id, label, value, extra = '') =>
      `<div class="field"><label>${label}</label><input id="${id}" value="${esc(value)}" ${extra} /></div>`;
    openModal(coll ? 'Editar colección' : 'Nueva colección', `
      <form id="coll-form">
        <div class="form-grid">
          ${field('co-name', 'Nombre (Francés) *', coll?.name || '', 'required')}
          ${field('co-es', 'Nombre (Español)', coll?.name_es || '')}
          ${field('co-en', 'Nombre (Inglés)', coll?.name_en || '')}
          ${field('co-order', 'Orden', coll?.sort_order ?? 0, 'type="number"')}
        </div>
        <p><strong>Productos de la colección</strong></p>
        <div style="max-height:220px;overflow:auto;margin-bottom:12px;">
          ${products.map((p) => `<label style="display:block;padding:4px 0;"><input type="checkbox" name="co-prod" value="${p.id}" ${coll?.product_ids.includes(p.id) ? 'checked' : ''} /> ${esc(p.name)}</label>`).join('')}
        </div>
        <div class="check-row"><label><input type="checkbox" id="co-active" ${coll?.is_active !== false ? 'checked' : ''} /> Visible en la web</label></div>
        <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">Guardar</button></div>
      </form>`);
    const value = (id) => document.getElementById(id).value.trim();
    document.getElementById('coll-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: value('co-name'), name_es: value('co-es'), name_en: value('co-en'), sort_order: Number(value('co-order') || 0),
        is_active: document.getElementById('co-active').checked,
        product_ids: [...document.querySelectorAll('input[name="co-prod"]:checked')].map((i) => Number(i.value)),
      };
      try {
        await api(`/api/admin/collections${coll ? `/${coll.id}` : ''}`, { method: coll ? 'PUT' : 'POST', body: JSON.stringify(payload) });
        toast('Colección guardada');
        closeModal();
        renderCategories();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  function openCategoryModal(cat) {
    const isEdit = Boolean(cat);
    const parents = state.categories.filter((c) => !c.parent_id && (!cat || c.id !== cat.id));

    openModal(
      isEdit ? 'Editar categoría' : 'Nueva categoría o subcategoría',
      `
      <form id="cat-form">
        <div class="field full">
          <label>Imagen (para categorías principales)</label>
          <div class="upload-box">
            <img id="cf-preview" class="upload-preview" src="${esc(cat?.image_url || '/images/cat-others.png')}" />
            <div style="flex:1;display:grid;gap:8px;">
              <input type="file" id="cf-file" accept="image/*" />
              <input id="cf-img" value="${esc(cat?.image_url || '')}" placeholder="/images/cat-others.png" />
            </div>
          </div>
        </div>
        <div class="form-grid">
          <div class="field"><label>Nombre (Francés) *</label><input id="cf-name" required value="${esc(cat?.name || '')}" /></div>
          <div class="field"><label>Nombre (Español)</label><input id="cf-name-es" value="${esc(cat?.name_es || '')}" /></div>
          <div class="field"><label>Nombre (Inglés)</label><input id="cf-name-en" value="${esc(cat?.name_en || '')}" /></div>
          <div class="field">
            <label>Categoría padre (dejar vacío si es principal)</label>
            <select id="cf-parent">
              <option value="">— Categoría principal —</option>
              ${parents.map((p) => `<option value="${p.id}" ${cat?.parent_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>Orden de aparición</label><input id="cf-order" type="number" value="${esc(cat?.sort_order ?? 0)}" /></div>
          <div class="field full"><label>Descripción (Francés)</label><textarea id="cf-desc" rows="2">${esc(cat?.description || '')}</textarea></div>
          <div class="field full"><label>Descripción (Español)</label><textarea id="cf-desc-es" rows="2">${esc(cat?.description_es || '')}</textarea></div>
          <div class="field full"><label>Descripción (Inglés)</label><textarea id="cf-desc-en" rows="2">${esc(cat?.description_en || '')}</textarea></div>
        </div>
        <div class="check-row">
          <label><input type="checkbox" id="cf-active" ${cat?.is_active !== false ? 'checked' : ''} /> Activa y visible en la web</label>
          <label><input type="checkbox" id="cf-featured" ${cat?.is_featured ? 'checked' : ''} /> Destacada (primero en la portada)</label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="cf-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Guardar cambios' : 'Crear categoría'}</button>
        </div>
      </form>`
    );

    const preview = document.getElementById('cf-preview');
    const imgInput = document.getElementById('cf-img');
    document.getElementById('cf-file').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const u = await uploadImageFile(f);
        imgInput.value = u;
        preview.src = u;
        toast('Imagen subida');
      } catch (err) {
        toast(err.message, true);
      }
    });
    document.getElementById('cf-cancel').addEventListener('click', closeModal);
    document.getElementById('cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById('cf-name').value.trim(),
        name_es: document.getElementById('cf-name-es').value.trim(),
        name_en: document.getElementById('cf-name-en').value.trim(),
        parent_id: document.getElementById('cf-parent').value || null,
        sort_order: Number(document.getElementById('cf-order').value || 0),
        description: document.getElementById('cf-desc').value.trim(),
        description_es: document.getElementById('cf-desc-es').value.trim(),
        description_en: document.getElementById('cf-desc-en').value.trim(),
        image_url: imgInput.value.trim(),
        is_active: document.getElementById('cf-active').checked,
        is_featured: document.getElementById('cf-featured').checked,
      };
      if (isEdit) await api(`/api/admin/categories/${cat.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      else await api('/api/admin/categories', { method: 'POST', body: JSON.stringify(payload) });
      toast(isEdit ? 'Categoría actualizada' : 'Categoría creada');
      closeModal();
      renderCategories();
    });
  }

  // ─── 4. Orders Management ────────────────────────────────────
  function expiryState(expiresAt) {
    const left = expiresAt - Date.now();
    if (left <= 0) return ['Se cancela en breve', 'pill-red'];
    const hours = Math.floor(left / 3600000);
    const minutes = Math.floor((left % 3600000) / 60000);
    const label = hours ? `Caduca en ${hours} h ${String(minutes).padStart(2, '0')} min` : `Caduca en ${Math.max(1, minutes)} min`;
    return [label, hours < 12 ? 'pill-red' : 'pill-amber'];
  }

  function expiryPill(expiresAt) {
    const [label, cls] = expiryState(expiresAt);
    return `<span class="pill ${cls} expiry-pill" data-expires="${Number(expiresAt)}">${label}</span>`;
  }

  // One timer keeps every visible countdown current
  setInterval(() => {
    document.querySelectorAll('[data-expires]').forEach((el) => {
      const [label, cls] = expiryState(Number(el.dataset.expires));
      el.textContent = label;
      el.classList.toggle('pill-red', cls === 'pill-red');
      el.classList.toggle('pill-amber', cls === 'pill-amber');
    });
  }, 30000);

  async function renderOrders() {
    const query = state.orderFilter ? `?status=${encodeURIComponent(state.orderFilter)}` : '';
    const data = await api(`/api/admin/orders${query}`);
    state.orders = data.orders || [];

    const content = document.getElementById('admin-content');
    content.innerHTML = `
      ${statRow([
        [state.orderFilter ? 'Pedidos (filtro)' : 'Pedidos', state.orders.length],
        ['Pendientes', state.orders.filter((o) => o.order_status === 'pending').length],
        ['Entregados', state.orders.filter((o) => o.order_status === 'delivered').length],
        ['Pagados', state.orders.filter((o) => o.payment_status === 'paid').length],
      ])}
      <div class="panel">
        <div class="panel-head">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <select id="order-status-filter" class="toolbar-input">
              <option value="">Todos los estados</option>
              ${Object.entries(ORDER_STATUS_LABELS).map(([k, [lbl]]) => `<option value="${k}" ${state.orderFilter === k ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
            <span class="pill pill-navy">${state.orders.length} pedido(s)</span>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Pedido</th><th>Cliente</th><th>Entrega</th><th>Pago</th><th>Total</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>
              ${state.orders.length
                ? state.orders
                    .map((o) => {
                      const [sLbl, sCls] = ORDER_STATUS_LABELS[o.order_status] || [o.order_status, 'pill-navy'];
                      const [pLbl, pCls] = PAY_STATUS_LABELS[o.payment_status] || [o.payment_status, 'pill-navy'];
                      return `<tr>
                        <td><strong>${esc(o.order_number)}</strong><br><small style="color:var(--muted);">${esc((o.created_at || '').slice(0, 16))}</small></td>
                        <td><strong>${esc(o.customer_name)}</strong><br><small style="color:var(--muted);">${esc(o.customer_phone)}</small></td>
                        <td>${esc(o.zone_name)}<br><small style="color:var(--muted);">${esc(o.address)}</small></td>
                        <td>${esc(payName(o.payment_method, o.payment_method_name))}<br><span class="pill ${pCls}" style="margin-top:4px;">${pLbl}</span></td>
                        <td><strong>${esc(fcfa(o.total_xof))}</strong></td>
                        <td><span class="pill ${sCls}">${sLbl}</span>${o.expires_at ? `<br>${expiryPill(o.expires_at)}` : ''}</td>
                        <td><button type="button" class="btn btn-navy btn-sm" data-view-order="${o.id}">Gestionar</button></td>
                      </tr>`;
                    })
                    .join('')
                : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:26px;">No hay pedidos con este filtro.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    document.getElementById('order-status-filter').addEventListener('change', (e) => {
      state.orderFilter = e.target.value;
      renderOrders();
    });
    content.querySelectorAll('[data-view-order]').forEach((b) =>
      b.addEventListener('click', () => openOrderModal(state.orders.find((x) => x.id === Number(b.dataset.viewOrder))))
    );
  }

  function openOrderModal(o, onSaved = renderOrders) {
    const cleanPhone = String(o.customer_phone || '').replace(/\D/g, '');
    const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(`Bonjour ${o.customer_name}, concernant votre commande SIDJONG ${o.order_number} (${fcfa(o.total_xof)}) : `)}`;
    openModal(
      `Pedido ${o.order_number}`,
      `
      <div style="display:grid;gap:14px;">
        ${o.expires_at ? `
        <div class="expiry-note">
          ${expiryPill(o.expires_at)}
          <span>Si sigue pendiente y sin pagar, se cancelará solo y el stock volverá a la tienda. Cámbialo a <strong>Confirmado</strong> o marca el pago como <strong>Pagado</strong> para conservarlo.</span>
        </div>` : ''}
        <div style="background:var(--bg);padding:14px;border-radius:12px;font-size:0.9rem;">
          <strong>Cliente:</strong> ${esc(o.customer_name)} · ${esc(o.customer_phone)} ${o.customer_email ? `· ${esc(o.customer_email)}` : ''}<br>
          <strong>Entrega:</strong> ${esc(o.zone_name)} — ${esc(o.address)} (${esc(o.city)})<br>
          ${o.notes ? `<strong>Notas:</strong> ${esc(o.notes)}<br>` : ''}
          <strong>Método:</strong> ${esc(payName(o.payment_method, o.payment_method_name))}${o.country_code ? ` · ${adminFlag(o.country_code)} ${esc(adminCountryName(o.country_code))}` : ''}
        </div>

        <div>
          <h4 style="margin:0 0 8px;color:var(--navy);">Artículos del pedido</h4>
          ${(o.items || []).map((i) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border);font-size:0.9rem;"><span>${i.qty}× ${esc(i.name)}</span><strong>${esc(fcfa(i.price_xof * i.qty))}</strong></div>`).join('')}
          <div style="display:flex;justify-content:space-between;padding:8px 0;color:var(--muted);font-size:0.88rem;"><span>Envío (${esc(o.zone_name)})</span><span>${esc(fcfa(o.delivery_fee_xof))}</span></div>
          <div style="display:flex;justify-content:space-between;padding:8px 0;font-size:1.05rem;font-weight:800;color:var(--navy);"><span>Total</span><span>${esc(fcfa(o.total_xof))}</span></div>
        </div>

        <form id="order-update-form" class="form-grid">
          <div class="field">
            <label for="of-status">Estado del pedido</label>
            <select id="of-status">
              ${Object.entries(ORDER_STATUS_LABELS).map(([k, [lbl]]) => `<option value="${k}" ${o.order_status === k ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
            <small style="color:var(--muted);font-size:0.8rem;">Si cambias el estado o marcas el pago como recibido y el cliente dejó su email, recibirá un aviso por correo.</small>
          </div>
          <div class="field">
            <label>Estado del pago</label>
            <select id="of-pay-status">
              ${Object.entries(PAY_STATUS_LABELS).map(([k, [lbl]]) => `<option value="${k}" ${o.payment_status === k ? 'selected' : ''}>${lbl}</option>`).join('')}
            </select>
          </div>
          <div class="field full">
            <label>Referencia del pago</label>
            <input id="of-pay-ref" value="${esc(o.payment_ref || '')}" placeholder="Ej: WV-883421" />
          </div>
          <div class="field full" style="display:flex;flex-direction:row;justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0;">
            <a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn" style="background:#25d366;color:#fff;">${window.icon('whatsapp', 17)} WhatsApp al cliente</a>
            <button type="submit" class="btn btn-primary">Guardar actualización</button>
          </div>
        </form>
      </div>`
    );

    document.getElementById('order-update-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = await api(`/api/admin/orders/${o.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          order_status: document.getElementById('of-status').value,
          payment_status: document.getElementById('of-pay-status').value,
          payment_ref: document.getElementById('of-pay-ref').value.trim(),
        }),
      });
      toast(data.customer_notified ? 'Pedido actualizado. Se envió el aviso al cliente por email.' : 'Pedido actualizado');
      closeModal();
      onSaved();
      refreshNotifications({ announce: false });
    });
  }

  // ─── 5. Delivery Zones & payment methods ─────────────────────
  async function renderZones() {
    const data = await api('/api/admin/zones');
    await loadPaymentMethods().catch(() => {});
    state.zones = data.zones || [];
    const content = document.getElementById('admin-content');
    content.innerHTML = `
      ${statRow([
        ['Zonas', state.zones.length],
        ['Envío desde', state.zones.length ? esc(fcfa(Math.min(...state.zones.map((z) => z.fee_xof)))) : '—'],
        ['Métodos de pago', state.paymentMethods.filter((m) => m.is_active).length],
      ])}
      <div class="panel">
        <div class="panel-head">
          <div class="panel-title">
            <h3>Zonas y tarifas de envío (FCFA)</h3>
            <small>El cliente elige su país entre los países activos (ver panel «Países visibles en la tienda») y solo ve las zonas de envío y los métodos de pago disponibles en ese país.</small>
          </div>
          <button type="button" class="btn btn-primary" id="new-zone-btn">+ Añadir zona</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Zona</th><th>País</th><th>Barrios / Ciudades</th><th>Coste</th><th>Gratis desde</th><th>Plazo</th><th>Acciones</th></tr></thead>
            <tbody>
              ${state.zones.length
                ? state.zones
                .map(
                  (z) => `<tr>
                    <td><strong>${esc(z.name)}</strong></td>
                    <td><span class="zone-country">${adminFlag(z.country_code)} ${esc(adminCountryName(z.country_code || 'SN'))}</span></td>
                    <td style="font-size:0.82rem;color:var(--muted);max-width:260px;">${esc(z.areas)}</td>
                    <td><strong>${esc(fcfa(z.fee_xof))}</strong></td>
                    <td>${z.free_above_xof ? esc(fcfa(z.free_above_xof)) : '—'}</td>
                    <td>${esc(z.estimated_time)}</td>
                    <td>
                      <div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-outline btn-sm" data-edit-zone="${z.id}">Editar</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-zone="${z.id}">Eliminar</button>
                      </div>
                    </td>
                  </tr>`
                )
                .join('')
                : '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:24px;">Aún no hay zonas de envío.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
    document.getElementById('new-zone-btn').addEventListener('click', () => openZoneModal(null));
    content.querySelectorAll('[data-edit-zone]').forEach((b) =>
      b.addEventListener('click', () => openZoneModal(state.zones.find((x) => x.id === Number(b.dataset.editZone))))
    );
    content.querySelectorAll('[data-del-zone]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta zona de envío?')) return;
        await api(`/api/admin/zones/${b.dataset.delZone}`, { method: 'DELETE' });
        toast('Zona eliminada');
        renderZones();
      })
    );
    renderPayments(content);
    renderStoreCountries(content);
  }

  function renderPayments(content) {
    const methods = state.paymentMethods;
    const countryCell = (m) => {
      if (!m.countries.length) return '<span class="pill pill-navy">Todos los países</span>';
      const shown = m.countries.slice(0, 4);
      const names = shown.map((c) => adminCountryName(c)).join(', ');
      return `<span class="pm-countries">${shown.map((c) => adminFlag(c)).join('')}<span>${esc(names)}${m.countries.length > shown.length ? ` +${m.countries.length - shown.length}` : ''}</span></span>`;
    };
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">
          <h3>Métodos de pago por país</h3>
          <small>Añade cualquier método de pago que uses (Wave, Orange Money, efectivo, transferencia, PayPal, mobile money local…). Marca los países donde funciona o elige «Todos los países». El cliente solo ve los métodos disponibles en el país que elige.</small>
        </div>
        <button type="button" class="btn btn-primary" data-add-payment>+ Añadir método de pago</button>
      </div>
      ${methods.length
        ? `<div class="table-wrap"><table>
        <thead><tr><th>Método</th><th>Países</th><th>Referencia</th><th>Orden</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>
          ${methods
            .map(
              (m) => `<tr>
                <td><div class="pm-name"><span class="pm-mono">${esc(adminInitials(m.name) || '•')}</span><div><strong>${esc(m.name_es || m.name)}</strong>${m.name_es && m.name_es !== m.name ? `<small>FR: ${esc(m.name)}</small>` : ''}${m.details_fr ? `<small>${esc(m.details_fr)}</small>` : ''}</div></div></td>
                <td>${countryCell(m)}</td>
                <td>${m.requires_ref ? '<span class="pm-tag">Sí</span>' : '<span class="pm-tag">No</span>'}</td>
                <td>${m.sort_order}</td>
                <td><span class="pill ${m.is_active ? 'pill-green' : 'pill-red'}">${m.is_active ? 'Activo' : 'Oculto'}</span></td>
                <td>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="btn btn-outline btn-sm" data-edit-payment="${m.id}">Editar</button>
                    <button type="button" class="btn btn-danger btn-sm" data-del-payment="${m.id}">Eliminar</button>
                  </div>
                </td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table></div>`
        : '<p class="card-empty">No hay métodos de pago. Añade el primero para que los clientes puedan hacer pedidos.</p>'}
    `;
    content.appendChild(panel);
    panel.querySelector('[data-add-payment]').addEventListener('click', () => openPaymentModal(null));
    panel.querySelectorAll('[data-edit-payment]').forEach((b) =>
      b.addEventListener('click', () => openPaymentModal(methods.find((m) => m.id === Number(b.dataset.editPayment))))
    );
    panel.querySelectorAll('[data-del-payment]').forEach((b) =>
      b.addEventListener('click', async () => {
        const m = methods.find((x) => x.id === Number(b.dataset.delPayment));
        if (!m || !confirm(`¿Eliminar el método de pago "${m.name_es || m.name}"? Los pedidos antiguos conservarán su nombre.`)) return;
        try {
          await api(`/api/admin/payments/${b.dataset.delPayment}`, { method: 'DELETE' });
          toast('Método de pago eliminado');
          renderZones();
        } catch (err) {
          toast(err.message, true);
        }
      })
    );
  }

  async function renderStoreCountries(content) {
    const data = await api('/api/admin/settings').catch(() => ({ settings: {} }));
    state.settings = data.settings || {};
    const countries = sortedCountries();
    if (!countries.length) return;
    let visible = null;
    try {
      const parsed = JSON.parse(state.settings.storefront_countries_json || '[]');
      if (Array.isArray(parsed) && parsed.length) visible = new Set(parsed.map((c) => String(c || '').toUpperCase()));
    } catch {
      visible = null;
    }
    const isOn = (code) => !visible || visible.has(code);
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">
          <h3>Países visibles en la tienda</h3>
          <small>Desmarca los países que no quieres ofrecer: desaparecen del selector de país de la tienda. Si un cliente tenía guardado un país desactivado, la tienda le propone un país activo.</small>
        </div>
        <button type="button" class="btn btn-primary" id="sc-save">Guardar países</button>
      </div>
      <div class="sc-tools">
        <input id="sc-search" class="cell-input" placeholder="Buscar país…" aria-label="Buscar país" autocomplete="off" />
        <span class="pill pill-navy" id="sc-count" aria-live="polite"></span>
        <button type="button" class="btn btn-outline btn-sm" id="sc-all">Activar todos</button>
      </div>
      <div class="country-checks sc-list" id="sc-list" role="group" aria-label="Países visibles en la tienda">
        ${countries.map((c) => `<label data-name="${esc(c.name)}" data-code="${c.code}"><input type="checkbox" value="${c.code}" ${isOn(c.code) ? 'checked' : ''} />${adminFlag(c.code)}<span>${esc(c.name)}</span></label>`).join('')}
      </div>
    `;
    content.appendChild(panel);

    const list = panel.querySelector('#sc-list');
    const search = panel.querySelector('#sc-search');
    const count = panel.querySelector('#sc-count');
    const allBtn = panel.querySelector('#sc-all');
    const checks = [...list.querySelectorAll('input[type="checkbox"]')];
    const refreshCount = () => {
      const on = checks.filter((i) => i.checked).length;
      count.textContent = `${on} de ${checks.length} activos`;
      count.classList.toggle('pill-green', on === checks.length);
      count.classList.toggle('pill-navy', on !== checks.length);
    };
    refreshCount();
    list.addEventListener('change', refreshCount);
    allBtn.addEventListener('click', () => {
      checks.forEach((i) => {
        if (i.closest('label').style.display !== 'none') i.checked = true;
      });
      refreshCount();
    });
    search.addEventListener('input', () => {
      const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const q = fold(search.value.trim());
      [...list.children].forEach((label) => {
        label.style.display = !q || fold(label.dataset.name).includes(q) || label.dataset.code.toLowerCase().includes(q) ? '' : 'none';
      });
      allBtn.textContent = q ? 'Activar los mostrados' : 'Activar todos';
    });
    panel.querySelector('#sc-save').addEventListener('click', async () => {
      const codes = checks.filter((i) => i.checked).map((i) => i.value);
      if (!codes.length) {
        toast('Activa al menos un país para la tienda', true);
        return;
      }
      const value = codes.length === countries.length ? '' : JSON.stringify(codes);
      try {
        const res = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify({ storefront_countries_json: value }) });
        state.settings = res.settings || state.settings;
        toast(codes.length === countries.length ? 'Todos los países están visibles en la tienda' : `Ajustes guardados. La tienda muestra ${codes.length} país(es).`);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  function openPaymentModal(m) {
    const isEdit = Boolean(m);
    const selected = new Set(m?.countries || []);
    const allCountries = selected.size === 0;
    const countries = sortedCountries();
    openModal(
      isEdit ? 'Editar método de pago' : 'Nuevo método de pago',
      `
      <form id="payment-form">
        <div class="form-grid">
          <div class="field"><label>Nombre (FR) *</label><input id="pm-name" required maxlength="80" value="${esc(m?.name || '')}" placeholder="Ej: MTN Mobile Money" /></div>
          <div class="field"><label>Nombre (ES)</label><input id="pm-name-es" maxlength="80" value="${esc(m?.name_es || '')}" /></div>
          <div class="field"><label>Nombre (EN)</label><input id="pm-name-en" maxlength="80" value="${esc(m?.name_en || '')}" /></div>
          <div class="field full">
            <label>Países donde está disponible</label>
            <label class="check-inline"><input type="checkbox" id="pm-all" ${allCountries ? 'checked' : ''} /> Todos los países</label>
            <input id="pm-country-search" class="cell-input" placeholder="Buscar país…" ${allCountries ? 'disabled' : ''} style="margin-bottom:8px;max-width:320px;" />
            <div class="country-checks ${allCountries ? 'disabled' : ''}" id="pm-countries">
              ${countries.map((c) => `<label><input type="checkbox" value="${c.code}" ${selected.has(c.code) ? 'checked' : ''} />${adminFlag(c.code)}<span>${esc(c.name)}</span></label>`).join('')}
            </div>
            <small style="color:var(--muted);font-size:0.8rem;">Si desmarcas «Todos los países», elige al menos un país de la lista.</small>
          </div>
          <div class="field full"><label>Instrucciones de pago (FR)</label><textarea id="pm-details-fr" rows="2" maxlength="1000" placeholder="Ej: Envía {total} al 77 123 45 67 (SIDJONG) indicando la referencia {ref}.">${esc(m?.details_fr || '')}</textarea></div>
          <div class="field full"><label>Instrucciones de pago (ES)</label><textarea id="pm-details-es" rows="2" maxlength="1000">${esc(m?.details_es || '')}</textarea></div>
          <div class="field full"><label>Instrucciones de pago (EN)</label><textarea id="pm-details-en" rows="2" maxlength="1000">${esc(m?.details_en || '')}</textarea></div>
          <div class="field full"><small style="color:var(--muted);font-size:0.8rem;">Se muestran en el checkout y en el email del cliente. Puedes usar {total} (importe del pedido), {ref} (número de pedido) y {method} (nombre del método). Si lo dejas vacío se usa el texto por defecto.</small></div>
          <div class="field"><label>Orden</label><input id="pm-order" type="number" value="${esc(m?.sort_order ?? 10)}" /></div>
          <div class="field full" style="flex-direction:row;gap:22px;flex-wrap:wrap;">
            <label class="check-inline" style="margin:0;"><input type="checkbox" id="pm-ref" ${m?.requires_ref ? 'checked' : ''} /> Pedir referencia de pago al cliente</label>
            <label class="check-inline" style="margin:0;"><input type="checkbox" id="pm-active" ${m ? (m.is_active ? 'checked' : '') : 'checked'} /> Visible en la tienda</label>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px;">
          <button type="button" class="btn btn-outline" id="pm-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar método</button>
        </div>
      </form>`
    );
    const allBox = document.getElementById('pm-all');
    const search = document.getElementById('pm-country-search');
    const list = document.getElementById('pm-countries');
    const checks = [...list.querySelectorAll('input[type="checkbox"]')];
    allBox.addEventListener('change', () => {
      const all = allBox.checked;
      search.disabled = all;
      list.classList.toggle('disabled', all);
      if (all) checks.forEach((i) => { i.checked = false; });
    });
    search.addEventListener('input', () => {
      const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const q = fold(search.value.trim());
      [...list.children].forEach((label) => {
        const box = label.querySelector('input');
        const name = fold(label.querySelector('span').textContent);
        label.style.display = !q || name.includes(q) || box.value.toLowerCase().includes(q) ? '' : 'none';
      });
    });
    document.getElementById('pm-cancel').addEventListener('click', closeModal);
    document.getElementById('payment-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const all = allBox.checked;
      const selectedCountries = all ? [] : checks.filter((i) => i.checked).map((i) => i.value);
      if (!all && !selectedCountries.length) {
        toast('Marca al menos un país o elige «Todos los países»', true);
        return;
      }
      const payload = {
        name: document.getElementById('pm-name').value.trim(),
        name_es: document.getElementById('pm-name-es').value.trim(),
        name_en: document.getElementById('pm-name-en').value.trim(),
        details_fr: document.getElementById('pm-details-fr').value.trim(),
        details_es: document.getElementById('pm-details-es').value.trim(),
        details_en: document.getElementById('pm-details-en').value.trim(),
        countries: selectedCountries,
        requires_ref: document.getElementById('pm-ref').checked,
        is_active: document.getElementById('pm-active').checked,
        sort_order: Number(document.getElementById('pm-order').value || 0),
      };
      try {
        if (isEdit) await api(`/api/admin/payments/${m.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        else await api('/api/admin/payments', { method: 'POST', body: JSON.stringify(payload) });
        toast('Método de pago guardado. La tienda ya lo muestra.');
        closeModal();
        renderZones();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  function openZoneModal(z) {
    const isEdit = Boolean(z);
    const zoneCountry = z?.country_code || 'SN';
    openModal(
      isEdit ? 'Editar zona de envío' : 'Nueva zona de envío',
      `
      <form id="zone-form">
        <div class="form-grid">
          <div class="field"><label>Nombre (FR) *</label><input id="zf-name" required value="${esc(z?.name || '')}" /></div>
          <div class="field"><label>Nombre (ES)</label><input id="zf-name-es" value="${esc(z?.name_es || '')}" /></div>
          <div class="field"><label>Nombre (EN)</label><input id="zf-name-en" value="${esc(z?.name_en || '')}" /></div>
          <div class="field full"><label>Barrios / ciudades cubiertas</label><input id="zf-areas" value="${esc(z?.areas || '')}" /></div>
          <div class="field"><label>Coste envío (FCFA)</label><input id="zf-fee" type="number" min="0" value="${esc(z?.fee_xof ?? 1500)}" /></div>
          <div class="field"><label>Gratis desde (FCFA, opcional)</label><input id="zf-free" type="number" min="0" value="${esc(z?.free_above_xof ?? '')}" /></div>
          <div class="field"><label>Plazo estimado (FR)</label><input id="zf-time" value="${esc(z?.estimated_time || '')}" placeholder="2h à 4h" /></div>
          <div class="field"><label>Plazo estimado (ES)</label><input id="zf-time-es" value="${esc(z?.estimated_time_es || '')}" placeholder="2h a 4h" /></div>
          <div class="field"><label>Plazo estimado (EN)</label><input id="zf-time-en" value="${esc(z?.estimated_time_en || '')}" /></div>
          <div class="field">
            <label for="zf-country-btn">País</label>
            <button type="button" id="zf-country-btn" class="country-select-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="zf-country-panel">
              <span class="country-select-value" id="zf-country-value"></span>
              ${window.icon('chevronDown', 16)}
            </button>
            <input type="hidden" id="zf-country" value="${esc(zoneCountry)}" />
            <div class="country-select-panel hide" id="zf-country-panel">
              <input type="search" id="zf-country-search" class="cell-input" placeholder="Buscar país…" autocomplete="off" aria-label="Buscar país" />
              <div class="country-select-list" id="zf-country-list" role="listbox" aria-label="País"></div>
            </div>
          </div>
          <div class="field"><label>Orden</label><input id="zf-order" type="number" value="${esc(z?.sort_order ?? 1)}" /></div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px;">
          <button type="button" class="btn btn-outline" id="zf-cancel">Cancelar</button>
          <button type="submit" class="btn btn-primary">Guardar zona</button>
        </div>
      </form>`
    );
    const countryInput = document.getElementById('zf-country');
    const countryBtn = document.getElementById('zf-country-btn');
    const countryValue = document.getElementById('zf-country-value');
    const countryPanel = document.getElementById('zf-country-panel');
    const countrySearch = document.getElementById('zf-country-search');
    const countryList = document.getElementById('zf-country-list');
    const countryOptions = sortedCountries();
    const foldCountry = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const paintCountryValue = () => {
      const current = countryOptions.find((c) => c.code === countryInput.value) || countryOptions[0];
      countryValue.innerHTML = `${adminFlag(current.code)}<span>${esc(current.name)} (${current.code})</span>`;
    };
    const renderCountryOptions = (query = '') => {
      const q = foldCountry(query.trim());
      const matches = countryOptions.filter((c) => !q || foldCountry(c.name).includes(q) || c.code.toLowerCase().includes(q));
      countryList.innerHTML = matches.length
        ? matches.map((c) => `<button type="button" class="country-select-option${c.code === countryInput.value ? ' active' : ''}" role="option" aria-selected="${c.code === countryInput.value}" data-code="${c.code}">${adminFlag(c.code)}<span>${esc(c.name)}</span><code>${c.code}</code></button>`).join('')
        : '<p class="country-select-empty">Ningún país coincide.</p>';
    };
    const closeCountryPanel = () => {
      countryPanel.classList.add('hide');
      countryBtn.setAttribute('aria-expanded', 'false');
    };
    const openCountryPanel = () => {
      renderCountryOptions(countrySearch.value);
      countryPanel.classList.remove('hide');
      countryBtn.setAttribute('aria-expanded', 'true');
      countrySearch.focus();
    };
    paintCountryValue();
    countryBtn.addEventListener('click', () => {
      if (countryPanel.classList.contains('hide')) openCountryPanel();
      else closeCountryPanel();
    });
    countrySearch.addEventListener('input', () => renderCountryOptions(countrySearch.value));
    countrySearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        countryList.querySelector('.country-select-option')?.click();
      }
    });
    countryPanel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeCountryPanel();
        countryBtn.focus();
      }
    });
    countryList.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-code]');
      if (!opt) return;
      countryInput.value = opt.dataset.code;
      paintCountryValue();
      countrySearch.value = '';
      closeCountryPanel();
      countryBtn.focus();
    });
    document.getElementById('zf-cancel').addEventListener('click', closeModal);
    document.getElementById('zone-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: document.getElementById('zf-name').value.trim(),
        name_es: document.getElementById('zf-name-es').value.trim(),
        name_en: document.getElementById('zf-name-en').value.trim(),
        areas: document.getElementById('zf-areas').value.trim(),
        fee_xof: Number(document.getElementById('zf-fee').value || 0),
        free_above_xof: document.getElementById('zf-free').value === '' ? null : Number(document.getElementById('zf-free').value),
        estimated_time: document.getElementById('zf-time').value.trim(),
        estimated_time_es: document.getElementById('zf-time-es').value.trim(),
        estimated_time_en: document.getElementById('zf-time-en').value.trim(),
        sort_order: Number(document.getElementById('zf-order').value || 0),
        country_code: document.getElementById('zf-country').value.trim(),
      };
      if (isEdit) await api(`/api/admin/zones/${z.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      else await api('/api/admin/zones', { method: 'POST', body: JSON.stringify(payload) });
      toast('Zona guardada');
      closeModal();
      renderZones();
    });
  }

  // ─── 6. Contact Messages & orders to validate ────────────────
  async function renderMessages() {
    const [data, notif] = await Promise.all([api('/api/admin/messages'), api('/api/admin/notifications')]);
    state.messages = data.messages || [];
    const pending = notif.pending_orders || [];
    state.pendingOrders = pending;
    markPendingOrders(pending);
    setBadges({ unread_messages: notif.unread_messages, pending_orders: pending.length });

    const content = document.getElementById('admin-content');

    const pendingRows = pending
      .map((o) => {
        const items = (o.items || []).map((i) => `${i.qty}× ${i.name}`).join(', ');
        return `<li class="pending-item">
          <div class="pending-head">
            <div class="pending-id">
              <strong>${esc(o.order_number)}</strong>
              <small>${esc((o.created_at || '').slice(0, 16))} · ${esc(payName(o.payment_method, o.payment_method_name))}</small>
            </div>
            <strong class="pending-total">${esc(fcfa(o.total_xof))}</strong>
          </div>
          <div class="pending-info">
            <span><b>${esc(o.customer_name)}</b> · ${esc(o.customer_phone)}</span>
            <span>${esc(o.zone_name)} — ${esc(o.address)}</span>
            <span>${esc(items)}</span>
          </div>
          <div class="pending-foot">
            <div class="row-actions">
              <span class="pill pill-amber">Pendiente</span>
              ${o.expires_at ? expiryPill(o.expires_at) : ''}
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" data-validate-order="${o.id}">${window.icon('check', 15)} Validar</button>
              <button type="button" class="btn btn-outline btn-sm" data-view-order="${o.id}">Detalle</button>
            </div>
          </div>
        </li>`;
      })
      .join('');

    content.innerHTML = `
      ${statRow([
        ['Pedidos por validar', pending.length],
        ['Mensajes recibidos', state.messages.length],
        ['Mensajes sin leer', state.messages.filter((m) => m.status === 'new').length],
      ])}
      <section class="panel">
        <div class="panel-head">
          <div class="panel-title">
            <h3>Pedidos por validar (${pending.length})</h3>
            <small>Pedidos nuevos enviados desde la tienda. Pulsa <strong>Validar</strong> para confirmarlos: el pedido pasa a <strong>Confirmado</strong> y deja de avisar. Si no se valida ni se paga en 48 horas, se cancela solo y el stock vuelve a la tienda.</small>
          </div>
        </div>
        ${pendingRows
          ? `<ul class="pending-list">${pendingRows}</ul>`
          : '<p class="card-empty">No hay pedidos pendientes de validar. Todo al día.</p>'}
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Mensajes recibidos (${state.messages.length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Fecha</th><th>Cliente</th><th>Asunto / Mensaje</th><th>Estado</th><th>Acción</th></tr></thead>
            <tbody>
              ${state.messages.length
                ? state.messages
                    .map(
                      (m) => `<tr>
                        <td style="font-size:0.8rem;color:var(--muted);">${esc((m.created_at || '').slice(0, 16))}</td>
                        <td><strong>${esc(m.name)}</strong><br><small>${esc(m.phone || m.email)}</small></td>
                        <td><strong>${esc(m.subject || 'Consulta')}</strong><br><small style="color:var(--muted);">${esc(m.message)}</small></td>
                        <td><span class="pill ${m.status === 'new' ? 'pill-amber' : 'pill-green'}">${m.status === 'new' ? 'Nuevo' : 'Leído'}</span></td>
                        <td><button type="button" class="btn btn-outline btn-sm" data-mark-msg="${m.id}" data-next="${m.status === 'new' ? 'read' : 'new'}">${m.status === 'new' ? 'Marcar leído' : 'Marcar nuevo'}</button></td>
                      </tr>`
                    )
                    .join('')
                : '<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:24px;">Aún no hay mensajes.</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>
    `;

    content.querySelectorAll('[data-validate-order]').forEach((b) =>
      b.addEventListener('click', async () => {
        const order = pending.find((o) => o.id === Number(b.dataset.validateOrder));
        b.disabled = true;
        try {
          const data = await api(`/api/admin/orders/${b.dataset.validateOrder}`, {
            method: 'PUT',
            body: JSON.stringify({ order_status: 'confirmed' }),
          });
          toast(`Pedido ${order?.order_number || ''} validado${data.customer_notified ? '. Aviso enviado al cliente por email.' : ''}`);
          await renderMessages();
        } catch (err) {
          b.disabled = false;
          toast(err.message, true);
        }
      })
    );

    content.querySelectorAll('[data-view-order]').forEach((b) =>
      b.addEventListener('click', () => {
        const order = pending.find((o) => o.id === Number(b.dataset.viewOrder));
        if (order) openOrderModal(order, renderMessages);
      })
    );

    content.querySelectorAll('[data-mark-msg]').forEach((b) =>
      b.addEventListener('click', async () => {
        await api(`/api/admin/messages/${b.dataset.markMsg}`, {
          method: 'PUT',
          body: JSON.stringify({ status: b.dataset.next }),
        });
        renderMessages();
      })
    );
  }

  // ─── 7. Settings & Security ──────────────────────────────────
  async function renderSettings() {
    const data = await api('/api/admin/settings');
    state.settings = data.settings || {};
    const s = state.settings;
    const content = document.getElementById('admin-content');
    content.innerHTML = `
      <form id="settings-form" class="panel">
        <div class="panel-head">
          <h3>Datos de la tienda, pagos móviles y banner principal</h3>
          <button type="submit" class="btn btn-primary">Guardar ajustes</button>
        </div>
        <p class="settings-note">${
          data.email_notifications_ready
            ? 'Avisos de pedidos por email: activos. Cada pedido nuevo se envía al correo indicado abajo y el cliente recibe su recibo si dejó su email.'
            : 'Avisos de pedidos por email: pendientes de activar. El correo de destino se guarda aquí; con el envío activo, el cliente también recibe su recibo si dejó su email (necesita RESEND_API_KEY en las variables del proyecto).'
        }</p>
        <div class="form-grid">
          <div class="field"><label>Número WhatsApp (solo dígitos, con 221)</label><input name="whatsapp_number" value="${esc(s.whatsapp_number || '')}" placeholder="221770000000" /></div>
          <div class="field"><label>Teléfono visible</label><input name="phone_display" value="${esc(s.phone_display || '')}" placeholder="+221 77 000 00 00" /></div>
          <div class="field full"><label>Eslogan (FR)</label><input name="tagline_fr" value="${esc(s.tagline_fr || '')}" /></div>
          <div class="field full"><label>Eslogan (ES)</label><input name="tagline_es" value="${esc(s.tagline_es || '')}" /></div>
          <div class="field full"><label>Etiqueta de portada (FR)</label><input name="hero_badge_fr" value="${esc(s.hero_badge_fr || '')}" /></div>
          <div class="field full"><label>Etiqueta de portada (ES)</label><input name="hero_badge_es" value="${esc(s.hero_badge_es || '')}" /></div>
          <div class="field full"><label>Botón de portada (FR)</label><input name="hero_cta_fr" value="${esc(s.hero_cta_fr || '')}" /></div>
          <div class="field full"><label>Botón de portada (ES)</label><input name="hero_cta_es" value="${esc(s.hero_cta_es || '')}" /></div>
          <div class="field full"><label>Dirección (FR)</label><input name="address_fr" value="${esc(s.address_fr || '')}" /></div>
          <div class="field full"><label>Dirección (ES)</label><input name="address_es" value="${esc(s.address_es || '')}" /></div>
          <div class="field full"><label>Horario (ES)</label><input name="hours_es" value="${esc(s.hours_es || '')}" /></div>
          <div class="field full"><label>Barra superior promocional (EN)</label><input name="promo_bar_en" value="${esc(s.promo_bar_en || '')}" /></div>
          <div class="field full"><label>Eslogan (EN)</label><input name="tagline_en" value="${esc(s.tagline_en || '')}" /></div>
          <div class="field full"><label>Etiqueta Hero (EN)</label><input name="hero_badge_en" value="${esc(s.hero_badge_en || '')}" /></div>
          <div class="field full"><label>Titular Hero principal (EN)</label><input name="hero_title_en" value="${esc(s.hero_title_en || '')}" /></div>
          <div class="field full"><label>Subtítulo Hero (EN)</label><input name="hero_subtitle_en" value="${esc(s.hero_subtitle_en || '')}" /></div>
          <div class="field full"><label>Botón Hero (EN)</label><input name="hero_cta_en" value="${esc(s.hero_cta_en || '')}" /></div>
          <div class="field full"><label>Dirección (EN)</label><input name="address_en" value="${esc(s.address_en || '')}" /></div>
          <div class="field full"><label>Horario (EN)</label><input name="hours_en" value="${esc(s.hours_en || '')}" /></div>
          <div class="field"><label>Email de contacto</label><input name="email" value="${esc(s.email || '')}" /></div>
          <div class="field"><label>Email para avisos de pedidos</label><input name="order_email" type="email" value="${esc(s.order_email || '')}" placeholder="${esc(s.email || 'contacto@sidjong.sn')}" /></div>
          <div class="field"><label>Horario (FR)</label><input name="hours_fr" value="${esc(s.hours_fr || '')}" /></div>
          <div class="field"><label>Número Wave (instrucción de pago Wave)</label><input name="wave_number" value="${esc(s.wave_number || '')}" /></div>
          <div class="field"><label>Titular cuenta Wave</label><input name="wave_name" value="${esc(s.wave_name || '')}" /></div>
          <div class="field"><label>Número Orange Money (instrucción de pago Orange Money)</label><input name="orange_money_number" value="${esc(s.orange_money_number || '')}" /></div>
          <div class="field"><label>Código USSD Orange Money</label><input name="orange_money_code" value="${esc(s.orange_money_code || '')}" /></div>
          <div class="field"><label>Instagram (enlace)</label><input name="instagram_url" type="url" value="${esc(s.instagram_url || '')}" placeholder="https://www.instagram.com/..." /></div>
          <div class="field"><label>TikTok (enlace)</label><input name="tiktok_url" type="url" value="${esc(s.tiktok_url || '')}" placeholder="https://www.tiktok.com/@..." /></div>
          <div class="field"><label>Facebook (enlace, vacío para ocultarlo)</label><input name="facebook_url" type="url" value="${esc(s.facebook_url || '')}" placeholder="https://www.facebook.com/..." /></div>
          <div class="field full"><label>Barra superior promocional (FR)</label><input name="promo_bar_fr" value="${esc(s.promo_bar_fr || '')}" /></div>
          <div class="field full"><label>Barra superior promocional (ES)</label><input name="promo_bar_es" value="${esc(s.promo_bar_es || '')}" /></div>
          <div class="field full"><label>Titular Hero principal (FR)</label><input name="hero_title_fr" value="${esc(s.hero_title_fr || '')}" /></div>
          <div class="field full"><label>Titular Hero principal (ES)</label><input name="hero_title_es" value="${esc(s.hero_title_es || '')}" /></div>
          <div class="field full"><label>Subtítulo Hero (FR)</label><textarea name="hero_subtitle_fr" rows="2">${esc(s.hero_subtitle_fr || '')}</textarea></div>
          <div class="field full"><label>Subtítulo Hero (ES)</label><textarea name="hero_subtitle_es" rows="2">${esc(s.hero_subtitle_es || '')}</textarea></div>
        </div>
      </form>

      <form id="password-form" class="panel" style="max-width:520px;">
        <div class="panel-head"><h3>Cambiar contraseña del administrador</h3></div>
        <div class="field"><label>Contraseña actual</label><input id="pw-cur" type="password" required /></div>
        <div class="field"><label>Nueva contraseña (mínimo 8 caracteres)</label><input id="pw-new" type="password" required minlength="8" /></div>
        <button type="submit" class="btn btn-navy">Actualizar contraseña</button>
      </form>
    `;

    document.getElementById('settings-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {};
      new FormData(e.target).forEach((v, k) => {
        payload[k] = String(v);
      });
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
      toast('Ajustes guardados. La tienda ya refleja los cambios.');
    });

    document.getElementById('password-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/auth/password', {
          method: 'POST',
          body: JSON.stringify({
            current_password: document.getElementById('pw-cur').value,
            new_password: document.getElementById('pw-new').value,
          }),
        });
        toast('Contraseña actualizada correctamente');
        e.target.reset();
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  // ─── Bootstrap ───────────────────────────────────────────────
  function init() {
    document.getElementById('login-forgot').addEventListener('click', (e) => {
      const hidden = document.getElementById('login-help').classList.toggle('hide');
      e.currentTarget.setAttribute('aria-expanded', String(!hidden));
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('login-error');
      errEl.classList.add('hide');
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: document.getElementById('login-user').value.trim(),
            password: document.getElementById('login-pass').value,
          }),
        });
        showShell(data.user);
      } catch (err) {
        errEl.textContent = /Too many/.test(err.message)
          ? 'Demasiados intentos. Espera 15 minutos.'
          : 'Usuario o contraseña incorrectos.';
        errEl.classList.remove('hide');
      }
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      showLogin();
    });

    document.querySelectorAll('.nav-item[data-tab]').forEach((btn) =>
      btn.addEventListener('click', () => switchTab(btn.dataset.tab))
    );
    document.getElementById('top-search').addEventListener('click', async () => {
      await switchTab('products');
      document.getElementById('prod-search-input')?.focus();
    });
    document.getElementById('top-bell').addEventListener('click', () => switchTab('messages'));
    document.getElementById('top-add').addEventListener('click', async () => {
      await switchTab('products');
      openProductModal(null);
    });
    // Poll right away when the admin comes back to a backgrounded tab
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.user) refreshNotifications();
    });
    document.getElementById('mobile-menu-btn').addEventListener('click', () => {
      document.getElementById('admin-sidebar').classList.toggle('open');
    });
    document.getElementById('modal-close-btn').addEventListener('click', closeModal);
    document.getElementById('modal-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') closeModal();
    });

    // Check existing session
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.user) showShell(data.user);
        else showLogin();
      })
      .catch(showLogin);
  }

  init();
})();
