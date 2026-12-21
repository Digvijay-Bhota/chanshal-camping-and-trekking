import { Request, Response, NextFunction } from "express"
import jwt from "jsonwebtoken"
import { verifyAuthToken, AuthTokenPayload } from "./auth.util"
import { logError } from "../../logger"
import { findUserById, findPasswordChangeState } from "../users/user.repository"

export interface AuthenticatedRequest extends Request {
  userId?: number
  userRole?: string
}

// A token problem the client caused (bad signature, expired, not yet valid, wrong shape).
// jsonwebtoken's TokenExpiredError and NotBeforeError both extend JsonWebTokenError.
// Anything else thrown while verifying (e.g. a missing JWT_SECRET) is a server problem.
function isInvalidTokenError(error: unknown): boolean {
  return (
    error instanceof jwt.JsonWebTokenError ||
    (error instanceof Error && error.message === "Invalid token payload structure")
  )
}

function unauthorized(res: Response): Response {
  return res.status(401).json({ message: "Unauthorized" })
}

// 503 with no error details. Only the route and method are logged, never the cookie or token.
function serviceUnavailable(req: Request, res: Response, error: unknown): Response {
  logError("requireAuth failed", { route: req.path, method: req.method, error })
  return res.status(503).json({ message: "Service temporarily unavailable" })
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void | Response> {
  const token = req.cookies?.auth_token

  if (!token || typeof token !== "string") {
    return unauthorized(res)
  }

  let payload: AuthTokenPayload
  try {
    payload = verifyAuthToken(token)
  } catch (error) {
    if (isInvalidTokenError(error)) {
      return unauthorized(res)
    }
    return serviceUnavailable(req, res, error)
  }

  // One primary-key lookup per request: reject tokens issued before the last password
  // change (compared in whole seconds). NULL = never changed, so the token is fine.
  // A token with no iat cannot be dated, so it is rejected once a change exists.
  let state: Awaited<ReturnType<typeof findPasswordChangeState>>
  try {
    state = await findPasswordChangeState(payload.userId)
  } catch (error) {
    // Database/connection failure (e.g. Neon waking up): not an authentication failure.
    return serviceUnavailable(req, res, error)
  }

  if (!state) {
    return unauthorized(res)
  }
  const changedAt = state.passwordChangedAtSec
  if (changedAt !== null && (payload.iat === undefined || payload.iat < changedAt)) {
    return unauthorized(res)
  }

  req.userId = payload.userId
  req.userRole = payload.role

  next()
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void | Response> {
  if (!req.userId) {
    return res.status(401).json({ message: "Unauthorized" })
  }

  try {
    const user = await findUserById(req.userId)

    if (!user || user.role !== "admin") {
      return res.status(403).json({ message: "Forbidden: Admin access required" })
    }

    req.userRole = user.role

    next()
  } catch (error) {
    return res.status(500).json({ message: "Internal server error" })
  }
}

