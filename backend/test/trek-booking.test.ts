// Trek batches end to end: seats, hold expiry, the payment orderings that can go wrong, admin.
// Razorpay is fully mocked (no network, made-up keys); the DB is the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy_key_id"
process.env.RAZORPAY_KEY_SECRET = "dummy_key_secret_for_tests"
process.env.RAZORPAY_WEBHOOK_SECRET = "dummy_webhook_secret_for_tests"

jest.mock("razorpay", () => {
  const api = {
    orders: { create: jest.fn() },
    payments: { refund: jest.fn(), fetch: jest.fn(), fetchMultipleRefund: jest.fn() },
  }
  const ctor: any = jest.fn(() => api)
  ctor.mockApi = api
  return { __esModule: true, default: ctor }
})
// The route limiters allow 10 calls a minute per address; these tests make more.
jest.mock("express-rate-limit", () => ({
  __esModule: true,
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}))

import crypto from "crypto"
import type { AddressInfo } from "net"
import type { Server } from "http"
import Razorpay from "razorpay"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { expireStaleBookings, UNPAID_BOOKING_EXPIRY_MINUTES } from "../src/modules/bookings/booking.repository"
import { todayInIndia } from "../src/modules/bookings/stay-dates"
import { createTrekBookingTransaction } from "../src/modules/treks/trek-booking.repository"

const rzp = (Razorpay as any).mockApi as {
  orders: { create: jest.Mock }
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
}

const PRICE = 4500
const SLUG = "churdhar"
const runTag = Date.now().toString(36).slice(-6)
let seq = 0

let server: Server
let baseUrl: string
let adminCookie: string
const userIds: number[] = []
const batchIds: number[] = []

type Guest = { id: number; cookie: string }

async function createGuest(role = "user"): Promise<Guest> {
  const res = await pool.query(`INSERT INTO users (name, phone, role) VALUES ($1, $2, $3) RETURNING id`, [
    `Trek Test ${runTag}`,
    `k${runTag}${String(++seq).padStart(4, "0")}`,
    role,
  ])
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return { id, cookie: `auth_token=${signAuthToken(id, role)}` }
}

const addDays = (days: number) =>
  new Date(Date.parse(`${todayInIndia()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

async function createBatch(maxSeats: number, over: { startDate?: string; status?: string; slug?: string } = {}) {
  const res = await pool.query(
    `INSERT INTO trek_batches (trek_slug, start_date, price_per_person, max_seats, status)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [over.slug ?? SLUG, over.startDate ?? "2034-05-10", PRICE, maxSeats, over.status ?? "open"],
  )
  const id = Number(res.rows[0].id)
  batchIds.push(id)
  return id
}

async function call(method: string, path: string, cookie?: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}

const book = (guest: Guest, batchId: number, people: unknown, extra: Record<string, unknown> = {}) =>
  call("POST", "/api/trek-bookings", guest.cookie, { batchId, people, phone: "98765 43210", ...extra })

type Hold = { guest: Guest; bookingId: number; orderId: string; paymentId: string; amount: number }

/** Books and opens a payment order, as the page does. Nothing is paid yet. */
async function hold(batchId: number, people: number): Promise<Hold> {
  const guest = await createGuest()
  const booked = await book(guest, batchId, people)
  expect(booked.status).toBe(201)
  const bookingId = booked.body.booking.id
  const order = await call("POST", "/api/payments/create-order", guest.cookie, { bookingId })
  expect(order.status).toBe(200)
  return { guest, bookingId, orderId: order.body.orderId, paymentId: `pay_${runTag}_${++seq}`, amount: order.body.amount }
}

async function webhook(h: Hold, event = "payment.captured", over: Record<string, unknown> = {}) {
  const entity = { id: h.paymentId, order_id: h.orderId, amount: h.amount, currency: "INR", status: "captured", ...over }
  const raw = JSON.stringify({ event, payload: { payment: { entity } } })
  const signature = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest("hex")
  const res = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-razorpay-signature": signature },
    body: raw,
  })
  return { status: res.status, message: ((await res.json()) as { message: string }).message }
}

