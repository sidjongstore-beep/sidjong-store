/* ═══════════════════════════════════════════════════════════════
   SIDJONG Storefront Client Application (Flagship Minimal UI)
   Zero emojis — powered by crisp Lucide vector icons (window.icon)
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const CART_KEY = 'sidjong_cart_v1';
  const LANG_KEY = 'sidjong_lang_v1';
  const ic = (name, size = 18, stroke = 1.75, cls = '') => window.icon(name, size, stroke, cls);

  const state = {
    lang: localStorage.getItem(LANG_KEY) === 'es' ? 'es' : 'fr',
    settings: {},
    categories: [],
    zones: [],
    allProducts: [],
    cart: loadCart(),
    lastOrder: null,
    homeTab: 'all',
  };

  function loadCart() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    updateCartBadge();
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function t(key) {
    const dict = window.SIDJONG_I18N[state.lang] || window.SIDJONG_I18N.fr;
    return dict[key] || window.SIDJONG_I18N.fr[key] || key;
  }

  function loc(obj, field) {
    if (!obj) return '';
    if (state.lang === 'es' && obj[field + '_es']) return obj[field + '_es'];
    return obj[field] || '';
  }

  function settingLoc(baseKey) {
    const localized = state.settings[`${baseKey}_${state.lang}`];
    return localized || state.settings[`${baseKey}_fr`] || state.settings[baseKey] || '';
  }

  function formatFCFA(amount) {
    const num = Math.round(Number(amount || 0));
    return `${num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
  }

  function discountPercent(price, compare) {
    if (!compare || compare <= price) return 0;
    return Math.round(((compare - price) / compare) * 100);
  }

  function waLink(message = '') {
    const phone = String(state.settings.whatsapp_number || '221770000000').replace(/\D/g, '');
    const text = encodeURIComponent(
      message || (state.lang === 'es'
        ? 'Hola SIDJONG, tengo una consulta sobre vuestra tienda.'
        : 'Bonjour SIDJONG, j’ai une question concernant vos produits.')
    );
    return `https://wa.me/${phone}?text=${text}`;
  }

  function showToast(msg) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `${ic('checkCircle', 16, 2)}<span>${esc(msg)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s';
      setTimeout(() => el.remove(), 220);
    }, 2400);
  }

  function safeImg(url) {
    return url || '/images/cat-mobile.png';
  }

  // ─── Cart Operations ──────────────────────────────────────────
  function cartCount() {
    return state.cart.reduce((sum, it) => sum + Number(it.qty || 1), 0);
  }

  function cartSubtotal() {
    return state.cart.reduce((sum, it) => sum + Number(it.price_xof || 0) * Number(it.qty || 1), 0);
  }

  function updateCartBadge() {
    const badge = document.getElementById('cart-badge');
    if (badge) badge.textContent = String(cartCount());
  }

  function addToCart(product, qty = 1, openDrawer = true) {
    if (!product || product.stock <= 0) return;
    const existing = state.cart.find((i) => i.product_id === product.id);
    if (existing) {
      existing.qty = Math.min(product.stock, existing.qty + qty);
      existing.price_xof = product.price_xof;
      existing.name = product.name;
      existing.name_es = product.name_es || product.name;
      existing.image_url = product.image_url;
      existing.max_stock = product.stock;
    } else {
      state.cart.push({
        product_id: product.id,
        slug: product.slug,
        name: product.name,
        name_es: product.name_es || product.name,
        price_xof: product.price_xof,
        image_url: product.image_url,
        qty: Math.min(product.stock, qty),
        max_stock: product.stock,
      });
    }
    saveCart();
    showToast(`${t('added_toast')} — ${loc(product, 'name')}`);
    if (openDrawer) openCartDrawer();
  }

  function updateCartQty(productId, delta) {
    const idx = state.cart.findIndex((i) => i.product_id === productId);
    if (idx === -1) return;
    const item = state.cart[idx];
    const nextQty = item.qty + delta;
    if (nextQty <= 0) state.cart.splice(idx, 1);
    else item.qty = item.max_stock ? Math.min(item.max_stock, nextQty) : nextQty;
    saveCart();
    renderCartDrawer();
    if (window.location.pathname === '/cart') renderCheckout();
  }

  function removeFromCart(productId) {
    state.cart = state.cart.filter((i) => i.product_id !== productId);
    saveCart();
    renderCartDrawer();
    if (window.location.pathname === '/cart') renderCheckout();
  }

  function openCartDrawer() {
    renderCartDrawer();
    document.getElementById('drawer-backdrop').classList.remove('hide');
    document.getElementById('cart-drawer').classList.add('open');
  }

  function closeCartDrawer() {
    document.getElementById('drawer-backdrop').classList.add('hide');
    document.getElementById('cart-drawer').classList.remove('open');
  }

  function renderCartDrawer() {
    const body = document.getElementById('drawer-body');
    const footer = document.getElementById('drawer-footer');
    if (!state.cart.length) {
      body.innerHTML = `
        <div style="text-align:center;padding:64px 16px;">
          <div class="empty-icon-wrap">${ic('bag', 24, 1.6)}</div>
          <p style="font-weight:600;color:var(--ink);margin:0 0 6px;">${esc(t('cart_empty'))}</p>
          <p class="muted" style="font-size:0.84rem;margin:0 0 20px;">${esc(t('cart_empty_sub'))}</p>
          <button type="button" class="btn btn-navy btn-sm" id="drawer-explore-btn">${esc(t('view_shop'))}</button>
        </div>
      `;
      footer.innerHTML = '';
      document.getElementById('drawer-explore-btn')?.addEventListener('click', () => {
        closeCartDrawer();
        navigate('/shop');
      });
      return;
    }

    body.innerHTML = state.cart
      .map(
        (it) => `
      <div class="cart-item">
        <img src="${esc(safeImg(it.image_url))}" alt="${esc(loc(it, 'name'))}" />
        <div class="cart-item-info">
          <div class="cart-item-title">${esc(loc(it, 'name'))}</div>
          <div class="cart-item-price">${esc(formatFCFA(it.price_xof))}</div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:8px;">
            <div class="qty-control" style="height:32px;">
              <button type="button" style="width:28px;" data-cart-dec="${it.product_id}" aria-label="Minus">${ic('minus', 13, 2)}</button>
              <input type="text" readonly value="${it.qty}" style="width:28px;font-size:0.82rem;" aria-label="Quantité" />
              <button type="button" style="width:28px;" data-cart-inc="${it.product_id}" aria-label="Plus">${ic('plus', 13, 2)}</button>
            </div>
            <button type="button" style="border:0;background:none;color:var(--ink-3);padding:4px;display:inline-flex;" data-cart-rm="${it.product_id}" aria-label="Remove">${ic('trash', 15, 1.75)}</button>
          </div>
        </div>
      </div>`
      )
      .join('');

    footer.innerHTML = `
      <div class="summary-row" style="font-size:0.96rem;color:var(--ink);font-weight:700;margin-bottom:14px;">
        <span>${esc(t('subtotal'))}</span>
        <span>${esc(formatFCFA(cartSubtotal()))}</span>
      </div>
      <button type="button" class="btn btn-primary btn-block" id="drawer-checkout-btn">${esc(t('checkout_btn'))} ${ic('arrowRight', 16, 2)}</button>
      <button type="button" class="btn btn-outline btn-block btn-sm" style="margin-top:8px;" id="drawer-continue-btn">${esc(t('continue_shop'))}</button>
    `;

    body.querySelectorAll('[data-cart-dec]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(Number(b.dataset.cartDec), -1))
    );
    body.querySelectorAll('[data-cart-inc]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(Number(b.dataset.cartInc), 1))
    );
    body.querySelectorAll('[data-cart-rm]').forEach((b) =>
      b.addEventListener('click', () => removeFromCart(Number(b.dataset.cartRm)))
    );
    document.getElementById('drawer-checkout-btn')?.addEventListener('click', () => {
      closeCartDrawer();
      navigate('/cart');
    });
    document.getElementById('drawer-continue-btn')?.addEventListener('click', closeCartDrawer);
  }

  // ─── Navigation & Shell ───────────────────────────────────────
  function navigate(path) {
    if (window.location.pathname + window.location.search === path) {
      renderRoute();
      return;
    }
    history.pushState({}, '', path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderRoute();
  }

  function applyShellTranslations() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === state.lang);
    });
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    const dInput = document.getElementById('desktop-search-input');
    const mInput = document.getElementById('mobile-search-input');
    if (dInput) dInput.placeholder = state.lang === 'es' ? 'Buscar…' : 'Rechercher…';
    if (mInput) mInput.placeholder = t('search_placeholder');

    const promoEl = document.getElementById('promo-bar-text');
    if (promoEl && state.settings.promo_bar_fr) promoEl.textContent = settingLoc('promo_bar');
    const tagEl = document.getElementById('footer-tagline');
    if (tagEl && state.settings.tagline_fr) tagEl.textContent = settingLoc('tagline');

    const fab = document.getElementById('fab-whatsapp');
    if (fab) fab.href = waLink();

    renderCategoryNav();
    renderFooterDynamic();
  }

  function renderCategoryNav() {
    const strip = document.getElementById('category-nav-strip');
    if (!strip) return;
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const activeCat = params.get('category') || '';
    const activeFilter = params.get('filter') || '';
    const parents = state.categories.filter((c) => !c.parent_id);

    const items = [
      `<a href="/shop" data-nav="/shop" class="cat-tab ${path === '/shop' && !activeCat && !activeFilter ? 'active' : ''}">${esc(t('nav_shop'))}</a>`,
      ...parents.slice(0, 4).map(
        (c) =>
          `<a href="/shop?category=${encodeURIComponent(c.slug)}" data-nav="/shop?category=${encodeURIComponent(c.slug)}" class="cat-tab ${activeCat === c.slug ? 'active' : ''}">${esc(loc(c, 'name'))}</a>`
      ),
      `<a href="/shop?filter=offer" data-nav="/shop?filter=offer" class="cat-tab promo-tab ${activeFilter === 'offer' ? 'active' : ''}">${esc(t('nav_offers'))}</a>`,
      `<a href="/contact" data-nav="/contact" class="cat-tab ${path === '/contact' ? 'active' : ''}">${esc(t('nav_contact'))}</a>`,
    ];
    strip.innerHTML = items.join('');
    bindNavLinks(strip);

    document.querySelectorAll('.mobile-nav-item[data-nav]').forEach((el) => {
      const target = el.dataset.nav;
      const isActive =
        (target === '/' && path === '/') ||
        (target === '/shop' && path === '/shop' && activeFilter !== 'offer') ||
        (target === '/shop?filter=offer' && path === '/shop' && activeFilter === 'offer') ||
        (target === '/contact' && path === '/contact');
      el.classList.toggle('active', isActive);
    });
  }

  function renderFooterDynamic() {
    const catList = document.getElementById('footer-categories-list');
    if (catList) {
      const parents = state.categories.filter((c) => !c.parent_id);
      catList.innerHTML = parents
        .map(
          (c) =>
            `<li><a href="/shop?category=${encodeURIComponent(c.slug)}" data-nav="/shop?category=${encodeURIComponent(c.slug)}">${esc(loc(c, 'name'))}</a></li>`
        )
        .join('');
      bindNavLinks(catList);
    }

    const contactList = document.getElementById('footer-contact-info');
    if (contactList) {
      contactList.innerHTML = `
        <li><a href="${esc(waLink())}" target="_blank" rel="noopener" style="color:#4ade80;font-weight:600;">WhatsApp · ${esc(state.settings.phone_display || '+221 77 000 00 00')}</a></li>
        <li>${esc(state.settings.email || 'contact@sidjong.sn')}</li>
        <li>${esc(settingLoc('address') || 'Dakar, Sénégal')}</li>
        <li style="font-size:0.78rem;opacity:0.6;">${esc(settingLoc('hours'))}</li>
      `;
    }
  }

  function bindNavLinks(scope = document) {
    scope.querySelectorAll('[data-nav]').forEach((link) => {
      if (link.dataset.navBound) return;
      link.dataset.navBound = '1';
      link.addEventListener('click', (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate(link.dataset.nav);
      });
    });
  }

  // ─── Reusable Minimal Product Card ────────────────────────────
  function productCardHTML(p) {
    const disc = discountPercent(p.price_xof, p.compare_price_xof);
    const badges = [];
    if (disc > 0) badges.push(`<span class="badge badge-sale">-${disc}%</span>`);
    else if (p.is_new) badges.push(`<span class="badge badge-new">${esc(t('badge_new'))}</span>`);
    if (p.stock <= 0) badges.push(`<span class="badge badge-out">${esc(t('badge_out'))}</span>`);
    else if (p.stock <= 5) badges.push(`<span class="badge badge-low">${esc(t('badge_low'))}</span>`);

    return `
      <article class="product-card">
        <div class="product-media">
          <a href="/product/${encodeURIComponent(p.slug)}" data-nav="/product/${encodeURIComponent(p.slug)}" style="display:block;width:100%;height:100%;">
            <div class="product-badges">${badges.join('')}</div>
            <img src="${esc(safeImg(p.image_url))}" alt="${esc(loc(p, 'name'))}" loading="lazy" />
          </a>
          <button type="button" class="quick-add-fab" data-add-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''} aria-label="${esc(t('add_to_cart'))}">
            ${ic('plus', 18, 2.2)}
          </button>
        </div>
        <div class="product-body">
          <div class="product-cat">${esc(loc(p, 'category_name') || 'SIDJONG')}</div>
          <a href="/product/${encodeURIComponent(p.slug)}" data-nav="/product/${encodeURIComponent(p.slug)}" class="product-title">${esc(loc(p, 'name'))}</a>
          <div class="product-footer-row">
            <div>
              <span class="product-price">${esc(formatFCFA(p.price_xof))}</span>
              ${p.compare_price_xof && p.compare_price_xof > p.price_xof ? `<span class="product-compare">${esc(formatFCFA(p.compare_price_xof))}</span>` : ''}
            </div>
            <button type="button" class="btn-card-buy" data-add-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
              ${esc(p.stock <= 0 ? t('badge_out') : t('add_to_cart'))}
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function bindProductCards(scope, productMap) {
    bindNavLinks(scope);
    scope.querySelectorAll('[data-add-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prod = productMap.get(Number(btn.dataset.addId));
        if (prod) addToCart(prod, 1, true);
      });
    });
  }

  // ─── VIEW: Home ───────────────────────────────────────────────
  async function renderHome() {
    const root = document.getElementById('app-root');
    const res = await fetch('/api/products');
    const data = await res.json();
    state.allProducts = data.products || [];
    const prodMap = new Map(state.allProducts.map((p) => [p.id, p]));

    const parents = state.categories.filter((c) => !c.parent_id);
    const featured = state.allProducts.filter((p) => p.is_featured).slice(0, 8);
    const bento1 = state.allProducts.find((p) => p.slug.includes('chargeur')) || state.allProducts[0];
    const bento2 = state.allProducts.find((p) => p.slug.includes('hub')) || state.allProducts[1];
    const bento3 = state.allProducts.find((p) => p.slug.includes('enceinte')) || state.allProducts[2];

    const tabProducts =
      state.homeTab === 'new'
        ? state.allProducts.filter((p) => p.is_new)
        : state.homeTab === 'offer'
        ? state.allProducts.filter((p) => p.is_offer || (p.compare_price_xof && p.compare_price_xof > p.price_xof))
        : state.allProducts;

    root.innerHTML = `
      <!-- Flagship Dark Editorial Hero -->
      <section class="hero">
        <div class="container">
          <div class="hero-grid">
            <div>
              <div class="hero-eyebrow"><span class="hero-eyebrow-dot"></span>${esc(settingLoc('hero_badge'))}</div>
              <h1 class="hero-title">${esc(settingLoc('hero_title'))}</h1>
              <p class="hero-subtitle">${esc(settingLoc('hero_subtitle'))}</p>
              <div class="hero-ctas">
                <a href="/shop" data-nav="/shop" class="btn btn-primary btn-lg">
                  ${esc(settingLoc('hero_cta'))} ${ic('arrowRight', 18, 2)}
                </a>
                <a href="/shop?filter=offer" data-nav="/shop?filter=offer" class="btn btn-ghost-dark btn-lg">
                  ${esc(t('hero_cta_secondary'))}
                </a>
              </div>
              <div class="hero-meta-bar">
                <span class="hero-meta-item">${ic('truck', 15, 1.8)} Dakar 2h–4h</span>
                <span class="hero-meta-item">${ic('smartphone', 15, 1.8)} Wave &amp; Orange Money</span>
                <span class="hero-meta-item">${ic('banknote', 15, 1.8)} ${esc(t('pay_cod'))}</span>
              </div>
            </div>

            <!-- Bento Product Stage -->
            <div class="hero-bento">
              ${bento1 ? `
              <a href="/product/${encodeURIComponent(bento1.slug)}" data-nav="/product/${encodeURIComponent(bento1.slug)}" class="bento-tile bento-tile-main">
                <img src="${esc(safeImg(bento1.image_url))}" alt="${esc(loc(bento1, 'name'))}" />
                <div class="bento-tile-caption">
                  <span class="bento-title">${esc(loc(bento1, 'name'))}</span>
                  <span class="bento-price">${esc(formatFCFA(bento1.price_xof))}</span>
                </div>
              </a>` : ''}
              ${bento2 ? `
              <a href="/product/${encodeURIComponent(bento2.slug)}" data-nav="/product/${encodeURIComponent(bento2.slug)}" class="bento-tile">
                <img src="${esc(safeImg(bento2.image_url))}" alt="${esc(loc(bento2, 'name'))}" />
                <div class="bento-tile-caption">
                  <span class="bento-title">${esc(loc(bento2, 'name'))}</span>
                  <span class="bento-price">${esc(formatFCFA(bento2.price_xof))}</span>
                </div>
              </a>` : ''}
              ${bento3 ? `
              <a href="/product/${encodeURIComponent(bento3.slug)}" data-nav="/product/${encodeURIComponent(bento3.slug)}" class="bento-tile">
                <img src="${esc(safeImg(bento3.image_url))}" alt="${esc(loc(bento3, 'name'))}" />
                <div class="bento-tile-caption">
                  <span class="bento-title">${esc(loc(bento3, 'name'))}</span>
                  <span class="bento-price">${esc(formatFCFA(bento3.price_xof))}</span>
                </div>
              </a>` : ''}
            </div>
          </div>
        </div>
      </section>

      <!-- Crisp Vector Trust Strip -->
      <section class="trust-strip">
        <div class="container">
          <div class="trust-grid">
            <div class="trust-item">
              <div class="trust-icon">${ic('truck', 19, 1.75)}</div>
              <div><div class="trust-title">${esc(t('trust_1_t'))}</div><div class="trust-sub">${esc(t('trust_1_s'))}</div></div>
            </div>
            <div class="trust-item">
              <div class="trust-icon">${ic('smartphone', 19, 1.75)}</div>
              <div><div class="trust-title">${esc(t('trust_2_t'))}</div><div class="trust-sub">${esc(t('trust_2_s'))}</div></div>
            </div>
            <div class="trust-item">
              <div class="trust-icon">${ic('banknote', 19, 1.75)}</div>
              <div><div class="trust-title">${esc(t('trust_3_t'))}</div><div class="trust-sub">${esc(t('trust_3_s'))}</div></div>
            </div>
            <div class="trust-item">
              <div class="trust-icon">${ic('shield', 19, 1.75)}</div>
              <div><div class="trust-title">${esc(t('trust_4_t'))}</div><div class="trust-sub">${esc(t('trust_4_s'))}</div></div>
            </div>
          </div>
        </div>
      </section>

      <!-- Categories -->
      <section class="section">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="section-kicker">${esc(t('kicker_cats'))}</span>
              <h2 class="section-title">${esc(t('title_cats'))}</h2>
            </div>
            <a href="/shop" data-nav="/shop" class="section-link">${esc(t('view_shop'))} ${ic('arrowRight', 16, 2)}</a>
          </div>
          <div class="cat-grid">
            ${parents
              .map(
                (c) => `
              <a href="/shop?category=${encodeURIComponent(c.slug)}" data-nav="/shop?category=${encodeURIComponent(c.slug)}" class="cat-card">
                <div class="cat-card-media">
                  <img src="${esc(safeImg(c.image_url))}" alt="${esc(loc(c, 'name'))}" loading="lazy" />
                </div>
                <div class="cat-card-body">
                  <div>
                    <div class="cat-card-title">${esc(loc(c, 'name'))}</div>
                    <div class="cat-card-count">${Number(c.product_count || 0)} ${esc(t('results_count'))}</div>
                  </div>
                  <span class="cat-card-arrow">${ic('arrowRight', 16, 2)}</span>
                </div>
              </a>`
              )
              .join('')}
          </div>
        </div>
      </section>

      <!-- Featured Products -->
      <section class="section section-canvas">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="section-kicker">${esc(t('kicker_featured'))}</span>
              <h2 class="section-title">${esc(t('title_featured'))}</h2>
            </div>
            <a href="/shop?filter=featured" data-nav="/shop?filter=featured" class="section-link">${esc(t('view_shop'))} ${ic('arrowRight', 16, 2)}</a>
          </div>
          <div class="product-grid" id="home-featured-grid">
            ${(featured.length ? featured : state.allProducts.slice(0, 8)).map(productCardHTML).join('')}
          </div>
        </div>
      </section>

      <!-- Editorial Split Brand Banner -->
      <section class="section">
        <div class="container">
          <div class="promo-banner">
            <div>
              <img src="/assets/word-white.png" alt="SIDJONG" class="promo-banner-logo" />
              <span class="section-kicker" style="color:#ff944d;">${esc(t('promo_kicker'))}</span>
              <h3>${esc(t('promo_title'))}</h3>
              <p>${esc(t('promo_desc'))}</p>
              <a href="/shop?filter=offer" data-nav="/shop?filter=offer" class="btn btn-white btn-lg">
                ${esc(t('promo_cta'))} ${ic('arrowRight', 17, 2)}
              </a>
            </div>
            <div class="promo-banner-visual">
              <img src="/images/cat-mobile.png" alt="Accessoires mobiles" class="promo-banner-img" />
              <img src="/images/cat-computers.png" alt="Informatique" class="promo-banner-img" />
            </div>
          </div>
        </div>
      </section>

      <!-- Segmented Arrivals & Offers -->
      <section class="section section-canvas">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="section-kicker">${esc(t('kicker_new'))}</span>
              <h2 class="section-title">${esc(t('title_new'))}</h2>
            </div>
            <div class="filter-pills">
              <button type="button" class="filter-pill ${state.homeTab === 'all' ? 'active' : ''}" data-home-tab="all">${esc(t('tab_all'))}</button>
              <button type="button" class="filter-pill ${state.homeTab === 'new' ? 'active' : ''}" data-home-tab="new">${esc(t('tab_new'))}</button>
              <button type="button" class="filter-pill ${state.homeTab === 'offer' ? 'active' : ''}" data-home-tab="offer">${esc(t('tab_offers'))}</button>
            </div>
          </div>
          <div class="product-grid" id="home-tab-grid">
            ${tabProducts.slice(0, 8).map(productCardHTML).join('')}
          </div>
        </div>
      </section>

      <!-- Senegal Delivery Zones & Payments -->
      <section class="section">
        <div class="container">
          <div class="section-head">
            <div>
              <span class="section-kicker">${esc(t('kicker_delivery'))}</span>
              <h2 class="section-title">${esc(t('title_delivery'))}</h2>
            </div>
          </div>
          <div class="delivery-grid">
            ${state.zones
              .map(
                (z) => `
              <div class="zone-card">
                <div class="zone-fee">${esc(formatFCFA(z.fee_xof))}</div>
                <div class="zone-name">${esc(loc(z, 'name'))}</div>
                <div class="zone-areas">${esc(z.areas)}</div>
                <div class="zone-meta">
                  ${ic('clock', 13, 2)}
                  <span>${esc(loc(z, 'estimated_time'))}${z.free_above_xof ? ` · ${esc(t('free_from'))} ${esc(formatFCFA(z.free_above_xof))}` : ''}</span>
                </div>
              </div>`
              )
              .join('')}
          </div>

          <div class="payment-cards-grid">
            <div class="payment-showcase">
              <div class="pay-mark pay-mark-wave">Wave</div>
              <div>
                <h4 style="margin:0 0 4px;font-family:var(--font-display);font-size:0.95rem;">${esc(t('pay_title_wave'))}</h4>
                <p class="muted" style="margin:0;font-size:0.84rem;line-height:1.5;">${esc(t('pay_desc_wave'))}</p>
              </div>
            </div>
            <div class="payment-showcase">
              <div class="pay-mark pay-mark-om">OM</div>
              <div>
                <h4 style="margin:0 0 4px;font-family:var(--font-display);font-size:0.95rem;">${esc(t('pay_title_om'))}</h4>
                <p class="muted" style="margin:0;font-size:0.84rem;line-height:1.5;">${esc(t('pay_desc_om'))}</p>
              </div>
            </div>
            <div class="payment-showcase">
              <div class="pay-mark pay-mark-cod">${ic('banknote', 20, 1.8)}</div>
              <div>
                <h4 style="margin:0 0 4px;font-family:var(--font-display);font-size:0.95rem;">${esc(t('pay_title_cod'))}</h4>
                <p class="muted" style="margin:0;font-size:0.84rem;line-height:1.5;">${esc(t('pay_desc_cod'))}</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    `;

    bindProductCards(root, prodMap);
    root.querySelectorAll('[data-home-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.homeTab = btn.dataset.homeTab;
        const grid = document.getElementById('home-tab-grid');
        root.querySelectorAll('[data-home-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        const list =
          state.homeTab === 'new'
            ? state.allProducts.filter((p) => p.is_new)
            : state.homeTab === 'offer'
            ? state.allProducts.filter((p) => p.is_offer || (p.compare_price_xof && p.compare_price_xof > p.price_xof))
            : state.allProducts;
        grid.innerHTML = list.slice(0, 8).map(productCardHTML).join('');
        bindProductCards(grid, prodMap);
      });
    });
  }

  // ─── VIEW: Shop ───────────────────────────────────────────────
  async function renderShop() {
    const root = document.getElementById('app-root');
    const params = new URLSearchParams(window.location.search);
    const activeCat = params.get('category') || '';
    const activeSub = params.get('subcategory') || '';
    const activeFilter = params.get('filter') || '';
    const activeQ = params.get('q') || '';
    const activeSort = params.get('sort') || 'featured';
    const minPrice = params.get('minPrice') || '';
    const maxPrice = params.get('maxPrice') || '';

    const apiParams = new URLSearchParams();
    if (activeCat) apiParams.set('category', activeCat);
    if (activeSub) apiParams.set('subcategory', activeSub);
    if (activeFilter) apiParams.set('filter', activeFilter);
    if (activeQ) apiParams.set('q', activeQ);
    if (activeSort) apiParams.set('sort', activeSort);
    if (minPrice) apiParams.set('minPrice', minPrice);
    if (maxPrice) apiParams.set('maxPrice', maxPrice);

    const res = await fetch(`/api/products?${apiParams.toString()}`);
    const data = await res.json();
    const products = data.products || [];
    const prodMap = new Map(products.map((p) => [p.id, p]));

    const parents = state.categories.filter((c) => !c.parent_id);
    const currentCatObj = state.categories.find((c) => c.slug === activeCat);

    const updateShopParam = (key, val) => {
      const next = new URLSearchParams(window.location.search);
      if (val) next.set(key, val);
      else next.delete(key);
      if (key === 'category') next.delete('subcategory');
      navigate(`/shop${next.toString() ? '?' + next.toString() : ''}`);
    };

    root.innerHTML = `
      <section class="page-hero-mini">
        <div class="container">
          <h1>${esc(currentCatObj ? loc(currentCatObj, 'name') : t('shop_title'))}</h1>
          <p>${esc(currentCatObj && loc(currentCatObj, 'description') ? loc(currentCatObj, 'description') : t('shop_sub'))}</p>
        </div>
      </section>

      <div class="container">
        <div class="shop-layout">
          <aside class="shop-sidebar">
            <div class="filter-group">
              <h4>${esc(t('filter_category'))}</h4>
              <button type="button" class="sidebar-cat-btn ${!activeCat ? 'active' : ''}" data-set-cat="">${esc(t('nav_all'))}</button>
              ${parents
                .map((c) => {
                  const subs = state.categories.filter((s) => s.parent_id === c.id);
                  return `
                    <button type="button" class="sidebar-cat-btn ${activeCat === c.slug && !activeSub ? 'active' : ''}" data-set-cat="${esc(c.slug)}">
                      <span>${esc(loc(c, 'name'))}</span>
                      <span style="opacity:0.55;font-size:0.76rem;">${Number(c.product_count || 0)}</span>
                    </button>
                    ${activeCat === c.slug && subs.length
                      ? subs.map((s) => `<button type="button" class="sidebar-cat-btn sidebar-sub-btn ${activeSub === s.slug ? 'active' : ''}" data-set-sub="${esc(s.slug)}"><span>${esc(loc(s, 'name'))}</span></button>`).join('')
                      : ''}`;
                })
                .join('')}
            </div>

            <div class="filter-group">
              <h4>${esc(t('filter_status'))}</h4>
              <button type="button" class="sidebar-cat-btn ${!activeFilter ? 'active' : ''}" data-set-filter="">${esc(t('tab_all'))}</button>
              <button type="button" class="sidebar-cat-btn ${activeFilter === 'offer' ? 'active' : ''}" data-set-filter="offer">${esc(t('tab_offers'))}</button>
              <button type="button" class="sidebar-cat-btn ${activeFilter === 'new' ? 'active' : ''}" data-set-filter="new">${esc(t('tab_new'))}</button>
              <button type="button" class="sidebar-cat-btn ${activeFilter === 'instock' ? 'active' : ''}" data-set-filter="instock">${esc(t('filter_instock'))}</button>
            </div>

            <div class="filter-group">
              <h4>${esc(t('filter_price'))}</h4>
              <form id="price-filter-form">
                <div class="price-inputs">
                  <input type="number" id="min-price-input" placeholder="Min" value="${esc(minPrice)}" min="0" />
                  <input type="number" id="max-price-input" placeholder="Max" value="${esc(maxPrice)}" min="0" />
                </div>
                <button type="submit" class="btn btn-navy btn-sm btn-block" style="margin-top:10px;">Appliquer</button>
              </form>
            </div>
          </aside>

          <div>
            <div class="shop-toolbar">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <strong style="font-size:0.9rem;">${products.length} ${esc(t('results_count'))}</strong>
                ${activeQ ? `<span class="badge badge-new">${esc(activeQ)} <button type="button" id="clear-q-btn" style="background:none;border:0;color:#fff;padding:0;display:inline-flex;">${ic('close', 12, 2.5)}</button></span>` : ''}
                ${(activeCat || activeFilter || activeQ || minPrice || maxPrice) ? `<button type="button" id="reset-shop-btn" style="border:0;background:none;color:var(--orange);font-size:0.82rem;font-weight:600;">${esc(t('reset_filters'))}</button>` : ''}
              </div>
              <select id="shop-sort-select" aria-label="Sort">
                <option value="featured" ${activeSort === 'featured' ? 'selected' : ''}>${esc(t('sort_featured'))}</option>
                <option value="newest" ${activeSort === 'newest' ? 'selected' : ''}>${esc(t('sort_newest'))}</option>
                <option value="price_asc" ${activeSort === 'price_asc' ? 'selected' : ''}>${esc(t('sort_price_asc'))}</option>
                <option value="price_desc" ${activeSort === 'price_desc' ? 'selected' : ''}>${esc(t('sort_price_desc'))}</option>
              </select>
            </div>

            ${products.length
              ? `<div class="shop-grid" id="shop-products-grid">${products.map(productCardHTML).join('')}</div>`
              : `<div class="empty-state">
                  <div class="empty-icon-wrap">${ic('search', 22, 1.6)}</div>
                  <p style="font-weight:600;color:var(--ink);margin:0 0 14px;">${esc(t('no_products'))}</p>
                  <button type="button" class="btn btn-navy btn-sm" id="empty-reset-btn">${esc(t('reset_filters'))}</button>
                </div>`}
          </div>
        </div>
      </div>
    `;

    bindProductCards(root, prodMap);
    root.querySelectorAll('[data-set-cat]').forEach((b) => b.addEventListener('click', () => updateShopParam('category', b.dataset.setCat)));
    root.querySelectorAll('[data-set-sub]').forEach((b) => b.addEventListener('click', () => updateShopParam('subcategory', b.dataset.setSub)));
    root.querySelectorAll('[data-set-filter]').forEach((b) => b.addEventListener('click', () => updateShopParam('filter', b.dataset.setFilter)));
    document.getElementById('shop-sort-select')?.addEventListener('change', (e) => updateShopParam('sort', e.target.value));
    document.getElementById('clear-q-btn')?.addEventListener('click', () => updateShopParam('q', ''));
    document.getElementById('reset-shop-btn')?.addEventListener('click', () => navigate('/shop'));
    document.getElementById('empty-reset-btn')?.addEventListener('click', () => navigate('/shop'));
    document.getElementById('price-filter-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = new URLSearchParams(window.location.search);
      const min = document.getElementById('min-price-input').value.trim();
      const max = document.getElementById('max-price-input').value.trim();
      if (min) next.set('minPrice', min); else next.delete('minPrice');
      if (max) next.set('maxPrice', max); else next.delete('maxPrice');
      navigate(`/shop${next.toString() ? '?' + next.toString() : ''}`);
    });
  }

  // ─── VIEW: Product Detail ─────────────────────────────────────
  async function renderProductDetail(slug) {
    const root = document.getElementById('app-root');
    const res = await fetch(`/api/products/${encodeURIComponent(slug)}`);
    if (!res.ok) {
      root.innerHTML = `<div class="container" style="padding:90px 20px;text-align:center;">
        <h2 style="margin:0 0 14px;">Produit introuvable</h2>
        <a href="/shop" data-nav="/shop" class="btn btn-navy">${esc(t('view_shop'))}</a>
      </div>`;
      bindNavLinks(root);
      return;
    }
    const { product: p, related } = await res.json();
    const gallery = Array.isArray(p.gallery) && p.gallery.length ? p.gallery : [safeImg(p.image_url)];
    const disc = discountPercent(p.price_xof, p.compare_price_xof);
    const prodMap = new Map((related || []).map((r) => [r.id, r]));

    const waMsg = state.lang === 'es'
      ? `Hola SIDJONG, quiero pedir: ${loc(p, 'name')} (${formatFCFA(p.price_xof)}). ¿Está disponible?`
      : `Bonjour SIDJONG, je souhaite commander : ${loc(p, 'name')} (${formatFCFA(p.price_xof)}). Est-il disponible ?`;

    root.innerHTML = `
      <div class="container">
        <div class="breadcrumb">
          <a href="/" data-nav="/">${esc(t('nav_home'))}</a>
          ${ic('chevronRight', 13, 2)}
          <a href="/shop?category=${encodeURIComponent(p.category_slug)}" data-nav="/shop?category=${encodeURIComponent(p.category_slug)}">${esc(loc(p, 'category_name'))}</a>
          ${ic('chevronRight', 13, 2)}
          <span>${esc(loc(p, 'name'))}</span>
        </div>

        <div class="detail-grid">
          <div>
            <div class="gallery-main"><img id="detail-main-img" src="${esc(safeImg(gallery[0]))}" alt="${esc(loc(p, 'name'))}" /></div>
            ${gallery.length > 1
              ? `<div class="gallery-thumbs">
                  ${gallery.map((img, idx) => `<button type="button" class="gallery-thumb ${idx === 0 ? 'active' : ''}" data-thumb="${esc(img)}"><img src="${esc(img)}" alt="" /></button>`).join('')}
                </div>`
              : ''}
          </div>

          <div class="detail-info">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
              <span class="badge ${p.stock > 5 ? 'badge-ok' : p.stock > 0 ? 'badge-low' : 'badge-out'}">
                ${p.stock > 5 ? esc(t('badge_instock')) + ` · ${p.stock}` : p.stock > 0 ? esc(t('badge_low')) + ` · ${p.stock}` : esc(t('badge_out'))}
              </span>
              ${disc > 0 ? `<span class="badge badge-sale">-${disc}%</span>` : ''}
              ${p.sku ? `<span style="font-size:0.76rem;color:var(--ink-3);">${esc(p.sku)}</span>` : ''}
            </div>

            <h1>${esc(loc(p, 'name'))}</h1>

            <div class="detail-price-box">
              <span class="detail-price">${esc(formatFCFA(p.price_xof))}</span>
              ${p.compare_price_xof && p.compare_price_xof > p.price_xof ? `<span class="detail-compare">${esc(formatFCFA(p.compare_price_xof))}</span>` : ''}
            </div>

            <p class="detail-desc">${esc(loc(p, 'description'))}</p>

            ${Array.isArray(p.specs) && p.specs.length
              ? `<ul class="detail-specs">${p.specs.map((s) => `<li>${ic('check', 15, 2.2)}<span>${esc(s)}</span></li>`).join('')}</ul>`
              : ''}

            <div class="detail-buy-row">
              <div class="qty-control">
                <button type="button" id="detail-qty-dec" aria-label="Minus">${ic('minus', 15, 2)}</button>
                <input type="text" id="detail-qty-input" value="1" readonly />
                <button type="button" id="detail-qty-inc" aria-label="Plus">${ic('plus', 15, 2)}</button>
              </div>
              <button type="button" class="btn btn-primary btn-lg" id="detail-add-btn" style="flex:1;" ${p.stock <= 0 ? 'disabled' : ''}>
                ${ic('bag', 18, 1.9)}
                ${esc(p.stock <= 0 ? t('badge_out') : t('add_to_cart'))}
              </button>
            </div>

            <a href="${esc(waLink(waMsg))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-block btn-lg">
              ${ic('whatsapp', 18)}
              ${esc(t('order_whatsapp'))}
            </a>

            <div class="detail-assurance">
              <div>${ic('truck', 16, 1.8)}<span><strong>${esc(t('trust_1_t'))}</strong> — ${esc(t('trust_1_s'))}</span></div>
              <div>${ic('smartphone', 16, 1.8)}<span>Wave, Orange Money &amp; ${esc(t('pay_cod'))} · FCFA (XOF)</span></div>
              <div>${ic('shield', 16, 1.8)}<span>${esc(t('trust_4_t'))} — ${esc(t('trust_4_s'))}</span></div>
            </div>
          </div>
        </div>

        ${related && related.length
          ? `<section style="padding:52px 0 80px;border-top:1px solid var(--hairline);">
              <h2 class="section-title" style="margin-bottom:28px;">${esc(t('related_title'))}</h2>
              <div class="product-grid" id="related-grid">${related.map(productCardHTML).join('')}</div>
            </section>`
          : ''}
      </div>
    `;

    bindNavLinks(root);
    const relGrid = document.getElementById('related-grid');
    if (relGrid) bindProductCards(relGrid, prodMap);

    root.querySelectorAll('[data-thumb]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('detail-main-img').src = btn.dataset.thumb;
        root.querySelectorAll('[data-thumb]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    let qty = 1;
    const qtyInput = document.getElementById('detail-qty-input');
    document.getElementById('detail-qty-dec')?.addEventListener('click', () => {
      qty = Math.max(1, qty - 1);
      qtyInput.value = String(qty);
    });
    document.getElementById('detail-qty-inc')?.addEventListener('click', () => {
      qty = Math.min(Math.max(1, p.stock), qty + 1);
      qtyInput.value = String(qty);
    });
    document.getElementById('detail-add-btn')?.addEventListener('click', () => addToCart(p, qty, true));
  }

  // ─── VIEW: Checkout ───────────────────────────────────────────
  function renderCheckout() {
    const root = document.getElementById('app-root');

    if (state.lastOrder && !state.cart.length) {
      const { order, payment_info } = state.lastOrder;
      const waSummary =
        `Bonjour SIDJONG, je confirme ma commande ${order.order_number}\n` +
        `Client : ${order.customer_name} (${order.customer_phone})\n` +
        `Zone : ${order.zone_name} - ${order.address}\n` +
        `Paiement : ${order.payment_method.toUpperCase()}\n` +
        `Total : ${formatFCFA(order.total_xof)}`;

      root.innerHTML = `
        <div class="container">
          <div class="card-panel order-success">
            <div class="success-icon">${ic('check', 32, 2.5)}</div>
            <h1 style="font-family:var(--font-display);letter-spacing:-0.03em;margin:0 0 8px;">${esc(t('order_ok_title'))}</h1>
            <p class="muted" style="margin:0 0 24px;">${esc(t('order_ok_sub'))}</p>
            <div style="display:inline-block;background:var(--canvas);padding:12px 24px;border-radius:14px;margin-bottom:24px;">
              <span class="muted" style="font-size:0.74rem;text-transform:uppercase;letter-spacing:0.06em;display:block;">${esc(t('order_num_label'))}</span>
              <strong style="font-family:var(--font-display);font-size:1.3rem;">${esc(order.order_number)}</strong>
            </div>
            ${order.payment_method === 'wave'
              ? `<div class="pay-instructions" style="text-align:left;"><strong>Wave Sénégal :</strong> Envoyez <strong>${esc(formatFCFA(order.total_xof))}</strong> au <strong>${esc(payment_info.wave_number)}</strong> (${esc(payment_info.wave_name)}) avec la référence <strong>${esc(order.order_number)}</strong>.</div>`
              : order.payment_method === 'orange_money'
              ? `<div class="pay-instructions" style="text-align:left;"><strong>Orange Money :</strong> Transférez <strong>${esc(formatFCFA(order.total_xof))}</strong> au <strong>${esc(payment_info.orange_money_number)}</strong> (${esc(payment_info.orange_money_code)}) avec la référence <strong>${esc(order.order_number)}</strong>.</div>`
              : `<div class="pay-instructions" style="text-align:left;"><strong>${esc(t('pay_title_cod'))} :</strong> Préparez <strong>${esc(formatFCFA(order.total_xof))}</strong> à la réception (${esc(order.zone_name)}).</div>`}
            <div style="text-align:left;border-top:1px solid var(--hairline);padding-top:14px;margin-bottom:24px;">
              ${(order.items || []).map((i) => `<div class="summary-row"><span>${i.qty}× ${esc(i.name)}</span><strong>${esc(formatFCFA(i.price_xof * i.qty))}</strong></div>`).join('')}
              <div class="summary-row"><span>${esc(t('delivery_fee'))} (${esc(order.zone_name)})</span><span>${order.delivery_fee_xof === 0 ? esc(t('free')) : esc(formatFCFA(order.delivery_fee_xof))}</span></div>
              <div class="summary-row summary-total"><span>${esc(t('total'))}</span><span>${esc(formatFCFA(order.total_xof))}</span></div>
            </div>
            <div style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;">
              <a href="${esc(waLink(waSummary))}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-lg">${ic('whatsapp', 18)} ${esc(t('send_wa_confirm'))}</a>
              <button type="button" class="btn btn-outline btn-lg" id="back-home-after-order">${esc(t('continue_shop'))}</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('back-home-after-order')?.addEventListener('click', () => {
        state.lastOrder = null;
        navigate('/shop');
      });
      return;
    }

    if (!state.cart.length) {
      root.innerHTML = `
        <section class="page-hero-mini"><div class="container"><h1>${esc(t('cart_title'))}</h1></div></section>
        <div class="container" style="padding:64px 20px;">
          <div class="empty-state">
            <div class="empty-icon-wrap">${ic('bag', 24, 1.6)}</div>
            <h2 style="margin:0 0 8px;">${esc(t('cart_empty'))}</h2>
            <p class="muted" style="margin:0 0 22px;">${esc(t('cart_empty_sub'))}</p>
            <a href="/shop" data-nav="/shop" class="btn btn-navy btn-lg">${esc(t('view_shop'))}</a>
          </div>
        </div>
      `;
      bindNavLinks(root);
      return;
    }

    const defaultZone = state.zones[0] || { id: 0, fee_xof: 0, free_above_xof: null };
    root.innerHTML = `
      <section class="page-hero-mini">
        <div class="container"><h1>${esc(t('checkout_title'))}</h1><p>${esc(t('checkout_sub'))}</p></div>
      </section>
      <div class="container">
        <form id="checkout-form" class="checkout-grid">
          <div class="card-panel">
            <h2>${esc(t('customer_section'))}</h2>
            <div class="form-grid">
              <div class="field"><label for="co-name">${esc(t('field_name'))}</label><input id="co-name" required placeholder="Aminata Sow" /></div>
              <div class="field"><label for="co-phone">${esc(t('field_phone'))}</label><input id="co-phone" required placeholder="+221 77 123 45 67" /></div>
              <div class="field full">
                <label for="co-zone">${esc(t('field_zone'))}</label>
                <select id="co-zone" required>
                  ${state.zones.map((z) => `<option value="${z.id}">${esc(loc(z, 'name'))} — ${esc(formatFCFA(z.fee_xof))} (${esc(loc(z, 'estimated_time'))})</option>`).join('')}
                </select>
              </div>
              <div class="field full"><label for="co-address">${esc(t('field_address'))}</label><input id="co-address" required placeholder="Sacré-Cœur 3, près de…" /></div>
              <div class="field"><label for="co-city">${esc(t('field_city'))}</label><input id="co-city" value="Dakar" /></div>
              <div class="field"><label for="co-email">${esc(t('field_email'))}</label><input id="co-email" type="email" placeholder="email@exemple.sn" /></div>
              <div class="field full"><label for="co-notes">${esc(t('field_notes'))}</label><textarea id="co-notes" rows="2"></textarea></div>
            </div>

            <h2 style="margin-top:28px;">${esc(t('payment_section'))}</h2>
            <div class="pay-methods">
              <label class="pay-option selected" data-pay="wave">
                <input type="radio" name="payment_method" value="wave" checked />
                <div class="pay-mark pay-mark-wave" style="width:40px;height:36px;font-size:0.72rem;">Wave</div>
                <div><strong style="font-size:0.9rem;">${esc(t('pay_title_wave'))}</strong><div class="muted" style="font-size:0.78rem;">${esc(state.settings.wave_number || '')}</div></div>
              </label>
              <label class="pay-option" data-pay="orange_money">
                <input type="radio" name="payment_method" value="orange_money" />
                <div class="pay-mark pay-mark-om" style="width:40px;height:36px;font-size:0.76rem;">OM</div>
                <div><strong style="font-size:0.9rem;">${esc(t('pay_title_om'))}</strong><div class="muted" style="font-size:0.78rem;">${esc(state.settings.orange_money_number || '')}</div></div>
              </label>
              <label class="pay-option" data-pay="cod">
                <input type="radio" name="payment_method" value="cod" />
                <div class="pay-mark pay-mark-cod" style="width:40px;height:36px;">${ic('banknote', 17, 1.8)}</div>
                <div><strong style="font-size:0.9rem;">${esc(t('pay_title_cod'))}</strong><div class="muted" style="font-size:0.78rem;">${esc(t('pay_desc_cod'))}</div></div>
              </label>
            </div>
            <div class="pay-instructions" id="pay-instruction-box"></div>
            <div class="field" id="pay-ref-field">
              <label for="co-pay-ref">${esc(t('pay_ref_label'))}</label>
              <input id="co-pay-ref" placeholder="Ex: WV-123456" />
              <span class="muted" style="font-size:0.76rem;">${esc(t('pay_ref_hint'))}</span>
            </div>
            <div id="checkout-error" class="hide" style="background:var(--red-soft);color:var(--red);padding:12px;border-radius:10px;font-size:0.86rem;font-weight:600;margin-bottom:14px;"></div>
            <button type="submit" class="btn btn-primary btn-lg btn-block" id="co-submit-btn">${esc(t('confirm_order_btn'))} ${ic('arrowRight', 17, 2)}</button>
          </div>

          <div class="card-panel" style="position:sticky;top:88px;">
            <h3>${esc(t('cart_title'))} (${cartCount()})</h3>
            <div id="co-free-ship-box"></div>
            ${state.cart
              .map(
                (it) => `
              <div class="cart-item">
                <img src="${esc(safeImg(it.image_url))}" alt="${esc(loc(it, 'name'))}" />
                <div class="cart-item-info">
                  <div class="cart-item-title">${esc(loc(it, 'name'))}</div>
                  <div class="cart-item-price">${it.qty} × ${esc(formatFCFA(it.price_xof))}</div>
                  <div style="display:flex;align-items:center;gap:6px;margin-top:6px;">
                    <button type="button" class="btn btn-outline btn-sm" style="padding:4px 8px;" data-co-dec="${it.product_id}">${ic('minus', 12, 2)}</button>
                    <button type="button" class="btn btn-outline btn-sm" style="padding:4px 8px;" data-co-inc="${it.product_id}">${ic('plus', 12, 2)}</button>
                    <button type="button" style="border:0;background:none;color:var(--ink-3);margin-left:4px;" data-co-rm="${it.product_id}">${ic('trash', 14, 1.8)}</button>
                  </div>
                </div>
              </div>`
              )
              .join('')}
            <div style="margin-top:14px;" id="co-totals-box"></div>
          </div>
        </form>
      </div>
    `;

    const zoneSel = document.getElementById('co-zone');
    const payBox = document.getElementById('pay-instruction-box');
    const payRefField = document.getElementById('pay-ref-field');

    function updateCheckoutTotals() {
      const sub = cartSubtotal();
      const zone = state.zones.find((z) => String(z.id) === zoneSel.value) || defaultZone;
      const isFree = zone.free_above_xof && sub >= zone.free_above_xof;
      const fee = isFree ? 0 : Number(zone.fee_xof || 0);
      const fsBox = document.getElementById('co-free-ship-box');
      if (zone.free_above_xof) {
        const pct = Math.min(100, Math.round((sub / zone.free_above_xof) * 100));
        const rem = Math.max(0, zone.free_above_xof - sub);
        fsBox.innerHTML = `<div class="free-ship-bar">${isFree ? `<strong style="color:var(--green);">${esc(t('free_ship_reached'))}</strong>` : `${esc(t('free_ship_left'))} <strong>${esc(formatFCFA(rem))}</strong> ${esc(t('free_ship_for'))}`}<div class="free-ship-track"><div class="free-ship-fill" style="width:${pct}%"></div></div></div>`;
      } else fsBox.innerHTML = '';

      document.getElementById('co-totals-box').innerHTML = `
        <div class="summary-row"><span>${esc(t('subtotal'))}</span><strong>${esc(formatFCFA(sub))}</strong></div>
        <div class="summary-row"><span>${esc(t('delivery_fee'))}</span><strong style="color:${isFree ? 'var(--green)' : 'var(--ink)'};">${isFree ? esc(t('free')) : esc(formatFCFA(fee))}</strong></div>
        <div class="summary-row summary-total"><span>${esc(t('total'))}</span><span>${esc(formatFCFA(sub + fee))}</span></div>
      `;
    }

    function updatePayInstructions(method) {
      if (method === 'wave') {
        payBox.innerHTML = `<strong>Wave :</strong> ${esc(state.settings.wave_number)} (${esc(state.settings.wave_name || 'SIDJONG')}).`;
        payRefField.classList.remove('hide');
      } else if (method === 'orange_money') {
        payBox.innerHTML = `<strong>Orange Money :</strong> ${esc(state.settings.orange_money_number)} · ${esc(state.settings.orange_money_code || '#144#')}.`;
        payRefField.classList.remove('hide');
      } else {
        payBox.innerHTML = `<strong>${esc(t('pay_title_cod'))} :</strong> ${esc(t('pay_desc_cod'))}`;
        payRefField.classList.add('hide');
      }
    }

    updateCheckoutTotals();
    updatePayInstructions('wave');
    zoneSel.addEventListener('change', updateCheckoutTotals);
    root.querySelectorAll('.pay-option').forEach((lbl) => {
      lbl.addEventListener('click', () => {
        root.querySelectorAll('.pay-option').forEach((x) => x.classList.remove('selected'));
        lbl.classList.add('selected');
        lbl.querySelector('input').checked = true;
        updatePayInstructions(lbl.querySelector('input').value);
      });
    });
    root.querySelectorAll('[data-co-dec]').forEach((b) => b.addEventListener('click', () => updateCartQty(Number(b.dataset.coDec), -1)));
    root.querySelectorAll('[data-co-inc]').forEach((b) => b.addEventListener('click', () => updateCartQty(Number(b.dataset.coInc), 1)));
    root.querySelectorAll('[data-co-rm]').forEach((b) => b.addEventListener('click', () => removeFromCart(Number(b.dataset.coRm))));

    document.getElementById('checkout-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('checkout-error');
      const submitBtn = document.getElementById('co-submit-btn');
      errBox.classList.add('hide');
      submitBtn.disabled = true;
      try {
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer_name: document.getElementById('co-name').value.trim(),
            customer_phone: document.getElementById('co-phone').value.trim(),
            customer_email: document.getElementById('co-email').value.trim(),
            zone_id: Number(zoneSel.value),
            address: document.getElementById('co-address').value.trim(),
            city: document.getElementById('co-city').value.trim() || 'Dakar',
            notes: document.getElementById('co-notes').value.trim(),
            payment_method: root.querySelector('input[name="payment_method"]:checked')?.value || 'cod',
            payment_ref: document.getElementById('co-pay-ref').value.trim(),
            items: state.cart.map((i) => ({ product_id: i.product_id, qty: i.qty })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Error submitting order');
        state.lastOrder = data;
        state.cart = [];
        saveCart();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        renderCheckout();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hide');
        submitBtn.disabled = false;
      }
    });
  }

  // ─── VIEW: Contact ────────────────────────────────────────────
  function renderContact() {
    const root = document.getElementById('app-root');
    root.innerHTML = `
      <section class="page-hero-mini">
        <div class="container"><h1>${esc(t('contact_title'))}</h1><p>${esc(t('contact_sub'))}</p></div>
      </section>
      <div class="container">
        <div class="contact-grid">
          <div>
            <div class="contact-card-wa">
              <div style="width:44px;height:44px;border-radius:12px;background:rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:center;margin-bottom:16px;">${ic('whatsapp', 22)}</div>
              <h2 style="margin:0 0 8px;font-family:var(--font-display);letter-spacing:-0.025em;">${esc(t('wa_card_title'))}</h2>
              <p style="margin:0 0 22px;opacity:0.78;font-size:0.92rem;line-height:1.6;">${esc(t('wa_card_sub'))}</p>
              <a href="${esc(waLink())}" target="_blank" rel="noopener" class="btn btn-white">${ic('whatsapp', 17)} ${esc(t('wa_open_btn'))}</a>
            </div>
            <div class="card-panel">
              <div class="info-list">
                <div class="info-item"><div class="info-icon">${ic('phone', 18, 1.8)}</div><div><strong style="font-size:0.88rem;">Téléphone / WhatsApp</strong><div class="muted" style="font-size:0.86rem;">${esc(state.settings.phone_display || '+221 77 000 00 00')}</div></div></div>
                <div class="info-item"><div class="info-icon">${ic('mail', 18, 1.8)}</div><div><strong style="font-size:0.88rem;">Email</strong><div class="muted" style="font-size:0.86rem;">${esc(state.settings.email || 'contact@sidjong.sn')}</div></div></div>
                <div class="info-item"><div class="info-icon">${ic('mapPin', 18, 1.8)}</div><div><strong style="font-size:0.88rem;">Adresse</strong><div class="muted" style="font-size:0.86rem;">${esc(settingLoc('address'))}</div></div></div>
                <div class="info-item"><div class="info-icon">${ic('clock', 18, 1.8)}</div><div><strong style="font-size:0.88rem;">Horaires</strong><div class="muted" style="font-size:0.86rem;">${esc(settingLoc('hours'))}</div></div></div>
              </div>
            </div>
          </div>

          <div class="card-panel">
            <h2>${esc(t('msg_form_title'))}</h2>
            <form id="contact-form">
              <div class="form-grid">
                <div class="field"><label for="ct-name">${esc(t('field_name'))}</label><input id="ct-name" required /></div>
                <div class="field"><label for="ct-phone">Téléphone / WhatsApp</label><input id="ct-phone" placeholder="+221 77 …" /></div>
              </div>
              <div class="field"><label for="ct-email">Email</label><input id="ct-email" type="email" /></div>
              <div class="field"><label for="ct-subject">${esc(t('field_subject'))}</label><input id="ct-subject" /></div>
              <div class="field"><label for="ct-message">${esc(t('field_message'))}</label><textarea id="ct-message" rows="4" required></textarea></div>
              <div id="contact-status" class="hide" style="padding:12px;border-radius:10px;margin-bottom:14px;font-weight:600;font-size:0.86rem;"></div>
              <button type="submit" class="btn btn-primary btn-lg btn-block">${esc(t('send_msg_btn'))}</button>
            </form>
          </div>
        </div>
      </div>
    `;

    document.getElementById('contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const box = document.getElementById('contact-status');
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('ct-name').value.trim(),
          phone: document.getElementById('ct-phone').value.trim(),
          email: document.getElementById('ct-email').value.trim(),
          subject: document.getElementById('ct-subject').value.trim(),
          message: document.getElementById('ct-message').value.trim(),
        }),
      });
      box.classList.remove('hide');
      if (res.ok) {
        box.style.background = 'var(--green-soft)';
        box.style.color = 'var(--green)';
        box.textContent = t('msg_sent_ok');
        e.target.reset();
      } else {
        box.style.background = 'var(--red-soft)';
        box.style.color = 'var(--red)';
        box.textContent = 'Erreur lors de l’envoi.';
      }
    });
  }

  // ─── Router & Boot ────────────────────────────────────────────
  async function renderRoute() {
    renderCategoryNav();
    const path = window.location.pathname;
    if (path === '/' || path === '/index.html') await renderHome();
    else if (path === '/shop') await renderShop();
    else if (path.startsWith('/product/')) await renderProductDetail(decodeURIComponent(path.slice('/product/'.length)));
    else if (path === '/cart') renderCheckout();
    else if (path === '/contact') renderContact();
    else await renderHome();
  }

  async function init() {
    updateCartBadge();
    const res = await fetch('/api/storefront');
    const data = await res.json();
    state.settings = data.settings || {};
    state.categories = data.categories || [];
    state.zones = data.delivery_zones || [];

    applyShellTranslations();
    bindNavLinks(document);

    ['desktop', 'mobile'].forEach((prefix) => {
      document.getElementById(`${prefix}-search-form`)?.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = document.getElementById(`${prefix}-search-input`).value.trim();
        navigate(q ? `/shop?q=${encodeURIComponent(q)}` : '/shop');
      });
    });

    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lang = btn.dataset.lang === 'es' ? 'es' : 'fr';
        localStorage.setItem(LANG_KEY, state.lang);
        applyShellTranslations();
        renderRoute();
      });
    });

    document.getElementById('open-cart-btn')?.addEventListener('click', openCartDrawer);
    document.getElementById('mobile-cart-nav-btn')?.addEventListener('click', openCartDrawer);
    document.getElementById('close-cart-btn')?.addEventListener('click', closeCartDrawer);
    document.getElementById('drawer-backdrop')?.addEventListener('click', closeCartDrawer);

    window.addEventListener('popstate', renderRoute);
    await renderRoute();
  }

  init();
})();
