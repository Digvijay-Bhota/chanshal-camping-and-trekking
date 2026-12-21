import { beforeEach, describe, expect, it, vi } from "vitest"
import toast from "react-hot-toast"
import { handleSessionExpired, isUnauthorized, SESSION_EXPIRED_MESSAGE } from "./sessionExpired"

vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }))

beforeEach(() => vi.clearAllMocks())

describe("handleSessionExpired", () => {
  it("shows the toast for 8 seconds, refreshes auth, then goes to /login", async () => {
    const order: string[] = []
    const refreshUser = vi.fn(async () => { order.push("refresh") })
    const navigate = vi.fn(() => { order.push("navigate") })

    await handleSessionExpired({ refreshUser, navigate })

    expect(toast.error).toHaveBeenCalledWith(
      "Your session has expired. Please sign in again.",
      expect.objectContaining({ duration: 8000 }),
    )
    expect(SESSION_EXPIRED_MESSAGE).toBe("Your session has expired. Please sign in again.")
    expect(refreshUser).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith("/login", undefined)
    expect(order).toEqual(["refresh", "navigate"])
  })

  it("passes the page to return to through location state", async () => {
    const navigate = vi.fn()
    await handleSessionExpired({ refreshUser: async () => {}, navigate, returnTo: "/my-bookings" })
    expect(navigate).toHaveBeenCalledWith("/login", { state: { from: { pathname: "/my-bookings" } } })
  })

  it("still goes to /login if refreshUser throws", async () => {
    const navigate = vi.fn()
    await handleSessionExpired({ refreshUser: async () => { throw new Error("boom") }, navigate })
    expect(navigate).toHaveBeenCalledWith("/login", undefined)
  })
})

describe("isUnauthorized", () => {
  it("is true only for exactly 401", () => {
    expect(isUnauthorized({ status: 401 })).toBe(true)
    for (const status of [200, 400, 403, 500, 502, 503]) expect(isUnauthorized({ status })).toBe(false)
  })
})
