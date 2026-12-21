import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { AuthProvider, useAuth, type AuthContextType } from "./AuthContext"

const guest = { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" }

const okUser = () => ({ ok: true, status: 200, json: async () => ({ user: guest }) })
const status = (code: number) => ({ ok: false, status: code, json: async () => ({}) })

let latest: AuthContextType
let renders: AuthContextType[]

function Probe() {
  latest = useAuth()
  renders.push(latest)
  return null
}

function mount() {
  return render(
    <AuthProvider>
      <Probe />
    </AuthProvider>
  )
}

/** Lets pending promises (fetch mock, json, state updates) settle without moving the clock. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

describe("AuthProvider session check", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    renders = []
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("treats a 401 as signed out", async () => {
    fetchMock.mockResolvedValue(status(401))
    mount()
    await settle()

    expect(latest.loading).toBe(false)
    expect(latest.isAuthenticated).toBe(false)
    expect(latest.user).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("treats a 403 as signed out", async () => {
    fetchMock.mockResolvedValue(status(403))
    mount()
    await settle()

    expect(latest.loading).toBe(false)
    expect(latest.user).toBeNull()
  })

  it("keeps loading through a network error, then signs in without a signed-out flash", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(okUser())
    mount()
    await settle()

    expect(latest.loading).toBe(true)
    expect(latest.isAuthenticated).toBe(false)

    await advance(2000)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latest.loading).toBe(false)
    expect(latest.isAuthenticated).toBe(true)
    expect(latest.user).toEqual(guest)
    // Never rendered as "finished loading and signed out".
    expect(renders.some((r) => !r.loading && !r.isAuthenticated)).toBe(false)
  })

  it("retries a 5xx on first load after 2s and then 5s", async () => {
    fetchMock.mockResolvedValueOnce(status(503)).mockResolvedValueOnce(status(502)).mockResolvedValue(okUser())
    mount()
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await advance(1999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latest.loading).toBe(true)

    await advance(4999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(latest.isAuthenticated).toBe(true)
    expect(latest.loading).toBe(false)
  })

  it("keeps the existing user when a later refreshUser gets a 5xx", async () => {
    fetchMock.mockResolvedValueOnce(okUser()).mockResolvedValueOnce(status(503))
    mount()
    await settle()
    expect(latest.isAuthenticated).toBe(true)

    await act(async () => { await latest.refreshUser() })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latest.user).toEqual(guest)
    expect(latest.isAuthenticated).toBe(true)
    expect(latest.loading).toBe(false)
  })

  it("keeps the existing user when a later refreshUser hits a network error", async () => {
    fetchMock.mockResolvedValueOnce(okUser()).mockRejectedValueOnce(new TypeError("Failed to fetch"))
    mount()
    await settle()

    await act(async () => { await latest.refreshUser() })

    expect(latest.user).toEqual(guest)
    expect(latest.isAuthenticated).toBe(true)
  })

  it("signs out when a later refreshUser gets a 401", async () => {
    fetchMock.mockResolvedValueOnce(okUser()).mockResolvedValueOnce(status(401))
    mount()
    await settle()

    await act(async () => { await latest.refreshUser() })

    expect(latest.user).toBeNull()
    expect(latest.isAuthenticated).toBe(false)
  })

  it("stops after 2 retries and then treats the guest as signed out", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    mount()
    await settle()
    await advance(2000)
    await advance(5000)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(latest.loading).toBe(false)
    expect(latest.isAuthenticated).toBe(false)
    expect(latest.user).toBeNull()

    await advance(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it("clears the retry timer on unmount", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"))
    const { unmount } = mount()
    await settle()
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
    await advance(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
