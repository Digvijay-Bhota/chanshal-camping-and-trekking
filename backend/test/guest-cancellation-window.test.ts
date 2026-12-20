// Guest cancel (DELETE /api/bookings/:id) enforces the cancellation window for PAID bookings,
// GET /api/bookings tells the UI the same decision, and admin cancel is unchanged.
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

// The route reads "today" from todayInIndia(); pin the instant it sees so the tests do not
// depend on the real date, while still running the real India-time conversion.
let nowInstant = new Date("2040-06-10T06:30:00Z") // 2040-06-10 12:00 IST
jest.mock("../src/modules/bookings/stay-dates", () => {
  const actual = jest.requireActual("../src/modules/bookings/stay-dates")
  return { ...actual, todayInIndia: (now?: Date) => actual.todayInIndia(now ?? nowInstant) }
})

import type { AddressInfo } from "net"
import type { Server } from "http"
import Razorpay from "razorpay"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const rzp = (Razorpay as any).mockApi as {
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
}

const PRICE = 1000
const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let userId: number
let adminId: number
let propertyId: number
let userCookie: string
let adminCookie: string
let seq = 0

function setToday(isoDate: string, time = "12:00:00+05:30") {
  nowInstant = new Date(`${isoDate}T${time}`)
}

function addDays(isoDate: string, n: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

type Seeded = { bookingId: number; paymentId: number }

// Direct inserts: a paid booking is confirmed + paid with a captured payment.
async function seed(checkIn: string, checkOut: string, paid: boolean): Promise<Seeded> {
  seq += 1
  const b = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, $3, $4, 2, $5, $6, $7) RETURNING id`,
    [userId, propertyId, checkIn, checkOut, PRICE, paid ? "confirmed" : "pending", paid ? "paid" : "unpaid"],
  )
  const bookingId = Number(b.rows[0].id)
  const p = await pool.query(
    `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, provider_payment_id, amount, currency, status)
     VALUES ($1, $2, 'razorpay', $3, $4, $5, 'INR', $6) RETURNING id`,
    [bookingId, userId, `order_cw_${runTag}_${seq}`, `pay_cw_${runTag}_${seq}`, PRICE, paid ? "captured" : "created"],
  )
  return { bookingId, paymentId: Number(p.rows[0].id) }
}

async function state(s: Seeded) {
  const b = await pool.query(`SELECT status, payment_status FROM bookings WHERE id = $1`, [s.bookingId])
  const p = await pool.query(`SELECT status, error_message FROM payments WHERE id = $1`, [s.paymentId])
  return { booking: b.rows[0], payment: p.rows[0] }
}

const guestCancel = (id: number) =>
  fetch(`${baseUrl}/api/bookings/${id}`, { method: "DELETE", headers: { Cookie: userCookie } })
const adminCancel = (id: number) =>
  fetch(`${baseUrl}/api/admin/bookings/${id}/cancel`, { method: "POST", headers: { Cookie: adminCookie } })

beforeAll(async () => {
  const u = await pool.query(
    `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    [`Cancel Window ${runTag}`, `cw${runTag}01`],
  )
  userId = Number(u.rows[0].id)
  const a = await pool.query(
    `INSERT INTO users (name, phone, role) VALUES ($1, $2, 'admin') RETURNING id`,
    [`Cancel Window Admin ${runTag}`, `cw${runTag}02`],
  )
  adminId = Number(a.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Cancel Window Camp ${runTag}`, PRICE],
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
  setToday("2040-06-10")
  rzp.payments.refund.mockReset()
  rzp.payments.fetch.mockReset()
  rzp.payments.fetchMultipleRefund.mockReset()
  rzp.payments.refund.mockImplementation(async () => ({ id: `rfnd_cw_${runTag}_${Math.random().toString(36).slice(2, 10)}` }))
})

describe("guest cancel: paid booking, standard dates (today 2040-06-10)", () => {
  it("7 days before check-in: cancelled with a full refund", async () => {
    const s = await seed("2040-06-17", "2040-06-19", true)
    const res = await guestCancel(s.bookingId)
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe("Booking cancelled and payment refunded")
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    const st = await state(s)
    expect(st.booking).toEqual({ status: "cancelled", payment_status: "refunded" })
    expect(st.payment.status).toBe("refunded")
  })

  it("6 days before check-in: 409 with a WhatsApp message, booking and payment untouched", async () => {
    const s = await seed("2040-06-16", "2040-06-18", true)
    const before = await state(s)
    const res = await guestCancel(s.bookingId)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.message).toContain("WhatsApp")
    expect(body.message).toContain("917626998813")
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect(await state(s)).toEqual(before)
    expect(before.booking).toEqual({ status: "confirmed", payment_status: "paid" })
    expect(before.payment.status).toBe("captured")
  })

  it("check-in tomorrow and check-in today are blocked", async () => {
    const tomorrow = await seed("2040-06-11", "2040-06-12", true)
    const today = await seed("2040-06-10", "2040-06-11", true)
    expect((await guestCancel(tomorrow.bookingId)).status).toBe(409)
    expect((await guestCancel(today.bookingId)).status).toBe(409)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
  })

  it("a retry of a blocked cancel stays blocked and changes nothing", async () => {
    const s = await seed("2040-06-13", "2040-06-14", true)
    expect((await guestCancel(s.bookingId)).status).toBe(409)
    expect((await guestCancel(s.bookingId)).status).toBe(409)
    expect((await state(s)).booking).toEqual({ status: "confirmed", payment_status: "paid" })
  })
})

describe("guest cancel: paid booking, peak dates", () => {
  it("24 Dec stay, 15 days before: allowed", async () => {
    setToday("2040-12-09")
    const s = await seed("2040-12-24", "2040-12-26", true)
    expect((await guestCancel(s.bookingId)).status).toBe(200)
    expect((await state(s)).booking.status).toBe("cancelled")
  })

  it("24 Dec stay, 14 days before: blocked", async () => {
    setToday("2040-12-10")
    const s = await seed("2040-12-24", "2040-12-26", true)
    const res = await guestCancel(s.bookingId)
    expect(res.status).toBe(409)
    expect((await res.json()).message).toContain("15 or more days")
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).booking).toEqual({ status: "confirmed", payment_status: "paid" })
  })

  it("a stay spanning 31 Dec is peak: 14 days before check-in is blocked although it is over 7", async () => {
    setToday("2040-12-16")
    const s = await seed("2040-12-30", "2041-01-02", true)
    expect((await guestCancel(s.bookingId)).status).toBe(409)
    expect((await state(s)).booking.status).toBe("confirmed")
  })

  it("a stay spanning 31 Dec, 15 days before check-in: allowed", async () => {
    setToday("2040-12-15")
    const s = await seed("2040-12-30", "2041-01-02", true)
    expect((await guestCancel(s.bookingId)).status).toBe(200)
  })

  it("a stay that ends on 31 Dec is not peak: 7 days is enough", async () => {
    setToday("2040-12-21")
    const s = await seed("2040-12-28", "2040-12-31", true)
    expect((await guestCancel(s.bookingId)).status).toBe(200)
  })
})

describe("guest cancel: India-time date edges", () => {
  it("before India midnight (18:29 UTC) check-in 7 days away is allowed", async () => {
    setToday("2040-06-10", "23:59:00+05:30")
    const s = await seed("2040-06-17", "2040-06-18", true)
    expect((await guestCancel(s.bookingId)).status).toBe(200)
  })

  it("after India midnight it is already the next India day: 6 days, blocked (UTC is still the 10th)", async () => {
    nowInstant = new Date("2040-06-10T18:31:00Z") // 00:01 IST on the 11th
    const s = await seed("2040-06-17", "2040-06-18", true)
    expect((await guestCancel(s.bookingId)).status).toBe(409)
    expect((await state(s)).booking.status).toBe("confirmed")
  })
})

describe("guest cancel: unpaid booking", () => {
  it("is always allowed, even for check-in tomorrow", async () => {
    const s = await seed("2040-06-11", "2040-06-12", false)
    const res = await guestCancel(s.bookingId)
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe("Booking cancelled")
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect((await state(s)).booking.status).toBe("cancelled")
  })

  it("is always allowed for a peak stay close to check-in", async () => {
    setToday("2040-12-23")
    const s = await seed("2040-12-24", "2040-12-25", false)
    expect((await guestCancel(s.bookingId)).status).toBe(200)
  })
})

describe("admin cancel is unchanged", () => {
  it("cancels and refunds a paid booking inside the guest cutoff", async () => {
    const s = await seed("2040-06-11", "2040-06-12", true)
    // The guest could not do this...
    expect((await guestCancel(s.bookingId)).status).toBe(409)
    // ...but the admin can.
    const res = await adminCancel(s.bookingId)
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe("Booking cancelled and payment refunded")
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect((await state(s)).booking).toEqual({ status: "cancelled", payment_status: "refunded" })
  })

  it("cancels a paid peak booking 3 days before check-in", async () => {
    setToday("2040-12-21")
    const s = await seed("2040-12-24", "2040-12-26", true)
    expect((await adminCancel(s.bookingId)).status).toBe(200)
    expect((await state(s)).booking.status).toBe("cancelled")
  })

  it("still cancels an unpaid booking", async () => {
    const s = await seed("2040-06-11", "2040-06-12", false)
    const res = await adminCancel(s.bookingId)
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe("Booking cancelled")
  })
})

describe("GET /api/bookings: cancellationInfo", () => {
  async function infoFor(s: Seeded) {
    const res = await fetch(`${baseUrl}/api/bookings`, { headers: { Cookie: userCookie } })
    expect(res.status).toBe(200)
    const list = (await res.json()) as { id: number; cancellationInfo: unknown }[]
    return list.find((b) => b.id === s.bookingId)?.cancellationInfo
  }

  it("paid, 7 days out: allowed", async () => {
    const s = await seed("2040-06-17", "2040-06-18", true)
    expect(await infoFor(s)).toEqual({ allowed: true, cutoffDays: 7, isPeak: false, daysBefore: 7 })
  })

  it("paid, 6 days out: not allowed", async () => {
    const s = await seed("2040-06-16", "2040-06-17", true)
    expect(await infoFor(s)).toEqual({ allowed: false, cutoffDays: 7, isPeak: false, daysBefore: 6 })
  })

  it("paid, peak, 14 days out: not allowed with the 15-day cutoff", async () => {
    setToday("2040-12-10")
    const s = await seed("2040-12-24", "2040-12-25", true)
    expect(await infoFor(s)).toEqual({ allowed: false, cutoffDays: 15, isPeak: true, daysBefore: 14 })
  })

  it("unpaid: always allowed, whatever the date", async () => {
    const s = await seed("2040-06-11", "2040-06-12", false)
    expect(await infoFor(s)).toEqual({ allowed: true, cutoffDays: 7, isPeak: false, daysBefore: 1 })
  })

  it("agrees with what the cancel route then does", async () => {
    const blocked = await seed("2040-06-15", "2040-06-16", true)
    const allowed = await seed("2040-06-20", "2040-06-21", true)
    expect(((await infoFor(blocked)) as { allowed: boolean }).allowed).toBe(false)
    expect((await guestCancel(blocked.bookingId)).status).toBe(409)
    expect(((await infoFor(allowed)) as { allowed: boolean }).allowed).toBe(true)
    expect((await guestCancel(allowed.bookingId)).status).toBe(200)
  })
})
