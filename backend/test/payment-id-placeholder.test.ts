// A captured payment must always end up with its real Razorpay payment id ("pay_..."), whatever
// order the webhooks and the browser verify arrive in, and a payment that was stored with a
// placeholder by an older version must still be refundable.
// Razorpay is fully mocked (no network, made-up keys); the DB is the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy_key_id"
process.env.RAZORPAY_KEY_SECRET = "dummy_key_secret_for_tests"
process.env.RAZORPAY_WEBHOOK_SECRET = "dummy_webhook_secret_for_tests"

jest.mock("razorpay", () => {
  const api = {
    payments: { refund: jest.fn(), fetch: jest.fn(), fetchMultipleRefund: jest.fn() },
    orders: { fetchPayments: jest.fn() },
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
import { signAuthToken } from "../src/modules/auth/auth.util"
import {
  capturePaymentAndConfirmBooking,
  storeMissingProviderPaymentId,
} from "../src/modules/payments/payment.repository"
import {
  MISSING_PROVIDER_PAYMENT_ID_MESSAGE,
  runRefundRecoverySweep,
} from "../src/modules/payments/refund-recovery-sweep"

const rzp = (Razorpay as any).mockApi as {
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
  orders: { fetchPayments: jest.Mock }
}

const PRICE = 1000
const AMOUNT_PAISE = PRICE * 100
const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let userId: number
let adminId: number
let propertyId: number
let userCookie: string
let adminCookie: string
let seq = 0
let verifyCalls = 0

type Setup = {
  bookingId: number
  paymentId: number
  orderId: string
  realId: string
  placeholder: string
}

type SeedOptions = {
  booking?: "pending" | "confirmed" | "cancelled"
  bookingPayment?: "unpaid" | "paid"
  payment?: string
  // "placeholder" is what the old order.paid handler stored. The column is UNIQUE, so each
  // seeded row gets its own variant of it.
  storedId?: "none" | "placeholder" | "real"
  ageMinutes?: number
}

async function seed(o: SeedOptions = {}): Promise<Setup> {
  seq += 1
  const orderId = `order_ph_${runTag}_${seq}`
  const realId = `pay_ph_${runTag}_${seq}`
  const placeholder = `webhook_placeholder_${runTag}_${seq}`
  const stored = { none: null, placeholder, real: realId }[o.storedId ?? "none"]
  const b = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, DATE '2045-02-01' + $3::int, DATE '2045-02-02' + $3::int, 2, $4, $5, $6) RETURNING id`,
    [userId, propertyId, seq, PRICE, o.booking ?? "pending", o.bookingPayment ?? "unpaid"],
  )
  const bookingId = Number(b.rows[0].id)
  const p = await pool.query(
    `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, provider_payment_id,
                           amount, currency, status, updated_at)
     VALUES ($1, $2, 'razorpay', $3, $4, $5, 'INR', $6, NOW() - make_interval(mins => $7::int))
     RETURNING id`,
    [bookingId, userId, orderId, stored, PRICE, o.payment ?? "created", o.ageMinutes ?? 0],
  )
  return { bookingId, paymentId: Number(p.rows[0].id), orderId, realId, placeholder }
}

// A paid, confirmed booking whose payment has no usable id: the state of the affected booking.
const seedPaid = (storedId: SeedOptions["storedId"], payment = "captured") =>
  seed({ booking: "confirmed", bookingPayment: "paid", payment, storedId })

async function state(s: Setup) {
  const b = await pool.query(`SELECT status, payment_status FROM bookings WHERE id = $1`, [s.bookingId])
  const p = await pool.query(
    `SELECT status, provider_payment_id, error_message FROM payments WHERE id = $1`,
    [s.paymentId],
  )
  return { booking: b.rows[0], payment: p.rows[0] }
}

const CONFIRMED = { status: "confirmed", payment_status: "paid" }
const REFUNDED = { status: "cancelled", payment_status: "refunded" }

function paymentEntity(s: Setup, over: Record<string, unknown> = {}) {
  return {
    id: s.realId,
    order_id: s.orderId,
    amount: AMOUNT_PAISE,
    currency: "INR",
    status: "captured",
    ...over,
  }
}
const capturedEvent = (s: Setup, over: Record<string, unknown> = {}) => ({
  event: "payment.captured",
  payload: { payment: { entity: paymentEntity(s, over) } },
})
const orderPaidEvent = (s: Setup, over: Record<string, unknown> | null = {}) => ({
  event: "order.paid",
  payload: {
    order: { entity: { id: s.orderId, amount: AMOUNT_PAISE, currency: "INR", status: "paid" } },
    ...(over ? { payment: { entity: paymentEntity(s, over) } } : {}),
  },
})

async function webhook(body: unknown) {
  const raw = JSON.stringify(body)
  const signature = crypto
    .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
    .update(raw)
    .digest("hex")
  const res = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-razorpay-signature": signature },
    body: raw,
  })
  return { status: res.status, message: (await res.json()).message as string }
}

async function verify(s: Setup, o: { paymentId?: string; signature?: string } = {}) {
  const paymentId = o.paymentId ?? s.realId
  const signature =
    o.signature ??
    crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${s.orderId}|${paymentId}`)
      .digest("hex")
  const res = await fetch(`${baseUrl}/api/payments/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: userCookie,
      "X-Forwarded-For": `10.0.0.${(verifyCalls += 1)}`, // keep clear of the per-IP rate limit
    },
    body: JSON.stringify({
      bookingId: s.bookingId,
      razorpay_order_id: s.orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    }),
  })
  return res.status
}

const guestCancel = (s: Setup) =>
  fetch(`${baseUrl}/api/bookings/${s.bookingId}`, { method: "DELETE", headers: { Cookie: userCookie } })
const adminCancel = (s: Setup) =>
  fetch(`${baseUrl}/api/admin/bookings/${s.bookingId}/cancel`, {
    method: "POST",
    headers: { Cookie: adminCookie },
  })

const orderPayments = (...items: unknown[]) =>
  rzp.orders.fetchPayments.mockResolvedValue({ entity: "collection", count: items.length, items })

beforeAll(async () => {
  const u = await pool.query(
    `INSERT INTO users (name, phone, role) VALUES ($1, $2, 'user'), ($3, $4, 'admin') RETURNING id`,
    [`Payment Id ${runTag}`, `ph${runTag}01`, `Payment Id Admin ${runTag}`, `ph${runTag}02`],
  )
  userId = Number(u.rows[0].id)
  adminId = Number(u.rows[1].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Payment Id Camp ${runTag}`, PRICE],
  )
  propertyId = Number(p.rows[0].id)
  userCookie = `auth_token=${signAuthToken(userId, "user")}`
  adminCookie = `auth_token=${signAuthToken(adminId, "admin")}`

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
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [[userId, adminId]])
  await pool.end()
})

