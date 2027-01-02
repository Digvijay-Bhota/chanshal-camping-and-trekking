import express, { Request, Response } from "express"
import cors from "cors"
import cookieParser from "cookie-parser"
import rateLimit from "express-rate-limit"
import { pool } from "./db"
import { logInfo, logError, LogContext } from "./logger"
import { executeGatewayRefund, getRazorpayInstance } from "./modules/payments/gateway-refund"
import { assertLiveWebhookSecret, getPaymentMode } from "./modules/payments/payment-mode"
import {
  findAllProperties,
  findPropertyById,
  findAllPropertiesForAdmin,
  createProperty,
  updateProperty,
  UpdatePropertyInput,
  setPropertyActive,
} from "./modules/properties/property.repository"
import { isPriceBasis, PRICE_OPTION_MESSAGES } from "./modules/properties/pricing"
import {
  findActivePriceOptionsByPropertyIds,
  findPriceOptionsForAdmin,
  createPriceOption,
  updatePriceOption,
  setPriceOptionActive,
  deletePriceOption,
} from "./modules/properties/price-option.repository"
import {
  findImagesByProperties,
  findImagesForAdmin,
  addPropertyImage,
  updatePropertyImage,
  reorderPropertyImages,
  deletePropertyImage,
  type ImageMutation,
} from "./modules/properties/property-image.repository"
import crypto from "crypto"
import {
  createPaymentRecord,
  findPaymentByOrderId,
  capturePaymentAndConfirmBooking,
  markPaymentFailed,
  prepareRefundTransaction,
  recordRefundSuccess,
  recordRefundFailure,
  createPaymentOrderWithLock,
  BookingNotConfirmableError,
  claimRefundForCancelledBookingPayment,
  isRealProviderPaymentId,
  storeMissingProviderPaymentId,
  Payment,
} from "./modules/payments/payment.repository"
import {
  findUserById,
  findUserByEmail,
  findUserByPhone,
  createUser,
  updateUserPhone,
  updateUserPasswordHash,
} from "./modules/users/user.repository"
import { hashPassword, verifyPassword } from "./modules/users/password.util"
import { resolveStay, todayInIndia } from "./modules/bookings/stay-dates"
import { evaluateCancellation, cancellationBlockedMessage } from "./config/cancellation-policy"
import { startExpirySweep } from "./modules/bookings/expiry-sweep"
import { startRefundRecoverySweep } from "./modules/payments/refund-recovery-sweep"
import { signAuthToken } from "./modules/auth/auth.util"
import {
  requireAuth,
  requireAdmin,
  AuthenticatedRequest,
} from "./modules/auth/auth.middleware"
import {
  Booking,
  UserBooking,
  createBooking,
  findAllBookings,
  findBookingById,
  findBookingsByUserId,
  deleteBookingForUser,
  cancelBookingForUser,
  cancelBookingById,
  findOverlappingBooking,
  createBookingTransaction,
  findAllBookingsWithDetails,
  updateBookingStatus,
} from "./modules/bookings/booking.repository"
import {
  checkPropertyAvailability,
  getAdminPropertyAvailability,
  getPropertyAvailabilityBlocks,
  createPropertyAvailabilityBlock,
  deletePropertyAvailabilityBlock,
} from "./modules/availability/availability.repository"
import { isOnlineBookingTrek, trekName } from "./modules/treks/trek-catalog"
import {
  createTrekBatch,
  findAllBatchesForAdmin,
  findTrekOfBatch,
  findUpcomingOpenBatches,
  parseNewTrekBatch,
  parseTrekBatchChanges,
  updateTrekBatch,
} from "./modules/treks/trek-batch.repository"
import {
  createTrekBookingTransaction,
  MAX_PEOPLE_PER_TREK_BOOKING,
} from "./modules/treks/trek-booking.repository"

// Checked before anything is set up, in every production runtime (listener or serverless).
assertLiveWebhookSecret()
logInfo("Payment mode", { paymentMode: getPaymentMode() })

const app = express()

app.set("trust proxy", 1)

// Comment
app.use(
  cors({
    // The site is reached on its Vercel address (FRONTEND_URL) and on its own subdomain.
    origin: [process.env.FRONTEND_URL || "http://localhost:5173", "https://chanshalcamps.pahadiroots.com.de"],
    credentials: true,
  }),
)

function isRefundInProgressOrDone(paymentStatus: string): boolean {
  return paymentStatus === "refunded" || paymentStatus === "refund_pending"
}

// Webhook response for a payment that arrived for a cancelled booking.
// 2xx = handled (Razorpay stops retrying); 500 = retryable, Razorpay will redeliver.
function respondToCancelledBookingRefund(
  respond: (status: number, message: string) => Response,
  outcome: CancelledBookingRefundOutcome,
): Response {
  if (outcome.status === "refunded") {
    return respond(200, "Booking was cancelled; payment refunded automatically")
  }
  if (outcome.status === "already_handled") {
    return respond(200, "Payment already refunded or refund in progress")
  }
  if (outcome.status === "refund_failed") {
    return respond(500, "Automatic refund failed; it will be retried")
  }
  return respond(500, `Cannot refund payment for cancelled booking (${outcome.reason})`)
}

// Whether a webhook payment entity is for exactly the amount and currency we stored.
function paymentEntityMatchesRecord(entity: Record<string, any>, paymentRecord: Payment): boolean {
  return (
    Number(entity.amount) === Math.round(paymentRecord.amount * 100) &&
    String(entity.currency || "") === paymentRecord.currency
  )
}

// A payment can already be captured while its stored gateway id is missing or a placeholder
// (an older version confirmed order.paid without a real id). Fill in the real one so the
// payment can be refunded. Callers must have verified the signature, and for webhooks the
// amount and currency. A stored real id is never replaced. Returns true if an id was stored.
async function backfillProviderPaymentId(
  paymentRecord: Payment,
  razorpayPaymentId: unknown,
  source: string,
): Promise<boolean> {
  if (
    isRealProviderPaymentId(paymentRecord.providerPaymentId) ||
    !isRealProviderPaymentId(razorpayPaymentId)
  ) {
    return false
  }
  const { stored } = await storeMissingProviderPaymentId(paymentRecord.id, razorpayPaymentId)
  if (stored) {
    logInfo("Stored missing provider payment id on captured payment", {
      route: source,
      bookingId: paymentRecord.bookingId,
      paymentId: paymentRecord.id,
    })
  }
  return stored
}

// HMAC-SHA256 checkout signature over "order_id|payment_id", compared in constant time.
function isValidCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  const expected = crypto
    .createHmac("sha256", keySecret.trim())
    .update(`${orderId}|${paymentId}`)
    .digest("hex")
  const sigBuffer = Buffer.from(signature)
  const expBuffer = Buffer.from(expected)
  return sigBuffer.length === expBuffer.length && crypto.timingSafeEqual(sigBuffer, expBuffer)
}

// ⚡ RAZORPAY WEBHOOK ROUTE (RAW BODY PARSER FOR SIGNATURE VERIFICATION)
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  async (req: Request, res: Response) => {
    // One log line per response. Fields are only the event name, status, our own fixed outcome
    // text and the order id: never the body, headers, signature, secret or customer details.
    let eventName = "unknown"
    let loggedOrderId: string | undefined
    const respond = (status: number, message: string): Response => {
      logInfo("Razorpay webhook handled", {
        event: eventName,
        httpStatus: status,
        outcome: message,
        ...(loggedOrderId ? { razorpayOrderId: loggedOrderId } : {}),
      })
      return res.status(status).json({ message })
    }

    const signature = req.headers["x-razorpay-signature"]
    if (!signature || typeof signature !== "string" || signature.trim() === "") {
      return respond(400, "Missing webhook signature")
    }

    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET
    if (!webhookSecret || !webhookSecret.trim()) {
      console.error("RAZORPAY_WEBHOOK_SECRET is not configured")
      return respond(500, "Webhook configuration error")
    }

    const rawBody = req.body
    if (!Buffer.isBuffer(rawBody)) {
      return respond(400, "Invalid raw request body")
    }

    // 1. Signature Verification using HMAC-SHA256 & timing-safe comparison
    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret.trim())
      .update(rawBody)
      .digest("hex")

    const sigBuffer = Buffer.from(signature.trim())
    const expBuffer = Buffer.from(expectedSignature)

    const isValid =
      sigBuffer.length === expBuffer.length &&
      crypto.timingSafeEqual(sigBuffer, expBuffer)

    if (!isValid) {
      return respond(400, "Invalid webhook signature")
    }

    // 2. Parse JSON Payload
    let eventData: { event?: string; payload?: Record<string, any> }
    try {
      eventData = JSON.parse(rawBody.toString("utf-8"))
    } catch {
      return respond(400, "Malformed JSON payload")
    }

    const { event, payload } = eventData
    if (typeof event === "string") eventName = event
    if (!event || !payload) {
      return respond(400, "Invalid event payload structure")
    }

    try {
      if (event === "payment.captured") {
        const paymentEntity = payload.payment?.entity
        if (!paymentEntity) {
          return respond(400, "Missing payment entity in payload")
        }

        const razorpayPaymentId = String(paymentEntity.id || "")
        const razorpayOrderId = String(paymentEntity.order_id || "")
        loggedOrderId = razorpayOrderId || undefined
        const amount = Number(paymentEntity.amount)
        const currency = String(paymentEntity.currency || "")

        if (!razorpayOrderId) {
          return respond(400, "Missing order_id in payment entity")
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return respond(404, "Payment order not found")
        }

        // Idempotency check
        if (paymentRecord.status === "captured") {
          if (
            paymentEntity.status === "captured" &&
            paymentEntityMatchesRecord(paymentEntity, paymentRecord) &&
            (await backfillProviderPaymentId(
              paymentRecord,
              razorpayPaymentId,
              "/api/payments/webhook",
            ))
          ) {
            return respond(200, "Payment already captured; missing payment id stored")
          }
          return respond(200, "Payment already captured")
        }
        if (isRefundInProgressOrDone(paymentRecord.status)) {
          return respond(200, "Payment already refunded or refund in progress")
        }

        // Verify amount & currency match stored order
        const expectedAmountInPaise = Math.round(paymentRecord.amount * 100)
        if (amount !== expectedAmountInPaise || currency !== paymentRecord.currency) {
          return respond(400, "Payment amount or currency mismatch")
        }

        if (!isRealProviderPaymentId(razorpayPaymentId)) {
          return respond(400, "Missing or invalid payment id in payment entity")
        }

        try {
          await capturePaymentAndConfirmBooking(
            paymentRecord.id,
            paymentRecord.bookingId,
            razorpayPaymentId,
            signature.trim(),
          )
        } catch (captureError) {
          if (!(captureError instanceof BookingNotConfirmableError)) {
            throw captureError
          }
          // The booking was cancelled before this payment arrived. Never revive it:
          // refund the captured payment instead.
          if (paymentEntity.status !== "captured") {
            return respond(200, "Payment for cancelled booking is not captured; ignored")
          }
          return respondToCancelledBookingRefund(
            respond,
            await refundPaymentForCancelledBooking(
              paymentRecord,
              razorpayPaymentId,
              signature.trim(),
              "/api/payments/webhook",
            ),
          )
        }

        return respond(200, "Payment captured successfully")
      }

      if (event === "payment.failed") {
        const paymentEntity = payload.payment?.entity
        if (!paymentEntity) {
          return respond(400, "Missing payment entity in payload")
        }

        const razorpayOrderId = String(paymentEntity.order_id || "")
        loggedOrderId = razorpayOrderId || undefined
        const errorMessage =
          String(paymentEntity.error_description || paymentEntity.error_reason || "Payment failed")

        if (!razorpayOrderId) {
          return respond(400, "Missing order_id in payment entity")
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return respond(404, "Payment order not found")
        }

        // The settled-state guard is inside the UPDATE (atomic); null means nothing changed.
        const failedPayment = await markPaymentFailed(paymentRecord.id, errorMessage)
        if (!failedPayment) {
          return respond(200, "Payment already settled; failure ignored")
        }
        return respond(200, "Payment failure recorded")
      }

      if (event === "order.paid") {
        const orderEntity = payload.order?.entity
        if (!orderEntity) {
          return respond(400, "Missing order entity in payload")
        }

        const razorpayOrderId = String(orderEntity.id || "")
        loggedOrderId = razorpayOrderId || undefined
        const amount = Number(orderEntity.amount)
        const currency = String(orderEntity.currency || "")

        if (!razorpayOrderId) {
          return respond(400, "Missing order_id in payload")
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return respond(404, "Payment order not found")
        }

        // order.paid normally also carries the payment. Its id is only usable when it is a real
        // one, for this order, and captured.
        const orderPaymentEntity = payload.payment?.entity
        const orderPaymentId: string | null =
          isRealProviderPaymentId(orderPaymentEntity?.id) &&
          orderPaymentEntity.status === "captured" &&
          (!orderPaymentEntity.order_id || orderPaymentEntity.order_id === razorpayOrderId)
            ? orderPaymentEntity.id
            : null

        // Idempotency check
        if (paymentRecord.status === "captured") {
          if (
            orderPaymentId &&
            paymentEntityMatchesRecord(orderPaymentEntity, paymentRecord) &&
            (await backfillProviderPaymentId(
              paymentRecord,
              orderPaymentId,
              "/api/payments/webhook",
            ))
          ) {
            return respond(200, "Order already paid and captured; missing payment id stored")
          }
          return respond(200, "Order already paid and captured")
        }
        if (isRefundInProgressOrDone(paymentRecord.status)) {
          return respond(200, "Payment already refunded or refund in progress")
        }

        // Verify amount & currency
        const expectedAmountInPaise = Math.round(paymentRecord.amount * 100)
        if (amount !== expectedAmountInPaise || currency !== paymentRecord.currency) {
          return respond(400, "Payment amount or currency mismatch")
        }
        if (orderPaymentEntity && !paymentEntityMatchesRecord(orderPaymentEntity, paymentRecord)) {
          return respond(400, "Payment amount or currency mismatch")
        }

        if (!orderPaymentId) {
          // Never confirm without the real payment id: the payment could not be refunded later.
          // The matching payment.captured event (or the browser verify) carries it, so answer
          // 200 and do not make Razorpay retry this event.
          logInfo("order.paid without a captured payment id; confirmation deferred", {
            route: "/api/payments/webhook",
            bookingId: paymentRecord.bookingId,
            paymentId: paymentRecord.id,
          })
          return respond(200, "Order paid; confirmation deferred to payment.captured or verify")
        }

        try {
          await capturePaymentAndConfirmBooking(
            paymentRecord.id,
            paymentRecord.bookingId,
            orderPaymentId,
            signature.trim(),
          )
        } catch (captureError) {
          if (!(captureError instanceof BookingNotConfirmableError)) {
            throw captureError
          }
          // Cancelled before the payment arrived: refund it instead of reviving the booking.
          return respondToCancelledBookingRefund(
            respond,
            await refundPaymentForCancelledBooking(
              paymentRecord,
              orderPaymentId,
              signature.trim(),
              "/api/payments/webhook",
            ),
          )
        }

        return respond(200, "Order paid successfully")
      }

      // Return 200 for unknown / unhandled valid events
      return respond(200, "Webhook event received and ignored")
    } catch (error) {
      logError("Failed to process Razorpay webhook", {
        route: "/api/payments/webhook",
        method: "POST",
        error,
      })
      return respond(500, "Webhook processing failed")
    }
  },
)
app.use(express.json({limit: "100kb"}))
app.use(cookieParser())

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite:
    process.env.NODE_ENV === "production"
      ? ("none" as const)
      : ("lax" as const),
  secure: process.env.NODE_ENV === "production",
  maxAge: 7 * 24 * 60 * 60 * 1000,
}

