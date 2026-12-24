// Admin create and edit accept a capacity only as a whole number from 1 to 1000, and a property
// created without a rating gets none.
// Runs against the local test Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"

const CAPACITY_ERROR = "Capacity must be a whole number from 1 to 1000"
const runTag = Date.now().toString(36).slice(-6)
const NAME = `Capacity Rule Camp ${runTag}`

let server: Server
let baseUrl: string
let adminId: number
let adminCookie: string
let propertyId: number

function admin(method: string, path: string, body: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Cookie: adminCookie },
    body: JSON.stringify(body),
  })
}

function create(extra: Record<string, unknown>) {
  return admin("POST", "/api/admin/properties", {
    name: NAME,
    propertyType: "camp",
    location: "Test Location",
    pricePerNight: 1000,
    ...extra,
  })
}

async function storedCapacities(): Promise<number[]> {
  const res = await pool.query(`SELECT capacity FROM properties WHERE name = $1 ORDER BY id`, [NAME])
  return res.rows.map((r) => Number(r.capacity))
}

const INVALID: [string, unknown][] = [
  ["zero", 0],
  ["a negative number", -1],
  ["a fraction", 2.5],
  ["1001", 1001],
  ["a numeric string", "5"],
  ["a boolean", true],
]

beforeAll(async () => {
  const u = await pool.query(`INSERT INTO users (name, role) VALUES ($1, 'admin') RETURNING id`, [
    `Capacity Admin ${runTag}`,
  ])
  adminId = Number(u.rows[0].id)
  adminCookie = `auth_token=${signAuthToken(adminId, "admin")}`

  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM properties WHERE name = $1`, [NAME])
  await pool.query(`DELETE FROM users WHERE id = $1`, [adminId])
  await pool.end()
})

describe("POST /api/admin/properties capacity", () => {
  it.each(INVALID)("refuses %s with 400 and creates nothing", async (_label, capacity) => {
    const res = await create({ capacity })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(CAPACITY_ERROR)
    expect(await storedCapacities()).toEqual([])
  })

  it("accepts 1 and 1000, and defaults to 10 when omitted", async () => {
    for (const extra of [{ capacity: 1 }, { capacity: 1000 }, {}]) {
      expect((await create(extra)).status).toBe(201)
    }
    expect(await storedCapacities()).toEqual([1, 1000, 10])
  })
})

describe("POST /api/admin/properties rating", () => {
  it("stores 0 (no rating) when none is sent", async () => {
    const res = await create({})
    expect(res.status).toBe(201)
    expect((await res.json()).property.rating).toBe(0)
  })
})

describe("PATCH /api/admin/properties/:id capacity", () => {
  beforeAll(async () => {
    const res = await create({ capacity: 20 })
    propertyId = Number((await res.json()).property.id)
  })

  const stored = async () =>
    Number((await pool.query(`SELECT capacity FROM properties WHERE id = $1`, [propertyId])).rows[0].capacity)

  it.each([...INVALID, ["null", null]] as [string, unknown][])(
    "refuses %s with 400 and keeps the old value",
    async (_label, capacity) => {
      const res = await admin("PATCH", `/api/admin/properties/${propertyId}`, { capacity })
      expect(res.status).toBe(400)
      expect((await res.json()).message).toBe(CAPACITY_ERROR)
      expect(await stored()).toBe(20)
    },
  )

  it.each([1, 1000])("accepts %d", async (capacity) => {
    const res = await admin("PATCH", `/api/admin/properties/${propertyId}`, { capacity })
    expect(res.status).toBe(200)
    expect(await stored()).toBe(capacity)
  })
})
