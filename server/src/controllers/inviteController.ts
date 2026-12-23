import crypto from 'node:crypto';
import { Request, Response } from 'express';
import { z } from 'zod';
import pool from '../config/postgres.js';
import { ADMIN_DASHBOARD_URL } from '../config/email.js';
import { hashPassword } from '../services/authService.js';
import { normalizePermissions } from '../services/permissions.js';
import { sendStaffInviteEmail } from '../services/emailService.js';
import { MAIL_DOMAIN, addressAvailable, LOCAL_PART_RE } from '../services/mail.js';

// Staff join only by invitation: an administrator names the person and their access, the person gets a one-time
// link (valid INVITE_DAYS) and chooses their own password. No password ever passes through the administrator.
const INVITE_DAYS = 7;
const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const inviteLink = (token: string) => `${ADMIN_DASHBOARD_URL.replace(/\/$/, '')}/invite?token=${token}`;

const COLS = `id, email, name, permissions, mail_local_part AS "mailLocalPart", created_at AS "createdAt", expires_at AS "expiresAt",
  (expires_at < now()) AS expired`;

const inviteSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  name: z.string().trim().min(2).max(120),
  permissions: z.array(z.string()).max(20).transform(normalizePermissions),
  mailLocalPart: z.string().trim().toLowerCase().regex(LOCAL_PART_RE, 'Mail address: use letters, numbers, dots, dashes or underscores').nullable().optional(),
});

/** Creates a fresh token for an invite and emails it. The link is also returned so it can be shared another way. */
const issue = async (inviteId: string, invitedBy: string) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const { rows: [inv] } = await pool.query(
    `UPDATE admin_invites SET token_hash = $2, expires_at = now() + make_interval(days => $3) WHERE id = $1 RETURNING email, name, mail_local_part`,
    [inviteId, hashToken(token), INVITE_DAYS]
  );
  const link = inviteLink(token);
  let emailError: string | null = null;
  try {
    await sendStaffInviteEmail({
      to: inv.email, name: inv.name, invitedBy, link, days: INVITE_DAYS,
      mailAddress: inv.mail_local_part ? `${inv.mail_local_part}@${MAIL_DOMAIN}` : null,
    });
  } catch (e) {
    console.error('[invite] email failed:', (e as Error).message);
    emailError = 'The email could not be sent. Copy the link and send it yourself.';
  }
  return { link, emailSent: !emailError, emailError };
};

// GET /api/admin/staff/invites — invitations not yet accepted
export const listInvites = async (_req: Request, res: Response) => {
  const { rows } = await pool.query(`SELECT ${COLS} FROM admin_invites WHERE accepted_at IS NULL ORDER BY created_at DESC`);
  res.json(rows);
};

// POST /api/admin/staff — invite a staff member
export const inviteStaff = async (req: Request, res: Response) => {
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  const { email, name, permissions, mailLocalPart } = parsed.data;

  const { rows: [existing] } = await pool.query(`SELECT role, signup_pending FROM admin_users WHERE email = $1`, [email]);
  // A Mail-only account can be invited into the admin; it keeps its mail and gains staff access.
  if (existing && existing.role !== 'mail') return res.status(409).json({ error: `${email} already has an admin account` });
  if (email.endsWith(`@${MAIL_DOMAIN}`)) return res.status(400).json({ error: `Invite their personal email, not an @${MAIL_DOMAIN} address (sign-in codes are sent there)` });
  if (mailLocalPart && !(await addressAvailable(mailLocalPart, { ignoreInviteEmail: email, allowReserved: true }))) {
    return res.status(409).json({ error: `${mailLocalPart}@${MAIL_DOMAIN} is already taken` });
  }

  await pool.query(`DELETE FROM admin_invites WHERE email = $1 AND accepted_at IS NULL`, [email]);
  const { rows: [inv] } = await pool.query(
    `INSERT INTO admin_invites (email, name, permissions, mail_local_part, token_hash, invited_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6, now()) RETURNING id`,
    [email, name, permissions, mailLocalPart || null, `pending-${crypto.randomUUID()}`, req.user!.id]
  );
  const result = await issue(inv.id, req.user!.name || req.user!.email);
  res.status(201).json({ id: inv.id, email, ...result });
};

