import { Request, Response } from 'express';
import { z } from 'zod';
import pool from '../config/postgres.js';
import { resolveUpload } from '../services/fileStorage.js';
import { hashPassword } from '../services/authService.js';
import { notifyUsers } from '../services/push.js';
import { sendMailSignupRequestEmail, sendMailSignupDecisionEmail } from '../services/emailService.js';
import {
  MAIL_DOMAIN, MAIL_APP_URL, addressAvailable, LIST_COLUMNS, LOCAL_PART_RE, MailError, accessibleMailboxes, canUseMailbox, deleteMessageFiles, ingest,
  isEmail, renderHtml, sendMail, verifyInboundSignature, SendInput,
} from '../services/mail.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const me = (req: Request) => req.user!;

const fail = (res: Response, e: unknown) => {
  if (e instanceof MailError) return res.status(e.status).json({ error: e.message });
  throw e;
};

/** Loads a message the signed-in person may see, or answers 404. */
const loadMessage = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) { res.status(404).json({ error: 'Message not found' }); return null; }
  const { rows: [m] } = await pool.query(`SELECT * FROM mail_messages WHERE id = $1`, [id]);
  if (!m || !(await canUseMailbox(me(req), m.mailbox_id))) { res.status(404).json({ error: 'Message not found' }); return null; }
  return m;
};

// ── Inbound (Cloudflare Email Worker) ────────────────────────────────────────

// POST /api/mail/inbound — body is the raw RFC 822 message; envelope and signature come in headers.
export const inbound = async (req: Request, res: Response) => {
  const raw = req.body;
  if (!Buffer.isBuffer(raw) || !raw.length) return res.status(400).json({ error: 'Expected a raw message body' });
  const to = String(req.header('x-mail-to') ?? '');
  const from = String(req.header('x-mail-from') ?? '');
  const ok = verifyInboundSignature(raw, String(req.header('x-mail-timestamp') ?? ''), to, from, String(req.header('x-mail-signature') ?? ''));
  if (!ok) return res.status(401).json({ error: 'Bad signature' });
  if (!isEmail(to.toLowerCase())) return res.status(400).json({ error: 'Bad recipient' });
  const result = await ingest(raw, to, from);
  res.json(result);
};

// ── Mailboxes and messages ───────────────────────────────────────────────────

// GET /api/mail/mailboxes — what this person can read and send as, with unread counts
export const listMailboxes = async (req: Request, res: Response) => {
  const mailboxes = await accessibleMailboxes(me(req));
  let unassigned: number | null = null;
  let requests = 0;
  if (me(req).role === 'admin') {
    const { rows } = await pool.query(
      `SELECT (SELECT COUNT(*) FILTER (WHERE NOT is_read) FROM mail_messages WHERE mailbox_id IS NULL AND folder = 'inbox')::int AS n,
              (SELECT COUNT(*) FROM admin_users WHERE signup_pending)::int AS r`
    );
    unassigned = rows[0].n;
    requests = rows[0].r;
  }
  res.json({ domain: MAIL_DOMAIN, mailboxes, unassigned, requests });
};

const listQuery = z.object({
  mailbox: z.string().default('all'),
  folder: z.enum(['inbox', 'sent', 'archive', 'trash', 'starred']).default('inbox'),
  q: z.string().trim().max(200).optional(),
  before: z.string().datetime({ offset: true }).optional(),
});

