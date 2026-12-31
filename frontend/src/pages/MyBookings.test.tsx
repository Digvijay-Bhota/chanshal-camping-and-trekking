import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import toast from "react-hot-toast"
import MyBookings from "./MyBookings"
import { SESSION_EXPIRED_MESSAGE } from "../utils/sessionExpired"
import { AuthContext, type AuthContextType } from "../context/AuthContext"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), custom: vi.fn(), dismiss: vi.fn() })
  return { default: toast }
})

const auth: AuthContextType = {
  user: { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" },
  isAuthenticated: true,
  loading: false,
  refreshUser: async () => {},
}

type BookingFixture = Record<string, unknown>

const paidRefundable: BookingFixture = {
  id: 11,
  name: "Test Guest",
  phone: "9999999999",
  date: "2027-02-10",
  people: 2,
  days: 1,
  total: 5000,
  status: "confirmed",
  paymentStatus: "paid",
  camp: { name: "River Tents", image: "", location: "Test Location" },
  cancellationInfo: { allowed: true, cutoffDays: 3, isPeak: false, daysBefore: 20 },
}

const unpaid: BookingFixture = {
  id: 22,
  name: "Test Guest",
  phone: "9999999999",
  date: "2027-02-12",
  people: 1,
  days: 1,
  total: 1200,
  status: "pending",
  paymentStatus: "unpaid",
  camp: { name: "Pine Camp", image: "", location: "Test Location" },
}

type FetchCall = { url: string; method: string }

/** Mocks fetch: GET /api/bookings lists `bookings`; DELETE is recorded and answered by `onDelete`. */
function mockApi(bookings: BookingFixture[], onDelete: () => Promise<unknown> = async () => ({ ok: true, json: async () => ({}) })) {
  const calls: FetchCall[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push({ url, method })
    if (method === "DELETE") return onDelete()
    return { ok: true, json: async () => bookings }
  })
  vi.stubGlobal("fetch", fetchMock)
  return { deleteCalls: () => calls.filter(c => c.method === "DELETE") }
}

function LoginProbe() {
  const location = useLocation()
  return <p>Login page, back to {(location.state as { from?: { pathname?: string } } | null)?.from?.pathname}</p>
}

async function renderPage() {
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={["/my-bookings"]}>
        <Routes>
          <Route path="/my-bookings" element={<MyBookings />} />
          <Route path="/login" element={<LoginProbe />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
  await screen.findByRole("heading", { name: /My Bookings/ })
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("My Bookings cancel confirmation", () => {
  it("shows a dialog when Cancel Booking is clicked and sends no DELETE", async () => {
    const api = mockApi([paidRefundable])
    await renderPage()

    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))

    const dialog = screen.getByRole("dialog")
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy()
    expect(screen.getByRole("dialog", { name: "Cancel booking #11?" })).toBe(dialog)
    expect(api.deleteCalls()).toHaveLength(0)
  })

  it("focuses Keep booking on open", async () => {
    mockApi([paidRefundable])
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Keep booking" }))
  })

  it("closes on Keep booking, makes no DELETE and returns focus to Cancel Booking", async () => {
    const api = mockApi([paidRefundable])
    await renderPage()
    const trigger = screen.getByRole("button", { name: "Cancel Booking" })
    fireEvent.click(trigger)

    fireEvent.click(screen.getByRole("button", { name: "Keep booking" }))

    expect(screen.queryByRole("dialog")).toBeNull()
    expect(api.deleteCalls()).toHaveLength(0)
    expect(document.activeElement).toBe(trigger)
  })

  it("closes on Esc and on a backdrop click without sending anything", async () => {
    const api = mockApi([paidRefundable])
    await renderPage()
    const trigger = screen.getByRole("button", { name: "Cancel Booking" })

    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement)
    expect(screen.queryByRole("dialog")).toBeNull()

    // A click inside the panel must not count as a backdrop click.
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole("dialog"))
    expect(screen.getByRole("dialog")).toBeTruthy()

    expect(api.deleteCalls()).toHaveLength(0)
  })

  it("makes exactly one DELETE to /api/bookings/:id on Yes, cancel booking", async () => {
    const api = mockApi([paidRefundable])
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))

    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel booking" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(api.deleteCalls()).toHaveLength(1)
    expect(api.deleteCalls()[0].url).toMatch(/\/api\/bookings\/11$/)
  })

  it("disables both buttons and ignores Esc and backdrop while cancelling", async () => {
    let finish!: () => void
    const api = mockApi([paidRefundable], () => new Promise(resolve => (finish = () => resolve({ ok: true, json: async () => ({}) }))))
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel booking" }))

    // The card's own button also reads "Cancelling...", so look inside the dialog.
    const dialog = screen.getByRole("dialog")
    const confirm = await within(dialog).findByRole("button", { name: "Cancelling..." })
    const keep = within(dialog).getByRole("button", { name: "Keep booking" }) as HTMLButtonElement
    expect((confirm as HTMLButtonElement).disabled).toBe(true)
    expect(keep.disabled).toBe(true)

    fireEvent.keyDown(document, { key: "Escape" })
    fireEvent.click(screen.getByRole("dialog").parentElement as HTMLElement)
    fireEvent.click(confirm)
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(api.deleteCalls()).toHaveLength(1)

    await act(async () => finish())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(api.deleteCalls()).toHaveLength(1)
  })

  it("shows the refund amount for a paid, refundable booking", async () => {
    mockApi([paidRefundable])
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))

    const dialog = screen.getByRole("dialog")
    expect(dialog.textContent).toContain("Cancel booking #11?")
    expect(dialog.textContent).toContain("Your full refund of ₹5,000 will be started right away. This cannot be undone.")
    // No promise about how long the refund takes.
    expect(dialog.textContent).not.toMatch(/\bdays?\b|\bhours?\b|within/i)
  })

  it("shows no refund text for an unpaid booking", async () => {
    mockApi([unpaid])
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))

    const dialog = screen.getByRole("dialog")
    expect(dialog.textContent).toContain("Cancel booking #22?")
    expect(dialog.textContent).toContain("This cannot be undone.")
    expect(dialog.textContent).not.toMatch(/refund/i)
  })
})

