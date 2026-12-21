// requireAuth answers 401 only for real authentication failures; anything else
// (database error, missing JWT_SECRET) is a 503 with no error details.
// Unit test: the user repository and logger are mocked, so no database is touched.
process.env.VERCEL = "1"
process.env.JWT_SECRET = "test-jwt-secret"

import jwt from "jsonwebtoken"
import type { Response } from "express"

jest.mock("../src/modules/users/user.repository", () => ({
  findUserById: jest.fn(),
  findPasswordChangeState: jest.fn(),
}))
jest.mock("../src/logger", () => ({
  logError: jest.fn(),
  logInfo: jest.fn(),
}))

import { requireAuth, AuthenticatedRequest } from "../src/modules/auth/auth.middleware"
import { signAuthToken } from "../src/modules/auth/auth.util"
import { findPasswordChangeState } from "../src/modules/users/user.repository"
import { logError } from "../src/logger"

const mockFindState = findPasswordChangeState as jest.Mock
const mockLogError = logError as jest.Mock

const nowSec = () => Math.floor(Date.now() / 1000)

function makeReq(token?: unknown): AuthenticatedRequest {
  return {
    cookies: token === undefined ? {} : { auth_token: token },
    path: "/me",
    method: "GET",
  } as unknown as AuthenticatedRequest
}

function makeRes() {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
  }
  res.status.mockReturnValue(res)
  res.json.mockReturnValue(res)
  return res
}

async function run(req: AuthenticatedRequest) {
  const res = makeRes()
  const next = jest.fn()
  await requireAuth(req, res as unknown as Response, next)
  return { res, next }
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.JWT_SECRET = "test-jwt-secret"
})

describe("requireAuth", () => {
  it("401 when the cookie is missing", async () => {
    const { res, next } = await run(makeReq())
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
    expect(mockFindState).not.toHaveBeenCalled()
  })

  it("401 for an expired token", async () => {
    const expired = jwt.sign({ userId: 1, role: "user" }, "test-jwt-secret", {
      algorithm: "HS256",
      expiresIn: -10,
    })
    const { res, next } = await run(makeReq(expired))
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it("401 for an invalid token", async () => {
    const { res, next } = await run(makeReq("not-a-jwt"))
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it("401 for a token with a bad payload shape", async () => {
    const bad = jwt.sign({ foo: "bar" }, "test-jwt-secret", { algorithm: "HS256" })
    const { res, next } = await run(makeReq(bad))
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it("401 when the user is not found", async () => {
    mockFindState.mockResolvedValue(null)
    const { res, next } = await run(makeReq(signAuthToken(7, "user")))
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
  })

  it("401 when the token is older than the last password change", async () => {
    const now = nowSec()
    mockFindState.mockResolvedValue({ passwordChangedAtSec: now })
    const { res, next } = await run(makeReq(signAuthToken(7, "user", now - 60)))
    expect(res.status).toHaveBeenCalledWith(401)
    expect(res.json).toHaveBeenCalledWith({ message: "Unauthorized" })
    expect(next).not.toHaveBeenCalled()
  })

  it("calls next() for a valid token and sets userId and role", async () => {
    mockFindState.mockResolvedValue({ passwordChangedAtSec: null })
    const req = makeReq(signAuthToken(7, "admin"))
    const { res, next } = await run(req)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.status).not.toHaveBeenCalled()
    expect(req.userId).toBe(7)
    expect(req.userRole).toBe("admin")
  })

  it("503, logs, and leaks no error text when the database lookup throws", async () => {
    const dbError = new Error("connect ETIMEDOUT db.internal.example:5432 password=hunter2")
    mockFindState.mockRejectedValue(dbError)
    const token = signAuthToken(7, "user")
    const { res, next } = await run(makeReq(token))

    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledTimes(1)
    const body = res.json.mock.calls[0][0]
    expect(body).toEqual({ message: "Service temporarily unavailable" })
    expect(JSON.stringify(body)).not.toMatch(/ETIMEDOUT|hunter2|db\.internal/)
    expect(next).not.toHaveBeenCalled()

    expect(mockLogError).toHaveBeenCalledTimes(1)
    expect(mockLogError).toHaveBeenCalledWith("requireAuth failed", {
      route: "/me",
      method: "GET",
      error: dbError,
    })
    // The token must never reach the log call.
    expect(JSON.stringify(mockLogError.mock.calls)).not.toContain(token)
  })

  it("503 (not 401) when JWT_SECRET is missing", async () => {
    delete process.env.JWT_SECRET
    const { res, next } = await run(makeReq("any-token-value"))
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.json).toHaveBeenCalledWith({ message: "Service temporarily unavailable" })
    expect(next).not.toHaveBeenCalled()
    expect(mockLogError).toHaveBeenCalledTimes(1)
    expect(mockLogError.mock.calls[0][0]).toBe("requireAuth failed")
  })
})
