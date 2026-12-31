import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import toast from "react-hot-toast"
import TrekDetail from "../pages/TrekDetail"
import { AuthContext, type AuthContextType } from "../context/AuthContext"
import type { RazorpayOptions } from "../utils/razorpay"
import type { TrekBatch } from "../utils/useTrekBatches"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), custom: vi.fn(), dismiss: vi.fn() })
  return { default: toast }
})

const SIGNED_IN: AuthContextType = {
  user: { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" },
  isAuthenticated: true,
  loading: false,
  refreshUser: async () => {},
}
const SIGNED_OUT: AuthContextType = { ...SIGNED_IN, user: null, isAuthenticated: false }

const BATCHES: TrekBatch[] = [
  { id: 1, startDate: "2027-05-01", pricePerPerson: 4500, seatsLeft: 0 },
  { id: 2, startDate: "2027-05-08", pricePerPerson: 5000, seatsLeft: 3 },
  { id: 3, startDate: "2027-05-15", pricePerPerson: 5500, seatsLeft: 14 },
]

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })

type Call = { url: string; body: Record<string, unknown> | null }

function mockApi(batches: unknown, over: Record<string, () => unknown> = {}) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      const custom = Object.entries(over).find(([path]) => url.endsWith(path))
      if (custom) return custom[1]()
      if (url.endsWith("/batches")) return reply(200, batches)
      if (url.endsWith("/api/health/db")) return reply(200, { paymentMode: "test" })
      if (url.endsWith("/api/trek-bookings")) return reply(201, { booking: { id: 77, phone: "9999999999" } })
      if (url.endsWith("/create-order")) {
        return reply(200, { orderId: "order_1", amount: 1_100_000, currency: "INR", keyId: "rzp_test_dummy" })
      }
      if (url.endsWith("/verify")) return reply(200, {})
      return reply(200, [])
    }),
  )
  return { to: (path: string) => calls.filter(c => c.url.endsWith(path)) }
}

/** Stands in for Razorpay Checkout and records the options it was opened with. */
function mockCheckout() {
  const opened: RazorpayOptions[] = []
  vi.stubGlobal(
    "Razorpay",
    class {
      options: RazorpayOptions
      constructor(options: RazorpayOptions) {
        this.options = options
      }
      open() {
        opened.push(this.options)
      }
    },
  )
  return opened
}

function Where() {
  const { pathname, state } = useLocation()
  return <p>At {pathname} from {(state as { from?: { pathname?: string } } | null)?.from?.pathname ?? "nowhere"}</p>
}