// 🛡️ RATE LIMITERS
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many authentication attempts. Please try again later.",
  },
})

// Counts per authenticated user (this limiter always runs after requireAuth), and only
// failed attempts, so a successful change does not use up the budget.
export const changePasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `user:${(req as AuthenticatedRequest).userId ?? "anonymous"}`,
  message: {
    message: "Too many password change attempts. Please try again later.",
  },
})

export const paymentLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many payment requests. Please try again later.",
  },
})

export const bookingLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many booking requests. Please try again later.",
  },
})

// Re-exported so existing importers of these helpers from server.ts keep working.
export { logInfo, logError }
export type { LogContext }

// 🌐 ROOT
app.get("/", (_: Request, res: Response) => {
  res.send("API is running 🚀")
})

// 🗄️ DATABASE HEALTH CHECK
app.get("/api/health/db", async (_: Request, res: Response) => {
  try {
    const result = await pool.query("SELECT NOW()")

    res.json({
      status: "ok",
      database: "connected",
      time: result.rows[0].now,
      paymentMode: getPaymentMode(),
    })
  } catch (error) {
    console.error("Database health check failed:", error)

    res.status(500).json({
      status: "error",
      database: "disconnected",
      paymentMode: getPaymentMode(),
    })
  }
})

/* =========================
   USERS / AUTH
========================= */

// 👤 CURRENT USER
app.get(
  "/api/users/me",
  requireAuth,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    try {
      const user = await findUserById(userId)
      if (!user) {
        return res.status(401).json({ message: "Unauthorized" })
      }

      return res.json({
        user: {
          id: user.id,
          name: user.name,
          email: user.email ?? null,
          phone: user.phone ?? null,
          role: user.role,
        },
      })
    } catch (error) {
      logError("Failed to fetch authenticated user", {
        route: "/api/users/me",
        method: "GET",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to fetch user" })
    }
  },
)

// 🔑 USER REGISTER
app.post("/api/users/register", authLimiter, async (req: Request, res: Response) => {
  try {
    const { name, email, phone, password } = req.body

    if (!name || typeof name !== "string" || name.trim() === "") {
      return res.status(400).json({ message: "Name is required" })
    }

    if (!email || typeof email !== "string" || email.trim() === "") {
      return res.status(400).json({ message: "Email is required" })
    }

    if (!password || typeof password !== "string" || password.length < 8) {
      return res
        .status(400)
        .json({ message: "Password must be at least 8 characters long" })
    }

    const trimmedName = name.trim()
    const trimmedEmail = email.trim().toLowerCase()
    const trimmedPhone =
      typeof phone === "string" && phone.trim() ? phone.trim() : null

    const existingUser = await findUserByEmail(trimmedEmail)
    if (existingUser) {
      return res.status(409).json({ message: "Email already registered" })
    }

    if (trimmedPhone && (await findUserByPhone(trimmedPhone))) {
      return res.status(409).json({ message: "Phone number already registered" })
    }

    const passwordHash = await hashPassword(password)

    let user
    try {
      user = await createUser({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
        passwordHash,
      })
    } catch (error) {
      // A concurrent signup can win the race between the checks above and the insert.
      const pgError = error as { code?: string; constraint?: string }
      if (pgError.code === "23505") {
        if (pgError.constraint === "users_phone_key") {
          return res.status(409).json({ message: "Phone number already registered" })
        }
        if (pgError.constraint === "users_email_key") {
          return res.status(409).json({ message: "Email already registered" })
        }
      }
      throw error
    }

    const token = signAuthToken(user.id, user.role)
    res.cookie("auth_token", token, COOKIE_OPTIONS)

    return res.status(201).json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email ?? null,
        phone: user.phone ?? null,
      },
    })
  } catch (error) {
    logError("Failed to register user", {
      route: "/api/users/register",
      method: "POST",
      error,
    })
    return res.status(500).json({ message: "Failed to register user" })
  }
})

// 🔐 USER LOGIN
app.post("/api/users/login", authLimiter, async (req: Request, res: Response) => {
  try {
    const { email, phone, password } = req.body

    if (!password || typeof password !== "string" || password.length < 8) {
      return res
        .status(400)
        .json({ message: "Password must be at least 8 characters long" })
    }

    const trimmedEmail =
      typeof email === "string" && email.trim()
        ? email.trim().toLowerCase()
        : null
    const trimmedPhone =
      typeof phone === "string" && phone.trim() ? phone.trim() : null

    if (!trimmedEmail && !trimmedPhone) {
      return res
        .status(400)
        .json({ message: "At least one of email or phone is required" })
    }

    let user = null

    if (trimmedEmail) {
      user = await findUserByEmail(trimmedEmail)
    }

    if (!user && trimmedPhone) {
      user = await findUserByPhone(trimmedPhone)
    }

    if (!user || !user.passwordHash) {
      return res.status(401).json({ message: "Invalid credentials" })
    }

    const isValidPassword = await verifyPassword(password, user.passwordHash)
    if (!isValidPassword) {
      return res.status(401).json({ message: "Invalid credentials" })
    }

    const token = signAuthToken(user.id, user.role)
    res.cookie("auth_token", token, COOKIE_OPTIONS)

    const responseUser = {
      id: user.id,
      name: user.name,
      email: user.email ?? null,
      phone: user.phone ?? null,
    }

    return res.status(200).json({ user: responseUser })
  } catch (error) {
    logError("Failed to login user", {
      route: "/api/users/login",
      method: "POST",
      error,
    })
    return res.status(500).json({ message: "Failed to login user" })
  }
})

// 🔑 CHANGE PASSWORD (logged-in user; identity comes only from the auth cookie)
// bcrypt only uses the first 72 bytes of a password, so longer new passwords are refused
// rather than silently truncated.
const MAX_PASSWORD_BYTES = 72

app.post(
  "/api/auth/change-password",
  requireAuth,
  changePasswordLimiter,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.userId!
      const { currentPassword, newPassword } = req.body ?? {}

      if (
        typeof currentPassword !== "string" ||
        currentPassword === "" ||
        typeof newPassword !== "string"
      ) {
        return res
          .status(400)
          .json({ message: "Current password and new password are required" })
      }

      if (newPassword.length < 8) {
        return res
          .status(400)
          .json({ message: "Password must be at least 8 characters long" })
      }

      if (Buffer.byteLength(newPassword, "utf8") > MAX_PASSWORD_BYTES) {
        return res.status(400).json({
          message: `Password must be at most ${MAX_PASSWORD_BYTES} bytes long`,
        })
      }

      if (newPassword === currentPassword) {
        return res
          .status(400)
          .json({ message: "New password must be different from the current password" })
      }

      const user = await findUserById(userId)
      if (!user) {
        return res.status(401).json({ message: "Unauthorized" })
      }

      if (!user.passwordHash) {
        return res
          .status(400)
          .json({ message: "This account does not have a password set" })
      }

      const isCurrentValid = await verifyPassword(currentPassword, user.passwordHash)
      if (!isCurrentValid) {
        return res.status(401).json({ message: "Current password is incorrect" })
      }

      const newHash = await hashPassword(newPassword)
      const changedAtSec = await updateUserPasswordHash(user.id, newHash)
      if (changedAtSec === null) {
        return res.status(401).json({ message: "Unauthorized" })
      }

      // The change stamped password_changed_at, so every token issued before it (other
      // devices, stolen tokens) now fails requireAuth. Re-issue this session's token, dated
      // with the stamp itself so it is never older than the change. The token travels only
      // in the httpOnly cookie, not in the response body.
      res.cookie(
        "auth_token",
        signAuthToken(user.id, user.role, changedAtSec),
        COOKIE_OPTIONS,
      )

      return res.status(200).json({ message: "Password changed" })
    } catch (error) {
      logError("Failed to change password", {
        route: "/api/auth/change-password",
        method: "POST",
        userId: req.userId,
        error,
      })
      return res.status(500).json({ message: "Failed to change password" })
    }
  },
)

