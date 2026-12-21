import { createContext, useContext, useEffect, useState, useCallback } from "react"
import type { ReactNode } from "react"

export interface User {
  id: number
  name: string
  email: string | null
  phone: string | null
  role: string
}

export interface AuthContextType {
  user: User | null
  isAuthenticated: boolean
  loading: boolean
  refreshUser: () => Promise<void>
}

export interface AuthProviderProps {
  children: ReactNode
}

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

export const AuthContext = createContext<AuthContextType | undefined>(undefined)

type SessionCheck =
  | { kind: "user"; user: User }
  | { kind: "signed-out" }
  | { kind: "unreachable" }

/** Delays before the 2nd and 3rd attempt of the first-load session check. */
const INITIAL_RETRY_DELAYS_MS = [2000, 5000]

/**
 * Asks the server who the guest is. Only a clear answer counts as one:
 * a network error or a 5xx (e.g. the server is still waking up) is "unreachable",
 * which must never be read as "signed out".
 */
async function checkSession(): Promise<SessionCheck> {
  try {
    const res = await fetch(`${API}/api/users/me`, {
      credentials: "include",
    })

    if (res.ok) {
      const data: { user: User } = await res.json()
      return data && data.user ? { kind: "user", user: data.user } : { kind: "signed-out" }
    }
    if (res.status >= 500) return { kind: "unreachable" }
    return { kind: "signed-out" }
  } catch {
    return { kind: "unreachable" }
  }
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null)
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false)
  const [loading, setLoading] = useState<boolean>(true)

  const applyUser = useCallback((next: User | null) => {
    setUser(next)
    setIsAuthenticated(next !== null)
  }, [])

  // A refresh that cannot reach the server changes nothing: the current user stays,
  // and `loading` stays with the first-load retries if they are still running.
  const refreshUser = useCallback(async (): Promise<void> => {
    const result = await checkSession()
    if (result.kind === "unreachable") return
    applyUser(result.kind === "user" ? result.user : null)
    setLoading(false)
  }, [applyUser])

  // First load: while the server cannot be reached, stay in "loading" and retry
  // (after 2s, then 5s) before giving up and showing the guest as signed out.
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const attempt = async (attemptNo: number): Promise<void> => {
      const result = await checkSession()
      if (cancelled) return

      if (result.kind === "user") {
        applyUser(result.user)
      } else if (result.kind === "signed-out") {
        applyUser(null)
      } else if (attemptNo < INITIAL_RETRY_DELAYS_MS.length) {
        timer = setTimeout(() => {
          void attempt(attemptNo + 1)
        }, INITIAL_RETRY_DELAYS_MS[attemptNo])
        return
      }
      setLoading(false)
    }

    void attempt(0)

    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [applyUser])

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        loading,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider")
  }
  return context
}

export default AuthContext