beforeEach(() => {
  rzp.payments.refund.mockReset()
  rzp.payments.fetch.mockReset()
  rzp.payments.fetchMultipleRefund.mockReset()
  rzp.orders.fetchPayments.mockReset()
  rzp.payments.fetch.mockResolvedValue({ refund_status: null, amount_refunded: 0 })
  rzp.payments.refund.mockImplementation(async () => ({
    id: `rfnd_ph_${runTag}_${Math.random().toString(36).slice(2, 10)}`,
  }))
})

describe("order.paid on a pending booking", () => {
  it("arriving first stores the real payment id; payment.captured afterwards is a no-op", async () => {
    const s = await seed()
    expect((await webhook(orderPaidEvent(s))).message).toBe("Order paid successfully")
    let st = await state(s)
    expect(st.booking).toEqual(CONFIRMED)
    expect(st.payment).toMatchObject({ status: "captured", provider_payment_id: s.realId })

    expect(await webhook(capturedEvent(s))).toEqual({ status: 200, message: "Payment already captured" })
    st = await state(s)
    expect(st.payment.provider_payment_id).toBe(s.realId)
  })

  it.each([
    ["no payment entity", null],
    ["a payment id that is not a pay_ id", { id: "something_else" }],
    ["no payment id", { id: undefined }],
    ["a payment that is not captured", { status: "authorized" }],
    ["a payment of another order", { order_id: "order_other" }],
  ])("with %s is deferred, and payment.captured then confirms with the real id", async (_name, over) => {
    const s = await seed()
    const res = await webhook(orderPaidEvent(s, over))
    expect(res.status).toBe(200)
    expect(res.message).toMatch(/deferred to payment\.captured or verify/)
    let st = await state(s)
    expect(st.booking).toEqual({ status: "pending", payment_status: "unpaid" })
    expect(st.payment).toMatchObject({ status: "created", provider_payment_id: null })

    expect((await webhook(capturedEvent(s))).message).toBe("Payment captured successfully")
    st = await state(s)
    expect(st.booking).toEqual(CONFIRMED)
    expect(st.payment).toMatchObject({ status: "captured", provider_payment_id: s.realId })
  })

  it("deferred, then the browser verify confirms with the real id", async () => {
    const s = await seed()
    await webhook(orderPaidEvent(s, null))
    expect(await verify(s)).toBe(200)
    const st = await state(s)
    expect(st.booking).toEqual(CONFIRMED)
    expect(st.payment.provider_payment_id).toBe(s.realId)
  })

  it.each([
    ["amount", { amount: AMOUNT_PAISE - 1 }],
    ["currency", { currency: "USD" }],
  ])("with a payment %s mismatch is rejected and nothing is captured", async (_name, over) => {
    const s = await seed()
    expect((await webhook(orderPaidEvent(s, over))).status).toBe(400)
    expect((await state(s)).payment).toMatchObject({ status: "created", provider_payment_id: null })
  })

  it("after verify changes nothing", async () => {
    const s = await seed()
    expect(await verify(s)).toBe(200)
    expect(await webhook(orderPaidEvent(s))).toEqual({ status: 200, message: "Order already paid and captured" })
    const st = await state(s)
    expect(st.booking).toEqual(CONFIRMED)
    expect(st.payment).toMatchObject({ status: "captured", provider_payment_id: s.realId })
  })
})

