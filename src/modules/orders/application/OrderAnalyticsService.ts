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

export interface ProfitSourceBreakdown {
  source: "resell_youpin" | "bot_stock" | "user_listings" | "raffles";
  ordersCount: number;
  itemsCount: number;
  declaredItemsCount: number;
  revenueUsd: number;
  costUsd: number;
  profitUsd: number;
  marginPercent: number;
  profitSharePercent: number;
}

export interface PaymentMethodBreakdown {
  method: string;
  ordersCount: number;
  revenueUsd: number;
  revenueSharePercent: number;
}

export interface TopProfitableItem {
  name: string;
  unitsSold: number;
  declaredUnits: number;
  revenueUsd: number;
  costUsd: number;
  profitUsd: number;
  marginPercent: number;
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
  profitBreakdown: ProfitSourceBreakdown[];
  paymentMethodBreakdown: PaymentMethodBreakdown[];
  topProfitableItems: TopProfitableItem[];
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

function resolveSkinItemSource(item: {
  provider?: string | null;
  assetId?: string | null;
}): "resell_youpin" | "bot_stock" | "user_listings" {
  const provider = (item.provider || "").toLowerCase();
  const assetId = item.assetId || "";
  if (
    provider === "youpin" ||
    assetId.startsWith("market-") ||
    assetId.startsWith("youpin-") ||
    assetId.startsWith("resell-")
  ) {
    return "resell_youpin";
  }
  if (provider === "user") {
    return "user_listings";
  }
  return "bot_stock";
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

    type SourceKey = ProfitSourceBreakdown["source"];
    const sourceStats = new Map<
      SourceKey,
      {
        orderIds: Set<string>;
        itemsCount: number;
        declaredItemsCount: number;
        revenueUsd: number;
        declaredRevenueUsd: number;
        costUsd: number;
      }
    >();

    const ensureSource = (source: SourceKey) => {
      let entry = sourceStats.get(source);
      if (!entry) {
        entry = {
          orderIds: new Set<string>(),
          itemsCount: 0,
          declaredItemsCount: 0,
          revenueUsd: 0,
          declaredRevenueUsd: 0,
          costUsd: 0,
        };
        sourceStats.set(source, entry);
      }
      return entry;
    };

    const paymentStats = new Map<string, { ordersCount: number; revenueUsd: number }>();
    const itemStats = new Map<
      string,
      {
        name: string;
        unitsSold: number;
        declaredUnits: number;
        revenueUsd: number;
        declaredRevenueUsd: number;
        costUsd: number;
      }
    >();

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

      const methodKey = (order.paymentMethod || "other").toLowerCase();
      const methodEntry = paymentStats.get(methodKey) || { ordersCount: 0, revenueUsd: 0 };
      methodEntry.ordersCount += 1;
      methodEntry.revenueUsd += orderRevenue;
      paymentStats.set(methodKey, methodEntry);

      const bucketKey = getBucketKey(new Date(order.createdAt), granularity);
      const bucket = buckets.get(bucketKey);

      if (isRaffle) {
        raffleOrdersCount += 1;
        raffleRevenueUsd += orderRevenue;

        const raffleSource = ensureSource("raffles");
        raffleSource.orderIds.add(order.id);
        raffleSource.itemsCount += order.items.length;
        raffleSource.declaredItemsCount += order.items.length;
        raffleSource.revenueUsd += orderRevenue;
        raffleSource.declaredRevenueUsd += orderRevenue;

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
        const src = resolveSkinItemSource(item);
        const srcEntry = ensureSource(src);
        srcEntry.orderIds.add(order.id);
        srcEntry.itemsCount += 1;
        srcEntry.revenueUsd += item.price;

        const itemEntry = itemStats.get(item.name) || {
          name: item.name,
          unitsSold: 0,
          declaredUnits: 0,
          revenueUsd: 0,
          declaredRevenueUsd: 0,
          costUsd: 0,
        };
        itemEntry.unitsSold += 1;
        itemEntry.revenueUsd += item.price;

        if (item.costPrice !== null && item.costPrice !== undefined) {
          declaredItemsCount += 1;
          declaredRevenueUsd += item.price;
          declaredCostUsd += item.costPrice;
          orderDeclaredRevenue += item.price;
          orderDeclaredCost += item.costPrice;

          srcEntry.declaredItemsCount += 1;
          srcEntry.declaredRevenueUsd += item.price;
          srcEntry.costUsd += item.costPrice;

          itemEntry.declaredUnits += 1;
          itemEntry.declaredRevenueUsd += item.price;
          itemEntry.costUsd += item.costPrice;
        } else {
          undeclaredItemsCount += 1;
          undeclaredNames.push(item.name);
        }

        itemStats.set(item.name, itemEntry);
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

    const positiveTotalProfit = Array.from(sourceStats.values()).reduce((sum, entry) => {
      const profit = roundMoney(entry.declaredRevenueUsd - entry.costUsd);
      return profit > 0 ? sum + profit : sum;
    }, 0);

    const profitBreakdown: ProfitSourceBreakdown[] = Array.from(sourceStats.entries())
      .map(([source, entry]) => {
        const rev = roundMoney(entry.revenueUsd);
        const declRev = roundMoney(entry.declaredRevenueUsd);
        const cost = roundMoney(entry.costUsd);
        const profit = roundMoney(declRev - cost);
        const marginPercent = declRev > 0 ? roundMoney((profit / declRev) * 100) : 0;
        const profitSharePercent =
          positiveTotalProfit > 0 && profit > 0
            ? roundMoney((profit / positiveTotalProfit) * 100)
            : 0;

        return {
          source,
          ordersCount: entry.orderIds.size,
          itemsCount: entry.itemsCount,
          declaredItemsCount: entry.declaredItemsCount,
          revenueUsd: rev,
          costUsd: cost,
          profitUsd: profit,
          marginPercent,
          profitSharePercent,
        };
      })
      .sort((a, b) => b.profitUsd - a.profitUsd);

    const paymentMethodBreakdown: PaymentMethodBreakdown[] = Array.from(paymentStats.entries())
      .map(([method, entry]) => ({
        method,
        ordersCount: entry.ordersCount,
        revenueUsd: roundMoney(entry.revenueUsd),
        revenueSharePercent:
          roundedTotalRevenue > 0
            ? roundMoney((entry.revenueUsd / roundedTotalRevenue) * 100)
            : 0,
      }))
      .sort((a, b) => b.revenueUsd - a.revenueUsd);

    const topProfitableItems: TopProfitableItem[] = Array.from(itemStats.values())
      .map((entry) => {
        const rev = roundMoney(entry.revenueUsd);
        const declRev = roundMoney(entry.declaredRevenueUsd);
        const cost = roundMoney(entry.costUsd);
        const profit = roundMoney(declRev - cost);
        const marginPercent = declRev > 0 ? roundMoney((profit / declRev) * 100) : 0;

        return {
          name: entry.name,
          unitsSold: entry.unitsSold,
          declaredUnits: entry.declaredUnits,
          revenueUsd: rev,
          costUsd: cost,
          profitUsd: profit,
          marginPercent,
        };
      })
      .sort((a, b) => b.profitUsd - a.profitUsd || b.revenueUsd - a.revenueUsd)
      .slice(0, 6);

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
      profitBreakdown,
      paymentMethodBreakdown,
      topProfitableItems,
      series: Array.from(buckets.values()),
      undeclaredOrders,
    };
  }
}
