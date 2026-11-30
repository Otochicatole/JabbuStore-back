import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";

vi.mock("../../../../shared/infrastructure/PrismaClient", () => ({
  prisma: {
    adminSettings: {
      findFirst: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}));

import { prisma } from "../../../../shared/infrastructure/PrismaClient";
import {
  WEBHOOK_EVENT_CATALOG,
  WebhookService,
  detectWebhookFormat,
} from "../WebhookService";
import { OrderStatus, OrderType } from "../../domain/Order";

describe("WebhookService", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.OUTBOUND_WEBHOOK_SECRET;
  });

  it("detects Discord, Slack, and custom JSON webhook formats", () => {
    expect(detectWebhookFormat("https://discord.com/api/webhooks/123/abc")).toBe("discord");
    expect(detectWebhookFormat("https://discordapp.com/api/webhooks/123/abc")).toBe("discord");
    expect(detectWebhookFormat("https://hooks.slack.com/services/T00/B00/XXX")).toBe("slack");
    expect(detectWebhookFormat("https://example.com/webhooks/jabbustore")).toBe("json");
  });

  it("formats Discord embeds cleanly when dispatching to a Discord webhook", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, { status: 204 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await WebhookService.simulateEvent(
      "order.payment_confirmed",
      "https://discord.com/api/webhooks/999/secret-token",
    );

    expect(result.ok).toBe(true);
    expect(result.format).toBe("discord");
    expect(result.statusCode).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [, init] = fetchMock.mock.calls[0]!;
    const parsed = JSON.parse(String(init.body));
    expect(parsed.username).toBe("JabbuStore");
    expect(Array.isArray(parsed.embeds)).toBe(true);
    expect(parsed.embeds[0].title).toContain("[SIMULACIÓN]");
    expect(parsed.embeds[0].fields.length).toBeGreaterThan(0);
  });

  it("signs standard JSON payloads with HMAC-SHA256 when OUTBOUND_WEBHOOK_SECRET is configured", async () => {
    process.env.OUTBOUND_WEBHOOK_SECRET = "super-secret-signing-key";
    (prisma.adminSettings.findFirst as any).mockResolvedValue({
      webhookUrl: "https://hooks.myserver.com/events",
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ received: true }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await WebhookService.dispatchEvent({
      event: "quote.answered",
      summary: "Cotización respondida por $415 USD",
      data: { quoteId: "q-1", totalQuotedUsd: 415 },
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("json");

    const [, init] = fetchMock.mock.calls[0]!;
    const headers = init.headers as Record<string, string>;
    const rawBody = String(init.body);
    const expectedSig = crypto
      .createHmac("sha256", "super-secret-signing-key")
      .update(rawBody)
      .digest("hex");

    expect(headers["X-Jabbu-Event"]).toBe("quote.answered");
    expect(headers["X-Jabbu-Signature"]).toBe(expectedSig);
  });

  it("retries transient 5xx failures and logs failed deliveries without throwing", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("upstream error", { status: 502 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await WebhookService.simulateEvent(
      "ticket.created",
      "https://hooks.myserver.com/events",
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(true);
    expect(WebhookService.getDeliveryLogs()[0]?.event).toBe("ticket.created");
  });

  it("supports simulating every event in WEBHOOK_EVENT_CATALOG", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 204 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(WEBHOOK_EVENT_CATALOG.length).toBeGreaterThanOrEqual(20);

    for (const def of WEBHOOK_EVENT_CATALOG) {
      const res = await WebhookService.simulateEvent(
        def.key,
        "https://discord.com/api/webhooks/111/abc",
      );
      expect(res.ok).toBe(true);
      expect(res.event).toBe(def.key);
    }
  });

  it("maps raffle and sell retention orders to specialized events in sendOrderNotification", async () => {
    (prisma.adminSettings.findFirst as any).mockResolvedValue({
      webhookUrl: "https://hooks.myserver.com/events",
    });
    (prisma.user.findUnique as any).mockResolvedValue({ name: "Otochi" });

    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response("ok", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    await WebhookService.sendOrderNotification(
      {
        id: "ord-sell-1234",
        userId: "u-1",
        type: OrderType.SELL,
        status: OrderStatus.RETENTION,
        totalPrice: 120,
        items: [{ id: "i-1", assetId: "a-1", name: "AK-47 | Redline", price: 120 }] as any,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any,
      "order.status_updated",
    );

    // Wait a tick for dispatchBackground promise chain
    await new Promise((r) => setTimeout(r, 30));

    expect(fetchMock).toHaveBeenCalled();
    const lastBody = JSON.parse(String(fetchMock.mock.calls[0]![1].body));
    expect(lastBody.event).toBe("sell_order.retention_started");
  });

  it("suppresses sendOrderNotification inside suppressOrderNotifications scope without affecting calls outside", async () => {
    (prisma.adminSettings.findFirst as any).mockResolvedValue({
      webhookUrl: "https://hooks.myserver.com/events",
    });
    (prisma.user.findUnique as any).mockResolvedValue({ name: "Otochi" });

    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(new Response("ok", { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);

    const sampleOrder = {
      id: "ord-sup-1234",
      userId: "u-1",
      type: OrderType.BUY,
      status: OrderStatus.CANCELLED,
      totalPrice: 50,
      items: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any;

    await WebhookService.suppressOrderNotifications(async () => {
      await WebhookService.sendOrderNotification(sampleOrder, "order.status_updated");
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).not.toHaveBeenCalled();

    await WebhookService.sendOrderNotification(sampleOrder, "order.status_updated");
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
