import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectImageMimeType,
  resolveTicketAttachmentPath,
  saveTicketAttachment,
  toPublicAttachmentDto,
} from "../../infrastructure/TicketAttachmentStorage";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_GIF = Buffer.from("GIF89a\x01\x00\x01\x00", "ascii");
const VALID_WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x24, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
]);

describe("TicketAttachmentStorage", () => {
  const createdFiles: string[] = [];

  afterEach(async () => {
    for (const filePath of createdFiles.splice(0)) {
      await fs.promises.rm(filePath, { force: true }).catch(() => {});
    }
  });

  it("detects PNG, JPEG, GIF, and WEBP magic bytes accurately", () => {
    expect(detectImageMimeType(VALID_PNG)).toBe("image/png");
    expect(detectImageMimeType(VALID_JPEG)).toBe("image/jpeg");
    expect(detectImageMimeType(VALID_GIF)).toBe("image/gif");
    expect(detectImageMimeType(VALID_WEBP)).toBe("image/webp");
    expect(detectImageMimeType(Buffer.from("not an image"))).toBeNull();
  });

  it("saves valid images, strips storageKey in DTO, and resolves safe paths", async () => {
    const ticketId = `test-ticket-${Date.now()}`;
    const saved = await saveTicketAttachment(ticketId, {
      originalname: "clipboard screenshot.png",
      mimetype: "image/png",
      size: VALID_PNG.length,
      buffer: VALID_PNG,
    } as Express.Multer.File);

    const resolved = resolveTicketAttachmentPath(saved);
    createdFiles.push(path.dirname(resolved));

    expect(fs.existsSync(resolved)).toBe(true);
    expect(saved.mimeType).toBe("image/png");

    const dto = toPublicAttachmentDto(saved);
    expect(dto).toEqual({
      id: saved.id,
      fileName: "clipboard screenshot.png",
      mimeType: "image/png",
      size: VALID_PNG.length,
      uploadedAt: saved.uploadedAt,
    });
    expect("storageKey" in dto).toBe(false);
  });

  it("rejects spoofed non-image files and path traversal keys", async () => {
    await expect(
      saveTicketAttachment("t-1", {
        originalname: "fake.png",
        mimetype: "image/png",
        size: 16,
        buffer: Buffer.from("<html>xss</html>"),
      } as Express.Multer.File),
    ).rejects.toThrow("INVALID_ATTACHMENT_TYPE");

    expect(() =>
      resolveTicketAttachmentPath({
        id: "1",
        fileName: "a.png",
        mimeType: "image/png",
        size: 10,
        storageKey: "../../etc/passwd",
        uploadedAt: new Date().toISOString(),
      }),
    ).toThrow("INVALID_ATTACHMENT_PATH");
  });
});