// GET /api/mail/messages?mailbox=<id|all|unassigned>&folder=&q=&before=
export const listMessages = async (req: Request, res: Response) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid query' });
  const { mailbox, folder, q, before } = parsed.data;
  const user = me(req);

  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };

  if (mailbox === 'unassigned') {
    if (user.role !== 'admin') return res.status(403).json({ error: 'Administrators only' });
    where.push('mailbox_id IS NULL');
  } else if (mailbox === 'all') {
    add('mailbox_id = ANY(?::uuid[])', (await accessibleMailboxes(user)).map((m) => m.id));
  } else {
    if (!UUID_RE.test(mailbox) || !(await canUseMailbox(user, mailbox))) return res.status(404).json({ error: 'Mailbox not found' });
    add('mailbox_id = ?', mailbox);
  }
  if (folder === 'starred') where.push(`starred AND folder <> 'trash'`);
  else add('folder = ?', folder);
  if (q) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    const n = `$${params.length}`;
    where.push(`(subject ILIKE ${n} OR from_addr ILIKE ${n} OR from_name ILIKE ${n} OR text_body ILIKE ${n} OR to_addrs::text ILIKE ${n})`);
  }
  // One row per conversation: its newest message in this view, with the count and whether any is unread/starred.
  let outer = '';
  if (before) { params.push(before); outer = `WHERE date < $${params.length}`; }
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT DISTINCT ON (thread_id) ${LIST_COLUMNS},
              COUNT(*) OVER w::int AS count, bool_and(is_read) OVER w AS "allRead", bool_or(starred) OVER w AS "anyStarred",
              bool_or(has_attachments) OVER w AS "anyAttachments"
       FROM mail_messages WHERE ${where.join(' AND ')}
       WINDOW w AS (PARTITION BY thread_id)
       ORDER BY thread_id, date DESC
     ) t ${outer} ORDER BY date DESC LIMIT 50`,
    params
  );
  for (const r of rows) {
    r.isRead = r.allRead; r.starred = r.anyStarred; r.hasAttachments = r.anyAttachments;
    delete r.allRead; delete r.anyStarred; delete r.anyAttachments;
  }
  res.json({ messages: rows, more: rows.length === 50 });
};

// GET /api/mail/messages/:id — the message, its whole conversation and attachments. Marks it read.
export const getMessage = async (req: Request, res: Response) => {
  const m = await loadMessage(req, res);
  if (!m) return;
  // Opening a conversation reads all of it.
  await pool.query(`UPDATE mail_messages SET is_read = true WHERE thread_id = $1 AND mailbox_id IS NOT DISTINCT FROM $2 AND NOT is_read`, [m.thread_id, m.mailbox_id]);

  const { rows: thread } = await pool.query(
    `SELECT ${LIST_COLUMNS}, cc_addrs AS cc, bcc_addrs AS bcc, reply_to AS "replyTo", message_id AS "messageId", text_body AS text, html_body,
            (SELECT COALESCE(json_agg(json_build_object('id', a.id, 'filename', a.filename, 'mimeType', a.mime_type, 'size', a.size, 'inline', a.inline) ORDER BY a.filename), '[]')
             FROM mail_attachments a WHERE a.message_id = mail_messages.id) AS attachments,
            (SELECT COALESCE(u.name, u.email) FROM admin_users u WHERE u.id = mail_messages.sent_by) AS "sentBy"
     FROM mail_messages WHERE thread_id = $1 AND mailbox_id IS NOT DISTINCT FROM $2 AND (folder <> 'trash' OR id = $3)
     ORDER BY date LIMIT 100`,
    [m.thread_id, m.mailbox_id, m.id]
  );
  for (const t of thread) {
    t.html = await renderHtml(t.id, t.html_body, t.text);
    delete t.html_body;
    if (t.id === m.id) t.isRead = true;
  }
  res.json({ id: m.id, thread });
};

const patchSchema = z.object({
  isRead: z.boolean().optional(),
  starred: z.boolean().optional(),
  folder: z.enum(['inbox', 'archive', 'trash']).optional(),
  /** Administrators move unassigned mail into a mailbox. */
  mailboxId: z.string().regex(UUID_RE).optional(),
  /** Apply to every message of the conversation in this mailbox. */
  thread: z.boolean().default(false),
});

// PATCH /api/mail/messages/:id
export const updateMessage = async (req: Request, res: Response) => {
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  const m = await loadMessage(req, res);
  if (!m) return;
  const { isRead, starred, folder, mailboxId, thread } = parsed.data;

  if (mailboxId) {
    if (m.mailbox_id !== null || !(await canUseMailbox(me(req), mailboxId))) return res.status(403).json({ error: 'Only unassigned mail can be moved to a mailbox' });
    await pool.query(`UPDATE mail_messages SET mailbox_id = $2 WHERE thread_id = $1 AND mailbox_id IS NULL`, [m.thread_id, mailboxId]);
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  if (isRead !== undefined) { params.push(isRead); sets.push(`is_read = $${params.length}`); }
  if (starred !== undefined) { params.push(starred); sets.push(`starred = $${params.length}`); }
  // Sent mail goes back to "sent" when restored, not to the inbox.
  if (folder) { params.push(folder); sets.push(`folder = CASE WHEN $${params.length} = 'inbox' AND direction = 'out' THEN 'sent' ELSE $${params.length} END`); }
  if (sets.length) {
    const target = thread
      ? `thread_id = $${params.length + 1} AND mailbox_id IS NOT DISTINCT FROM $${params.length + 2}`
      : `id = $${params.length + 1}`;
    params.push(thread ? m.thread_id : m.id);
    if (thread) params.push(mailboxId ?? m.mailbox_id);
    await pool.query(`UPDATE mail_messages SET ${sets.join(', ')} WHERE ${target}`, params);
  }
  res.json({ ok: true });
};

// DELETE /api/mail/messages/:id — permanently deletes a message that is already in the trash
export const deleteMessage = async (req: Request, res: Response) => {
  const m = await loadMessage(req, res);
  if (!m) return;
  if (m.folder !== 'trash') return res.status(400).json({ error: 'Move it to the trash first' });
  await deleteMessageFiles([m.id]);
  await pool.query(`DELETE FROM mail_messages WHERE id = $1`, [m.id]);
  res.json({ ok: true });
};

// POST /api/mail/trash/empty  { mailbox }
export const emptyTrash = async (req: Request, res: Response) => {
  const mailbox = String(req.body?.mailbox ?? '');
  const user = me(req);
  let ids: string[];
  if (mailbox === 'unassigned') {
    if (user.role !== 'admin') return res.status(403).json({ error: 'Administrators only' });
    ids = (await pool.query(`SELECT id FROM mail_messages WHERE mailbox_id IS NULL AND folder = 'trash'`)).rows.map((r) => r.id);
  } else {
    const allowed = mailbox === 'all' ? (await accessibleMailboxes(user)).map((m) => m.id) : UUID_RE.test(mailbox) && (await canUseMailbox(user, mailbox)) ? [mailbox] : [];
    ids = (await pool.query(`SELECT id FROM mail_messages WHERE mailbox_id = ANY($1::uuid[]) AND folder = 'trash'`, [allowed])).rows.map((r) => r.id);
  }
  await deleteMessageFiles(ids);
  await pool.query(`DELETE FROM mail_messages WHERE id = ANY($1::uuid[])`, [ids]);
  res.json({ deleted: ids.length });
};

// GET /api/mail/attachments/:id
export const downloadAttachment = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Not found' });
  const { rows: [a] } = await pool.query(
    `SELECT a.filename, a.mime_type, a.stored_name, m.mailbox_id FROM mail_attachments a JOIN mail_messages m ON m.id = a.message_id WHERE a.id = $1`,
    [id]
  );
  if (!a || !(await canUseMailbox(me(req), a.mailbox_id))) return res.status(404).json({ error: 'Not found' });
  const file = resolveUpload('mail', a.stored_name);
  if (!file) return res.status(404).json({ error: 'Not found' });
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  // Always a download: a received file is never rendered on our origin.
  res.download(file, a.filename, { headers: { 'Content-Type': 'application/octet-stream' } });
};

// ── Sending ──────────────────────────────────────────────────────────────────

const addressList = z.array(z.string().trim().toLowerCase()).max(50).default([]);
const sendSchema = z.object({
  mailboxId: z.string().regex(UUID_RE),
  to: addressList,
  cc: addressList,
  bcc: addressList,
  subject: z.string().trim().max(500).default(''),
  text: z.string().max(200000).default(''),
  replyTo: z.string().regex(UUID_RE).optional(),
  forwardOf: z.string().regex(UUID_RE).optional(),
});

// POST /api/mail/send — multipart: "data" (JSON) and any number of "files"
export const send = async (req: Request, res: Response) => {
  let data: unknown;
  try { data = JSON.parse(String(req.body?.data ?? '{}')); } catch { return res.status(400).json({ error: 'Invalid request' }); }
  const parsed = sendSchema.safeParse(data);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  const files = ((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => ({
    filename: Buffer.from(f.originalname, 'latin1').toString('utf8'), // multer reads names as latin1
    mime: f.mimetype || 'application/octet-stream',
    content: f.buffer,
  }));
  try {
    const input = parsed.data as Omit<SendInput, 'files'>; // non-strict tsconfig widens zod output to optional
    const saved = await sendMail(me(req), { ...input, subject: input.subject || '(no subject)', files });
    res.status(201).json(saved);
  } catch (e) { fail(res, e); }
};

// ── Administration: mailboxes, owners, delegation, forwarding ────────────────

// GET /api/mail/admin/mailboxes
export const adminListMailboxes = async (_req: Request, res: Response) => {
  const { rows: mailboxes } = await pool.query(
    `SELECT m.id, m.local_part AS "localPart", m.display_name AS "displayName", m.kind, m.owner_id AS "ownerId", m.forward_to AS "forwardTo",
            COALESCE((SELECT array_agg(user_id) FROM mailbox_members WHERE mailbox_id = m.id), '{}') AS "memberIds"
     FROM mailboxes m ORDER BY m.kind, m.local_part`
  );
  const { rows: users } = await pool.query(`SELECT id, COALESCE(name, email) AS name, email, role FROM admin_users WHERE active AND NOT signup_pending ORDER BY COALESCE(name, email)`);
  res.json({ domain: MAIL_DOMAIN, mailboxes, users });
};

const mailboxSchema = z.object({
  localPart: z.string().trim().toLowerCase().regex(LOCAL_PART_RE, 'Use letters, numbers, dots, dashes or underscores'),
  displayName: z.string().trim().min(1).max(100),
  kind: z.enum(['personal', 'shared']),
  ownerId: z.string().regex(UUID_RE).nullable().default(null),
  memberIds: z.array(z.string().regex(UUID_RE)).max(100).default([]),
  forwardTo: z.array(z.string().trim().toLowerCase()).max(10).default([]),
});

const saveMailbox = async (id: string | null, body: unknown, res: Response) => {
  const parsed = mailboxSchema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  const d = parsed.data;
  if (d.kind === 'personal' && !d.ownerId) return res.status(400).json({ error: 'Choose who this address belongs to' });
  const badForward = d.forwardTo.find((a) => !isEmail(a));
  if (badForward) return res.status(400).json({ error: `Not a valid forwarding address: ${badForward}` });
  if (d.forwardTo.some((a) => a.endsWith(`@${MAIL_DOMAIN}`))) return res.status(400).json({ error: `Forward to an outside address, not @${MAIL_DOMAIN}` });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const values = [d.localPart, d.displayName, d.kind, d.kind === 'personal' ? d.ownerId : null, d.forwardTo];
    const { rows: [mb] } = id
      ? await client.query(`UPDATE mailboxes SET local_part = $1, display_name = $2, kind = $3, owner_id = $4, forward_to = $5 WHERE id = $6 RETURNING id`, [...values, id])
      : await client.query(`INSERT INTO mailboxes (local_part, display_name, kind, owner_id, forward_to) VALUES ($1,$2,$3,$4,$5) RETURNING id`, values);
    if (!mb) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Mailbox not found' }); }
    await client.query(`DELETE FROM mailbox_members WHERE mailbox_id = $1`, [mb.id]);
    if (d.kind === 'shared' && d.memberIds.length) {
      await client.query(`INSERT INTO mailbox_members (mailbox_id, user_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [mb.id, d.memberIds]);
    }
    await client.query('COMMIT');
    res.status(id ? 200 : 201).json({ id: mb.id });
  } catch (e) {
    await client.query('ROLLBACK');
    if ((e as { code?: string }).code === '23505') return res.status(409).json({ error: `${d.localPart}@${MAIL_DOMAIN} already exists` });
    if ((e as { code?: string }).code === '23503') return res.status(400).json({ error: 'Unknown staff member' });
    throw e;
  } finally {
    client.release();
  }
};

