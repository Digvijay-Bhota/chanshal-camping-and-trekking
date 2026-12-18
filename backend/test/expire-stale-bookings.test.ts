// Unpaid-booking expiry: a booking that is pending and unpaid for 30 minutes is cancelled so
// its capacity is freed, and a payment that still arrives afterwards is refunded through the
// existing cancelled-booking auto-refund path. Razorpay is fully mocked (no network, made-up
// keys); the DB is the local test Postgres.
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
import * as bookingRepo from "../src/modules/bookings/booking.repository"
import {
  createBookingTransaction,
  expireStaleBookings,
  findOverlappingBooking,
  UNPAID_BOOKING_EXPIRY_MINUTES,
} from "../src/modules/bookings/booking.repository"
import { runExpirySweep } from "../src/modules/bookings/expiry-sweep"
import { checkPropertyAvailability } from "../src/modules/availability/availability.repository"

const rzp = (Razorpay as any).mockApi as {
  payments: { refund: jest.Mock; fetch: jest.Mock; fetchMultipleRefund: jest.Mock }
}

const PRICE = 1000
const CAPACITY = 4
const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let userId: number
let propertyId: number
let seq = 0 // gives every booking its own night(s), so bookings never affect each other's capacity

type Seed = {
  status?: string
  paymentStatus?: string
  ageMinutes: number
  guests?: number
  /** Fixed night offset; by default every booking gets a fresh one. */
  dayOffset?: number
}

function stayFor(offset: number) {
  return {
    checkIn: addDays("2034-01-01", offset),
    checkOut: addDays("2034-01-01", offset + 1),
  }
}