const verify = (h: Hold) =>
  call("POST", "/api/payments/verify", h.guest.cookie, {
    bookingId: h.bookingId,
    razorpay_order_id: h.orderId,
    razorpay_payment_id: h.paymentId,
    razorpay_signature: crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${h.orderId}|${h.paymentId}`)
      .digest("hex"),
  })

/** Makes a booking older than the unpaid hold window, without expiring it. */
const age = (bookingId: number) =>
  pool.query(`UPDATE bookings SET created_at = NOW() - make_interval(mins => $2) WHERE id = $1`, [
    bookingId,
    UNPAID_BOOKING_EXPIRY_MINUTES + 1,
  ])

async function state(bookingId: number) {
  const b = await pool.query(`SELECT status, payment_status FROM bookings WHERE id = $1`, [bookingId])
  const p = await pool.query(`SELECT status FROM payments WHERE booking_id = $1 ORDER BY id DESC LIMIT 1`, [bookingId])
  return `${b.rows[0].status}/${b.rows[0].payment_status}/${p.rows[0]?.status ?? "none"}`
}

async function seatsTaken(batchId: number): Promise<number> {
  const res = await pool.query(
    `SELECT COALESCE(SUM(guests), 0)::int AS n FROM bookings WHERE trek_batch_id = $1 AND status <> 'cancelled'`,
    [batchId],
  )
  return res.rows[0].n
}

beforeAll(async () => {
  adminCookie = (await createGuest("admin")).cookie
  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  // Open connections up front so racing calls start together.
  const clients = await Promise.all(Array.from({ length: 8 }, () => pool.connect()))
  clients.forEach((c) => c.release())
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM bookings WHERE user_id = ANY($1::bigint[])`, [userIds]) // payments cascade
  await pool.query(`DELETE FROM trek_batches WHERE id = ANY($1::bigint[])`, [batchIds])
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [userIds])
  await pool.end()
})

beforeEach(() => {
  jest.resetAllMocks()
  ;(Razorpay as any).mockImplementation(() => rzp)
  rzp.orders.create.mockImplementation(async () => ({ id: `order_${runTag}_${++seq}` }))
  rzp.payments.refund.mockImplementation(async () => ({ id: `rfnd_${runTag}_${++seq}` }))
})

describe("migration 012", () => {
  it("requires a booking to be for a property or a trek batch, never both or neither", async () => {
    const { id } = await createGuest()
    const batchId = await createBatch(5)
    const insert = (propertyId: number | null, trekBatchId: number | null) =>
      pool.query(
        `INSERT INTO bookings (user_id, property_id, trek_batch_id, check_in, check_out, total_amount)
         VALUES ($1, $2, $3, '2034-01-01', '2034-01-02', 1)`,
        [id, propertyId, trekBatchId],
      )
    await expect(insert(null, null)).rejects.toMatchObject({ constraint: "bookings_property_or_trek_check" })
    await expect(insert(1, batchId)).rejects.toMatchObject({ constraint: "bookings_property_or_trek_check" })
  })
})

