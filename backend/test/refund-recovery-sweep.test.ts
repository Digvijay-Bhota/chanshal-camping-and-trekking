// Recovery of payments stuck in refund_pending: a refund claims the payment as refund_pending,
// calls Razorpay, then records refunded. A crash in between (or a failed DB write after the
// gateway refunded) used to leave the payment in refund_pending forever. The sweep takes over
// payments that have been refund_pending for 15+ minutes and finishes the refund through the
// existing executeGatewayRefund. Razorpay is fully mocked (no network, made-up keys); the DB is
// the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy_key_id"
process.env.RAZORPAY_KEY_SECRET = "dummy_key_secret_for_tests"
process.env.RAZORPAY_WEBHOOK_SECRET = "dummy_webhook_secret_for_tests"

jest.mock("razorpay", () => {
  const api = {
    payments: {
      refund: jest.fn(),
      fetch: jest.fn(),
      fetchMultipleRefund: jest.fn(),
    },
  }
  const ctor: any = jest.fn(() => api)
  ctor.mockApi = api
  return { __esModule: true, default: ctor }
})

import Razorpay from "razorpay"
import { pool } from "../src/db"
import {
  STALE_REFUND_PENDING_MINUTES,
  prepareRefundTransaction,
  takeOverStaleRefundPayments,
} from "../src/modules/payments/payment.repository"
import {
  MISSING_PROVIDER_PAYMENT_ID_MESSAGE,
  runRefundRecoverySweep,
} from "../src/modules/payments/refund-recovery-sweep"

const rzp = (Razorpay as any).mockApi as {
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
}

const PRICE = 1000
const AMOUNT_PAISE = PRICE * 100
const STALE = STALE_REFUND_PENDING_MINUTES + 1
const FRESH = STALE_REFUND_PENDING_MINUTES - 1
const runTag = Date.now().toString(36).slice(-6)

let userId: number
let propertyId: number
let seq = 0

const log = { info: jest.fn(), error: jest.fn() }
let consoleOutput: string[] = []

type Setup = { bookingId: number; paymentId: number; razorpayPaymentId: string | null }

async function seedStuckRefund(o: {
  ageMinutes: number
  providerPaymentId?: string | null
}): Promise<Setup> {
  seq += 1
  const b = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, DATE '2035-01-01' + $3::int, DATE '2035-01-02' + $3::int, 2, $4, 'confirmed', 'paid')
     RETURNING id`,
    [userId, propertyId, seq, PRICE],
  )
  const bookingId = Number(b.rows[0].id)
  const razorpayPaymentId =
    o.providerPaymentId === undefined ? `pay_rr_${runTag}_${seq}` : o.providerPaymentId
  const p = await pool.query(
    `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, provider_payment_id,
                           amount, currency, status, created_at, updated_at)
     VALUES ($1, $2, 'razorpay', $3, $4, $5, 'INR', 'refund_pending',
             NOW() - make_interval(mins => $6::int), NOW() - make_interval(mins => $6::int))
     RETURNING id`,
    [bookingId, userId, `order_rr_${runTag}_${seq}`, razorpayPaymentId, PRICE, o.ageMinutes],
  )
  return { bookingId, paymentId: Number(p.rows[0].id), razorpayPaymentId }
}

async function state(s: Setup) {
  const b = await pool.query(`SELECT status, payment_status FROM bookings WHERE id = $1`, [s.bookingId])
  const p = await pool.query(
    `SELECT status, error_message, provider_signature, updated_at FROM payments WHERE id = $1`,
    [s.paymentId],
  )
  return {
    booking: b.rows[0] as { status: string; payment_status: string },
    payment: p.rows[0] as {
      status: string
      error_message: string | null
      provider_signature: string | null
      updated_at: Date
    },
  }
}

// Razorpay calls made for one specific payment (other rows in a shared test DB are ignored).
function refundCallsFor(s: Setup) {
  return rzp.payments.refund.mock.calls.filter(c => c[0] === s.razorpayPaymentId)
}
function fetchCallsFor(s: Setup) {
  return rzp.payments.fetch.mock.calls.filter(c => c[0] === s.razorpayPaymentId)
}

// Gateway has not refunded this payment yet.
function gatewayNotRefunded(refundId = "rfnd_new") {
  rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
  rzp.payments.refund.mockResolvedValue({ id: refundId })
}

beforeAll(async () => {
  const phone = `rr${runTag}01`
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [
    `Refund Recovery Test ${phone}`,
    phone,
  ])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Refund Recovery Test Camp ${runTag}`, PRICE],
  )
  propertyId = Number(p.rows[0].id)
})

