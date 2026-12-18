// Properties are priced per person or per room. The server calculates the total with one
// shared function (src/modules/properties/pricing.ts); guests are checked against capacity in both modes.
// Runs against the local test Postgres (see test/setup-env.ts). All prices are sample prices.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { createBookingTransaction } from "../src/modules/bookings/booking.repository"
import { calculateStayTotal } from "../src/modules/properties/pricing"

const PRICE = 1000
const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
let adminId: number
let adminCookie: string
let phoneCounter = 0
const createdUserIds: number[] = []
const createdPropertyIds: number[] = []

async function createUser(role?: string): Promise<{ id: number; phone: string }> {
  const phone = `pb${runTag}${String(++phoneCounter).padStart(4, "0")}`
  const res = await pool.query(
    role
      ? `INSERT INTO users (name, phone, role) VALUES ($1, $2, $3) RETURNING id`
      : `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    role ? [`Price Basis ${phone}`, phone, role] : [`Price Basis ${phone}`, phone],
  )
  const id = Number(res.rows[0].id)
  createdUserIds.push(id)
  return { id, phone }
}

// Inserts directly so each test controls capacity and basis.
async function insertProperty(priceBasis: string, capacity = 10): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, price_basis, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, $3, $4) RETURNING id`,
    [`Price Basis Camp ${runTag}`, PRICE, priceBasis, capacity],
  )
  const id = Number(res.rows[0].id)
  createdPropertyIds.push(id)
  return id
}

async function book(propertyId: number, checkIn: string, checkOut: string, guests: number) {
  const user = await createUser()
  return createBookingTransaction({ userId: user.id, propertyId, phone: user.phone, checkIn, checkOut, guests })
}

function admin(method: string, path: string, body?: Record<string, unknown>) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: body ? JSON.stringify(body) : undefined,
  })
}

const newProperty = (extra: Record<string, unknown> = {}) => ({
  name: `Price Basis Admin ${runTag}`,
  propertyType: "camp",
  location: "Test Location",
  pricePerNight: PRICE,
  capacity: 10,
  ...extra,
})

async function createViaAdmin(extra: Record<string, unknown> = {}) {
  const res = await admin("POST", "/api/admin/properties", newProperty(extra))
  const body = await res.json()
  if (res.status === 201) createdPropertyIds.push(Number(body.property.id))
  return { res, body }
}

beforeAll(async () => {
  adminId = (await createUser("admin")).id
  adminCookie = `auth_token=${signAuthToken(adminId, "admin")}`

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  if (createdPropertyIds.length > 0) {
    await pool.query(`DELETE FROM bookings WHERE property_id = ANY($1::bigint[])`, [createdPropertyIds])
    await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [createdPropertyIds])
  }
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [createdUserIds])
  await pool.end()
})

describe("calculateStayTotal", () => {
  it("per_person is price x guests x nights", () => {
    expect(calculateStayTotal("per_person", 1000, 3, 2)).toBe(6000)
  })

  it("per_room is price x nights, whatever the number of guests", () => {
    expect(calculateStayTotal("per_room", 1000, 1, 2)).toBe(2000)
    expect(calculateStayTotal("per_room", 1000, 3, 2)).toBe(2000)
    expect(calculateStayTotal("per_room", 1000, 10, 2)).toBe(2000)
  })
})

describe("booking total by price basis", () => {
  it("per_person: charges price x guests x nights", async () => {
    const propertyId = await insertProperty("per_person")
    const result = await book(propertyId, "2034-01-01", "2034-01-03", 3) // 2 nights
    expect(result.status).toBe("success")
    if (result.status === "success") expect(result.booking.totalAmount).toBe(PRICE * 3 * 2)
  })

  it("per_room: charges price x nights, not multiplied by guests", async () => {
    const propertyId = await insertProperty("per_room")
    const result = await book(propertyId, "2034-01-01", "2034-01-03", 3)
    expect(result.status).toBe("success")
    if (result.status === "success") expect(result.booking.totalAmount).toBe(PRICE * 2)
  })

  it("per_room: 1 guest and 5 guests pay the same total", async () => {
    const propertyId = await insertProperty("per_room")
    const one = await book(propertyId, "2034-02-01", "2034-02-05", 1)
    const five = await book(propertyId, "2034-02-01", "2034-02-05", 5)
    expect(one.status).toBe("success")
    expect(five.status).toBe("success")
    if (one.status === "success" && five.status === "success") {
      expect(one.booking.totalAmount).toBe(PRICE * 4)
      expect(five.booking.totalAmount).toBe(PRICE * 4)
    }
  })
})

