import express, { Request, Response } from "express"
import cors from "cors"
import cookieParser from "cookie-parser"
import rateLimit from "express-rate-limit"
import { pool } from "./db"
import Razorpay from "razorpay"
import {
  findAllProperties,
  findPropertyById,
  findAllPropertiesForAdmin,
  createProperty,
  updateProperty,
  UpdatePropertyInput,
  setPropertyActive,
} from "./modules/properties/property.repository"
import { isPriceBasis } from "./modules/properties/pricing"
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
import { startExpirySweep } from "./modules/bookings/expiry-sweep"
import { signAuthToken } from "./modules/auth/auth.util"
import {
  requireAuth,
  requireAdmin,
  AuthenticatedRequest,
} from "./modules/auth/auth.middleware"
import {
  Booking,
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

const app = express()

app.set("trust proxy", 1)

// Comment
app.use(
  cors({
    origin: process.env.FRONTEND_URL || "http://localhost:5173",
    credentials: true,
  }),
)

function isRefundInProgressOrDone(paymentStatus: string): boolean {
  return paymentStatus === "refunded" || paymentStatus === "refund_pending"
}

// Webhook response for a payment that arrived for a cancelled booking.
// 2xx = handled (Razorpay stops retrying); 500 = retryable, Razorpay will redeliver.
function respondToCancelledBookingRefund(
  res: Response,
  outcome: CancelledBookingRefundOutcome,
): Response {
  if (outcome.status === "refunded") {
    return res.status(200).json({
      message: "Booking was cancelled; payment refunded automatically",
    })
  }
  if (outcome.status === "already_handled") {
    return res.status(200).json({ message: "Payment already refunded or refund in progress" })
  }
  if (outcome.status === "refund_failed") {
    return res.status(500).json({
      message: "Automatic refund failed; it will be retried",
    })
  }
  return res.status(500).json({
    message: `Cannot refund payment for cancelled booking (${outcome.reason})`,
  })
}

// ⚡ RAZORPAY WEBHOOK ROUTE (RAW BODY PARSER FOR SIGNATURE VERIFICATION)
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  async (req: Request, res: Response) => {
    const signature = req.headers["x-razorpay-signature"]
    if (!signature || typeof signature !== "string" || signature.trim() === "") {
      return res.status(400).json({ message: "Missing webhook signature" })
    }

    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET
    if (!webhookSecret || !webhookSecret.trim()) {
      console.error("RAZORPAY_WEBHOOK_SECRET is not configured")
      return res.status(500).json({ message: "Webhook configuration error" })
    }

    const rawBody = req.body
    if (!Buffer.isBuffer(rawBody)) {
      return res.status(400).json({ message: "Invalid raw request body" })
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
      return res.status(400).json({ message: "Invalid webhook signature" })
    }

    // 2. Parse JSON Payload
    let eventData: { event?: string; payload?: Record<string, any> }
    try {
      eventData = JSON.parse(rawBody.toString("utf-8"))
    } catch {
      return res.status(400).json({ message: "Malformed JSON payload" })
    }

    const { event, payload } = eventData
    if (!event || !payload) {
      return res.status(400).json({ message: "Invalid event payload structure" })
    }

    try {
      if (event === "payment.captured") {
        const paymentEntity = payload.payment?.entity
        if (!paymentEntity) {
          return res.status(400).json({ message: "Missing payment entity in payload" })
        }

        const razorpayPaymentId = String(paymentEntity.id || "")
        const razorpayOrderId = String(paymentEntity.order_id || "")
        const amount = Number(paymentEntity.amount)
        const currency = String(paymentEntity.currency || "")

        if (!razorpayOrderId) {
          return res.status(400).json({ message: "Missing order_id in payment entity" })
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return res.status(404).json({ message: "Payment order not found" })
        }

        // Idempotency check
        if (paymentRecord.status === "captured") {
          return res.status(200).json({ message: "Payment already captured" })
        }
        if (isRefundInProgressOrDone(paymentRecord.status)) {
          return res.status(200).json({ message: "Payment already refunded or refund in progress" })
        }

        // Verify amount & currency match stored order
        const expectedAmountInPaise = Math.round(paymentRecord.amount * 100)
        if (amount !== expectedAmountInPaise || currency !== paymentRecord.currency) {
          return res.status(400).json({ message: "Payment amount or currency mismatch" })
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
          if (!razorpayPaymentId || paymentEntity.status !== "captured") {
            return res.status(200).json({ message: "Payment for cancelled booking is not captured; ignored" })
          }
          return respondToCancelledBookingRefund(
            res,
            await refundPaymentForCancelledBooking(
              paymentRecord,
              razorpayPaymentId,
              signature.trim(),
              "/api/payments/webhook",
            ),
          )
        }

        return res.status(200).json({ message: "Payment captured successfully" })
      }

      if (event === "payment.failed") {
        const paymentEntity = payload.payment?.entity
        if (!paymentEntity) {
          return res.status(400).json({ message: "Missing payment entity in payload" })
        }

        const razorpayOrderId = String(paymentEntity.order_id || "")
        const errorMessage =
          String(paymentEntity.error_description || paymentEntity.error_reason || "Payment failed")

        if (!razorpayOrderId) {
          return res.status(400).json({ message: "Missing order_id in payment entity" })
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return res.status(404).json({ message: "Payment order not found" })
        }

        // The settled-state guard is inside the UPDATE (atomic); null means nothing changed.
        const failedPayment = await markPaymentFailed(paymentRecord.id, errorMessage)
        if (!failedPayment) {
          return res.status(200).json({ message: "Payment already settled; failure ignored" })
        }
        return res.status(200).json({ message: "Payment failure recorded" })
      }

      if (event === "order.paid") {
        const orderEntity = payload.order?.entity
        if (!orderEntity) {
          return res.status(400).json({ message: "Missing order entity in payload" })
        }

        const razorpayOrderId = String(orderEntity.id || "")
        const amount = Number(orderEntity.amount)
        const currency = String(orderEntity.currency || "")

        if (!razorpayOrderId) {
          return res.status(400).json({ message: "Missing order_id in payload" })
        }

        const paymentRecord = await findPaymentByOrderId(razorpayOrderId)
        if (!paymentRecord) {
          return res.status(404).json({ message: "Payment order not found" })
        }

        // Idempotency check
        if (paymentRecord.status === "captured") {
          return res.status(200).json({ message: "Order already paid and captured" })
        }
        if (isRefundInProgressOrDone(paymentRecord.status)) {
          return res.status(200).json({ message: "Payment already refunded or refund in progress" })
        }

        // Verify amount & currency
        const expectedAmountInPaise = Math.round(paymentRecord.amount * 100)
        if (amount !== expectedAmountInPaise || currency !== paymentRecord.currency) {
          return res.status(400).json({ message: "Payment amount or currency mismatch" })
        }

        try {
          await capturePaymentAndConfirmBooking(
            paymentRecord.id,
            paymentRecord.bookingId,
            paymentRecord.providerPaymentId || "webhook_order_paid",
            signature.trim(),
          )
        } catch (captureError) {
          if (!(captureError instanceof BookingNotConfirmableError)) {
            throw captureError
          }
          // order.paid also carries the captured payment, needed to refund it.
          const orderPaymentEntity = payload.payment?.entity
          if (
            orderPaymentEntity &&
            (Number(orderPaymentEntity.amount) !== expectedAmountInPaise ||
              String(orderPaymentEntity.currency || "") !== paymentRecord.currency)
          ) {
            return res.status(400).json({ message: "Payment amount or currency mismatch" })
          }
          const orderPaymentId = String(orderPaymentEntity?.id || paymentRecord.providerPaymentId || "")
          if (!orderPaymentId || (orderPaymentEntity && orderPaymentEntity.status !== "captured")) {
            // Cannot refund without a captured payment id. The matching payment.captured
            // event carries it and is handled the same way, so do not make Razorpay retry.
            logError("order.paid for cancelled booking without a captured payment entity", {
              route: "/api/payments/webhook",
              bookingId: paymentRecord.bookingId,
              paymentId: paymentRecord.id,
            })
            return res.status(200).json({ message: "Order paid for cancelled booking; refund deferred to payment.captured" })
          }
          return respondToCancelledBookingRefund(
            res,
            await refundPaymentForCancelledBooking(
              paymentRecord,
              orderPaymentId,
              signature.trim(),
              "/api/payments/webhook",
            ),
          )
        }

        return res.status(200).json({ message: "Order paid successfully" })
      }

      // Return 200 for unknown / unhandled valid events
      return res.status(200).json({ message: "Webhook event received and ignored" })
    } catch (error) {
      logError("Failed to process Razorpay webhook", {
        route: "/api/payments/webhook",
        method: "POST",
        error,
      })
      return res.status(500).json({ message: "Webhook processing failed" })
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

// 📝 STRUCTURED LOGGING HELPER
export type LogContext = {
  route?: string
  method?: string
  userId?: number
  error?: unknown
  [key: string]: unknown
}

function sanitizeContext(context?: LogContext): Record<string, unknown> | undefined {
  if (!context) return undefined

  const sanitized: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(context)) {
    const lowerKey = key.toLowerCase()
    if (
      lowerKey.includes("password") ||
      lowerKey.includes("secret") ||
      lowerKey.includes("token") ||
      lowerKey.includes("cookie") ||
      lowerKey.includes("signature")
    ) {
      sanitized[key] = "[REDACTED]"
      continue
    }

    if (value instanceof Error) {
      sanitized[key] = {
        name: value.name,
        message: value.message,
        stack: value.stack,
      }
    } else {
      sanitized[key] = value
    }
  }

  return sanitized
}

export function logInfo(message: string, context?: LogContext): void {
  const sanitized = sanitizeContext(context)
  if (process.env.NODE_ENV === "production") {
    console.log(
      JSON.stringify({
        level: "info",
        timestamp: new Date().toISOString(),
        message,
        ...(sanitized || {}),
      }),
    )
  } else {
    if (sanitized && Object.keys(sanitized).length > 0) {
      console.log(`ℹ️  [INFO] ${message}`, sanitized)
    } else {
      console.log(`ℹ️  [INFO] ${message}`)
    }
  }
}

export function logError(message: string, context?: LogContext): void {
  const sanitized = sanitizeContext(context)
  if (process.env.NODE_ENV === "production") {
    console.error(
      JSON.stringify({
        level: "error",
        timestamp: new Date().toISOString(),
        message,
        ...(sanitized || {}),
      }),
    )
  } else {
    if (sanitized && Object.keys(sanitized).length > 0) {
      console.error(`🚨 [ERROR] ${message}`, sanitized)
    } else {
      console.error(`🚨 [ERROR] ${message}`)
    }
  }
}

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
    })
  } catch (error) {
    console.error("Database health check failed:", error)

    res.status(500).json({
      status: "error",
      database: "disconnected",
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

    const camps = properties.map(property => ({
      id: property.id,
      name: property.name,
      price: property.pricePerNight,
      priceBasis: property.priceBasis,
      propertyType: property.propertyType,
      location: property.location,
      rating: property.rating,
      image: property.imageUrl,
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

    const camp = {
      id: property.id,
      name: property.name,
      price: property.pricePerNight,
      priceBasis: property.priceBasis,
      location: property.location,
      rating: property.rating,
      image: property.imageUrl,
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
        phone,
        checkIn: checkInStr,
        checkOut: checkOutStr,
        guests: guestsNum,
      })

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
          phone: phone.trim(),
          date: dbBooking.checkIn,
          people: dbBooking.guests,
          days: nights,
          total: dbBooking.totalAmount,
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

      const fullBookings = dbBookings.map((b: Booking) => {
        const property = propertiesMap.get(b.propertyId)

        const camp = property
          ? {
              name: property.name,
              image: property.imageUrl || "",
              location: property.location,
            }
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
          people: b.guests,
          days,
          total: b.totalAmount,
          status: b.status,
          paymentStatus: b.paymentStatus,
          camp,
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

// Calls Razorpay to refund `payment` in full and records the outcome in the DB.
// The payment row must already be claimed (refund_pending) by the caller.
// `previousStatus` is the payment status before it was claimed: when it was
// "refund_failed" an earlier attempt may have reached the gateway, so the gateway is
// asked first and an already-processed refund is reused instead of refunding twice.
async function executeGatewayRefund(
  payment: Pick<Payment, "id" | "amount" | "providerPaymentId">,
  bookingId: number,
  previousStatus: string,
  routeLabel: string,
  extra?: { receipt?: string; notes?: Record<string, string> },
): Promise<{ status: "success"; refundId: string } | { status: "failed"; message: string }> {
  const amountInPaise = Math.round(payment.amount * 100)

  let refundId = ""
  let rzpError: string | null = null

  try {
    const razorpay = getRazorpayInstance()

    if (previousStatus === "refund_failed") {
      const rzpPayment = await razorpay.payments.fetch(payment.providerPaymentId!)
      if (
        rzpPayment.refund_status === "full" ||
        (rzpPayment.amount_refunded !== undefined && rzpPayment.amount_refunded >= amountInPaise)
      ) {
        const refundList = await razorpay.payments.fetchMultipleRefund(payment.providerPaymentId!)
        const processedRefund = refundList.items?.find(
          refund => refund.status === "processed",
        )

        if (processedRefund) {
          refundId = processedRefund.id
        } else {
          throw new Error(
            "Gateway indicated full refund but no processed refund record found",
          )
        }
      }
    }

    if (!refundId) {
      const rzpRefund = await razorpay.payments.refund(payment.providerPaymentId!, {
        amount: amountInPaise,
        ...(extra?.receipt ? { receipt: extra.receipt } : {}),
        notes: {
          bookingId: String(bookingId),
          paymentId: String(payment.id),
          ...(extra?.notes ?? {}),
        },
      })
      refundId = rzpRefund.id
    }
  } catch (err: any) {
    const errorDetails = {
      description: err?.error?.description || err?.description,
      code: err?.error?.code || err?.code,
      reason: err?.error?.reason || err?.reason,
      statusCode: err?.statusCode,
      message: err?.error?.message || err?.message,
    }

    logError("Razorpay refund API call failed", {
      route: routeLabel,
      bookingId,
      paymentId: payment.id,
      errorDetails,
    })

    rzpError = err instanceof Error ? err.message : "Razorpay refund execution failed"
  }

  if (!rzpError && refundId) {
    try {
      await recordRefundSuccess(payment.id, bookingId, refundId)
    } catch (dbErr) {
      logError("CRITICAL RECONCILIATION ERROR: Gateway refund succeeded but DB update failed", {
        route: routeLabel,
        bookingId,
        paymentId: payment.id,
        refundId,
        error: dbErr,
      })
    }
    return { status: "success", refundId }
  } else {
    try {
      await recordRefundFailure(payment.id, rzpError || "Refund failed")
    } catch (dbErr) {
      logError("Failed to record refund failure in DB", {
        route: routeLabel,
        bookingId,
        error: dbErr,
      })
    }
    return { status: "failed", message: rzpError || "Razorpay refund failed" }
  }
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

      const user = await findUserById(booking.userId)
      const camp = await findPropertyById(booking.propertyId)

      return res.status(200).json({ ...booking, user, camp })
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
      return res.status(200).json(properties)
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
    } = req.body

    if (!name || typeof name !== "string" || name.trim() === "") {
      return res.status(400).json({ message: "Name is required" })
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

    if (
      capacity !== undefined &&
      capacity !== null &&
      (typeof capacity !== "number" || isNaN(capacity) || capacity <= 0)
    ) {
      return res
        .status(400)
        .json({ message: "Capacity must be a positive number" })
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
      capacity === undefined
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
      if (
        typeof capacity !== "number" ||
        isNaN(capacity) ||
        capacity <= 0
      ) {
        return res
          .status(400)
          .json({ message: "Capacity must be a positive number" })
      }
      updatePayload.capacity = capacity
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

function getRazorpayInstance(): Razorpay {
  const keyId = process.env.RAZORPAY_KEY_ID
  const keySecret = process.env.RAZORPAY_KEY_SECRET

  if (!keyId || !keyId.trim() || !keySecret || !keySecret.trim()) {
    throw new Error("Razorpay environment variables missing")
  }

  return new Razorpay({
    key_id: keyId.trim(),
    key_secret: keySecret.trim(),
  })
}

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
      const text = `${razorpay_order_id.trim()}|${razorpay_payment_id.trim()}`
      const generatedSignature = crypto
        .createHmac("sha256", keySecret.trim())
        .update(text)
        .digest("hex")

      const sigBuffer = Buffer.from(razorpay_signature.trim())
      const genBuffer = Buffer.from(generatedSignature)

      const isValid =
        sigBuffer.length === genBuffer.length &&
        crypto.timingSafeEqual(sigBuffer, genBuffer)

      if (!isValid) {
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
}

export default app