// 🚪 USER LOGOUT
app.post("/api/users/logout", (_: Request, res: Response) => {
  res.clearCookie("auth_token", {
    httpOnly: true,
    sameSite:
      process.env.NODE_ENV === "production"
        ? ("none" as const)
        : ("lax" as const),
    secure: process.env.NODE_ENV === "production",
  })
  return res.status(200).json({ message: "Logged out" })
})

/* =========================
   CAMPS
========================= */

// 📦 GET ALL CAMPS
app.get("/api/camps", async (_: Request, res: Response) => {
  try {
    const properties = await findAllProperties()
    const optionsByProperty = await findActivePriceOptionsByPropertyIds(properties.map(p => p.id))
    const imagesByProperty = await findImagesByProperties(properties)

    const camps = properties.map(property => ({
      id: property.id,
      name: property.name,
      price: property.pricePerNight,
      priceBasis: property.priceBasis,
      propertyType: property.propertyType,
      location: property.location,
      rating: property.rating,
      // The first photo: the original one, or the first added one when there is no original.
      image: imagesByProperty.get(property.id)?.[0]?.src ?? property.imageUrl,
      // Ordered photos, the property's original photo first. Empty when it has none.
      images: imagesByProperty.get(property.id) ?? [],
      timings: property.timings,
      contactPhone: property.contactPhone,
      // Active options, ordered by sort_order then id. Empty: the property uses its single price.
      priceOptions: optionsByProperty.get(property.id) ?? [],
    }))

    res.json(camps)
  } catch (error) {
    console.error("Failed to fetch camps:", error)

    res.status(500).json({
      message: "Failed to fetch camps",
    })
  }
})

// 📦 GET SINGLE CAMP
app.get("/api/camps/:id", async (req: Request, res: Response) => {
  const id = Number(req.params.id)

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      message: "Invalid camp ID",
    })
  }

  try {
    const property = await findPropertyById(id)

    if (!property) {
      return res.status(404).json({
        message: "Camp not found",
      })
    }

    const optionsByProperty = await findActivePriceOptionsByPropertyIds([property.id])
    const imagesByProperty = await findImagesByProperties([property])

    const camp = {
      id: property.id,
      name: property.name,
      price: property.pricePerNight,
      priceBasis: property.priceBasis,
      location: property.location,
      rating: property.rating,
      image: imagesByProperty.get(property.id)?.[0]?.src ?? property.imageUrl,
      images: imagesByProperty.get(property.id) ?? [],
      timings: property.timings,
      contactPhone: property.contactPhone,
      priceOptions: optionsByProperty.get(property.id) ?? [],
    }

    res.json(camp)
  } catch (error) {
    console.error("Failed to fetch camp:", error)

    res.status(500).json({
      message: "Failed to fetch camp",
    })
  }
})

// 📅 CHECK CAMP AVAILABILITY
app.get("/api/camps/:id/availability", async (req: Request, res: Response) => {
  const propId = Number(req.params.id)

  if (!propId || !Number.isInteger(propId) || propId <= 0) {
    return res.status(400).json({
      message: "Invalid camp/property ID",
    })
  }

  const { checkIn, days } = req.query

  if (!checkIn || typeof checkIn !== "string" || !checkIn.trim()) {
    return res.status(400).json({ message: "Invalid check-in date" })
  }

  const checkInStr = checkIn.trim().split("T")[0]
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/
  if (!dateRegex.test(checkInStr)) {
    return res.status(400).json({ message: "Invalid check-in date" })
  }

  const [inYear, inMonth, inDay] = checkInStr.split("-").map(Number)
  const inDateObj = new Date(inYear, inMonth - 1, inDay)
  if (
    isNaN(inDateObj.getTime()) ||
    inDateObj.getFullYear() !== inYear ||
    inDateObj.getMonth() !== inMonth - 1 ||
    inDateObj.getDate() !== inDay
  ) {
    return res.status(400).json({ message: "Invalid check-in date" })
  }

  const todayStr = todayInIndia()

  if (checkInStr < todayStr) {
    return res
      .status(400)
      .json({ message: "Check-in date cannot be in the past" })
  }

  if (days === undefined || days === null || String(days).trim() === "") {
    return res.status(400).json({ message: "Days must be a positive integer" })
  }
  const daysNum = Number(days)
  if (!Number.isInteger(daysNum) || daysNum < 1) {
    return res
      .status(400)
      .json({ message: "Days must be a positive integer" })
  }

  const stay = resolveStay({ checkIn: checkInStr, days: daysNum })
  if (!stay.ok) {
    return res.status(400).json({ message: stay.error })
  }
  const checkOutStr = stay.checkOut

  try {
    const property = await findPropertyById(propId)
    if (!property) {
      return res.status(404).json({ message: "Camp not found" })
    }

    const conflict = await findOverlappingBooking(
      property.id,
      checkInStr,
      checkOutStr,
    )

    if (conflict) {
      return res.status(200).json({
        available: false,
        checkIn: checkInStr,
        checkOut: checkOutStr,
        message: "Property is already booked for the selected dates",
      })
    }

    return res.status(200).json({
      available: true,
      checkIn: checkInStr,
      checkOut: checkOutStr,
      message: "Dates are available",
    })
  } catch (error) {
    console.error("Failed to check availability:", error)
    return res.status(500).json({ message: "Failed to check availability" })
  }
})

// 🧮 GET PROPERTY CAPACITY AVAILABILITY (PHASE B)
app.get("/api/properties/:id/availability", async (req: Request, res: Response) => {
  const propertyId = Number(req.params.id)

  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    return res.status(400).json({ message: "Invalid property ID" })
  }

  const { checkIn, checkOut } = req.query

  if (!checkIn || typeof checkIn !== "string" || !checkIn.trim()) {
    return res.status(400).json({ message: "Invalid check-in date" })
  }

  if (!checkOut || typeof checkOut !== "string" || !checkOut.trim()) {
    return res.status(400).json({ message: "Invalid check-out date" })
  }

  const checkInStr = checkIn.trim().split("T")[0]
  const checkOutStr = checkOut.trim().split("T")[0]

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/
  if (!dateRegex.test(checkInStr) || !dateRegex.test(checkOutStr)) {
    return res.status(400).json({ message: "Invalid date format. Use YYYY-MM-DD." })
  }

  const [inYear, inMonth, inDay] = checkInStr.split("-").map(Number)
  const inDateObj = new Date(inYear, inMonth - 1, inDay)
  if (
    isNaN(inDateObj.getTime()) ||
    inDateObj.getFullYear() !== inYear ||
    inDateObj.getMonth() !== inMonth - 1 ||
    inDateObj.getDate() !== inDay
  ) {
    return res.status(400).json({ message: "Invalid check-in date" })
  }

  const [outYear, outMonth, outDay] = checkOutStr.split("-").map(Number)
  const outDateObj = new Date(outYear, outMonth - 1, outDay)
  if (
    isNaN(outDateObj.getTime()) ||
    outDateObj.getFullYear() !== outYear ||
    outDateObj.getMonth() !== outMonth - 1 ||
    outDateObj.getDate() !== outDay
  ) {
    return res.status(400).json({ message: "Invalid check-out date" })
  }

  if (outDateObj <= inDateObj) {
    return res.status(400).json({ message: "checkOut must be after checkIn" })
  }

  const stay = resolveStay({ checkIn: checkInStr, checkOut: checkOutStr })
  if (!stay.ok) {
    return res.status(400).json({ message: stay.error })
  }

  try {
    const availability = await checkPropertyAvailability(propertyId, checkInStr, checkOutStr)

    if (!availability) {
      return res.status(404).json({ message: "Property not found or inactive" })
    }

    return res.status(200).json({
      propertyId: availability.propertyId,
      checkIn: checkInStr,
      checkOut: checkOutStr,
      capacity: availability.capacity,
      bookedGuests: availability.bookedGuests,
      availableCapacity: availability.availableCapacity,
      available: availability.available,
    })
  } catch (error) {
    console.error("Failed to check property availability:", error)
    return res.status(500).json({ message: "Failed to calculate availability" })
  }
})

/* =========================
   BOOKINGS
========================= */

// Phone rule: 10 to 15 digits with an optional leading +. A property's contact number is strict:
// only surrounding whitespace is trimmed. A booking phone may also be typed with spaces, dashes,
// dots or brackets, which are removed first; only the cleaned number is stored and returned.
const CONTACT_PHONE_PATTERN = /^\+?\d{10,15}$/
const CONTACT_PHONE_ERROR = "Contact phone must be 10 to 15 digits with an optional leading +"
const BOOKING_PHONE_SEPARATORS = /[\s\p{Pd}.()\[\]]/gu
const BOOKING_PHONE_ERROR = "Phone number must be 10 to 15 digits. A leading + is fine."

