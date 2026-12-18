import { executeGatewayRefund } from "./gateway-refund"
import {
  Payment,
  recordRefundFailure,
  takeOverStaleRefundPayments,
} from "./payment.repository"
import type { SweepLogger } from "../bookings/expiry-sweep"

export const REFUND_RECOVERY_INTERVAL_MS = 5 * 60 * 1000

export type RecoveryOutcome = "refunded" | "refund_failed" | "missing_provider_payment_id"

export type RecoveredRefund = { paymentId: number; bookingId: number; outcome: RecoveryOutcome }

export const MISSING_PROVIDER_PAYMENT_ID_MESSAGE =
  "Stale refund_pending payment has no provider payment id; cannot refund via the gateway"

// True while a sweep is running, so a slow sweep is never started a second time on top of
// itself (the timer just skips that tick).
let sweepInProgress = false

async function recoverOne(payment: Payment, log: SweepLogger): Promise<RecoveryOutcome> {
  if (!payment.providerPaymentId || !payment.providerPaymentId.trim()) {
    // Never call Razorpay without an id. refund_failed is the state the existing manual
    // retry path understands (it will report the missing id).
    await recordRefundFailure(payment.id, MISSING_PROVIDER_PAYMENT_ID_MESSAGE)
    log.error("Stale refund could not be recovered: no provider payment id", {
      paymentId: payment.id,
      bookingId: payment.bookingId,
      outcome: "missing_provider_payment_id",
    })
    return "missing_provider_payment_id"
  }

  // previousStatus "refund_failed" makes the executor ask the gateway first and reuse an
  // already-processed refund instead of refunding twice. It records refunded / refund_failed
  // itself and does not throw for gateway errors.
  const result = await executeGatewayRefund(
    payment,
    payment.bookingId,
    "refund_failed",
    "refundRecoverySweep",
    { notes: { reason: "stale_refund_recovery" } },
  )
  return result.status === "success" ? "refunded" : "refund_failed"
}

// Runs one sweep. Never throws: errors are logged and swallowed so a failing sweep cannot
// crash the server or stop the timer. Returns what it recovered, or null when the sweep was
// skipped (one already running) or the takeover query failed.
export async function runRefundRecoverySweep(log: SweepLogger): Promise<RecoveredRefund[] | null> {
  if (sweepInProgress) return null
  sweepInProgress = true
  try {
    const taken = await takeOverStaleRefundPayments()
    const recovered: RecoveredRefund[] = []

    for (const payment of taken) {
      try {
        const outcome = await recoverOne(payment, log)
        recovered.push({ paymentId: payment.id, bookingId: payment.bookingId, outcome })
        // "refunded" means the gateway refund exists; if only the DB write failed, the
        // executor has already logged a CRITICAL RECONCILIATION ERROR and the payment stays
        // refund_pending, so a later sweep picks it up again.
        log.info("Recovered stale refund_pending payment", {
          paymentId: payment.id,
          bookingId: payment.bookingId,
          outcome,
        })
      } catch (error) {
        // The lease bump already keeps this payment out of the next 15 minutes.
        log.error("Failed to recover stale refund_pending payment", {
          paymentId: payment.id,
          bookingId: payment.bookingId,
          error,
        })
      }
    }

    if (recovered.length > 0) {
      const count = (o: RecoveryOutcome) => recovered.filter(r => r.outcome === o).length
      log.info("Refund recovery sweep finished", {
        recovered: recovered.length,
        refunded: count("refunded"),
        refundFailed: count("refund_failed"),
        missingProviderPaymentId: count("missing_provider_payment_id"),
      })
    }
    return recovered
  } catch (error) {
    log.error("Refund recovery sweep failed", { error })
    return null
  } finally {
    sweepInProgress = false
  }
}

// Starts the periodic sweep (plus one run right away, since the process may just have woken
// up). The timer is unref'd so it never keeps the process alive by itself.
export function startRefundRecoverySweep(
  log: SweepLogger,
  intervalMs: number = REFUND_RECOVERY_INTERVAL_MS,
): NodeJS.Timeout {
  void runRefundRecoverySweep(log)
  const timer = setInterval(() => {
    void runRefundRecoverySweep(log)
  }, intervalMs)
  timer.unref()
  return timer
}