describe("booking a batch", () => {
  it("prices on the server and ignores any price or total from the client", async () => {
    const guest = await createGuest()
    const res = await book(guest, await createBatch(8), 3, { total: 1, price: 1, pricePerPerson: 1, totalAmount: 1 })
    expect(res.status).toBe(201)
    expect(res.body.booking).toMatchObject({
      people: 3,
      total: PRICE * 3,
      phone: "9876543210",
      trek: { slug: SLUG, name: "Churdhar", startDate: "2034-05-10" },
    })
    await call("POST", "/api/payments/create-order", guest.cookie, { bookingId: res.body.booking.id, amount: 1 })
    expect(rzp.orders.create).toHaveBeenCalledWith(expect.objectContaining({ amount: PRICE * 3 * 100, currency: "INR" }))
  })

  it.each([0, -1, 1.5, "2", true, null, undefined])("refuses people = %p", async (people) => {
    const batchId = await createBatch(20)
    expect((await book(await createGuest(), batchId, people)).status).toBe(400)
    expect(await seatsTaken(batchId)).toBe(0)
  })

  it("allows 10 people and refuses 11, also in the transaction itself", async () => {
    const batchId = await createBatch(30)
    const guest = await createGuest()
    const over = await book(guest, batchId, 11)
    expect(over.status).toBe(400)
    expect(over.body.message).toBe("A booking can have at most 10 people")
    expect(
      await createTrekBookingTransaction({ userId: guest.id, batchId, people: 11, phone: "9876543210" }),
    ).toEqual({ status: "invalid_people" })
    expect((await book(guest, batchId, 10)).status).toBe(201)
  })

  it("refuses a closed, a past and an unknown batch, and a trek that is enquiry-only", async () => {
    const guest = await createGuest()
    expect((await book(guest, await createBatch(5, { status: "closed" }), 1)).status).toBe(409)
    const past = await book(guest, await createBatch(5, { startDate: addDays(-1) }), 1)
    expect(past.status).toBe(400)
    expect(past.body.message).toMatch(/past/)
    expect((await book(guest, 2_000_000_000, 1)).status).toBe(404)
    expect((await book(guest, await createBatch(5, { slug: "kanasar-lake" }), 1)).status).toBe(404)
  })

  it("refuses more people than seats left and says how many are left", async () => {
    const batchId = await createBatch(5)
    expect((await book(await createGuest(), batchId, 3)).status).toBe(201)
    const res = await book(await createGuest(), batchId, 3)
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ message: "Only 2 seats are left on this date", seatsLeft: 2 })
    expect((await book(await createGuest(), batchId, 2)).status).toBe(201)
    expect((await book(await createGuest(), batchId, 1)).body.message).toBe("This trek date is full")
  })

  it("needs a signed-in user and a valid phone", async () => {
    const batchId = await createBatch(5)
    expect((await call("POST", "/api/trek-bookings", undefined, { batchId, people: 1, phone: "9876543210" })).status).toBe(401)
    expect((await book(await createGuest(), batchId, 1, { phone: "123" })).status).toBe(400)
  })

  it("two identical concurrent requests of one guest make one booking", async () => {
    const batchId = await createBatch(10)
    const guest = await createGuest()
    const results = await Promise.all([book(guest, batchId, 2), book(guest, batchId, 2)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await seatsTaken(batchId)).toBe(2)
  })
})

describe("the last seat", () => {
  it.each([1, 2, 3, 4, 5])("round %i: two concurrent guests, exactly one gets it", async () => {
    const batchId = await createBatch(1)
    const guests = [await createGuest(), await createGuest()]
    const results = await Promise.all(guests.map((g) => book(g, batchId, 1)))
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await seatsTaken(batchId)).toBe(1)
  })

  it("the second guest really waits on the batch lock and then sees the first one's seat", async () => {
    const batchId = await createBatch(1)
    const [first, second] = [await createGuest(), await createGuest()]

    // First guest: lock taken, seat inserted, not committed yet.
    const client = await pool.connect()
    let settled = false
    try {
      await client.query("BEGIN")
      await client.query(`SELECT 1 FROM trek_batches WHERE id = $1 FOR UPDATE`, [batchId])
      await client.query(
        `INSERT INTO bookings (user_id, trek_batch_id, check_in, check_out, guests, total_amount)
         VALUES ($1, $2, '2034-05-10', '2034-05-11', 1, $3)`,
        [first.id, batchId, PRICE],
      )
      const waiting = createTrekBookingTransaction({ userId: second.id, batchId, people: 1, phone: "9876543210" })
      void waiting.then(() => (settled = true))
      await new Promise((r) => setTimeout(r, 300))
      expect(settled).toBe(false)

      await client.query("COMMIT")
      expect(await waiting).toEqual({ status: "not_enough_seats", seatsLeft: 0 })
    } finally {
      client.release()
    }
    expect(await seatsTaken(batchId)).toBe(1)
  })

  it("groups racing for 10 seats never oversell", async () => {
    const batchId = await createBatch(10)
    const guests = await Promise.all(Array.from({ length: 8 }, () => createGuest()))
    const results = await Promise.all(guests.map((g) => book(g, batchId, 3)))
    expect(results.filter((r) => r.status === 201)).toHaveLength(3)
    expect(await seatsTaken(batchId)).toBe(9)
  })
})