// 🧾 CREATE BOOKING
app.post(
  "/api/bookings",
  requireAuth,
  bookingLimiter,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const {
      campId,
      propertyId,
      name,
      phone,
      date,
      checkIn,
      checkOut,
      people,
      guests,
      days,
      priceOptionId,
      quantity,
      // Any total, price or amount in the body is ignored: the server alone prices the stay.
    } = req.body

    const propId = Number(campId || propertyId)
    if (!propId || !Number.isInteger(propId) || propId <= 0) {
      return res.status(400).json({ message: "Invalid camp/property ID" })
    }

    if (!name || typeof name !== "string" || name.trim() === "") {
      return res.status(400).json({ message: "Missing required fields" })
    }

    if (!phone || typeof phone !== "string" || phone.trim() === "") {
      return res.status(400).json({ message: "Missing required fields" })
    }
    const bookingPhone = phone.replace(BOOKING_PHONE_SEPARATORS, "")
    if (!CONTACT_PHONE_PATTERN.test(bookingPhone)) {
      return res.status(400).json({ message: BOOKING_PHONE_ERROR })
    }

    const checkInInput = checkIn || date
    if (!checkInInput || typeof checkInInput !== "string" || !checkInInput.trim()) {
      return res.status(400).json({ message: "Missing required fields" })
    }

    const checkInStr = checkInInput.trim().split("T")[0]
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/
    if (!dateRegex.test(checkInStr)) {
      return res.status(400).json({ message: "Invalid check-in date" })
    }

    const [inYear, inMonth, inDay] = checkInStr.split("-").map(Number)
    const inDateObj = new Date(inYear, inMonth - 1, inDay)
    if (
      isNaN(inDateObj.getTime()) ||
      inDateObj.getFullYear() !== inYear ||
      inDateObj.getMonth() !== inMonth - 1 ||
      inDateObj.getDate() !== inDay
    ) {
      return res.status(400).json({ message: "Invalid check-in date" })
    }

    const todayStr = todayInIndia()

    if (checkInStr < todayStr) {
      return res
        .status(400)
        .json({ message: "Check-in date cannot be in the past" })
    }

    const rawGuests = guests !== undefined ? guests : people
    if (rawGuests === undefined || rawGuests === null) {
      return res
        .status(400)
        .json({ message: "Guests must be a positive integer" })
    }
    const guestsNum = Number(rawGuests)
    if (!Number.isInteger(guestsNum) || guestsNum < 1) {
      return res
        .status(400)
        .json({ message: "Guests must be a positive integer" })
    }

    // Price option and quantity: shape only here; whether they are required and allowed is
    // decided by the booking transaction from the property's active options.
    let priceOptionIdNum: number | null = null
    if (priceOptionId !== undefined && priceOptionId !== null && priceOptionId !== "") {
      priceOptionIdNum = Number(priceOptionId)
      if (!Number.isInteger(priceOptionIdNum) || priceOptionIdNum <= 0) {
        return res.status(400).json({ message: PRICE_OPTION_MESSAGES.invalidId })
      }
    }
    let quantityNum: number | null = null
    if (quantity !== undefined && quantity !== null && quantity !== "") {
      quantityNum = Number(quantity)
      if (!Number.isInteger(quantityNum) || quantityNum < 1) {
        return res.status(400).json({ message: PRICE_OPTION_MESSAGES.invalidQuantity })
      }
    }

    let rawOutStr: string | null = null
    if (checkOut !== undefined && checkOut !== null && String(checkOut).trim() !== "") {
      rawOutStr = String(checkOut).trim().split("T")[0]
      if (!dateRegex.test(rawOutStr)) {
        return res.status(400).json({ message: "Invalid check-out date" })
      }
    }

    const stay = resolveStay({
      checkIn: checkInStr,
      checkOut: rawOutStr,
      days: days === undefined || days === null || days === "" ? null : Number(days),
    })
    if (!stay.ok) {
      return res.status(400).json({ message: stay.error })
    }
    const checkOutStr = stay.checkOut
    const nights = stay.nights

    try {
      const property = await findPropertyById(propId)
      if (!property) {
        return res.status(404).json({ message: "Camp not found" })
      }

      const result = await createBookingTransaction({
        userId,
        propertyId: propId,
        phone: bookingPhone,
        checkIn: checkInStr,
        checkOut: checkOutStr,
        guests: guestsNum,
        priceOptionId: priceOptionIdNum,
        quantity: quantityNum,
      })

      if (result.status === "price_option_required") {
        return res.status(400).json({ message: PRICE_OPTION_MESSAGES.required })
      }

      if (result.status === "price_option_unavailable") {
        return res.status(400).json({ message: PRICE_OPTION_MESSAGES.unavailable })
      }

      if (result.status === "price_option_rejected") {
        return res.status(400).json({ message: result.error })
      }

      if (result.status === "user_not_found") {
        return res.status(404).json({ message: "User not found" })
      }

      if (result.status === "camp_not_found") {
        return res.status(404).json({ message: "Camp not found" })
      }

      if (result.status === "overlap") {
        return res
          .status(409)
          .json({ message: "Property is already booked for the selected dates" })
      }

      if (result.status === "duplicate") {
        return res
          .status(409)
          .json({ message: "Duplicate booking submission" })
      }

      if (result.status === "capacity_unavailable") {
        return res
          .status(409)
          .json({ message: "Not enough capacity available for the selected dates" })
      }

      if (result.status === "availability_blocked") {
        return res
          .status(409)
          .json({ message: "Property is closed for the selected dates" })
      }

      const dbBooking = result.booking

      return res.status(201).json({
        message: "Booking saved",
        booking: {
          id: dbBooking.id,
          campId: dbBooking.propertyId,
          name: name.trim(),
          phone: bookingPhone,
          date: dbBooking.checkIn,
          people: dbBooking.guests,
          days: nights,
          total: dbBooking.totalAmount,
          priceOptionId: dbBooking.priceOptionId,
          quantity: dbBooking.quantity,
        },
      })
    } catch (error) {
      logError("Failed to create booking", {
        route: "/api/bookings",
        method: "POST",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to create booking" })
    }
  },
)

/* =========================
   TREKS
========================= */

// 🥾 UPCOMING OPEN BATCHES OF A TREK (PUBLIC)
app.get("/api/treks/:slug/batches", async (req: Request, res: Response) => {
  const { slug } = req.params
  if (!isOnlineBookingTrek(slug)) {
    return res.status(404).json({ message: "This trek does not take online bookings" })
  }
  try {
    return res.json(await findUpcomingOpenBatches(slug))
  } catch (error) {
    logError("Failed to fetch trek batches", { route: "/api/treks/:slug/batches", method: "GET", error })
    return res.status(500).json({ message: "Failed to fetch trek dates" })
  }
})

// 🥾 BOOK SEATS IN A TREK BATCH. Payment then goes through /api/payments like any booking.
app.post(
  "/api/trek-bookings",
  requireAuth,
  bookingLimiter,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId
    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    // Any price or total in the body is ignored: the server alone prices the booking.
    const { batchId, people, phone } = req.body ?? {}

    if (typeof batchId !== "number" || !Number.isSafeInteger(batchId) || batchId <= 0) {
      return res.status(400).json({ message: "Invalid trek date" })
    }
    if (typeof people !== "number" || !Number.isInteger(people) || people < 1) {
      return res.status(400).json({ message: "People must be a positive whole number" })
    }
    const tooManyPeople = `A booking can have at most ${MAX_PEOPLE_PER_TREK_BOOKING} people`
    if (people > MAX_PEOPLE_PER_TREK_BOOKING) {
      return res.status(400).json({ message: tooManyPeople })
    }
    const bookingPhone = typeof phone === "string" ? phone.replace(BOOKING_PHONE_SEPARATORS, "") : ""
    if (!CONTACT_PHONE_PATTERN.test(bookingPhone)) {
      return res.status(400).json({ message: BOOKING_PHONE_ERROR })
    }

    try {
      const result = await createTrekBookingTransaction({ userId, batchId, people, phone: bookingPhone })

      switch (result.status) {
        case "user_not_found":
          return res.status(404).json({ message: "User not found" })
        case "batch_not_found":
          return res.status(404).json({ message: "Trek date not found" })
        case "invalid_people":
          return res.status(400).json({ message: tooManyPeople })
        case "batch_closed":
          return res.status(409).json({ message: "This trek date is closed for booking" })
        case "batch_past":
          return res.status(400).json({ message: "This trek date is in the past" })
        case "duplicate":
          return res
            .status(409)
            .json({ message: "You already have this booking. Open My Bookings to pay for it or cancel it." })
        case "not_enough_seats":
          return res.status(409).json({
            message:
              result.seatsLeft === 0
                ? "This trek date is full"
                : `Only ${result.seatsLeft} ${result.seatsLeft === 1 ? "seat is" : "seats are"} left on this date`,
            seatsLeft: result.seatsLeft,
          })
      }

      const { booking, batch } = result
      return res.status(201).json({
        message: "Booking saved",
        booking: {
          id: booking.id,
          trek: { slug: batch.trekSlug, name: trekName(batch.trekSlug), startDate: batch.startDate },
          phone: bookingPhone,
          people: booking.guests,
          total: booking.totalAmount,
        },
      })
    } catch (error) {
      logError("Failed to create trek booking", { route: "/api/trek-bookings", method: "POST", userId, error })
      return res.status(500).json({ message: "Failed to create booking" })
    }
  },
)

// What the guest may do about cancelling this booking. The window only applies to paid
// bookings; an unpaid one can always be cancelled. Same decision the DELETE route enforces.
function cancellationInfoFor(booking: Booking, today: string) {
  const decision = evaluateCancellation(booking.checkIn, booking.checkOut, today)
  const { allowed, cutoffDays, isPeak, daysBefore } = decision
  return {
    allowed: booking.paymentStatus === "paid" ? allowed : true,
    cutoffDays,
    isPeak,
    daysBefore,
  }
}

