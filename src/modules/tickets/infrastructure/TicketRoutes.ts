import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AuthService } from '../../../shared/infrastructure/AuthService';
import {
  ticketActorAuth,
  ticketAdminAuth,
  ticketUserAuth,
} from '../../../shared/infrastructure/middlewares/authMiddleware';
import { TicketService, type TicketActor } from '../application/TicketService';
import {
  createTicketSchema,
  ticketHttpMessageSchema,
  ticketIdSchema,
  ticketStatusSchema,
} from './ticketSchemas';
import {
  resolveTicketAttachmentPath,
  saveTicketAttachments,
  uploadTicketAttachments,
} from './TicketAttachmentStorage';
import {
  emitNewTicketMessage,
  emitTicketCreatedNotification,
  emitTicketStatus,
  emitTicketUpdated,
} from './TicketSocket';

const router = Router();
const createLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true });
const actorFrom = (req: any): TicketActor => req.user as TicketActor;

function optionalMultipartUpload(req: Request, res: Response, next: NextFunction) {
  if (!req.is('multipart/form-data')) {
    return next();
  }
  const handler = uploadTicketAttachments.array('images', 4);
  return handler(req, res, (err: unknown) => {
    if (!err) return next();
    const code = (err as { code?: string })?.code;
    if (code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'ATTACHMENT_TOO_LARGE' });
    }
    if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'TOO_MANY_ATTACHMENTS' });
    }
    return res.status(400).json({ error: 'INVALID_ATTACHMENT' });
  });
}

function errorResponse(res: any, error: unknown) {
  const code = error instanceof Error ? error.message : 'TICKET_ERROR';
  const status =
    code === 'ORDER_NOT_FOUND' || code === 'TICKET_NOT_FOUND' || code === 'ATTACHMENT_NOT_FOUND'
      ? 404
      : code === 'OPEN_TICKET_LIMIT'
        ? 409
        : 400;
  return res.status(status).json({ error: code });
}

router.post('/', ticketActorAuth, createLimiter, async (req, res) => {
  const parsed = createTicketSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_TICKET' });
  try {
    const ticket = await TicketService.create(actorFrom(req), parsed.data);
    emitTicketUpdated(ticket);
    emitTicketCreatedNotification(ticket);
    return res.status(201).json(ticket);
  } catch (error) {
    return errorResponse(res, error);
  }
});

router.get('/me', ticketUserAuth, async (req, res) => {
  const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : undefined;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  return res.json(await TicketService.list(actorFrom(req), {
    ...(orderId ? { orderId } : {}),
    ...(status ? { status } : {}),
  }));
});

router.get('/admin', ticketAdminAuth, async (req, res) => {
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : undefined;
  const orderId = typeof req.query.orderId === 'string' ? req.query.orderId : undefined;
  return res.json(await TicketService.list(actorFrom(req), {
    ...(status ? { status } : {}),
    ...(search ? { search } : {}),
    ...(orderId ? { orderId } : {}),
  }));
});

router.patch('/admin/:id/status', ticketAdminAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const idResult = ticketIdSchema.safeParse(id);
  const bodyResult = ticketStatusSchema.safeParse(req.body);
  if (!idResult.success || !bodyResult.success) return res.status(400).json({ error: 'INVALID_STATUS' });
  try {
    const ticket = await TicketService.setStatus(idResult.data, actorFrom(req).id, bodyResult.data.status);
    emitTicketStatus(ticket);
    return res.json(ticket);
  } catch (error) {
    return errorResponse(res, error);
  }
});

router.post('/socket-token', ticketActorAuth, (req, res) => {
  const actor = actorFrom(req);
  return res.json({
    token: AuthService.generateSocketToken({ id: actor.id, role: actor.role }),
    expiresIn: 120,
  });
});

router.get('/:id', ticketActorAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = ticketIdSchema.safeParse(id);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_TICKET' });
  try {
    return res.json(await TicketService.get(parsed.data, actorFrom(req)));
  } catch (error) {
    return errorResponse(res, error);
  }
});

router.get('/:id/messages', ticketActorAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = ticketIdSchema.safeParse(id);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_TICKET' });
  const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
  try {
    return res.json(await TicketService.messages(parsed.data, actorFrom(req), cursor));
  } catch (error) {
    return errorResponse(res, error);
  }
});

router.post('/:id/messages', ticketActorAuth, optionalMultipartUpload, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const rawBody = typeof req.body?.body === 'string' ? req.body.body : '';
  const parsed = ticketHttpMessageSchema.safeParse({
    ticketId: id,
    clientMessageId:
      typeof req.body?.clientMessageId === 'string' && req.body.clientMessageId.trim()
        ? req.body.clientMessageId.trim()
        : randomUUID(),
    body: rawBody,
  });
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_MESSAGE' });

  const uploadedFiles = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
  if (!parsed.data.body && uploadedFiles.length === 0) {
    return res.status(400).json({ error: 'INVALID_MESSAGE' });
  }

  try {
    const actor = actorFrom(req);
    await TicketService.assertAccess(parsed.data.ticketId, actor);
    const savedAttachments = await saveTicketAttachments(parsed.data.ticketId, uploadedFiles);
    const message = await TicketService.sendMessage(actor, {
      ...parsed.data,
      attachments: savedAttachments,
    });
    await emitNewTicketMessage(actor, message);
    return res.status(201).json(message);
  } catch (error) {
    return errorResponse(res, error);
  }
});

router.get('/:id/attachments/:attachmentId', ticketActorAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const attachmentId = Array.isArray(req.params.attachmentId)
    ? req.params.attachmentId[0]
    : req.params.attachmentId;
  const parsedTicketId = ticketIdSchema.safeParse(id);
  const parsedAttachmentId = ticketIdSchema.safeParse(attachmentId);
  if (!parsedTicketId.success || !parsedAttachmentId.success) {
    return res.status(400).json({ error: 'INVALID_ATTACHMENT' });
  }

  try {
    const actor = actorFrom(req);
    const attachment = await TicketService.getAttachment(
      parsedTicketId.data,
      parsedAttachmentId.data,
      actor,
    );
    const filePath = resolveTicketAttachmentPath(attachment);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'ATTACHMENT_NOT_FOUND' });
    }

    res.setHeader('Content-Type', attachment.mimeType);
    res.setHeader('Content-Length', String(attachment.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(attachment.fileName)}"`,
    );

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      }
    });
    return stream.pipe(res);
  } catch (error) {
    return errorResponse(res, error);
  }
});

export default router;
