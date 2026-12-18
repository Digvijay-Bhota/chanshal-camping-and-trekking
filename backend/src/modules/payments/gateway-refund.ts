import Razorpay from "razorpay"
import { logError } from "../../logger"
import { Payment, recordRefundSuccess, recordRefundFailure } from "./payment.repository"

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

// Calls Razorpay to refund `payment` in full and records the outcome in the DB.
// The payment row must already be claimed (refund_pending) by the caller.
// `previousStatus` is the payment status before it was claimed: when it was
// "refund_failed" an earlier attempt may have reached the gateway, so the gateway is
// asked first and an already-processed refund is reused instead of refunding twice.
export async function executeGatewayRefund(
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
