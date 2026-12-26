'use strict';

// Order alerts for the shop owner, sent through Resend's HTTP API so the
// project keeps `pg` as its only dependency.
const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 6000;
const DEFAULT_FROM = 'SIDJONG <onboarding@resend.dev>';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYMENT_LABELS = { wave: 'Wave', orange_money: 'Orange Money', cod: 'Pago contra entrega' };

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

function orderEmailRecipient(settings) {
  return String(settings.order_email || process.env.ORDER_NOTIFICATION_EMAIL || settings.email || '').trim();
}

function buildOrderEmail(order, settings) {
  const storeName = settings.store_name || 'SIDJONG';
  const items = Array.isArray(order.items) ? order.items : [];
  const payment = PAYMENT_LABELS[order.payment_method] || order.payment_method || '';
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
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      console.warn('[SIDJONG email] RESEND_API_KEY is not set: order email alerts are off.');
    }
    return { sent: false, reason: 'not_configured' };
  }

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

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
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
    console.error('[SIDJONG email] Could not send order alert:', err.message);
    return { sent: false, reason: 'network_error' };
  }
}

module.exports = { notifyOrderByEmail, buildOrderEmail, orderEmailRecipient };
