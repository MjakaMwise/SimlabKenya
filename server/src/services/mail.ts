import crypto from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { simpleParser, AddressObject, Attachment } from 'mailparser';
import pool from '../config/postgres.js';
import { getClient } from '../config/email.js';
import { saveUpload, resolveUpload } from './fileStorage.js';
import { notifyUsers } from './push.js';
import { esc } from './emailTemplate.js';

// Every mailbox is an address on this domain. Receiving goes through Cloudflare Email Routing (an Email Worker
// posts the raw message to /api/mail/inbound); sending goes through Resend, where this domain is verified.
export const MAIL_DOMAIN = (process.env.MAIL_DOMAIN || 'simlabkenya.co.ke').toLowerCase();
export const MAIL_APP_URL = (process.env.MAIL_APP_URL || `https://mail.${MAIL_DOMAIN}`).replace(/\/$/, '');

export const MAX_RECIPIENTS = 50; // Resend's per-email limit
export const MAX_SEND_BYTES = 20 * 1024 * 1024;

export type MailUser = { id: string; role: 'admin' | 'staff' | 'mail' };
export type Addr = { address: string; name?: string };

const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;
export const isEmail = (v: string) => v.length <= 254 && EMAIL_RE.test(v);
export const LOCAL_PART_RE = /^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/;

// Addresses people cannot claim for themselves at sign-up (administrators can still create them).
const RESERVED_LOCAL_PARTS = new Set([
  'abuse', 'accounts', 'admin', 'administrator', 'billing', 'careers', 'ceo', 'contact', 'director', 'finance', 'hello', 'help',
  'hostmaster', 'hr', 'info', 'jobs', 'mail', 'mailer-daemon', 'marketing', 'media', 'no-reply', 'noreply', 'notifications', 'office',
  'postmaster', 'press', 'root', 'sales', 'security', 'simlab', 'simlabkenya', 'staff', 'support', 'team', 'verify', 'webmaster',
]);

