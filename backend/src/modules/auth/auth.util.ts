import jwt, { JwtPayload } from "jsonwebtoken"

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET
  if (!secret || secret.trim() === "") {
    throw new Error(
      "FATAL: JWT_SECRET environment variable is missing or empty.",
    )
  }
  return secret.trim()
}

export type AuthTokenPayload = JwtPayload & {
  userId: number
  role: string
}

// `issuedAt` (whole epoch seconds) is only for the change-password route, which issues the
// replacement token with the same second the database recorded as password_changed_at, so
// app/database clock skew can never make the fresh token look older than the change.
export function signAuthToken(
  userId: number,
  role: string,
  issuedAt?: number,
): string {
  const secret = getJwtSecret()
  const claims: Record<string, unknown> = { userId, role }
  if (issuedAt !== undefined) claims.iat = issuedAt
  return jwt.sign(claims, secret, {
    algorithm: "HS256",
    expiresIn: "7d",
  })
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const secret = getJwtSecret()
  const decoded = jwt.verify(token, secret, {
    algorithms: ["HS256"],
  })

  if (
    typeof decoded !== "object" ||
    decoded === null ||
    !("userId" in decoded) ||
    !("role" in decoded)
  ) {
    throw new Error("Invalid token payload structure")
  }

  const payload = decoded as AuthTokenPayload
  if (
    typeof payload.userId !== "number" ||
    !Number.isInteger(payload.userId) ||
    payload.userId <= 0 ||
    typeof payload.role !== "string" ||
    payload.role.trim() === ""
  ) {
    throw new Error("Invalid token payload structure")
  }

  return {
    userId: payload.userId,
    role: payload.role.trim(),
    // Whole seconds since epoch, or undefined for a token that has no (valid) iat.
    iat: typeof payload.iat === "number" && Number.isFinite(payload.iat)
      ? Math.floor(payload.iat)
      : undefined,
  }
}
