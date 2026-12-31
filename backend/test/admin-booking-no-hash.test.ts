// GET /api/admin/bookings/:id must never send the user's password hash to the browser.
// Razorpay is mocked (no network, made-up keys); the DB is the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy_key_id"
process.env.RAZORPAY_KEY_SECRET = "dummy_key_secret_for_tests"
process.env.RAZORPAY_WEBHOOK_SECRET = "dummy_webhook_secret_for_tests"

jest.mock("razorpay", () => {
  const ctor: any = jest.fn(() => ({ payments: {} }))
  return { __esModule: true, default: ctor }
})

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let userId: number
let adminId: number
let propertyId: number
let bookingId: number
let adminCookie: string

beforeAll(async () => {
  const u = await pool.query(
    `INSERT INTO users (name, phone, password_hash) VALUES ($1, $2, $3) RETURNING id`,
    [`No Hash ${runTag}`, `nh${runTag}01`, "not-a-real-hash-for-tests"],
  )
  userId = Number(u.rows[0].id)
  const a = await pool.query(
    `INSERT INTO users (name, phone, role) VALUES ($1, $2, 'admin') RETURNING id`,
    [`No Hash Admin ${runTag}`, `nh${runTag}02`],
  )
  adminId = Number(a.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, 10) RETURNING id`,
    [`No Hash Camp ${runTag}`],
  )
  propertyId = Number(p.rows[0].id)
  const b = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
     VALUES ($1, $2, '2040-06-17', '2040-06-19', 2, 2000, 'pending', 'unpaid') RETURNING id`,
    [userId, propertyId],
  )
  bookingId = Number(b.rows[0].id)
  adminCookie = `auth_token=${signAuthToken(adminId, "admin")}`

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM bookings WHERE id = $1`, [bookingId])
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [[userId, adminId]])
  await pool.end()
})

describe("GET /api/admin/bookings/:id", () => {
  it("returns the guest's details but never the password hash", async () => {
    const res = await fetch(`${baseUrl}/api/admin/bookings/${bookingId}`, { headers: { Cookie: adminCookie } })
    expect(res.status).toBe(200)
    const text = await res.text()
    const body = JSON.parse(text)
    expect(body.user.name).toBe(`No Hash ${runTag}`)
    expect(body.user).not.toHaveProperty("passwordHash")
    expect(text).not.toContain("not-a-real-hash-for-tests")
  })
})