describe("payment orderings", () => {
  it("payment confirms the booking; the same webhook twice, or at once, changes nothing more", async () => {
    const batchId = await createBatch(4)
    const h = await hold(batchId, 2)
    expect((await webhook(h)).message).toBe("Payment captured successfully")
    expect((await webhook(h)).message).toBe("Payment already captured")
    expect((await verify(h)).status).toBe(200)

    const both = await hold(batchId, 2)
    const results = await Promise.all([webhook(both), webhook(both), verify(both)])
    expect(results.map((r) => r.status)).toEqual([200, 200, 200])

    for (const { bookingId } of [h, both]) expect(await state(bookingId)).toBe("confirmed/paid/captured")
    expect(await seatsTaken(batchId)).toBe(4)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
  })

  it("an expired hold gives its seats back to the next guest", async () => {
    const batchId = await createBatch(2)
    const h = await hold(batchId, 2)
    expect((await book(await createGuest(), batchId, 1)).status).toBe(409)
    await age(h.bookingId)
    // No sweep here: booking (and the public list) expires stale holds itself.
    expect((await book(await createGuest(), batchId, 2)).status).toBe(201)
    expect(await state(h.bookingId)).toBe("cancelled/unpaid/created")
  })

  it("paid after the hold expired and the seat was sold: refunded once, no oversell", async () => {
    const batchId = await createBatch(1)
    const late = await hold(batchId, 1)
    await age(late.bookingId)
    const winner = await hold(batchId, 1)
    expect((await webhook(winner)).status).toBe(200)

    expect((await webhook(late)).message).toMatch(/refunded automatically/)
    expect((await webhook(late)).status).toBe(200) // delivered twice
    expect((await verify(late)).status).toBe(409)

    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(late.paymentId, expect.objectContaining({ amount: PRICE * 100 }))
    expect(await state(late.bookingId)).toBe("cancelled/refunded/refunded")
    expect(await state(winner.bookingId)).toBe("confirmed/paid/captured")
    expect(await seatsTaken(batchId)).toBe(1)
  })

  it("the browser verify after expiry also refunds instead of confirming", async () => {
    const h = await hold(await createBatch(1), 1)
    await age(h.bookingId)
    await expireStaleBookings()
    const res = await verify(h)
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ paymentStatus: "refunded", bookingStatus: "cancelled" })
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("paid past the window but before anything expired it: confirmed, because the seat was still held", async () => {
    const batchId = await createBatch(1)
    const h = await hold(batchId, 1)
    await age(h.bookingId)
    expect((await webhook(h)).status).toBe(200)
    await expireStaleBookings()
    expect(await state(h.bookingId)).toBe("confirmed/paid/captured")
    expect((await book(await createGuest(), batchId, 1)).status).toBe(409)
  })

  it.each([1, 2, 3, 4, 5])("round %i: webhook racing expiry ends confirmed or refunded, never in between", async () => {
    const batchId = await createBatch(1)
    const h = await hold(batchId, 1)
    await age(h.bookingId)
    const [paid] = await Promise.all([webhook(h), expireStaleBookings()])
    expect(paid.status).toBe(200)
    const end = await state(h.bookingId)
    expect(["confirmed/paid/captured", "cancelled/refunded/refunded"]).toContain(end)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(end.startsWith("confirmed") ? 0 : 1)
  })

  it("a late webhook for a booking the guest cancelled refunds it and leaves it cancelled", async () => {
    const batchId = await createBatch(3)
    const h = await hold(batchId, 3)
    expect((await call("DELETE", `/api/bookings/${h.bookingId}`, h.guest.cookie)).status).toBe(200)
    expect(await seatsTaken(batchId)).toBe(0)
    expect((await webhook(h)).message).toMatch(/refunded automatically/)
    expect(await state(h.bookingId)).toBe("cancelled/refunded/refunded")
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
  })

  it("a failed payment keeps the hold, and the guest can pay again", async () => {
    const batchId = await createBatch(2)
    const h = await hold(batchId, 2)
    expect((await webhook(h, "payment.failed", { status: "failed", error_description: "Declined" })).status).toBe(200)
    expect(await state(h.bookingId)).toBe("pending/unpaid/failed")
    expect(await seatsTaken(batchId)).toBe(2)

    const order = await call("POST", "/api/payments/create-order", h.guest.cookie, { bookingId: h.bookingId })
    expect(order.status).toBe(200)
    expect(order.body.orderId).not.toBe(h.orderId)
    const retry = { ...h, orderId: order.body.orderId, paymentId: `pay_${runTag}_${++seq}` }
    expect((await webhook(retry)).status).toBe(200)
    expect(await state(h.bookingId)).toBe("confirmed/paid/captured")
    // A late failure event for the first attempt changes nothing.
    expect((await webhook(h, "payment.failed", { status: "failed" })).status).toBe(200)
    expect(await state(h.bookingId)).toBe("confirmed/paid/captured")
  })
})

