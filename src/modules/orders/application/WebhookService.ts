import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { prisma } from "../../../shared/infrastructure/PrismaClient";
import { Order } from "../domain/Order";

export type WebhookTargetFormat = "discord" | "slack" | "json";

export type WebhookEventCategory =
  | "orders"
  | "sell_orders"
  | "quotes"
  | "raffles"
  | "tickets"
  | "community";

export type WebhookEventKey =
  | "order.created"
  | "order.payment_confirmed"
  | "order.payment_proof_uploaded"
  | "order.status_updated"
  | "order.auto_rejected"
  | "sell_order.created"
  | "sell_order.status_updated"
  | "sell_order.retention_started"
  | "sell_order.retention_expired"
  | "sell_order.requoted"
  | "sell_order.requote_responded"
  | "sell_order.payment_proof_uploaded"
  | "quote.created"
  | "quote.answered"
  | "quote.auto_rejected"
  | "raffle.chances_purchased"
  | "raffle.chances_approved"
  | "raffle.completed"
  | "draw.completed"
  | "ticket.created"
  | "ticket.message_added"
  | "review.created";

export interface WebhookField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface WebhookEventDefinition {
  key: WebhookEventKey;
  category: WebhookEventCategory;
  title: string;
  description: string;
  color: number;
  adminPath: string;
  sampleSummary: string;
  sampleFields: WebhookField[];
  sampleData: Record<string, unknown>;
}

export interface WebhookDispatchInput {
  event: WebhookEventKey;
  title?: string | undefined;
  summary: string;
  fields?: WebhookField[] | undefined;
  data: Record<string, unknown>;
  adminPath?: string | undefined;
  simulated?: boolean | undefined;
  targetUrlOverride?: string | null | undefined;
}

export interface WebhookDeliveryLog {
  id: string;
  event: WebhookEventKey;
  simulated: boolean;
  format: WebhookTargetFormat;
  targetHost: string;
  ok: boolean;
  statusCode: number | null;
  durationMs: number;
  error: string | null;
  responseSnippet: string | null;
  timestamp: string;
}

export interface WebhookDispatchResult {
  ok: boolean;
  skipped?: boolean;
  event: WebhookEventKey;
  format: WebhookTargetFormat;
  statusCode: number | null;
  durationMs: number;
  error: string | null;
  responseSnippet: string | null;
  payloadPreview: Record<string, unknown>;
}