describe("payment.captured without a real payment id", () => {
  it("is rejected and nothing is captured", async () => {
    const s = await seed()
    expect((await webhook(capturedEvent(s, { id: "" }))).status).toBe(400)
    expect((await state(s)).payment).toMatchObject({ status: "created", provider_payment_id: null })
  })
})

describe("backfill of a captured payment without a real id", () => {
  const sources: [string, (s: Setup) => Promise<unknown>][] = [
    ["payment.captured", (s) => webhook(capturedEvent(s))],
    ["order.paid", (s) => webhook(orderPaidEvent(s))],
    ["verify", (s) => verify(s)],
  ]

  describe.each(sources)("from %s", (_name, send) => {
    it.each(["placeholder", "none"] as const)("fills in the real id (stored: %s), idempotently", async (storedId) => {
      const s = await seedPaid(storedId)
      await send(s)
      await send(s)
      const st = await state(s)
      expect(st.payment).toMatchObject({ status: "captured", provider_payment_id: s.realId })
      expect(st.booking).toEqual(CONFIRMED)
    })

    it("never overwrites a real id", async () => {
      const s = await seedPaid("real")
      await send({ ...s, realId: `pay_other_${s.paymentId}` })
      expect((await state(s)).payment.provider_payment_id).toBe(s.realId)
    })
  })

  it.each([
    ["amount", { amount: 1 }],
    ["currency", { currency: "USD" }],
    ["status", { status: "failed" }],
    ["payment id", { id: "not_a_payment" }],
  ])("ignores webhooks with a wrong %s", async (_name, over) => {
    const s = await seedPaid("placeholder")
    expect((await webhook(capturedEvent(s, over))).status).toBe(200)
    expect((await webhook(orderPaidEvent(s, over))).status).toBe(200)
    expect((await state(s)).payment.provider_payment_id).toBe(s.placeholder)
  })

  it("verify with a bad signature stores nothing", async () => {
    const s = await seedPaid("placeholder")
    expect(await verify(s, { signature: "f".repeat(64) })).toBe(200) // already paid, as before
    expect((await state(s)).payment.provider_payment_id).toBe(s.placeholder)
  })

  it("the repository guards hold on their own", async () => {
    const s = await seedPaid("real")
    expect(await storeMissingProviderPaymentId(s.paymentId, "pay_other")).toEqual({
      stored: false,
      providerPaymentId: s.realId,
    })
    await capturePaymentAndConfirmBooking(s.paymentId, s.bookingId, "pay_other", "sig")
    expect((await state(s)).payment.provider_payment_id).toBe(s.realId)
    await expect(storeMissingProviderPaymentId(s.paymentId, "placeholder")).rejects.toThrow()
    await expect(
      capturePaymentAndConfirmBooking(s.paymentId, s.bookingId, "placeholder", "sig"),
    ).rejects.toThrow()
  })
})

