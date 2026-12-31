import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import Receipt from "./Receipt"
import { AuthContext, type AuthContextType } from "../context/AuthContext"

const auth: AuthContextType = {
  user: { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" },
  isAuthenticated: true,
  loading: false,
  refreshUser: async () => {},
}

const PAID = {
  id: 11,
  name: "Test Guest",
  people: 3,
  quantity: null,
  priceOptionLabel: null,
  date: "2027-01-12",
  checkOut: "2027-01-14",
  days: 2,
  total: 5000,
  status: "confirmed",
  paymentStatus: "paid",
  paymentId: "pay_ABC123",
  amountPaid: 5000,
  camp: { name: "River Tents" },
}

function renderReceipt(booking: Record<string, unknown>) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [booking] })))
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={["/booking/receipt/11"]}>
        <Routes>
          <Route path="/booking/receipt/:bookingId" element={<Receipt />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

const value = (label: string) => screen.getByText(label).nextElementSibling!.textContent

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Receipt", () => {
  it("shows the paid booking's details and prints", async () => {
    const print = vi.fn()
    vi.stubGlobal("print", print)
    renderReceipt(PAID)
    await screen.findByText("Booking ID")

    expect(value("Booking ID")).toBe("#11")
    expect(value("Guest name")).toBe("Test Guest")
    expect(value("Stay")).toBe("River Tents")
    expect(value("Guests")).toBe("3")
    expect(screen.queryByText("Rooms")).toBeNull()
    expect(value("Check-in")).toBe("12 Jan 2027")
    expect(value("Check-out")).toBe("14 Jan 2027")
    expect(value("Nights")).toBe("2")
    expect(value("Amount paid")).toBe("₹5,000")
    expect(value("Payment ID")).toBe("pay_ABC123")
    expect(value("Status")).toBe("Confirmed · Paid")

    fireEvent.click(screen.getByRole("button", { name: "Print" }))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it("shows the number of rooms for a room booking", async () => {
    renderReceipt({ ...PAID, priceOptionLabel: "Room", quantity: 2 })
    await screen.findByText("Booking ID")
    expect(value("Rooms")).toBe("2")
  })

  it("has no rooms line for a tent booking", async () => {
    renderReceipt({ ...PAID, priceOptionLabel: "Tent 4+1", quantity: 2 })
    await screen.findByText("Booking ID")
    expect(screen.queryByText("Rooms")).toBeNull()
  })

  it("shows the start date and people for a trek booking, not nights or a check-out", async () => {
    renderReceipt({
      ...PAID,
      checkOut: "2027-01-13",
      days: 1,
      camp: { name: "Churdhar" },
      trek: { slug: "churdhar", name: "Churdhar", startDate: "2027-01-12" },
    })
    await screen.findByText("Booking ID")
    expect(value("Trek")).toBe("Churdhar")
    expect(value("Start date")).toBe("12 Jan 2027")
    expect(value("People")).toBe("3")
    expect(value("Amount paid")).toBe("₹5,000")
    for (const label of ["Stay", "Guests", "Check-in", "Check-out", "Nights"]) expect(screen.queryByText(label)).toBeNull()
  })

  it("shows a cancelled and refunded booking's status", async () => {
    renderReceipt({ ...PAID, status: "cancelled", paymentStatus: "refunded" })
    await screen.findByText("Booking ID")
    expect(value("Status")).toBe("Cancelled · Refunded")
  })

  it("has no receipt for an unpaid booking", async () => {
    renderReceipt({ ...PAID, status: "pending", paymentStatus: "unpaid" })
    await screen.findByText(/has not been paid/)
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull()
  })
})