// POST /api/admin/staff/invites/:id/resend — new link (the old one stops working), new expiry
export const resendInvite = async (req: Request, res: Response) => {
  const { rowCount } = await pool.query(`SELECT 1 FROM admin_invites WHERE id = $1 AND accepted_at IS NULL`, [String(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'Invitation not found' });
  res.json(await issue(String(req.params.id), req.user!.name || req.user!.email));
};

// DELETE /api/admin/staff/invites/:id
export const revokeInvite = async (req: Request, res: Response) => {
  const { rowCount } = await pool.query(`DELETE FROM admin_invites WHERE id = $1 AND accepted_at IS NULL`, [String(req.params.id)]);
  if (!rowCount) return res.status(404).json({ error: 'Invitation not found' });
  res.json({ ok: true });
};

// ── Public: the invitee ──────────────────────────────────────────────────────

const findOpen = async (token: string, lock = false, client: { query: typeof pool.query } = pool) => {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { rows: [inv] } = await client.query(
    `SELECT * FROM admin_invites WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now() ${lock ? 'FOR UPDATE' : ''}`,
    [hashToken(token)]
  );
  return inv ?? null;
};

// GET /api/admin/invite?token=
export const getInvite = async (req: Request, res: Response) => {
  const inv = await findOpen(String(req.query.token ?? ''));
  if (!inv) return res.status(404).json({ error: 'This invitation link is invalid or has expired. Ask an administrator for a new one.' });
  res.json({ email: inv.email, name: inv.name, mailAddress: inv.mail_local_part ? `${inv.mail_local_part}@${MAIL_DOMAIN}` : null });
};

const acceptSchema = z.object({
  token: z.string(),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(10, 'Password must be at least 10 characters').max(200),
});

// POST /api/admin/invite/accept — creates (or upgrades) the account; the person then signs in normally.
export const acceptInvite = async (req: Request, res: Response) => {
  const parsed = acceptSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  const { token, name, password } = parsed.data;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inv = await findOpen(token, true, client);
    if (!inv) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'This invitation link is invalid or has expired. Ask an administrator for a new one.' }); }

    const { rows: [existing] } = await client.query(`SELECT id, role FROM admin_users WHERE email = $1 FOR UPDATE`, [inv.email]);
    if (existing && existing.role !== 'mail') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'This email already has an admin account. Sign in instead.' }); }

    const { rows: [user] } = existing
      ? await client.query(
          `UPDATE admin_users SET role = 'staff', name = $2, permissions = $3, password_hash = $4, signup_pending = false,
             requested_local_part = NULL, active = true, sessions_valid_after = now(), updated_at = now() WHERE id = $1 RETURNING id`,
          [existing.id, name, inv.permissions, hashPassword(password)]
        )
      : await client.query(
          `INSERT INTO admin_users (email, name, role, permissions, password_hash) VALUES ($1,$2,'staff',$3,$4) RETURNING id`,
          [inv.email, name, inv.permissions, hashPassword(password)]
        );

    let mailAddress: string | null = null;
    if (inv.mail_local_part) {
      const { rowCount: hasOwn } = await client.query(`SELECT 1 FROM mailboxes WHERE owner_id = $1 AND kind = 'personal'`, [user.id]);
      if (!hasOwn) {
        const r = await client.query(
          `INSERT INTO mailboxes (local_part, display_name, kind, owner_id) VALUES ($1,$2,'personal',$3) ON CONFLICT (local_part) DO NOTHING RETURNING id`,
          [inv.mail_local_part, name, user.id]
        );
        if (r.rowCount) mailAddress = `${inv.mail_local_part}@${MAIL_DOMAIN}`;
      }
    }
    await client.query(`UPDATE admin_invites SET accepted_at = now() WHERE id = $1`, [inv.id]);
    await client.query('COMMIT');
    res.json({ email: inv.email, mailAddress });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
};
