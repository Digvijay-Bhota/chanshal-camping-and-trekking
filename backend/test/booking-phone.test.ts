// POST /api/bookings refuses a phone that is not 10 to 15 digits with an optional leading +.
// Separate file so it gets its own rate limiter. Runs against the local test Postgres.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const PHONE_ERROR = "Contact phone must be 10 to 15 digits with an optional leading +"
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

// Placeholder numbers only (leading zeros): never a real phone number in tests.
describe("POST /api/bookings phone format", () => {
  it.each([
    ["too short (9 digits)", "000000000"],
    ["too long (16 digits)", "0000000000000000"],
    ["letters", "00000abcde"],
    ["spaces inside", "00000 00000"],
    ["dashes inside", "00000-00000"],
    ["a + that is not leading", "00000+00000"],
  ])("refuses %s with 400 and saves nothing", async (_label, phone) => {
    const res = await book(phone, "2035-01-01")
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(PHONE_ERROR)
    expect(await bookingCount()).toBe(0)
  })

  it.each([
    ["10 digits", "0000000000", "2035-02-01"],
    ["a leading + and 15 digits", "+000000000000000", "2035-03-01"],
  ])("accepts %s", async (_label, phone, checkIn) => {
    const res = await book(`  ${phone}  `, checkIn)
    expect(res.status).toBe(201)
    expect((await res.json()).booking.phone).toBe(phone)
  })
})