describe("capacity is checked in both modes", () => {
  it.each(["per_person", "per_room"])("%s: a single booking over capacity is refused", async (basis) => {
    const propertyId = await insertProperty(basis, 4)
    expect((await book(propertyId, "2034-03-01", "2034-03-03", 5)).status).toBe("capacity_unavailable")
    expect((await book(propertyId, "2034-03-01", "2034-03-03", 4)).status).toBe("success")
  })

  it("per_room: guests still fill capacity even though they do not change the price", async () => {
    const propertyId = await insertProperty("per_room", 10)
    expect((await book(propertyId, "2034-04-01", "2034-04-03", 6)).status).toBe("success")
    expect((await book(propertyId, "2034-04-01", "2034-04-03", 5)).status).toBe("capacity_unavailable")
    expect((await book(propertyId, "2034-04-01", "2034-04-03", 4)).status).toBe("success")
  })
})

describe("admin pricing basis", () => {
  it("defaults to per_person when the admin does not choose one", async () => {
    const { res, body } = await createViaAdmin()
    expect(res.status).toBe(201)
    expect(body.property.priceBasis).toBe("per_person")
  })

  it("can be created as per_room and is exposed on the public camp endpoints", async () => {
    const { res, body } = await createViaAdmin({ priceBasis: "per_room" })
    expect(res.status).toBe(201)
    expect(body.property.priceBasis).toBe("per_room")

    const camp = await (await fetch(`${baseUrl}/api/camps/${body.property.id}`)).json()
    expect(camp).toMatchObject({ price: PRICE, priceBasis: "per_room" })
    const list = await (await fetch(`${baseUrl}/api/camps`)).json()
    expect(list.find((c: { id: number }) => c.id === body.property.id)).toMatchObject({ priceBasis: "per_room" })
  })

  it("rejects an unknown basis on create and edit", async () => {
    expect((await createViaAdmin({ priceBasis: "per_hour" })).res.status).toBe(400)

    const { body } = await createViaAdmin()
    const res = await admin("PATCH", `/api/admin/properties/${body.property.id}`, { priceBasis: "per_hour" })
    expect(res.status).toBe(400)
    const row = await pool.query(`SELECT price_basis FROM properties WHERE id = $1`, [body.property.id])
    expect(row.rows[0].price_basis).toBe("per_person")
  })

  it("the database refuses a basis other than per_person or per_room", async () => {
    await expect(insertProperty("per_hour")).rejects.toMatchObject({ code: "23514" })
  })

  it("a property switched between modes is priced by its current mode; old bookings keep their total", async () => {
    const { body } = await createViaAdmin({ capacity: 10 })
    const id = Number(body.property.id)

    // per_person: 3 guests x 2 nights
    const before = await book(id, "2034-05-01", "2034-05-03", 3)
    expect(before.status).toBe("success")
    if (before.status === "success") expect(before.booking.totalAmount).toBe(PRICE * 3 * 2)

    // admin switches to per_room
    const toRoom = await admin("PATCH", `/api/admin/properties/${id}`, { priceBasis: "per_room" })
    expect(toRoom.status).toBe(200)
    expect((await toRoom.json()).property.priceBasis).toBe("per_room")

    const afterRoom = await book(id, "2034-05-10", "2034-05-12", 3)
    expect(afterRoom.status).toBe("success")
    if (afterRoom.status === "success") expect(afterRoom.booking.totalAmount).toBe(PRICE * 2)

    // and back to per_person
    expect((await admin("PATCH", `/api/admin/properties/${id}`, { priceBasis: "per_person" })).status).toBe(200)
    const afterPerson = await book(id, "2034-05-20", "2034-05-22", 3)
    expect(afterPerson.status).toBe("success")
    if (afterPerson.status === "success") expect(afterPerson.booking.totalAmount).toBe(PRICE * 3 * 2)

    // the first booking was not repriced by either switch
    const totals = await pool.query(
      `SELECT total_amount::float AS t FROM bookings WHERE property_id = $1 AND check_in = '2034-05-01'`,
      [id],
    )
    expect(totals.rows[0].t).toBe(PRICE * 3 * 2)
  })
})