// 📄 GET BOOKINGS (FOR AUTHENTICATED USER)
app.get(
  "/api/bookings",
  requireAuth,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    try {
      const user = await findUserById(userId)
      if (!user) {
        return res.status(401).json({ message: "Unauthorized" })
      }

      const dbBookings = await findBookingsByUserId(userId)
      const properties = await findAllPropertiesForAdmin()
      const propertiesMap = new Map(properties.map(p => [p.id, p]))
      const imagesByProperty = await findImagesByProperties(properties)

      const today = todayInIndia()

      const fullBookings = dbBookings.map((b: UserBooking) => {
        const property = b.propertyId === null ? undefined : propertiesMap.get(b.propertyId)
        const trek = b.trekSlug
          ? { slug: b.trekSlug, name: trekName(b.trekSlug), startDate: b.checkIn }
          : null

        const camp = property
          ? {
              name: property.name,
              image: imagesByProperty.get(property.id)?.[0]?.src ?? property.imageUrl ?? "",
              location: property.location,
            }
          : trek
            ? { name: trek.name, image: "", location: "" }
            : undefined

        const inTime = new Date(b.checkIn).getTime()
        const outTime = new Date(b.checkOut).getTime()
        const days =
          isNaN(inTime) || isNaN(outTime) || outTime <= inTime
            ? 1
            : Math.max(1, Math.round((outTime - inTime) / (1000 * 60 * 60 * 24)))

        return {
          id: b.id,
          name: user.name,
          phone: b.contactPhone ?? user.phone ?? "",
          date: b.checkIn,
          checkOut: b.checkOut,
          // For the receipt. Only a real gateway id is shown, never an old placeholder.
          paymentId: isRealProviderPaymentId(b.providerPaymentId) ? b.providerPaymentId : null,
          amountPaid: b.amountPaid,
          people: b.guests,
          days,
          total: b.totalAmount,
          status: b.status,
          paymentStatus: b.paymentStatus,
          priceOptionLabel: b.priceOptionLabel,
          quantity: b.quantity,
          camp,
          // Set for a trek booking: show the start date and people, not nights or a check-out.
          trek,
          cancellationInfo: cancellationInfoFor(b, today),
        }
      })

      return res.json(fullBookings)
    } catch (error) {
      logError("Failed to fetch bookings", {
        route: "/api/bookings",
        method: "GET",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to fetch bookings" })
    }
  },
)

// 💳 FULL REFUND AND CANCELLATION HELPER
async function processFullRefundAndCancellation(
  bookingId: number,
  userId?: number,
): Promise<
  | { status: "success"; message: string }
  | { status: "not_found" }
  | { status: "unauthorized" }
  | { status: "not_paid" }
  | { status: "already_refunded" }
  | { status: "refund_failed"; message: string }
> {
  const prep = await prepareRefundTransaction(bookingId, userId)
  if (prep.status !== "ready") {
    if (prep.status === "already_refunded") {
      return { status: "already_refunded" }
    }
    if (prep.status === "unauthorized") {
      return { status: "unauthorized" }
    }
    if (prep.status === "not_found") {
      return { status: "not_found" }
    }
    if (prep.status === "not_paid") {
      return { status: "not_paid" }
    }
    return { status: "refund_failed", message: "Missing Razorpay payment ID for refund" }
  }

  const result = await executeGatewayRefund(
    prep.payment,
    bookingId,
    prep.payment.status,
    "processFullRefundAndCancellation",
  )
  if (result.status === "success") {
    return { status: "success", message: "Booking cancelled and payment refunded" }
  }
  return { status: "refund_failed", message: result.message }
}

type CancelledBookingRefundOutcome =
  | { status: "refunded" }
  | { status: "already_handled"; paymentStatus: string }
  | { status: "refund_failed"; message: string }
  | { status: "inconsistent"; reason: string }

// A real, verified payment arrived for a booking that is already cancelled. Keep the
// booking cancelled and refund the money automatically. Safe to call repeatedly and
// concurrently: claimRefundForCancelledBookingPayment lets exactly one caller move the
// payment to refund_pending, and only that caller talks to Razorpay.
async function refundPaymentForCancelledBooking(
  paymentRecord: Payment,
  razorpayPaymentId: string,
  signature: string,
  routeLabel: string,
): Promise<CancelledBookingRefundOutcome> {
  const claim = await claimRefundForCancelledBookingPayment(
    paymentRecord.id,
    paymentRecord.bookingId,
    razorpayPaymentId,
    signature,
  )

  if (claim.status === "already_handled") {
    return { status: "already_handled", paymentStatus: claim.paymentStatus }
  }
  if (claim.status !== "ready") {
    return { status: "inconsistent", reason: claim.status }
  }

  logInfo("Payment received for cancelled booking; refunding automatically", {
    route: routeLabel,
    bookingId: paymentRecord.bookingId,
    paymentId: paymentRecord.id,
  })

  const result = await executeGatewayRefund(
    claim.payment,
    paymentRecord.bookingId,
    claim.previousStatus,
    routeLabel,
    {
      // Deterministic reference: one payment row -> one refund receipt.
      receipt: `auto_refund_pay_${paymentRecord.id}`,
      notes: { reason: "payment_for_cancelled_booking" },
    },
  )

  if (result.status === "success") {
    return { status: "refunded" }
  }
  return { status: "refund_failed", message: result.message }
}

// 🔴 DELETE BOOKING
app.delete(
  "/api/bookings/:id",
  requireAuth,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }

    try {
      const booking = await findBookingById(id)
      if (!booking) {
        return res.status(404).json({ message: "Booking not found" })
      }

      if (booking.userId !== userId) {
        return res.status(403).json({ message: "Unauthorized" })
      }

      if (booking.status === "cancelled") {
        return res.status(400).json({ message: "Booking is already cancelled" })
      }

      if (booking.paymentStatus === "paid") {
        // Cancellation window: checked before any refund or status change, so a blocked
        // request leaves the booking and payment untouched.
        const decision = evaluateCancellation(booking.checkIn, booking.checkOut, todayInIndia())
        if (!decision.allowed) {
          return res.status(409).json({ message: cancellationBlockedMessage(decision) })
        }

        const refundResult = await processFullRefundAndCancellation(id, userId)

        if (refundResult.status === "success") {
          return res.status(200).json({ message: "Booking cancelled and payment refunded" })
        }
        if (refundResult.status === "already_refunded") {
          return res.status(400).json({ message: "Refund already processed for this booking" })
        }
        if (refundResult.status === "unauthorized") {
          return res.status(403).json({ message: "Unauthorized" })
        }
        if (refundResult.status === "not_found") {
          return res.status(404).json({ message: "Booking not found" })
        }
        if (refundResult.status === "refund_failed") {
          return res.status(502).json({
            message: refundResult.message || "Failed to process refund for booking cancellation",
          })
        }

        return res.status(502).json({
          message: "Failed to process refund for booking cancellation",
        })
      }

      const success = await cancelBookingForUser(id, userId)

      if (!success) {
        return res.status(404).json({ message: "Booking not found" })
      }

      return res.status(200).json({ message: "Booking cancelled" })
    } catch (error) {
      logError("Failed to cancel booking", {
        route: "/api/bookings/:id",
        method: "DELETE",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to cancel booking" })
    }
  },
)

/* =========================
   ADMIN BOOKINGS
========================= */

// 📋 GET ALL BOOKINGS (ADMIN)
app.get(
  "/api/admin/bookings",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    try {
      const { status, paymentStatus, propertyId, startDate, endDate } = req.query

      let parsedPropertyId: number | undefined
      if (propertyId) {
        parsedPropertyId = Number(propertyId)
        if (!Number.isInteger(parsedPropertyId) || parsedPropertyId <= 0) {
          return res.status(400).json({ message: "Invalid property ID filter" })
        }
      }

      const dateRegex = /^\d{4}-\d{2}-\d{2}$/
      if (startDate && (typeof startDate !== "string" || !dateRegex.test(startDate))) {
        return res.status(400).json({ message: "Invalid start date format (YYYY-MM-DD required)" })
      }
      if (endDate && (typeof endDate !== "string" || !dateRegex.test(endDate))) {
        return res.status(400).json({ message: "Invalid end date format (YYYY-MM-DD required)" })
      }
      if (startDate && endDate && startDate > endDate) {
        return res.status(400).json({ message: "Start date cannot be after end date" })
      }

      const filters = {
        status: status as string | undefined,
        paymentStatus: paymentStatus as string | undefined,
        propertyId: parsedPropertyId,
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
      }
      const bookings = await findAllBookingsWithDetails(filters)
      return res.status(200).json(bookings)
    } catch (error) {
      logError("Failed to fetch admin bookings", {
        route: "/api/admin/bookings",
        method: "GET",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to fetch bookings" })
    }
  },
)

// 📋 GET SINGLE BOOKING (ADMIN)
app.get(
  "/api/admin/bookings/:id",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }
    try {
      const booking = await findBookingById(id)
      if (!booking) return res.status(404).json({ message: "Booking not found" })

      const foundUser = await findUserById(booking.userId)
      // Never send the password hash to the browser, not even to an admin.
      const user = foundUser ? { ...foundUser, passwordHash: undefined } : foundUser
      const camp = booking.propertyId === null ? null : await findPropertyById(booking.propertyId)
      const trek = booking.trekBatchId === null ? null : await findTrekOfBatch(booking.trekBatchId)

      return res.status(200).json({ ...booking, user, camp, trek })
    } catch (error) {
      return res.status(500).json({ message: "Failed to fetch booking details" })
    }
  }
)

// 🚫 CANCEL BOOKING (ADMIN)
app.post(
  "/api/admin/bookings/:id/cancel",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }
    try {
      const booking = await findBookingById(id)
      if (!booking) return res.status(404).json({ message: "Booking not found" })

      if (booking.status === "cancelled") {
        return res.status(409).json({ message: "Booking is already cancelled" })
      }

      if (booking.paymentStatus === "paid") {
        // Admin refund bypasses userId check
        const refundResult = await processFullRefundAndCancellation(id)
        if (refundResult.status === "success") {
          return res.status(200).json({ message: "Booking cancelled and payment refunded" })
        }
        if (refundResult.status === "already_refunded") {
          return res.status(409).json({ message: "Refund already processed for this booking" })
        }
        if (refundResult.status === "refund_failed") {
          return res.status(502).json({
            message: refundResult.message || "Failed to process refund for booking cancellation",
          })
        }
        return res.status(502).json({
          message: "Failed to process refund for booking cancellation",
        })
      }

      // Unpaid
      const success = await cancelBookingById(id)
      if (!success) return res.status(404).json({ message: "Booking not found" })
      return res.status(200).json({ message: "Booking cancelled" })
    } catch (error) {
      return res.status(500).json({ message: "Failed to cancel booking" })
    }
  }
)

// ✏️ UPDATE BOOKING STATUS (ADMIN)
app.patch(
  "/api/admin/bookings/:id/status",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }

    const { status } = req.body
    const VALID_TARGET_STATUSES = ["confirmed", "completed", "cancelled"]
    if (
      !status ||
      typeof status !== "string" ||
      !VALID_TARGET_STATUSES.includes(status)
    ) {
      return res.status(400).json({ message: "Invalid target status" })
    }

    try {
      const booking = await findBookingById(id)
      if (!booking) {
        return res.status(404).json({ message: "Booking not found" })
      }

      const ALLOWED_TRANSITIONS: Record<string, string[]> = {
        pending: [], // No manual pending->confirmed or pending->cancelled through this generic patch endpoint
        confirmed: ["completed"], // Must use cancellation flow for cancelled
        completed: [],
        cancelled: [],
      }

      const allowedNext = ALLOWED_TRANSITIONS[booking.status] || []
      if (!allowedNext.includes(status)) {
        return res.status(409).json({ message: "Invalid status transition" })
      }

      const updatedBooking = await updateBookingStatus(
        id,
        booking.status,
        status,
      )
      if (!updatedBooking) {
        return res
          .status(409)
          .json({ message: "Booking status changed by another request" })
      }

      return res.status(200).json({
        message: "Booking status updated",
        booking: updatedBooking,
      })
    } catch (error) {
      logError("Failed to update booking status", {
        route: "/api/admin/bookings/:id/status",
        method: "PATCH",
        userId,
        error,
      })
      return res.status(500).json({ message: "Failed to update booking status" })
    }
  },
)

/* =========================
   ADMIN TREK BATCHES
========================= */

// 🥾 LIST ALL TREK BATCHES WITH THEIR SEATS (ADMIN)
app.get("/api/admin/trek-batches", requireAuth, requireAdmin, async (_: Request, res: Response) => {
  try {
    return res.status(200).json(await findAllBatchesForAdmin())
  } catch (error) {
    logError("Failed to fetch trek batches", { route: "/api/admin/trek-batches", method: "GET", error })
    return res.status(500).json({ message: "Failed to fetch trek batches" })
  }
})

// 🥾 CREATE TREK BATCH (ADMIN)
app.post("/api/admin/trek-batches", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const parsed = parseNewTrekBatch(req.body)
  if (!parsed.ok) return res.status(400).json({ message: parsed.error })

  try {
    const batch = await createTrekBatch(parsed.value)
    return res.status(201).json({ message: "Trek batch created", batch })
  } catch (error) {
    logError("Failed to create trek batch", { route: "/api/admin/trek-batches", method: "POST", error })
    return res.status(500).json({ message: "Failed to create trek batch" })
  }
})

// 🥾 EDIT, CLOSE OR REOPEN TREK BATCH (ADMIN) - partial; existing bookings keep their total
app.patch("/api/admin/trek-batches/:id", requireAuth, requireAdmin, async (req: Request, res: Response) => {
  const id = Number(req.params.id)
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ message: "Invalid trek batch ID" })
  }
  const parsed = parseTrekBatchChanges(req.body)
  if (!parsed.ok) return res.status(400).json({ message: parsed.error })
  if (Object.keys(parsed.value).length === 0) {
    return res.status(400).json({ message: "At least one editable field must be provided" })
  }

  try {
    const result = await updateTrekBatch(id, parsed.value)
    switch (result.status) {
      case "not_found":
        return res.status(404).json({ message: "Trek batch not found" })
      case "past_date":
        return res.status(400).json({ message: "Start date cannot be in the past" })
      case "date_has_bookings":
        return res.status(409).json({
          message: "This batch has active bookings, so its date cannot change. Cancel them or create a new batch.",
        })
      case "seats_below_taken":
        return res.status(409).json({ message: `${result.taken} seats are already taken; seats cannot be fewer` })
    }
    return res.status(200).json({ message: "Trek batch updated", batch: result.batch })
  } catch (error) {
    logError("Failed to update trek batch", { route: "/api/admin/trek-batches/:id", method: "PATCH", error })
    return res.status(500).json({ message: "Failed to update trek batch" })
  }
})

