import { Request, Response, NextFunction } from "express"
import { verifyAuthToken } from "./auth.util"
import { findUserById, findPasswordChangeState } from "../users/user.repository"

export interface AuthenticatedRequest extends Request {
  userId?: number
  userRole?: string
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void | Response> {
  try {
    const token = req.cookies?.auth_token

    if (!token || typeof token !== "string") {
      return res.status(401).json({ message: "Unauthorized" })
    }

    const payload = verifyAuthToken(token)

    // One primary-key lookup per request: reject tokens issued before the last password
    // change (compared in whole seconds). NULL = never changed, so the token is fine.
    // A token with no iat cannot be dated, so it is rejected once a change exists.
    const state = await findPasswordChangeState(payload.userId)
    if (!state) {
      return res.status(401).json({ message: "Unauthorized" })
    }
    const changedAt = state.passwordChangedAtSec
    if (changedAt !== null && (payload.iat === undefined || payload.iat < changedAt)) {
      return res.status(401).json({ message: "Unauthorized" })
    }

    req.userId = payload.userId
    req.userRole = payload.role

    next()
  } catch (error) {
    return res.status(401).json({ message: "Unauthorized" })
  }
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