function renderTrek(slug = "churdhar", auth = SIGNED_IN) {
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[`/treks/${slug}`]}>
        <Routes>
          <Route path="/treks/:slug" element={<TrekDetail />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

const heading = () => screen.findByRole("heading", { name: "Book this trek" })
const radios = () => screen.getAllByRole("radio") as HTMLInputElement[]
const total = () => screen.getByText("Total").nextElementSibling!.textContent
const payButton = () => screen.getByRole("button", { name: "Pay Now" }) as HTMLButtonElement
const setPeople = (n: number) => fireEvent.change(screen.getByLabelText("People"), { target: { value: String(n) } })
const accept = () => fireEvent.click(screen.getByRole("checkbox"))

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("open dates on a trek page", () => {
  it("lists dates, prices and seats; a full date cannot be chosen", async () => {
    mockApi(BATCHES)
    renderTrek()
    await heading()

    expect(radios().map(r => r.closest("label")!.textContent)).toEqual([
      "1 May 2027₹4,500 per personFull",
      "8 May 2027₹5,000 per person3 seats left",
      "15 May 2027₹5,500 per person14 seats left",
    ])
    expect(radios().map(r => r.disabled)).toEqual([true, false, false])
    expect(radios().map(r => r.checked)).toEqual([false, true, false])
  })

  it("keeps the WhatsApp enquiry as the second option", async () => {
    mockApi(BATCHES)
    renderTrek()
    await heading()
    expect(screen.getByText("Want another date or a private group? Message us on WhatsApp.")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Enquire on WhatsApp" })).toBeTruthy()
  })

  it("limits people to the seats left and to 10, and totals price x people", async () => {
    mockApi(BATCHES)
    renderTrek()
    await heading()
    setPeople(9)
    expect(total()).toBe("₹15,000") // 3 seats left
    fireEvent.click(radios()[2])
    setPeople(12)
    expect(total()).toBe("₹55,000") // 14 left, but 10 a booking
  })

  it("with no open date shows the enquiry with the no-dates text and no Pay Now", async () => {
    mockApi([])
    renderTrek()
    expect(await screen.findByText("No dates open right now. Message us to plan one.")).toBeTruthy()
    expect(screen.queryByRole("heading", { name: "Book this trek" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Pay Now" })).toBeNull()
    expect(screen.getByRole("link", { name: "Enquire on WhatsApp" })).toBeTruthy()
  })

  it("when the dates cannot be loaded, offers the normal enquiry and does not claim there are none", async () => {
    const api = mockApi([], { "/batches": () => reply(500, {}) })
    renderTrek()
    await waitFor(() => expect(api.to("/batches")).toHaveLength(1))
    await act(async () => {})
    expect(screen.queryByText(/No dates open right now/)).toBeNull()
    expect(screen.getByRole("link", { name: "Enquire on WhatsApp" })).toBeTruthy()
  })

  it.each(["bharadsar-lake", "kanasar-lake"])("%s stays enquiry-only and asks for no dates", async slug => {
    const api = mockApi(BATCHES)
    renderTrek(slug)
    await act(async () => {})
    expect(api.to("/batches")).toHaveLength(0)
    expect(screen.queryByRole("heading", { name: "Book this trek" })).toBeNull()
  })

  it("sends a signed-out guest to log in and back to this trek", async () => {
    mockApi(BATCHES)
    renderTrek("churdhar", SIGNED_OUT)
    await heading()
    expect(screen.queryByRole("button", { name: "Pay Now" })).toBeNull()
    fireEvent.click(screen.getByRole("link", { name: "Log in to book" }))
    expect(screen.getByText("At /login from /treks/churdhar")).toBeTruthy()
  })
})

describe("Pay Now", () => {
  async function payFor(people: number) {
    renderTrek()
    await heading()
    setPeople(people)
    accept()
    fireEvent.click(payButton())
  }

  it("needs the policy accepted, and says when payments are in test mode", async () => {
    mockApi(BATCHES)
    renderTrek()
    await heading()
    expect(payButton().disabled).toBe(true)
    accept()
    expect(payButton().disabled).toBe(false)
    expect(await screen.findByText("Test mode: no real money is charged.")).toBeTruthy()
  })

  it("holds the seats without sending a price, opens the server's order, verifies and confirms", async () => {
    const api = mockApi(BATCHES)
    const opened = mockCheckout()
    await payFor(2)
    await waitFor(() => expect(opened).toHaveLength(1))

    expect(api.to("/api/trek-bookings")[0].body).toEqual({ batchId: 2, people: 2, phone: "9999999999" })
    expect(api.to("/create-order")[0].body).toEqual({ bookingId: 77 })
    expect(opened[0]).toMatchObject({ order_id: "order_1", amount: 1_100_000, currency: "INR", name: "Churdhar trek" })

    await act(async () =>
      opened[0].handler({ razorpay_payment_id: "pay_1", razorpay_order_id: "order_1", razorpay_signature: "sig" }),
    )
    expect(api.to("/verify")[0].body).toEqual({
      bookingId: 77,
      razorpay_order_id: "order_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: "sig",
    })
    expect(screen.getByText(/At \/booking\/success\/77/)).toBeTruthy()
  })

  it("does not announce success when the payment is not verified (for example the hold expired)", async () => {
    mockApi(BATCHES, { "/verify": () => reply(409, {}) })
    const opened = mockCheckout()
    await payFor(1)
    await waitFor(() => expect(opened).toHaveLength(1))
    await act(async () =>
      opened[0].handler({ razorpay_payment_id: "pay_1", razorpay_order_id: "order_1", razorpay_signature: "sig" }),
    )
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.custom).toHaveBeenCalled()
    expect(screen.getByText(/At \/my-bookings/)).toBeTruthy()
  })

  it("sends the guest to My Bookings when checkout is closed or the order cannot be created", async () => {
    mockApi(BATCHES)
    const opened = mockCheckout()
    await payFor(1)
    await waitFor(() => expect(opened).toHaveLength(1))
    act(() => opened[0].modal!.ondismiss!())
    expect(screen.getByText(/At \/my-bookings/)).toBeTruthy()
    cleanup()

    mockApi(BATCHES, { "/create-order": () => reply(500, {}) })
    await payFor(1)
    expect(await screen.findByText(/At \/my-bookings/)).toBeTruthy()
    expect(opened).toHaveLength(1)
  })

  it("shows the server's reason and reloads the seats when the booking is refused", async () => {
    const message = "Only 1 seat is left on this date"
    const api = mockApi(BATCHES, { "/api/trek-bookings": () => reply(409, { message, seatsLeft: 1 }) })
    const opened = mockCheckout()
    await payFor(2)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message))
    await waitFor(() => expect(api.to("/batches")).toHaveLength(2))
    expect(opened).toHaveLength(0)
    await waitFor(() => expect(payButton().disabled).toBe(false))
  })
})
