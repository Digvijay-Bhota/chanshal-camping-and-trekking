import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import Events from "./Events"

/** Renders the section as it looks at the given instant. */
function renderAt(instant: string) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(instant))
  return render(<Events />)
}

const names = () => screen.queryAllByRole("heading", { level: 3 }).map(h => h.textContent)

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("Events by date (IST)", () => {
  it("shows an event until the end of its day in India", () => {
    renderAt("2026-12-24T23:59:00+05:30")
    expect(names()).toEqual(["Christmas Party", "New Year Party"])
  })

  it("hides it from the next day in India, even while it is still that day in UTC", () => {
    renderAt("2026-12-25T00:01:00+05:30")
    expect(names()).toEqual(["New Year Party"])
  })

  it("hides the whole section when every event has passed", () => {
    const { container } = renderAt("2027-01-01T00:01:00+05:30")
    expect(container.innerHTML).toBe("")
  })
})

describe("upcomingEvents", () => {
  it("keeps an event through its own day and drops it the day after", async () => {
    const { upcomingEvents } = await import("../config/events")
    expect(upcomingEvents("2026-12-31").map((e) => e.id)).toEqual(["new-year-party"])
    expect(upcomingEvents("2027-01-01")).toEqual([])
  })
})