/* =========================
   ADMIN PROPERTIES
========================= */

// 📦 GET ALL PROPERTIES (ADMIN)
app.get(
  "/api/admin/properties",
  requireAuth,
  requireAdmin,
  async (_: Request, res: Response) => {
    try {
      const properties = await findAllPropertiesForAdmin()
      const imagesByProperty = await findImagesByProperties(properties)
      return res.status(200).json(
        properties.map(p => ({ ...p, images: imagesByProperty.get(p.id) ?? [] })),
      )
    } catch (error) {
      console.error("Failed to fetch admin properties:", error)
      return res.status(500).json({ message: "Failed to fetch properties" })
    }
  },
)

// 🧮 GET PROPERTY AVAILABILITY (ADMIN)
app.get(
  "/api/admin/properties/:id/availability",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const propertyId = Number(req.params.id)

    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }

    const { startDate, endDate } = req.query

    if (!startDate || typeof startDate !== "string" || !startDate.trim()) {
      return res.status(400).json({ message: "Invalid start date" })
    }

    if (!endDate || typeof endDate !== "string" || !endDate.trim()) {
      return res.status(400).json({ message: "Invalid end date" })
    }

    const startDateStr = startDate.trim().split("T")[0]
    const endDateStr = endDate.trim().split("T")[0]

    const dateRegex = /^\d{4}-\d{2}-\d{2}$/
    if (!dateRegex.test(startDateStr) || !dateRegex.test(endDateStr)) {
      return res.status(400).json({ message: "Invalid date format. Use YYYY-MM-DD." })
    }

    const [inYear, inMonth, inDay] = startDateStr.split("-").map(Number)
    const inDateObj = new Date(inYear, inMonth - 1, inDay)
    if (
      isNaN(inDateObj.getTime()) ||
      inDateObj.getFullYear() !== inYear ||
      inDateObj.getMonth() !== inMonth - 1 ||
      inDateObj.getDate() !== inDay
    ) {
      return res.status(400).json({ message: "Invalid start date" })
    }

    const [outYear, outMonth, outDay] = endDateStr.split("-").map(Number)
    const outDateObj = new Date(outYear, outMonth - 1, outDay)
    if (
      isNaN(outDateObj.getTime()) ||
      outDateObj.getFullYear() !== outYear ||
      outDateObj.getMonth() !== outMonth - 1 ||
      outDateObj.getDate() !== outDay
    ) {
      return res.status(400).json({ message: "Invalid end date" })
    }

    if (outDateObj < inDateObj) {
      return res.status(400).json({ message: "endDate must be after or equal to startDate" })
    }

    // Prevent unreasonable date ranges
    const diffTime = outDateObj.getTime() - inDateObj.getTime()
    const diffDays = diffTime / (1000 * 60 * 60 * 24)
    if (diffDays > 365) {
      return res.status(400).json({ message: "Date range cannot exceed 365 days" })
    }

    try {
      const availability = await getAdminPropertyAvailability(propertyId, startDateStr, endDateStr)

      if (!availability) {
        return res.status(404).json({ message: "Property not found" })
      }

      return res.status(200).json(availability)
    } catch (error) {
      console.error("Failed to check admin property availability:", error)
      return res.status(500).json({ message: "Failed to calculate availability" })
    }
  }
)

// 🚫 GET PROPERTY AVAILABILITY BLOCKS (ADMIN)
app.get(
  "/api/admin/properties/:id/availability-blocks",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const propertyId = Number(req.params.id)
    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }

    try {
      const blocks = await getPropertyAvailabilityBlocks(propertyId)
      return res.status(200).json(blocks)
    } catch (error) {
      console.error("Failed to fetch availability blocks:", error)
      return res.status(500).json({ message: "Failed to fetch availability blocks" })
    }
  }
)

// 🚫 CREATE PROPERTY AVAILABILITY BLOCK (ADMIN)
app.post(
  "/api/admin/properties/:id/availability-blocks",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const propertyId = Number(req.params.id)

    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }

    const { startDate, endDate, reason } = req.body

    if (!startDate || typeof startDate !== "string" || !startDate.trim()) {
      return res.status(400).json({ message: "Invalid start date" })
    }
    if (!endDate || typeof endDate !== "string" || !endDate.trim()) {
      return res.status(400).json({ message: "Invalid end date" })
    }

    const startDateStr = startDate.trim().split("T")[0]
    const endDateStr = endDate.trim().split("T")[0]

    const dateRegex = /^\d{4}-\d{2}-\d{2}$/
    if (!dateRegex.test(startDateStr) || !dateRegex.test(endDateStr)) {
      return res.status(400).json({ message: "Invalid date format. Use YYYY-MM-DD." })
    }

    const inDateObj = new Date(startDateStr)
    const outDateObj = new Date(endDateStr)

    if (isNaN(inDateObj.getTime()) || isNaN(outDateObj.getTime())) {
      return res.status(400).json({ message: "Invalid dates" })
    }

    if (outDateObj <= inDateObj) {
      return res.status(400).json({ message: "endDate must be strictly after startDate" })
    }

    const diffTime = outDateObj.getTime() - inDateObj.getTime()
    const diffDays = diffTime / (1000 * 60 * 60 * 24)
    if (diffDays > 365) {
      return res.status(400).json({ message: "Block range cannot exceed 365 days" })
    }

    const trimmedReason = reason && typeof reason === "string" ? reason.trim().substring(0, 500) : null

    try {
      const result = await createPropertyAvailabilityBlock(propertyId, startDateStr, endDateStr, trimmedReason, userId)

      if (result.status === "property_not_found") {
        return res.status(404).json({ message: "Property not found" })
      }

      if (result.status === "active_bookings") {
        // Booking ids and dates only: no guest names, phones or emails.
        return res.status(409).json({
          message: "Cannot block dates that have active bookings",
          conflictingBookings: result.bookings,
        })
      }

      return res.status(201).json(result.block)
    } catch (error) {
      console.error("Failed to create availability block:", error)
      return res.status(500).json({ message: "Failed to create availability block" })
    }
  }
)

// 🚫 DELETE PROPERTY AVAILABILITY BLOCK (ADMIN)
app.delete(
  "/api/admin/properties/:id/availability-blocks/:blockId",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const propertyId = Number(req.params.id)
    const blockId = Number(req.params.blockId)

    if (!Number.isInteger(propertyId) || propertyId <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }
    if (!Number.isInteger(blockId) || blockId <= 0) {
      return res.status(400).json({ message: "Invalid block ID" })
    }

    try {
      const deleted = await deletePropertyAvailabilityBlock(blockId, propertyId)
      if (!deleted) {
        return res.status(404).json({ message: "Block not found or does not belong to this property" })
      }
      return res.status(200).json({ message: "Availability block deleted successfully" })
    } catch (error) {
      console.error("Failed to delete availability block:", error)
      return res.status(500).json({ message: "Failed to delete availability block" })
    }
  }
)

// Property timings: free text shown to guests (check-in / check-out). null or "" clears it.
const TIMINGS_MAX_LENGTH = 500

function validateTimings(timings: unknown): string | null {
  if (timings === undefined || timings === null) return null
  if (typeof timings !== "string") return "Timings must be a string or null"
  if (timings.trim().length > TIMINGS_MAX_LENGTH) {
    return `Timings must be at most ${TIMINGS_MAX_LENGTH} characters`
  }
  return null
}

function normaliseTimings(timings: unknown): string | null | undefined {
  if (timings === undefined) return undefined
  if (typeof timings !== "string") return null
  const trimmed = timings.trim()
  return trimmed === "" ? null : trimmed
}

// null or "" clears a property's contact phone.
type ContactPhoneResult = { ok: true; value: string | null | undefined } | { ok: false }

function parseContactPhone(contactPhone: unknown): ContactPhoneResult {
  if (contactPhone === undefined) return { ok: true, value: undefined }
  if (contactPhone === null) return { ok: true, value: null }
  if (typeof contactPhone !== "string") return { ok: false }
  const trimmed = contactPhone.trim()
  if (trimmed === "") return { ok: true, value: null }
  return CONTACT_PHONE_PATTERN.test(trimmed) ? { ok: true, value: trimmed } : { ok: false }
}

/* =========================
   ADMIN PRICE OPTIONS
========================= */
// Field rules live in modules/properties/pricing.ts (validatePriceOptionFields).

function parsePriceOptionParams(
  req: Request,
  res: Response,
  withOption: boolean,
): { propertyId: number; optionId: number } | null {
  const propertyId = Number(req.params.id)
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    res.status(400).json({ message: "Invalid property ID" })
    return null
  }
  if (!withOption) return { propertyId, optionId: 0 }
  const optionId = Number(req.params.optionId)
  if (!Number.isInteger(optionId) || optionId <= 0) {
    res.status(400).json({ message: "Invalid price option ID" })
    return null
  }
  return { propertyId, optionId }
}

// 🏷️ LIST PRICE OPTIONS OF A PROPERTY (ADMIN) - inactive ones included
app.get(
  "/api/admin/properties/:id/price-options",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parsePriceOptionParams(req, res, false)
    if (!params) return

    try {
      const options = await findPriceOptionsForAdmin(params.propertyId)
      if (!options) {
        return res.status(404).json({ message: "Property not found" })
      }
      return res.status(200).json(options)
    } catch (error) {
      console.error("Failed to fetch price options:", error)
      return res.status(500).json({ message: "Failed to fetch price options" })
    }
  },
)

// 🏷️ CREATE PRICE OPTION (ADMIN)
app.post(
  "/api/admin/properties/:id/price-options",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parsePriceOptionParams(req, res, false)
    if (!params) return

    try {
      const result = await createPriceOption(params.propertyId, req.body)
      if (result.status === "invalid") {
        return res.status(400).json({ message: result.error })
      }
      if (result.status !== "success") {
        return res.status(404).json({ message: "Property not found" })
      }
      return res.status(201).json({ message: "Price option created", priceOption: result.option })
    } catch (error) {
      console.error("Failed to create price option:", error)
      return res.status(500).json({ message: "Failed to create price option" })
    }
  },
)

// 🏷️ UPDATE PRICE OPTION (ADMIN) - partial; existing bookings keep their stored total
app.patch(
  "/api/admin/properties/:id/price-options/:optionId",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parsePriceOptionParams(req, res, true)
    if (!params) return

    try {
      const result = await updatePriceOption(params.propertyId, params.optionId, req.body)
      if (result.status === "invalid") {
        return res.status(400).json({ message: result.error })
      }
      if (result.status !== "success") {
        return res.status(404).json({ message: "Price option not found" })
      }
      return res.status(200).json({ message: "Price option updated", priceOption: result.option })
    } catch (error) {
      console.error("Failed to update price option:", error)
      return res.status(500).json({ message: "Failed to update price option" })
    }
  },
)