// POST /api/mail/admin/mailboxes
export const adminCreateMailbox = (req: Request, res: Response) => saveMailbox(null, req.body, res);

// PUT /api/mail/admin/mailboxes/:id
export const adminUpdateMailbox = (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Mailbox not found' });
  return saveMailbox(id, req.body, res);
};

// DELETE /api/mail/admin/mailboxes/:id — its mail moves to the unassigned catch-all, nothing is lost
export const adminDeleteMailbox = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) return res.status(404).json({ error: 'Mailbox not found' });
  const { rowCount } = await pool.query(`DELETE FROM mailboxes WHERE id = $1`, [id]);
  if (!rowCount) return res.status(404).json({ error: 'Mailbox not found' });
  res.json({ ok: true });
};

// ── Mail sign-up (self service, approved by an administrator) ────────────────

const signupSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name').max(120),
  localPart: z.string().trim().toLowerCase().min(3, 'The address needs at least 3 characters').regex(LOCAL_PART_RE, 'Use letters, numbers, dots, dashes or underscores'),
  email: z.string().trim().email('Enter a valid personal email').toLowerCase(),
  password: z.string().min(10, 'Password must be at least 10 characters').max(200),
});

// GET /api/mail/signup/check?localPart= — is the address free to request?
export const signupCheck = async (req: Request, res: Response) => {
  const lp = String(req.query.localPart ?? '').trim().toLowerCase();
  res.json({ domain: MAIL_DOMAIN, available: lp.length >= 3 && (await addressAvailable(lp)) });
};

