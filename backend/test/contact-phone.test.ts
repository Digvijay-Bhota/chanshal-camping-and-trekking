// A phone number used by another account must not break booking or signup.
// Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const runTag = Date.now().toString(36).slice(-6)
let counter = 0
// Booking phones must be digits; the leading 00 keeps them obviously fake, the next digit is per file.
const phoneTag = String(Date.now()).slice(-8)
const nextPhone = () => `003${phoneTag}${String(++counter).padStart(4, "0")}` // UNIQUE, max 20 chars

let server: Server
let baseUrl: string
let propertyId: number
const userIds: number[] = []
const emails: string[] = []

async function createUser(phone: string | null): Promise<number> {
  const res = await pool.query(`INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`, [
    `Contact Test ${runTag}`,
    phone,
  ])
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return id
}

async function userPhone(id: number): Promise<string | null> {
  const res = await pool.query(`SELECT phone FROM users WHERE id = $1`, [id])
  return res.rows[0].phone
}

function book(userId: number, phone: string, checkIn: string) {
  return fetch(`${baseUrl}/api/bookings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `auth_token=${signAuthToken(userId, "user")}` },
    body: JSON.stringify({ campId: propertyId, name: "Contact Test", phone, people: 1, checkIn, days: 1 }),
  })
}

function register(email: string, phone: string | null) {
  emails.push(email)
  return fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Signup Test", email, phone, password: "password123" }),
  })
}

async function contactPhone(userId: number, checkIn: string): Promise<string | null> {
  const res = await pool.query(
    `SELECT contact_phone FROM bookings WHERE user_id = $1 AND check_in = $2`,
    [userId, checkIn],
  )
  expect(res.rows).toHaveLength(1)
  return res.rows[0].contact_phone
}

beforeAll(async () => {
  const p = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, capacity)
     VALUES ($1, 'camp', 'Test Location', 1000, 50) RETURNING id`,
    [`Contact Test Camp ${runTag}`],
  )
  propertyId = Number(p.rows[0].id)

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
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[]) OR email = ANY($2::text[])`, [userIds, emails])
  await pool.end()
})

describe("POST /api/bookings with a phone number", () => {
  it("another account's phone: booking succeeds and neither account's phone changes", async () => {
    const otherPhone = nextPhone()
    const owner = await createUser(otherPhone) // already owns the number
    const ownPhone = nextPhone()
    const booker = await createUser(ownPhone) // has a different number

    const res = await book(booker, otherPhone, "2033-01-01")
    expect(res.status).toBe(201)
    expect((await res.json()).booking.phone).toBe(otherPhone)

    expect(await userPhone(owner)).toBe(otherPhone)
    expect(await userPhone(booker)).toBe(ownPhone)
    expect(await contactPhone(booker, "2033-01-01")).toBe(otherPhone)
  })

  it("another account's phone on a user with no phone: booking succeeds, users.phone stays null", async () => {
    const otherPhone = nextPhone()
    const owner = await createUser(otherPhone)
    const booker = await createUser(null)

    const res = await book(booker, otherPhone, "2033-02-01")
    expect(res.status).toBe(201)

    expect(await userPhone(owner)).toBe(otherPhone)
    expect(await userPhone(booker)).toBeNull()
    expect(await contactPhone(booker, "2033-02-01")).toBe(otherPhone)
  })

  it("a free phone on a user with none is saved on the user and on the booking", async () => {
    const phone = nextPhone()
    const booker = await createUser(null)

    const res = await book(booker, ` ${phone} `, "2033-03-01")
    expect(res.status).toBe(201)

    expect(await userPhone(booker)).toBe(phone)
    expect(await contactPhone(booker, "2033-03-01")).toBe(phone)
  })

  it("a different phone on a user who already has one does not replace users.phone", async () => {
    const ownPhone = nextPhone()
    const booker = await createUser(ownPhone)
    const entered = nextPhone()

    const res = await book(booker, entered, "2033-04-01")
    expect(res.status).toBe(201)

    expect(await userPhone(booker)).toBe(ownPhone)
    expect(await contactPhone(booker, "2033-04-01")).toBe(entered)
  })

  it("two phone-less users racing to claim the same phone: both bookings succeed, one owns it", async () => {
    const phone = nextPhone()
    const a = await createUser(null)
    const b = await createUser(null)

    const [ra, rb] = await Promise.all([book(a, phone, "2033-05-01"), book(b, phone, "2033-05-01")])
    expect([ra.status, rb.status]).toEqual([201, 201])

    const owners = [await userPhone(a), await userPhone(b)].filter((p) => p === phone)
    expect(owners).toHaveLength(1)
    expect(await contactPhone(a, "2033-05-01")).toBe(phone)
    expect(await contactPhone(b, "2033-05-01")).toBe(phone)
  })

  it("GET /api/bookings returns the booking's contact phone, else the user's phone", async () => {
    const otherPhone = nextPhone()
    await createUser(otherPhone)
    const ownPhone = nextPhone()
    const booker = await createUser(ownPhone)
    expect((await book(booker, otherPhone, "2033-06-01")).status).toBe(201)
    // A booking made before migration 008 has no contact_phone.
    await pool.query(
      `INSERT INTO bookings (user_id, property_id, check_in, check_out, guests, total_amount, status, payment_status)
       VALUES ($1, $2, '2033-07-01', '2033-07-02', 1, 1000, 'pending', 'unpaid')`,
      [booker, propertyId],
    )

    const res = await fetch(`${baseUrl}/api/bookings`, {
      headers: { Cookie: `auth_token=${signAuthToken(booker, "user")}` },
    })
    expect(res.status).toBe(200)
    const byDate = Object.fromEntries((await res.json()).map((b: any) => [b.date, b.phone]))
    expect(byDate["2033-06-01"]).toBe(otherPhone)
    expect(byDate["2033-07-01"]).toBe(ownPhone)
  })
})

describe("POST /api/users/register with a phone number", () => {
  it("a phone already in use returns 409 and creates no user", async () => {
    const phone = nextPhone()
    await createUser(phone)
    const email = `dup-${runTag}-1@example.test`

    const res = await register(email, phone)
    expect(res.status).toBe(409)
    expect((await res.json()).message).toBe("Phone number already registered")
    const rows = await pool.query(`SELECT 1 FROM users WHERE email = $1`, [email])
    expect(rows.rows).toHaveLength(0)
  })

  it("a free phone still registers (201)", async () => {
    const phone = nextPhone()
    const res = await register(`ok-${runTag}-2@example.test`, phone)
    expect(res.status).toBe(201)
    expect((await res.json()).user.phone).toBe(phone)
  })
})