describe("cancellation and refund use the current policy", () => {
  async function paid(startDate: string) {
    const batchId = await createBatch(4, { startDate })
    const h = await hold(batchId, 2)
    expect((await webhook(h)).status).toBe(200)
    return { ...h, batchId }
  }

  // Never a peak night (24 or 31 December), whatever today is.
  const farDate = "2034-05-10"

  it("outside the window: full refund, booking cancelled, seats free again", async () => {
    const h = await paid(farDate)
    const res = await call("DELETE", `/api/bookings/${h.bookingId}`, h.guest.cookie)
    expect(res).toEqual({ status: 200, body: { message: "Booking cancelled and payment refunded" } })
    expect(rzp.payments.refund).toHaveBeenCalledWith(h.paymentId, expect.objectContaining({ amount: PRICE * 2 * 100 }))
    expect(await state(h.bookingId)).toBe("cancelled/refunded/refunded")
    expect(await seatsTaken(h.batchId)).toBe(0)
  })

  it("inside the window: the guest is refused, an admin can still cancel and refund", async () => {
    const h = await paid(addDays(2))
    expect((await call("DELETE", `/api/bookings/${h.bookingId}`, h.guest.cookie)).status).toBe(409)
    expect(await state(h.bookingId)).toBe("confirmed/paid/captured")
    expect((await call("POST", `/api/admin/bookings/${h.bookingId}/cancel`, adminCookie)).status).toBe(200)
    expect(await state(h.bookingId)).toBe("cancelled/refunded/refunded")
  })
})

describe("listings", () => {
  it("My Bookings carries the trek, start date, people and payment for the receipt", async () => {
    const h = await hold(await createBatch(4), 2)
    await webhook(h)
    const { body } = await call("GET", "/api/bookings", h.guest.cookie)
    expect(body).toHaveLength(1)
    expect(body[0]).toMatchObject({
      id: h.bookingId,
      trek: { slug: SLUG, name: "Churdhar", startDate: "2034-05-10" },
      camp: { name: "Churdhar" },
      date: "2034-05-10",
      people: 2,
      total: PRICE * 2,
      amountPaid: PRICE * 2,
      paymentId: h.paymentId,
      status: "confirmed",
      paymentStatus: "paid",
      cancellationInfo: { allowed: true },
    })
  })

  it("the public list shows open, upcoming batches with seats left, soonest first", async () => {
    const slug = "buran-ghati"
    const later = await createBatch(6, { slug, startDate: "2034-06-02" })
    const sooner = await createBatch(6, { slug, startDate: "2034-06-01" })
    const hidden = [
      await createBatch(6, { slug, startDate: "2034-06-03", status: "closed" }),
      await createBatch(6, { slug, startDate: addDays(-1) }),
    ]
    const h = await hold(sooner, 4)

    const list = async () => {
      const { status, body } = await call("GET", `/api/treks/${slug}/batches`)
      expect(status).toBe(200)
      expect(body.some((b: { id: number }) => hidden.includes(b.id))).toBe(false)
      return body.filter((b: { id: number }) => [later, sooner].includes(b.id))
    }
    expect(await list()).toEqual([
      { id: sooner, startDate: "2034-06-01", pricePerPerson: PRICE, seatsLeft: 2 },
      { id: later, startDate: "2034-06-02", pricePerPerson: PRICE, seatsLeft: 6 },
    ])
    await age(h.bookingId)
    expect((await list())[0].seatsLeft).toBe(6)
  })

  it("has no list for enquiry-only or unknown treks", async () => {
    for (const slug of ["bharadsar-lake", "kanasar-lake", "nope"]) {
      expect((await call("GET", `/api/treks/${slug}/batches`)).status).toBe(404)
    }
  })

  it("the admin bookings list and details include trek bookings", async () => {
    const h = await hold(await createBatch(4), 2)
    const { body } = await call("GET", "/api/admin/bookings", adminCookie)
    expect(body.find((b: { id: number }) => b.id === h.bookingId)).toMatchObject({
      propertyId: null,
      guests: 2,
      trek: { slug: SLUG, name: "Churdhar" },
      camp: { id: null, name: "Churdhar" },
    })
    const details = await call("GET", `/api/admin/bookings/${h.bookingId}`, adminCookie)
    expect(details.body).toMatchObject({ checkIn: "2034-05-10", camp: null, trek: { slug: SLUG, name: "Churdhar" } })
  })
})