export const WEBHOOK_EVENT_CATALOG: WebhookEventDefinition[] = [
  // === Compras & Pagos ===
  {
    key: "order.created",
    category: "orders",
    title: "Nueva Orden de Compra",
    description: "Cuando un cliente genera una orden de compra de skins.",
    color: 0xd946ef,
    adminPath: "/admin/panel/orders/purchase",
    sampleSummary: "El usuario **Otochi** generó una compra por **$149.50 USD** (2 ítems).",
    sampleFields: [
      { name: "Orden", value: "#demo-ord-1042", inline: true },
      { name: "Total", value: "$149.50 USD", inline: true },
      { name: "Pago", value: "Transferencia Manual", inline: true },
      { name: "Ítems", value: "AK-47 | Asiimov (FT), USP-S | Printstream (MW)", inline: false },
    ],
    sampleData: {
      id: "demo-ord-1042",
      type: "BUY",
      status: "PENDING_PAYMENT",
      userName: "Otochi",
      totalPrice: 149.5,
      paymentMethod: "manual_transfer",
      itemsCount: 2,
    },
  },
  {
    key: "order.payment_confirmed",
    category: "orders",
    title: "Pago Automático Confirmado",
    description: "Acreditación vía Mercado Pago, PayPal o NOWPayments.",
    color: 0x10b981,
    adminPath: "/admin/panel/orders/purchase",
    sampleSummary: "Pago acreditado por **$149.50 USD** vía **Mercado Pago** (orden `#demo-ord-1042`).",
    sampleFields: [
      { name: "Cliente", value: "Otochi", inline: true },
      { name: "Proveedor", value: "Mercado Pago", inline: true },
      { name: "Estado", value: "TRADE_PENDING", inline: true },
    ],
    sampleData: {
      id: "demo-ord-1042",
      provider: "mercadopago",
      paymentId: "mp-99283741",
      paidAmount: 149.5,
      currency: "USD",
      status: "TRADE_PENDING",
    },
  },
  {
    key: "order.payment_proof_uploaded",
    category: "orders",
    title: "Comprobante de Pago Subido",
    description: "Cuando un comprador adjunta su comprobante de transferencia/cripto.",
    color: 0x38bdf8,
    adminPath: "/admin/panel/orders/purchase",
    sampleSummary: "El comprador adjuntó un comprobante (`comprobante-demo.pdf`) en la orden `#demo-ord-1042`.",
    sampleFields: [
      { name: "Orden", value: "#demo-ord-1042", inline: true },
      { name: "Cliente", value: "Otochi", inline: true },
      { name: "Archivo", value: "comprobante-demo.pdf", inline: true },
    ],
    sampleData: {
      orderId: "demo-ord-1042",
      proofType: "buyer",
      originalName: "comprobante-demo.pdf",
      mimeType: "application/pdf",
      totalPrice: 149.5,
    },
  },
  {
    key: "order.status_updated",
    category: "orders",
    title: "Estado de Compra Actualizado",
    description: "Cambios manuales o automáticos en el estado de una orden de compra.",
    color: 0xa855f7,
    adminPath: "/admin/panel/orders/purchase",
    sampleSummary: "La orden de compra `#demo-ord-1042` cambió a estado **COMPLETED**.",
    sampleFields: [
      { name: "Orden", value: "#demo-ord-1042", inline: true },
      { name: "Nuevo Estado", value: "COMPLETED", inline: true },
      { name: "Total", value: "$149.50 USD", inline: true },
    ],
    sampleData: {
      id: "demo-ord-1042",
      type: "BUY",
      status: "COMPLETED",
      totalPrice: 149.5,
    },
  },
  {
    key: "order.auto_rejected",
    category: "orders",
    title: "Orden Auto-Rechazada por Vencimiento",
    description: "El scheduler canceló una orden pendiente pasada la ventana configurada.",
    color: 0xf43f5e,
    adminPath: "/admin/panel/orders/purchase",
    sampleSummary: "La orden `#demo-ord-0911` fue cancelada automáticamente por superar el plazo de pago.",
    sampleFields: [
      { name: "Orden", value: "#demo-ord-0911", inline: true },
      { name: "Tipo", value: "BUY", inline: true },
      { name: "Motivo", value: "Expiración automática", inline: true },
    ],
    sampleData: {
      id: "demo-ord-0911",
      type: "BUY",
      status: "CANCELLED",
      reason: "AUTO_REJECT_TIMEOUT",
    },
  },

  // === Ventas de Usuarios & Retención ===
  {
    key: "sell_order.created",
    category: "sell_orders",
    title: "Nueva Solicitud de Venta",
    description: "Un usuario ofrece sus skins para vender a la tienda.",
    color: 0xf59e0b,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "El usuario **S1mpleDemo** creó una venta por **$320.00 USD** (★ Karambit | Ultraviolet).",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Total", value: "$320.00 USD", inline: true },
      { name: "Método", value: "USDT BSC", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      type: "SELL",
      status: "PENDING_PAYMENT",
      userName: "S1mpleDemo",
      totalPrice: 320,
      paymentMethod: "crypto_usdt",
    },
  },
  {
    key: "sell_order.status_updated",
    category: "sell_orders",
    title: "Estado de Venta Actualizado",
    description: "Avance de la venta del usuario (aprobada, trade enviado, pagada, cancelada).",
    color: 0xfbbf24,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "La orden de venta `#demo-sell-408` pasó a estado **COMPLETED**.",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Nuevo Estado", value: "COMPLETED", inline: true },
      { name: "Total", value: "$320.00 USD", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      type: "SELL",
      status: "COMPLETED",
      totalPrice: 320,
    },
  },
  {
    key: "sell_order.retention_started",
    category: "sell_orders",
    title: "Venta en Retención (7 días)",
    description: "Los ítems ingresaron al período de seguridad de 7 días antes del pago.",
    color: 0x0ea5e9,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "La venta `#demo-sell-408` entró en **retención de 7 días** ($320.00 USD).",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Monto", value: "$320.00 USD", inline: true },
      { name: "Estado", value: "RETENTION", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      status: "RETENTION",
      totalPrice: 320,
      retentionDays: 7,
    },
  },
  {
    key: "sell_order.retention_expired",
    category: "sell_orders",
    title: "Retención Vencida — Transferir Pago",
    description: "Cumplidos los 7 días de retención: requiere transferencia al vendedor.",
    color: 0x10b981,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "Finalizó la retención de `#demo-sell-408` (**S1mpleDemo**). Listo para transferir **$320.00 USD**.",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Vendedor", value: "S1mpleDemo", inline: true },
      { name: "A Transferir", value: "$320.00 USD", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      sellerName: "S1mpleDemo",
      amountUsd: 320,
      itemName: "★ Karambit | Ultraviolet (FT)",
    },
  },
  {
    key: "sell_order.requoted",
    category: "sell_orders",
    title: "Venta Re-tasada al Cliente",
    description: "Se envió una nueva propuesta de precio por variación del mercado.",
    color: 0xf97316,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "Se re-tasó `#demo-sell-408` de **$320.00 USD** a **$302.00 USD**.",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Anterior", value: "$320.00 USD", inline: true },
      { name: "Nuevo Precio", value: "$302.00 USD", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      originalPrice: 320,
      newPrice: 302,
      status: "AWAITING_APPROVAL",
    },
  },
  {
    key: "sell_order.requote_responded",
    category: "sell_orders",
    title: "Respuesta a Re-tasación",
    description: "El cliente aprobó o rechazó el nuevo precio propuesto.",
    color: 0x14b8a6,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "El cliente **aprobó** la re-tasación de **$302.00 USD** en `#demo-sell-408`.",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Decisión", value: "APROBADA", inline: true },
      { name: "Precio Final", value: "$302.00 USD", inline: true },
    ],
    sampleData: {
      id: "demo-sell-408",
      approved: true,
      finalPrice: 302,
    },
  },
  {
    key: "sell_order.payment_proof_uploaded",
    category: "sell_orders",
    title: "Comprobante de Pago al Vendedor",
    description: "El administrador adjuntó el comprobante de transferencia saliente.",
    color: 0x22c55e,
    adminPath: "/admin/panel/orders/listing",
    sampleSummary: "Se cargó el comprobante de pago al vendedor en `#demo-sell-408` (`pago-vendedor.png`).",
    sampleFields: [
      { name: "Venta", value: "#demo-sell-408", inline: true },
      { name: "Archivo", value: "pago-vendedor.png", inline: true },
    ],
    sampleData: {
      orderId: "demo-sell-408",
      proofType: "admin",
      originalName: "pago-vendedor.png",
    },
  },

  // === Cotizaciones ===
  {
    key: "quote.created",
    category: "quotes",
    title: "Nueva Solicitud de Cotización",
    description: "Un cliente solicitó cotización personalizada para sus ítems.",
    color: 0x8b5cf6,
    adminPath: "/admin/panel/quotes",
    sampleSummary: "**NiKoTest** solicitó cotización para **4 ítems** (`#demo-quo-77`).",
    sampleFields: [
      { name: "Cotización", value: "#demo-quo-77", inline: true },
      { name: "Usuario", value: "NiKoTest", inline: true },
      { name: "Ítems", value: "4 skins", inline: true },
    ],
    sampleData: {
      quoteId: "demo-quo-77",
      userName: "NiKoTest",
      itemsCount: 4,
      status: "PENDING",
    },
  },
  {
    key: "quote.answered",
    category: "quotes",
    title: "Cotización Respondida",
    description: "El administrador envió los precios cotizados al usuario.",
    color: 0x6366f1,
    adminPath: "/admin/panel/quotes",
    sampleSummary: "Se respondió la cotización `#demo-quo-77` con un total de **$415.00 USD**.",
    sampleFields: [
      { name: "Cotización", value: "#demo-quo-77", inline: true },
      { name: "Total Cotizado", value: "$415.00 USD", inline: true },
      { name: "Estado", value: "QUOTED", inline: true },
    ],
    sampleData: {
      quoteId: "demo-quo-77",
      totalQuotedUsd: 415,
      status: "QUOTED",
    },
  },
  {
    key: "quote.auto_rejected",
    category: "quotes",
    title: "Cotización Auto-Rechazada",
    description: "Cotización vencida cancelada automáticamente por el scheduler.",
    color: 0xe11d48,
    adminPath: "/admin/panel/quotes",
    sampleSummary: "La cotización `#demo-quo-41` venció y fue rechazada automáticamente.",
    sampleFields: [
      { name: "Cotización", value: "#demo-quo-41", inline: true },
      { name: "Estado", value: "CANCELLED", inline: true },
    ],
    sampleData: {
      quoteId: "demo-quo-41",
      status: "CANCELLED",
      reason: "AUTO_REJECT_TIMEOUT",
    },
  },

  // === Rifas & Sorteos ===
  {
    key: "raffle.chances_purchased",
    category: "raffles",
    title: "Compra de Chances en Rifa",
    description: "Un usuario reservó o compró tickets/chances para una rifa activa.",
    color: 0xec4899,
    adminPath: "/admin/panel/raffles",
    sampleSummary: "**Otochi** compró **5 chances** para **Rifa ★ Butterfly Knife | Fade** ($25.00 USD).",
    sampleFields: [
      { name: "Rifa", value: "★ Butterfly Knife | Fade", inline: true },
      { name: "Chances", value: "5", inline: true },
      { name: "Total", value: "$25.00 USD", inline: true },
    ],
    sampleData: {
      orderId: "demo-raf-ord-12",
      raffleName: "★ Butterfly Knife | Fade",
      ticketsCount: 5,
      totalPrice: 25,
    },
  },
  {
    key: "raffle.chances_approved",
    category: "raffles",
    title: "Chances Acreditadas",
    description: "Los tickets de rifa fueron confirmados y emitidos al participante.",
    color: 0x10b981,
    adminPath: "/admin/panel/raffles",
    sampleSummary: "Se acreditaron **5 chances** en **★ Butterfly Knife | Fade** (orden `#demo-raf-ord-12`).",
    sampleFields: [
      { name: "Orden", value: "#demo-raf-ord-12", inline: true },
      { name: "Chances", value: "5 acreditadas", inline: true },
      { name: "Monto", value: "$25.00 USD", inline: true },
    ],
    sampleData: {
      orderId: "demo-raf-ord-12",
      ticketsCount: 5,
      totalPrice: 25,
      status: "COMPLETED",
    },
  },
  {
    key: "raffle.completed",
    category: "raffles",
    title: "Rifa Finalizada con Ganador",
    description: "Se ejecutó el sorteo de una rifa y se eligió al ganador.",
    color: 0xeab308,
    adminPath: "/admin/panel/raffles",
    sampleSummary: "¡Rifa **★ Butterfly Knife | Fade** sorteada! Ganador: **LuckyPlayer** (Ticket #42).",
    sampleFields: [
      { name: "Rifa", value: "★ Butterfly Knife | Fade", inline: true },
      { name: "Ganador", value: "LuckyPlayer", inline: true },
      { name: "Ticket", value: "#42", inline: true },
    ],
    sampleData: {
      raffleId: "demo-raffle-01",
      raffleName: "★ Butterfly Knife | Fade",
      winnerName: "LuckyPlayer",
      ticketNumber: 42,
    },
  },
  {
    key: "draw.completed",
    category: "raffles",
    title: "Sorteo por Participaciones Finalizado",
    description: "Se sorteó un evento de participaciones y hay ganador.",
    color: 0xfacc15,
    adminPath: "/admin/panel/participation-draws",
    sampleSummary: "Sorteo **Sorteo Mensual VIP** finalizado. Ganador: **Otochi**.",
    sampleFields: [
      { name: "Sorteo", value: "Sorteo Mensual VIP", inline: true },
      { name: "Ganador", value: "Otochi", inline: true },
      { name: "Premio", value: "AWP | Asiimov (FT)", inline: true },
    ],
    sampleData: {
      drawId: "demo-draw-03",
      drawName: "Sorteo Mensual VIP",
      winnerName: "Otochi",
      prizeName: "AWP | Asiimov (FT)",
    },
  },

  // === Soporte / Tickets ===
  {
    key: "ticket.created",
    category: "tickets",
    title: "Nuevo Ticket de Soporte",
    description: "Un cliente abrió un nuevo ticket de consulta o reclamo.",
    color: 0x06b6d4,
    adminPath: "/admin/panel/tickets",
    sampleSummary: "**Otochi** abrió el ticket **Consulta sobre envío de trade** (`#demo-tkt-91`).",
    sampleFields: [
      { name: "Ticket", value: "#demo-tkt-91", inline: true },
      { name: "Usuario", value: "Otochi", inline: true },
      { name: "Asunto", value: "Consulta sobre envío de trade", inline: false },
    ],
    sampleData: {
      ticketId: "demo-tkt-91",
      orderId: "demo-ord-1042",
      userName: "Otochi",
      subject: "Consulta sobre envío de trade",
    },
  },
  {
    key: "ticket.message_added",
    category: "tickets",
    title: "Nuevo Mensaje en Ticket",
    description: "Un cliente envió un nuevo mensaje dentro de un ticket.",
    color: 0x3b82f6,
    adminPath: "/admin/panel/tickets",
    sampleSummary: "**Otochi** escribió en `#demo-tkt-91`: *“Ya subí el comprobante, ¿me confirman?”*",
    sampleFields: [
      { name: "Ticket", value: "#demo-tkt-91", inline: true },
      { name: "Remitente", value: "Otochi", inline: true },
    ],
    sampleData: {
      ticketId: "demo-tkt-91",
      senderName: "Otochi",
      senderRole: "USER",
      preview: "Ya subí el comprobante, ¿me confirman?",
    },
  },

  // === Comunidad & Sistema ===
  {
    key: "review.created",
    category: "community",
    title: "Nueva Reseña Recibida",
    description: "Un usuario publicó una reseña pendiente de revisión en la tienda.",
    color: 0xa3e635,
    adminPath: "/admin/panel/reviews",
    sampleSummary: "**Otochi** dejó una reseña de **5★**: *“Entrega en menos de 2 minutos, 10/10.”*",
    sampleFields: [
      { name: "Autor", value: "Otochi", inline: true },
      { name: "Calificación", value: "5 / 5 ★", inline: true },
    ],
    sampleData: {
      reviewId: "demo-rev-19",
      userName: "Otochi",
      rating: 5,
      comment: "Entrega en menos de 2 minutos, 10/10.",
    },
  },
];

