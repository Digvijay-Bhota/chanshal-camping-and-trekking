import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { AuthContext, type AuthContextType } from "../context/AuthContext"
import Navbar from "./Navbar"

vi.mock("react-hot-toast", () => ({
  default: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
}))

const guest: AuthContextType = { user: null, isAuthenticated: false, loading: false, refreshUser: async () => {} }

function renderAt(instant: string) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(instant))
  return render(
    <AuthContext.Provider value={guest}>
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("Events menu link", () => {
  it("shows while an event is still coming up (through the end of 31 December in India)", () => {
    renderAt("2026-12-31T23:59:00+05:30")
    expect(screen.getAllByRole("button", { name: "Events" }).length).toBeGreaterThan(0)
  })

  it("is hidden once no event is left, from 1 January in India", () => {
    renderAt("2027-01-01T00:01:00+05:30")
    expect(screen.queryAllByRole("button", { name: "Events" })).toEqual([])
  })
})
