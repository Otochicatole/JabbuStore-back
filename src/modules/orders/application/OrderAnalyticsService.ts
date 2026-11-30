import { prisma } from "../../../shared/infrastructure/PrismaClient";
import { OrderStatus, OrderType } from "../domain/Order";

export type AnalyticsPeriod = "day" | "month" | "year" | "custom";
export type AnalyticsGranularity = "hour" | "day" | "month";

export interface AnalyticsQueryParams {
  period: AnalyticsPeriod;
  date?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export interface AnalyticsSeriesPoint {
  key: string;
  label: string;
  revenueUsd: number;
  costUsd: number;
  profitUsd: number;
  ordersCount: number;
}

export interface UndeclaredOrderSummary {
  orderId: string;
  createdAt: string;
  status: string;
  totalPriceUsd: number;
  buyerName: string;
  buyerSteamId: string | null;
  buyerAvatar: string | null;
  totalItemsCount: number;
  undeclaredItemsCount: number;
  undeclaredItemNames: string[];
}

export interface SalesAnalyticsResponse {
  period: AnalyticsPeriod;
  granularity: AnalyticsGranularity;
  range: {
    startDate: string;
    endDate: string;
  };
  summary: {
    totalOrdersCount: number;
    skinOrdersCount: number;
    raffleOrdersCount: number;
    totalItemsSoldCount: number;
    declaredItemsCount: number;
    undeclaredItemsCount: number;
    undeclaredOrdersCount: number;
    totalRevenueUsd: number;
    skinRevenueUsd: number;
    raffleRevenueUsd: number;
    declaredRevenueUsd: number;
    declaredCostUsd: number;
    declaredSkinProfitUsd: number;
    totalProfitUsd: number;
    declaredMarginPercent: number;
    overallMarginPercent: number;
    averageOrderValueUsd: number;
  };
  series: AnalyticsSeriesPoint[];
  undeclaredOrders: UndeclaredOrderSummary[];
}

const ACCREDITED_BUY_STATUSES = [
  OrderStatus.PAID,
  OrderStatus.TRADE_PENDING,
  OrderStatus.COMPLETED,
];

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseDateParts(input?: string): { year: number; month: number; day: number } {
  const now = new Date();
  if (!input) {
    return {
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
    };
  }

  const trimmed = input.trim();
  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) {
    return { year: Number(yearOnly[1]), month: 1, day: 1 };
  }

  const yearMonth = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (yearMonth) {
    return {
      year: Number(yearMonth[1]),
      month: Math.min(12, Math.max(1, Number(yearMonth[2]))),
      day: 1,
    };
  }

  const fullDate = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (fullDate) {
    return {
      year: Number(fullDate[1]),
      month: Math.min(12, Math.max(1, Number(fullDate[2]))),
      day: Math.min(31, Math.max(1, Number(fullDate[3]))),
    };
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      year: parsed.getFullYear(),
      month: parsed.getMonth() + 1,
      day: parsed.getDate(),
    };
  }

  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

export function resolveAnalyticsRange(params: AnalyticsQueryParams): {
  start: Date;
  end: Date;
  granularity: AnalyticsGranularity;
} {
  const period: AnalyticsPeriod = params.period || "month";

  if (period === "day") {
    const { year, month, day } = parseDateParts(params.date);
    const start = new Date(year, month - 1, day, 0, 0, 0, 0);
    const end = new Date(year, month - 1, day, 23, 59, 59, 999);
    return { start, end, granularity: "hour" };
  }

  if (period === "month") {
    const { year, month } = parseDateParts(params.date);
    const start = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const end = new Date(year, month, 0, 23, 59, 59, 999);
    return { start, end, granularity: "day" };
  }

  if (period === "year") {
    const { year } = parseDateParts(params.date);
    const start = new Date(year, 0, 1, 0, 0, 0, 0);
    const end = new Date(year, 11, 31, 23, 59, 59, 999);
    return { start, end, granularity: "month" };
  }

  const fromParts = parseDateParts(params.from);
  const toParts = parseDateParts(params.to || params.from);
  let start = new Date(fromParts.year, fromParts.month - 1, fromParts.day, 0, 0, 0, 0);
  let end = new Date(toParts.year, toParts.month - 1, toParts.day, 23, 59, 59, 999);

  if (start.getTime() > end.getTime()) {
    const swappedStart = new Date(toParts.year, toParts.month - 1, toParts.day, 0, 0, 0, 0);
    const swappedEnd = new Date(fromParts.year, fromParts.month - 1, fromParts.day, 23, 59, 59, 999);
    start = swappedStart;
    end = swappedEnd;
  }

  const spanDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
  const granularity: AnalyticsGranularity =
    spanDays <= 1 ? "hour" : spanDays <= 62 ? "day" : "month";

  return { start, end, granularity };
}