/** Is this local part free: no mailbox, no pending sign-up and no open invitation holding it? */
export const addressAvailable = async (
  localPart: string,
  opts: { allowReserved?: boolean; ignoreInviteEmail?: string; ignoreUserId?: string } = {}
): Promise<boolean> => {
  if (!LOCAL_PART_RE.test(localPart)) return false;
  if (!opts.allowReserved && RESERVED_LOCAL_PARTS.has(localPart)) return false;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM mailboxes WHERE local_part = $1
     UNION ALL SELECT 1 FROM admin_users WHERE signup_pending AND requested_local_part = $1 AND id IS DISTINCT FROM $2::uuid
     UNION ALL SELECT 1 FROM admin_invites WHERE accepted_at IS NULL AND expires_at > now() AND mail_local_part = $1 AND email IS DISTINCT FROM $3`,
    [localPart, opts.ignoreUserId ?? null, opts.ignoreInviteEmail ?? null]
  );
  return !rowCount;
};

// ── Access ────────────────────────────────────────────────────────────────────
// Personal mailboxes: the owner only (administrators included: they cannot read someone else's personal mail).
// Shared mailboxes: delegated members and all administrators. Unassigned mail: administrators.

const ACCESS_SQL = `(m.kind = 'personal' AND m.owner_id = $1)
  OR (m.kind = 'shared' AND ($2 OR EXISTS (SELECT 1 FROM mailbox_members mm WHERE mm.mailbox_id = m.id AND mm.user_id = $1)))`;

export const accessibleMailboxes = async (user: MailUser) => {
  const { rows } = await pool.query(
    `SELECT m.id, m.local_part AS "localPart", m.display_name AS "displayName", m.kind,
            (SELECT COUNT(*)::int FROM mail_messages x WHERE x.mailbox_id = m.id AND x.folder = 'inbox' AND NOT x.is_read) AS unread
     FROM mailboxes m WHERE ${ACCESS_SQL}
     ORDER BY (m.kind = 'personal') DESC, m.local_part`,
    [user.id, user.role === 'admin']
  );
  return rows.map((r) => ({ ...r, address: `${r.localPart}@${MAIL_DOMAIN}` })) as {
    id: string; localPart: string; displayName: string; kind: 'personal' | 'shared'; unread: number; address: string;
  }[];
};

export const canUseMailbox = async (user: MailUser, mailboxId: string | null): Promise<boolean> => {
  if (mailboxId === null) return user.role === 'admin';
  const { rowCount } = await pool.query(`SELECT 1 FROM mailboxes m WHERE m.id = $3 AND (${ACCESS_SQL})`, [user.id, user.role === 'admin', mailboxId]);
  return !!rowCount;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const stripBrackets = (id: string) => id.trim().replace(/^<|>$/g, '');
const ids = (v: string | string[] | undefined): string[] =>
  (Array.isArray(v) ? v : v ? v.split(/\s+/) : []).map(stripBrackets).filter(Boolean).slice(-30);

const addrs = (v: AddressObject | AddressObject[] | undefined): Addr[] =>
  (Array.isArray(v) ? v : v ? [v] : [])
    .flatMap((o) => o.value)
    .filter((a) => a.address)
    .map((a) => ({ address: a.address!.toLowerCase(), ...(a.name ? { name: a.name } : {}) }));

export const baseSubject = (s: string) => s.replace(/^\s*((re|fw|fwd|aw|sv|wg)\s*(\[\d+\])?\s*:\s*)+/i, '').trim().toLowerCase();

const snippetOf = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 180);

const htmlToText = (html: string) =>
  html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|h\d|li)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

/** Plain text from the composer to simple HTML: escaped, paragraphs kept, links clickable, "> " lines quoted. */
export const textToHtml = (text: string): string => {
  const linkify = (s: string) => s.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}">${u}</a>`);
  const out: string[] = [];
  let quote: string[] = [];
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote style="margin:0 0 0 .8ex;border-left:2px solid #ccc;padding-left:1ex;color:#555">${quote.join('<br>')}</blockquote>`);
    quote = [];
  };
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('>')) { quote.push(linkify(esc(line.replace(/^>\s?/, '')))); continue; }
    flushQuote();
    out.push(line ? `${linkify(esc(line))}<br>` : '<br>');
  }
  flushQuote();
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">${out.join('\n')}</div>`;
};

/** Thread of an existing message this one answers, by Message-ID headers first, then by subject and correspondent. */
const findThread = async (mailboxId: string | null, refIds: string[], subject: string, counterpart: string): Promise<string | null> => {
  if (refIds.length) {
    const { rows } = await pool.query(
      `SELECT thread_id FROM mail_messages WHERE mailbox_id IS NOT DISTINCT FROM $1 AND message_id = ANY($2::text[]) ORDER BY date DESC LIMIT 1`,
      [mailboxId, refIds]
    );
    if (rows[0]) return rows[0].thread_id;
  }
  const base = baseSubject(subject);
  if (!base || base === subject.trim().toLowerCase()) return null; // only replies ("Re: …") join by subject
  const { rows } = await pool.query(
    `SELECT thread_id, subject FROM mail_messages
     WHERE mailbox_id IS NOT DISTINCT FROM $1 AND date > now() - interval '90 days'
       AND (from_addr = $2 OR to_addrs @> $3::jsonb OR cc_addrs @> $3::jsonb)
     ORDER BY date DESC LIMIT 200`,
    [mailboxId, counterpart, JSON.stringify([{ address: counterpart }])]
  );
  return rows.find((r) => baseSubject(r.subject) === base)?.thread_id ?? null;
};

