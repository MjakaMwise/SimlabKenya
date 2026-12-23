import express, { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { MAX_SEND_BYTES } from '../services/mail.js';
import {
  inbound, listMailboxes, listMessages, getMessage, updateMessage, deleteMessage, emptyTrash, downloadAttachment, send,
  adminListMailboxes, adminCreateMailbox, adminUpdateMailbox, adminDeleteMailbox,
} from '../controllers/mailController.js';

const router = Router();

// From the Cloudflare Email Worker, authenticated by its HMAC signature (no user session).
// Cloudflare caps messages at 25 MiB.
router.post('/inbound', express.raw({ type: () => true, limit: '30mb' }), inbound);

router.use(requireAuth);

const sendLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 200, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many emails sent this hour. Try again later.' } });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SEND_BYTES, files: 20, fieldSize: 1024 * 1024 } });

router.get('/mailboxes', listMailboxes);
router.get('/messages', listMessages);
router.get('/messages/:id', getMessage);
router.patch('/messages/:id', updateMessage);
router.delete('/messages/:id', deleteMessage);
router.post('/trash/empty', emptyTrash);
router.get('/attachments/:id', downloadAttachment);
router.post('/send', sendLimiter, upload.array('files', 20), send);

router.get('/admin/mailboxes', requireAdmin, adminListMailboxes);
router.post('/admin/mailboxes', requireAdmin, adminCreateMailbox);
router.put('/admin/mailboxes/:id', requireAdmin, adminUpdateMailbox);
router.delete('/admin/mailboxes/:id', requireAdmin, adminDeleteMailbox);

export default router;
