import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockOrderFindMany, mockOrderItemFindFirst, mockOrderItemUpdate } = vi.hoisted(() => ({
  mockOrderFindMany: vi.fn(),
  mockOrderItemFindFirst: vi.fn(),
  mockOrderItemUpdate: vi.fn(),
}));

vi.mock("../../../../shared/infrastructure/PrismaClient", () => ({
  prisma: {
    order: {
      findMany: mockOrderFindMany,
    },
    orderItem: {
      findFirst: mockOrderItemFindFirst,
      update: mockOrderItemUpdate,
    },
  },
}));

import { OrderAnalyticsService, resolveAnalyticsRange } from "../OrderAnalyticsService";
import { OrderStatus, OrderType } from "../../domain/Order";

describe("OrderAnalyticsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates and updates costPrice for an existing order item", async () => {
    mockOrderItemFindFirst.mockResolvedValue({ id: "item-1", orderId: "order-1" });
    mockOrderItemUpdate.mockResolvedValue({ id: "item-1", orderId: "order-1", costPrice: 42.13 });

    const updated = await OrderAnalyticsService.updateOrderItemCost("order-1", "item-1", 42.126);

    expect(mockOrderItemUpdate).toHaveBeenCalledWith({
      where: { id: "item-1" },
      data: { costPrice: 42.13 },
    });
    expect(updated.costPrice).toBe(42.13);
  });

  it("rejects negative costPrice or missing order items", async () => {
    await expect(
      OrderAnalyticsService.updateOrderItemCost("order-1", "item-1", -5),
    ).rejects.toThrow();

    mockOrderItemFindFirst.mockResolvedValue(null);
    await expect(
      OrderAnalyticsService.updateOrderItemCost("order-1", "missing", 10),
    ).rejects.toThrow();
  });

  it("aggregates revenue, declared costs, margins, raffle orders, and undeclared skin orders", async () => {
    mockOrderFindMany.mockResolvedValue([
      {
        id: "skin-order-declared",
        type: OrderType.BUY,
        status: OrderStatus.COMPLETED,
        totalPrice: 100,
        createdAt: new Date("2026-11-15T14:30:00.000Z"),
        metadata: null,
        user: { name: "Otochi", steamId: "76561198100328935", avatar: null },
        items: [
          { id: "i1", name: "AK-47 | Asiimov", price: 60, costPrice: 40 },
          { id: "i2", name: "AWP | Redline", price: 40, costPrice: 30 },
        ],
      },
      {
        id: "skin-order-undeclared",
        type: OrderType.BUY,
        status: OrderStatus.PAID,
        totalPrice: 50,
        createdAt: new Date("2026-11-15T18:00:00.000Z"),
        metadata: null,
        user: { name: "Buyer 2", steamId: "123", avatar: null },
        items: [
          { id: "i3", name: "Glock-18 | Fade", price: 50, costPrice: null },
        ],
      },
      {
        id: "raffle-order",
        type: OrderType.BUY,
        status: OrderStatus.COMPLETED,
        totalPrice: 20,
        createdAt: new Date("2026-11-16T10:00:00.000Z"),
        metadata: { raffleId: "raffle-1", ticketsCount: 4 },
        user: { name: "Raffle Buyer", steamId: "456", avatar: null },
        items: [
          { id: "i4", name: "Chance x4", price: 20, costPrice: null },
        ],
      },
    ]);

    const result = await OrderAnalyticsService.getSalesAnalytics({
      period: "month",
      date: "2026-11",
    });

    expect(result.granularity).toBe("day");
    expect(result.summary).toEqual({
      totalOrdersCount: 3,
      skinOrdersCount: 2,
      raffleOrdersCount: 1,
      totalItemsSoldCount: 3,
      declaredItemsCount: 2,
      undeclaredItemsCount: 1,
      undeclaredOrdersCount: 1,
      totalRevenueUsd: 170,
      skinRevenueUsd: 150,
      raffleRevenueUsd: 20,
      declaredRevenueUsd: 100,
      declaredCostUsd: 70,
      declaredSkinProfitUsd: 30,
      totalProfitUsd: 50,
      declaredMarginPercent: 30,
      overallMarginPercent: 29.41,
      averageOrderValueUsd: 56.67,
    });

    expect(result.undeclaredOrders).toHaveLength(1);
    expect(result.undeclaredOrders[0]).toMatchObject({
      orderId: "skin-order-undeclared",
      undeclaredItemsCount: 1,
      totalItemsCount: 1,
      undeclaredItemNames: ["Glock-18 | Fade"],
    });

    expect(result.profitBreakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "bot_stock",
          profitUsd: 30,
          profitSharePercent: 60,
        }),
        expect.objectContaining({
          source: "raffles",
          profitUsd: 20,
          profitSharePercent: 40,
        }),
      ]),
    );
  });

  it("resolves day, year, and custom date ranges with appropriate granularity", () => {
    const dayRange = resolveAnalyticsRange({ period: "day", date: "2026-11-30" });
    expect(dayRange.granularity).toBe("hour");

    const yearRange = resolveAnalyticsRange({ period: "year", date: "2026" });
    expect(yearRange.granularity).toBe("month");

    const customShort = resolveAnalyticsRange({
      period: "custom",
      from: "2026-11-01",
      to: "2026-11-10",
    });
    expect(customShort.granularity).toBe("day");

    const customLong = resolveAnalyticsRange({
      period: "custom",
      from: "2026-01-01",
      to: "2026-11-30",
    });
    expect(customLong.granularity).toBe("month");
  });
});