describe("My Bookings duration", () => {
  it.each([
    [1, "1 Night"],
    [3, "3 Nights"],
  ])("shows %i as \"%s\"", async (days, text) => {
    mockApi([{ ...paidRefundable, days }])
    await renderPage()
    const duration = screen.getByText("Duration").nextElementSibling!
    expect(duration.textContent).toBe(`🗓 ${text}`)
  })
})

describe("My Bookings unpaid expiry line", () => {
  const EXPIRY_LINE = "Pay within 30 minutes of booking or this booking is released."

  it("shows once for a Pending + Unpaid booking", async () => {
    mockApi([unpaid])
    await renderPage()

    expect(screen.getAllByText(EXPIRY_LINE)).toHaveLength(1)
  })

  it("does not show for paid, cancelled or confirmed-unpaid bookings", async () => {
    mockApi([
      paidRefundable,
      { ...unpaid, id: 23, status: "cancelled" },
      { ...unpaid, id: 24, status: "confirmed" },
    ])
    await renderPage()

    expect(screen.queryByText(EXPIRY_LINE)).toBeNull()
  })
})

describe("My Bookings session expiry", () => {
  const cancelWith = async (status: number) => {
    mockApi([paidRefundable], async () => ({ ok: false, status, json: async () => ({ message: "Unauthorized" }) }))
    const refreshUser = vi.fn(async () => {})
    auth.refreshUser = refreshUser
    await renderPage()
    fireEvent.click(screen.getByRole("button", { name: "Cancel Booking" }))
    fireEvent.click(screen.getByRole("button", { name: "Yes, cancel booking" }))
    return refreshUser
  }

  afterEach(() => {
    auth.refreshUser = async () => {}
    vi.clearAllMocks()
  })

  it("a 401 on cancel shows the session message, refreshes auth and goes to /login", async () => {
    const refreshUser = await cancelWith(401)

    await screen.findByText("Login page, back to /my-bookings")
    expect(toast.error).toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE, expect.objectContaining({ duration: 8000 }))
    expect(refreshUser).toHaveBeenCalledTimes(1)
  })

  it("a 503 on cancel keeps today's behaviour: no session message, no redirect", async () => {
    const refreshUser = await cancelWith(503)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Unauthorized"))
    expect(toast.error).not.toHaveBeenCalledWith(SESSION_EXPIRED_MESSAGE, expect.anything())
    expect(refreshUser).not.toHaveBeenCalled()
    expect(screen.queryByText(/Login page/)).toBeNull()
  })
})

describe("My Bookings booking number", () => {
  it("shows \"Booking #\" followed by the id on every card", async () => {
    mockApi([paidRefundable, unpaid])
    await renderPage()
    expect(await screen.findByText("Booking #11")).toBeTruthy()
    expect(screen.getByText("Booking #22")).toBeTruthy()
  })
})

describe("My Bookings: what was booked", () => {
  it("shows the price option and 'x quantity' for a tent booking", async () => {
    mockApi([{ ...paidRefundable, priceOptionLabel: "Tent 4+1", quantity: 2 }])
    await renderPage()
    expect(screen.getByTestId("booked-option").textContent).toContain("Tent 4+1 x 2")
  })

  it("shows only the label for a per-person option (no quantity)", async () => {
    mockApi([{ ...paidRefundable, priceOptionLabel: "Shared tent", quantity: null }])
    await renderPage()
    const text = screen.getByTestId("booked-option").textContent ?? ""
    expect(text).toContain("Shared tent")
    expect(text).not.toContain(" x ")
  })

  it("shows nothing extra when the label and quantity are both null or absent", async () => {
    mockApi([
      { ...paidRefundable, priceOptionLabel: null, quantity: null },
      { ...unpaid },
    ])
    await renderPage()
    expect(screen.queryByTestId("booked-option")).toBeNull()
  })
})

describe("My Bookings trek bookings", () => {
  const trek: BookingFixture = {
    ...unpaid,
    people: 3,
    camp: { name: "Churdhar", image: "", location: "" },
    trek: { slug: "churdhar", name: "Churdhar", startDate: "2027-02-12" },
  }

  it("shows the start date and people, with Pay Now and cancel but no nights", async () => {
    mockApi([trek])
    await renderPage()
    expect(screen.getByRole("heading", { name: "Churdhar" })).toBeTruthy()
    expect(screen.getByText("Start date").nextElementSibling!.textContent).toContain("12 Feb 2027")
    expect(screen.getByText("People").nextElementSibling!.textContent).toContain("3 People")
    expect(document.body.textContent).not.toMatch(/night|duration/i)
    expect(screen.getByRole("button", { name: /Pay Now/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Cancel Booking" })).toBeTruthy()
  })

  it("links a paid one to its receipt", async () => {
    mockApi([{ ...trek, status: "confirmed", paymentStatus: "paid" }])
    await renderPage()
    expect(screen.getByRole("link", { name: "View receipt" }).getAttribute("href")).toBe("/booking/receipt/22")
  })
})