function buildInitialBuckets(
  start: Date,
  end: Date,
  granularity: AnalyticsGranularity,
): Map<string, AnalyticsSeriesPoint> {
  const buckets = new Map<string, AnalyticsSeriesPoint>();

  if (granularity === "hour") {
    for (let h = 0; h < 24; h += 1) {
      const key = pad2(h);
      buckets.set(key, {
        key,
        label: `${key}:00`,
        revenueUsd: 0,
        costUsd: 0,
        profitUsd: 0,
        ordersCount: 0,
      });
    }
    return buckets;
  }

  if (granularity === "day") {
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const limit = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    while (cursor.getTime() <= limit.getTime()) {
      const key = `${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}-${pad2(cursor.getDate())}`;
      const label = `${pad2(cursor.getDate())}/${pad2(cursor.getMonth() + 1)}`;
      buckets.set(key, {
        key,
        label,
        revenueUsd: 0,
        costUsd: 0,
        profitUsd: 0,
        ordersCount: 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return buckets;
  }

  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const limit = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor.getTime() <= limit.getTime()) {
    const key = `${cursor.getFullYear()}-${pad2(cursor.getMonth() + 1)}`;
    buckets.set(key, {
      key,
      label: `${pad2(cursor.getMonth() + 1)}/${cursor.getFullYear()}`,
      revenueUsd: 0,
      costUsd: 0,
      profitUsd: 0,
      ordersCount: 0,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return buckets;
}

function getBucketKey(date: Date, granularity: AnalyticsGranularity): string {
  if (granularity === "hour") {
    return pad2(date.getHours());
  }
  if (granularity === "day") {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

export class OrderAnalyticsService {
  static async updateOrderItemCost(
    orderId: string,
    itemId: string,
    costPrice: number | null,
  ) {
    if (
      costPrice !== null &&
      (typeof costPrice !== "number" || !Number.isFinite(costPrice) || costPrice < 0)
    ) {
      throw new Error("El costo de compra debe ser un número válido mayor o igual a 0.");
    }

    const existing = await prisma.orderItem.findFirst({
      where: { id: itemId, orderId },
    });

    if (!existing) {
      throw new Error("Ítem no encontrado en esta orden.");
    }

    const normalizedCost = costPrice === null ? null : roundMoney(costPrice);

    return prisma.orderItem.update({
      where: { id: itemId },
      data: { costPrice: normalizedCost },
    });
  }

  static async getSalesAnalytics(
    params: AnalyticsQueryParams,
  ): Promise<SalesAnalyticsResponse> {
    const period: AnalyticsPeriod = params.period || "month";
    const { start, end, granularity } = resolveAnalyticsRange({ ...params, period });

    const orders = await prisma.order.findMany({
      where: {
        type: OrderType.BUY,
        status: { in: ACCREDITED_BUY_STATUSES },
        createdAt: {
          gte: start,
          lte: end,
        },
      },
      include: {
        items: true,
        user: {
          select: {
            name: true,
            steamId: true,
            avatar: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const buckets = buildInitialBuckets(start, end, granularity);

    let skinOrdersCount = 0;
    let raffleOrdersCount = 0;
    let totalItemsSoldCount = 0;
    let declaredItemsCount = 0;
    let undeclaredItemsCount = 0;
    let totalRevenueUsd = 0;
    let skinRevenueUsd = 0;
    let raffleRevenueUsd = 0;
    let declaredRevenueUsd = 0;
    let declaredCostUsd = 0;

    const undeclaredOrders: UndeclaredOrderSummary[] = [];

    for (const order of orders) {
      const meta =
        order.metadata && typeof order.metadata === "object" && !Array.isArray(order.metadata)
          ? (order.metadata as Record<string, unknown>)
          : null;
      const isRaffle = Boolean(meta?.raffleId);
      const orderRevenue = roundMoney(order.totalPrice || 0);
      totalRevenueUsd += orderRevenue;

      const bucketKey = getBucketKey(new Date(order.createdAt), granularity);
      const bucket = buckets.get(bucketKey);

      if (isRaffle) {
        raffleOrdersCount += 1;
        raffleRevenueUsd += orderRevenue;
        if (bucket) {
          bucket.revenueUsd = roundMoney(bucket.revenueUsd + orderRevenue);
          bucket.profitUsd = roundMoney(bucket.profitUsd + orderRevenue);
          bucket.ordersCount += 1;
        }
        continue;
      }

      skinOrdersCount += 1;
      skinRevenueUsd += orderRevenue;

      let orderDeclaredCost = 0;
      let orderDeclaredRevenue = 0;
      const undeclaredNames: string[] = [];

      for (const item of order.items) {
        totalItemsSoldCount += 1;
        if (item.costPrice !== null && item.costPrice !== undefined) {
          declaredItemsCount += 1;
          declaredRevenueUsd += item.price;
          declaredCostUsd += item.costPrice;
          orderDeclaredRevenue += item.price;
          orderDeclaredCost += item.costPrice;
        } else {
          undeclaredItemsCount += 1;
          undeclaredNames.push(item.name);
        }
      }

      if (bucket) {
        bucket.revenueUsd = roundMoney(bucket.revenueUsd + orderRevenue);
        bucket.costUsd = roundMoney(bucket.costUsd + orderDeclaredCost);
        bucket.profitUsd = roundMoney(
          bucket.profitUsd + (orderDeclaredRevenue - orderDeclaredCost),
        );
        bucket.ordersCount += 1;
      }

      if (undeclaredNames.length > 0) {
        undeclaredOrders.push({
          orderId: order.id,
          createdAt: order.createdAt.toISOString(),
          status: order.status,
          totalPriceUsd: orderRevenue,
          buyerName: order.user?.name || "Steam User",
          buyerSteamId: order.user?.steamId || null,
          buyerAvatar: order.user?.avatar || null,
          totalItemsCount: order.items.length,
          undeclaredItemsCount: undeclaredNames.length,
          undeclaredItemNames: undeclaredNames,
        });
      }
    }

    const totalOrdersCount = skinOrdersCount + raffleOrdersCount;
    const roundedTotalRevenue = roundMoney(totalRevenueUsd);
    const roundedSkinRevenue = roundMoney(skinRevenueUsd);
    const roundedRaffleRevenue = roundMoney(raffleRevenueUsd);
    const roundedDeclaredRevenue = roundMoney(declaredRevenueUsd);
    const roundedDeclaredCost = roundMoney(declaredCostUsd);
    const declaredSkinProfitUsd = roundMoney(roundedDeclaredRevenue - roundedDeclaredCost);
    const totalProfitUsd = roundMoney(declaredSkinProfitUsd + roundedRaffleRevenue);

    const declaredMarginPercent =
      roundedDeclaredRevenue > 0
        ? roundMoney((declaredSkinProfitUsd / roundedDeclaredRevenue) * 100)
        : 0;

    const overallMarginPercent =
      roundedTotalRevenue > 0
        ? roundMoney((totalProfitUsd / roundedTotalRevenue) * 100)
        : 0;

    const averageOrderValueUsd =
      totalOrdersCount > 0 ? roundMoney(roundedTotalRevenue / totalOrdersCount) : 0;

    return {
      period,
      granularity,
      range: {
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      },
      summary: {
        totalOrdersCount,
        skinOrdersCount,
        raffleOrdersCount,
        totalItemsSoldCount,
        declaredItemsCount,
        undeclaredItemsCount,
        undeclaredOrdersCount: undeclaredOrders.length,
        totalRevenueUsd: roundedTotalRevenue,
        skinRevenueUsd: roundedSkinRevenue,
        raffleRevenueUsd: roundedRaffleRevenue,
        declaredRevenueUsd: roundedDeclaredRevenue,
        declaredCostUsd: roundedDeclaredCost,
        declaredSkinProfitUsd,
        totalProfitUsd,
        declaredMarginPercent,
        overallMarginPercent,
        averageOrderValueUsd,
      },
      series: Array.from(buckets.values()),
      undeclaredOrders,
    };
  }
}