// POST /api/mail/signup — public. Creates a pending Mail-only account and tells the administrators.
export const signup = async (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.errors[0]?.message ?? 'Invalid request' });
  const { name, localPart, email, password } = parsed.data;
  if (email.endsWith(`@${MAIL_DOMAIN}`)) return res.status(400).json({ error: 'Use a personal email you can already read (sign-in codes are sent there)' });
  if (!(await addressAvailable(localPart))) return res.status(409).json({ error: `${localPart}@${MAIL_DOMAIN} is not available. Try another.` });

  const { rows: [existing] } = await pool.query(`SELECT signup_pending FROM admin_users WHERE email = $1`, [email]);
  if (existing) {
    return res.status(409).json({ error: existing.signup_pending ? 'You have already asked for an account with this email. An administrator will review it.' : 'This email already has an account. Sign in instead.' });
  }
  await pool.query(
    `INSERT INTO admin_users (email, name, role, permissions, password_hash, signup_pending, requested_local_part)
     VALUES ($1,$2,'mail','{}',$3,true,$4)`,
    [email, name, hashPassword(password), localPart]
  );

  const { rows: admins } = await pool.query(`SELECT id, email FROM admin_users WHERE role = 'admin' AND active`);
  const address = `${localPart}@${MAIL_DOMAIN}`;
  notifyUsers(admins.map((a) => a.id), { title: 'Mail account request', body: `${name} asks for ${address}`, url: `${MAIL_APP_URL}/?settings=1`, tag: 'mail-signup' }).catch(() => {});
  sendMailSignupRequestEmail({ to: admins.map((a) => a.email), name, email, address, reviewUrl: `${MAIL_APP_URL}/?settings=1` })
    .catch((e) => console.error('[mail signup] admin email failed:', (e as Error).message));
  res.status(201).json({ address });
};