const saveAttachments = async (messageId: string, list: { filename: string; mime: string; content: Buffer; contentId?: string | null; inline?: boolean }[]) => {
  for (const a of list) {
    const stored = await saveUpload('mail', a.content, a.filename);
    await pool.query(
      `INSERT INTO mail_attachments (message_id, filename, mime_type, size, stored_name, content_id, inline) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [messageId, a.filename.slice(0, 255), a.mime.slice(0, 127), a.content.length, stored, a.contentId ? stripBrackets(a.contentId) : null, !!a.inline]
    );
  }
};

// ── Inbound ───────────────────────────────────────────────────────────────────

/** HMAC-SHA256 over "<timestamp>.<to>.<from>." followed by the raw message, keyed with MAIL_INBOUND_SECRET. */
export const verifyInboundSignature = (raw: Buffer, ts: string, to: string, from: string, signature: string): boolean => {
  const secret = process.env.MAIL_INBOUND_SECRET;
  if (!secret || !/^\d{10}$/.test(ts) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${ts}.${to}.${from}.`).update(raw).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
};

/** Stores one delivered message. Returns the addresses the Worker should still forward a copy to. */
export const ingest = async (raw: Buffer, envelopeTo: string, envelopeFrom: string): Promise<{ id: string; duplicate: boolean; forward: string[] }> => {
  const parsed = await simpleParser(raw, { skipImageLinks: true, skipTextLinks: true });
  const deliveredTo = envelopeTo.trim().toLowerCase();
  const [local, domain] = deliveredTo.split('@');
  const localPart = (local ?? '').split('+')[0]; // name+tag@ lands in name@

  const { rows: mbRows } = await pool.query(
    `SELECT id, local_part, forward_to, owner_id, kind FROM mailboxes WHERE local_part = $1 AND $2 = $3`,
    [localPart, domain ?? '', MAIL_DOMAIN]
  );
  const mailbox = mbRows[0] ?? null;
  const mailboxId: string | null = mailbox?.id ?? null;

  const messageId = parsed.messageId ? stripBrackets(parsed.messageId) : `${crypto.randomUUID()}@generated.${MAIL_DOMAIN}`;
  const dup = await pool.query(`SELECT id FROM mail_messages WHERE direction = 'in' AND delivered_to = $1 AND message_id = $2`, [deliveredTo, messageId]);
  if (dup.rows[0]) return { id: dup.rows[0].id, duplicate: true, forward: mailbox?.forward_to ?? [] };

  const from = addrs(parsed.from)[0] ?? { address: envelopeFrom.toLowerCase() };
  const inReplyTo = parsed.inReplyTo ? stripBrackets(parsed.inReplyTo) : null;
  const refs = ids(parsed.references);
  const subject = (parsed.subject ?? '').slice(0, 998);
  const html = typeof parsed.html === 'string' ? parsed.html : null;
  const text = parsed.text ?? (html ? htmlToText(html) : '');
  const files = (parsed.attachments as Attachment[]).filter((a) => a.content?.length);
  const date = parsed.date && !isNaN(parsed.date.getTime()) && parsed.date.getTime() < Date.now() + 86400000 ? parsed.date : new Date();

  const threadId = (await findThread(mailboxId, [...(inReplyTo ? [inReplyTo] : []), ...refs], subject, from.address)) ?? crypto.randomUUID();
  const client = await pool.connect();
  let id: string;
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO mail_messages (mailbox_id, delivered_to, folder, direction, thread_id, message_id, in_reply_to, refs,
         from_addr, from_name, reply_to, to_addrs, cc_addrs, subject, text_body, html_body, snippet, has_attachments, date)
       VALUES ($1,$2,'inbox','in',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT DO NOTHING RETURNING id`,
      [mailboxId, deliveredTo, threadId, messageId, inReplyTo, refs, from.address, from.name ?? null,
       addrs(parsed.replyTo)[0]?.address ?? null, JSON.stringify(addrs(parsed.to)), JSON.stringify(addrs(parsed.cc)),
       subject, text, html, snippetOf(text), files.some((f) => f.contentDisposition !== 'inline'), date]
    );
    await client.query('COMMIT');
    if (!ins.rows[0]) return { id: '', duplicate: true, forward: mailbox?.forward_to ?? [] }; // lost a race with a retry
    id = ins.rows[0].id;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }

  await saveAttachments(id, files.map((f) => ({
    filename: f.filename || `attachment${f.contentType === 'message/rfc822' ? '.eml' : ''}`,
    mime: f.contentType || 'application/octet-stream',
    content: f.content,
    contentId: f.contentId ?? f.cid ?? null,
    inline: f.contentDisposition === 'inline' || !!f.related,
  })));

  // Tell the people who can read it. Personal: the owner. Shared: members and admins. Unassigned: admins.
  const { rows: who } = mailbox?.kind === 'personal'
    ? { rows: mailbox.owner_id ? [{ id: mailbox.owner_id }] : [] }
    : await pool.query(
        `SELECT id FROM admin_users WHERE active AND (role = 'admin' OR id IN (SELECT user_id FROM mailbox_members WHERE mailbox_id = $1))`,
        [mailboxId]
      );
  notifyUsers(who.map((r) => r.id), {
    title: `${from.name || from.address} → ${mailbox ? `${mailbox.local_part}@` : deliveredTo}`,
    body: subject || '(no subject)',
    url: `${MAIL_APP_URL}/?m=${id}`,
    tag: `mail-${threadId}`,
  }).catch(() => {});

  return { id, duplicate: false, forward: mailbox?.forward_to ?? [] };
};

// ── Reading ───────────────────────────────────────────────────────────────────

export const LIST_COLUMNS = `id, mailbox_id AS "mailboxId", thread_id AS "threadId", folder, direction, delivered_to AS "deliveredTo",
  from_addr AS "fromAddr", from_name AS "fromName", to_addrs AS "to", subject, snippet, date, is_read AS "isRead",
  starred, has_attachments AS "hasAttachments"`;

/** The message as an HTML document for a sandboxed iframe: inline cid: images become data: URIs. */
export const renderHtml = async (messageId: string, html: string | null, text: string | null): Promise<string> => {
  if (!html) return textToHtml(text ?? '');
  // The viewer's iframe runs no scripts; also drop meta refresh, which could navigate it elsewhere.
  html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi, '');
  const { rows } = await pool.query(
    `SELECT content_id, mime_type, stored_name FROM mail_attachments WHERE message_id = $1 AND content_id IS NOT NULL AND size < 3000000 AND mime_type LIKE 'image/%'`,
    [messageId]
  );
  let out = html;
  for (const r of rows) {
    const file = resolveUpload('mail', r.stored_name);
    if (!file) continue;
    const data = await readFile(file).catch(() => null);
    if (!data) continue;
    const cid = String(r.content_id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`cid:${cid}`, 'gi'), `data:${r.mime_type};base64,${data.toString('base64')}`);
  }
  return out;
};

export const deleteMessageFiles = async (messageIds: string[]) => {
  if (!messageIds.length) return;
  const { rows } = await pool.query(`SELECT stored_name FROM mail_attachments WHERE message_id = ANY($1::uuid[])`, [messageIds]);
  for (const r of rows) {
    const file = resolveUpload('mail', r.stored_name);
    if (file) await unlink(file).catch(() => {});
  }
};

// ── Sending ───────────────────────────────────────────────────────────────────

export interface SendInput {
  mailboxId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  /** Our id of the message being answered: sets In-Reply-To/References and keeps the thread. */
  replyTo?: string;
  /** Our id of a message whose attachments are sent again (forwarding). */
  forwardOf?: string;
  files: { filename: string; mime: string; content: Buffer }[];
}

export class MailError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export const sendMail = async (user: MailUser & { name: string | null }, input: SendInput) => {
  if (!(await canUseMailbox(user, input.mailboxId))) throw new MailError('You cannot send from that address', 403);
  const { rows: [mb] } = await pool.query(`SELECT id, local_part, display_name FROM mailboxes WHERE id = $1`, [input.mailboxId]);
  if (!mb) throw new MailError('Mailbox not found', 404);

  const all = [...input.to, ...input.cc, ...input.bcc];
  const bad = all.find((a) => !isEmail(a));
  if (bad) throw new MailError(`Not a valid email address: ${bad}`);
  if (!input.to.length && !input.cc.length && !input.bcc.length) throw new MailError('Add at least one recipient');
  if (all.length > MAX_RECIPIENTS) throw new MailError(`At most ${MAX_RECIPIENTS} recipients per email`);

  let parent: { thread_id: string; message_id: string | null; refs: string[] } | undefined;
  if (input.replyTo) {
    const { rows } = await pool.query(`SELECT thread_id, message_id, refs, mailbox_id FROM mail_messages WHERE id = $1`, [input.replyTo]);
    if (rows[0] && (await canUseMailbox(user, rows[0].mailbox_id))) parent = rows[0];
  }

  const files = [...input.files];
  if (input.forwardOf) {
    const { rows: [orig] } = await pool.query(`SELECT mailbox_id FROM mail_messages WHERE id = $1`, [input.forwardOf]);
    if (orig && (await canUseMailbox(user, orig.mailbox_id))) {
      const { rows } = await pool.query(`SELECT filename, mime_type, stored_name FROM mail_attachments WHERE message_id = $1 AND NOT inline`, [input.forwardOf]);
      for (const r of rows) {
        const path = resolveUpload('mail', r.stored_name);
        const content = path && (await readFile(path).catch(() => null));
        if (content) files.push({ filename: r.filename, mime: r.mime_type, content });
      }
    }
  }
  if (files.reduce((n, f) => n + f.content.length, 0) > MAX_SEND_BYTES) throw new MailError('Attachments are too large (20 MB in total at most)');

  const fromAddr = `${mb.local_part}@${MAIL_DOMAIN}`;
  const html = textToHtml(input.text);
  const headers: Record<string, string> = {};
  const refs = parent ? [...parent.refs, ...(parent.message_id ? [parent.message_id] : [])].slice(-20) : [];
  if (parent?.message_id) headers['In-Reply-To'] = `<${parent.message_id}>`;
  if (refs.length) headers['References'] = refs.map((r) => `<${r}>`).join(' ');

  const { data, error } = await getClient().emails.send({
    from: `${mb.display_name.replace(/["<>\r\n]/g, '')} <${fromAddr}>`,
    to: input.to,
    ...(input.cc.length && { cc: input.cc }),
    ...(input.bcc.length && { bcc: input.bcc }),
    subject: input.subject,
    html,
    text: input.text,
    ...(Object.keys(headers).length && { headers }),
    ...(files.length && { attachments: files.map((f) => ({ filename: f.filename, content: f.content, contentType: f.mime })) }),
  });
  if (error || !data) throw new MailError(`Could not send: ${error?.message ?? 'no response from Resend'}`, 502);

  const toJson = (list: string[]) => JSON.stringify(list.map((address) => ({ address })));
  const { rows: [saved] } = await pool.query(
    `INSERT INTO mail_messages (mailbox_id, delivered_to, folder, direction, thread_id, message_id, in_reply_to, refs,
       from_addr, from_name, to_addrs, cc_addrs, bcc_addrs, subject, text_body, snippet, is_read, has_attachments, sent_by, resend_id)
     VALUES ($1,$2,'sent','out',$3,$4,$5,$6,$2,$7,$8,$9,$10,$11,$12,$13,true,$14,$15,$16) RETURNING id, thread_id AS "threadId"`,
    [mb.id, fromAddr, parent?.thread_id ?? crypto.randomUUID(), `${data.id}@resend.${MAIL_DOMAIN}`, parent?.message_id ?? null, refs,
     mb.display_name, toJson(input.to), toJson(input.cc), toJson(input.bcc), input.subject, input.text, snippetOf(input.text),
     files.length > 0, user.id, data.id]
  );
  await saveAttachments(saved.id, files.map((f) => ({ filename: f.filename, mime: f.mime, content: f.content })));
  return saved as { id: string; threadId: string };
};