describe("refund of a payment without a real id", () => {
  it.each(["placeholder", "none"] as const)("guest cancel looks the id up and refunds it (stored: %s)", async (storedId) => {
    const s = await seedPaid(storedId)
    orderPayments(paymentEntity(s, { id: "pay_failed_try", status: "failed" }), paymentEntity(s))

    expect((await guestCancel(s)).status).toBe(200)

    expect(rzp.orders.fetchPayments).toHaveBeenCalledWith(s.orderId)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.realId, expect.objectContaining({ amount: AMOUNT_PAISE }))
    const st = await state(s)
    expect(st.booking).toEqual(REFUNDED)
    expect(st.payment).toMatchObject({ status: "refunded", provider_payment_id: s.realId })
  })

  it.each([
    ["guest", guestCancel],
    ["admin", adminCancel],
  ])("%s can retry the cancel after earlier refunds failed on the placeholder", async (_name, cancel) => {
    const s = await seedPaid("placeholder", "refund_failed")
    orderPayments(paymentEntity(s))

    expect((await cancel(s)).status).toBe(200)

    expect(rzp.payments.fetch).toHaveBeenCalledWith(s.realId) // asked the gateway before refunding
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.realId, expect.any(Object))
    const st = await state(s)
    expect(st.booking).toEqual(REFUNDED)
    expect(st.payment).toMatchObject({ status: "refunded", provider_payment_id: s.realId })
  })

  const unusable: [string, (s: Setup) => unknown][] = [
    ["there is no captured payment", (s) => orderPayments(paymentEntity(s, { status: "failed" }))],
    ["there are no payments", () => orderPayments()],
    ["two payments are captured", (s) => orderPayments(paymentEntity(s), paymentEntity(s, { id: "pay_second" }))],
    ["the amount differs", (s) => orderPayments(paymentEntity(s, { amount: 1 }))],
    ["the currency differs", (s) => orderPayments(paymentEntity(s, { currency: "USD" }))],
    ["the lookup fails", () => rzp.orders.fetchPayments.mockRejectedValue(new Error("gateway down"))],
  ]
  it.each(unusable)("refunds nothing when %s, and stays retryable", async (_name, mockGateway) => {
    const s = await seedPaid("placeholder")
    mockGateway(s)

    expect((await guestCancel(s)).status).toBe(502)

    expect(rzp.payments.refund).not.toHaveBeenCalled()
    const st = await state(s)
    expect(st.booking).toEqual(CONFIRMED)
    expect(st.payment).toEqual({
      status: "refund_failed",
      provider_payment_id: s.placeholder,
      error_message: MISSING_PROVIDER_PAYMENT_ID_MESSAGE,
    })

    orderPayments(paymentEntity(s))
    expect((await guestCancel(s)).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("does not look anything up when a real id is stored", async () => {
    const s = await seedPaid("real")
    expect((await guestCancel(s)).status).toBe(200)
    expect(rzp.orders.fetchPayments).not.toHaveBeenCalled()
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.realId, expect.any(Object))
  })

  it("payment for a cancelled booking replaces a placeholder with the real id and refunds it", async () => {
    const s = await seed({ booking: "cancelled", payment: "refund_failed", storedId: "placeholder" })
    expect((await webhook(capturedEvent(s))).status).toBe(200)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.realId, expect.any(Object))
    expect((await state(s)).payment).toMatchObject({ status: "refunded", provider_payment_id: s.realId })
  })

  it("the refund recovery sweep looks the id up too", async () => {
    const s = await seed({
      booking: "confirmed",
      bookingPayment: "paid",
      payment: "refund_pending",
      storedId: "placeholder",
      ageMinutes: 60,
    })
    orderPayments(paymentEntity(s))
    const recovered = await runRefundRecoverySweep({ info: jest.fn(), error: jest.fn() })
    expect(recovered).toContainEqual({ paymentId: s.paymentId, bookingId: s.bookingId, outcome: "refunded" })
    expect(rzp.payments.refund).toHaveBeenCalledWith(s.realId, expect.any(Object))
    expect((await state(s)).payment).toMatchObject({ status: "refunded", provider_payment_id: s.realId })
  })
})
