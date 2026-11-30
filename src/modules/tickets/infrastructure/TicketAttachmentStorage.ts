import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";

export const MAX_TICKET_ATTACHMENT_SIZE_BYTES = 8 * 1024 * 1024;
export const MAX_TICKET_ATTACHMENTS_PER_MESSAGE = 4;

const STORAGE_ROOT = path.resolve(
  process.env.TICKET_ATTACHMENTS_DIR ||
    path.join(process.cwd(), "storage", "ticket-attachments"),
);

const ALLOWED_IMAGE_TYPES: Record<string, { extension: string }> = {
  "image/jpeg": { extension: ".jpg" },
  "image/png": { extension: ".png" },
  "image/webp": { extension: ".webp" },
  "image/gif": { extension: ".gif" },
};

export interface TicketAttachmentMetadata {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  storageKey: string;
  uploadedAt: string;
}

export interface TicketAttachmentPublicDto {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
}

export const uploadTicketAttachments = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_TICKET_ATTACHMENT_SIZE_BYTES,
    files: MAX_TICKET_ATTACHMENTS_PER_MESSAGE,
  },
});

const hasJpegSignature = (buffer: Buffer) => {
  return (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  );
};

const hasPngSignature = (buffer: Buffer) => {
  return (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  );
};

const hasGifSignature = (buffer: Buffer) => {
  if (buffer.length < 6) return false;
  const sig = buffer.subarray(0, 6).toString("ascii");
  return sig === "GIF87a" || sig === "GIF89a";
};

const hasWebpSignature = (buffer: Buffer) => {
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  );
};

export const detectImageMimeType = (buffer: Buffer): string | null => {
  if (hasJpegSignature(buffer)) return "image/jpeg";
  if (hasPngSignature(buffer)) return "image/png";
  if (hasWebpSignature(buffer)) return "image/webp";
  if (hasGifSignature(buffer)) return "image/gif";
  return null;
};

const sanitizeFileName = (name: string, fallbackExt: string) => {
  const base = path
    .basename(name || `imagen${fallbackExt}`)
    .replace(/[^\w.\-() ]+/g, "_")
    .slice(0, 120);
  return base || `imagen${fallbackExt}`;
};

export async function saveTicketAttachment(
  ticketId: string,
  file: Express.Multer.File,
): Promise<TicketAttachmentMetadata> {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new Error("EMPTY_ATTACHMENT");
  }

  if (file.size > MAX_TICKET_ATTACHMENT_SIZE_BYTES) {
    throw new Error("ATTACHMENT_TOO_LARGE");
  }

  const detectedMimeType = detectImageMimeType(file.buffer);
  const typeConfig = detectedMimeType ? ALLOWED_IMAGE_TYPES[detectedMimeType] : undefined;
  if (!detectedMimeType || !typeConfig) {
    throw new Error("INVALID_ATTACHMENT_TYPE");
  }

  const attachmentId = crypto.randomUUID();
  const extension = typeConfig.extension;
  const storageDir = path.join(STORAGE_ROOT, ticketId);
  const storedFileName = `${attachmentId}${extension}`;
  const filePath = path.join(storageDir, storedFileName);
  const storageKey = `${ticketId}/${storedFileName}`;

  await fs.promises.mkdir(storageDir, { recursive: true });
  await fs.promises.writeFile(filePath, file.buffer, { flag: "wx" });

  return {
    id: attachmentId,
    fileName: sanitizeFileName(file.originalname, extension),
    mimeType: detectedMimeType,
    size: file.size,
    storageKey,
    uploadedAt: new Date().toISOString(),
  };
}

export async function saveTicketAttachments(
  ticketId: string,
  files?: Express.Multer.File[],
): Promise<TicketAttachmentMetadata[]> {
  if (!files || files.length === 0) return [];
  if (files.length > MAX_TICKET_ATTACHMENTS_PER_MESSAGE) {
    throw new Error("TOO_MANY_ATTACHMENTS");
  }
  const saved: TicketAttachmentMetadata[] = [];
  for (const file of files) {
    saved.push(await saveTicketAttachment(ticketId, file));
  }
  return saved;
}

export function resolveTicketAttachmentPath(attachment: TicketAttachmentMetadata): string {
  if (!attachment.storageKey || attachment.storageKey.includes("..")) {
    throw new Error("INVALID_ATTACHMENT_PATH");
  }

  const resolvedPath = path.resolve(STORAGE_ROOT, attachment.storageKey);
  if (!resolvedPath.startsWith(STORAGE_ROOT)) {
    throw new Error("INVALID_ATTACHMENT_PATH");
  }

  return resolvedPath;
}

export function toPublicAttachmentDto(
  attachment: TicketAttachmentMetadata,
): TicketAttachmentPublicDto {
  return {
    id: attachment.id,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    size: attachment.size,
    uploadedAt: attachment.uploadedAt,
  };
}
