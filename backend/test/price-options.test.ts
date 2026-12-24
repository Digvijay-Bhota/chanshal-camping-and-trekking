// Price options per property, and capacity counted in bed units (migration 011).
// The pricing rules are in src/modules/properties/pricing.ts. Runs against the local test
// Postgres (see test/setup-env.ts). All prices are sample prices.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { createBookingTransaction } from "../src/modules/bookings/booking.repository"
import { getPeakNightlyGuests } from "../src/modules/availability/occupancy"
import {
  checkPropertyAvailability,
  getAdminPropertyAvailability,
} from "../src/modules/availability/availability.repository"
import {
  PRICE_OPTION_MESSAGES,
  quoteOptionStay,
  validatePriceOptionFields,
} from "../src/modules/properties/pricing"

const LEGACY_PRICE = 1000
const PERSON_PRICE = 1500
const TENT_PRICE = 4000
const runTag = Date.now().toString(36).slice(-6)
// Booking phones must be digits; the leading 00 keeps them obviously fake, the next digit is per file.
const phoneTag = String(Date.now()).slice(-8)

let server: Server
let baseUrl: string
let adminCookie: string
let guestCookie: string
let guest: { id: number; phone: string }
let phoneCounter = 0
const createdUserIds: number[] = []
const createdPropertyIds: number[] = []

async function createUser(role?: string): Promise<{ id: number; phone: string }> {
  const phone = `004${phoneTag}${String(++phoneCounter).padStart(4, "0")}`
  const res = await pool.query(
    role
      ? `INSERT INTO users (name, phone, role) VALUES ($1, $2, $3) RETURNING id`
      : `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    role ? [`Price Option ${phone}`, phone, role] : [`Price Option ${phone}`, phone],
  )
  const id = Number(res.rows[0].id)
  createdUserIds.push(id)
  return { id, phone }
}

async function insertProperty(capacity = 10, priceBasis = "per_person"): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, price_basis, capacity)
     VALUES ($1, 'camp', 'Test Location', $2, $3, $4) RETURNING id`,
    [`Price Option Camp ${runTag}`, LEGACY_PRICE, priceBasis, capacity],
  )
  const id = Number(res.rows[0].id)
  createdPropertyIds.push(id)
  return id
}

type OptionSeed = {
  label?: string
  basis: "per_person" | "per_unit"
  price: number
  unitLabel?: string | null
  maxGuestsPerUnit?: number | null
  isActive?: boolean
  sortOrder?: number
}

