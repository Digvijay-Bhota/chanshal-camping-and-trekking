// GET /api/camps returns each property's property_type (as propertyType) so the home page
// can filter by stay type. No schema change: the column has existed since migration 001.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"

const runTag = Date.now().toString(36).slice(-6)

let server: Server
let baseUrl: string
const propertyIds: number[] = []

async function insertProperty(name: string, propertyType: string, priceBasis = "per_person"): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, price_basis, capacity)
     VALUES ($1, $2, 'Test Location', 1000, $3, 10) RETURNING id`,
    [`${name} ${runTag}`, propertyType, priceBasis],
  )
  const id = Number(res.rows[0].id)
  propertyIds.push(id)
  return id
}

beforeAll(async () => {
  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [propertyIds])
  await pool.end()
})

describe("GET /api/camps propertyType", () => {
  it("includes propertyType next to the existing fields, unchanged", async () => {
    const tentId = await insertProperty("Type Test Tent", "tent")
    const stayId = await insertProperty("Type Test Homestay", "homestay", "per_room")

    const res = await fetch(`${baseUrl}/api/camps`)
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<Record<string, unknown>>

    const tent = list.find((c) => c.id === tentId)
    const stay = list.find((c) => c.id === stayId)
    expect(tent).toMatchObject({ propertyType: "tent", priceBasis: "per_person", price: 1000 })
    expect(stay).toMatchObject({ propertyType: "homestay", priceBasis: "per_room", price: 1000 })
    expect(Object.keys(tent!).sort()).toEqual(
      // priceOptions, timings and contactPhone: migration 011 (empty list / null when not set).
      // images: migration 013 (ordered photos; empty when the property has none).
      ["contactPhone", "id", "image", "images", "location", "name", "price", "priceBasis", "priceOptions", "propertyType", "rating", "timings"].sort(),
    )
  })
})
