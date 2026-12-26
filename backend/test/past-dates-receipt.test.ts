// Past check-in dates are refused by the server (not just the form), and GET /api/bookings
// returns what the receipt needs. Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"
// The orders below are refused before Razorpay is called; the client only needs to construct.
process.env.RAZORPAY_KEY_ID = "rzp_test_fake"
process.env.RAZORPAY_KEY_SECRET = "fake-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { todayInIndia } from "../src/modules/bookings/stay-dates"

const PAST_ERROR = "Check-in date cannot be in the past"
const runTag = Date.now().toString(36).slice(-6)
const phone = `001${String(Date.now()).slice(-8)}0009`
const yesterday = new Date(Date.parse(`${todayInIndia()}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)

let server: Server
let baseUrl: string
let userId: number
let propertyId: number
let cookie: string

function request(path: string, body?: Record<string, unknown>) {
  return fetch(`${baseUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined,
  })
}

async function insertBooking(checkIn: string, checkOut: string, status: string, paymentStatus: string) {
  const res = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, $3, $4, 2, 2000, $5, $6) RETURNING id`,
    [userId, propertyId, checkIn, checkOut, status, paymentStatus],
  )
  return Number(res.rows[0].id)
}

beforeAll(async () => {
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [`Past Test ${phone}`, phone])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, 10) RETURNING id`,
    [`Past Test Camp ${runTag}`],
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
  await pool.query(`DELETE FROM payments WHERE user_id = $1`, [userId])
  await pool.query(`DELETE FROM bookings WHERE property_id = $1`, [propertyId])
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  await pool.end()
})

describe("past check-in dates", () => {
  it("POST /api/bookings refuses yesterday and stores nothing", async () => {
    const res = await request("/api/bookings", {
      campId: propertyId, name: "Past Test", phone, people: 2, checkIn: yesterday, days: 1,
    })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(PAST_ERROR)
    const rows = await pool.query(`SELECT 1 FROM bookings WHERE property_id = $1`, [propertyId])
    expect(rows.rowCount).toBe(0)
  })

  it("POST /api/payments/create-order refuses a booking whose check-in has passed", async () => {
    const bookingId = await insertBooking(yesterday, todayInIndia(), "pending", "unpaid")
    const res = await request("/api/payments/create-order", { bookingId })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(PAST_ERROR)
    const rows = await pool.query(`SELECT 1 FROM payments WHERE booking_id = $1`, [bookingId])
    expect(rows.rowCount).toBe(0)
  })
})

describe("GET /api/bookings receipt fields", () => {
  it("returns check-out, the gateway payment id and the amount paid", async () => {
    const bookingId = await insertBooking("2033-03-01", "2033-03-03", "cancelled", "refunded")
    await pool.query(
      `INSERT INTO payments (booking_id, user_id, provider, provider_order_id, provider_payment_id, amount, currency, status)
       VALUES ($1, $2, 'razorpay', $3, $4, 1800, 'INR', 'refunded'),
              ($1, $2, 'razorpay', $5, NULL, 2000, 'INR', 'failed')`,
      [bookingId, userId, `order_a_${runTag}`, `pay_${runTag}`, `order_b_${runTag}`],
    )
    const unpaidId = await insertBooking("2033-04-01", "2033-04-02", "pending", "unpaid")

    const list = await (await request("/api/bookings")).json()
    expect(list.find((b: { id: number }) => b.id === bookingId)).toMatchObject({
      date: "2033-03-01",
      checkOut: "2033-03-03",
      days: 2,
      paymentId: `pay_${runTag}`,
      amountPaid: 1800,
      paymentStatus: "refunded",
    })
    expect(list.find((b: { id: number }) => b.id === unpaidId)).toMatchObject({ paymentId: null, amountPaid: null })
  })
})
