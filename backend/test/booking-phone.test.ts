// POST /api/bookings removes spaces, dashes, dots and brackets from the phone, then requires
// 10 to 15 digits with an optional leading +.
// Separate file so it gets its own rate limiter. Runs against the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const PHONE_ERROR = "Phone number must be 10 to 15 digits. A leading + is fine."
const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let propertyId: number
let userId: number

function book(phone: unknown, checkIn: string) {
  return fetch(`${baseUrl}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `auth_token=${signAuthToken(userId, "user")}` },
    body: JSON.stringify({ campId: propertyId, name: "Phone Test", phone, people: 1, checkIn, days: 1 }),
  })
}

async function bookingCount(): Promise<number> {
  const res = await pool.query(`SELECT COUNT(*) AS n FROM bookings WHERE property_id = $1`, [propertyId])
  return Number(res.rows[0].n)
}

beforeAll(async () => {
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, 50) RETURNING id`,
    [`Phone Rule Camp ${runTag}`],
  )
  propertyId = Number(p.rows[0].id)
  const u = await pool.query(`INSERT INTO users (name) VALUES ($1) RETURNING id`, [`Phone Rule ${runTag}`])
  userId = Number(u.rows[0].id)

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM bookings WHERE property_id = $1`, [propertyId])
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  await pool.end()
})

// Dummy numbers only: never a real phone number in tests. The limiter allows 10 requests here.
describe("POST /api/bookings phone format", () => {
  it.each([
    ["letters", "98765abcde"],
    ["9 digits", "987654321"],
    ["9 digits spread with separators", "(98765) 43-21"],
    ["16 digits", "0000000000000000"],
    ["a + that is not leading", "98765+43210"],
    ["separators only", "() - ."],
  ])("refuses %s with 400 and saves nothing", async (_label, phone) => {
    const res = await book(phone, "2035-01-01")
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(PHONE_ERROR)
    expect(await bookingCount()).toBe(0)
  })

  it.each([
    ["98765 43210", "9876543210", "2035-02-01"],
    ["+91-98765-43210", "+919876543210", "2035-03-01"],
    ["(98765) 43210", "9876543210", "2035-04-01"],
    [" [+91] 98765.43210 ", "+919876543210", "2035-05-01"],
  ])("accepts %j and stores %s", async (typed, cleaned, checkIn) => {
    const res = await book(typed, checkIn)
    expect(res.status).toBe(201)
    expect((await res.json()).booking.phone).toBe(cleaned)

    const stored = await pool.query(
      `SELECT contact_phone FROM bookings WHERE property_id = $1 AND check_in = $2`,
      [propertyId, checkIn],
    )
    expect(stored.rows).toEqual([{ contact_phone: cleaned }])
  })
})
