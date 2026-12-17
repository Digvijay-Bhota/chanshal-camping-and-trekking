// Rate limit on POST /api/auth/change-password. Kept in its own file so the limiter's
// in-memory state cannot leak into other suites.
process.env.VERCEL = "1"
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { hashPassword } from "../src/modules/users/password.util"

const runTag = Date.now().toString(36).slice(-6)
const OLD = "old-password-123"
const NEW = "new-password-456"

let server: Server
let baseUrl: string
const userIds: number[] = []

async function createUser(n: number): Promise<number> {
  const res = await pool.query(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id`,
    [`Rate Limit ${runTag}`, `cprl${runTag}${n}@example.test`, await hashPassword(OLD)],
  )
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return id
}

function attempt(userId: number, currentPassword: string, newPassword = NEW) {
  return fetch(`${baseUrl}/api/auth/change-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `auth_token=${signAuthToken(userId, "user")}`,
    },
    body: JSON.stringify({ currentPassword, newPassword }),
  })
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
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [userIds])
  await pool.end()
})

describe("change-password rate limit", () => {
  it("returns 429 after 5 failed attempts, even for the correct password, without affecting other users", async () => {
    const victim = await createUser(1)
    const other = await createUser(2)

    for (let i = 0; i < 5; i++) {
      expect((await attempt(victim, "wrong-password")).status).toBe(401)
    }

    const blocked = await attempt(victim, OLD)
    expect(blocked.status).toBe(429)
    expect((await blocked.json()).message).toMatch(/too many/i)
    const row = await pool.query(`SELECT password_hash FROM users WHERE id = $1`, [victim])
    expect(row.rows[0].password_hash).toMatch(/^\$2/)

    // another user (same IP) is not affected: the limit is per authenticated user
    expect((await attempt(other, OLD)).status).toBe(200)
  })

  it("does not count successful changes against the limit", async () => {
    const id = await createUser(3)
    let current = OLD
    for (let i = 0; i < 6; i++) {
      const next = `rotated-password-${i}`
      expect((await attempt(id, current, next)).status).toBe(200)
      current = next
    }
  })
})