// 🏷️ ACTIVATE / DEACTIVATE PRICE OPTION (ADMIN)
app.patch(
  "/api/admin/properties/:id/price-options/:optionId/status",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parsePriceOptionParams(req, res, true)
    if (!params) return

    const { isActive } = req.body ?? {}
    if (typeof isActive !== "boolean") {
      return res.status(400).json({ message: "isActive must be a boolean" })
    }

    try {
      const option = await setPriceOptionActive(params.propertyId, params.optionId, isActive)
      if (!option) {
        return res.status(404).json({ message: "Price option not found" })
      }
      return res.status(200).json({
        message: isActive ? "Price option activated" : "Price option deactivated",
        priceOption: option,
      })
    } catch (error) {
      console.error("Failed to update price option status:", error)
      return res.status(500).json({ message: "Failed to update price option status" })
    }
  },
)

// 🏷️ DELETE PRICE OPTION (ADMIN) - only when no booking (of any status) uses it
app.delete(
  "/api/admin/properties/:id/price-options/:optionId",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parsePriceOptionParams(req, res, true)
    if (!params) return

    try {
      const outcome = await deletePriceOption(params.propertyId, params.optionId)
      if (outcome === "not_found") {
        return res.status(404).json({ message: "Price option not found" })
      }
      if (outcome === "has_bookings") {
        return res.status(409).json({
          message: "This price option has bookings and cannot be deleted; deactivate it instead",
        })
      }
      return res.status(200).json({ message: "Price option deleted" })
    } catch (error) {
      console.error("Failed to delete price option:", error)
      return res.status(500).json({ message: "Failed to delete price option" })
    }
  },
)

/* ---------- Property photos (admin) ----------
   The property's original photo (imageUrl on the property) is always first and is changed
   through the property itself. Photos added here follow it. There is no file upload: the admin
   gives an https URL or a path under /images, validated in property-image.repository.ts. */

function parseImageParams(
  req: Request,
  res: Response,
  withImage: boolean,
): { propertyId: number; imageId: number } | null {
  const propertyId = Number(req.params.id)
  if (!Number.isInteger(propertyId) || propertyId <= 0) {
    res.status(400).json({ message: "Invalid property ID" })
    return null
  }
  if (!withImage) return { propertyId, imageId: 0 }
  const imageId = Number(req.params.imageId)
  if (!Number.isInteger(imageId) || imageId <= 0) {
    res.status(400).json({ message: "Invalid image ID" })
    return null
  }
  return { propertyId, imageId }
}

function sendImageResult(res: Response, outcome: ImageMutation, okStatus: number, message: string) {
  switch (outcome.status) {
    case "success":
      return res.status(okStatus).json({ message, image: outcome.image, images: outcome.images })
    case "invalid":
      return res.status(400).json({ message: outcome.error })
    case "image_not_found":
      return res.status(404).json({ message: "Image not found" })
    default:
      return res.status(404).json({ message: "Property not found" })
  }
}

// 🖼️ LIST IMAGES OF A PROPERTY (ADMIN) - original photo first (id null), then added photos
app.get(
  "/api/admin/properties/:id/images",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parseImageParams(req, res, false)
    if (!params) return
    try {
      const images = await findImagesForAdmin(params.propertyId)
      if (!images) return res.status(404).json({ message: "Property not found" })
      return res.status(200).json(images)
    } catch (error) {
      console.error("Failed to fetch property images:", error)
      return res.status(500).json({ message: "Failed to fetch images" })
    }
  },
)

// 🖼️ ADD IMAGE (ADMIN) - body { imageUrl, altText? }; goes last
app.post(
  "/api/admin/properties/:id/images",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parseImageParams(req, res, false)
    if (!params) return
    try {
      const outcome = await addPropertyImage(params.propertyId, req.body ?? {})
      return sendImageResult(res, outcome, 201, "Image added")
    } catch (error) {
      console.error("Failed to add property image:", error)
      return res.status(500).json({ message: "Failed to add image" })
    }
  },
)

// 🖼️ REORDER IMAGES (ADMIN) - body { imageIds: [...] }, every added photo exactly once
app.put(
  "/api/admin/properties/:id/images/order",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parseImageParams(req, res, false)
    if (!params) return
    try {
      const outcome = await reorderPropertyImages(params.propertyId, req.body?.imageIds)
      return sendImageResult(res, outcome, 200, "Images reordered")
    } catch (error) {
      console.error("Failed to reorder property images:", error)
      return res.status(500).json({ message: "Failed to reorder images" })
    }
  },
)

// 🖼️ UPDATE IMAGE (ADMIN) - body { altText?, imageUrl? }
app.patch(
  "/api/admin/properties/:id/images/:imageId",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parseImageParams(req, res, true)
    if (!params) return
    try {
      const outcome = await updatePropertyImage(params.propertyId, params.imageId, req.body ?? {})
      return sendImageResult(res, outcome, 200, "Image updated")
    } catch (error) {
      console.error("Failed to update property image:", error)
      return res.status(500).json({ message: "Failed to update image" })
    }
  },
)

// 🖼️ DELETE IMAGE (ADMIN) - removes the row only; the file or URL itself is not touched
app.delete(
  "/api/admin/properties/:id/images/:imageId",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const params = parseImageParams(req, res, true)
    if (!params) return
    try {
      const outcome = await deletePropertyImage(params.propertyId, params.imageId)
      return sendImageResult(res, outcome, 200, "Image deleted")
    } catch (error) {
      console.error("Failed to delete property image:", error)
      return res.status(500).json({ message: "Failed to delete image" })
    }
  },
)

// Same rule as the admin form (frontend CapacityField): a whole number from 1 to 1000.
const CAPACITY_MIN = 1
const CAPACITY_MAX = 1000
const CAPACITY_ERROR = `Capacity must be a whole number from ${CAPACITY_MIN} to ${CAPACITY_MAX}`

function isValidCapacity(capacity: unknown): capacity is number {
  return (
    typeof capacity === "number" &&
    Number.isInteger(capacity) &&
    capacity >= CAPACITY_MIN &&
    capacity <= CAPACITY_MAX
  )
}

// ➕ CREATE PROPERTY (ADMIN)
app.post(
  "/api/admin/properties",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const {
      name,
      description,
      propertyType,
      location,
      pricePerNight,
      priceBasis,
      rating,
      imageUrl,
      capacity,
      timings,
      contactPhone,
    } = req.body

    if (!name || typeof name !== "string" || name.trim() === "") {
      return res.status(400).json({ message: "Name is required" })
    }

    const timingsError = validateTimings(timings)
    if (timingsError) {
      return res.status(400).json({ message: timingsError })
    }

    const parsedContactPhone = parseContactPhone(contactPhone)
    if (!parsedContactPhone.ok) {
      return res.status(400).json({ message: CONTACT_PHONE_ERROR })
    }

    if (
      !propertyType ||
      typeof propertyType !== "string" ||
      propertyType.trim() === ""
    ) {
      return res.status(400).json({ message: "Property type is required" })
    }

    if (!location || typeof location !== "string" || location.trim() === "") {
      return res.status(400).json({ message: "Location is required" })
    }

    if (
      pricePerNight === undefined ||
      pricePerNight === null ||
      typeof pricePerNight !== "number" ||
      isNaN(pricePerNight) ||
      pricePerNight < 0
    ) {
      return res
        .status(400)
        .json({ message: "Price per night must be a non-negative number" })
    }

    if (priceBasis !== undefined && priceBasis !== null && !isPriceBasis(priceBasis)) {
      return res
        .status(400)
        .json({ message: "Price basis must be 'per_person' or 'per_room'" })
    }

    if (
      rating !== undefined &&
      rating !== null &&
      (typeof rating !== "number" || isNaN(rating) || rating < 0 || rating > 5)
    ) {
      return res
        .status(400)
        .json({ message: "Rating must be a number between 0 and 5" })
    }

    if (capacity !== undefined && capacity !== null && !isValidCapacity(capacity)) {
      return res.status(400).json({ message: CAPACITY_ERROR })
    }

    if (
      description !== undefined &&
      description !== null &&
      typeof description !== "string"
    ) {
      return res.status(400).json({ message: "Description must be a string" })
    }

    if (
      imageUrl !== undefined &&
      imageUrl !== null &&
      typeof imageUrl !== "string"
    ) {
      return res.status(400).json({ message: "Image URL must be a string" })
    }

    try {
      const property = await createProperty({
        name: name.trim(),
        description:
          typeof description === "string" ? description.trim() : null,
        propertyType: propertyType.trim(),
        location: location.trim(),
        pricePerNight,
        priceBasis: priceBasis ?? undefined,
        rating: rating !== undefined && rating !== null ? rating : undefined,
        imageUrl: typeof imageUrl === "string" ? imageUrl.trim() : null,
        capacity: capacity !== undefined && capacity !== null ? capacity : undefined,
        timings: normaliseTimings(timings) ?? null,
        contactPhone: parsedContactPhone.value ?? null,
      })

      return res.status(201).json({
        message: "Property created",
        property,
      })
    } catch (error) {
      console.error("Failed to create property:", error)
      return res.status(500).json({ message: "Failed to create property" })
    }
  },
)

// ✏️ UPDATE PROPERTY (ADMIN)
app.patch(
  "/api/admin/properties/:id",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }

    const {
      name,
      description,
      propertyType,
      location,
      pricePerNight,
      priceBasis,
      rating,
      imageUrl,
      capacity,
      timings,
      contactPhone,
    } = req.body

    if (
      name === undefined &&
      description === undefined &&
      propertyType === undefined &&
      location === undefined &&
      pricePerNight === undefined &&
      priceBasis === undefined &&
      rating === undefined &&
      imageUrl === undefined &&
      capacity === undefined &&
      timings === undefined &&
      contactPhone === undefined
    ) {
      return res
        .status(400)
        .json({ message: "At least one editable field must be provided" })
    }

    const updatePayload: UpdatePropertyInput = {}

    if (name !== undefined) {
      if (typeof name !== "string" || name.trim() === "") {
        return res.status(400).json({ message: "Name must be a non-empty string" })
      }
      updatePayload.name = name.trim()
    }

    if (propertyType !== undefined) {
      if (typeof propertyType !== "string" || propertyType.trim() === "") {
        return res
          .status(400)
          .json({ message: "Property type must be a non-empty string" })
      }
      updatePayload.propertyType = propertyType.trim()
    }

    if (location !== undefined) {
      if (typeof location !== "string" || location.trim() === "") {
        return res
          .status(400)
          .json({ message: "Location must be a non-empty string" })
      }
      updatePayload.location = location.trim()
    }

    if (pricePerNight !== undefined) {
      if (
        typeof pricePerNight !== "number" ||
        isNaN(pricePerNight) ||
        pricePerNight < 0
      ) {
        return res
          .status(400)
          .json({ message: "Price per night must be a non-negative number" })
      }
      updatePayload.pricePerNight = pricePerNight
    }

    if (priceBasis !== undefined) {
      if (!isPriceBasis(priceBasis)) {
        return res
          .status(400)
          .json({ message: "Price basis must be 'per_person' or 'per_room'" })
      }
      updatePayload.priceBasis = priceBasis
    }

    if (rating !== undefined) {
      if (
        typeof rating !== "number" ||
        isNaN(rating) ||
        rating < 0 ||
        rating > 5
      ) {
        return res
          .status(400)
          .json({ message: "Rating must be a number between 0 and 5" })
      }
      updatePayload.rating = rating
    }

    if (description !== undefined) {
      if (description !== null && typeof description !== "string") {
        return res
          .status(400)
          .json({ message: "Description must be a string or null" })
      }
      updatePayload.description =
        typeof description === "string" ? description.trim() : null
    }

    if (imageUrl !== undefined) {
      if (imageUrl !== null && typeof imageUrl !== "string") {
        return res
          .status(400)
          .json({ message: "Image URL must be a string or null" })
      }
      updatePayload.imageUrl =
        typeof imageUrl === "string" ? imageUrl.trim() : null
    }

    if (capacity !== undefined) {
      if (!isValidCapacity(capacity)) {
        return res.status(400).json({ message: CAPACITY_ERROR })
      }
      updatePayload.capacity = capacity
    }

    if (timings !== undefined) {
      const timingsError = validateTimings(timings)
      if (timingsError) {
        return res.status(400).json({ message: timingsError })
      }
      updatePayload.timings = normaliseTimings(timings)
    }

    if (contactPhone !== undefined) {
      const parsedContactPhone = parseContactPhone(contactPhone)
      if (!parsedContactPhone.ok) {
        return res.status(400).json({ message: CONTACT_PHONE_ERROR })
      }
      updatePayload.contactPhone = parsedContactPhone.value
    }

    try {
      const property = await updateProperty(id, updatePayload)
      if (!property) {
        return res.status(404).json({ message: "Property not found" })
      }

      return res.status(200).json({
        message: "Property updated",
        property,
      })
    } catch (error) {
      console.error("Failed to update property:", error)
      return res.status(500).json({ message: "Failed to update property" })
    }
  },
)