const EVENT_DEFINITION_MAP = new Map<WebhookEventKey, WebhookEventDefinition>(
  WEBHOOK_EVENT_CATALOG.map((item) => [item.key, item]),
);

const MAX_DELIVERY_LOGS = 35;
const REQUEST_TIMEOUT_MS = 12_000;
const deliveryLogs: WebhookDeliveryLog[] = [];
const orderNotificationSuppressionStorage = new AsyncLocalStorage<boolean>();

function recordDeliveryLog(entry: WebhookDeliveryLog) {
  deliveryLogs.unshift(entry);
  if (deliveryLogs.length > MAX_DELIVERY_LOGS) {
    deliveryLogs.length = MAX_DELIVERY_LOGS;
  }
}

export function detectWebhookFormat(url: string | null | undefined): WebhookTargetFormat {
  if (!url) return "json";
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (
      (host === "discord.com" ||
        host === "discordapp.com" ||
        host === "ptb.discord.com" ||
        host === "canary.discord.com") &&
      path.includes("/api/webhooks/")
    ) {
      return "discord";
    }
    if (host === "hooks.slack.com" && path.startsWith("/services/")) {
      return "slack";
    }
  } catch {
    // Fallback to standard JSON payload
  }
  return "json";
}

function buildFrontendUrl(adminPath?: string) {
  const base = (process.env.FRONTEND_URL || "").split(",")[0]?.trim().replace(/\/+$/, "");
  if (!base || !adminPath) return undefined;
  return `${base}${adminPath.startsWith("/") ? adminPath : `/${adminPath}`}`;
}

