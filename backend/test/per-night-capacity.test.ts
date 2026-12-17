import { pool } from "../src/db"
import { createBookingTransaction } from "../src/modules/bookings/booking.repository"
import { checkPropertyAvailability } from "../src/modules/availability/availability.repository"

// Capacity is a per-night limit, not a total across the stay.
// Integration tests against the local test database (see test/setup-env.ts).

const createdUserIds: number[] = []
const createdPropertyIds: number[] = []
let phoneCounter = 0
const runTag = Date.now().toString(36).slice(-6)

type TestUser = { id: number; phone: string }

async function createUser(): Promise<TestUser> {
  const phone = `n${runTag}${String(++phoneCounter).padStart(4, "0")}`
  const res = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [
    `Night Test ${phone}`,
    phone,
  ])
  const id = Number(res.rows[0].id)
  createdUserIds.push(id)
  return { id, phone }
}

async function createProperty(capacity: number): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, $2)
     RETURNING id`,
    [`Night Camp ${runTag}`, capacity],
  )
  const id = Number(res.rows[0].id)
  createdPropertyIds.push(id)
  return id
}

async function book(propertyId: number, checkIn: string, checkOut: string, guests: number) {
  const user = await createUser()
  return createBookingTransaction({
    userId: user.id,
    propertyId,
    phone: user.phone,
    checkIn,
    checkOut,
    guests,
  })
}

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

describe("per-night capacity", () => {
  it("accepts a stay whose bookings are on different nights even if the sum exceeds capacity", async () => {
    const propertyId = await createProperty(10)

    // A: nights Jul 1-2 (6 guests). B: nights Jul 3-4 (6 guests). Busiest night = 6.
    expect((await book(propertyId, "2032-07-01", "2032-07-03", 6)).status).toBe("success")
    expect((await book(propertyId, "2032-07-03", "2032-07-05", 6)).status).toBe("success")

    // Summed over the stay it would be 6 + 6 + 4 = 16 > 10, but every night has 6 + 4 = 10.
    const availability = await checkPropertyAvailability(propertyId, "2032-07-01", "2032-07-05")
    expect(availability).toMatchObject({ capacity: 10, bookedGuests: 6, availableCapacity: 4, available: true })

    const spanning = await book(propertyId, "2032-07-01", "2032-07-05", 4)
    expect(spanning.status).toBe("success")

    // Now every night is full: availability agrees and a further guest is rejected.
    const full = await checkPropertyAvailability(propertyId, "2032-07-01", "2032-07-05")
    expect(full).toMatchObject({ bookedGuests: 10, availableCapacity: 0, available: false })
    expect((await book(propertyId, "2032-07-02", "2032-07-03", 1)).status).toBe("capacity_unavailable")
  })

  it("rejects a stay when any single night would exceed capacity", async () => {
    const propertyId = await createProperty(10)

    expect((await book(propertyId, "2032-08-01", "2032-08-02", 3)).status).toBe("success")
    expect((await book(propertyId, "2032-08-02", "2032-08-04", 8)).status).toBe("success") // nights Aug 2-3

    // Aug 1 has 3, Aug 2 has 8: a 3-guest stay over Aug 1-3 overflows on Aug 2 (8 + 3 = 11).
    const overflow = await book(propertyId, "2032-08-01", "2032-08-04", 3)
    expect(overflow.status).toBe("capacity_unavailable")

    const availability = await checkPropertyAvailability(propertyId, "2032-08-01", "2032-08-04")
    expect(availability).toMatchObject({ bookedGuests: 8, availableCapacity: 2, available: true })

    // 2 guests fit on the busiest night; the booking check agrees with availability.
    expect((await book(propertyId, "2032-08-01", "2032-08-04", 2)).status).toBe("success")
  })

  it("does not count a booking that ends on the check-in date, or cancelled bookings", async () => {
    const propertyId = await createProperty(5)

    const first = await book(propertyId, "2032-09-01", "2032-09-03", 5)
    expect(first.status).toBe("success")
    // Checking in on the other booking's check-out day shares no night with it.
    expect((await book(propertyId, "2032-09-03", "2032-09-04", 5)).status).toBe("success")

    if (first.status !== "success") throw new Error("unreachable")
    await pool.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [first.booking.id])

    const availability = await checkPropertyAvailability(propertyId, "2032-09-01", "2032-09-03")
    expect(availability).toMatchObject({ bookedGuests: 0, availableCapacity: 5, available: true })
  })
})