describe("admin batches", () => {
  const VALID = { trekSlug: SLUG, startDate: "2034-07-01", pricePerPerson: 5000, maxSeats: 12 }
  const create = async (over: Record<string, unknown> = {}, cookie = adminCookie) => {
    const res = await call("POST", "/api/admin/trek-batches", cookie, { ...VALID, ...over })
    if (res.status === 201) batchIds.push(res.body.batch.id)
    return res
  }
  const patch = (id: number, body: unknown, cookie = adminCookie) =>
    call("PATCH", `/api/admin/trek-batches/${id}`, cookie, body)

  it("is for admins only", async () => {
    const guest = await createGuest()
    const id = await createBatch(5)
    for (const [cookie, status] of [[undefined, 401], [guest.cookie, 403]] as const) {
      expect((await call("GET", "/api/admin/trek-batches", cookie)).status).toBe(status)
      expect((await call("POST", "/api/admin/trek-batches", cookie, VALID)).status).toBe(status)
      expect((await call("PATCH", `/api/admin/trek-batches/${id}`, cookie, { status: "closed" })).status).toBe(status)
    }
  })

  it("creates a batch and lists it with booked and held seats", async () => {
    const created = await create()
    expect(created.status).toBe(201)
    const id = created.body.batch.id
    await webhook(await hold(id, 3))
    await hold(id, 2)
    const { body } = await call("GET", "/api/admin/trek-batches", adminCookie)
    expect(body.find((b: { id: number }) => b.id === id)).toEqual({
      ...VALID, id, status: "open", seatsBooked: 3, seatsHeld: 2, seatsLeft: 7,
    })
  })

  it.each([
    [{ trekSlug: "kanasar-lake" }],
    [{ trekSlug: undefined }],
    [{ startDate: "2034-02-31" }],
    [{ startDate: "2020-01-01" }],
    [{ startDate: undefined }],
    [{ pricePerPerson: 999.5 }],
    [{ pricePerPerson: 0 }],
    [{ pricePerPerson: "5000" }],
    [{ maxSeats: 0 }],
    [{ maxSeats: 1001 }],
    [{ status: "paused" }],
  ])("refuses to create with %p", async (over) => {
    expect((await create(over)).status).toBe(400)
  })

  it("closes and reopens a batch; a hold made before closing can still be paid", async () => {
    const id = await createBatch(5)
    const h = await hold(id, 1)
    expect((await patch(id, { status: "closed" })).body.batch.status).toBe("closed")
    expect((await book(await createGuest(), id, 1)).status).toBe(409)
    expect((await webhook(h)).message).toBe("Payment captured successfully")
    expect((await patch(id, { status: "open" })).status).toBe(200)
    expect((await book(await createGuest(), id, 1)).status).toBe(201)
  })

  it("a new price applies to new bookings only", async () => {
    const id = await createBatch(5)
    const h = await hold(id, 1)
    expect((await patch(id, { pricePerPerson: 6000 })).status).toBe(200)
    expect((await webhook(h)).status).toBe(200) // still the amount it was ordered at
    expect((await book(await createGuest(), id, 1)).body.booking.total).toBe(6000)
  })

  it("does not cut seats below those taken, or move the date under a booking", async () => {
    const id = await createBatch(5)
    const h = await hold(id, 3)
    expect((await patch(id, { maxSeats: 2 })).status).toBe(409)
    expect((await patch(id, { maxSeats: 3 })).body.batch.seatsLeft).toBe(0)
    expect((await patch(id, { startDate: "2034-08-01" })).status).toBe(409)
    await call("DELETE", `/api/bookings/${h.bookingId}`, h.guest.cookie)
    expect((await patch(id, { startDate: "2034-08-01" })).body.batch.startDate).toBe("2034-08-01")
    expect((await patch(id, { startDate: addDays(-1) })).status).toBe(400)
  })

  it("answers 400 for an empty edit and 404 for an unknown batch", async () => {
    expect((await patch(await createBatch(5), {})).status).toBe(400)
    expect((await patch(2_000_000_000, { status: "closed" })).status).toBe(404)
  })
})
