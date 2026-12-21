// A payment that arrives for an already-cancelled booking must be refunded automatically,
// exactly once, no matter how often / how concurrently the webhook is delivered.
// Razorpay is fully mocked (no network, made-up keys); the DB is the local test Postgres.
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

import crypto from "crypto"
import type { AddressInfo } from "net"
import type { Server } from "http"
import Razorpay from "razorpay"
import { pool } from "../src/db"
import * as logger from "../src/logger"
import { signAuthToken } from "../src/modules/auth/auth.util"

const rzp = (Razorpay as any).mockApi as {
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
}

const PRICE = 1000
const AMOUNT_PAISE = PRICE * 100
const runTag = Date.now().toString(36).slice(-6)
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

let server: Server
let baseUrl: string
let userId: number
let propertyId: number
let cookie: string
let seq = 0 // unique suffix for bookings / orders / payment ids (also used by the refund mock)

type Setup = { bookingId: number; paymentId: number; orderId: string; razorpayPaymentId: string }

async function setup(bookingStatus: "cancelled" | "pending", paymentStatus = "created"): Promise<Setup> {
  seq += 1
  const b = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, DATE '2033-01-01' + $3::int, DATE '2033-01-02' + $3::int, 2, $4, $5, 'unpaid')
     RETURNING id`,
    [userId, propertyId, seq, PRICE, bookingStatus],
  )
  const bookingId = Number(b.rows[0].id)
  const orderId = `order_${runTag}_${seq}`
  const p = await pool.query(
    `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, amount, currency, status)
     VALUES ($1, $2, 'razorpay', $3, $4, 'INR', $5) RETURNING id`,
    [bookingId, userId, orderId, PRICE, paymentStatus],
  )
  return { bookingId, paymentId: Number(p.rows[0].id), orderId, razorpayPaymentId: `pay_${runTag}_${seq}` }
}

function capturedEvent(s: Setup, over: Record<string, unknown> = {}) {
  return {
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: s.razorpayPaymentId,
          order_id: s.orderId,
          amount: AMOUNT_PAISE,
          currency: "INR",
          status: "captured",
          ...over,
        },
      },
    },
  }
}

function orderPaidEvent(s: Setup, includePayment = true) {
  return {
    event: "order.paid",
    payload: {
      order: { entity: { id: s.orderId, amount: AMOUNT_PAISE, currency: "INR", status: "paid" } },
      ...(includePayment ? { payment: capturedEvent(s).payload.payment } : {}),
    },
  }
}

function sign(raw: string, secret = process.env.RAZORPAY_WEBHOOK_SECRET!) {
  return crypto.createHmac("sha256", secret).update(raw).digest("hex")
}

async function webhook(body: unknown, opts: { signature?: string | null } = {}) {
  const raw = JSON.stringify(body)
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (opts.signature !== null) headers["x-razorpay-signature"] = opts.signature ?? sign(raw)
  return fetch(`${baseUrl}/api/payments/webhook`, { method: "POST", headers, body: raw })
}

async function state(s: Setup) {
  const b = await pool.query(`SELECT status, payment_status FROM bookings WHERE id = $1`, [s.bookingId])
  const p = await pool.query(
    `SELECT status, provider_payment_id, error_message FROM payments WHERE id = $1`,
    [s.paymentId],
  )
  return {
    booking: b.rows[0] as { status: string; payment_status: string },
    payment: p.rows[0] as { status: string; provider_payment_id: string | null; error_message: string | null },
  }
}

function verify(s: Setup, signatureOverride?: string) {
  const sig =
    signatureOverride ??
    crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${s.orderId}|${s.razorpayPaymentId}`)
      .digest("hex")
  return fetch(`${baseUrl}/api/payments/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({
      bookingId: s.bookingId,
      razorpay_order_id: s.orderId,
      razorpay_payment_id: s.razorpayPaymentId,
      razorpay_signature: sig,
    }),
  })
}

beforeAll(async () => {
  const phone = `rf${runTag}01`
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [`Refund Test ${phone}`, phone])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Refund Test Camp ${runTag}`, PRICE],
  )
  propertyId = Number(p.rows[0].id)
  cookie = `auth_token=${signAuthToken(userId, "user")}`

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM bookings WHERE property_id = $1`, [propertyId]) // payments cascade
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  await pool.end()
})

beforeEach(() => {
  rzp.payments.refund.mockReset()
  rzp.payments.fetch.mockReset()
  rzp.payments.fetchMultipleRefund.mockReset()
  // Slow enough that concurrent deliveries overlap while the first one is at the gateway.
  rzp.payments.refund.mockImplementation(async () => {
    await delay(150)
    return { id: `rfnd_${runTag}_${Math.random().toString(36).slice(2, 10)}` }
  })
})

describe("payment.captured for a cancelled booking", () => {
  it("refunds once, keeps the booking cancelled and never marks it paid", async () => {
    const s = await setup("cancelled")
    const res = await webhook(capturedEvent(s))
    expect(res.status).toBe(200)
    expect((await res.json()).message).toMatch(/refunded automatically/)

    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(
      s.razorpayPaymentId,
      expect.objectContaining({
        amount: AMOUNT_PAISE,
        receipt: `auto_refund_pay_${s.paymentId}`,
        notes: expect.objectContaining({ bookingId: String(s.bookingId), paymentId: String(s.paymentId) }),
      }),
    )
    const st = await state(s)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
    expect(st.payment.status).toBe("refunded")
    expect(st.payment.provider_payment_id).toBe(s.razorpayPaymentId)
  })

  it("the same webhook delivered again sequentially returns 200 without a second refund", async () => {
    const s = await setup("cancelled")
    for (let i = 0; i < 3; i++) {
      const res = await webhook(capturedEvent(s))
      expect(res.status).toBe(200)
    }
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    const st = await state(s)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
    expect(st.payment.status).toBe("refunded")
  })

  it("5 concurrent identical deliveries cause exactly one refund call", async () => {
    const s = await setup("cancelled")
    const results = await Promise.all(Array.from({ length: 5 }, () => webhook(capturedEvent(s))))
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    const st = await state(s)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
    expect(st.payment.status).toBe("refunded")
  })

  it("payment.captured then order.paid for the same payment cause one refund", async () => {
    const s = await setup("cancelled")
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect((await webhook(orderPaidEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect((await state(s)).payment.status).toBe("refunded")
  })

  it("payment.captured and order.paid delivered concurrently cause one refund", async () => {
    const s = await setup("cancelled")
    const results = await Promise.all([
      webhook(capturedEvent(s)),
      webhook(orderPaidEvent(s)),
      webhook(capturedEvent(s)),
      webhook(orderPaidEvent(s)),
    ])
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("order.paid first (with its payment entity) refunds once, then payment.captured is a no-op", async () => {
    const s = await setup("cancelled")
    expect((await webhook(orderPaidEvent(s))).status).toBe(200)
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.razorpayPaymentId, expect.any(Object))
    expect((await state(s)).booking).toEqual({ status: "cancelled", payment_status: "refunded" })
  })

  it("order.paid without a payment entity does not refund and does not make Razorpay retry", async () => {
    const s = await setup("cancelled")
    const res = await webhook(orderPaidEvent(s, false))
    expect(res.status).toBe(200)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const st = await state(s)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "unpaid" })
    expect(st.payment.status).toBe("created")
  })

  it("a payment entity that is not captured is ignored (no refund, no confirmation)", async () => {
    const s = await setup("cancelled")
    const res = await webhook(capturedEvent(s, { status: "authorized" }))
    expect(res.status).toBe(200)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const st = await state(s)
    expect(st.booking.status).toBe("cancelled")
    expect(st.payment.status).toBe("created")
  })

  it("refund API failure -> refund_failed + 500 so Razorpay retries; the retry refunds once", async () => {
    const s = await setup("cancelled")
    rzp.payments.refund.mockRejectedValueOnce(new Error("gateway down"))

    const first = await webhook(capturedEvent(s))
    expect(first.status).toBe(500)
    let st = await state(s)
    expect(st.payment.status).toBe("refund_failed")
    expect(st.payment.error_message).toMatch(/gateway down/)
    expect(st.payment.provider_payment_id).toBe(s.razorpayPaymentId)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "unpaid" })

    // Retry: the gateway is asked first; it has no refund yet, so one refund is created.
    rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
    const retry = await webhook(capturedEvent(s))
    expect(retry.status).toBe(200)
    expect(rzp.payments.fetch).toHaveBeenCalledWith(s.razorpayPaymentId)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(2) // 1 failed + 1 successful
    st = await state(s)
    expect(st.payment.status).toBe("refunded")
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })

    // Further deliveries do nothing.
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(2)
  })

  it("retry after refund_failed reuses a refund the gateway already processed (no double refund)", async () => {
    const s = await setup("cancelled")
    rzp.payments.refund.mockRejectedValueOnce(new Error("timeout after gateway accepted"))
    expect((await webhook(capturedEvent(s))).status).toBe(500)

    rzp.payments.fetch.mockResolvedValue({ refund_status: "full", amount_refunded: AMOUNT_PAISE })
    rzp.payments.fetchMultipleRefund.mockResolvedValue({ items: [{ id: "rfnd_existing", status: "processed" }] })
    const retry = await webhook(capturedEvent(s))
    expect(retry.status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1) // only the failed first call
    const st = await state(s)
    expect(st.payment.status).toBe("refunded")
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
  })

  it("concurrent retries after refund_failed cause only one new refund call", async () => {
    const s = await setup("cancelled")
    rzp.payments.refund.mockRejectedValueOnce(new Error("gateway down"))
    expect((await webhook(capturedEvent(s))).status).toBe(500)

    rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
    const results = await Promise.all(Array.from({ length: 4 }, () => webhook(capturedEvent(s))))
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(rzp.payments.refund).toHaveBeenCalledTimes(2) // 1 failed + 1 successful
  })

  it("amount mismatch -> 400 and no refund", async () => {
    const s = await setup("cancelled")
    const res = await webhook(capturedEvent(s, { amount: AMOUNT_PAISE - 1 }))
    expect(res.status).toBe(400)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const st = await state(s)
    expect(st.payment.status).toBe("created")
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "unpaid" })
  })

  it("currency mismatch -> 400 and no refund", async () => {
    const s = await setup("cancelled")
    const res = await webhook(capturedEvent(s, { currency: "USD" }))
    expect(res.status).toBe(400)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
  })

  it("invalid signature -> 400 and no refund", async () => {
    const s = await setup("cancelled")
    const res = await webhook(capturedEvent(s), { signature: "0".repeat(64) })
    expect(res.status).toBe(400)
    const wrongSecret = await webhook(capturedEvent(s), {
      signature: sign(JSON.stringify(capturedEvent(s)), "some_other_secret"),
    })
    expect(wrongSecret.status).toBe(400)
    const missing = await webhook(capturedEvent(s), { signature: null })
    expect(missing.status).toBe(400)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).payment.status).toBe("created")
  })
})

describe("normal (non-cancelled) booking is unchanged", () => {
  it("payment.captured confirms the booking and never refunds", async () => {
    const s = await setup("pending")
    const res = await webhook(capturedEvent(s))
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe("Payment captured successfully")
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const st = await state(s)
    expect(st.booking).toEqual({ status: "confirmed", payment_status: "paid" })
    expect(st.payment.status).toBe("captured")

    // Duplicate delivery is still the old idempotent no-op.
    const again = await webhook(capturedEvent(s))
    expect(again.status).toBe(200)
    expect((await again.json()).message).toBe("Payment already captured")
    expect(rzp.payments.refund).not.toHaveBeenCalled()
  })

  it("order.paid confirms the booking and never refunds", async () => {
    const s = await setup("pending")
    expect((await webhook(orderPaidEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).booking).toEqual({ status: "confirmed", payment_status: "paid" })
  })

  it("amount mismatch is still rejected with 400", async () => {
    const s = await setup("pending")
    expect((await webhook(capturedEvent(s, { amount: 1 }))).status).toBe(400)
    expect((await state(s)).booking).toEqual({ status: "pending", payment_status: "unpaid" })
  })
})

describe("POST /api/payments/verify", () => {
  it("normal booking is still verified and confirmed", async () => {
    const s = await setup("pending")
    const res = await verify(s)
    expect(res.status).toBe(200)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).booking).toEqual({ status: "confirmed", payment_status: "paid" })
  })

  it("cancelled booking: refunds once, answers non-2xx, booking stays cancelled; repeat does not refund again", async () => {
    const s = await setup("cancelled")
    const res = await verify(s)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.paymentStatus).toBe("refunded")
    expect(body.bookingStatus).toBe("cancelled")
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect((await state(s)).booking).toEqual({ status: "cancelled", payment_status: "refunded" })

    const again = await verify(s)
    expect(again.status).toBe(409)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("cancelled booking: verify then webhook for the same payment refund once", async () => {
    const s = await setup("cancelled")
    expect((await verify(s)).status).toBe(409)
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("cancelled booking with a bad checkout signature: 400 and no refund", async () => {
    const s = await setup("cancelled")
    const res = await verify(s, "f".repeat(64))
    expect(res.status).toBe(400)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).payment.status).toBe("created")
  })

  it("cancelled booking, refund fails: 502 and refund_failed, a later webhook completes it", async () => {
    const s = await setup("cancelled")
    rzp.payments.refund.mockRejectedValueOnce(new Error("gateway down"))
    const res = await verify(s)
    expect(res.status).toBe(502)
    expect((await state(s)).payment.status).toBe("refund_failed")

    rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect((await state(s)).payment.status).toBe("refunded")
    expect(rzp.payments.refund).toHaveBeenCalledTimes(2)
  })
})

describe("payment.failed webhook", () => {
  function failedEvent(s: Setup) {
    return {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: s.razorpayPaymentId,
            order_id: s.orderId,
            status: "failed",
            error_description: "Card declined by issuer",
          },
        },
      },
    }
  }

  async function paymentRow(s: Setup) {
    const r = await pool.query(
      `SELECT status, error_message, updated_at FROM payments WHERE id = $1`,
      [s.paymentId],
    )
    return r.rows[0] as { status: string; error_message: string | null; updated_at: Date }
  }

  it.each(["captured", "refunded", "refund_pending", "refund_failed"])(
    "leaves a %s payment completely unchanged",
    async (status) => {
      const s = await setup("pending", status)
      await pool.query(`UPDATE payments SET error_message = $2 WHERE id = $1`, [s.paymentId, `prior-${status}`])
      const before = await paymentRow(s)
      await delay(20) // so an unwanted NOW() would visibly move updated_at

      const res = await webhook(failedEvent(s))
      expect(res.status).toBe(200)
      expect(((await res.json()) as { message: string }).message).toBe("Payment already settled; failure ignored")

      const after = await paymentRow(s)
      expect(after.status).toBe(status)
      expect(after.error_message).toBe(`prior-${status}`)
      expect(after.updated_at.getTime()).toBe(before.updated_at.getTime())
    },
  )

  it("still marks a created payment as failed with the error message", async () => {
    const s = await setup("pending", "created")
    const res = await webhook(failedEvent(s))
    expect(res.status).toBe(200)
    expect(((await res.json()) as { message: string }).message).toBe("Payment failure recorded")
    const after = await paymentRow(s)
    expect(after.status).toBe("failed")
    expect(after.error_message).toBe("Card declined by issuer")
  })

  it("is idempotent for an already failed payment", async () => {
    const s = await setup("pending", "created")
    expect((await webhook(failedEvent(s))).status).toBe(200)
    expect((await webhook(failedEvent(s))).status).toBe(200)
    const after = await paymentRow(s)
    expect(after.status).toBe("failed")
    expect(after.error_message).toBe("Card declined by issuer")
  })

  it("returns 404 for an unknown order", async () => {
    const s = await setup("pending", "created")
    const res = await webhook(failedEvent({ ...s, orderId: `order_unknown_${runTag}` }))
    expect(res.status).toBe(404)
  })
})

describe("webhook delivery logging", () => {
  let infoSpy: jest.SpyInstance

  beforeEach(() => {
    infoSpy = jest.spyOn(logger, "logInfo").mockImplementation(() => undefined)
  })
  afterEach(() => {
    infoSpy.mockRestore()
  })

  const handledLines = () =>
    infoSpy.mock.calls
      .filter(([message]) => message === "Razorpay webhook handled")
      .map(([, context]) => context as Record<string, unknown>)

  it("logs one line with event, httpStatus, outcome and order id for a delivery", async () => {
    const s = await setup("pending")
    const res = await webhook(capturedEvent(s))
    expect(res.status).toBe(200)
    const { message } = (await res.json()) as { message: string }

    expect(handledLines()).toEqual([
      { event: "payment.captured", httpStatus: 200, outcome: message, razorpayOrderId: s.orderId },
    ])
  })

  it("logs the event name and 200 for an ignored event", async () => {
    const res = await webhook({ event: "refund.processed", payload: { refund: {} } })
    expect(res.status).toBe(200)
    expect(handledLines()).toEqual([
      { event: "refund.processed", httpStatus: 200, outcome: "Webhook event received and ignored" },
    ])
  })

  it("logs the rejection status and reason for a bad signature", async () => {
    const s = await setup("pending")
    const res = await webhook(capturedEvent(s), { signature: "0".repeat(64) })
    expect(res.status).toBe(400)
    expect(handledLines()).toEqual([
      { event: "unknown", httpStatus: 400, outcome: "Invalid webhook signature" },
    ])
    expect((await state(s)).booking.payment_status).toBe("unpaid") // still rejected, nothing changed
  })

  it("logs the rejection for a missing signature", async () => {
    const res = await webhook({ event: "payment.captured", payload: {} }, { signature: null })
    expect(res.status).toBe(400)
    expect(handledLines()).toEqual([
      { event: "unknown", httpStatus: 400, outcome: "Missing webhook signature" },
    ])
  })

  it("never logs the signature, the secret or the request body", async () => {
    const s = await setup("pending")
    const body = capturedEvent(s)
    const raw = JSON.stringify(body)
    const goodSignature = sign(raw)
    const badSignature = "f".repeat(64)

    expect((await webhook(body)).status).toBe(200)
    expect((await webhook(body, { signature: badSignature })).status).toBe(400)

    const everything = JSON.stringify(infoSpy.mock.calls)
    expect(handledLines()).toHaveLength(2)
    expect(everything).not.toContain(goodSignature)
    expect(everything).not.toContain(badSignature)
    expect(everything).not.toContain(process.env.RAZORPAY_WEBHOOK_SECRET!)
    expect(everything).not.toContain(raw)
    expect(everything).not.toContain(s.razorpayPaymentId)
    for (const line of handledLines()) {
      expect(Object.keys(line).every((k) => ["event", "httpStatus", "outcome", "razorpayOrderId"].includes(k))).toBe(true)
    }
  })
})
