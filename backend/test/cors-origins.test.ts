// The browser may call the API from FRONTEND_URL and from the site's subdomain, and from nowhere else.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.FRONTEND_URL = "https://front.example.test"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"

let server: Server
let baseUrl: string

beforeAll(async () => {
  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  await pool.end()
})

async function allowedOrigin(origin: string) {
  const res = await fetch(`${baseUrl}/api/bookings`, {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
  })
  return res.headers.get("access-control-allow-origin")
}

it.each(["https://front.example.test", "https://chanshalcamps.pahadiroots.com.de"])("allows %s", async (origin) => {
  expect(await allowedOrigin(origin)).toBe(origin)
})

it("does not allow another site", async () => {
  expect(await allowedOrigin("https://other.example.test")).toBeNull()
})
