// POST /api/admin/properties/:id/availability-blocks must refuse dates that already have
// active bookings, and must not race with concurrent booking creation.
// Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { createBookingTransaction } from "../src/modules/bookings/booking.repository"

const runTag = Date.now().toString(36).slice(-6)
let phoneCounter = 0

let server: Server
let baseUrl: string
let adminId: number
let adminCookie: string
const userIds: number[] = []
const propertyIds: number[] = []

async function createUser(role?: string): Promise<{ id: number; phone: string }> {
  const phone = `b${runTag}${String(++phoneCounter).padStart(4, "0")}`
  const res = await pool.query(
    role
      ? `INSERT INTO users (name, phone, role) VALUES ($1, $2, $3) RETURNING id`
      : `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    role ? [`Block Test ${phone}`, phone, role] : [`Block Test ${phone}`, phone],
  )
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return { id, phone }
}

async function createProperty(capacity = 10): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, $2) RETURNING id`,
    [`Block Test Camp ${runTag}`, capacity],
  )
  const id = Number(res.rows[0].id)
  propertyIds.push(id)
  return id
}

async function insertBooking(propertyId: number, checkIn: string, checkOut: string, status: string): Promise<number> {
  const user = await createUser()
  const res = await pool.query(
    `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status)
     VALUES ($1, $2, $3, $4, 1, 1000, $5) RETURNING id`,
    [user.id, propertyId, checkIn, checkOut, status],
  )
  return Number(res.rows[0].id)
}

function postBlock(propertyId: number, startDate: string, endDate: string, cookie = adminCookie) {
  return fetch(`${baseUrl}/api/admin/properties/${propertyId}/availability-blocks`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ startDate, endDate, reason: "test" }),
  })
}

