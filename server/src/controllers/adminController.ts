import { Request, Response } from 'express';
import { z } from 'zod';
import pool from '../config/postgres.js';
import { MAIL_DOMAIN } from '../services/mail.js';
import { sendOTPEmail, sendTestEmail, verifyEmailTransport, explainEmailError } from '../services/emailService.js';
import { countAbstractsByStatus } from '../services/abstractService.js';
import { can } from '../services/permissions.js';
import {
  hashPassword, verifyPassword, generateOtp, hashOtp, signToken,
} from '../services/authService.js';

const OTP_TTL_MIN = 10;
const OTP_MAX_ATTEMPTS = 5;
// Compared against when the email is unknown so response time doesn't reveal valid accounts.
const DUMMY_HASH = hashPassword('not-a-real-password');

const loginSchema = z.object({ email: z.string().email().toLowerCase(), password: z.string().min(1).max(200) });
const otpSchema = z.object({ otp: z.string().length(6).regex(/^\d+$/, 'OTP must be 6 digits') });
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10, 'Password must be at least 10 characters').max(200),
});

const issueOtp = async (admin: { id: string; email: string }) => {
  const code = generateOtp();
  await pool.query('UPDATE admin_otp SET used = true WHERE admin_id = $1 AND used = false', [admin.id]);
  await pool.query(
    `INSERT INTO admin_otp (admin_id, code_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(mins => $3))`,
    [admin.id, hashOtp(code), OTP_TTL_MIN]
  );
  await sendOTPEmail(admin.email, code);
};

// POST /api/admin/login — public. Checks the password, emails a code, returns a pending token.
export const login = async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Email and password are required' });

  const { email, password } = parsed.data;
  // Sign in with the account's own email, or with the @domain address of a personal mailbox they own.
  // Codes always go to the account's own email, so they never depend on the Mail app itself.
  const { rows } = await pool.query(
    `SELECT id, email, password_hash, signup_pending FROM admin_users
     WHERE active AND (email = $1 OR id = (SELECT owner_id FROM mailboxes WHERE kind = 'personal' AND local_part || '@' || $2 = $1))
     ORDER BY (email = $1) DESC LIMIT 1`,
    [email, MAIL_DOMAIN]
  );
  const admin = rows[0];
  const ok = verifyPassword(password, admin?.password_hash ?? DUMMY_HASH) && !!admin;
  if (!ok) return res.status(401).json({ error: 'Invalid email or password' });
  // Only told after the right password, so it doesn't reveal which addresses have asked for an account.
  if (admin.signup_pending) return res.status(403).json({ error: 'Your account is waiting for an administrator to approve it. You will get an email when it is ready.' });

  try {
    await issueOtp(admin);
  } catch (err) {
    console.error('[OTP] send error:', err);
    return res.status(500).json({ error: 'Failed to send verification code' });
  }
  res.json({ success: true, pendingToken: signToken({ id: admin.id, email: admin.email }, 'pending'), email: admin.email });
};

// POST /api/admin/resend-otp — pending token required
export const resendOTP = async (req: Request, res: Response) => {
  try {
    await issueOtp(req.user!);
  } catch (err) {
    console.error('[OTP] resend error:', err);
    return res.status(500).json({ error: 'Failed to send verification code' });
  }
  res.json({ success: true });
};

// POST /api/admin/verify-otp — pending token required. Returns the session token.
export const verifyOTP = async (req: Request, res: Response) => {
  const parsed = otpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A 6-digit code is required' });

  const admin = req.user!;
  const { rows } = await pool.query(
    `SELECT id, code_hash, attempts FROM admin_otp
     WHERE admin_id = $1 AND used = false AND expires_at > now()
     ORDER BY created_at DESC LIMIT 1`,
    [admin.id]
  );
  const rec = rows[0];
  if (!rec || rec.attempts >= OTP_MAX_ATTEMPTS) {
    return res.status(401).json({ error: 'Invalid or expired code' });
  }
  if (rec.code_hash !== hashOtp(parsed.data.otp)) {
    await pool.query('UPDATE admin_otp SET attempts = attempts + 1 WHERE id = $1', [rec.id]);
    return res.status(401).json({ error: 'Invalid or expired code' });
  }
  await pool.query('UPDATE admin_otp SET used = true WHERE id = $1', [rec.id]);
  res.json({ success: true, token: signToken(admin, 'session'), user: admin });
};

// POST /api/admin/change-password — any signed-in admin or staff member (own password)
export const changePassword = async (req: Request, res: Response) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  }
  const { rows } = await pool.query('SELECT password_hash FROM admin_users WHERE id = $1', [req.user!.id]);
  if (!rows[0] || !verifyPassword(parsed.data.currentPassword, rows[0].password_hash)) {
    return res.status(403).json({ error: 'Current password is incorrect' });
  }
  await pool.query('UPDATE admin_users SET password_hash = $1, updated_at = now() WHERE id = $2',
    [hashPassword(parsed.data.newPassword), req.user!.id]);
  res.json({ success: true });
};

// POST /api/admin/test-email — admin only. Verifies the Resend key, then sends a real message to the admin.
export const testEmail = async (req: Request, res: Response) => {
  try {
    await verifyEmailTransport();
    const messageId = await sendTestEmail(req.user!.email);
    res.json({ success: true, sentTo: req.user!.email, messageId });
  } catch (err) {
    console.error('[Email test] failed:', err);
    res.status(502).json({ error: explainEmailError(err) });
  }
};

// GET /api/admin/me — admin only
export const getMe = async (req: Request, res: Response) => {
  const { id, email, name, role, permissions } = req.user!;
  res.json({ id, email, name, role, permissions });
};

// GET /api/admin/stats — admin only
export const getStats = async (req: Request, res: Response) => {
  // Staff only see the figures for the areas they have been delegated.
  const canOrders = can(req.user, 'orders', 'view');
  const canAbstracts = can(req.user, 'abstracts', 'view');
  const [totals, recent, abstracts] = await Promise.all([
    !canOrders ? { rows: [{}] } : pool.query(`SELECT
        count(*)::int AS "totalOrders",
        count(*) FILTER (WHERE order_status = 'pending')::int AS "pendingOrders",
        count(*) FILTER (WHERE order_status = 'completed')::int AS "completedOrders",
        COALESCE(sum(total_amount) FILTER (WHERE payment_status = 'paid'), 0) AS "totalRevenue"
      FROM orders`),
    canOrders ? pool.query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 10') : { rows: [] },
    canAbstracts ? countAbstractsByStatus() : { total: 0, pending: 0 },
  ]);

  res.json({
    ...totals.rows[0],
    totalAbstracts: abstracts.total,
    pendingAbstracts: abstracts.pending,
    recentOrders: recent.rows,
  });
};