// GET /api/mail/admin/accounts — pending requests and approved Mail-only accounts
export const adminListAccounts = async (_req: Request, res: Response) => {
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.signup_pending AS pending, u.requested_local_part AS "requestedLocalPart", u.created_at AS "createdAt", u.active,
            (SELECT local_part FROM mailboxes m WHERE m.owner_id = u.id AND m.kind = 'personal' ORDER BY m.created_at LIMIT 1) AS "localPart"
     FROM admin_users u WHERE u.role = 'mail' ORDER BY u.signup_pending DESC, u.created_at DESC`
  );
  res.json({ domain: MAIL_DOMAIN, accounts: rows });
};

const loadMailAccount = async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (!UUID_RE.test(id)) { res.status(404).json({ error: 'Account not found' }); return null; }
  const { rows: [u] } = await pool.query(`SELECT id, name, email, signup_pending, requested_local_part FROM admin_users WHERE id = $1 AND role = 'mail'`, [id]);
  if (!u) { res.status(404).json({ error: 'Account not found' }); return null; }
  return u;
};

// POST /api/mail/admin/accounts/:id/approve  { localPart? } — the administrator may change the address
export const adminApproveAccount = async (req: Request, res: Response) => {
  const u = await loadMailAccount(req, res);
  if (!u) return;
  if (!u.signup_pending) return res.status(400).json({ error: 'Already approved' });
  const localPart = String(req.body?.localPart ?? u.requested_local_part ?? '').trim().toLowerCase();
  if (!(await addressAvailable(localPart, { allowReserved: true, ignoreUserId: u.id }))) {
    return res.status(409).json({ error: `${localPart}@${MAIL_DOMAIN} is not available` });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO mailboxes (local_part, display_name, kind, owner_id) VALUES ($1,$2,'personal',$3)`, [localPart, u.name ?? localPart, u.id]);
    await client.query(`UPDATE admin_users SET signup_pending = false, requested_local_part = NULL, updated_at = now() WHERE id = $1`, [u.id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    if ((e as { code?: string }).code === '23505') return res.status(409).json({ error: `${localPart}@${MAIL_DOMAIN} is not available` });
    throw e;
  } finally {
    client.release();
  }
  const address = `${localPart}@${MAIL_DOMAIN}`;
  sendMailSignupDecisionEmail({ to: u.email, name: u.name ?? '', approved: true, address, appUrl: MAIL_APP_URL })
    .catch((e) => console.error('[mail signup] approval email failed:', (e as Error).message));
  res.json({ address });
};

// POST /api/mail/admin/accounts/:id/reject — deletes the pending request
export const adminRejectAccount = async (req: Request, res: Response) => {
  const u = await loadMailAccount(req, res);
  if (!u) return;
  if (!u.signup_pending) return res.status(400).json({ error: 'This account is already approved; remove it instead' });
  await pool.query(`DELETE FROM admin_users WHERE id = $1`, [u.id]);
  sendMailSignupDecisionEmail({ to: u.email, name: u.name ?? '', approved: false, appUrl: MAIL_APP_URL })
    .catch((e) => console.error('[mail signup] rejection email failed:', (e as Error).message));
  res.json({ ok: true });
};

// DELETE /api/mail/admin/accounts/:id — removes an approved Mail-only account; its mail moves to Unassigned
export const adminRemoveAccount = async (req: Request, res: Response) => {
  const u = await loadMailAccount(req, res);
  if (!u) return;
  await pool.query(`DELETE FROM mailboxes WHERE owner_id = $1 AND kind = 'personal'`, [u.id]);
  await pool.query(`DELETE FROM admin_users WHERE id = $1`, [u.id]);
  res.json({ ok: true });
};