async function insertOption(propertyId: number, o: OptionSeed): Promise<number> {
  const res = await pool.query(
    `INSERT INTO property_price_options
       (property_id, label, basis, price, unit_label, max_guests_per_unit, is_active, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      propertyId,
      o.label ?? `${o.basis} option`,
      o.basis,
      o.price,
      o.unitLabel ?? null,
      o.maxGuestsPerUnit ?? null,
      o.isActive ?? true,
      o.sortOrder ?? 0,
    ],
  )
  return Number(res.rows[0].id)
}

/** A property with a per-person option and a 4-person tent option. */
async function optionProperty(capacity = 10) {
  const propertyId = await insertProperty(capacity)
  const personId = await insertOption(propertyId, { basis: "per_person", price: PERSON_PRICE, label: "Shared" })
  const tentId = await insertOption(propertyId, {
    basis: "per_unit",
    price: TENT_PRICE,
    unitLabel: "tent",
    maxGuestsPerUnit: 4,
    label: "4-person tent",
  })
  return { propertyId, personId, tentId }
}

async function book(
  propertyId: number,
  checkIn: string,
  checkOut: string,
  guests: number,
  extra: { priceOptionId?: number | null; quantity?: number | null; userId?: number } = {},
) {
  const user = extra.userId ? { id: extra.userId, phone: "" } : await createUser()
  return createBookingTransaction({
    userId: user.id,
    propertyId,
    phone: user.phone,
    checkIn,
    checkOut,
    guests,
    priceOptionId: extra.priceOptionId,
    quantity: extra.quantity,
  })
}

async function bookingRow(id: number) {
  const res = await pool.query(
    `SELECT total_amount::float AS total, guests, price_option_id, quantity, capacity_units
     FROM bookings WHERE id = $1`,
    [id],
  )
  return res.rows[0]
}

function request(method: string, path: string, cookie: string | null, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function postBooking(body: Record<string, unknown>) {
  return request("POST", "/api/bookings", guestCookie, {
    name: "Price Option Guest",
    phone: guest.phone,
    ...body,
  })
}

beforeAll(async () => {
  const admin = await createUser("admin")
  adminCookie = `auth_token=${signAuthToken(admin.id, "admin")}`
  guest = await createUser()
  guestCookie = `auth_token=${signAuthToken(guest.id, "user")}`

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
    await pool.query(`DELETE FROM property_availability_blocks WHERE property_id = ANY($1::int[])`, [createdPropertyIds])
    // property_price_options rows go with their property (ON DELETE CASCADE).
    await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [createdPropertyIds])
  }
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [createdUserIds])
  await pool.end()
})

/* ---------------------------------------------------------------------------------------- */

describe("quoteOptionStay (pricing rules)", () => {
  const person = { basis: "per_person" as const, price: 1500, unitLabel: null, maxGuestsPerUnit: null }
  const tent = { basis: "per_unit" as const, price: 4000, unitLabel: "tent" as const, maxGuestsPerUnit: 4 }

  it("per_person: price x guests x nights, capacity = guests, quantity absent or 1", () => {
    expect(quoteOptionStay(person, 3, undefined, 2)).toEqual({ ok: true, totalAmount: 9000, quantity: null, capacityUnits: 3 })
    expect(quoteOptionStay(person, 3, 1, 2)).toEqual({ ok: true, totalAmount: 9000, quantity: null, capacityUnits: 3 })
    expect(quoteOptionStay(person, 3, 2, 2)).toEqual({ ok: false, error: PRICE_OPTION_MESSAGES.quantityPerPerson })
  })

  it("per_unit: price x quantity x nights, capacity = quantity x size whatever the guests", () => {
    expect(quoteOptionStay(tent, 1, 1, 2)).toEqual({ ok: true, totalAmount: 8000, quantity: 1, capacityUnits: 4 })
    expect(quoteOptionStay(tent, 4, 1, 2)).toEqual({ ok: true, totalAmount: 8000, quantity: 1, capacityUnits: 4 })
    expect(quoteOptionStay(tent, 5, 2, 3)).toEqual({ ok: true, totalAmount: 24000, quantity: 2, capacityUnits: 8 })
  })

  it("per_unit: guests over quantity x size, a missing or bad quantity, or no guests are refused", () => {
    expect(quoteOptionStay(tent, 5, 1, 1)).toMatchObject({ ok: false })
    expect(quoteOptionStay(tent, 9, 2, 1)).toMatchObject({ ok: false })
    expect(quoteOptionStay(tent, 2, undefined, 1)).toEqual({ ok: false, error: PRICE_OPTION_MESSAGES.invalidQuantity })
    expect(quoteOptionStay(tent, 2, 0, 1)).toEqual({ ok: false, error: PRICE_OPTION_MESSAGES.invalidQuantity })
    expect(quoteOptionStay(tent, 2, 1.5, 1)).toEqual({ ok: false, error: PRICE_OPTION_MESSAGES.invalidQuantity })
    expect(quoteOptionStay(tent, 0, 1, 1)).toMatchObject({ ok: false })
  })

  it("rounds to paise", () => {
    expect(quoteOptionStay({ ...person, price: 0.1 }, 3, undefined, 1)).toMatchObject({ totalAmount: 0.3 })
  })
})

describe("booking with price options", () => {
  it("per_person option: charged price x guests x nights and holds guests capacity", async () => {
    const { propertyId, personId } = await optionProperty()
    const result = await book(propertyId, "2035-01-01", "2035-01-03", 3, { priceOptionId: personId })
    expect(result.status).toBe("success")
    if (result.status !== "success") return
    expect(result.booking).toMatchObject({ totalAmount: PERSON_PRICE * 3 * 2, priceOptionId: personId, quantity: null, capacityUnits: 3 })
    expect(await bookingRow(result.booking.id)).toEqual({
      total: PERSON_PRICE * 3 * 2, guests: 3, price_option_id: personId, quantity: null, capacity_units: 3,
    })
  })

  it("per_unit option: charged price x quantity x nights and holds quantity x size", async () => {
    const { propertyId, tentId } = await optionProperty()
    const result = await book(propertyId, "2035-01-01", "2035-01-04", 5, { priceOptionId: tentId, quantity: 2 })
    expect(result.status).toBe("success")
    if (result.status !== "success") return
    expect(await bookingRow(result.booking.id)).toEqual({
      total: TENT_PRICE * 2 * 3, guests: 5, price_option_id: tentId, quantity: 2, capacity_units: 8,
    })
  })

  it("per_unit: more guests than the units hold, or no quantity, is refused", async () => {
    const { propertyId, tentId, personId } = await optionProperty()
    expect(await book(propertyId, "2035-01-01", "2035-01-02", 5, { priceOptionId: tentId, quantity: 1 })).toMatchObject({ status: "price_option_rejected" })
    expect(await book(propertyId, "2035-01-01", "2035-01-02", 2, { priceOptionId: tentId })).toEqual({
      status: "price_option_rejected", error: PRICE_OPTION_MESSAGES.invalidQuantity,
    })
    expect(await book(propertyId, "2035-01-01", "2035-01-02", 2, { priceOptionId: personId, quantity: 2 })).toEqual({
      status: "price_option_rejected", error: PRICE_OPTION_MESSAGES.quantityPerPerson,
    })
    const count = await pool.query(`SELECT COUNT(*)::int AS n FROM bookings WHERE property_id = $1`, [propertyId])
    expect(count.rows[0].n).toBe(0)
  })

  it("a property with active options requires one", async () => {
    const { propertyId } = await optionProperty()
    expect(await book(propertyId, "2035-02-01", "2035-02-02", 2)).toEqual({ status: "price_option_required" })
  })

  it("an inactive option, another property's option or an option on a legacy property is refused", async () => {
    const { propertyId, personId } = await optionProperty()
    const inactiveId = await insertOption(propertyId, { basis: "per_person", price: 999, isActive: false })
    const other = await optionProperty()
    const legacyId = await insertProperty()

    expect(await book(propertyId, "2035-02-01", "2035-02-02", 2, { priceOptionId: inactiveId })).toEqual({ status: "price_option_unavailable" })
    expect(await book(propertyId, "2035-02-01", "2035-02-02", 2, { priceOptionId: other.personId })).toEqual({ status: "price_option_unavailable" })
    expect(await book(legacyId, "2035-02-01", "2035-02-02", 2, { priceOptionId: personId })).toEqual({ status: "price_option_unavailable" })
    expect(await book(propertyId, "2035-02-01", "2035-02-02", 2, { priceOptionId: 2147483000 })).toEqual({ status: "price_option_unavailable" })
  })

  it("a property whose options are all inactive is priced by its single price again", async () => {
    const propertyId = await insertProperty()
    await insertOption(propertyId, { basis: "per_person", price: 999, isActive: false })
    const result = await book(propertyId, "2035-02-01", "2035-02-03", 2)
    expect(result.status).toBe("success")
    if (result.status === "success") expect(await bookingRow(result.booking.id)).toMatchObject({ total: LEGACY_PRICE * 2 * 2, price_option_id: null })
  })

  it("blackouts still apply to option bookings", async () => {
    const { propertyId, tentId } = await optionProperty()
    const admin = createdUserIds[0]
    await pool.query(
      `INSERT INTO property_availability_blocks (property_id, start_date, end_date, reason, created_by)
       VALUES ($1, '2035-03-02', '2035-03-03', 'Closed', $2)`,
      [propertyId, admin],
    )
    expect(await book(propertyId, "2035-03-01", "2035-03-04", 2, { priceOptionId: tentId, quantity: 1 })).toEqual({ status: "availability_blocked" })
  })

  it("the duplicate check also compares price option and quantity", async () => {
    const { propertyId, tentId, personId } = await optionProperty(40)
    const user = await createUser()
    const first = await book(propertyId, "2035-04-01", "2035-04-02", 4, { priceOptionId: tentId, quantity: 1, userId: user.id })
    expect(first.status).toBe("success")
    // Same everything: duplicate.
    expect(await book(propertyId, "2035-04-01", "2035-04-02", 4, { priceOptionId: tentId, quantity: 1, userId: user.id })).toEqual({ status: "duplicate" })
    // Same dates and guests but two tents: a different booking.
    expect((await book(propertyId, "2035-04-01", "2035-04-02", 4, { priceOptionId: tentId, quantity: 2, userId: user.id })).status).toBe("success")
    // Same dates and guests, different option: a different booking.
    expect((await book(propertyId, "2035-04-01", "2035-04-02", 4, { priceOptionId: personId, userId: user.id })).status).toBe("success")
  })
})

describe("capacity in bed units", () => {
  it("a 4-person tent booked by 1 guest blocks 4 capacity", async () => {
    const { propertyId, tentId, personId } = await optionProperty(6)
    const tent = await book(propertyId, "2035-05-01", "2035-05-03", 1, { priceOptionId: tentId, quantity: 1 })
    expect(tent.status).toBe("success")

    expect(await checkPropertyAvailability(propertyId, "2035-05-01", "2035-05-03")).toMatchObject({
      capacity: 6, bookedGuests: 4, availableCapacity: 2, available: true,
    })
    const daily = await getAdminPropertyAvailability(propertyId, "2035-05-01", "2035-05-02")
    expect(daily?.days.map((d) => d.bookedGuests)).toEqual([4, 4])

    // 2 beds left: 3 guests do not fit, 2 do; then a second tent does not fit either.
    expect((await book(propertyId, "2035-05-01", "2035-05-03", 3, { priceOptionId: personId })).status).toBe("capacity_unavailable")
    expect((await book(propertyId, "2035-05-01", "2035-05-03", 2, { priceOptionId: personId })).status).toBe("success")
    expect((await book(propertyId, "2035-05-02", "2035-05-03", 1, { priceOptionId: tentId, quantity: 1 })).status).toBe("capacity_unavailable")
  })

  it("the capacity query counts COALESCE(capacity_units, guests): old NULL rows count their guests", async () => {
    const propertyId = await insertProperty(20)
    const user = await createUser()
    await pool.query(
      `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, capacity_units)
       VALUES ($1, $2, '2035-06-01', '2035-06-03', 3, 0, 'pending', NULL),
              ($1, $2, '2035-06-01', '2035-06-03', 1, 0, 'pending', 4),
              ($1, $2, '2035-06-01', '2035-06-03', 9, 0, 'cancelled', 12)`,
      [user.id, propertyId],
    )
    expect(await getPeakNightlyGuests(pool, propertyId, "2035-06-01", "2035-06-03")).toBe(3 + 4)
    const daily = await getAdminPropertyAvailability(propertyId, "2035-06-01", "2035-06-01")
    expect(daily?.days[0].bookedGuests).toBe(7)
  })
})

describe("legacy property (no price options) is unchanged", () => {
  it.each([
    ["per_person", LEGACY_PRICE * 3 * 2],
    ["per_room", LEGACY_PRICE * 2],
  ])("%s: same total as before and the new columns stay NULL", async (basis, expected) => {
    const propertyId = await insertProperty(10, basis)
    const result = await book(propertyId, "2035-07-01", "2035-07-03", 3, { quantity: 5 })
    expect(result.status).toBe("success")
    if (result.status !== "success") return
    expect(await bookingRow(result.booking.id)).toEqual({
      total: expected, guests: 3, price_option_id: null, quantity: null, capacity_units: null,
    })
    expect(await getPeakNightlyGuests(pool, propertyId, "2035-07-01", "2035-07-03")).toBe(3)
  })
})

describe("POST /api/bookings with price options", () => {
  // bookingLimiter allows 10 POSTs a minute; this block sends 7.
  let propertyId: number
  let personId: number
  let tentId: number
  let legacyId: number

  beforeAll(async () => {
    ;({ propertyId, personId, tentId } = await optionProperty(30))
    legacyId = await insertProperty(10)
  })

  it("ignores any total sent by the client", async () => {
    const res = await postBooking({
      campId: propertyId, checkIn: "2035-08-01", days: 2, people: 3, priceOptionId: tentId, quantity: 1,
      total: 1, totalAmount: 1, price: 1, amount: 1,
    })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.booking).toMatchObject({ total: TENT_PRICE * 1 * 2, priceOptionId: tentId, quantity: 1, people: 3 })
    expect(await bookingRow(body.booking.id)).toMatchObject({ total: TENT_PRICE * 2, capacity_units: 4 })
  })

  it("per_person option through the route", async () => {
    const res = await postBooking({ campId: propertyId, checkIn: "2035-08-05", days: 1, people: 2, priceOptionId: String(personId) })
    expect(res.status).toBe(201)
    expect((await res.json()).booking).toMatchObject({ total: PERSON_PRICE * 2, priceOptionId: personId, quantity: null })
  })

  it("answers 400 with a fixed message when the option is missing, foreign or the quantity is bad", async () => {
    const missing = await postBooking({ campId: propertyId, checkIn: "2035-08-10", days: 1, people: 2 })
    expect(missing.status).toBe(400)
    expect((await missing.json()).message).toBe(PRICE_OPTION_MESSAGES.required)

    const foreign = await postBooking({ campId: legacyId, checkIn: "2035-08-10", days: 1, people: 2, priceOptionId: tentId, quantity: 1 })
    expect(foreign.status).toBe(400)
    expect((await foreign.json()).message).toBe(PRICE_OPTION_MESSAGES.unavailable)

    const badQuantity = await postBooking({ campId: propertyId, checkIn: "2035-08-10", days: 1, people: 2, priceOptionId: tentId, quantity: 0 })
    expect(badQuantity.status).toBe(400)
    expect((await badQuantity.json()).message).toBe(PRICE_OPTION_MESSAGES.invalidQuantity)

    const tooMany = await postBooking({ campId: propertyId, checkIn: "2035-08-10", days: 1, people: 5, priceOptionId: tentId, quantity: 1 })
    expect(tooMany.status).toBe(400)
    expect((await tooMany.json()).message).toMatch(/Too many guests/)
  })

  it("legacy property through the route: unchanged total", async () => {
    const res = await postBooking({ campId: legacyId, checkIn: "2035-08-15", days: 2, people: 3, total: 1 })
    expect(res.status).toBe(201)
    expect((await res.json()).booking).toMatchObject({ total: LEGACY_PRICE * 3 * 2, priceOptionId: null, quantity: null })
  })
})

describe("public camps API", () => {
  it("returns active options ordered by sort_order then id, plus timings", async () => {
    const propertyId = await insertProperty()
    await pool.query(`UPDATE properties SET timings = 'Check-in 1 PM, check-out 11 AM' WHERE id = $1`, [propertyId])
    const b = await insertOption(propertyId, { basis: "per_person", price: 1200, label: "B", sortOrder: 1 })
    const a = await insertOption(propertyId, { basis: "per_unit", price: 3000, label: "A", sortOrder: 0, unitLabel: "room", maxGuestsPerUnit: 2 })
    const c = await insertOption(propertyId, { basis: "per_person", price: 1100, label: "C", sortOrder: 1 })
    await insertOption(propertyId, { basis: "per_person", price: 1, label: "Hidden", isActive: false })
    const legacyId = await insertProperty()

    const expected = [
      { id: a, label: "A", description: null, basis: "per_unit", unitLabel: "room", price: 3000, maxGuestsPerUnit: 2 },
      { id: b, label: "B", description: null, basis: "per_person", unitLabel: null, price: 1200, maxGuestsPerUnit: null },
      { id: c, label: "C", description: null, basis: "per_person", unitLabel: null, price: 1100, maxGuestsPerUnit: null },
    ]

    const one = await (await fetch(`${baseUrl}/api/camps/${propertyId}`)).json()
    expect(one.priceOptions).toEqual(expected)
    expect(one.timings).toBe("Check-in 1 PM, check-out 11 AM")

    const list = await (await fetch(`${baseUrl}/api/camps`)).json()
    const fromList = list.find((camp: { id: number }) => camp.id === propertyId)
    expect(fromList.priceOptions).toEqual(expected)
    expect(fromList.timings).toBe("Check-in 1 PM, check-out 11 AM")
    expect(list.find((camp: { id: number }) => camp.id === legacyId)).toMatchObject({ priceOptions: [], timings: null })
  })
})

describe("admin price option endpoints", () => {
  const tentBody = { label: "Family tent", basis: "per_unit", unitLabel: "tent", price: 4500, maxGuestsPerUnit: 4 }

  it("require an admin: 401 without a session, 403 for a guest", async () => {
    const propertyId = await insertProperty()
    const path = `/api/admin/properties/${propertyId}/price-options`
    expect((await request("GET", path, null)).status).toBe(401)
    expect((await request("GET", path, guestCookie)).status).toBe(403)
    expect((await request("POST", path, guestCookie, tentBody)).status).toBe(403)
    expect((await request("PATCH", `${path}/1`, guestCookie, { price: 1 })).status).toBe(403)
    expect((await request("PATCH", `${path}/1/status`, guestCookie, { isActive: false })).status).toBe(403)
    expect((await request("DELETE", `${path}/1`, guestCookie)).status).toBe(403)
  })

  it("create, list, update and deactivate", async () => {
    const propertyId = await insertProperty()
    const path = `/api/admin/properties/${propertyId}/price-options`

    const created = await request("POST", path, adminCookie, { ...tentBody, description: "  Sleeps four  ", sortOrder: 2 })
    expect(created.status).toBe(201)
    const option = (await created.json()).priceOption
    expect(option).toMatchObject({ ...tentBody, description: "Sleeps four", sortOrder: 2, isActive: true, hasBookings: false, propertyId })

    const updated = await request("PATCH", `${path}/${option.id}`, adminCookie, { price: 4999.5, label: "Big tent" })
    expect(updated.status).toBe(200)
    expect((await updated.json()).priceOption).toMatchObject({ price: 4999.5, label: "Big tent", unitLabel: "tent", maxGuestsPerUnit: 4 })

    // Switching to per_person drops the unit fields.
    const switched = await request("PATCH", `${path}/${option.id}`, adminCookie, { basis: "per_person" })
    expect((await switched.json()).priceOption).toMatchObject({ basis: "per_person", unitLabel: null, maxGuestsPerUnit: null })

    const off = await request("PATCH", `${path}/${option.id}/status`, adminCookie, { isActive: false })
    expect(off.status).toBe(200)
    expect((await off.json()).priceOption.isActive).toBe(false)

    const listed = await (await request("GET", path, adminCookie)).json()
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({ id: option.id, isActive: false })
    // Inactive: not shown publicly.
    expect((await (await fetch(`${baseUrl}/api/camps/${propertyId}`)).json()).priceOptions).toEqual([])
  })

  it.each([
    [{ ...tentBody, label: "  " }, "Label is required"],
    [{ ...tentBody, label: "x".repeat(101) }, "Label must be at most"],
    [{ ...tentBody, basis: "per_hour" }, "Basis must be"],
    [{ ...tentBody, price: 0 }, "Price must be"],
    [{ ...tentBody, price: -5 }, "Price must be"],
    [{ ...tentBody, price: "4500" }, "Price must be"],
    [{ ...tentBody, price: 10.123 }, "Price must be"],
    [{ ...tentBody, unitLabel: "hut" }, "Unit label must be"],
    [{ ...tentBody, unitLabel: undefined }, "Unit label ('tent' or 'room') is required"],
    [{ ...tentBody, maxGuestsPerUnit: 0 }, "Max guests per unit must be"],
    [{ ...tentBody, maxGuestsPerUnit: 2.5 }, "Max guests per unit must be"],
    [{ ...tentBody, maxGuestsPerUnit: undefined }, "Max guests per unit is required"],
    [{ label: "Shared", basis: "per_person", price: 1000, unitLabel: "tent" }, "Unit label is only allowed"],
    [{ label: "Shared", basis: "per_person", price: 1000, maxGuestsPerUnit: 3 }, "Max guests per unit is only allowed"],
    [{ ...tentBody, description: 5 }, "Description must be"],
    [{ ...tentBody, sortOrder: "first" }, "Sort order must be"],
    [{ ...tentBody, isActive: "yes" }, "isActive must be"],
  ])("create rejects invalid fields: %j", async (body, message) => {
    const propertyId = await insertProperty()
    const res = await request("POST", `/api/admin/properties/${propertyId}/price-options`, adminCookie, body)
    expect(res.status).toBe(400)
    expect((await res.json()).message).toContain(message)
    const count = await pool.query(`SELECT COUNT(*)::int AS n FROM property_price_options WHERE property_id = $1`, [propertyId])
    expect(count.rows[0].n).toBe(0)
  })

  it("update and status validate too, and options are scoped to their property", async () => {
    const propertyId = await insertProperty()
    const otherId = await insertProperty()
    const optionId = await insertOption(propertyId, { basis: "per_unit", price: 4000, unitLabel: "tent", maxGuestsPerUnit: 4 })
    const path = `/api/admin/properties/${propertyId}/price-options/${optionId}`

    expect((await request("PATCH", path, adminCookie, {})).status).toBe(400)
    expect((await request("PATCH", path, adminCookie, { price: 0 })).status).toBe(400)
    expect((await request("PATCH", path, adminCookie, { unitLabel: null })).status).toBe(400)
    expect((await request("PATCH", path, adminCookie, { isActive: false })).status).toBe(400)
    expect((await request("PATCH", `${path}/status`, adminCookie, { isActive: "no" })).status).toBe(400)
    expect((await request("PATCH", `/api/admin/properties/${propertyId}/price-options/abc`, adminCookie, { price: 1 })).status).toBe(400)

    const foreignPath = `/api/admin/properties/${otherId}/price-options/${optionId}`
    expect((await request("PATCH", foreignPath, adminCookie, { price: 1 })).status).toBe(404)
    expect((await request("PATCH", `${foreignPath}/status`, adminCookie, { isActive: false })).status).toBe(404)
    expect((await request("DELETE", foreignPath, adminCookie)).status).toBe(404)
    expect((await request("POST", `/api/admin/properties/2147483000/price-options`, adminCookie, tentBody)).status).toBe(404)
    expect((await request("GET", `/api/admin/properties/2147483000/price-options`, adminCookie)).status).toBe(404)

    const row = await pool.query(`SELECT price::float AS price, is_active FROM property_price_options WHERE id = $1`, [optionId])
    expect(row.rows[0]).toEqual({ price: 4000, is_active: true })
  })

  it("an option without bookings can be deleted; one with bookings only deactivated", async () => {
    const { propertyId, personId, tentId } = await optionProperty()
    const base = `/api/admin/properties/${propertyId}/price-options`

    const booked = await book(propertyId, "2035-09-01", "2035-09-02", 2, { priceOptionId: tentId, quantity: 1 })
    expect(booked.status).toBe("success")
    // Even a cancelled booking keeps the option from being deleted.
    if (booked.status === "success") await pool.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [booked.booking.id])

    const listed = await (await request("GET", base, adminCookie)).json()
    expect(listed.find((o: { id: number }) => o.id === tentId).hasBookings).toBe(true)

    const refused = await request("DELETE", `${base}/${tentId}`, adminCookie)
    expect(refused.status).toBe(409)
    expect((await pool.query(`SELECT 1 FROM property_price_options WHERE id = $1`, [tentId])).rows).toHaveLength(1)

    expect((await request("PATCH", `${base}/${tentId}/status`, adminCookie, { isActive: false })).status).toBe(200)

    expect((await request("DELETE", `${base}/${personId}`, adminCookie)).status).toBe(200)
    expect((await pool.query(`SELECT 1 FROM property_price_options WHERE id = $1`, [personId])).rows).toHaveLength(0)
    expect((await request("DELETE", `${base}/${personId}`, adminCookie)).status).toBe(404)
  })

  it("the database also refuses to delete a booked option", async () => {
    const { propertyId, tentId } = await optionProperty()
    expect((await book(propertyId, "2035-10-01", "2035-10-02", 2, { priceOptionId: tentId, quantity: 1 })).status).toBe("success")
    await expect(pool.query(`DELETE FROM property_price_options WHERE id = $1`, [tentId])).rejects.toMatchObject({ code: "23503" })
  })

  it("admin can set property timings", async () => {
    const propertyId = await insertProperty()
    const res = await request("PATCH", `/api/admin/properties/${propertyId}`, adminCookie, { timings: "  Check-in 2 PM  " })
    expect(res.status).toBe(200)
    expect((await res.json()).property.timings).toBe("Check-in 2 PM")
    expect((await request("PATCH", `/api/admin/properties/${propertyId}`, adminCookie, { timings: 5 })).status).toBe(400)
  })
})

describe("database constraints", () => {
  it("refuses a per_unit option without unit fields and a per_person option with them", async () => {
    const propertyId = await insertProperty()
    await expect(insertOption(propertyId, { basis: "per_unit", price: 100, unitLabel: "tent" })).rejects.toMatchObject({ code: "23514" })
    await expect(insertOption(propertyId, { basis: "per_person", price: 100, maxGuestsPerUnit: 2 })).rejects.toMatchObject({ code: "23514" })
    await expect(insertOption(propertyId, { basis: "per_person", price: 0 })).rejects.toMatchObject({ code: "23514" })
    await expect(insertOption(propertyId, { basis: "per_unit", price: 100, unitLabel: "hut", maxGuestsPerUnit: 2 })).rejects.toMatchObject({ code: "23514" })
  })
})

describe("validatePriceOptionFields", () => {
  it("merges a partial update with the stored option", () => {
    const existing = {
      label: "Tent", description: null, basis: "per_unit" as const, unitLabel: "tent" as const,
      price: 4000, maxGuestsPerUnit: 4, isActive: true, sortOrder: 0,
    }
    expect(validatePriceOptionFields({ maxGuestsPerUnit: 6 }, existing)).toEqual({ ok: true, fields: { ...existing, maxGuestsPerUnit: 6 } })
    expect(validatePriceOptionFields({ basis: "per_person", unitLabel: "tent" }, existing)).toMatchObject({ ok: false })
  })
})

// Placeholder numbers only (all zeros): never a real phone number in tests.
describe("property contact phone", () => {
  const VALID_PLUS = "+000000000000" // 12 digits with +
  const VALID_10 = "0000000000"
  const VALID_15 = "000000000000000"

  async function storedPhone(id: number) {
    return (await pool.query(`SELECT contact_phone FROM properties WHERE id = $1`, [id])).rows[0].contact_phone
  }

  it("admin create stores it; public camps and the admin list return it as contactPhone", async () => {
    const res = await request("POST", "/api/admin/properties", adminCookie, {
      name: `Contact Phone ${runTag}`, propertyType: "camp", location: "Test Location",
      pricePerNight: LEGACY_PRICE, contactPhone: `  ${VALID_PLUS}  `,
    })
    expect(res.status).toBe(201)
    const property = (await res.json()).property
    createdPropertyIds.push(Number(property.id))
    expect(property.contactPhone).toBe(VALID_PLUS)
    expect(await storedPhone(property.id)).toBe(VALID_PLUS)

    expect((await (await fetch(`${baseUrl}/api/camps/${property.id}`)).json()).contactPhone).toBe(VALID_PLUS)
    const list = await (await fetch(`${baseUrl}/api/camps`)).json()
    expect(list.find((c: { id: number }) => c.id === property.id).contactPhone).toBe(VALID_PLUS)
    const adminList = await (await request("GET", "/api/admin/properties", adminCookie)).json()
    expect(adminList.find((p: { id: number }) => p.id === property.id).contactPhone).toBe(VALID_PLUS)
  })

  it("a property without one returns null", async () => {
    const propertyId = await insertProperty()
    expect((await (await fetch(`${baseUrl}/api/camps/${propertyId}`)).json()).contactPhone).toBeNull()
  })

  it("admin update sets it, and empty or null clears it", async () => {
    const propertyId = await insertProperty()
    const path = `/api/admin/properties/${propertyId}`

    const set10 = await request("PATCH", path, adminCookie, { contactPhone: VALID_10 })
    expect(set10.status).toBe(200)
    expect((await set10.json()).property.contactPhone).toBe(VALID_10)

    expect((await request("PATCH", path, adminCookie, { contactPhone: VALID_15 })).status).toBe(200)
    expect(await storedPhone(propertyId)).toBe(VALID_15)

    const cleared = await request("PATCH", path, adminCookie, { contactPhone: "" })
    expect(cleared.status).toBe(200)
    expect((await cleared.json()).property.contactPhone).toBeNull()

    await request("PATCH", path, adminCookie, { contactPhone: VALID_10 })
    expect((await request("PATCH", path, adminCookie, { contactPhone: null })).status).toBe(200)
    expect(await storedPhone(propertyId)).toBeNull()
  })

  it.each([
    "000000000", // 9 digits
    "0000000000000000", // 16 digits
    "+00 0000 0000",
    "00-0000-0000",
    "++0000000000",
    "0000000000+",
    "abcdefghij",
    1000000000,
    true,
  ])("rejects %j with 400 on create and update", async (bad) => {
    const created = await request("POST", "/api/admin/properties", adminCookie, {
      name: `Bad Phone ${runTag}`, propertyType: "camp", location: "Test Location",
      pricePerNight: LEGACY_PRICE, contactPhone: bad,
    })
    expect(created.status).toBe(400)
    expect((await created.json()).message).toBe("Contact phone must be 10 to 15 digits with an optional leading +")

    const propertyId = await insertProperty()
    await pool.query(`UPDATE properties SET contact_phone = $2 WHERE id = $1`, [propertyId, VALID_10])
    const updated = await request("PATCH", `/api/admin/properties/${propertyId}`, adminCookie, { contactPhone: bad })
    expect(updated.status).toBe(400)
    expect(await storedPhone(propertyId)).toBe(VALID_10)
  })
})

describe("booking lists show the price option label and quantity", () => {
  it("GET /api/bookings and GET /api/admin/bookings", async () => {
    const { propertyId, tentId, personId } = await optionProperty(30)
    const legacyId = await insertProperty()

    const tent = await book(propertyId, "2036-01-01", "2036-01-02", 5, { priceOptionId: tentId, quantity: 2, userId: guest.id })
    const person = await book(propertyId, "2036-01-05", "2036-01-06", 2, { priceOptionId: personId, userId: guest.id })
    const legacy = await book(legacyId, "2036-01-10", "2036-01-11", 2, { userId: guest.id })
    expect([tent.status, person.status, legacy.status]).toEqual(["success", "success", "success"])
    if (tent.status !== "success" || person.status !== "success" || legacy.status !== "success") return

    const expected = new Map([
      [tent.booking.id, { priceOptionLabel: "4-person tent", quantity: 2 }],
      [person.booking.id, { priceOptionLabel: "Shared", quantity: null }],
      [legacy.booking.id, { priceOptionLabel: null, quantity: null }],
    ])

    const mine = await request("GET", "/api/bookings", guestCookie)
    expect(mine.status).toBe(200)
    const mineList = (await mine.json()) as Array<Record<string, unknown>>
    for (const [id, fields] of expected) {
      const row = mineList.find((b) => b.id === id)
      expect(row).toMatchObject({ ...fields, people: expect.any(Number), total: expect.any(Number) })
      expect(row).toHaveProperty("priceOptionLabel")
      expect(row).toHaveProperty("quantity")
    }

    const adminRows: Array<Record<string, unknown>> = []
    for (const id of [propertyId, legacyId]) {
      const res = await request("GET", `/api/admin/bookings?propertyId=${id}`, adminCookie)
      expect(res.status).toBe(200)
      adminRows.push(...(await res.json()))
    }
    for (const [id, fields] of expected) {
      const row = adminRows.find((b) => b.id === id)
      expect(row).toMatchObject({ ...fields, guests: expect.any(Number), totalAmount: expect.any(Number) })
      expect(row).toHaveProperty("priceOptionLabel")
      expect(row).toHaveProperty("quantity")
    }

    // A deactivated option keeps its label on past bookings.
    await pool.query(`UPDATE property_price_options SET is_active = FALSE WHERE id = $1`, [tentId])
    const after = (await (await request("GET", "/api/bookings", guestCookie)).json()) as Array<Record<string, unknown>>
    expect(after.find((b) => b.id === tent.booking.id)).toMatchObject({ priceOptionLabel: "4-person tent", quantity: 2 })
  })
})
