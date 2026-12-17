import { pool } from "../src/db"
import { createBookingTransaction } from "../src/modules/bookings/booking.repository"

// Integration tests against a real local Postgres (see test/setup-env.ts).
// Each test creates its own users/properties and the suite deletes only those rows,
// so it is safe to run against a database that already holds other data.

const createdUserIds: number[] = []
const createdPropertyIds: number[] = []
let phoneCounter = 0
const runTag = Date.now().toString(36).slice(-6)

type TestUser = { id: number; phone: string }

async function createUser(): Promise<TestUser> {
  const phone = `t${runTag}${String(++phoneCounter).padStart(4, "0")}` // phone is UNIQUE, max 20 chars
  const res = await pool.query(
    `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    [`Test User ${phone}`, phone],
  )
  const id = Number(res.rows[0].id)
  createdUserIds.push(id)
  return { id, phone }
}

async function createProperty(capacity: number): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, $2)
     RETURNING id`,
    [`Test Camp ${runTag}`, capacity],
  )
  const id = Number(res.rows[0].id)
  createdPropertyIds.push(id)
  return id
}

function book(user: TestUser, propertyId: number, checkIn: string, checkOut: string) {
  return createBookingTransaction({
    userId: user.id,
    propertyId,
    phone: user.phone,
    checkIn,
    checkOut,
    guests: 1,
  })
}

async function countActiveBookings(propertyId: number): Promise<number> {
  const res = await pool.query(
    `SELECT COUNT(*)::int AS n FROM bookings WHERE property_id = $1 AND status != 'cancelled'`,
    [propertyId],
  )
  return res.rows[0].n
}

beforeAll(async () => {
  // Open the pool's connections up front so the 8 racing calls start together
  // instead of being staggered by connection setup.
  const clients = await Promise.all(Array.from({ length: 8 }, () => pool.connect()))
  clients.forEach((c) => c.release())
})

afterAll(async () => {
  if (createdPropertyIds.length > 0) {
    await pool.query(`DELETE FROM bookings WHERE property_id = ANY($1::bigint[])`, [createdPropertyIds])
    await pool.query(`DELETE FROM property_availability_blocks WHERE property_id = ANY($1::int[])`, [createdPropertyIds])
    await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [createdPropertyIds])
  }
  if (createdUserIds.length > 0) {
    await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [createdUserIds])
  }
  await pool.end()
})

