'use strict';

// Order emails, sent through Resend's HTTP API so the project keeps `pg` as
// its only dependency: an alert to the shop owner and a receipt to the customer.
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 6000;
const DEFAULT_FROM = 'SIDJONG <onboarding@resend.dev>';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_LABELS = { wave: 'Wave', orange_money: 'Orange Money', cod: 'Pago contra entrega' };
const LANGS = new Set(['fr', 'es', 'en']);

let warnedMissingKey = false;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function formatXof(amount) {
  const n = Number(amount) || 0;
  return `${new Intl.NumberFormat('fr-FR').format(n).replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
}

function formatMoney(amount, lang, currency) {
  const n = Number(amount) || 0;
  const locale = lang === 'en' ? 'en-US' : 'fr-FR';
  return `${new Intl.NumberFormat(locale).format(n).replace(/[\u202f\u00a0]/g, ' ')} ${currency}`;
}

function formatExpiry(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('es-ES', {
    timeZone: 'Africa/Dakar',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatOrderDate(createdAt, lang) {
  const raw = String(createdAt || '').trim();
  if (!raw) return '';
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleDateString(lang === 'en' ? 'en-GB' : lang === 'es' ? 'es-ES' : 'fr-FR', {
    timeZone: 'Africa/Dakar',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function resendApiKey() {
  const key = String(process.env.RESEND_API_KEY || '').trim();
  if (!key && !warnedMissingKey) {
    warnedMissingKey = true;
    console.warn('[SIDJONG email] RESEND_API_KEY is not set: order emails are off.');
  }
  return key;
}

async function sendResendEmail(payload) {
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      console.error(`[SIDJONG email] Resend answered ${response.status}: ${detail}`);
      return { sent: false, reason: 'provider_error' };
    }
    const data = await response.json().catch(() => ({}));
    return { sent: true, id: data.id || null };
  } catch (err) {
    console.error('[SIDJONG email] Could not send email:', err.message);
    return { sent: false, reason: 'network_error' };
  }
}

// ─── Owner alert ────────────────────────────────────────────────

function orderEmailRecipient(settings) {
  return String(settings.order_email || process.env.ORDER_NOTIFICATION_EMAIL || settings.email || '').trim();
}

function buildOrderEmail(order, settings) {
  const storeName = settings.store_name || 'SIDJONG';
  const items = Array.isArray(order.items) ? order.items : [];
  const payment = order.payment_method_name || PAYMENT_LABELS[order.payment_method] || order.payment_method || '';
  const paymentLine = order.payment_ref ? `${payment} · Ref. ${order.payment_ref}` : payment;
  const delivery = [order.address, order.city, order.zone_name].filter(Boolean).join(', ');
  const expires = order.expires_at ? formatExpiry(order.expires_at) : '';

  const subject = `Nuevo pedido ${order.order_number} · ${order.customer_name} · ${formatXof(order.total_xof)}`
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 180);

  const rows = [
    ['Cliente', order.customer_name],
    ['Teléfono', order.customer_phone],
    order.customer_email ? ['Email', order.customer_email] : null,
    ['Entrega', delivery || '—'],
    ['Pago', paymentLine],
    expires ? ['Validar antes de', expires] : null,
    order.notes ? ['Notas', order.notes] : null,
  ].filter(Boolean);

  const itemsText = items
    .map((it) => `${it.qty} × ${it.name} — ${formatXof(Number(it.price_xof) * Number(it.qty))}`)
    .join('\n');

  const text = [
    `${storeName} — Nuevo pedido por validar`,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Productos:',
    itemsText,
    '',
    `Subtotal: ${formatXof(order.subtotal_xof)}`,
    `Envío: ${formatXof(order.delivery_fee_xof)}`,
    `Total: ${formatXof(order.total_xof)}`,
    '',
    'Entra al panel de administración para validar el pedido.',
  ].join('\n');

  const rowsHtml = rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:8px 16px 8px 0;color:#56635f;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
          <td style="padding:8px 0;color:#16201f;font-size:14px;line-height:1.5">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  const itemsHtml = items
    .map(
      (it) => `
        <tr>
          <td style="padding:6px 16px 6px 0;color:#16201f;font-size:14px">${escapeHtml(it.qty)} × ${escapeHtml(it.name)}</td>
          <td style="padding:6px 0;color:#16201f;font-size:14px;text-align:right;white-space:nowrap">${escapeHtml(formatXof(Number(it.price_xof) * Number(it.qty)))}</td>
        </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="es">
  <body style="margin:0;padding:24px 12px;background:#eef1ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden">
      <tr>
        <td style="padding:22px 24px;background:#12393a;color:#ffffff">
          <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;opacity:.75">${escapeHtml(storeName)}</div>
          <div style="margin-top:6px;font-size:21px;font-weight:600">Nuevo pedido por validar</div>
          <div style="margin-top:4px;font-size:14px;opacity:.85">${escapeHtml(order.order_number)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:20px 24px 8px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:8px 24px 4px">
          <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#56635f;padding-bottom:4px">Productos</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 24px 22px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #dce8e5">
            <tr>
              <td style="padding:10px 0 4px;color:#56635f;font-size:13px">Subtotal</td>
              <td style="padding:10px 0 4px;color:#16201f;font-size:14px;text-align:right">${escapeHtml(formatXof(order.subtotal_xof))}</td>
            </tr>
            <tr>
              <td style="padding:4px 0;color:#56635f;font-size:13px">Envío</td>
              <td style="padding:4px 0;color:#16201f;font-size:14px;text-align:right">${escapeHtml(formatXof(order.delivery_fee_xof))}</td>
            </tr>
            <tr>
              <td style="padding:8px 0 0;border-top:1px solid #dce8e5;color:#12393a;font-size:15px;font-weight:600">Total</td>
              <td style="padding:8px 0 0;border-top:1px solid #dce8e5;color:#12393a;font-size:15px;font-weight:600;text-align:right">${escapeHtml(formatXof(order.total_xof))}</td>
            </tr>
          </table>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 24px;background:#eef1ee;color:#56635f;font-size:13px;line-height:1.5">
          Entra al panel de administración para validar el pedido.${
            order.customer_email && EMAIL_RE.test(order.customer_email)
              ? ' Puedes responder a este correo para escribir directamente al cliente.'
              : ''
          }
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

async function notifyOrderByEmail(order, settings) {
  const apiKey = resendApiKey();
  if (!apiKey) return { sent: false, reason: 'not_configured' };

  const to = orderEmailRecipient(settings || {});
  if (!EMAIL_RE.test(to)) {
    console.warn('[SIDJONG email] No valid order alert recipient configured.');
    return { sent: false, reason: 'missing_recipient' };
  }

  const { subject, html, text } = buildOrderEmail(order, settings || {});
  const payload = {
    from: String(process.env.RESEND_FROM || DEFAULT_FROM).trim(),
    to: [to],
    subject,
    html,
    text,
  };
  if (order.customer_email && EMAIL_RE.test(order.customer_email)) {
    payload.reply_to = order.customer_email;
  }
  return sendResendEmail(payload);
}

// ─── Customer receipt (FR / ES / EN) ────────────────────────────

const RECEIPT_COPY = {
  fr: {
    heading: 'Merci pour votre commande !',
    intro: 'Nous avons bien reçu votre commande et nous la validons. Nous vous contacterons pour la confirmer.',
    status: 'En attente de confirmation',
    order: 'Commande',
    date: 'Date',
    items: 'Articles',
    subtotal: 'Sous-total',
    shipping: 'Livraison',
    total: 'Total',
    deliverTo: 'Livraison à',
    payment: 'Paiement',
    notes: 'Notes',
    paymentTitle: 'Comment payer',
    paymentRef: (ref) => `Référence indiquée : ${ref}`,
    methods: { wave: 'Wave', orange_money: 'Orange Money', cod: 'Paiement à la livraison' },
    pay: {
      wave: (o, s, total) =>
        `Envoyez ${total} au ${s.wave_number || s.phone_display || ''} (${s.wave_name || s.store_name || 'SIDJONG'}) par Wave en indiquant la référence ${o.order_number}.`,
      orange_money: (o, s, total) =>
        `Envoyez ${total} au ${s.orange_money_number || s.phone_display || ''} par Orange Money (code ${s.orange_money_code || '#144*391#'}) en indiquant la référence ${o.order_number}.`,
      cod: (_o, _s, total) => `Préparez ${total} en espèces pour le livreur.`,
    },
    payGeneric: (method, total, ref) =>
      `Paiement par ${method} (${total}). Indiquez la référence ${ref} et nous vous contactons sur WhatsApp pour finaliser.`,
    footer: (s) => {
      const phone = s.phone_display || s.whatsapp_number || '';
      const email = s.email || '';
      return `Une question ? Écrivez-nous sur WhatsApp au ${phone}${email ? ` ou à ${email}` : ''}.`;
    },
    subject: (number, store) => `Reçu de votre commande ${number} — ${store}`,
  },
  es: {
    heading: '¡Gracias por tu pedido!',
    intro: 'Hemos recibido tu pedido y lo estamos validando. Te contactaremos para confirmarlo.',
    status: 'Pendiente de confirmación',
    order: 'Pedido',
    date: 'Fecha',
    items: 'Artículos',
    subtotal: 'Subtotal',
    shipping: 'Envío',
    total: 'Total',
    deliverTo: 'Entrega',
    payment: 'Pago',
    notes: 'Notas',
    paymentTitle: 'Cómo pagar',
    paymentRef: (ref) => `Referencia indicada: ${ref}`,
    methods: { wave: 'Wave', orange_money: 'Orange Money', cod: 'Pago contra entrega' },
    pay: {
      wave: (o, s, total) =>
        `Envía ${total} al ${s.wave_number || s.phone_display || ''} (${s.wave_name || s.store_name || 'SIDJONG'}) por Wave indicando la referencia ${o.order_number}.`,
      orange_money: (o, s, total) =>
        `Envía ${total} al ${s.orange_money_number || s.phone_display || ''} por Orange Money (código ${s.orange_money_code || '#144*391#'}) indicando la referencia ${o.order_number}.`,
      cod: (_o, _s, total) => `Ten listo ${total} en efectivo para el repartidor.`,
    },
    payGeneric: (method, total, ref) =>
      `Pago por ${method} (${total}). Indica la referencia ${ref} y te contactamos por WhatsApp para finalizarlo.`,
    footer: (s) => {
      const phone = s.phone_display || s.whatsapp_number || '';
      const email = s.email || '';
      return `¿Alguna duda? Escríbenos por WhatsApp al ${phone}${email ? ` o a ${email}` : ''}.`;
    },
    subject: (number, store) => `Recibo de tu pedido ${number} — ${store}`,
  },
  en: {
    heading: 'Thank you for your order!',
    intro: 'We have received your order and are reviewing it. We will contact you to confirm.',
    status: 'Awaiting confirmation',
    order: 'Order',
    date: 'Date',
    items: 'Items',
    subtotal: 'Subtotal',
    shipping: 'Delivery',
    total: 'Total',
    deliverTo: 'Deliver to',
    payment: 'Payment',
    notes: 'Notes',
    paymentTitle: 'How to pay',
    paymentRef: (ref) => `Reference provided: ${ref}`,
    methods: { wave: 'Wave', orange_money: 'Orange Money', cod: 'Cash on delivery' },
    pay: {
      wave: (o, s, total) =>
        `Send ${total} to ${s.wave_number || s.phone_display || ''} (${s.wave_name || s.store_name || 'SIDJONG'}) via Wave with reference ${o.order_number}.`,
      orange_money: (o, s, total) =>
        `Send ${total} to ${s.orange_money_number || s.phone_display || ''} via Orange Money (code ${s.orange_money_code || '#144*391#'}) with reference ${o.order_number}.`,
      cod: (_o, _s, total) => `Please have ${total} in cash ready for the courier.`,
    },
    payGeneric: (method, total, ref) =>
      `Payment by ${method} (${total}). Share reference ${ref} and we will contact you on WhatsApp to complete it.`,
    footer: (s) => {
      const phone = s.phone_display || s.whatsapp_number || '';
      const email = s.email || '';
      return `Questions? Message us on WhatsApp at ${phone}${email ? ` or email ${email}` : ''}.`;
    },
    subject: (number, store) => `Your order ${number} receipt — ${store}`,
  },
};

function itemNameForLang(item, lang) {
  if (lang === 'es') return item.name_es || item.name;
  if (lang === 'en') return item.name_en || item.name;
  return item.name;
}

function buildCustomerReceiptEmail(order, settings, langInput) {
  const lang = LANGS.has(langInput) ? langInput : 'fr';
  const copy = RECEIPT_COPY[lang];
  const store = settings.store_name || 'SIDJONG';
  const currency = settings.currency || 'FCFA';
  const money = (v) => formatMoney(v, lang, currency);
  const items = Array.isArray(order.items) ? order.items : [];
  const method = copy.methods[order.payment_method] || order.payment_method_name || order.payment_method || '';
  const date = formatOrderDate(order.created_at, lang);
  const delivery = [order.address, order.city, order.zone_name].filter(Boolean).join(', ');
  const totalText = money(order.total_xof);
  const methodDetails = String(order.payment_method_details || '').trim();
  const payLine = methodDetails
    ? methodDetails.replaceAll('{total}', totalText).replaceAll('{ref}', order.order_number).replaceAll('{method}', method)
    : copy.pay[order.payment_method]
    ? copy.pay[order.payment_method](order, settings, totalText)
    : copy.payGeneric(method, totalText, order.order_number);
  const paymentRefLine = order.payment_ref ? copy.paymentRef(order.payment_ref) : '';
  const footer = copy.footer(settings);

  const subject = copy.subject(order.order_number, store).replace(/[\r\n]+/g, ' ').slice(0, 180);

  const rows = [
    [copy.order, order.order_number],
    date ? [copy.date, date] : null,
    [copy.status, copy.status],
    [copy.deliverTo, delivery || '—'],
    [copy.payment, method],
    order.notes ? [copy.notes, order.notes] : null,
  ].filter(Boolean);

  const itemsText = items
    .map((it) => {
      const name = itemNameForLang(it, lang);
      return `${it.qty} × ${name} — ${money(Number(it.price_xof) * Number(it.qty))}`;
    })
    .join('\n');

  const text = [
    `${store} — ${copy.heading}`,
    '',
    copy.intro,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `${copy.items}:`,
    itemsText,
    '',
    `${copy.subtotal}: ${money(order.subtotal_xof)}`,
    `${copy.shipping}: ${money(order.delivery_fee_xof)}`,
    `${copy.total}: ${money(order.total_xof)}`,
    payLine ? `\n${copy.paymentTitle}:\n${payLine}` : '',
    paymentRefLine ? paymentRefLine : '',
    '',
    footer,
  ]
    .filter((line) => line !== '')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');

  const rowsHtml = rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:6px 16px 6px 0;color:#56635f;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
          <td style="padding:6px 0;color:#16201f;font-size:14px;line-height:1.5">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  const itemsHtml = items
    .map(
      (it) => `
        <tr>
          <td style="padding:6px 16px 6px 0;color:#16201f;font-size:14px">${escapeHtml(it.qty)} × ${escapeHtml(itemNameForLang(it, lang))}</td>
          <td style="padding:6px 0;color:#16201f;font-size:14px;text-align:right;white-space:nowrap">${escapeHtml(money(Number(it.price_xof) * Number(it.qty)))}</td>
        </tr>`
    )
    .join('');

  const payHtml = payLine
    ? `
      <tr>
        <td style="padding:4px 24px 18px">
          <div style="padding:14px 16px;background:#eef1ee;border-radius:12px">
            <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#56635f;padding-bottom:4px">${escapeHtml(copy.paymentTitle)}</div>
            <div style="color:#16201f;font-size:14px;line-height:1.55">${escapeHtml(payLine)}</div>
            ${paymentRefLine ? `<div style="margin-top:6px;color:#56635f;font-size:13px">${escapeHtml(paymentRefLine)}</div>` : ''}
          </div>
        </td>
      </tr>`
    : '';

  const html = `<!DOCTYPE html>
<html lang="${lang}">
  <body style="margin:0;padding:24px 12px;background:#eef1ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden">
      <tr>
        <td style="padding:22px 24px;background:#12393a;color:#ffffff">
          <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;opacity:.75">${escapeHtml(store)}</div>
          <div style="margin-top:6px;font-size:21px;font-weight:600">${escapeHtml(copy.heading)}</div>
          <div style="margin-top:4px;font-size:14px;opacity:.85">${escapeHtml(order.order_number)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:20px 24px 6px;color:#16201f;font-size:14px;line-height:1.55">${escapeHtml(copy.intro)}</td>
      </tr>
      <tr>
        <td style="padding:6px 24px 4px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 24px 4px">
          <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#56635f;padding-bottom:4px">${escapeHtml(copy.items)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:12px 24px 18px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #dce8e5">
            <tr>
              <td style="padding:10px 0 4px;color:#56635f;font-size:13px">${escapeHtml(copy.subtotal)}</td>
              <td style="padding:10px 0 4px;color:#16201f;font-size:14px;text-align:right">${escapeHtml(money(order.subtotal_xof))}</td>
            </tr>
            <tr>
              <td style="padding:4px 0;color:#56635f;font-size:13px">${escapeHtml(copy.shipping)}</td>
              <td style="padding:4px 0;color:#16201f;font-size:14px;text-align:right">${escapeHtml(money(order.delivery_fee_xof))}</td>
            </tr>
            <tr>
              <td style="padding:8px 0 0;border-top:1px solid #dce8e5;color:#12393a;font-size:15px;font-weight:600">${escapeHtml(copy.total)}</td>
              <td style="padding:8px 0 0;border-top:1px solid #dce8e5;color:#12393a;font-size:15px;font-weight:600;text-align:right">${escapeHtml(money(order.total_xof))}</td>
            </tr>
          </table>
        </td>
      </tr>${payHtml}
      <tr>
        <td style="padding:14px 24px;background:#eef1ee;color:#56635f;font-size:13px;line-height:1.5">${escapeHtml(footer)}</td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

async function notifyCustomerReceipt(order, settings, lang) {
  const recipient = String(order.customer_email || '').trim();
  if (!EMAIL_RE.test(recipient)) return { sent: false, reason: 'no_customer_email' };

  const apiKey = resendApiKey();
  if (!apiKey) return { sent: false, reason: 'not_configured' };

  const store = settings || {};
  const { subject, html, text } = buildCustomerReceiptEmail(order, store, lang);
  const payload = {
    from: String(process.env.RESEND_FROM || DEFAULT_FROM).trim(),
    to: [recipient],
    subject,
    html,
    text,
  };
  const replyTo = String(store.email || '').trim();
  if (EMAIL_RE.test(replyTo)) payload.reply_to = replyTo;
  return sendResendEmail(payload);
}

// ─── Order status updates (FR / ES / EN) ────────────────────────

const NOTIFIABLE_STATUSES = new Set(['confirmed', 'preparing', 'shipped', 'delivered', 'cancelled']);

const STATUS_NAMES = {
  fr: { pending: 'En attente de confirmation', confirmed: 'Confirmée', preparing: 'En préparation', shipped: 'En route', delivered: 'Livrée', cancelled: 'Annulée' },
  es: { pending: 'Pendiente de confirmación', confirmed: 'Confirmado', preparing: 'En preparación', shipped: 'En camino', delivered: 'Entregado', cancelled: 'Cancelado' },
  en: { pending: 'Awaiting confirmation', confirmed: 'Confirmed', preparing: 'Being prepared', shipped: 'On its way', delivered: 'Delivered', cancelled: 'Cancelled' },
};

const STATUS_COPY = {
  fr: {
    statusLabel: 'Statut',
    confirmed: {
      heading: 'Commande confirmée',
      subject: (n, s) => `Votre commande ${n} est confirmée — ${s}`,
      message: (c) => `Bonne nouvelle : votre commande ${c.number} est confirmée. Nous la préparons et vous tiendrons informé(e) de son avancement.`,
    },
    preparing: {
      heading: 'Commande en préparation',
      subject: (n, s) => `Votre commande ${n} est en préparation — ${s}`,
      message: (c) => `Votre commande ${c.number} est en cours de préparation. Nous vous préviendrons dès qu'elle partira.`,
    },
    shipped: {
      heading: 'Commande en route',
      subject: (n, s) => `Votre commande ${n} est en route — ${s}`,
      message: (c) => `Votre commande ${c.number} a quitté nos locaux et arrive à ${c.delivery}. Le livreur vous contactera au ${c.phone} pour organiser la remise.`,
    },
    delivered: {
      heading: 'Commande livrée',
      subject: (n, s) => `Votre commande ${n} a été livrée — ${s}`,
      message: (c) => `Votre commande ${c.number} a été livrée à ${c.delivery}. Merci d'avoir choisi ${c.store} !`,
    },
    cancelled: {
      heading: 'Commande annulée',
      subject: (n, s) => `Votre commande ${n} a été annulée — ${s}`,
      message: (c) =>
        `Votre commande ${c.number} a été annulée.${c.paid ? ' Si vous avez déjà effectué le paiement, nous vous contacterons pour organiser le remboursement.' : ''} Vous pouvez passer une nouvelle commande quand vous le souhaitez, ou nous écrire pour toute question.`,
    },
  },
  es: {
    statusLabel: 'Estado',
    confirmed: {
      heading: 'Pedido confirmado',
      subject: (n, s) => `Tu pedido ${n} está confirmado — ${s}`,
      message: (c) => `Buenas noticias: tu pedido ${c.number} está confirmado. Lo estamos preparando y te mantendremos informado.`,
    },
    preparing: {
      heading: 'Pedido en preparación',
      subject: (n, s) => `Tu pedido ${n} está en preparación — ${s}`,
      message: (c) => `Tu pedido ${c.number} está en preparación. Te avisaremos en cuanto salga para entrega.`,
    },
    shipped: {
      heading: 'Pedido en camino',
      subject: (n, s) => `Tu pedido ${n} está en camino — ${s}`,
      message: (c) => `Tu pedido ${c.number} ya salió y va camino a ${c.delivery}. El repartidor te contactará al ${c.phone} para coordinar la entrega.`,
    },
    delivered: {
      heading: 'Pedido entregado',
      subject: (n, s) => `Tu pedido ${n} ha sido entregado — ${s}`,
      message: (c) => `Tu pedido ${c.number} fue entregado en ${c.delivery}. ¡Gracias por elegir ${c.store}!`,
    },
    cancelled: {
      heading: 'Pedido cancelado',
      subject: (n, s) => `Tu pedido ${n} ha sido cancelado — ${s}`,
      message: (c) =>
        `Tu pedido ${c.number} fue cancelado.${c.paid ? ' Si ya habías pagado, te contactaremos para coordinar el reembolso.' : ''} Puedes hacer un nuevo pedido cuando quieras o escribirnos si tienes alguna duda.`,
    },
  },
  en: {
    statusLabel: 'Status',
    confirmed: {
      heading: 'Order confirmed',
      subject: (n, s) => `Your order ${n} is confirmed — ${s}`,
      message: (c) => `Good news: your order ${c.number} is confirmed. We are preparing it and will keep you updated.`,
    },
    preparing: {
      heading: 'Order being prepared',
      subject: (n, s) => `Your order ${n} is being prepared — ${s}`,
      message: (c) => `Your order ${c.number} is being prepared. We will let you know as soon as it ships.`,
    },
    shipped: {
      heading: 'Order on its way',
      subject: (n, s) => `Your order ${n} is on its way — ${s}`,
      message: (c) => `Your order ${c.number} is on its way to ${c.delivery}. The courier will call you at ${c.phone} to arrange the drop-off.`,
    },
    delivered: {
      heading: 'Order delivered',
      subject: (n, s) => `Your order ${n} has been delivered — ${s}`,
      message: (c) => `Your order ${c.number} was delivered to ${c.delivery}. Thank you for choosing ${c.store}!`,
    },
    cancelled: {
      heading: 'Order cancelled',
      subject: (n, s) => `Your order ${n} was cancelled — ${s}`,
      message: (c) =>
        `Your order ${c.number} was cancelled.${c.paid ? ' If you already paid, we will contact you to arrange a refund.' : ''} You can place a new order whenever you like, or message us with any questions.`,
    },
  },
};