async function blockCount(propertyId: number): Promise<number> {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS n FROM property_availability_blocks WHERE property_id = $1`,
    [propertyId],
  )
  return res.rows[0].n
}

beforeAll(async () => {
  const admin = await createUser("admin")
  adminId = admin.id
  adminCookie = `auth_token=${signAuthToken(adminId, "admin")}`

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  // Open connections up front so racing calls start together.
  const clients = await Promise.all(Array.from({ length: 6 }, () => pool.connect()))
  clients.forEach((c) => c.release())
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  if (propertyIds.length > 0) {
    await pool.query(`DELETE FROM bookings WHERE property_id = ANY($1::bigint[])`, [propertyIds])
    await pool.query(`DELETE FROM property_availability_blocks WHERE property_id = ANY($1::int[])`, [propertyIds])
    await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [propertyIds])
  }
  if (userIds.length > 0) {
    await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [userIds])
  }
  await pool.end()
})

describe("POST /api/admin/properties/:id/availability-blocks with existing bookings", () => {
  it("rejects a block covering an active booking with 409 and creates no block", async () => {
    const propertyId = await createProperty()
    const bookingId = await insertBooking(propertyId, "2033-03-10", "2033-03-14", "confirmed")

    const res = await postBlock(propertyId, "2033-03-08", "2033-03-20")
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.message).toBe("Cannot block dates that have active bookings")
    expect(body.conflictingBookings).toEqual([
      { id: bookingId, checkIn: "2033-03-10", checkOut: "2033-03-14" },
    ])
    expect(await blockCount(propertyId)).toBe(0)
  })

  it("does not leak guest details in the 409 body", async () => {
    const propertyId = await createProperty()
    await insertBooking(propertyId, "2033-03-10", "2033-03-14", "pending")

    const res = await postBlock(propertyId, "2033-03-10", "2033-03-14")
    expect(res.status).toBe(409)
    const text = JSON.stringify(await res.json())
    expect(text).not.toMatch(/phone|email|name|user/i)
  })

  it("rejects a pending booking too (any non-cancelled status is active)", async () => {
    const propertyId = await createProperty()
    await insertBooking(propertyId, "2033-04-10", "2033-04-12", "pending")
    expect((await postBlock(propertyId, "2033-04-10", "2033-04-12")).status).toBe(409)
    expect(await blockCount(propertyId)).toBe(0)
  })

  it("rejects a partially overlapping block at either end", async () => {
    const propertyId = await createProperty()
    await insertBooking(propertyId, "2033-05-10", "2033-05-14", "confirmed")

    expect((await postBlock(propertyId, "2033-05-05", "2033-05-11")).status).toBe(409) // tail of block overlaps start
    expect((await postBlock(propertyId, "2033-05-13", "2033-05-20")).status).toBe(409) // head of block overlaps last night
    expect((await postBlock(propertyId, "2033-05-11", "2033-05-12")).status).toBe(409) // inside the stay
    expect(await blockCount(propertyId)).toBe(0)
  })

  it("allows adjacent ranges: block ending on check-in day or starting on check-out day", async () => {
    const propertyId = await createProperty()
    await insertBooking(propertyId, "2033-06-10", "2033-06-14", "confirmed")

    const before = await postBlock(propertyId, "2033-06-05", "2033-06-10")
    expect(before.status).toBe(201)
    const after = await postBlock(propertyId, "2033-06-14", "2033-06-20")
    expect(after.status).toBe(201)
    expect(await blockCount(propertyId)).toBe(2)
  })

  it("ignores cancelled bookings", async () => {
    const propertyId = await createProperty()
    await insertBooking(propertyId, "2033-07-10", "2033-07-14", "cancelled")

    const res = await postBlock(propertyId, "2033-07-08", "2033-07-20")
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ propertyId, startDate: "2033-07-08", endDate: "2033-07-20", reason: "test" })
    expect(await blockCount(propertyId)).toBe(1)
  })

  it("ignores active bookings on other properties", async () => {
    const propertyId = await createProperty()
    const otherId = await createProperty()
    await insertBooking(otherId, "2033-08-10", "2033-08-14", "confirmed")

    expect((await postBlock(propertyId, "2033-08-10", "2033-08-14")).status).toBe(201)
  })

  it("creates the block as before when there are no bookings", async () => {
    const propertyId = await createProperty()
    const res = await postBlock(propertyId, "2033-09-01", "2033-09-05")
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({
      propertyId,
      startDate: "2033-09-01",
      endDate: "2033-09-05",
      reason: "test",
      createdBy: adminId,
    })
    expect(typeof body.id).toBe("number")
    expect(await blockCount(propertyId)).toBe(1)
  })

  it("still returns 404 for an unknown property", async () => {
    expect((await postBlock(2147483000, "2033-09-01", "2033-09-05")).status).toBe(404)
  })
})

describe("concurrent booking and admin block for the same dates", () => {
  it.each(Array.from({ length: 10 }, (_, i) => i + 1))(
    "round %i: a booking and a block never both succeed",
    async () => {
      const propertyId = await createProperty()
      const guest = await createUser()

      const [bookingResult, blockRes] = await Promise.all([
        createBookingTransaction({
          userId: guest.id,
          propertyId,
          phone: guest.phone,
          checkIn: "2034-02-10",
          checkOut: "2034-02-13",
          guests: 1,
        }),
        postBlock(propertyId, "2034-02-11", "2034-02-15"),
      ])

      const bookingOk = bookingResult.status === "success"
      const blockOk = blockRes.status === 201
      expect(bookingOk && blockOk).toBe(false)
      expect(bookingOk || blockOk).toBe(true) // exactly one wins, never neither
      if (!bookingOk) expect(bookingResult.status).toBe("availability_blocked")
      if (!blockOk) expect(blockRes.status).toBe(409)

      const bookings = await pool.query(
        `SELECT COUNT(*)::int AS n FROM bookings WHERE property_id = $1 AND status != 'cancelled'`,
        [propertyId],
      )
      expect(bookings.rows[0].n + (await blockCount(propertyId))).toBe(1)
    },
  )
})