describe("createBookingTransaction", () => {
  describe("concurrent bookings for the same dates (capacity 1)", () => {
    let users: TestUser[]

    beforeAll(async () => {
      users = []
      for (let i = 0; i < 8; i++) users.push(await createUser())
    })

    it.each(Array.from({ length: 10 }, (_, i) => i + 1))(
      "round %i: 8 different users race, exactly 1 succeeds and 7 get capacity_unavailable",
      async () => {
        const propertyId = await createProperty(1)

        const results = await Promise.all(
          users.map((u) => book(u, propertyId, "2030-06-10", "2030-06-12")),
        )

        const statuses = results.map((r) => r.status)
        expect(statuses.filter((s) => s === "success")).toHaveLength(1)
        expect(statuses.filter((s) => s === "capacity_unavailable")).toHaveLength(7)
        expect(await countActiveBookings(propertyId)).toBe(1)
      },
    )
  })

  it("allows check-in on another booking's check-out date", async () => {
    const propertyId = await createProperty(1)
    const [first, second, third] = [await createUser(), await createUser(), await createUser()]

    const a = await book(first, propertyId, "2031-03-10", "2031-03-12")
    expect(a.status).toBe("success")

    // Control: a stay that really overlaps A is rejected, so the next assertion is meaningful.
    const overlapping = await book(third, propertyId, "2031-03-11", "2031-03-13")
    expect(overlapping.status).toBe("capacity_unavailable")

    // Check-in on A's check-out date does not overlap.
    const b = await book(second, propertyId, "2031-03-12", "2031-03-14")
    expect(b.status).toBe("success")
  })

  it("charges price x guests x nights for a 10-night stay", async () => {
    const propertyId = await createProperty(5) // price_per_night = 1000
    const user = await createUser()

    const result = await createBookingTransaction({
      userId: user.id,
      propertyId,
      phone: user.phone,
      checkIn: "2031-05-01",
      checkOut: "2031-05-11",
      guests: 3,
    })

    expect(result.status).toBe("success")
    if (result.status !== "success") return
    expect(result.booking.totalAmount).toBe(1000 * 3 * 10)
  })

  it("rejects a checkOut that is not after checkIn instead of pricing it", async () => {
    const propertyId = await createProperty(1)
    const user = await createUser()
    await expect(book(user, propertyId, "2031-05-10", "2031-05-10")).rejects.toThrow()
    expect(await countActiveBookings(propertyId)).toBe(0)
  })

  it("returns availability_blocked when the stay overlaps a blocked range", async () => {
    const propertyId = await createProperty(1)
    const [admin, guest] = [await createUser(), await createUser()]

    await pool.query(
      `INSERT INTO property_availability_blocks (property_id, start_date, end_date, reason, created_by)
       VALUES ($1, '2031-04-10', '2031-04-15', 'test block', $2)`,
      [propertyId, admin.id],
    )

    const result = await book(guest, propertyId, "2031-04-14", "2031-04-17")
    expect(result.status).toBe("availability_blocked")
    expect(await countActiveBookings(propertyId)).toBe(0)
  })

  describe("duplicate submissions (same user, camp, dates, guests)", () => {
    it.each(Array.from({ length: 5 }, (_, i) => i + 1))(
      "round %i: 5 identical concurrent requests create exactly 1 booking, the rest are duplicate",
      async () => {
        const propertyId = await createProperty(10) // plenty of room: only the duplicate rule can reject
        const user = await createUser()

        const results = await Promise.all(
          Array.from({ length: 5 }, () => book(user, propertyId, "2032-02-10", "2032-02-12")),
        )

        const statuses = results.map((r) => r.status)
        expect(statuses.filter((s) => s === "success")).toHaveLength(1)
        expect(statuses.filter((s) => s === "duplicate")).toHaveLength(4)
        expect(await countActiveBookings(propertyId)).toBe(1)
      },
    )

    it("a sequential repeat of the same booking is a duplicate", async () => {
      const propertyId = await createProperty(10)
      const user = await createUser()

      expect((await book(user, propertyId, "2032-03-10", "2032-03-12")).status).toBe("success")
      expect((await book(user, propertyId, "2032-03-10", "2032-03-12")).status).toBe("duplicate")
      expect(await countActiveBookings(propertyId)).toBe(1)
    })

    it("a different stay by the same user is not a duplicate", async () => {
      const propertyId = await createProperty(10)
      const user = await createUser()

      const results = await Promise.all([
        book(user, propertyId, "2032-04-10", "2032-04-12"),
        book(user, propertyId, "2032-04-20", "2032-04-22"),
        book(user, propertyId, "2032-04-10", "2032-04-13"),
      ])

      expect(results.map((r) => r.status)).toEqual(["success", "success", "success"])
      expect(await countActiveBookings(propertyId)).toBe(3)
    })

    it("the same stay by a different user is not a duplicate", async () => {
      const propertyId = await createProperty(10)
      const [a, b] = [await createUser(), await createUser()]

      const results = await Promise.all([
        book(a, propertyId, "2032-05-10", "2032-05-12"),
        book(b, propertyId, "2032-05-10", "2032-05-12"),
      ])

      expect(results.map((r) => r.status)).toEqual(["success", "success"])
    })

    it("a cancelled booking does not make a new identical request a duplicate", async () => {
      const propertyId = await createProperty(10)
      const user = await createUser()

      const first = await book(user, propertyId, "2032-06-10", "2032-06-12")
      expect(first.status).toBe("success")
      if (first.status !== "success") return
      await pool.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [first.booking.id])

      expect((await book(user, propertyId, "2032-06-10", "2032-06-12")).status).toBe("success")
    })
  })
})
