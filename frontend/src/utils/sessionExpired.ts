import toast from "react-hot-toast"

export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please sign in again."
export const SESSION_EXPIRED_TOAST_ID = "session-expired"
export const SESSION_EXPIRED_TOAST_DURATION_MS = 8000

/** True only for an exact 401. A 5xx or a network error is not a sign-out. */
export function isUnauthorized(res: { status: number }): boolean {
  return res.status === 401
}

type SessionExpiredDeps = {
  refreshUser: () => Promise<void>
  navigate: (to: string, options?: { state?: unknown }) => void
  /** Page the Login screen should send the guest back to after signing in again. */
  returnTo?: string
}

/**
 * Call when the server answers 401. Tells the guest their session ended, lets the app learn
 * they are signed out, then sends them to /login (Login already reads `state.from.pathname`).
 * Same toast id every time so repeated 401s do not stack.
 */
export async function handleSessionExpired({ refreshUser, navigate, returnTo }: SessionExpiredDeps): Promise<void> {
  toast.error(SESSION_EXPIRED_MESSAGE, {
    id: SESSION_EXPIRED_TOAST_ID,
    duration: SESSION_EXPIRED_TOAST_DURATION_MS,
  })

  try {
    await refreshUser()
  } catch {
    // The guest still needs to see the login page even if the session re-check fails.
  }

  navigate("/login", returnTo ? { state: { from: { pathname: returnTo } } } : undefined)
}
