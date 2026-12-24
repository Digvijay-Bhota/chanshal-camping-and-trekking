// POST /api/bookings: 30-night stay limit and "today" in IST. Separate file so it gets its own rate limiter.
// Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { todayInIndia } from "../src/modules/bookings/stay-dates"

const PRICE = 1000
const GUESTS = 2
const runTag = Date.now().toString(36).slice(-6)
// Booking phones must be digits; the leading 00 keeps them obviously fake, the next digit is per file.
const phoneTag = String(Date.now()).slice(-8)

let server: Server
let baseUrl: string
let userId: number
let phone: string
let propertyId: number
let cookie: string

function post(body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ campId: propertyId, name: "Limits Test", phone, people: GUESTS, ...body }),
  })
}

async function dbBooking(checkIn: string) {
  const res = await pool.query(
    `SELECT to_char(check_in, 'YYYY-MM-DD') AS check_in,
            to_char(check_out, 'YYYY-MM-DD') AS check_out,
            total_amount::float AS total_amount
     FROM bookings WHERE property_id = $1 AND check_in = $2`,
    [propertyId, checkIn],
  )
  return res.rows
}

beforeAll(async () => {
  phone = `002${phoneTag}0001`
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [`Limits Test ${phone}`, phone])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Limits Test Camp ${runTag}`, PRICE],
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
  await pool.query(`DELETE FROM bookings WHERE property_id = $1`, [propertyId])
  await pool.query(`DELETE FROM properties WHERE id = $1`, [propertyId])
  await pool.query(`DELETE FROM users WHERE id = $1`, [userId])
  await pool.end()
})

describe("POST /api/bookings stay limits and IST today", () => {
  it("a 31-night stay (days) is rejected with 400 and creates nothing", async () => {
    const res = await post({ checkIn: "2034-03-01", days: 31 })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ message: "Stays are limited to 30 nights" })
    expect(await dbBooking("2034-03-01")).toEqual([])
  })

  it("a 31-night stay (checkOut) is rejected with 400", async () => {
    const res = await post({ checkIn: "2034-04-01", checkOut: "2034-05-02" })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ message: "Stays are limited to 30 nights" })
  })

  it("a 30-night stay is accepted", async () => {
    const res = await post({ checkIn: "2034-06-01", checkOut: "2034-07-01" })
    expect(res.status).toBe(201)
    expect((await res.json()).booking.days).toBe(30)
  })

  it("a check-in dated yesterday (IST) is rejected with 400", async () => {
    const yesterday = new Date(Date.parse(`${todayInIndia()}T00:00:00Z`) - 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10)
    const res = await post({ checkIn: yesterday, days: 1 })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ message: "Check-in date cannot be in the past" })
  })

  it("a check-in dated today (IST) is not rejected as past", async () => {
    const res = await post({ checkIn: todayInIndia(), days: 1 })
    expect(res.status).toBe(201)
  })
})

describe("GET availability stay limits", () => {
  it("camp availability rejects 31 days and accepts 30", async () => {
    const bad = await fetch(`${baseUrl}/api/camps/${propertyId}/availability?checkIn=2034-08-01&days=31`)
    expect(bad.status).toBe(400)
    expect((await bad.json()).message).toBe("Stays are limited to 30 nights")
    const ok = await fetch(`${baseUrl}/api/camps/${propertyId}/availability?checkIn=2034-08-01&days=30`)
    expect(ok.status).toBe(200)
  })

  it("property availability rejects 31 nights and accepts 30", async () => {
    const bad = await fetch(`${baseUrl}/api/properties/${propertyId}/availability?checkIn=2034-08-01&checkOut=2034-09-01`)
    expect(bad.status).toBe(400)
    expect((await bad.json()).message).toBe("Stays are limited to 30 nights")
    const ok = await fetch(`${baseUrl}/api/properties/${propertyId}/availability?checkIn=2034-08-01&checkOut=2034-08-31`)
    expect(ok.status).toBe(200)
  })
})
