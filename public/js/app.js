/* ═══════════════════════════════════════════════════════════════
   SIDJONG Storefront Client Application (Flagship Minimal UI)
   Zero emojis — powered by crisp Lucide vector icons (window.icon)
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const CART_KEY = 'sidjong_cart_v1';
  const LANG_KEY = 'sidjong_lang_v1';
  const COUNTRY_KEY = 'sidjong_country_v1';
  const COUNTRIES = Array.isArray(window.SIDJONG_COUNTRIES) ? window.SIDJONG_COUNTRIES : [];
  const ic = (name, size = 18, stroke = 1.75, cls = '') => window.icon(name, size, stroke, cls);

  const state = {
    lang: ['es', 'en'].includes(localStorage.getItem(LANG_KEY)) ? localStorage.getItem(LANG_KEY) : 'fr',
    settings: {},
    categories: [],
    zones: [],
    methods: [],
    rates: {},
    country: localStorage.getItem(COUNTRY_KEY) || 'SN',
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

  const tr = (fr, es, en) => ({ fr, es, en })[state.lang];

  // ─── Countries & payment methods (all countries are selectable, with flags) ───
  const BUILTIN_PAY_KEYS = { wave: 'wave', orange_money: 'om', cod: 'cod' };
  const regionNames = {};

  function countryLabel(code) {
    const lang = state.lang;
    if (!(lang in regionNames)) {
      try { regionNames[lang] = new Intl.DisplayNames([lang], { type: 'region' }); } catch { regionNames[lang] = null; }
    }
    try { return regionNames[lang]?.of(code) || code; } catch { return code; }
  }

  const countryInfo = (code = state.country) => COUNTRIES.find((c) => c.code === code) || null;
  const countryKnown = (code) => COUNTRIES.some((c) => c.code === code);

  // Admin hides countries from Ajustes → storefront_countries_json lists the visible ISO codes; empty means all.
  function storefrontCountries() {
    try {
      const parsed = JSON.parse(state.settings.storefront_countries_json || '[]');
      if (Array.isArray(parsed) && parsed.length) {
        const visible = new Set(parsed.map((c) => String(c || '').toUpperCase()).filter(countryKnown));
        if (visible.size) return COUNTRIES.filter((c) => visible.has(c.code));
      }
    } catch {
      // fall through to the full list when the setting is missing or malformed
    }
    return COUNTRIES;
  }
  const flagImg = (code, cls = 'flag') =>
    `<img class="${cls}" src="/flags/${String(code || 'sn').toLowerCase()}.svg" alt="" width="20" height="15" loading="lazy" />`;

  function fillTokens(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, (match, key) => (key in vars ? String(vars[key] ?? '') : match));
  }

  function zonesForCountry(code = state.country) {
    return state.zones.filter((z) => (z.country_code || 'SN') === code);
  }

  function methodsForCountry(code = state.country) {
    return state.methods.filter((m) => m.is_active !== false && (!m.countries?.length || m.countries.includes(code)));
  }

  function methodLabel(m) {
    if (state.lang === 'es') return m.name_es || m.name;
    if (state.lang === 'en') return m.name_en || m.name;
    return m.name;
  }

  function methodDetails(m) {
    if (state.lang === 'es') return m.details_es || m.details_fr || '';
    if (state.lang === 'en') return m.details_en || m.details_fr || '';
    return m.details_fr || '';
  }

  const initialLetters = (text) =>
    String(text || '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('');

  function countryWaLink(code) {
    return waLink(fillTokens(tr(
      'Bonjour SIDJONG, je souhaite commander depuis {country}. Est-ce possible ?',
      'Hola SIDJONG, quiero hacer un pedido desde {country}. ¿Es posible?',
      'Hello SIDJONG, I would like to order from {country}. Is that possible?'
    ), { country: countryLabel(code) }));
  }

  function loc(obj, field) {
    if (!obj) return '';
    if (state.lang !== 'fr' && obj[`${field}_${state.lang}`]) return obj[`${field}_${state.lang}`];
    return obj[field] || '';
  }

  function settingLoc(baseKey) {
    const localized = state.settings[`${baseKey}_${state.lang}`];
    return localized || state.settings[`${baseKey}_fr`] || state.settings[baseKey] || '';
  }

  // Prices are stored in XOF (FCFA) and shown in the shopper's country currency.
  function countryCurrency(code = state.country) {
    const currency = String(countryInfo(code)?.currency || 'XOF').toUpperCase();
    return /^[A-Z]{3}$/.test(currency) ? currency : 'XOF';
  }

  // Falls back to the base currency until a rate for the country's currency is known.
  function activeCurrency(code = state.country) {
    const currency = countryCurrency(code);
    if (currency === 'XOF') return 'XOF';
    const rate = Number(state.rates?.[currency]);
    return Number.isFinite(rate) && rate > 0 ? currency : 'XOF';
  }

  function convertFromXof(amountXof) {
    const amount = Number(amountXof || 0);
    const currency = activeCurrency();
    const rate = Number(state.rates?.[currency]);
    if (currency === 'XOF' || !Number.isFinite(rate) || rate <= 0) return amount;
    return amount * rate;
  }

  function convertToXof(amount) {
    const value = Number(amount || 0);
    const currency = activeCurrency();
    const rate = Number(state.rates?.[currency]);
    if (currency === 'XOF' || !Number.isFinite(rate) || rate <= 0) return value;
    return value / rate;
  }

  function currencyChipLabel(code = state.country) {
    const currency = activeCurrency(code);
    if (currency === 'XOF') return 'FCFA (XOF)';
    try {
      const symbol =
        new Intl.NumberFormat(state.lang, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' })
          .formatToParts(0)
          .find((part) => part.type === 'currency')?.value || '';
      return symbol && symbol !== currency ? `${currency} (${symbol})` : currency;
    } catch {
      return currency;
    }
  }

  function formatFCFA(amount) {
    const currency = activeCurrency();
    const rate = Number(state.rates?.[currency]);
    if (currency !== 'XOF' && Number.isFinite(rate) && rate > 0) {
      try {
        return new Intl.NumberFormat(state.lang, {
          style: 'currency',
          currency,
          currencyDisplay: 'narrowSymbol',
        }).format(convertFromXof(amount));
      } catch {
        // fall back to the base currency when the browser cannot format this currency
      }
    }
    const num = Math.round(Number(amount || 0));
    return `${num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} FCFA`;
  }

  // Settings copy may quote base-currency prices (e.g. "dès 15 000 FCFA").
  function localizeFcfaText(text) {
    if (activeCurrency() === 'XOF') return text;
    return String(text || '').replace(/(\d[\d\s\u00a0\u202f.,]*)\s*(?:FCFA|XOF)\b/gi, (match, digits) => {
      const value = Number(digits.replace(/[^\d]/g, ''));
      return Number.isFinite(value) && value > 0 ? formatFCFA(value) : match;
    });
  }

  function discountPercent(price, compare) {
    if (!compare || compare <= price) return 0;
    return Math.round(((compare - price) / compare) * 100);
  }

  function waLink(message = '') {
    const phone = String(state.settings.whatsapp_number || '221785961479').replace(/\D/g, '');
    const text = encodeURIComponent(
      message || (tr('Bonjour SIDJONG, j’ai une question concernant vos produits.', 'Hola SIDJONG, tengo una consulta sobre vuestra tienda.', 'Hello SIDJONG, I have a question about your products.'))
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

  const ASSET_VERSION = '20261226b';

  function safeImg(url) {
    const src = url || '/images/cat-mobile.png';
    if (!src.startsWith('/images/') || src.includes('v=')) return src;
    return `${src}${src.includes('?') ? '&' : '?'}v=${ASSET_VERSION}`;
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
    if (badge) {
      const grew = cartCount() > Number(badge.textContent);
      badge.textContent = String(cartCount());
      if (grew && !calm.matches) badge.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], 300);
    }
    const mBadge = document.getElementById('m-cart-badge');
    if (mBadge) mBadge.textContent = String(cartCount() || '');
  }

  // Matches the server's per-product limit for one order
  const MAX_QTY_PER_PRODUCT = 10;

  function addToCart(product, qty = 1, openDrawer = true) {
    if (!product || product.stock <= 0) return;
    const cap = Math.min(product.stock, MAX_QTY_PER_PRODUCT);
    const existing = state.cart.find((i) => i.product_id === product.id);
    if (existing) {
      existing.qty = Math.min(cap, existing.qty + qty);
      existing.price_xof = product.price_xof;
      existing.name = product.name;
      existing.name_es = product.name_es || product.name;
      existing.name_en = product.name_en || product.name;
      existing.image_url = product.image_url;
      existing.max_stock = product.stock;
    } else {
      state.cart.push({
        product_id: product.id,
        slug: product.slug,
        name: product.name,
        name_es: product.name_es || product.name,
        name_en: product.name_en || product.name,
        price_xof: product.price_xof,
        image_url: product.image_url,
        qty: Math.min(cap, qty),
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
    else item.qty = Math.min(item.max_stock || MAX_QTY_PER_PRODUCT, MAX_QTY_PER_PRODUCT, nextQty);
    saveCart();
    renderCartDrawer();
    if (window.location.pathname === '/cart') renderCartPage();
    if (window.location.pathname === '/checkout') renderCheckout();
  }

  function removeFromCart(productId) {
    state.cart = state.cart.filter((i) => i.product_id !== productId);
    saveCart();
    renderCartDrawer();
    if (window.location.pathname === '/cart') renderCartPage();
    if (window.location.pathname === '/checkout') renderCheckout();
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
      ${payStrip()}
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
      navigate('/checkout');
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
    updateCountryButton();
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    const dInput = document.getElementById('desktop-search-input');
    const mInput = document.getElementById('mobile-search-input');
    if (dInput) dInput.placeholder = tr('Rechercher…', 'Buscar…', 'Search…');
    if (mInput) mInput.placeholder = t('search_placeholder');

    const promoEl = document.getElementById('promo-bar-text');
    if (promoEl && state.settings.promo_bar_fr) promoEl.textContent = localizeFcfaText(settingLoc('promo_bar'));
    const tagEl = document.getElementById('footer-tagline');
    if (tagEl && state.settings.tagline_fr) tagEl.textContent = settingLoc('tagline');

    const footerWa = document.getElementById('footer-wa');
    if (footerWa) footerWa.href = waLink();

    const fab = document.getElementById('fab-whatsapp');
    if (fab) fab.href = waLink();

    renderCategoryNav();
    renderFooterDynamic();
    renderMobileMenu();
  }

  function updateCountryButton() {
    const btn = document.getElementById('country-btn');
    if (!btn) return;
    btn.innerHTML = `${flagImg(state.country)}<span>${esc(countryLabel(state.country))}</span>${ic('chevronDown', 13, 2)}`;
    btn.setAttribute('aria-label', `${t('country_pick')} — ${countryLabel(state.country)}`);
    const currencyEl = document.getElementById('country-currency');
    if (currencyEl) currencyEl.textContent = activeCurrency();
  }

  let pickerReturnFocus = null;

  function openCountryPicker() {
    if (document.getElementById('country-modal')) return;
    pickerReturnFocus = document.activeElement;
    const collator = new Intl.Collator(state.lang);
    const options = storefrontCountries()
      .map((c) => ({ code: c.code, name: countryLabel(c.code), dial: c.dial }))
      .sort((a, b) => collator.compare(a.name, b.name));

    const modal = document.createElement('div');
    modal.id = 'country-modal';
    modal.className = 'country-modal';
    modal.innerHTML = `
      <div class="country-sheet" role="dialog" aria-modal="true" aria-labelledby="country-modal-title">
        <div class="country-sheet-head">
          <div>
            <h3 id="country-modal-title">${esc(t('country_pick'))}</h3>
            <small>${esc(t('country_pick_sub'))}</small>
          </div>
          <button type="button" class="icon-btn" id="country-close-btn" aria-label="${esc(tr('Fermer', 'Cerrar', 'Close'))}">${ic('close', 18)}</button>
        </div>
        <div class="country-search-wrap">
          <input type="search" id="country-search" placeholder="${esc(t('country_search'))}" aria-label="${esc(t('country_search'))}" autocomplete="off" />
        </div>
        <div class="country-list" id="country-list" role="listbox" aria-label="${esc(t('country_pick'))}"></div>
      </div>`;
    document.body.appendChild(modal);

    const list = modal.querySelector('#country-list');
    const search = modal.querySelector('#country-search');

    const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const renderOptions = (query = '') => {
      const q = fold(query.trim());
      const shown = options.filter((o) =>
        !q || fold(o.name).includes(q) || o.code.toLowerCase().includes(q) || `+${o.dial}`.includes(q)
      );
      list.innerHTML = shown.length
        ? shown.map((o) => `
            <button type="button" class="country-option${o.code === state.country ? ' active' : ''}" role="option" aria-selected="${o.code === state.country}" data-country-code="${o.code}">
              ${flagImg(o.code)}
              <span>${esc(o.name)}</span>
              ${o.code === state.country ? ic('check', 16, 2.2) : ''}
            </button>`).join('')
        : `<p class="country-empty">${esc(t('country_none'))}</p>`;
      list.querySelectorAll('[data-country-code]').forEach((btn) =>
        btn.addEventListener('click', () => {
          const code = btn.dataset.countryCode;
          closeCountryPicker();
          setCountry(code);
        })
      );
    };

    renderOptions();
    search.addEventListener('input', () => renderOptions(search.value));
    search.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        list.querySelector('[data-country-code]')?.click();
      }
    });
    modal.addEventListener('click', (e) => { if (e.target === modal) closeCountryPicker(); });
    modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeCountryPicker(); } });
    modal.querySelector('#country-close-btn').addEventListener('click', closeCountryPicker);
    document.body.classList.add('country-open');
    requestAnimationFrame(() => search.focus());
  }

  function closeCountryPicker() {
    document.getElementById('country-modal')?.remove();
    document.body.classList.remove('country-open');
    if (pickerReturnFocus && document.contains(pickerReturnFocus)) pickerReturnFocus.focus?.();
    pickerReturnFocus = null;
  }

  function setCountry(code) {
    if (!storefrontCountries().some((c) => c.code === code)) return;
    state.country = code;
    localStorage.setItem(COUNTRY_KEY, code);
    applyShellTranslations();
    renderRoute();
  }

  function renderCategoryNav() {
    const strip = document.getElementById('category-nav-strip');
    if (!strip) return;
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const activeCat = params.get('category') || '';
    const activeFilter = params.get('filter') || '';
    const parents = state.categories.filter((c) => !c.parent_id);

    const link = (href, label, active, extra = '') =>
      `<a href="${href}" data-nav="${href}" class="cat-tab ${active ? 'active' : ''}">${extra}${esc(label)}</a>`;
    const items = [
      link('/shop', t('tab_all'), path === '/shop' && !activeCat && !activeFilter),
      link('/shop?filter=offer', t('nav_offers'), activeFilter === 'offer'),
      link('/shop?filter=new', t('nav_new'), activeFilter === 'new'),
      link('/contact', t('nav_contact'), path === '/contact'),
    ];
    strip.innerHTML = items.join('');
    bindNavLinks(strip);

    const cats = document.getElementById('header-cats');
    if (cats) {
      cats.innerHTML = parents
        .map((c) => link(`/shop?category=${encodeURIComponent(c.slug)}`, loc(c, 'name'), activeCat === c.slug))
        .join('');
      bindNavLinks(cats);
    }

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
    const payChips = document.querySelector('.footer-pay-chips');
    if (payChips) {
      const darkLogos = { wave: '/assets/pay-wave-dark.png', orange_money: '/assets/pay-om-dark.png', cod: '/assets/pay-cod.png' };
      payChips.innerHTML = `${methodsForCountry()
        .map((m) =>
          darkLogos[m.code]
            ? `<img class="pay-logo" src="${darkLogos[m.code]}" alt="${esc(methodLabel(m))}" />`
            : `<span class="footer-chip">${esc(methodLabel(m))}</span>`
        )
        .join('')}<span class="footer-chip">${esc(currencyChipLabel())}</span>`;
    }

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
        <li><a href="${esc(waLink())}" target="_blank" rel="noopener" >WhatsApp · ${esc(state.settings.phone_display || '+221 78 596 14 79')}</a></li>
        <li>${esc(state.settings.email || 'contact@sidjong.sn')}</li>
        <li>${esc(settingLoc('address') || 'Dakar, Sénégal')}</li>
        <li style="font-size:0.78rem;opacity:0.6;">${esc(settingLoc('hours'))}</li>
        ${socialLinks() ? `<li class="footer-social">${socialLinks()}</li>` : ''}
      `;
    }
  }

  const SOCIAL_NETWORKS = [
    ['instagram_url', 'instagram', 'Instagram'],
    ['tiktok_url', 'tiktok', 'TikTok'],
    ['facebook_url', 'facebook', 'Facebook'],
  ];

  function socialLinks() {
    return SOCIAL_NETWORKS
      .filter(([key]) => /^https:\/\//i.test(state.settings[key] || ''))
      .map(([key, icon, label]) =>
        `<a class="social-link" href="${esc(state.settings[key])}" target="_blank" rel="noopener" aria-label="${label}">${ic(icon, 20)}</a>`)
      .join('');
  }

  function setMobileMenu(open) {
    document.body.classList.toggle('menu-open', open);
    document.getElementById('m-menu-btn')?.setAttribute('aria-expanded', String(open));
  }

  // Menu icon by category slug. Order matters: "electromenager" must not fall into "maison"
  const MENU_ICONS = [
    [/^auto|voiture/, 'catCar'],
    [/homme|femme|mode/, 'user'],
    [/educ|papet|ecole/, 'catEducation'],
    [/electro|frigo|refrig/, 'catFridge'],
    [/cuisine|maison/, 'catKitchen'],
    [/tablet/, 'catTablet'],
    [/phone|mobile/, 'catPhone'],
    [/inform|ordinateur/, 'catLaptop'],
    [/televi|(^|-)tv(-|$)/, 'catTv'],
    [/camera|photo/, 'catCamera'],
    [/sono|audio|casque/, 'catAudio'],
    [/jeu|console|gaming/, 'catGame'],
  ];
  const menuIcon = (slug) => (MENU_ICONS.find(([re]) => re.test(slug)) || [null, 'catOther'])[1];

  function renderMobileMenu() {
    const menu = document.getElementById('m-menu');
    if (!menu) return;
    const link = (href, label) => `<a href="${esc(href)}" data-nav="${esc(href)}">${esc(label)}</a>`;
    const chevron = ic('chevronDown', 18, 2, 'm-menu-chev');
    const phone = state.settings.phone_display || '';

    const categories = state.categories.filter((c) => !c.parent_id).map((c, i) => {
      const href = `/shop?category=${encodeURIComponent(c.slug)}`;
      const subs = state.categories.filter((s) => s.parent_id === c.id);
      // The first category (lowest "order" in the admin panel) carries the HOT badge
      const inner = `${ic(menuIcon(c.slug), 24)}<span>${esc(loc(c, 'name'))}${i === 0 ? '<em class="m-menu-badge">HOT</em>' : ''}</span>`;
      if (!subs.length) return `<a class="m-menu-row" href="${esc(href)}" data-nav="${esc(href)}">${inner}</a>`;
      return `
        <details>
          <summary class="m-menu-row">${inner}${chevron}</summary>
          <div class="m-menu-sub">
            ${link(href, t('nav_all'))}
            ${subs.map((s) => link(`${href}&subcategory=${encodeURIComponent(s.slug)}`, loc(s, 'name'))).join('')}
          </div>
        </details>`;
    }).join('');

    menu.innerHTML = `
      <div class="m-menu-head">
        <strong>SIDJONG</strong>
        <button type="button" class="round-btn" data-menu-close aria-label="${tr('Fermer', 'Cerrar', 'Close')}">${ic('close', 18)}</button>
      </div>
      <button type="button" class="m-menu-row m-menu-country" data-country-open aria-haspopup="dialog">
        <span>${flagImg(state.country)}<span>${esc(t('country_label'))}</span></span>
        <strong>${esc(countryLabel(state.country))} ${ic('chevronDown', 16, 2)}</strong>
      </button>
      <nav>${categories}</nav>
      <details class="m-menu-news">
        <summary class="m-menu-row"><span>${esc(t('nav_new'))}<em class="m-menu-badge">NEW</em></span>${chevron}</summary>
        <div class="m-menu-sub">
          ${link('/shop?filter=new', t('nav_all'))}
          ${link('/shop?filter=offer', t('nav_offers'))}
        </div>
      </details>
      <h4 class="m-menu-title">${esc(t('footer_contact'))}</h4>
      ${phone ? `<a class="m-menu-phone" href="tel:${esc(phone.replace(/[^\d+]/g, ''))}">${ic('phone', 22)}${esc(phone)}</a>` : ''}
      <p class="m-menu-hours">${esc(settingLoc('hours'))}</p>
      <nav class="m-menu-sub">${link('/contact', t('nav_contact'))}</nav>
      ${socialLinks() ? `<div class="m-menu-social">${socialLinks()}</div>` : ''}
      <h4 class="m-menu-title">${esc(t('payment_section'))} · ${esc(countryLabel(state.country))}</h4>
      <div class="m-menu-pay">
        ${methodsForCountry().map((m) => methodBadgeOnDark(m)).join('')}
      </div>
      <div class="m-menu-foot">
        <div class="m-menu-lang">
          ${['fr', 'es', 'en'].map((l) => `<button type="button" data-menu-lang="${l}" class="${state.lang === l ? 'active' : ''}">${l.toUpperCase()}</button>`).join('')}
        </div>
        <a href="/admin">${esc(t('footer_admin'))}</a>
      </div>
      <a class="m-menu-wa" href="${esc(waLink())}" target="_blank" rel="noopener" aria-label="WhatsApp">${ic('whatsapp', 28)}</a>`;
    bindNavLinks(menu);
    menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMobileMenu(false)));
    menu.querySelector('[data-menu-close]').addEventListener('click', () => setMobileMenu(false));
    menu.querySelector('[data-country-open]')?.addEventListener('click', () => {
      setMobileMenu(false);
      openCountryPicker();
    });
    menu.querySelectorAll('[data-menu-lang]').forEach((b) =>
      b.addEventListener('click', () => document.querySelector(`.lang-btn[data-lang="${b.dataset.menuLang}"]`)?.click()));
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

  // ─── Product Card ─────────────────────────────────────────────
  function productCardHTML(p) {
    const disc = discountPercent(p.price_xof, p.compare_price_xof);
    const href = `/product/${encodeURIComponent(p.slug)}`;
    let badge = '';
    if (p.stock <= 0) badge = `<span class="badge badge-out">${esc(t('badge_out'))}</span>`;
    else if (disc > 0) badge = `<span class="badge badge-sale">-${disc}%</span>`;
    else if (p.is_new) badge = `<span class="badge badge-new">${esc(t('badge_new'))}</span>`;

    return `
      <article class="product-card">
        <a href="${href}" data-nav="${href}" class="product-media">
          <span class="product-badges">${badge}</span>
          <img src="${esc(safeImg(p.image_url))}" alt="${esc(loc(p, 'name'))}" loading="lazy" />
        </a>
        <div class="product-body">
          <div class="product-cat">${esc(loc(p, 'category_name') || 'SIDJONG')}</div>
          <a href="${href}" data-nav="${href}" class="product-title">${esc(loc(p, 'name'))}</a>
          ${p.stock > 0 && p.stock <= 5 ? `<div class="product-low">${esc(t('badge_low'))}</div>` : ''}
          <div class="product-footer-row">
            <div>
              <span class="product-price">${esc(formatFCFA(p.price_xof))}</span>
              ${p.compare_price_xof && p.compare_price_xof > p.price_xof ? `<span class="product-compare">${esc(formatFCFA(p.compare_price_xof))}</span>` : ''}
            </div>
            <button type="button" class="btn-card-buy" data-add-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''} aria-label="${esc(t('add_to_cart'))} — ${esc(loc(p, 'name'))}">
              ${ic('plus', 16, 2.2)}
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

  const PAY_LOGOS = { wave: ['pay-wave.png', 'Wave'], om: ['pay-om.png', 'Orange Money'], cod: ['pay-cod.png', ''] };
  const PAY_LOGOS_ON_DARK = { wave: 'pay-wave-dark.png', om: 'pay-om-dark.png' };
  const payLogo = (k) => (PAY_LOGOS[k] ? `<img class="pay-logo pay-logo-${k}" src="/assets/${PAY_LOGOS[k][0]}" alt="${PAY_LOGOS[k][1]}" />` : '');
  const payLogoFor = (code) => payLogo(BUILTIN_PAY_KEYS[code] || '');
  const payLogoForOnDark = (code) => {
    const k = BUILTIN_PAY_KEYS[code] || '';
    return PAY_LOGOS_ON_DARK[k]
      ? `<img class="pay-logo pay-logo-${k}" src="/assets/${PAY_LOGOS_ON_DARK[k]}" alt="${PAY_LOGOS[k][1]}" />`
      : payLogo(k);
  };
  const methodBadge = (m) => payLogoFor(m.code) || `<span class="pay-mono" aria-hidden="true">${esc(initialLetters(methodLabel(m)) || '•')}</span>`;
  const methodBadgeOnDark = (m) => payLogoForOnDark(m.code) || methodBadge(m);
  const payStrip = () => {
    const methods = methodsForCountry().slice(0, 5);
    if (!methods.length) return '';
    return `<div class="pay-strip">${methods.map((m) => payLogoFor(m.code) || `<span class="pay-chip-lite">${esc(methodLabel(m))}</span>`).join('')}</div>`;
  };

  function homePaymentRow(m) {
    const builtinKey = BUILTIN_PAY_KEYS[m.code];
    const details = methodDetails(m);
    const sub = details
      ? fillTokens(details, { total: '', ref: '', method: methodLabel(m) })
      : builtinKey
      ? t(`pay_desc_${builtinKey}`)
      : '';
    return `<div class="row-item"><div><strong>${esc(methodLabel(m))}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</div>${payLogoFor(m.code)}</div>`;
  }

  // Progress line and round arrows under a product row, in place of the scrollbar
  function addRowControls(row) {
    const nav = document.createElement('div');
    nav.className = 'row-controls';
    nav.innerHTML = `
      <span class="row-track"><i></i></span>
      <button type="button" aria-label="${tr('Précédent', 'Anterior', 'Previous')}">${ic('arrowLeft', 20)}</button>
      <button type="button" aria-label="${tr('Suivant', 'Siguiente', 'Next')}">${ic('arrowRight', 20)}</button>`;
    row.after(nav);
    const fill = nav.querySelector('i');
    const [prev, next] = nav.querySelectorAll('button');
    const update = () => {
      const max = row.scrollWidth - row.clientWidth;
      nav.hidden = max <= 1;
      if (nav.hidden) return;
      fill.style.width = `${Math.min(100, ((row.scrollLeft + row.clientWidth) / row.scrollWidth) * 100)}%`;
      prev.disabled = row.scrollLeft <= 1;
      next.disabled = row.scrollLeft >= max - 1;
    };
    const move = (dir) => row.scrollBy({ left: dir * row.clientWidth, behavior: 'smooth' });
    prev.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    row.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(row);
    update();
  }

  // ─── VIEW: Home ───────────────────────────────────────────────
  let heroTimer = null;

  async function renderHome() {
    const root = document.getElementById('app-root');
    const res = await fetch('/api/products');
    const data = await res.json();
    state.allProducts = data.products || [];
    const all = state.allProducts;
    const prodMap = new Map(all.map((p) => [p.id, p]));
    // Featured categories go first on the home page
    const parents = state.categories.filter((c) => !c.parent_id).sort((x, y) => (y.is_featured || 0) - (x.is_featured || 0));
    const collections = (state.collections || []).map((c) => ({ ...c, list: all.filter((p) => c.product_ids.includes(p.id)) }));
    const collHref = (c) => `/shop?collection=${encodeURIComponent(c.slug)}`;

    const isOffer = (p) => p.is_offer || (p.compare_price_xof && p.compare_price_xof > p.price_xof);
    const featured = all.filter((p) => p.is_featured);
    const fresh = all.filter((p) => p.is_new);
    const offers = all.filter(isOffer);
    const slides = (featured.length ? featured : all).slice(0, 3);
    const catHref = (c) => `/shop?category=${encodeURIComponent(c.slug)}`;
    const productHref = (p) => `/product/${encodeURIComponent(p.slug)}`;
    const arrow = ic('arrowRight', 16, 1.8);

    const row = (title, list, href) =>
      list.length
        ? `<section class="block">
            <div class="block-head">
              <h2>${esc(title)}</h2>
              <a href="${href}" data-nav="${href}">${esc(t('see_more'))} ${arrow}</a>
            </div>
            <div class="product-row">${list.slice(0, 10).map(productCardHTML).join('')}</div>
          </section>`
        : '';

    const promo = (title, sub, href, img) => `
      <a href="${href}" data-nav="${href}" class="promo-card">
        <div><h3>${esc(title)}</h3><p>${esc(sub)}</p><span class="promo-more">${esc(t('see_more'))} ${arrow}</span></div>
        ${img ? `<img src="${esc(img)}" alt="" loading="lazy" />` : ''}
      </a>`;

    const shortcut = (href, img, title, sub) => `
      <a href="${href}" data-nav="${href}" class="shortcut">
        <span class="shortcut-img">${img}</span>
        <span><strong>${esc(title)}</strong><small>${esc(sub)}</small></span>
      </a>`;
    const thumb = (src) => `<img src="${esc(safeImg(src))}" alt="" loading="lazy" />`;

    const banner = (kicker, title, sub, href, cta, img, cls = '') => `
      <section class="block banner ${cls}">
        <div class="banner-copy">
          <span class="kicker">${esc(kicker)}</span>
          <h2>${esc(title)}</h2>
          <p>${esc(sub)}</p>
          <a href="${esc(href)}" ${href.startsWith('/') ? `data-nav="${esc(href)}"` : 'target="_blank" rel="noopener"'} class="btn btn-outline btn-sm">${esc(cta)}</a>
        </div>
        <img src="${img}" alt="" loading="lazy" />
      </section>`;

    const homeZones = zonesForCountry();
    const homeMethods = methodsForCountry();
    const freeFrom = homeZones.map((z) => z.free_above_xof).filter(Boolean);
    const homePayLine = homeMethods.map(methodLabel).join(' · ');

    const deliveryBanner = banner(t('kicker_delivery'), t('title_delivery'),
      freeFrom.length ? `${t('free_from')} ${formatFCFA(Math.min(...freeFrom))}${homePayLine ? ` · ${homePayLine}` : ''}` : (homePayLine || t('trust_1_s')),
      '/shop', t('view_shop'), '/images/delivery-rider.png', 'delivery');

    // Phone home screen (shown under 720px, the desktop one is hidden there)
    const maxDisc = Math.max(0, ...offers.map((p) => discountPercent(p.price_xof, p.compare_price_xof) || 0));
    const bannerProd = offers[0] || all[0];
    const catIcon = (c) => (/mobile|phone/.test(c.slug) ? 'smartphone' : /maison|cuisine/.test(c.slug) ? 'cookingPot' : /^auto|voiture/.test(c.slug) ? 'catCar' : /homme|femme|mode/.test(c.slug) ? 'user' : /educ|papet|ecole/.test(c.slug) ? 'catEducation' : /sport|fitness|plein/.test(c.slug) ? 'catSports' : 'box');
    const tile = (href, icon, label) => `<a href="${href}" data-nav="${href}" class="m-tile">${ic(icon, 34)}<span>${esc(label)}</span></a>`;
    const mGrid = (title, list, href) =>
      list.length
        ? `<section><div class="m-head"><h2>${esc(title)}</h2><a href="${href}" data-nav="${href}">${tr('Voir tout', 'Ver todo', 'View all')}</a></div>
           <div class="m-grid">${list.slice(0, 4).map(productCardHTML).join('')}</div></section>`
        : '';
    const mobileHome = `
      <div class="m-home">
        ${bannerProd ? `<a href="/shop?filter=offer" data-nav="/shop?filter=offer" class="m-banner">
          <div><strong>${maxDisc ? `${tr('Jusqu’à', 'Hasta', 'Up to')}<br>-${maxDisc}%` : esc(t('nav_offers'))}</strong>
          <span>${esc(t('view_shop'))}</span></div>
          <img src="${esc(safeImg(bannerProd.image_url))}" alt="" />
        </a>` : ''}
        <nav class="m-tiles">
          ${tile('/shop?filter=offer', 'percent', t('nav_offers'))}
          ${parents.map((c) => tile(catHref(c), catIcon(c), loc(c, 'name'))).join('')}
        </nav>
        <section><div class="m-head"><h2>${esc(settingLoc('tagline'))}</h2></div>
          <div class="cat-grid">${parents.map((c) => `<a href="${catHref(c)}" data-nav="${catHref(c)}" class="cat-card${c.is_featured ? ' featured' : ''}"><img src="${esc(safeImg(c.image_url))}" alt="" loading="lazy" /><span>${esc(loc(c, 'name'))}</span></a>`).join('')}</div>
        </section>
        ${collections.map((c) => mGrid(loc(c, 'name'), c.list, collHref(c))).join('')}
        ${mGrid(t('nav_new'), fresh.length ? fresh : all, '/shop?filter=new')}
        ${deliveryBanner}
        ${mGrid(t('nav_offers'), offers, '/shop?filter=offer')}
        ${mGrid(t('title_featured'), featured, '/shop')}
      </div>`;

    root.innerHTML = `
      ${mobileHome}
      <div class="container home">
        <section class="block hero" aria-roledescription="carousel">
          ${slides.map((p, i) => `
            <div class="hero-slide ${i === 0 ? 'active' : ''}">
              <div class="hero-copy">
                <span class="kicker">${esc(settingLoc('hero_badge'))}</span>
                <h1>${esc(i === 0 ? settingLoc('hero_title') : loc(p, 'name'))}</h1>
                <p>${esc(i === 0 ? settingLoc('hero_subtitle') : loc(p, 'description'))}</p>
                <a href="${i === 0 ? '/shop' : productHref(p)}" data-nav="${i === 0 ? '/shop' : productHref(p)}" class="btn btn-outline btn-sm">${esc(i === 0 ? settingLoc('hero_cta') : t('see_more'))}</a>
              </div>
              <a href="${productHref(p)}" data-nav="${productHref(p)}" class="hero-visual">
                <img src="${esc(safeImg(p.image_url))}" alt="${esc(loc(p, 'name'))}" />
                ${discountPercent(p.price_xof, p.compare_price_xof) ? `<span class="hero-discount">-${discountPercent(p.price_xof, p.compare_price_xof)}%</span>` : ''}
                <span class="hero-card">
                  <small>${esc(loc(p, 'category_name'))}</small>
                  <strong>${esc(loc(p, 'name'))}</strong>
                  <b>${esc(formatFCFA(p.price_xof))}</b>
                </span>
              </a>
            </div>`).join('')}
          <div class="hero-dots">
            ${slides.map((_, i) => `<button type="button" class="${i === 0 ? 'active' : ''}" data-slide="${i}" aria-label="${i + 1}"></button>`).join('')}
          </div>
        </section>

        <nav class="block shortcuts">
          ${shortcut('/shop?filter=offer', ic('tag', 22, 1.6), t('nav_offers'), t('short_offers'))}
          ${parents.slice(0, 3).map((c) => shortcut(catHref(c), thumb(c.image_url), loc(c, 'name'), `${Number(c.product_count || 0)} ${t('results_count')}`)).join('')}
        </nav>

        <section class="block">
          <div class="block-head">
            <h2>${esc(t('title_cats'))}</h2>
            <a href="/shop" data-nav="/shop">${esc(t('view_shop'))} ${arrow}</a>
          </div>
          <div class="cat-grid">
            ${parents.map((c) => `
              <a href="${catHref(c)}" data-nav="${catHref(c)}" class="cat-card${c.is_featured ? ' featured' : ''}">
                <img src="${esc(safeImg(c.image_url))}" alt="" loading="lazy" />
                <span>${esc(loc(c, 'name'))}</span>
              </a>`).join('')}
          </div>
        </section>

        ${collections.map((c) => row(loc(c, 'name'), c.list, collHref(c))).join('')}

        <section class="block promo-pair">
          ${promo(t('nav_new'), t('promo_new_sub'), '/shop?filter=new', fresh[0]?.image_url)}
          ${promo(t('nav_offers'), t('promo_offers_sub'), '/shop?filter=offer', (offers.find((p) => p.image_url !== fresh[0]?.image_url && p.image_url.includes('cable')) || offers[offers.length - 1])?.image_url)}
        </section>

        ${deliveryBanner}

        ${row(t('title_featured'), featured, '/shop')}
        ${row(t('nav_new'), fresh, '/shop?filter=new')}

        <section class="block promo-pair tall">
          ${parents.slice(0, 2).map((c) => promo(loc(c, 'name'), loc(c, 'description'), catHref(c), c.image_url)).join('')}
        </section>

        ${row(t('nav_offers'), offers, '/shop?filter=offer')}

        ${banner(t('footer_contact'), t('touch_title'), t('touch_sub'), waLink(), 'WhatsApp', '/images/cat-mobile.png')}

        <section class="block info-columns">
          <div>
            <h2>${esc(t('delivery_section'))}</h2>
            <button type="button" class="country-inline" data-country-open aria-haspopup="dialog" aria-label="${esc(t('country_pick'))}">
              ${flagImg(state.country)}<span>${esc(countryLabel(state.country))}</span>${ic('chevronDown', 13, 2)}
            </button>
            <div class="row-list">
              ${homeZones.length
                ? homeZones.map((z) => `
                <div class="row-item">
                  <div><strong>${esc(loc(z, 'name'))}</strong><small>${esc(z.areas)}</small>
                  <small>${esc(loc(z, 'estimated_time'))}${z.free_above_xof ? ` · ${esc(t('free_from'))} ${esc(formatFCFA(z.free_above_xof))}` : ''}</small></div>
                  <span class="row-price">${esc(formatFCFA(z.fee_xof))}</span>
                </div>`).join('')
                : `<div class="row-item"><div><strong>${esc(t('no_zones_title'))}</strong><small>${esc(fillTokens(t('no_zones_sub'), { country: countryLabel(state.country) }))}</small></div></div>`}
            </div>
          </div>
          <div>
            <h2>${esc(t('payment_section'))}</h2>
            <div class="row-list">
              ${homeMethods.length
                ? homeMethods.map(homePaymentRow).join('')
                : `<div class="row-item"><div><strong>${esc(t('no_methods_country'))}</strong><small>${esc(t('no_methods_sub'))}</small></div></div>`}
            </div>
          </div>
        </section>
      </div>
    `;

    bindProductCards(root, prodMap);
    root.querySelectorAll('.product-row').forEach(addRowControls);
    root.querySelectorAll('[data-country-open]').forEach((b) => b.addEventListener('click', openCountryPicker));

    let current = 0;
    const show = (n) => {
      current = n;
      root.querySelectorAll('.hero-slide').forEach((el, i) => el.classList.toggle('active', i === n));
      root.querySelectorAll('[data-slide]').forEach((el, i) => el.classList.toggle('active', i === n));
    };
    const hero = root.querySelector('.hero');
    root.querySelectorAll('[data-slide]').forEach((b) => b.addEventListener('click', () => show(Number(b.dataset.slide))));
    clearInterval(heroTimer);
    if (slides.length > 1 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      heroTimer = setInterval(() => {
        if (!hero.isConnected) return clearInterval(heroTimer);
        if (!hero.matches(':hover, :focus-within')) show((current + 1) % slides.length);
      }, 6000);
    }
  }

  // ─── VIEW: Shop ───────────────────────────────────────────────
  async function renderShop() {
    const root = document.getElementById('app-root');
    const params = new URLSearchParams(window.location.search);
    const activeCat = params.get('category') || '';
    const activeSub = params.get('subcategory') || '';
    const activeColl = params.get('collection') || '';
    const activeFilter = params.get('filter') || '';
    const activeQ = params.get('q') || '';
    const activeSort = params.get('sort') || 'featured';
    const minPrice = params.get('minPrice') || '';
    const maxPrice = params.get('maxPrice') || '';

    const apiParams = new URLSearchParams();
    if (activeCat) apiParams.set('category', activeCat);
    if (activeSub) apiParams.set('subcategory', activeSub);
    if (activeColl) apiParams.set('collection', activeColl);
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
      if (key === 'category') { next.delete('subcategory'); next.delete('collection'); }
      navigate(`/shop${next.toString() ? '?' + next.toString() : ''}`);
    };

    root.innerHTML = `
      <section class="page-hero-mini">
        <div class="container">
          <h1 class="display">${esc(loc((state.collections || []).find((c) => c.slug === activeColl) || currentCatObj, 'name') || t('shop_title'))}</h1>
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
              <h4>${esc(t('filter_price').replace('FCFA', activeCurrency() === 'XOF' ? 'FCFA' : activeCurrency()))}</h4>
              <form id="price-filter-form">
                <div class="price-inputs">
                  <input type="number" id="min-price-input" placeholder="Min" value="${esc(minPrice ? Math.round(convertFromXof(minPrice) * 100) / 100 : '')}" min="0" step="any" />
                  <input type="number" id="max-price-input" placeholder="Max" value="${esc(maxPrice ? Math.round(convertFromXof(maxPrice) * 100) / 100 : '')}" min="0" step="any" />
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
      if (min) next.set('minPrice', String(Math.max(0, Math.round(convertToXof(min))))); else next.delete('minPrice');
      if (max) next.set('maxPrice', String(Math.max(0, Math.round(convertToXof(max))))); else next.delete('maxPrice');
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

    const waMsg = tr(`Bonjour SIDJONG, je souhaite commander : ${loc(p, 'name')} (${formatFCFA(p.price_xof)}). Est-il disponible ?`, `Hola SIDJONG, quiero pedir: ${loc(p, 'name')} (${formatFCFA(p.price_xof)}). ¿Está disponible?`, `Hello SIDJONG, I would like to order: ${loc(p, 'name')} (${formatFCFA(p.price_xof)}). Is it available?`);

    const stockLabel = p.stock > 5 ? t('badge_instock') : p.stock > 0 ? t('badge_low') : t('badge_out');
    const pills = [p.is_new ? t('badge_new') : '', disc > 0 ? `-${disc}%` : '', loc(p, 'category_name'), stockLabel].filter(Boolean);
    const mobileProduct = `
      <div class="m-product">
        <div class="m-product-bar">
          <button type="button" class="round-btn" id="m-back" aria-label="${tr('Retour', 'Volver', 'Back')}">${ic('arrowLeft', 20)}</button>
          <span>${esc(loc(p, 'name'))}</span>
          <button type="button" class="round-btn" id="m-bag" aria-label="${esc(t('nav_cart'))}">${ic('bag', 20)}</button>
        </div>
        <div class="m-slides ${gallery.length === 1 ? 'single' : ''}">
          ${gallery.map((img) => `<img src="${esc(safeImg(img))}" alt="${esc(loc(p, 'name'))}" />`).join('')}
        </div>
        <div class="m-info">
          <div class="m-price">${esc(formatFCFA(p.price_xof))}${p.compare_price_xof > p.price_xof ? ` <s>${esc(formatFCFA(p.compare_price_xof))}</s>` : ''}</div>
          <h1>${esc(loc(p, 'name'))}</h1>
          <div class="m-pills">${pills.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
          <details open>
            <summary>${tr('Détail', 'Detalle', 'Details')} ${ic('chevronDown', 16)}</summary>
            <p>${esc(loc(p, 'description'))}</p>
            ${Array.isArray(loc(p, 'specs')) && loc(p, 'specs').length ? `<ul>${loc(p, 'specs').map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
          </details>
        </div>
        <div class="m-buy">
          <button type="button" id="m-add" ${p.stock <= 0 ? 'disabled' : ''}>${ic('bag', 20)} ${esc(p.stock <= 0 ? t('badge_out') : t('add_to_cart'))}</button>
          <a href="${esc(waLink(waMsg))}" target="_blank" rel="noopener" aria-label="${esc(t('order_whatsapp'))}">${ic('whatsapp', 24)}</a>
        </div>
      </div>`;

    root.innerHTML = `
      ${mobileProduct}
      <div class="container product-page">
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

            ${Array.isArray(loc(p, 'specs')) && loc(p, 'specs').length
              ? `<ul class="detail-specs">${loc(p, 'specs').map((s) => `<li>${ic('check', 15, 2.2)}<span>${esc(s)}</span></li>`).join('')}</ul>`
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
              <div>${ic('smartphone', 16, 1.8)}<span>${esc(methodsForCountry().map(methodLabel).join(' · ') || t('payment_section'))} · ${esc(currencyChipLabel())}</span></div>
              ${payStrip()}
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

    document.getElementById('m-back').addEventListener('click', () => (history.length > 1 ? history.back() : navigate('/shop')));
    document.getElementById('m-bag').addEventListener('click', openCartDrawer);
    document.getElementById('m-add').addEventListener('click', () => addToCart(p, 1, true));

    let qty = 1;
    const qtyInput = document.getElementById('detail-qty-input');
    document.getElementById('detail-qty-dec')?.addEventListener('click', () => {
      qty = Math.max(1, qty - 1);
      qtyInput.value = String(qty);
    });
    document.getElementById('detail-qty-inc')?.addEventListener('click', () => {
      qty = Math.min(Math.max(1, Math.min(p.stock, MAX_QTY_PER_PRODUCT)), qty + 1);
      qtyInput.value = String(qty);
    });
    document.getElementById('detail-add-btn')?.addEventListener('click', () => addToCart(p, qty, true));
  }

  // ─── VIEW: Cart ───────────────────────────────────────────────
  function renderCartPage() {
    const root = document.getElementById('app-root');
    if (!state.cart.length) {
      root.innerHTML = `
        <div class="container">
          <h1 class="page-title">${esc(t('cart_title'))}</h1>
          <div class="panel empty-state" style="margin-bottom:80px;">
            <div class="empty-icon-wrap">${ic('bag', 24, 1.6)}</div>
            <h2>${esc(t('cart_empty'))}</h2>
            <p class="muted">${esc(t('cart_empty_sub'))}</p>
            <a href="/shop" data-nav="/shop" class="btn btn-navy">${esc(t('view_shop'))}</a>
          </div>
        </div>`;
      bindNavLinks(root);
      return;
    }
    root.innerHTML = `
      <div class="container" style="padding-bottom:80px;">
        <h1 class="page-title">${esc(t('cart_title'))}</h1>
        <div class="cart-layout">
          <div>
            <div class="panel">
              <div class="cart-row cart-head"><span>${esc(t('col_product'))}</span><span>${esc(t('col_qty'))}</span><span>${esc(t('col_total'))}</span><span>${esc(t('col_action'))}</span></div>
              ${state.cart.map((it) => `
                <div class="cart-row">
                  <div class="cart-product">
                    <img src="${esc(safeImg(it.image_url))}" alt="" />
                    <div><strong>${esc(loc(it, 'name'))}</strong><small>${esc(formatFCFA(it.price_xof))}</small></div>
                  </div>
                  <div><div class="qty-control">
                    <button type="button" data-co-inc="${it.product_id}" aria-label="Plus">${ic('plus', 13, 2)}</button>
                    <input type="text" readonly value="${it.qty}" aria-label="${esc(t('col_qty'))}" />
                    <button type="button" data-co-dec="${it.product_id}" aria-label="Minus">${ic('minus', 13, 2)}</button>
                  </div></div>
                  <div class="cart-total">${esc(formatFCFA(it.price_xof * it.qty))}</div>
                  <button type="button" class="trash-btn" data-co-rm="${it.product_id}" aria-label="${esc(t('col_action'))}">${ic('trash', 17, 1.9)}</button>
                </div>`).join('')}
            </div>
            <div class="cart-actions"><a href="/shop" data-nav="/shop" class="btn btn-primary">${esc(t('continue_shop'))}</a></div>
          </div>
          <aside class="panel summary-card">
            <h2>${esc(t('order_summary'))}</h2>
            <div class="summary-row"><span>${esc(t('delivery_fee'))}</span><strong>${esc(t('delivery_later'))}</strong></div>
            <div class="summary-row summary-total"><span>${esc(t('subtotal'))}</span><span>${esc(formatFCFA(cartSubtotal()))}</span></div>
            <a href="/checkout" data-nav="/checkout" class="btn btn-primary btn-block" style="margin-top:18px;">${esc(t('checkout_btn'))}</a>
            ${payStrip()}
          </aside>
        </div>
      </div>`;
    bindNavLinks(root);
    root.querySelectorAll('[data-co-dec]').forEach((b) => b.addEventListener('click', () => updateCartQty(Number(b.dataset.coDec), -1)));
    root.querySelectorAll('[data-co-inc]').forEach((b) => b.addEventListener('click', () => updateCartQty(Number(b.dataset.coInc), 1)));
    root.querySelectorAll('[data-co-rm]').forEach((b) => b.addEventListener('click', () => removeFromCart(Number(b.dataset.coRm))));
  }

  function bindCopy(root) {
    root.querySelectorAll('[data-copy]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        btn.textContent = t('copied');
      } catch {
        // No clipboard (plain http): select the value so it can be copied by hand
        window.getSelection().selectAllChildren(btn.parentElement.querySelector('strong'));
      }
    }));
  }

  // ─── VIEW: Checkout ───────────────────────────────────────────
  function renderCheckout() {
    const root = document.getElementById('app-root');

    if (state.lastOrder && !state.cart.length) {
      const { order } = state.lastOrder;
      const info = state.lastOrder.payment_info || {};
      const pay = order.payment_method;
      const builtinKey = BUILTIN_PAY_KEYS[pay] || '';
      const total = formatFCFA(order.total_xof);
      const methodName = info.name || order.payment_method_name || (builtinKey ? t(`pay_title_${builtinKey}`) : pay);
      const details = String(info.details || '').trim();
      const account = pay === 'wave' ? info.wave_number : pay === 'orange_money' ? info.orange_money_number : '';
      const waSummary =
        `Bonjour SIDJONG, je confirme ma commande ${order.order_number}\n` +
        `Client : ${order.customer_name} (${order.customer_phone})\n` +
        `Zone : ${order.zone_name} - ${order.address}\n` +
        `Paiement : ${methodName}\n` +
        `Total : ${total}`;

      const hint = details
        ? fillTokens(details, { total, ref: order.order_number, method: methodName })
        : builtinKey
        ? fillTokens(t(`ok_pay_${builtinKey}`), {
            total,
            number: account || '',
            name: info.wave_name || 'SIDJONG',
            code: info.orange_money_code || '#144*391#',
            ref: order.order_number,
            zone: order.zone_name,
          })
        : fillTokens(t('ok_pay_custom_plain'), { method: methodName, total, ref: order.order_number, zone: order.zone_name });
      const row = (icon, label, value, copy) => `
        <div class="ok-field">
          <span class="ok-chip${icon.startsWith('<img') ? ' logo' : ''}">${icon}</span>
          <span class="ok-text"><small>${esc(label)}</small><strong>${esc(value)}</strong></span>
          ${copy ? `<button type="button" class="ok-copy" data-copy="${esc(value)}">${esc(t('copy'))}</button>` : ''}
        </div>`;

      document.body.dataset.view = 'success';
      root.innerHTML = `
        <div class="ok-screen">
          <div class="ok-card order-success">
            <div class="ok-top">
              <span class="ok-brand">SIDJONG</span>
              <button type="button" class="ok-link" id="back-home-after-order">${esc(t('continue_shop'))}</button>
            </div>
            <h1>${esc(t('order_ok_title'))}</h1>
            ${row(ic('receipt', 22), t('order_num_label'), order.order_number, true)}
            ${account
              ? row(payLogoFor(pay), methodName, account, true)
              : payLogoFor(pay)
              ? row(payLogoFor(pay), methodName, total, false)
              : row(ic('creditCard', 22), t('payment_section'), methodName, false)}
            <p class="ok-note">${esc(hint)}</p>
            <div class="ok-items">
              ${(order.items || []).map((i) => `<div class="summary-row"><span>${i.qty}× ${esc(i.name)}</span><strong>${esc(formatFCFA(i.price_xof * i.qty))}</strong></div>`).join('')}
              <div class="summary-row"><span>${esc(t('delivery_fee'))} (${esc(order.zone_name)})</span><span>${order.delivery_fee_xof === 0 ? esc(t('free')) : esc(formatFCFA(order.delivery_fee_xof))}</span></div>
              <div class="summary-row summary-total"><span>${esc(t('total'))}</span><span>${esc(total)}</span></div>
            </div>
            <div class="ok-bottom">
              <p>${esc(t('send_wa_confirm'))}</p>
              <a href="${esc(waLink(waSummary))}" target="_blank" rel="noopener" class="ok-go" aria-label="${esc(t('send_wa_confirm'))}">${ic('chevronRight', 24)}</a>
            </div>
            <p class="ok-sign">${esc(t('ok_thanks'))}</p>
          </div>
        </div>
      `;
      bindCopy(root);
      document.getElementById('back-home-after-order')?.addEventListener('click', () => {
        state.lastOrder = null;
        navigate('/shop');
      });
      return;
    }

    if (!state.cart.length) {
      renderCartPage();
      return;
    }

    const country = state.country;
    const countryMeta = countryInfo(country);
    const zones = zonesForCountry(country);
    const methods = methodsForCountry(country);
    const canOrder = zones.length > 0 && methods.length > 0;
    const defaultZone = zones[0] || { id: 0, fee_xof: 0, free_above_xof: null };
    root.innerHTML = `
      <div class="checkout-page">
        <div class="container">
          <h1 class="display">${esc(t('checkout_word'))}</h1>
          <form id="checkout-form" class="checkout-grid">
            <div>
              <section class="co-section">
                <h2>${esc(t('info_section'))}</h2>
                <div class="form-grid">
                  <div class="field full">
                    <label>${esc(t('country_label'))}</label>
                    <button type="button" class="country-field" data-country-open aria-haspopup="dialog">
                      ${flagImg(country)}
                      <span class="country-field-name">${esc(countryLabel(country))}</span>
                      <span class="country-field-change">${esc(t('country_change'))}</span>
                    </button>
                  </div>
                  <div class="field"><label for="co-name">${esc(t('field_name'))}</label><input id="co-name" required autocomplete="name" /></div>
                  <div class="field"><label for="co-phone">${esc(t('field_phone'))}</label><input id="co-phone" type="tel" required autocomplete="tel" placeholder="+${esc(countryMeta?.dial || '221')}" /></div>
                  <div class="field full"><label for="co-address">${esc(t('field_address'))}</label><input id="co-address" required autocomplete="street-address" /></div>
                  <div class="field"><label for="co-city">${esc(t('field_city'))}</label><input id="co-city" value="${country === 'SN' ? 'Dakar' : ''}" placeholder="${esc(countryMeta?.capital || '')}" /></div>
                  <div class="field"><label for="co-email">${esc(t('field_email'))}</label><input id="co-email" type="email" autocomplete="email" /></div>
                  <div class="field full"><label for="co-notes">${esc(t('field_notes'))}</label><textarea id="co-notes" rows="1"></textarea></div>
                </div>
              </section>
              <section class="co-section">
                <h2>${esc(t('delivery_section'))}</h2>
                ${zones.length
                  ? `<div class="row-list">
                  ${zones.map((z, n) => `
                    <label class="radio-row">
                      <input type="radio" name="zone" value="${z.id}" ${n === 0 ? 'checked' : ''} />
                      <span class="grow"><strong>${esc(loc(z, 'name'))}</strong><small>${esc(loc(z, 'estimated_time'))}</small></span>
                      <span class="row-price">${esc(formatFCFA(z.fee_xof))}</span>
                    </label>`).join('')}
                </div>`
                  : `<div class="co-empty">
                  <strong>${esc(t('no_zones_title'))}</strong>
                  <p>${esc(fillTokens(t('no_zones_sub'), { country: countryLabel(country) }))}</p>
                  <a class="btn btn-outline btn-sm" href="${esc(countryWaLink(country))}" target="_blank" rel="noopener">${esc(t('contact_whatsapp'))}</a>
                </div>`}
              </section>
              <section class="co-section">
                <h2>${esc(t('payment_section'))}</h2>
                ${methods.length
                  ? `<div class="row-list">
                  ${methods.map((m, n) => `
                    <label class="radio-row">
                      <input type="radio" name="payment_method" value="${esc(m.code)}" ${n === 0 ? 'checked' : ''} />
                      <span class="grow"><strong>${esc(methodLabel(m))}</strong></span>
                      ${methodBadge(m)}
                    </label>`).join('')}
                </div>
                <div class="pay-extra" id="pay-instruction-box"></div>
                <div class="field" id="pay-ref-field">
                  <label for="co-pay-ref">${esc(t('pay_ref_label'))}</label>
                  <input id="co-pay-ref" />
                  <small class="muted">${esc(t('pay_ref_hint'))}</small>
                </div>`
                  : `<div class="co-empty">
                  <strong>${esc(t('no_methods_country'))}</strong>
                  <p>${esc(t('no_methods_sub'))}</p>
                  <a class="btn btn-outline btn-sm" href="${esc(countryWaLink(country))}" target="_blank" rel="noopener">${esc(t('contact_whatsapp'))}</a>
                </div>`}
              </section>
              <div id="checkout-error" class="form-error hide" role="alert"></div>
              <button type="submit" class="btn btn-primary btn-square btn-lg btn-block" id="co-submit-btn" ${canOrder ? '' : 'disabled'}>${esc(t('confirm_order_btn'))}</button>
            </div>
            <aside class="co-bag">
              <h2>${esc(t('bag'))} (${cartCount()})</h2>
              <a href="/cart" data-nav="/cart" class="co-edit">${esc(t('edit_cart'))}</a>
              ${state.cart.map((it) => `
                <div class="co-item">
                  <img src="${esc(safeImg(it.image_url))}" alt="" />
                  <div class="co-item-info"><strong>${esc(loc(it, 'name'))}</strong><small>${esc(t('col_qty'))} : ${it.qty}</small></div>
                  <b>${esc(formatFCFA(it.price_xof * it.qty))}</b>
                </div>`).join('')}
              <div id="co-free-ship-box"></div>
              <div style="margin-top:14px;" id="co-totals-box"></div>
            </aside>
          </form>
        </div>
      </div>
    `;
    bindNavLinks(root);
    root.querySelectorAll('[data-country-open]').forEach((b) => b.addEventListener('click', openCountryPicker));

    const zoneValue = () => zones.find((z) => String(z.id) === (root.querySelector('input[name="zone"]:checked')?.value || ''))?.id ?? '';
    const methodValue = () => root.querySelector('input[name="payment_method"]:checked')?.value || '';
    const payBox = document.getElementById('pay-instruction-box');
    const payRefField = document.getElementById('pay-ref-field');

    function currentTotals() {
      const sub = cartSubtotal();
      const zone = zones.find((z) => String(z.id) === String(zoneValue())) || defaultZone;
      const isFree = Boolean(zone.free_above_xof && sub >= zone.free_above_xof);
      const fee = isFree ? 0 : Number(zone.fee_xof || 0);
      return { sub, zone, isFree, fee, total: sub + fee };
    }

    function updateCheckoutTotals() {
      const { sub, zone, isFree, fee, total } = currentTotals();
      const fsBox = document.getElementById('co-free-ship-box');
      if (zone.free_above_xof) {
        const pct = Math.min(100, Math.round((sub / zone.free_above_xof) * 100));
        const rem = Math.max(0, zone.free_above_xof - sub);
        fsBox.innerHTML = `<div class="free-ship">${isFree ? `<strong>${esc(t('free_ship_reached'))}</strong>` : `${esc(t('free_ship_left'))} <strong>${esc(formatFCFA(rem))}</strong> ${esc(t('free_ship_for'))}`}<div class="free-ship-track"><div class="free-ship-fill" style="width:${pct}%"></div></div></div>`;
      } else fsBox.innerHTML = '';

      document.getElementById('co-totals-box').innerHTML = `
        <div class="summary-row"><span>${esc(t('subtotal'))}</span><strong>${esc(formatFCFA(sub))}</strong></div>
        <div class="summary-row"><span>${esc(t('delivery_fee'))}</span><strong style="color:${isFree ? 'var(--green)' : 'var(--ink)'};">${isFree ? esc(t('free')) : esc(formatFCFA(fee))}</strong></div>
        <div class="summary-row summary-total"><span>${esc(t('total'))}</span><span>${esc(formatFCFA(total))}</span></div>
      `;
    }

    function updatePayInstructions(code) {
      if (!payBox) return;
      const m = methods.find((x) => x.code === code);
      if (!m) {
        payBox.innerHTML = '';
        payRefField?.classList.add('hide');
        return;
      }
      const details = methodDetails(m);
      const total = formatFCFA(currentTotals().total);
      if (details) {
        payBox.innerHTML = `<strong>${esc(methodLabel(m))} :</strong> ${esc(fillTokens(details, { total, ref: t('order_ref_placeholder'), method: methodLabel(m) }))}`;
      } else if (m.code === 'wave') {
        payBox.innerHTML = `<strong>${esc(methodLabel(m))} :</strong> ${esc(state.settings.wave_number)} (${esc(state.settings.wave_name || 'SIDJONG')}).`;
      } else if (m.code === 'orange_money') {
        payBox.innerHTML = `<strong>${esc(methodLabel(m))} :</strong> ${esc(state.settings.orange_money_number)} · ${esc(state.settings.orange_money_code || '#144#')}.`;
      } else if (m.code === 'cod') {
        payBox.innerHTML = `<strong>${esc(methodLabel(m))} :</strong> ${esc(t('pay_desc_cod'))}`;
      } else {
        payBox.innerHTML = esc(fillTokens(t('pay_custom_plain'), { method: methodLabel(m), total }));
      }
      payRefField?.classList.toggle('hide', !(m.requires_ref || m.code === 'wave' || m.code === 'orange_money'));
    }

    updateCheckoutTotals();
    updatePayInstructions(methodValue());
    root.querySelectorAll('input[name="zone"]').forEach((r) =>
      r.addEventListener('change', () => {
        updateCheckoutTotals();
        updatePayInstructions(methodValue());
      })
    );
    root.querySelectorAll('input[name="payment_method"]').forEach((r) => r.addEventListener('change', () => updatePayInstructions(r.value)));

    document.getElementById('checkout-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('checkout-error');
      const submitBtn = document.getElementById('co-submit-btn');
      errBox.classList.add('hide');
      submitBtn.disabled = true;
      try {
        if (!canOrder) throw new Error(t('checkout_unavailable'));
        const res = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            customer_name: document.getElementById('co-name').value.trim(),
            customer_phone: document.getElementById('co-phone').value.trim(),
            customer_email: document.getElementById('co-email').value.trim(),
            zone_id: Number(zoneValue()),
            address: document.getElementById('co-address').value.trim(),
            city: document.getElementById('co-city').value.trim(),
            notes: document.getElementById('co-notes').value.trim(),
            payment_method: methodValue(),
            payment_ref: document.getElementById('co-pay-ref').value.trim(),
            lang: state.lang,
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
    const waNumber = '+' + String(state.settings.whatsapp_number || '221785961479').replace(/\D/g, '')
      .replace(/^221(\d{2})(\d{3})(\d{2})(\d{2})$/, '221 $1 $2 $3 $4');
    root.innerHTML = `
      <section class="page-hero-mini">
        <div class="container"><h1 class="display">${esc(t('contact_title'))}</h1><p>${esc(t('contact_sub'))}</p></div>
      </section>
      <div class="container">
        <div class="contact-grid">
          <div>
            <div class="ok-card wa-card">
              <div class="ok-top">
                <span class="ok-brand">SIDJONG</span>
                <a href="${esc(waLink())}" target="_blank" rel="noopener" class="ok-link">WhatsApp</a>
              </div>
              <h2>${esc(t('wa_card_title'))}</h2>
              <div class="ok-field">
                <span class="ok-chip">${ic('whatsapp', 22)}</span>
                <span class="ok-text"><small>WhatsApp</small><strong>${esc(waNumber)}</strong></span>
                <button type="button" class="ok-copy" data-copy="${esc(waNumber)}">${esc(t('copy'))}</button>
              </div>
              <div class="ok-bottom">
                <p>${esc(t('wa_card_sub'))}</p>
                <a href="${esc(waLink())}" target="_blank" rel="noopener" class="ok-go" aria-label="${esc(t('wa_open_btn'))}">${ic('chevronRight', 24)}</a>
              </div>
              <p class="ok-sign">${esc(settingLoc('hours'))}</p>
            </div>
            <div class="card-panel info-list">
              ${[
                ['phone', tr('Téléphone / WhatsApp', 'Teléfono / WhatsApp', 'Phone / WhatsApp'), state.settings.phone_display || '+221 78 596 14 79'],
                ['mail', 'Email', state.settings.email || 'contact@sidjong.sn'],
                ['mapPin', tr('Adresse', 'Dirección', 'Address'), settingLoc('address')],
                ['clock', tr('Horaires', 'Horario', 'Opening hours'), settingLoc('hours')],
              ].filter(([, , value]) => value).map(([icon, label, value]) => `
                <div class="ok-field">
                  <span class="ok-chip">${ic(icon, 22, 1.8)}</span>
                  <span class="ok-text"><small>${label}</small><strong>${esc(value)}</strong></span>
                </div>`).join('')}
            </div>
          </div>

          <div class="card-panel">
            <h2>${esc(t('msg_form_title'))}</h2>
            <form id="contact-form">
              <div class="form-grid">
                <div class="field"><label for="ct-name">${esc(t('field_name'))}</label><input id="ct-name" required /></div>
                <div class="field"><label for="ct-phone">${tr('Téléphone / WhatsApp', 'Teléfono / WhatsApp', 'Phone / WhatsApp')}</label><input id="ct-phone" placeholder="+221 77 …" /></div>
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

    bindCopy(root);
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
        const data = await res.json().catch(() => ({}));
        box.textContent = res.status === 429 && data.error ? data.error : 'Erreur lors de l’envoi.';
      }
    });
  }

  // ─── Motion ───────────────────────────────────────────────────
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const REVEAL = '.hero,.shortcuts,.block-head,.cat-card,.promo-card,.banner,.info-columns>div,.product-card,' +
    '.display,.shop-sidebar,.shop-toolbar,.detail-grid>*,.cart-layout>*,.co-section,.co-bag,.contact-grid>*,' +
    '.m-banner,.m-tile,.m-head,.m-slides,.m-info';
  let revealer;

  // Blocks fade into place as they come into view. They are never hidden
  // beforehand, so nothing stays invisible if this does not run.
  function reveal() {
    revealer?.disconnect();
    if (calm.matches || !window.IntersectionObserver) return;
    revealer = new IntersectionObserver((entries, observer) => {
      entries.filter((en) => en.isIntersecting).forEach((en, i) => {
        observer.unobserve(en.target);
        en.target.animate(
          [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
          { duration: 450, delay: Math.min(i, 4) * 30, easing: 'ease-out', fill: 'backwards' }
        );
      });
    });
    document.querySelectorAll('#app-root :is(' + REVEAL + ')').forEach((el) => revealer.observe(el));
  }

  // ─── Router & Boot ────────────────────────────────────────────
  async function renderRoute() {
    renderCategoryNav();
    const path = window.location.pathname;
    document.body.dataset.view = path.startsWith('/product/') ? 'product' : path === '/' ? 'home' : 'page';
    document.body.classList.remove('search-open');
    setMobileMenu(false);
    if (path === '/' || path === '/index.html') await renderHome();
    else if (path === '/shop') await renderShop();
    else if (path.startsWith('/product/')) await renderProductDetail(decodeURIComponent(path.slice('/product/'.length)));
    else if (path === '/cart') renderCartPage();
    else if (path === '/checkout') renderCheckout();
    else if (path === '/contact') renderContact();
    else await renderHome();
    reveal();
  }

  async function init() {
    updateCartBadge();
    const res = await fetch('/api/storefront');
    const data = await res.json();
    state.settings = data.settings || {};
    state.categories = data.categories || [];
    state.collections = data.collections || [];
    state.zones = data.delivery_zones || [];
    state.methods = data.payment_methods || [];
    state.rates = data.rates || {};
    const available = storefrontCountries();
    if (!available.some((c) => c.code === state.country)) {
      let active = [];
      try {
        active = JSON.parse(state.settings.countries_json || '[]').filter((c) => c && c.active && available.some((a) => a.code === c.code));
      } catch {
        active = [];
      }
      const zoneCountry = state.zones.find((z) => available.some((a) => a.code === z.country_code))?.country_code;
      state.country = active[0]?.code || zoneCountry || (available.some((c) => c.code === 'SN') ? 'SN' : available[0]?.code) || 'SN';
    }

    applyShellTranslations();
    bindNavLinks(document);
    document.getElementById('country-btn')?.addEventListener('click', openCountryPicker);

    ['desktop', 'mobile'].forEach((prefix) => {
      document.getElementById(`${prefix}-search-form`)?.addEventListener('submit', (e) => {
        e.preventDefault();
        const q = document.getElementById(`${prefix}-search-input`).value.trim();
        navigate(q ? `/shop?q=${encodeURIComponent(q)}` : '/shop');
      });
    });

    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.lang = ['es', 'en'].includes(btn.dataset.lang) ? btn.dataset.lang : 'fr';
        localStorage.setItem(LANG_KEY, state.lang);
        applyShellTranslations();
        renderRoute();
      });
    });

    document.getElementById('open-cart-btn')?.addEventListener('click', openCartDrawer);
    document.getElementById('mobile-cart-nav-btn')?.addEventListener('click', openCartDrawer);
    document.getElementById('close-cart-btn')?.addEventListener('click', closeCartDrawer);
    document.getElementById('drawer-backdrop')?.addEventListener('click', closeCartDrawer);

    const menuBtn = document.getElementById('m-menu-btn');
    const searchBtn = document.getElementById('m-search-btn');
    menuBtn.innerHTML = ic('menu', 22);
    searchBtn.innerHTML = ic('search', 22);
    menuBtn.addEventListener('click', () => setMobileMenu(true));
    // A tap on the dimmed page or the Escape key closes the menu
    document.addEventListener('click', (e) => {
      if (e.isTrusted && document.body.classList.contains('menu-open') && !e.composedPath().some((el) => el.id === 'm-menu' || el.id === 'm-menu-btn')) {
        e.preventDefault();
        e.stopPropagation();
        setMobileMenu(false);
      }
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMobileMenu(false); });
    searchBtn.addEventListener('click', () => {
      const open = document.body.classList.toggle('search-open');
      searchBtn.setAttribute('aria-expanded', String(open));
      if (open) document.getElementById('mobile-search-input').focus();
    });

    window.addEventListener('popstate', renderRoute);
    await renderRoute();
  }

  init();
})();