function addDays(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

async function seedBooking(o: Seed): Promise<{ id: number; checkIn: string; checkOut: string }> {
  seq += 1
  const { checkIn, checkOut } = stayFor(o.dayOffset ?? seq)
  const res = await pool.query(
    `INSERT INTO bookings
       (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             NOW() - make_interval(mins => $9::int), NOW() - make_interval(mins => $9::int))
     RETURNING id`,
    [
      userId,
      propertyId,
      checkIn,
      checkOut,
      o.guests ?? 1,
      PRICE,
      o.status ?? "pending",
      o.paymentStatus ?? "unpaid",
      o.ageMinutes,
    ],
  )
  return { id: Number(res.rows[0].id), checkIn, checkOut }
}

async function bookingRow(id: number) {
  const res = await pool.query(
    `SELECT status, payment_status, updated_at, created_at FROM bookings WHERE id = $1`,
    [id],
  )
  return res.rows[0] as { status: string; payment_status: string; updated_at: Date; created_at: Date }
}

const STALE = UNPAID_BOOKING_EXPIRY_MINUTES + 1
const FRESH = UNPAID_BOOKING_EXPIRY_MINUTES - 1

beforeAll(async () => {
  const phone = `ex${runTag}01`
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [
    `Expiry Test ${phone}`,
    phone,
  ])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, $3) RETURNING id`,
    [`Expiry Test Camp ${runTag}`, PRICE, CAPACITY],
  )
  propertyId = Number(p.rows[0].id)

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
  rzp.payments.refund.mockImplementation(async () => ({
    id: `rfnd_${runTag}_${Math.random().toString(36).slice(2, 10)}`,
  }))
})

describe("expireStaleBookings", () => {
  it("expires a pending, unpaid booking older than 30 minutes and returns its id", async () => {
    const stale = await seedBooking({ ageMinutes: STALE })
    const before = await bookingRow(stale.id)

    const expired = await expireStaleBookings()

    expect(expired).toContain(stale.id)
    const after = await bookingRow(stale.id)
    expect(after.status).toBe("cancelled")
    expect(after.payment_status).toBe("unpaid")
    expect(after.updated_at.getTime()).toBeGreaterThan(before.updated_at.getTime())
  })

  it("leaves paid, fresh and already-cancelled bookings alone", async () => {
    const paidConfirmed = await seedBooking({ ageMinutes: STALE, status: "confirmed", paymentStatus: "paid" })
    const paidButPending = await seedBooking({ ageMinutes: STALE, status: "pending", paymentStatus: "paid" })
    const fresh = await seedBooking({ ageMinutes: FRESH })
    const justCreated = await seedBooking({ ageMinutes: 0 })
    const alreadyCancelled = await seedBooking({ ageMinutes: STALE, status: "cancelled" })
    const refunded = await seedBooking({ ageMinutes: STALE, status: "cancelled", paymentStatus: "refunded" })
    const completed = await seedBooking({ ageMinutes: STALE, status: "completed", paymentStatus: "paid" })
    const untouchedIds = [paidConfirmed, paidButPending, fresh, justCreated, alreadyCancelled, refunded, completed].map(
      (b) => b.id,
    )
    const before = await Promise.all(untouchedIds.map(bookingRow))

    const expired = await expireStaleBookings()

    for (const id of untouchedIds) expect(expired).not.toContain(id)
    const after = await Promise.all(untouchedIds.map(bookingRow))
    expect(after).toEqual(before) // status, payment_status and updated_at all unchanged
    expect(after.map((b) => b.status)).toEqual([
      "confirmed",
      "pending",
      "pending",
      "pending",
      "cancelled",
      "cancelled",
      "completed",
    ])
  })

  it("uses the 30 minute boundary", async () => {
    const justInside = await seedBooking({ ageMinutes: UNPAID_BOOKING_EXPIRY_MINUTES - 1 })
    const justOutside = await seedBooking({ ageMinutes: UNPAID_BOOKING_EXPIRY_MINUTES + 1 })
    const expired = await expireStaleBookings()
    expect(expired).toContain(justOutside.id)
    expect(expired).not.toContain(justInside.id)
  })

  it("is safe to run twice: the second run changes nothing", async () => {
    const stale = await seedBooking({ ageMinutes: STALE })

    const first = await expireStaleBookings()
    const afterFirst = await bookingRow(stale.id)
    const second = await expireStaleBookings()
    const afterSecond = await bookingRow(stale.id)

    expect(first).toContain(stale.id)
    expect(second).not.toContain(stale.id)
    expect(afterSecond).toEqual(afterFirst)
    expect(afterSecond.status).toBe("cancelled")
  })

  it("concurrent runs cancel each booking exactly once between them", async () => {
    const stale = await Promise.all([1, 2, 3, 4].map(() => seedBooking({ ageMinutes: STALE })))
    const ids = stale.map((b) => b.id)

    const runs = await Promise.all(Array.from({ length: 5 }, () => expireStaleBookings()))

    const all = runs.flat().filter((id) => ids.includes(id))
    expect(all.sort()).toEqual([...ids].sort()) // every id returned by exactly one run
    for (const id of ids) expect((await bookingRow(id)).status).toBe("cancelled")
  })
})

describe("capacity is freed", () => {
  it("returns the guests to availability once the booking expires", async () => {
    const stale = await seedBooking({ ageMinutes: STALE, guests: CAPACITY })
    const { checkIn, checkOut } = stale

    // Still held while nothing has expired it (read the occupancy straight from the table).
    const held = await pool.query(
      `SELECT COALESCE(SUM(guests), 0) AS g FROM bookings
        WHERE property_id = $1 AND status != 'cancelled' AND check_in = $2`,
      [propertyId, checkIn],
    )
    expect(Number(held.rows[0].g)).toBe(CAPACITY)

    await expireStaleBookings()

    const availability = await checkPropertyAvailability(propertyId, checkIn, checkOut)
    expect(availability).toMatchObject({ capacity: CAPACITY, bookedGuests: 0, availableCapacity: CAPACITY, available: true })
  })

  it("availability check expires stale bookings itself (no sweep needed)", async () => {
    const stale = await seedBooking({ ageMinutes: STALE, guests: CAPACITY })
    const availability = await checkPropertyAvailability(propertyId, stale.checkIn, stale.checkOut)
    expect(availability).toMatchObject({ bookedGuests: 0, availableCapacity: CAPACITY, available: true })
    expect((await bookingRow(stale.id)).status).toBe("cancelled")
  })

  it("a fresh unpaid booking still holds its capacity", async () => {
    const fresh = await seedBooking({ ageMinutes: FRESH, guests: CAPACITY })
    const availability = await checkPropertyAvailability(propertyId, fresh.checkIn, fresh.checkOut)
    expect(availability).toMatchObject({ bookedGuests: CAPACITY, availableCapacity: 0, available: false })
    expect((await bookingRow(fresh.id)).status).toBe("pending")
  })

  it("the camp availability lookup expires stale bookings itself", async () => {
    const stale = await seedBooking({ ageMinutes: STALE, guests: CAPACITY })
    expect(await findOverlappingBooking(propertyId, stale.checkIn, stale.checkOut)).toBeNull()
  })

  it("booking creation expires stale bookings itself and then succeeds", async () => {
    const stale = await seedBooking({ ageMinutes: STALE, guests: CAPACITY })

    const result = await createBookingTransaction({
      userId,
      propertyId,
      phone: "",
      checkIn: stale.checkIn,
      checkOut: stale.checkOut,
      guests: CAPACITY,
    })

    expect(result.status).toBe("success")
    expect((await bookingRow(stale.id)).status).toBe("cancelled")
  })

  it("booking creation is still refused while a fresh unpaid booking holds the capacity", async () => {
    const fresh = await seedBooking({ ageMinutes: FRESH, guests: CAPACITY })
    const result = await createBookingTransaction({
      userId,
      propertyId,
      phone: "",
      checkIn: fresh.checkIn,
      checkOut: fresh.checkOut,
      guests: 1,
    })
    expect(result.status).toBe("capacity_unavailable")
  })
})

describe("payment arriving around expiry", () => {
  const AMOUNT_PAISE = PRICE * 100

  async function seedOrder(bookingId: number) {
    seq += 1
    const orderId = `order_${runTag}_${seq}`
    const p = await pool.query(
      `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, amount, currency, status)
       VALUES ($1, $2, 'razorpay', $3, $4, 'INR', 'created') RETURNING id`,
      [bookingId, userId, orderId, PRICE],
    )
    return { orderId, paymentId: Number(p.rows[0].id), razorpayPaymentId: `pay_${runTag}_${seq}` }
  }

  function webhook(order: { orderId: string; razorpayPaymentId: string }) {
    const raw = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: order.razorpayPaymentId,
            order_id: order.orderId,
            amount: AMOUNT_PAISE,
            currency: "INR",
            status: "captured",
          },
        },
      },
    })
    const signature = crypto.createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!).update(raw).digest("hex")
    return fetch(`${baseUrl}/api/payments/webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-razorpay-signature": signature },
      body: raw,
    })
  }

  it("a payment that arrives after the booking expired is refunded by the existing auto-refund path", async () => {
    const booking = await seedBooking({ ageMinutes: STALE })
    const order = await seedOrder(booking.id)
    expect(await expireStaleBookings()).toContain(booking.id)

    const res = await webhook(order)

    expect(res.status).toBe(200)
    expect((await res.json()).message).toMatch(/refunded automatically/)
    expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
    expect(rzp.payments.refund).toHaveBeenCalledWith(
      order.razorpayPaymentId,
      expect.objectContaining({ amount: AMOUNT_PAISE }),
    )
    // The booking is not revived: it stays cancelled and is marked refunded, never paid.
    expect(await bookingRow(booking.id)).toMatchObject({ status: "cancelled", payment_status: "refunded" })
    const pay = await pool.query(`SELECT status FROM payments WHERE id = $1`, [order.paymentId])
    expect(pay.rows[0].status).toBe("refunded")
  })

  it("a payment that lands before the sweep confirms the booking, and the sweep then leaves it alone", async () => {
    const booking = await seedBooking({ ageMinutes: STALE })
    const order = await seedOrder(booking.id)

    const res = await webhook(order)
    expect(res.status).toBe(200)
    expect(rzp.payments.refund).not.toHaveBeenCalled()
    expect(await bookingRow(booking.id)).toMatchObject({ status: "confirmed", payment_status: "paid" })

    expect(await expireStaleBookings()).not.toContain(booking.id)
    expect(await bookingRow(booking.id)).toMatchObject({ status: "confirmed", payment_status: "paid" })
    expect(rzp.payments.refund).not.toHaveBeenCalled()
  })

  it("a payment racing the sweep ends either paid or refunded, never both and never cancelled-and-kept", async () => {
    for (let i = 0; i < 5; i++) {
      const booking = await seedBooking({ ageMinutes: STALE })
      const order = await seedOrder(booking.id)
      rzp.payments.refund.mockClear()

      const [res] = await Promise.all([webhook(order), expireStaleBookings()])
      expect(res.status).toBe(200)

      const b = await bookingRow(booking.id)
      if (b.status === "confirmed") {
        expect(b.payment_status).toBe("paid")
        expect(rzp.payments.refund).not.toHaveBeenCalled()
      } else {
        expect(b).toMatchObject({ status: "cancelled", payment_status: "refunded" })
        expect(rzp.payments.refund).toHaveBeenCalledTimes(1)
      }
    }
  })
})

