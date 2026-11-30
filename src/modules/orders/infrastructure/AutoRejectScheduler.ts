import { QuoteStatus } from "@prisma/client";
import { prisma } from "../../../shared/infrastructure/PrismaClient";
import { AdminSettingsService } from "../../marketplace/application/AdminSettingsService";
import { CreateOrUpdateNotificationUseCase } from "../../notifications/application/NotificationUseCases";
import { PrismaNotificationRepository } from "../../notifications/infrastructure/PrismaNotificationRepository";
import { CancelQuoteUseCase } from "../../quotes/application/QuoteUseCases";
import { UpdateOrderStatusUseCase } from "../application/OrderUseCases";
import { WebhookService } from "../application/WebhookService";
import { OrderStatus, OrderType } from "../domain/Order";
import { PrismaOrderRepository } from "./PrismaOrderRepository";

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 1000;

let isCheckingExpiredOperations = false;

export interface AutoRejectCheckResult {
  checked: boolean;
  rejectedOrders: number;
  rejectedQuotes: number;
}

/**
 * Checks purchases, raffle-chance purchases, sell orders, and quotes whose
 * independent lifetime since `createdAt` has exceeded the configured number of days.
 */
export async function checkExpiredOperations(
  nowDate: Date = new Date(),
): Promise<AutoRejectCheckResult> {
  if (isCheckingExpiredOperations) {
    return { checked: false, rejectedOrders: 0, rejectedQuotes: 0 };
  }

  isCheckingExpiredOperations = true;
  let rejectedOrders = 0;
  let rejectedQuotes = 0;

  try {
    const settings = await AdminSettingsService.getSettings();
    if (!settings.autoRejectEnabled) {
      return { checked: false, rejectedOrders: 0, rejectedQuotes: 0 };
    }

    const days = Math.max(1, Math.floor(settings.autoRejectDays || 1));
    const cutoffDate = new Date(nowDate.getTime() - days * DAY_IN_MS);

    const expiredOrders = await prisma.order.findMany({
      where: {
        createdAt: { lte: cutoffDate },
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

    const notificationRepo = new PrismaNotificationRepository();
    const updateOrderStatusUseCase = new UpdateOrderStatusUseCase(
      new PrismaOrderRepository(),
      notificationRepo,
    );

    for (const order of expiredOrders) {
      try {
        const rejectedOrder = await WebhookService.suppressOrderNotifications(() =>
          updateOrderStatusUseCase.execute(order.id, OrderStatus.CANCELLED),
        );

        const existingMeta =
          order.metadata &&
          typeof order.metadata === "object" &&
          !Array.isArray(order.metadata)
            ? (order.metadata as Record<string, unknown>)
            : {};

        await prisma.order.update({
          where: { id: order.id },
          data: {
            metadata: {
              ...existingMeta,
              autoRejectedAt: nowDate.toISOString(),
              autoRejectedAfterDays: days,
            } as any,
          },
        });

        const isRaffle = Boolean(existingMeta.raffleId);
        const isSell = (rejectedOrder as any)?.type === OrderType.SELL;
        const orderTypeLabel = isRaffle ? "RIFA" : isSell ? OrderType.SELL : OrderType.BUY;
        const adminPath = isRaffle
          ? `/admin/panel/raffle-purchases/${String(existingMeta.raffleId)}/${order.id}`
          : isSell
            ? `/admin/panel/orders/listing?id=${order.id}`
            : `/admin/panel/orders/purchase?id=${order.id}`;

        rejectedOrders += 1;
        WebhookService.dispatchBackground({
          event: "order.auto_rejected",
          summary: `La orden \`#${order.id.slice(0, 8)}\` (${orderTypeLabel}) fue rechazada automáticamente tras superar **${days} día(s)**.`,
          fields: [
            { name: "Orden", value: `#${order.id.slice(0, 8)}`, inline: true },
            { name: "Tipo", value: orderTypeLabel, inline: true },
            { name: "Plazo", value: `${days} día(s)`, inline: true },
          ],
          adminPath,
          data: {
            id: order.id,
            type: (rejectedOrder as any)?.type || OrderType.BUY,
            isRaffle,
            days,
            autoRejectedAt: nowDate.toISOString(),
          },
        });
      } catch (err) {
        console.error(`[AutoRejectScheduler] Error rejecting order ${order.id}:`, err);
      }
    }

    const expiredQuotes = await prisma.quote.findMany({
      where: {
        createdAt: { lte: cutoffDate },
        status: { in: [QuoteStatus.PENDING, QuoteStatus.QUOTED] },
      },
      select: {
        id: true,
        userId: true,
      },
    });

    const cancelQuoteUseCase = new CancelQuoteUseCase();
    const notificationUseCase = new CreateOrUpdateNotificationUseCase(notificationRepo);

    for (const quote of expiredQuotes) {
      try {
        await cancelQuoteUseCase.execute(quote.id);

        await notificationUseCase.execute({
          userId: quote.userId,
          adminId: null,
          title: "notifications.quoteCancelled.title",
          content: JSON.stringify({
            key: "notifications.quoteCancelled.content",
            params: {
              quoteId: quote.id.slice(0, 8),
              days,
            },
          }),
          type: "ORDER_STATUS",
          link: "/quotes",
        });

        rejectedQuotes += 1;
        WebhookService.dispatchBackground({
          event: "quote.auto_rejected",
          summary: `La cotización \`#${quote.id.slice(0, 8)}\` venció tras **${days} día(s)** y fue cancelada automáticamente.`,
          fields: [
            { name: "Cotización", value: `#${quote.id.slice(0, 8)}`, inline: true },
            { name: "Plazo", value: `${days} día(s)`, inline: true },
          ],
          adminPath: "/admin/panel/quotes",
          data: {
            quoteId: quote.id,
            userId: quote.userId,
            days,
          },
        });
      } catch (err) {
        console.error(`[AutoRejectScheduler] Error rejecting quote ${quote.id}:`, err);
      }
    }

    if (rejectedOrders > 0 || rejectedQuotes > 0) {
      console.log(
        `[AutoRejectScheduler] Auto-rejected ${rejectedOrders} order(s) and ${rejectedQuotes} quote(s) older than ${days} day(s).`,
      );
    }

    return { checked: true, rejectedOrders, rejectedQuotes };
  } catch (err) {
    console.error("[AutoRejectScheduler] Error checking expired operations:", err);
    return { checked: false, rejectedOrders, rejectedQuotes };
  } finally {
    isCheckingExpiredOperations = false;
  }
}

/**
 * Starts the automatic expiration scheduler.
 * Runs every minute to reject orders/quotes whose independent timer has expired.
 */
export function startAutoRejectScheduler() {
  console.log("[AutoReject Scheduler] Starting auto-reject expiry scheduler. Interval: 1min");
  void checkExpiredOperations();
  setInterval(() => {
    void checkExpiredOperations();
  }, CHECK_INTERVAL_MS);
}
