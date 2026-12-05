import crypto from 'crypto';
import bcrypt from 'bcrypt';
import { pool } from '../db/pool.js';
import { sendPasswordResetEmail, isEmailConfigured } from './email.js';

const TOKEN_BYTES = 32;
const EXPIRY_HOURS = 1;
const SALT_ROUNDS = 12;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Base URL for links in emails. Never derived from request headers: an attacker
 * could otherwise point a victim's reset link at their own site and steal the token.
 */
export function frontendBaseUrl() {
  const explicit = process.env.FRONTEND_URL;
  const cors = (process.env.CORS_ORIGIN || '').split(',')[0].trim();
  return (
    explicit ||
    (cors.startsWith('http') ? cors : '') ||
    process.env.RENDER_EXTERNAL_URL || // set automatically by Render
    'http://localhost:5173'
  ).replace(/\/$/, '');
}

const isProd = () => process.env.NODE_ENV === 'production';

export async function requestPasswordReset(email) {
  // In production a reset is useless if we can't email the link, so say so instead of pretending.
  if (isProd() && !isEmailConfigured()) {
    const err = new Error('Password reset by email is not set up on this server yet. Contact the admin.');
    err.status = 503;
    throw err;
  }

  const normalized = email.trim().toLowerCase();
  const { rows } = await pool.query('SELECT id, email FROM users WHERE email = $1', [normalized]);
  const user = rows[0];

  // Same response whether or not the account exists (no account enumeration).
  if (!user) return { ok: true };

  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  const expiresAt = new Date(Date.now() + EXPIRY_HOURS * 3600000);

  await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [user.id]);
  await pool.query(
    `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [user.id, hashToken(token), expiresAt]
  );

  const resetUrl = `${frontendBaseUrl()}/?reset=${token}`;

  let emailed = false;
  try {
    emailed = await sendPasswordResetEmail(user.email, resetUrl);
  } catch (err) {
    console.error('[email] password reset send failed:', err.message);
    if (isProd()) {
      const e = new Error('Could not send the reset email. Please try again in a few minutes.');
      e.status = 502;
      throw e;
    }
  }

  // Local development without email: hand the link back so the flow can still be tested.
  if (!emailed && !isProd()) return { ok: true, devToken: token, resetUrl };
  return { ok: true };
}

export async function resetPasswordWithToken(token, newPassword) {
  if (!token?.trim() || !newPassword) {
    throw new Error('Token and new password are required');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 72) {
    throw new Error('Password must be 8-72 characters');
  }

  const tokenHash = hashToken(token.trim());
  const { rows } = await pool.query(
    `SELECT prt.*, u.email FROM password_reset_tokens prt
     JOIN users u ON u.id = prt.user_id
     WHERE prt.token_hash = $1 AND prt.expires_at > NOW()`,
    [tokenHash]
  );
  const row = rows[0];
  if (!row) {
    throw new Error('Invalid or expired reset link. Request a new one.');
  }

  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  await pool.query('UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [
    row.user_id,
    passwordHash,
  ]);
  await pool.query('DELETE FROM password_reset_tokens WHERE user_id = $1', [row.user_id]);

  return { ok: true, email: row.email };
}
