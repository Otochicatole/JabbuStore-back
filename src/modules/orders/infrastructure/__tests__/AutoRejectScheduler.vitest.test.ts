import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetSettings,
  mockOrderFindMany,
  mockOrderUpdate,
  mockQuoteFindMany,
  mockUpdateOrderStatusExecute,
  mockCancelQuoteExecute,
  mockNotificationExecute,
} = vi.hoisted(() => ({
  mockGetSettings: vi.fn(),
  mockOrderFindMany: vi.fn(),
  mockOrderUpdate: vi.fn(),
  mockQuoteFindMany: vi.fn(),
  mockUpdateOrderStatusExecute: vi.fn(),
  mockCancelQuoteExecute: vi.fn(),
  mockNotificationExecute: vi.fn(),
}));

vi.mock("../../../../shared/infrastructure/PrismaClient", () => ({
  prisma: {
    order: {
      findMany: mockOrderFindMany,
      update: mockOrderUpdate,
    },
    quote: {
      findMany: mockQuoteFindMany,
    },
  },
}));

vi.mock("../../../marketplace/application/AdminSettingsService", () => ({
  AdminSettingsService: {
    getSettings: mockGetSettings,
  },
}));

vi.mock("../../application/OrderUseCases", () => ({
  UpdateOrderStatusUseCase: class {
    execute = mockUpdateOrderStatusExecute;
  },
}));

vi.mock("../../../quotes/application/QuoteUseCases", () => ({
  CancelQuoteUseCase: class {
    execute = mockCancelQuoteExecute;
  },
}));

vi.mock("../../../notifications/infrastructure/PrismaNotificationRepository", () => ({
  PrismaNotificationRepository: class {},
}));

vi.mock("../../../notifications/application/NotificationUseCases", () => ({
  CreateOrUpdateNotificationUseCase: class {
    execute = mockNotificationExecute;
  },
}));

vi.mock("../PrismaOrderRepository", () => ({
  PrismaOrderRepository: class {},
}));

import { checkExpiredOperations } from "../AutoRejectScheduler";
import { OrderStatus, OrderType } from "../../domain/Order";
import { WebhookService } from "../../application/WebhookService";

describe("AutoRejectScheduler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpdateOrderStatusExecute.mockResolvedValue({});
    mockOrderUpdate.mockResolvedValue({});
    mockCancelQuoteExecute.mockResolvedValue({});
    mockNotificationExecute.mockResolvedValue({});
  });

  it("does nothing when autoRejectEnabled is false", async () => {
    mockGetSettings.mockResolvedValue({
      autoRejectEnabled: false,
      autoRejectDays: 1,
    });

    const result = await checkExpiredOperations(new Date("2026-11-30T13:00:00.000Z"));

    expect(result).toEqual({ checked: false, rejectedOrders: 0, rejectedQuotes: 0 });
    expect(mockOrderFindMany).not.toHaveBeenCalled();
    expect(mockQuoteFindMany).not.toHaveBeenCalled();
  });

  it("queries exact 24h * days cutoff and rejects eligible orders and quotes independently", async () => {
    const now = new Date("2026-11-30T13:00:00.000Z");
    const expectedCutoff = new Date("2026-11-29T13:00:00.000Z");

    mockGetSettings.mockResolvedValue({
      autoRejectEnabled: true,
      autoRejectDays: 1,
    });

    mockOrderFindMany.mockResolvedValue([
      { id: "buy-order-1", metadata: null },
      { id: "chance-order-1", metadata: { raffleId: "raffle-1", ticketsCount: 2 } },
      { id: "sell-order-1", metadata: { payoutMethod: "bank" } },
    ]);

    mockUpdateOrderStatusExecute
      .mockResolvedValueOnce({ id: "buy-order-1", type: OrderType.BUY })
      .mockResolvedValueOnce({ id: "chance-order-1", type: OrderType.BUY })
      .mockResolvedValueOnce({ id: "sell-order-1", type: OrderType.SELL });

    const webhookSpy = vi.spyOn(WebhookService, "dispatchBackground").mockImplementation(() => {});

    mockQuoteFindMany.mockResolvedValue([
      { id: "quote-1", userId: "user-1" },
      { id: "quote-2", userId: "user-2" },
    ]);

    const result = await checkExpiredOperations(now);

    expect(result).toEqual({
      checked: true,
      rejectedOrders: 3,
      rejectedQuotes: 2,
    });

    expect(mockOrderFindMany).toHaveBeenCalledWith({
      where: {
        createdAt: { lte: expectedCutoff },
        OR: [
          { type: OrderType.BUY, status: OrderStatus.PENDING_PAYMENT },
          {
            type: OrderType.SELL,
            status: {
              in: [OrderStatus.PENDING_PAYMENT, OrderStatus.AWAITING_APPROVAL],
            },
          },
        ],
      },
      select: {
        id: true,
        metadata: true,
      },
    });

    expect(mockQuoteFindMany).toHaveBeenCalledWith({
      where: {
        createdAt: { lte: expectedCutoff },
        status: { in: ["PENDING", "QUOTED"] },
      },
      select: {
        id: true,
        userId: true,
      },
    });

    expect(mockUpdateOrderStatusExecute).toHaveBeenCalledTimes(3);
    expect(mockUpdateOrderStatusExecute).toHaveBeenCalledWith("buy-order-1", OrderStatus.CANCELLED);
    expect(mockUpdateOrderStatusExecute).toHaveBeenCalledWith("chance-order-1", OrderStatus.CANCELLED);
    expect(mockUpdateOrderStatusExecute).toHaveBeenCalledWith("sell-order-1", OrderStatus.CANCELLED);

    expect(mockOrderUpdate).toHaveBeenCalledWith({
      where: { id: "chance-order-1" },
      data: {
        metadata: {
          raffleId: "raffle-1",
          ticketsCount: 2,
          autoRejectedAt: now.toISOString(),
          autoRejectedAfterDays: 1,
        },
      },
    });

    expect(mockCancelQuoteExecute).toHaveBeenCalledTimes(2);
    expect(mockCancelQuoteExecute).toHaveBeenCalledWith("quote-1");
    expect(mockCancelQuoteExecute).toHaveBeenCalledWith("quote-2");
    expect(mockNotificationExecute).toHaveBeenCalledTimes(2);

    expect(webhookSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "order.auto_rejected",
        adminPath: "/admin/panel/orders/purchase?id=buy-order-1",
      }),
    );
    expect(webhookSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "order.auto_rejected",
        adminPath: "/admin/panel/raffle-purchases/raffle-1/chance-order-1",
      }),
    );
    expect(webhookSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "order.auto_rejected",
        adminPath: "/admin/panel/orders/listing?id=sell-order-1",
      }),
    );
    webhookSpy.mockRestore();
  });

  it("continues rejecting remaining items even if one fails", async () => {
    mockGetSettings.mockResolvedValue({
      autoRejectEnabled: true,
      autoRejectDays: 2,
    });

    mockOrderFindMany.mockResolvedValue([
      { id: "order-fail", metadata: null },
      { id: "order-ok", metadata: null },
    ]);
    mockQuoteFindMany.mockResolvedValue([]);

    mockUpdateOrderStatusExecute
      .mockRejectedValueOnce(new Error("DB transient error"))
      .mockResolvedValueOnce({});

    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await checkExpiredOperations(new Date("2026-11-30T15:00:00.000Z"));
    consoleErrorSpy.mockRestore();

    expect(result).toEqual({
      checked: true,
      rejectedOrders: 1,
      rejectedQuotes: 0,
    });
  });
});
