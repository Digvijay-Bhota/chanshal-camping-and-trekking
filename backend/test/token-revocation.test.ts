// Tokens issued before users.password_changed_at are rejected by requireAuth.
// Runs against the local test Postgres (see test/setup-env.ts); needs migration 010.
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import jwt from "jsonwebtoken"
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

async function createUser() {
  const email = `rev${runTag}${++counter}@example.test`
  const res = await pool.query(
    `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id`,
    [`Revocation ${runTag}`, email, await hashPassword(OLD)],
  )
  const id = Number(res.rows[0].id)
  userIds.push(id)
  return { id, email }
}

const nowSec = () => Math.floor(Date.now() / 1000)

// Token with an explicit iat (whole epoch seconds), signed like signAuthToken does.
function tokenAt(userId: number, iat: number) {
  return signAuthToken(userId, "user", iat)
}

// Token with no iat claim at all.
function tokenWithoutIat(userId: number) {
  return jwt.sign({ userId, role: "user" }, "test-jwt-secret", {
    algorithm: "HS256",
    expiresIn: "7d",
    noTimestamp: true,
  })
}

function me(token: string) {
  return fetch(`${baseUrl}/api/users/me`, { headers: { Cookie: `auth_token=${token}` } })
}

function changePassword(token: string) {
  return fetch(`${baseUrl}/api/auth/change-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `auth_token=${token}` },
    body: JSON.stringify({ currentPassword: OLD, newPassword: NEW }),
  })
}

function login(email: string, password: string) {
  return fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  })
}

function cookieToken(res: Response): string {
  const match = /auth_token=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")
  if (!match) throw new Error("no auth_token cookie in response")
  return match[1]
}

async function setChangedAt(id: number, epochSec: number | null) {
  await pool.query(
    `UPDATE users SET password_changed_at = CASE WHEN $2::bigint IS NULL THEN NULL
                                                 ELSE to_timestamp($2::bigint) END
     WHERE id = $1`,
    [id, epochSec],
  )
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

describe("password_changed_at is NULL", () => {
  it("accepts a normal token", async () => {
    const u = await createUser()
    expect((await me(signAuthToken(u.id, "user"))).status).toBe(200)
  })

  it("accepts an old token and a token with no iat", async () => {
    const u = await createUser()
    expect((await me(tokenAt(u.id, nowSec() - 6 * 24 * 3600))).status).toBe(200)
    expect((await me(tokenWithoutIat(u.id))).status).toBe(200)
  })
})

describe("after a password change", () => {
  it("rejects the old token (other device) and accepts the fresh one", async () => {
    const u = await createUser()
    // Two sessions issued in the past, e.g. a laptop and a stolen copy of its token.
    const session = tokenAt(u.id, nowSec() - 3600)
    const stolen = tokenAt(u.id, nowSec() - 7200)
    expect((await me(session)).status).toBe(200)
    expect((await me(stolen)).status).toBe(200)

    const res = await changePassword(session)
    expect(res.status).toBe(200)
    const fresh = cookieToken(res)

    expect((await me(session)).status).toBe(401)
    expect((await me(stolen)).status).toBe(401)
    expect((await me(fresh)).status).toBe(200)
  })

  it("rejects the old token on a non-GET protected route too (cannot change the password again)", async () => {
    const u = await createUser()
    const session = tokenAt(u.id, nowSec() - 3600)
    await changePassword(session)
    const res = await changePassword(session)
    expect(res.status).toBe(401)
    expect((await res.json()).message).toBe("Unauthorized")
  })

  it("dates the fresh token with the stored change second, so clock skew cannot reject it", async () => {
    const u = await createUser()
    const res = await changePassword(tokenAt(u.id, nowSec() - 60))
    const fresh = cookieToken(res)
    const stamp = await pool.query(
      `SELECT FLOOR(EXTRACT(EPOCH FROM password_changed_at))::bigint AS s FROM users WHERE id = $1`,
      [u.id],
    )
    const decoded = jwt.decode(fresh) as { iat: number }
    expect(decoded.iat).toBe(Number(stamp.rows[0].s))
    expect((await me(fresh)).status).toBe(200)
  })

  it("a fresh login after the change works", async () => {
    const u = await createUser()
    const res = await changePassword(tokenAt(u.id, nowSec() - 60))
    expect(res.status).toBe(200)

    expect((await login(u.email, OLD)).status).toBe(401)
    const loginRes = await login(u.email, NEW)
    expect(loginRes.status).toBe(200)
    expect((await me(cookieToken(loginRes))).status).toBe(200)
  })

  it("compares in whole seconds: same second is accepted, one second earlier is not", async () => {
    const u = await createUser()
    const changedAt = nowSec() - 100
    await setChangedAt(u.id, changedAt)
    expect((await me(tokenAt(u.id, changedAt))).status).toBe(200)
    expect((await me(tokenAt(u.id, changedAt + 1))).status).toBe(200)
    expect((await me(tokenAt(u.id, changedAt - 1))).status).toBe(401)
  })

  it("ignores the sub-second part of password_changed_at", async () => {
    const u = await createUser()
    const changedAt = nowSec() - 100
    await pool.query(`UPDATE users SET password_changed_at = to_timestamp($2::double precision) WHERE id = $1`, [
      u.id,
      changedAt + 0.9,
    ])
    expect((await me(tokenAt(u.id, changedAt))).status).toBe(200)
    expect((await me(tokenAt(u.id, changedAt - 1))).status).toBe(401)
  })

  it("rejects a token with no iat once a change exists", async () => {
    const u = await createUser()
    expect((await me(tokenWithoutIat(u.id))).status).toBe(200) // NULL: allowed
    await setChangedAt(u.id, nowSec() - 100)
    expect((await me(tokenWithoutIat(u.id))).status).toBe(401)
  })
})

describe("other cases", () => {
  it("rejects a token for a user that no longer exists", async () => {
    const u = await createUser()
    const token = signAuthToken(u.id, "user")
    await pool.query(`DELETE FROM users WHERE id = $1`, [u.id])
    expect((await me(token)).status).toBe(401)
  })

  it("still rejects a missing or tampered token", async () => {
    const u = await createUser()
    expect((await fetch(`${baseUrl}/api/users/me`)).status).toBe(401)
    expect((await me(signAuthToken(u.id, "user") + "x")).status).toBe(401)
  })

  it("one user's password change does not revoke another user's tokens", async () => {
    const a = await createUser()
    const b = await createUser()
    const bToken = tokenAt(b.id, nowSec() - 3600)
    await changePassword(tokenAt(a.id, nowSec() - 3600))
    expect((await me(bToken)).status).toBe(200)
  })
})