function formatPayloadForTarget(
  format: WebhookTargetFormat,
  def: WebhookEventDefinition | undefined,
  input: WebhookDispatchInput,
): Record<string, unknown> {
  const titleText = `${input.simulated ? "[SIMULACIÓN] " : ""}${input.title || def?.title || input.event}`;
  const fullUrl = buildFrontendUrl(input.adminPath || def?.adminPath);
  const timestamp = new Date().toISOString();

  if (format === "discord") {
    return {
      username: "JabbuStore",
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: titleText.slice(0, 256),
          description: input.summary.slice(0, 4000),
          url: fullUrl,
          color: def?.color ?? 0xd946ef,
          fields: (input.fields || []).slice(0, 12).map((f) => ({
            name: String(f.name || "-").slice(0, 256),
            value: String(f.value || "-").slice(0, 1024),
            inline: f.inline ?? true,
          })),
          footer: {
            text: `JabbuStore • ${input.event}`,
          },
          timestamp,
        },
      ],
    };
  }

  if (format === "slack") {
    const lines = [
      `*${titleText}*`,
      input.summary.replace(/\*\*/g, "*"),
      ...(input.fields || []).map((f) => `• *${f.name}:* ${f.value}`),
      ...(fullUrl ? [`<${fullUrl}|Ver en Admin>`] : []),
    ];
    return {
      text: lines.join("\n"),
    };
  }

  return {
    event: input.event,
    category: def?.category ?? "orders",
    simulated: Boolean(input.simulated),
    timestamp,
    title: titleText,
    summary: input.summary,
    fields: input.fields || [],
    adminUrl: fullUrl || null,
    data: input.data,
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class WebhookService {
  static getCatalog() {
    return WEBHOOK_EVENT_CATALOG;
  }

  static getDeliveryLogs(): WebhookDeliveryLog[] {
    return [...deliveryLogs];
  }

  static async dispatchEvent(input: WebhookDispatchInput): Promise<WebhookDispatchResult> {
    const startedAt = Date.now();
    const def = EVENT_DEFINITION_MAP.get(input.event);

    let targetUrl = input.targetUrlOverride?.trim() || "";
    if (!targetUrl) {
      const settings = await prisma?.adminSettings
        ?.findFirst?.({
          select: { webhookUrl: true },
        })
        ?.catch(() => null);
      targetUrl = settings?.webhookUrl?.trim() || "";
    }

    if (!targetUrl) {
      return {
        ok: false,
        skipped: true,
        event: input.event,
        format: "json",
        statusCode: null,
        durationMs: Date.now() - startedAt,
        error: "Webhook URL no configurada.",
        responseSnippet: null,
        payloadPreview: formatPayloadForTarget("json", def, input),
      };
    }

    const format = detectWebhookFormat(targetUrl);
    const payload = formatPayloadForTarget(format, def, input);
    const body = JSON.stringify(payload);

    let targetHost = targetUrl;
    try {
      targetHost = new URL(targetUrl).host;
    } catch {
      // keep raw
    }

    const signingSecret = process.env.OUTBOUND_WEBHOOK_SECRET;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "User-Agent": "JabbuStore-Webhook-Agent/2.0",
      "X-Jabbu-Event": input.event,
    };

    if (signingSecret && format === "json") {
      headers["X-Jabbu-Signature"] = crypto
        .createHmac("sha256", signingSecret)
        .update(body)
        .digest("hex");
    }

    const maxAttempts = 2;
    let lastStatus: number | null = null;
    let lastError: string | null = null;
    let lastSnippet: string | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error("WEBHOOK_TIMEOUT")), REQUEST_TIMEOUT_MS);

      try {
        const response = await fetch(targetUrl, {
          method: "POST",
          headers,
          body,
          redirect: "error",
          signal: controller.signal,
        });
        clearTimeout(timeout);

        lastStatus = response.status;
        const text = await response.text().catch(() => "");
        lastSnippet = text ? text.slice(0, 280) : null;

        if (response.ok) {
          const durationMs = Date.now() - startedAt;
          recordDeliveryLog({
            id: crypto.randomUUID(),
            event: input.event,
            simulated: Boolean(input.simulated),
            format,
            targetHost,
            ok: true,
            statusCode: response.status,
            durationMs,
            error: null,
            responseSnippet: lastSnippet,
            timestamp: new Date().toISOString(),
          });
          return {
            ok: true,
            event: input.event,
            format,
            statusCode: response.status,
            durationMs,
            error: null,
            responseSnippet: lastSnippet,
            payloadPreview: payload,
          };
        }

        lastError = `HTTP ${response.status}${lastSnippet ? `: ${lastSnippet}` : ""}`;

        // Retry on Discord/gateway rate limits or upstream 5xx
        if ((response.status === 429 || response.status >= 500) && attempt < maxAttempts) {
          const retryAfter = Number(response.headers.get("retry-after") || "0");
          const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 3000)
            : 600;
          await sleep(waitMs);
          continue;
        }
        break;
      } catch (err: unknown) {
        clearTimeout(timeout);
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg === "WEBHOOK_TIMEOUT" ? `Timeout luego de ${REQUEST_TIMEOUT_MS}ms` : msg;
        if (attempt < maxAttempts) {
          await sleep(500);
          continue;
        }
      }
    }

    const durationMs = Date.now() - startedAt;
    console.error(`[WebhookService] Failed ${input.event} (${format}) -> ${targetHost}: ${lastError}`);
    recordDeliveryLog({
      id: crypto.randomUUID(),
      event: input.event,
      simulated: Boolean(input.simulated),
      format,
      targetHost,
      ok: false,
      statusCode: lastStatus,
      durationMs,
      error: lastError,
      responseSnippet: lastSnippet,
      timestamp: new Date().toISOString(),
    });

    return {
      ok: false,
      event: input.event,
      format,
      statusCode: lastStatus,
      durationMs,
      error: lastError,
      responseSnippet: lastSnippet,
      payloadPreview: payload,
    };
  }

  static dispatchBackground(input: WebhookDispatchInput) {
    void this.dispatchEvent(input).catch((err) => {
      console.error("[WebhookService] Unexpected dispatch error:", err);
    });
  }

  static async simulateEvent(
    eventKey: WebhookEventKey,
    targetUrlOverride?: string | null,
  ): Promise<WebhookDispatchResult> {
    const def = EVENT_DEFINITION_MAP.get(eventKey);
    if (!def) {
      throw new Error(`Evento de webhook desconocido: ${eventKey}`);
    }

    return this.dispatchEvent({
      event: def.key,
      title: def.title,
      summary: def.sampleSummary,
      fields: def.sampleFields,
      data: def.sampleData,
      adminPath: def.adminPath,
      simulated: true,
      targetUrlOverride,
    });
  }

  /**
   * Runs an async operation while suppressing automatic `sendOrderNotification`
   * webhooks (used when a caller emits a more specific webhook event instead).
   */
  static suppressOrderNotifications<T>(fn: () => Promise<T>): Promise<T> {
    return orderNotificationSuppressionStorage.run(true, fn);
  }

  /**
   * Sends an order lifecycle webhook notification in the background.
   */
  static async sendOrderNotification(
    order: Order,
    legacyEvent: "order.created" | "order.status_updated",
    extra?: { userName?: string },
  ) {
    if (orderNotificationSuppressionStorage.getStore() === true) {
      return;
    }

    try {
      const metadata =
        (order as any)?.metadata &&
        typeof (order as any).metadata === "object" &&
        !Array.isArray((order as any).metadata)
          ? ((order as any).metadata as Record<string, any>)
          : {};
      const isRaffle = Boolean(metadata.raffleId);
      const isSell = order.type === "SELL";

      let event: WebhookEventKey = legacyEvent;
      if (isRaffle) {
        if (legacyEvent === "order.created") {
          event = "raffle.chances_purchased";
        } else if (order.status === "COMPLETED" || order.status === "PAID") {
          event = "raffle.chances_approved";
        } else {
          event = "order.status_updated";
        }
      } else if (isSell) {
        if (legacyEvent === "order.created") {
          event = "sell_order.created";
        } else if ((order.status as string) === "RETENTION") {
          event = "sell_order.retention_started";
        } else {
          event = "sell_order.status_updated";
        }
      }

      let userName = extra?.userName;
      if (!userName && order.userId) {
        const user = await prisma.user.findUnique({
          where: { id: order.userId },
          select: { name: true },
        }).catch(() => null);
        userName = user?.name || undefined;
      }

      const shortId = `#${String(order.id).slice(0, 8)}`;
      const totalStr = `$${Number(order.totalPrice || 0).toFixed(2)} USD`;
      const items = Array.isArray(order.items) ? order.items : [];
      const itemsPreview = items.length
        ? items
            .slice(0, 5)
            .map((item) => item.name)
            .join(", ") + (items.length > 5 ? ` (+${items.length - 5} más)` : "")
        : "-";

      const adminPath = isRaffle
        ? `/admin/panel/raffle-purchases/${metadata.raffleId}/${order.id}`
        : isSell
          ? `/admin/panel/orders/listing?id=${order.id}`
          : `/admin/panel/orders/purchase?id=${order.id}`;

      const def = EVENT_DEFINITION_MAP.get(event);
      const summaryByEvent: Partial<Record<WebhookEventKey, string>> = {
        "order.created": `**${userName || "Cliente"}** creó la orden de compra **${shortId}** por **${totalStr}**.`,
        "order.status_updated": `La orden de compra **${shortId}** cambió a estado **${order.status}**.`,
        "sell_order.created": `**${userName || "Cliente"}** creó la solicitud de venta **${shortId}** por **${totalStr}**.`,
        "sell_order.status_updated": `La venta **${shortId}** cambió a estado **${order.status}**.`,
        "sell_order.retention_started": `La venta **${shortId}** de **${userName || "Cliente"}** ingresó a retención de 7 días (**${totalStr}**).`,
        "raffle.chances_purchased": `**${userName || "Cliente"}** reservó **${metadata.ticketsCount || items.length || 1} chances** en **${metadata.raffleName || "Rifa"}** (**${totalStr}**).`,
        "raffle.chances_approved": `Se acreditaron **${metadata.ticketsCount || items.length || 1} chances** en **${metadata.raffleName || "Rifa"}** (orden **${shortId}**).`,
      };

      const fields: WebhookField[] = [
        { name: "Orden", value: shortId, inline: true },
        { name: "Estado", value: String(order.status), inline: true },
        { name: "Total", value: totalStr, inline: true },
        { name: "Cliente", value: userName || order.userId, inline: true },
        { name: "Pago", value: String((order as any).paymentMethod || "-"), inline: true },
        { name: "Ítems", value: itemsPreview, inline: false },
      ];

      this.dispatchBackground({
        event,
        title: def?.title,
        summary: summaryByEvent[event] || `Evento ${event} en orden ${shortId} (${totalStr}).`,
        fields,
        adminPath,
        data: {
          id: order.id,
          userId: order.userId,
          userName: userName || null,
          type: order.type,
          status: order.status,
          totalPrice: order.totalPrice,
          paymentMethod: (order as any).paymentMethod || null,
          metadata,
          items: items.map((item) => ({
            id: item.id,
            assetId: item.assetId,
            name: item.name,
            price: item.price,
            iconUrl: item.iconUrl || null,
          })),
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
        },
      });
    } catch (err: any) {
      console.error("[WebhookService] Error building order webhook payload:", err?.message || err);
    }
  }
}
