// POST /api/bookings: the nights charged must come from the same dates that are booked.
// Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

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
    body: JSON.stringify({ campId: propertyId, name: "Route Test", phone, people: GUESTS, ...body }),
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
  phone = `001${phoneTag}0001`
  const u = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [`Route Test ${phone}`, phone])
  userId = Number(u.rows[0].id)
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, 10) RETURNING id`,
    [`Route Test Camp ${runTag}`, PRICE],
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

describe("POST /api/bookings nights and price", () => {
  it("only days: checkOut = checkIn + days, charged for those nights", async () => {
    const res = await post({ checkIn: "2032-05-01", days: 3 })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.booking.days).toBe(3)
    expect(body.booking.total).toBe(PRICE * GUESTS * 3)
    expect(await dbBooking("2032-05-01")).toEqual([
      { check_in: "2032-05-01", check_out: "2032-05-04", total_amount: PRICE * GUESTS * 3 },
    ])
  })

  it("only checkOut: a 10-night booking is charged for 10 nights", async () => {
    const res = await post({ checkIn: "2032-06-01", checkOut: "2032-06-11" })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.booking.days).toBe(10)
    expect(body.booking.total).toBe(PRICE * GUESTS * 10)
    expect(await dbBooking("2032-06-01")).toEqual([
      { check_in: "2032-06-01", check_out: "2032-06-11", total_amount: PRICE * GUESTS * 10 },
    ])
  })

  it("checkOut and days that agree are accepted", async () => {
    const res = await post({ checkIn: "2032-07-01", checkOut: "2032-07-11", days: 10 })
    expect(res.status).toBe(201)
    expect((await res.json()).booking.total).toBe(PRICE * GUESTS * 10)
  })

  it("checkOut and days that disagree return 400 and create nothing (10 nights, days=1)", async () => {
    const res = await post({ checkIn: "2032-08-01", checkOut: "2032-08-11", days: 1 })
    expect(res.status).toBe(400)
    expect(await dbBooking("2032-08-01")).toEqual([])
  })

  it("neither checkOut nor days returns 400", async () => {
    const res = await post({ checkIn: "2032-09-01" })
    expect(res.status).toBe(400)
  })
})

// bookingLimiter allows 10 POSTs per window and this file shares it, so keep the request count small.
describe("POST /api/bookings duplicate submissions", () => {
  it("3 identical concurrent requests: one 201, the rest 409 'Duplicate booking submission', one row", async () => {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () => post({ checkIn: "2033-01-10", days: 2 })),
    )

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409])
    for (const res of responses.filter((r) => r.status === 409)) {
      expect(await res.json()).toEqual({ message: "Duplicate booking submission" })
    }
    expect(await dbBooking("2033-01-10")).toHaveLength(1)
  })

  it("a different stay right after is still accepted", async () => {
    expect((await post({ checkIn: "2033-02-10", days: 2 })).status).toBe(201)
  })
})