describe("runExpirySweep", () => {
  const log = () => ({ info: jest.fn(), error: jest.fn() })

  afterEach(() => jest.restoreAllMocks())

  it("expires stale bookings and logs how many", async () => {
    const stale = await seedBooking({ ageMinutes: STALE })
    const logger = log()

    const expired = await runExpirySweep(logger)

    expect(expired).toContain(stale.id)
    expect(logger.info).toHaveBeenCalledWith(
      "Expired unpaid bookings",
      expect.objectContaining({ bookingIds: expect.arrayContaining([stale.id]) }),
    )
    expect(logger.error).not.toHaveBeenCalled()
  })

  it("catches and logs errors instead of throwing, and keeps working afterwards", async () => {
    const logger = log()
    const spy = jest.spyOn(bookingRepo, "expireStaleBookings").mockRejectedValueOnce(new Error("db down"))

    await expect(runExpirySweep(logger)).resolves.toBeNull()
    expect(logger.error).toHaveBeenCalledWith("Booking expiry sweep failed", expect.objectContaining({ error: expect.any(Error) }))

    spy.mockRestore()
    const stale = await seedBooking({ ageMinutes: STALE })
    expect(await runExpirySweep(logger)).toContain(stale.id)
  })

  it("never overlaps: a tick that fires while a sweep is running is skipped", async () => {
    const logger = log()
    let release!: () => void
    const spy = jest
      .spyOn(bookingRepo, "expireStaleBookings")
      .mockImplementation(() => new Promise<number[]>((resolve) => (release = () => resolve([]))))

    const first = runExpirySweep(logger)
    const second = await runExpirySweep(logger)
    expect(second).toBeNull()
    expect(spy).toHaveBeenCalledTimes(1)

    release()
    await expect(first).resolves.toEqual([])

    // The guard is released afterwards, so the next tick runs again.
    const third = runExpirySweep(logger)
    release()
    await expect(third).resolves.toEqual([])
    expect(spy).toHaveBeenCalledTimes(2)
  })
})