afterAll(async () => {
  await pool.query(`DELETE FROM bookings WHERE user_id = $1`, [userId]) // payments cascade
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  await pool.end()
})

beforeEach(() => {
  rzp.payments.refund.mockReset()
  rzp.payments.fetch.mockReset()
  rzp.payments.fetchMultipleRefund.mockReset()
  log.info.mockReset()
  log.error.mockReset()
  consoleOutput = []
  const capture = (...args: unknown[]) => {
    consoleOutput.push(args.map(a => (typeof a === "string" ? a : JSON.stringify(a))).join(" "))
  }
  jest.spyOn(console, "log").mockImplementation(capture)
  jest.spyOn(console, "error").mockImplementation(capture)
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe("refund recovery sweep", () => {
  it("marks a stale refund_pending as refunded (and updates the booking) when the gateway already processed the refund", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    rzp.payments.fetch.mockResolvedValue({ refund_status: "full", amount_refunded: AMOUNT_PAISE })
    rzp.payments.fetchMultipleRefund.mockResolvedValue({
      items: [{ id: "rfnd_already", status: "processed" }],
    })

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered).toContainEqual({ paymentId: s.paymentId, bookingId: s.bookingId, outcome: "refunded" })
    expect(refundCallsFor(s)).toHaveLength(0) // reused the gateway's refund, no second refund
    const after = await state(s)
    expect(after.payment.status).toBe("refunded")
    expect(after.payment.provider_signature).toBe("rfnd_already") // refund id is stored here
    expect(after.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
  })

  it("refunds a stale refund_pending exactly once when the gateway has no refund yet", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    gatewayNotRefunded("rfnd_fresh")

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered).toContainEqual({ paymentId: s.paymentId, bookingId: s.bookingId, outcome: "refunded" })
    expect(fetchCallsFor(s)).toHaveLength(1) // asked the gateway first
    const calls = refundCallsFor(s)
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toMatchObject({ amount: AMOUNT_PAISE })
    const after = await state(s)
    expect(after.payment.status).toBe("refunded")
    expect(after.payment.provider_signature).toBe("rfnd_fresh")
    expect(after.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
  })

  it("leaves a fresh refund_pending (under 15 minutes) alone", async () => {
    const s = await seedStuckRefund({ ageMinutes: FRESH })
    const before = await state(s)
    gatewayNotRefunded()

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered?.map(r => r.paymentId)).not.toContain(s.paymentId)
    expect(fetchCallsFor(s)).toHaveLength(0)
    expect(refundCallsFor(s)).toHaveLength(0)
    const after = await state(s)
    expect(after.payment.status).toBe("refund_pending")
    expect(after.payment.updated_at.getTime()).toBe(before.payment.updated_at.getTime())
    expect(after.booking).toEqual({ status: "confirmed", payment_status: "paid" })
  })

  it("refunds once when the sweep runs twice", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    gatewayNotRefunded()

    await runRefundRecoverySweep(log)
    const second = await runRefundRecoverySweep(log)

    expect(second?.map(r => r.paymentId)).not.toContain(s.paymentId)
    expect(refundCallsFor(s)).toHaveLength(1)
    expect((await state(s)).payment.status).toBe("refunded")
  })

  it("refunds once when sweeps run concurrently", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    gatewayNotRefunded()

    // Same process: the in-process guard makes the second call a no-op (null).
    const results = await Promise.all([runRefundRecoverySweep(log), runRefundRecoverySweep(log)])

    expect(results.filter(r => r === null).length).toBe(1)
    expect(refundCallsFor(s)).toHaveLength(1)
    expect((await state(s)).payment.status).toBe("refunded")
  })

  it("lets only one of several concurrent takeovers win a stale payment (separate processes)", async () => {
    // Bypasses the in-process guard to prove the DB lease itself is exclusive.
    const s = await seedStuckRefund({ ageMinutes: STALE })

    const batches = await Promise.all(Array.from({ length: 6 }, () => takeOverStaleRefundPayments()))

    const winners = batches.flat().filter(p => p.id === s.paymentId)
    expect(winners).toHaveLength(1)
    expect((await state(s)).payment.status).toBe("refund_pending") // taking over does not change status
  })

  it("does not take over a payment whose lease was just taken (a refund still in flight)", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    gatewayNotRefunded()

    // Another sweep has just taken the lease and is still talking to Razorpay.
    const first = await takeOverStaleRefundPayments()
    expect(first.map(p => p.id)).toContain(s.paymentId)

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered?.map(r => r.paymentId)).not.toContain(s.paymentId)
    expect(fetchCallsFor(s)).toHaveLength(0)
    expect(refundCallsFor(s)).toHaveLength(0)
    expect((await state(s)).payment.status).toBe("refund_pending")
  })

  it("marks a payment with no provider payment id as refund_failed without calling Razorpay", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE, providerPaymentId: null })
    gatewayNotRefunded()

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered).toContainEqual({
      paymentId: s.paymentId,
      bookingId: s.bookingId,
      outcome: "missing_provider_payment_id",
    })
    expect(rzp.payments.fetch).not.toHaveBeenCalled()
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const after = await state(s)
    expect(after.payment.status).toBe("refund_failed")
    expect(after.payment.error_message).toBe(MISSING_PROVIDER_PAYMENT_ID_MESSAGE)
    expect(after.booking).toEqual({ status: "confirmed", payment_status: "paid" })
    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining("no provider payment id"),
      expect.objectContaining({ paymentId: s.paymentId, bookingId: s.bookingId }),
    )
  })

  it("leaves a payment refund_failed on a gateway error so the existing retry path still works", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
    rzp.payments.refund.mockRejectedValue(new Error("gateway unavailable"))

    const recovered = await runRefundRecoverySweep(log)

    expect(recovered).toContainEqual({ paymentId: s.paymentId, bookingId: s.bookingId, outcome: "refund_failed" })
    const after = await state(s)
    expect(after.payment.status).toBe("refund_failed")
    expect(after.payment.error_message).toBe("gateway unavailable")
    expect(after.booking).toEqual({ status: "confirmed", payment_status: "paid" })

    // The normal retry path (cancel / refund endpoint) can claim it again.
    const retry = await prepareRefundTransaction(s.bookingId)
    expect(retry.status).toBe("ready")
  })

  it("logs one line per recovered payment and a summary, without keys or signatures", async () => {
    const s = await seedStuckRefund({ ageMinutes: STALE })
    gatewayNotRefunded("rfnd_logged")

    await runRefundRecoverySweep(log)

    expect(log.info).toHaveBeenCalledWith("Recovered stale refund_pending payment", {
      paymentId: s.paymentId,
      bookingId: s.bookingId,
      outcome: "refunded",
    })
    expect(log.info).toHaveBeenCalledWith(
      "Refund recovery sweep finished",
      expect.objectContaining({ recovered: expect.any(Number), refunded: expect.any(Number) }),
    )
    const everything = JSON.stringify([log.info.mock.calls, log.error.mock.calls, consoleOutput])
    expect(everything).not.toContain(process.env.RAZORPAY_KEY_SECRET)
    expect(everything).not.toContain(process.env.RAZORPAY_KEY_ID)
    expect(everything).not.toContain(process.env.RAZORPAY_WEBHOOK_SECRET)
  })

  it("never throws and logs when the takeover query fails", async () => {
    const spy = jest.spyOn(pool, "query").mockRejectedValueOnce(new Error("db down") as never)

    await expect(runRefundRecoverySweep(log)).resolves.toBeNull()

    expect(log.error).toHaveBeenCalledWith("Refund recovery sweep failed", expect.anything())
    spy.mockRestore()
    // and the sweep is usable again afterwards (the in-progress flag was released)
    await expect(runRefundRecoverySweep(log)).resolves.toEqual(expect.any(Array))
  })
})
