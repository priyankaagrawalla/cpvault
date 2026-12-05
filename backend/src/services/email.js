/**
 * Outgoing email.
 *
 * Providers, in order of preference:
 *   1. Brevo HTTP API   (BREVO_API_KEY): free 300 emails/day, only a verified sender address needed
 *   2. Resend HTTP API  (RESEND_API_KEY): free tier, needs a verified domain to email other people
 *   3. SMTP             (SMTP_HOST ...): NOT available on Render's free tier (ports 25/465/587 blocked)
 *
 * HTTP APIs go over port 443, so they work on any host.
 */

const APP_NAME = 'CP Vault';

function senderAddress() {
  // EMAIL_FROM: "CP Vault <you@gmail.com>" or "you@gmail.com"
  const raw = process.env.EMAIL_FROM || process.env.SMTP_FROM || '';
  const m = raw.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1] || APP_NAME, email: m[2] };
  return { name: APP_NAME, email: raw.trim() };
}

export function emailProvider() {
  if (process.env.BREVO_API_KEY) return 'brevo';
  if (process.env.RESEND_API_KEY) return 'resend';
  if (process.env.SMTP_HOST) return 'smtp';
  return null;
}

export function isEmailConfigured() {
  return emailProvider() !== null && !!senderAddress().email;
}

async function sendViaBrevo({ to, subject, text, html }) {
  const from = senderAddress();
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: from.name, email: from.email },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
}

async function sendViaResend({ to, subject, text, html }) {
  const from = senderAddress();
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: `${from.name} <${from.email}>`, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

async function sendViaSmtp({ to, subject, text, html }) {
  const { default: nodemailer } = await import('nodemailer');
  const from = senderAddress();
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    connectionTimeout: 15000,
  });
  await transport.sendMail({ from: `${from.name} <${from.email}>`, to, subject, text, html });
}

/** Returns true when the email was handed to the provider, false when email isn't configured. Throws on provider errors. */
export async function sendEmail(message) {
  if (!message.to) return false;
  const provider = emailProvider();
  if (!provider || !senderAddress().email) {
    console.log(`[email] not configured; skipped "${message.subject}" to ${message.to}`);
    return false;
  }
  if (provider === 'brevo') await sendViaBrevo(message);
  else if (provider === 'resend') await sendViaResend(message);
  else await sendViaSmtp(message);
  return true;
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout(title, bodyHtml) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;padding:32px">
<tr><td style="font-family:monospace;font-size:20px;font-weight:700;color:#0d0f14">CP <span style="color:#5b8dee">Vault</span></td></tr>
<tr><td style="padding-top:20px;font-size:18px;font-weight:600;color:#0d0f14">${escapeHtml(title)}</td></tr>
<tr><td style="padding-top:12px;font-size:14px;line-height:1.6;color:#3b4252">${bodyHtml}</td></tr>
</table></td></tr></table></body></html>`;
}

export async function sendPasswordResetEmail(to, resetUrl) {
  if (!to || !resetUrl) return false;
  const text = `You asked to reset your ${APP_NAME} password.\n\nOpen this link to choose a new password (valid for 1 hour):\n${resetUrl}\n\nIf you didn't ask for this, you can ignore this email.`;
  const html = layout(
    'Reset your password',
    `<p>You asked to reset your ${APP_NAME} password. This link is valid for 1 hour.</p>
<p style="padding:12px 0"><a href="${escapeHtml(resetUrl)}" style="background:#5b8dee;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;display:inline-block">Reset password</a></p>
<p style="font-size:12px;color:#6b7280">Or paste this link into your browser:<br>${escapeHtml(resetUrl)}</p>
<p style="font-size:12px;color:#6b7280">If you didn't ask for this, you can ignore this email.</p>`
  );
  return sendEmail({ to, subject: `${APP_NAME}: reset your password`, text, html });
}

/** Digest of contests starting in the next `days` days. */
export async function sendContestEmail(to, contests = [], { days = 3, appUrl = '' } = {}) {
  if (!to) return false;
  const fmt = (iso) =>
    new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
  const list = contests.slice(0, 15);
  const text = list.length
    ? `Contests in the next ${days} days:\n\n` +
      list.map((c) => `• ${c.name} (${c.platform}): ${fmt(c.date)}, ${c.duration} min\n  ${c.url}`).join('\n') +
      (appUrl ? `\n\nOpen CP Vault: ${appUrl}` : '')
    : `No contests in the next ${days} days.`;
  const rows = list
    .map(
      (c) => `<tr><td style="padding:8px 0;border-bottom:1px solid #eef0f3">
<a href="${escapeHtml(c.url)}" style="color:#0d0f14;font-weight:600;text-decoration:none">${escapeHtml(c.name)}</a><br>
<span style="font-size:12px;color:#6b7280">${escapeHtml(c.platform)} · ${escapeHtml(fmt(c.date))} · ${c.duration} min</span></td></tr>`
    )
    .join('');
  const html = layout(
    `Upcoming contests (next ${days} days)`,
    list.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table>${
          appUrl ? `<p style="padding-top:16px"><a href="${escapeHtml(appUrl)}" style="color:#5b8dee">Open CP Vault</a></p>` : ''
        }`
      : `<p>No contests in the next ${days} days.</p>`
  );
  return sendEmail({ to, subject: `${APP_NAME}: ${list.length} upcoming contest${list.length === 1 ? '' : 's'}`, text, html });
}