// ⚡ ACTIVATE / DEACTIVATE PROPERTY (ADMIN)
app.patch(
  "/api/admin/properties/:id/status",
  requireAuth,
  requireAdmin,
  async (req: Request, res: Response) => {
    const id = Number(req.params.id)
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ message: "Invalid property ID" })
    }

    const { isActive } = req.body
    if (typeof isActive !== "boolean") {
      return res.status(400).json({ message: "isActive must be a boolean" })
    }

    try {
      const property = await setPropertyActive(id, isActive)
      if (!property) {
        return res.status(404).json({ message: "Property not found" })
      }

      return res.status(200).json({
        message: isActive ? "Property activated" : "Property deactivated",
        property,
      })
    } catch (error) {
      console.error("Failed to update property status:", error)
      return res.status(500).json({ message: "Failed to update property status" })
    }
  },
)

/* =========================
   PAYMENTS
========================= */

// 💳 CREATE PAYMENT ORDER (RAZORPAY)
app.post(
  "/api/payments/create-order",
  requireAuth,
  paymentLimiter,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const { bookingId } = req.body
    const parsedBookingId = Number(bookingId)

    if (
      bookingId === undefined ||
      bookingId === null ||
      !Number.isInteger(parsedBookingId) ||
      parsedBookingId <= 0
    ) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }

    try {
      const razorpay = getRazorpayInstance()
      const result = await createPaymentOrderWithLock(parsedBookingId, userId, async (booking) => {
        const amountInPaise = Math.round(booking.totalAmount * 100)
        const receipt = `booking_${booking.id}`
        return await razorpay.orders.create({
          amount: amountInPaise,
          currency: "INR",
          receipt,
          notes: {
            bookingId: String(booking.id),
            userId: String(userId),
          },
        })
      })

      if (result.status === "booking_not_found") {
        return res.status(404).json({ message: "Booking not found" })
      }
      if (result.status === "unauthorized") {
        return res.status(403).json({ message: "Booking does not belong to authenticated user" })
      }
      if (result.status === "booking_not_pending") {
        return res.status(400).json({ message: "Booking status is not pending" })
      }
      if (result.status === "already_paid") {
        return res.status(400).json({ message: "Booking is already paid or processing" })
      }
      if (result.status === "past_date") {
        return res.status(400).json({ message: "Check-in date cannot be in the past" })
      }
      if (result.status === "invalid_amount") {
        return res.status(400).json({ message: "Invalid booking total amount" })
      }

      const amountInPaise = Math.round(result.payment.amount * 100)
      return res.status(200).json({
        orderId: result.payment.providerOrderId,
        amount: amountInPaise,
        currency: "INR",
        keyId: process.env.RAZORPAY_KEY_ID,
      })
    } catch (error) {
      logError("Failed to create Razorpay payment order", {
        route: "/api/payments/create-order",
        method: "POST",
        userId,
        error,
      })
      return res
        .status(500)
        .json({ message: "Payment order creation failed" })
    }
  },
)

// 🔐 VERIFY PAYMENT SIGNATURE (RAZORPAY)
app.post(
  "/api/payments/verify",
  requireAuth,
  paymentLimiter,
  async (req: Request, res: Response) => {
    const authReq = req as AuthenticatedRequest
    const userId = authReq.userId

    if (!userId || !Number.isInteger(userId) || userId <= 0) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const {
      bookingId,
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body

    const parsedBookingId = Number(bookingId)

    if (
      bookingId === undefined ||
      bookingId === null ||
      !Number.isInteger(parsedBookingId) ||
      parsedBookingId <= 0
    ) {
      return res.status(400).json({ message: "Invalid booking ID" })
    }

    if (
      !razorpay_order_id ||
      typeof razorpay_order_id !== "string" ||
      razorpay_order_id.trim() === "" ||
      !razorpay_payment_id ||
      typeof razorpay_payment_id !== "string" ||
      razorpay_payment_id.trim() === "" ||
      !razorpay_signature ||
      typeof razorpay_signature !== "string" ||
      razorpay_signature.trim() === ""
    ) {
      return res
        .status(400)
        .json({ message: "Missing or invalid payment parameters" })
    }

    try {
      const booking = await findBookingById(parsedBookingId)
      if (!booking) {
        return res.status(404).json({ message: "Booking not found" })
      }

      if (booking.userId !== userId) {
        return res
          .status(403)
          .json({ message: "Booking does not belong to authenticated user" })
      }

      const paymentRecord = await findPaymentByOrderId(razorpay_order_id.trim())
      if (!paymentRecord) {
        return res.status(404).json({ message: "Payment order not found" })
      }

      if (paymentRecord.bookingId !== parsedBookingId) {
        return res
          .status(400)
          .json({ message: "Payment order does not match booking" })
      }

      // Idempotency check: If payment already captured / booking already paid
      if (paymentRecord.status === "captured") {
        // The answer does not depend on the client's payment id, and that id is only stored
        // (when ours is missing) if its signature is valid.
        const secret = process.env.RAZORPAY_KEY_SECRET
        if (
          !isRealProviderPaymentId(paymentRecord.providerPaymentId) &&
          secret?.trim() &&
          isValidCheckoutSignature(
            razorpay_order_id.trim(),
            razorpay_payment_id.trim(),
            razorpay_signature.trim(),
            secret,
          )
        ) {
          await backfillProviderPaymentId(
            paymentRecord,
            razorpay_payment_id.trim(),
            "/api/payments/verify",
          )
        }
        return res.status(200).json({
          message: "Payment verified",
          bookingId: parsedBookingId,
          paymentStatus: "paid",
          bookingStatus: "confirmed",
        })
      }

      const keySecret = process.env.RAZORPAY_KEY_SECRET
      if (!keySecret || !keySecret.trim()) {
        return res
          .status(500)
          .json({ message: "Payment verification configuration error" })
      }

      // Signature Verification using HMAC SHA256 & timing-safe comparison
      if (
        !isValidCheckoutSignature(
          razorpay_order_id.trim(),
          razorpay_payment_id.trim(),
          razorpay_signature.trim(),
          keySecret,
        )
      ) {
        return res.status(400).json({ message: "Invalid payment signature" })
      }

      if (isRefundInProgressOrDone(paymentRecord.status)) {
        return res.status(409).json({
          message: "This payment has already been refunded or is being refunded",
          bookingId: parsedBookingId,
          paymentStatus: paymentRecord.status === "refunded" ? "refunded" : "refund_pending",
          bookingStatus: booking.status,
        })
      }

      // Atomic update of payments and bookings tables
      try {
        await capturePaymentAndConfirmBooking(
          paymentRecord.id,
          parsedBookingId,
          razorpay_payment_id.trim(),
          razorpay_signature.trim(),
        )
      } catch (captureError) {
        if (!(captureError instanceof BookingNotConfirmableError)) {
          throw captureError
        }
        // The booking was cancelled before the payment arrived (signature already verified
        // above). Keep it cancelled and refund the payment automatically. The response is
        // non-2xx so the frontend does not announce a confirmed booking.
        const outcome = await refundPaymentForCancelledBooking(
          paymentRecord,
          razorpay_payment_id.trim(),
          razorpay_signature.trim(),
          "/api/payments/verify",
        )
        if (outcome.status === "refunded" || outcome.status === "already_handled") {
          return res.status(409).json({
            message:
              "This booking was cancelled before your payment completed. The payment has been refunded automatically.",
            bookingId: parsedBookingId,
            paymentStatus: outcome.status === "refunded" ? "refunded" : "refund_pending",
            bookingStatus: "cancelled",
          })
        }
        if (outcome.status === "refund_failed") {
          return res.status(502).json({
            message:
              "This booking was cancelled before your payment completed. The automatic refund could not be completed yet and will be retried.",
            bookingId: parsedBookingId,
            paymentStatus: "refund_failed",
            bookingStatus: "cancelled",
          })
        }
        throw new Error(`Cannot refund payment for cancelled booking (${outcome.reason})`)
      }

      return res.status(200).json({
        message: "Payment verified",
        bookingId: parsedBookingId,
        paymentStatus: "paid",
        bookingStatus: "confirmed",
      })
    } catch (error) {
      logError("Failed to verify payment signature", {
        route: "/api/payments/verify",
        method: "POST",
        userId,
        error,
      })
      return res.status(500).json({ message: "Payment verification failed" })
    }
  },
)

/* =========================
   404 HANDLER
========================= */

app.use((_: Request, res: Response) => {
  res.status(404).json({ message: "Route not found" })
})

/* =========================
   SERVER & STARTUP VALIDATION
========================= */

export function validateStartupEnvironment(): void {
  const requiredEnvVars = [
    "JWT_SECRET",
    "DATABASE_URL",
    "RAZORPAY_KEY_ID",
    "RAZORPAY_KEY_SECRET",
    "RAZORPAY_WEBHOOK_SECRET",
  ]

  for (const varName of requiredEnvVars) {
    const val = process.env[varName]
    if (!val || typeof val !== "string" || val.trim() === "") {
      throw new Error(
        `FATAL: Required environment variable ${varName} is missing or empty.`,
      )
    }
  }
}

const PORT = process.env.PORT || 4000

// Vercel runs this file as a serverless function — it imports the
// exported `app` and never needs a long-running listener. Calling
// app.listen() unconditionally would try (and fail) to bind a port
// inside the serverless runtime, so we only do it outside Vercel.
if (process.env.VERCEL !== "1") {
  validateStartupEnvironment()
  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`)
  })
  // Cancel pending bookings left unpaid for 30 minutes so their capacity is freed. Availability
  // checks and booking creation also do this on demand, for when Render has been asleep.
  startExpirySweep({ info: logInfo, error: logError })
  // Recover payments stuck in refund_pending (crash mid-refund, or gateway refunded but the DB
  // update failed) once they have been untouched for 15 minutes.
  startRefundRecoverySweep({ info: logInfo, error: logError })
}

export default app