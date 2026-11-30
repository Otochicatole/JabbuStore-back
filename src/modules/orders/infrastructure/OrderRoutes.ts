import { Router } from "express";
import { OrderController } from "./OrderController";
import { PrismaOrderRepository } from "./PrismaOrderRepository";
import {
  CreatePurchaseOrderUseCase,
  CreateSellOrderUseCase,
  GetUserOrdersUseCase,
  GetAllOrdersUseCase,
  UpdateOrderStatusUseCase,
} from "../application/OrderUseCases";
import {
  authMiddleware,
  adminOnly,
} from "../../../shared/infrastructure/middlewares/authMiddleware";
import { validate } from "../../../shared/infrastructure/middlewares/validationMiddleware";
import { PrismaNotificationRepository } from "../../notifications/infrastructure/PrismaNotificationRepository";
import { uploadPaymentProof } from "./PaymentProofStorage";
import { CheckoutBaseAmountResolver } from "../../payment-quotes/application/CheckoutBaseAmountResolver";
import {
  CreatePaymentQuoteUseCase,
  PaymentQuoteTokenService,
  VerifyPaymentQuoteUseCase,
} from "../../payment-quotes/application/PaymentQuoteUseCases";
import { dolarApiExchangeRateProvider } from "../../currency-conversion/infrastructure/CurrencyConversionDependencies";
import { PaymentQuoteController } from "../../payment-quotes/infrastructure/PaymentQuoteController";
import { createPaymentQuoteSchema } from "../../payment-quotes/infrastructure/paymentQuoteSchemas";

const router = Router();

const orderRepository = new PrismaOrderRepository();
const createPurchaseOrderUseCase = new CreatePurchaseOrderUseCase(
  orderRepository,
);
const createSellOrderUseCase = new CreateSellOrderUseCase(orderRepository);
const getUserOrdersUseCase = new GetUserOrdersUseCase(orderRepository);
const getAllOrdersUseCase = new GetAllOrdersUseCase(orderRepository);
const prismaNotificationRepo = new PrismaNotificationRepository();
const checkoutBaseAmountResolver = new CheckoutBaseAmountResolver();
const paymentQuoteTokenService = new PaymentQuoteTokenService();
const paymentQuoteController = new PaymentQuoteController(
  new CreatePaymentQuoteUseCase(
    checkoutBaseAmountResolver,
    dolarApiExchangeRateProvider,
    paymentQuoteTokenService,
  ),
);
const updateOrderStatusUseCase = new UpdateOrderStatusUseCase(
  orderRepository,
  prismaNotificationRepo,
);

const orderController = new OrderController(
  createPurchaseOrderUseCase,
  createSellOrderUseCase,
  getUserOrdersUseCase,
  getAllOrdersUseCase,
  updateOrderStatusUseCase,
  checkoutBaseAmountResolver,
  new VerifyPaymentQuoteUseCase(paymentQuoteTokenService),
);

// Client Routes
router.post("/payment-quote", authMiddleware, validate(createPaymentQuoteSchema), (req, res) =>
  paymentQuoteController.create(req, res),
);
router.post("/", authMiddleware, (req, res) =>
  orderController.createPurchaseOrder(req, res),
);
router.post("/sell", authMiddleware, (req, res) =>
  orderController.createSellOrder(req, res),
);
router.post("/validate", authMiddleware, (req, res) =>
  orderController.validateOrder(req, res),
);
router.post("/validate-cart", (req, res) =>
  orderController.validateCart(req, res),
);
router.get("/me", authMiddleware, (req, res) =>
  orderController.getMyOrders(req, res),
);
router.patch("/:id/cancel-payment", authMiddleware, (req, res) =>
  orderController.cancelPaymentOrder(req, res),
);
router.post(
  "/:id/payment-proof/buyer",
  authMiddleware,
  uploadPaymentProof.single("proof"),
  (req, res) => orderController.uploadBuyerPaymentProof(req, res),
);
router.post(
  "/:id/payment-proof/admin",
  authMiddleware,
  adminOnly,
  uploadPaymentProof.single("proof"),
  (req, res) => orderController.uploadAdminPaymentProof(req, res),
);
router.get("/:id/payment-proof/:proofType", authMiddleware, (req, res) =>
  orderController.getPaymentProof(req, res),
);

// Public Webhook (Sin autenticación para recibir notificaciones asíncronas de Mercado Pago)
router.post("/webhook/mercadopago", (req, res) =>
  orderController.handleMercadoPagoWebhook(req, res),
);

// Public Webhook NOWPayments (Sin autenticación para recibir notificaciones asíncronas de NOWPayments)
router.post("/webhook/nowpayments", (req, res) =>
  orderController.handleNOWPaymentsWebhook(req, res),
);

// Public Webhook/Callback PayPal para capturar el pago tras la aprobación del cliente
router.post("/webhook/paypal", (req, res) =>
  orderController.handlePayPalWebhook(req, res),
);

// Client requote approval/rejection routes
router.post("/:id/approve-requote", authMiddleware, (req, res) =>
  orderController.approveRequote(req, res),
);
router.post("/:id/reject-requote", authMiddleware, (req, res) =>
  orderController.rejectRequote(req, res),
);

// Admin Routes
router.get("/analytics", authMiddleware, adminOnly, (req, res) =>
  orderController.getAnalytics(req, res),
);
router.get("/all", authMiddleware, adminOnly, (req, res) =>
  orderController.getAllOrders(req, res),
);
router.patch("/:id/items/:itemId/cost", authMiddleware, adminOnly, (req, res) =>
  orderController.updateOrderItemCost(req, res),
);
router.patch("/:id/status", authMiddleware, adminOnly, (req, res) =>
  orderController.updateStatus(req, res),
);
router.patch("/:id/requote", authMiddleware, adminOnly, (req, res) =>
  orderController.requote(req, res),
);

export default router;
