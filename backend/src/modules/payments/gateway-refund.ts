import Razorpay from "razorpay"
import { logError, logInfo } from "../../logger"
import {
  Payment,
  isRealProviderPaymentId,
  recordRefundSuccess,
  recordRefundFailure,
  storeMissingProviderPaymentId,
} from "./payment.repository"

export function getRazorpayInstance(): Razorpay {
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

// Recorded on the payment (and shown to whoever asked for the refund) when no usable payment id
// is stored and it could not be recovered from the gateway. The log line has the exact reason.
export const MISSING_PROVIDER_PAYMENT_ID_MESSAGE =
  "The payment could not be identified at the payment gateway, so nothing was refunded"

class MissingProviderPaymentIdError extends Error {
  constructor(readonly detail: string) {
    super(MISSING_PROVIDER_PAYMENT_ID_MESSAGE)
    this.name = "MissingProviderPaymentIdError"
  }
}

type RefundablePayment = Pick<
  Payment,
  "id" | "amount" | "currency" | "providerPaymentId" | "providerOrderId"
>

// Returns the payment id to refund. Normally that is the stored one. When it is missing or a
// placeholder, the order's payments are looked up at Razorpay and the id is used (and stored)
// only if exactly one of them is captured and it matches our amount and currency. Anything
// ambiguous throws, so nothing is refunded.
async function resolveProviderPaymentId(
  razorpay: Razorpay,
  payment: RefundablePayment,
  bookingId: number,
  routeLabel: string,
): Promise<string> {
  if (isRealProviderPaymentId(payment.providerPaymentId)) {
    return payment.providerPaymentId
  }
  if (!payment.providerOrderId) {
    throw new MissingProviderPaymentIdError("no provider order id to look the payment up with")
  }

  let orderPayments
  try {
    orderPayments = (await razorpay.orders.fetchPayments(payment.providerOrderId)).items ?? []
  } catch (err: any) {
    const reason = err?.error?.description || err?.message || "unknown error"
    throw new MissingProviderPaymentIdError(`order payments lookup failed: ${reason}`)
  }

  const captured = orderPayments.filter(p => p.status === "captured")
  if (captured.length !== 1) {
    throw new MissingProviderPaymentIdError(
      `expected exactly one captured payment for the order, found ${captured.length} ` +
        `(statuses: ${orderPayments.map(p => p.status).join(", ") || "none"})`,
    )
  }

  const [found] = captured
  if (
    !isRealProviderPaymentId(found.id) ||
    Number(found.amount) !== Math.round(payment.amount * 100) ||
    found.currency !== payment.currency
  ) {
    throw new MissingProviderPaymentIdError(
      "the captured payment does not match the expected amount or currency",
    )
  }

  const result = await storeMissingProviderPaymentId(payment.id, found.id)
  if (result.providerPaymentId !== found.id) {
    throw new MissingProviderPaymentIdError("a different provider payment id is already stored")
  }
  logInfo("Recovered missing provider payment id from the gateway before refund", {
    route: routeLabel,
    bookingId,
    paymentId: payment.id,
  })
  return found.id
}

// Calls Razorpay to refund `payment` in full and records the outcome in the DB.
// The payment row must already be claimed (refund_pending) by the caller.
// `previousStatus` is the payment status before it was claimed: when it was
// "refund_failed" an earlier attempt may have reached the gateway, so the gateway is
// asked first and an already-processed refund is reused instead of refunding twice.
export async function executeGatewayRefund(
  payment: RefundablePayment,
  bookingId: number,
  previousStatus: string,
  routeLabel: string,
  extra?: { receipt?: string; notes?: Record<string, string> },
): Promise<
  | { status: "success"; refundId: string }
  | { status: "failed"; message: string; reason?: "missing_provider_payment_id" }
> {
  const amountInPaise = Math.round(payment.amount * 100)

  let refundId = ""
  let rzpError: string | null = null
  let missingPaymentId = false

  try {
    const razorpay = getRazorpayInstance()
    const providerPaymentId = await resolveProviderPaymentId(
      razorpay,
      payment,
      bookingId,
      routeLabel,
    )

    if (previousStatus === "refund_failed") {
      const rzpPayment = await razorpay.payments.fetch(providerPaymentId)
      if (
        rzpPayment.refund_status === "full" ||
        (rzpPayment.amount_refunded !== undefined && rzpPayment.amount_refunded >= amountInPaise)
      ) {
        const refundList = await razorpay.payments.fetchMultipleRefund(providerPaymentId)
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
      const rzpRefund = await razorpay.payments.refund(providerPaymentId, {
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
    if (err instanceof MissingProviderPaymentIdError) {
      missingPaymentId = true
      logError("Refund not attempted: no usable provider payment id", {
        route: routeLabel,
        bookingId,
        paymentId: payment.id,
        errorDetails: { reason: err.detail },
      })
    } else {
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
    }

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
    return {
      status: "failed",
      message: rzpError || "Razorpay refund failed",
      ...(missingPaymentId ? { reason: "missing_provider_payment_id" as const } : {}),
    }
  }
}
