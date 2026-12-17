// POST /api/auth/change-password. Runs against the local test Postgres (see test/setup-env.ts).
// Each test uses its own user: the endpoint's rate limiter is keyed per user id.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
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
let counter = 0

async function createUser(password: string | null = OLD) {
  const email = `cp${runTag}${++counter}@example.test`
  const hash = password === null ? null : await hashPassword(password)
  const res = await pool.query(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id`,
    [`Change Password ${runTag}`, email, hash],
  )
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return { id, email }
}

async function hashOf(id: number): Promise<string | null> {
  const res = await pool.query(`SELECT password_hash FROM users WHERE id = $1`, [id])
  return res.rows[0].password_hash
}

function changePassword(userId: number | null, body: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (userId !== null) headers.Cookie = `auth_token=${signAuthToken(userId, "user")}`
  return fetch(`${baseUrl}/api/auth/change-password`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  })
}

function login(email: string, password: string) {
  return fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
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

describe("POST /api/auth/change-password", () => {
  it("changes the password: old stops working, new works, cookie is re-issued", async () => {
    const u = await createUser()
    const res = await changePassword(u.id, { currentPassword: OLD, newPassword: NEW })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message: "Password changed" })
    expect(res.headers.get("set-cookie")).toContain("auth_token=")

    expect((await login(u.email, OLD)).status).toBe(401)
    expect((await login(u.email, NEW)).status).toBe(200)
  })

  it("never returns or stores the plaintext password", async () => {
    const u = await createUser()
    const res = await changePassword(u.id, { currentPassword: OLD, newPassword: NEW })
    const text = await res.text()
    expect(text).not.toContain(NEW)
    expect(text).not.toContain(OLD)
    expect(text).not.toMatch(/\$2[aby]\$/)
    expect(await hashOf(u.id)).not.toContain(NEW)
  })

  it("rejects a wrong current password and leaves the hash unchanged", async () => {
    const u = await createUser()
    const before = await hashOf(u.id)
    const res = await changePassword(u.id, { currentPassword: "wrong-password", newPassword: NEW })
    expect(res.status).toBe(401)
    expect((await res.json()).message).toBe("Current password is incorrect")
    expect(await hashOf(u.id)).toBe(before)
    expect((await login(u.email, OLD)).status).toBe(200)
  })

  it("requires currentPassword", async () => {
    const u = await createUser()
    const before = await hashOf(u.id)
    for (const body of [{ newPassword: NEW }, { currentPassword: "", newPassword: NEW }]) {
      const res = await changePassword(u.id, body)
      expect(res.status).toBe(400)
    }
    expect(await hashOf(u.id)).toBe(before)
  })

  it("requires newPassword of at least 8 characters", async () => {
    const u = await createUser()
    const before = await hashOf(u.id)
    const res = await changePassword(u.id, { currentPassword: OLD, newPassword: "short12" })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe("Password must be at least 8 characters long")
    const missing = await changePassword(u.id, { currentPassword: OLD })
    expect(missing.status).toBe(400)
    expect(await hashOf(u.id)).toBe(before)
  })

  it("rejects a new password equal to the current one", async () => {
    const u = await createUser()
    const before = await hashOf(u.id)
    const res = await changePassword(u.id, { currentPassword: OLD, newPassword: OLD })
    expect(res.status).toBe(400)
    expect(await hashOf(u.id)).toBe(before)
  })

  it("rejects a new password longer than 72 bytes but accepts exactly 72", async () => {
    const u = await createUser()
    const before = await hashOf(u.id)
    const tooLong = await changePassword(u.id, { currentPassword: OLD, newPassword: "a".repeat(73) })
    expect(tooLong.status).toBe(400)
    // 37 two-byte characters = 74 bytes but only 37 characters
    const multiByte = await changePassword(u.id, { currentPassword: OLD, newPassword: "é".repeat(37) })
    expect(multiByte.status).toBe(400)
    expect(await hashOf(u.id)).toBe(before)

    const ok = await changePassword(u.id, { currentPassword: OLD, newPassword: "b".repeat(72) })
    expect(ok.status).toBe(200)
    expect((await login(u.email, "b".repeat(72))).status).toBe(200)
  })

  it("rejects non-string values", async () => {
    const bodies = [
      { currentPassword: 12345678, newPassword: NEW },
      { currentPassword: OLD, newPassword: 12345678 },
      { currentPassword: { $ne: "" }, newPassword: NEW },
      { currentPassword: OLD, newPassword: ["new-password-456"] },
      { currentPassword: null, newPassword: NEW },
      { currentPassword: OLD, newPassword: null },
    ]
    for (const body of bodies) {
      // fresh user each time: failed attempts count toward the per-user rate limit
      const u = await createUser()
      const before = await hashOf(u.id)
      const res = await changePassword(u.id, body)
      expect(res.status).toBe(400)
      expect(await hashOf(u.id)).toBe(before)
    }
  })

  it("requires authentication", async () => {
    const res = await changePassword(null, { currentPassword: OLD, newPassword: NEW })
    expect(res.status).toBe(401)
  })

  it("rejects an account without a stored password", async () => {
    const u = await createUser(null)
    const res = await changePassword(u.id, { currentPassword: OLD, newPassword: NEW })
    expect(res.status).toBe(400)
    expect(await hashOf(u.id)).toBeNull()
  })

  it("ignores a userId in the body: only the token's user is changed", async () => {
    const attacker = await createUser()
    const victim = await createUser()
    const victimBefore = await hashOf(victim.id)

    // Attacker knows only their own password; the body points at the victim.
    const res = await changePassword(attacker.id, {
      userId: victim.id,
      id: victim.id,
      email: victim.email,
      currentPassword: OLD,
      newPassword: NEW,
    })
    expect(res.status).toBe(200)
    expect(await hashOf(victim.id)).toBe(victimBefore)
    expect((await login(victim.email, OLD)).status).toBe(200)
    expect((await login(victim.email, NEW)).status).toBe(401)
    expect((await login(attacker.email, NEW)).status).toBe(200)
  })
})