function buildOrderStatusEmail(order, settings, langInput) {
  const lang = LANGS.has(langInput) ? langInput : 'fr';
  const status = String(order.order_status || '');
  const statusCopy = STATUS_COPY[lang][status];
  if (!statusCopy || !NOTIFIABLE_STATUSES.has(status)) throw new Error(`Unsupported order status email: ${status}`);

  const copy = RECEIPT_COPY[lang];
  const store = settings.store_name || 'SIDJONG';
  const currency = settings.currency || 'FCFA';
  const money = (v) => formatMoney(v, lang, currency);
  const items = Array.isArray(order.items) ? order.items : [];
  const delivery = [order.address, order.city, order.zone_name].filter(Boolean).join(', ');
  const method = copy.methods[order.payment_method] || order.payment_method_name || order.payment_method || '';
  const message = statusCopy.message({
    number: order.order_number,
    store,
    delivery,
    phone: order.customer_phone || '',
    paid: order.payment_status === 'paid' || Boolean(order.payment_ref),
  });
  const footer = copy.footer(settings);
  const subject = statusCopy.subject(order.order_number, store).replace(/[\r\n]+/g, ' ').slice(0, 180);

  const rows = [
    [copy.order, order.order_number],
    [STATUS_COPY[lang].statusLabel, STATUS_NAMES[lang][status] || status],
    [copy.total, money(order.total_xof)],
    [copy.payment, method],
    [copy.deliverTo, delivery || '—'],
  ];

  const itemsText = items
    .map((it) => `${it.qty} × ${itemNameForLang(it, lang)}`)
    .join('\n');

  const text = [
    `${store} — ${statusCopy.heading}`,
    '',
    message,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `${copy.items}:`,
    itemsText,
    '',
    footer,
  ].join('\n').replace(/\n{3,}/g, '\n\n');

  const rowsHtml = rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:6px 16px 6px 0;color:#56635f;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
          <td style="padding:6px 0;color:#16201f;font-size:14px;line-height:1.5">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  const itemsHtml = items
    .map(
      (it) => `
        <tr>
          <td style="padding:6px 0;color:#16201f;font-size:14px">${escapeHtml(it.qty)} × ${escapeHtml(itemNameForLang(it, lang))}</td>
        </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="${lang}">
  <body style="margin:0;padding:24px 12px;background:#eef1ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden">
      <tr>
        <td style="padding:22px 24px;background:#12393a;color:#ffffff">
          <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;opacity:.75">${escapeHtml(store)}</div>
          <div style="margin-top:6px;font-size:21px;font-weight:600">${escapeHtml(statusCopy.heading)}</div>
          <div style="margin-top:4px;font-size:14px;opacity:.85">${escapeHtml(order.order_number)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:20px 24px 10px;color:#16201f;font-size:15px;line-height:1.6">${escapeHtml(message)}</td>
      </tr>
      <tr>
        <td style="padding:0 24px 4px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 24px 22px">
          <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#56635f;padding-bottom:4px">${escapeHtml(copy.items)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 24px;background:#eef1ee;color:#56635f;font-size:13px;line-height:1.5">${escapeHtml(footer)}</td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

async function notifyOrderStatus(order, settings, previousStatus) {
  const status = String(order.order_status || '');
  if (!NOTIFIABLE_STATUSES.has(status) || status === previousStatus) {
    return { sent: false, reason: 'no_status_change' };
  }
  const recipient = String(order.customer_email || '').trim();
  if (!EMAIL_RE.test(recipient)) return { sent: false, reason: 'no_customer_email' };

  const apiKey = resendApiKey();
  if (!apiKey) return { sent: false, reason: 'not_configured' };

  const store = settings || {};
  const { subject, html, text } = buildOrderStatusEmail(order, store, order.lang);
  const payload = {
    from: String(process.env.RESEND_FROM || DEFAULT_FROM).trim(),
    to: [recipient],
    subject,
    html,
    text,
  };
  const replyTo = String(store.email || '').trim();
  if (EMAIL_RE.test(replyTo)) payload.reply_to = replyTo;
  return sendResendEmail(payload);
}

// ─── Payment confirmation (FR / ES / EN) ────────────────────────

const PAYMENT_CONFIRMED_COPY = {
  fr: {
    heading: 'Paiement confirmé',
    statusLabel: 'Paiement',
    paidLabel: 'Payé',
    refLabel: 'Référence de paiement',
    subject: (n, s) => `Paiement reçu pour votre commande ${n} — ${s}`,
    message: (c) => `Nous avons bien reçu votre paiement de ${c.total} (${c.method}) pour la commande ${c.number}. Merci !`,
  },
  es: {
    heading: 'Pago confirmado',
    statusLabel: 'Pago',
    paidLabel: 'Pagado',
    refLabel: 'Referencia de pago',
    subject: (n, s) => `Pago recibido para tu pedido ${n} — ${s}`,
    message: (c) => `Hemos recibido tu pago de ${c.total} (${c.method}) para el pedido ${c.number}. ¡Gracias!`,
  },
  en: {
    heading: 'Payment confirmed',
    statusLabel: 'Payment',
    paidLabel: 'Paid',
    refLabel: 'Payment reference',
    subject: (n, s) => `Payment received for your order ${n} — ${s}`,
    message: (c) => `We have received your payment of ${c.total} (${c.method}) for order ${c.number}. Thank you!`,
  },
};

function buildPaymentConfirmedEmail(order, settings, langInput) {
  const lang = LANGS.has(langInput) ? langInput : 'fr';
  const payCopy = PAYMENT_CONFIRMED_COPY[lang];
  const copy = RECEIPT_COPY[lang];
  const store = settings.store_name || 'SIDJONG';
  const currency = settings.currency || 'FCFA';
  const money = (v) => formatMoney(v, lang, currency);
  const items = Array.isArray(order.items) ? order.items : [];
  const delivery = [order.address, order.city, order.zone_name].filter(Boolean).join(', ');
  const method = copy.methods[order.payment_method] || order.payment_method_name || order.payment_method || '';
  const message = payCopy.message({
    number: order.order_number,
    store,
    method,
    total: money(order.total_xof),
  });
  const footer = copy.footer(settings);
  const subject = payCopy.subject(order.order_number, store).replace(/[\r\n]+/g, ' ').slice(0, 180);

  const rows = [
    [copy.order, order.order_number],
    [payCopy.statusLabel, payCopy.paidLabel],
    [copy.total, money(order.total_xof)],
    [copy.payment, method],
    order.payment_ref ? [payCopy.refLabel, order.payment_ref] : null,
    [copy.deliverTo, delivery || '—'],
  ].filter(Boolean);

  const itemsText = items.map((it) => `${it.qty} × ${itemNameForLang(it, lang)}`).join('\n');

  const text = [
    `${store} — ${payCopy.heading}`,
    '',
    message,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `${copy.items}:`,
    itemsText,
    '',
    footer,
  ].join('\n').replace(/\n{3,}/g, '\n\n');

  const rowsHtml = rows
    .map(
      ([label, value]) => `
        <tr>
          <td style="padding:6px 16px 6px 0;color:#56635f;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
          <td style="padding:6px 0;color:#16201f;font-size:14px;line-height:1.5">${escapeHtml(value)}</td>
        </tr>`
    )
    .join('');

  const itemsHtml = items
    .map(
      (it) => `
        <tr>
          <td style="padding:6px 0;color:#16201f;font-size:14px">${escapeHtml(it.qty)} × ${escapeHtml(itemNameForLang(it, lang))}</td>
        </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="${lang}">
  <body style="margin:0;padding:24px 12px;background:#eef1ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden">
      <tr>
        <td style="padding:22px 24px;background:#12393a;color:#ffffff">
          <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;opacity:.75">${escapeHtml(store)}</div>
          <div style="margin-top:6px;font-size:21px;font-weight:600">${escapeHtml(payCopy.heading)}</div>
          <div style="margin-top:4px;font-size:14px;opacity:.85">${escapeHtml(order.order_number)}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:20px 24px 10px;color:#16201f;font-size:15px;line-height:1.6">${escapeHtml(message)}</td>
      </tr>
      <tr>
        <td style="padding:0 24px 4px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rowsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:10px 24px 22px">
          <div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#56635f;padding-bottom:4px">${escapeHtml(copy.items)}</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml}</table>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 24px;background:#eef1ee;color:#56635f;font-size:13px;line-height:1.5">${escapeHtml(footer)}</td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}

async function notifyPaymentConfirmed(order, settings) {
  if (String(order.payment_status || '') !== 'paid') return { sent: false, reason: 'not_paid' };
  const recipient = String(order.customer_email || '').trim();
  if (!EMAIL_RE.test(recipient)) return { sent: false, reason: 'no_customer_email' };

  const apiKey = resendApiKey();
  if (!apiKey) return { sent: false, reason: 'not_configured' };

  const store = settings || {};
  const { subject, html, text } = buildPaymentConfirmedEmail(order, store, order.lang);
  const payload = {
    from: String(process.env.RESEND_FROM || DEFAULT_FROM).trim(),
    to: [recipient],
    subject,
    html,
    text,
  };
  const replyTo = String(store.email || '').trim();
  if (EMAIL_RE.test(replyTo)) payload.reply_to = replyTo;
  return sendResendEmail(payload);
}

module.exports = {
  notifyOrderByEmail,
  notifyCustomerReceipt,
  notifyOrderStatus,
  notifyPaymentConfirmed,
  buildOrderEmail,
  buildCustomerReceiptEmail,
  buildOrderStatusEmail,
  buildPaymentConfirmedEmail,
  orderEmailRecipient,
};
