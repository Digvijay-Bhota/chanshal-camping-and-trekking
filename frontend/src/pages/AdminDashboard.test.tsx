import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import AdminDashboard from "./AdminDashboard"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { default: toast }
})

const booking = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  userId: 1,
  propertyId: 3,
  checkIn: "2027-02-10",
  checkOut: "2027-02-11",
  guests: 2,
  totalAmount: 3000,
  status: "confirmed",
  paymentStatus: "paid",
  user: { id: 1, name: "Test Guest", email: "g@example.com", phone: null },
  camp: { id: 3, name: "River Tents", location: "Test Location", price: 1000, rating: 4, image: null },
  ...extra,
})

function mockApi(bookings: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url.includes("/api/admin/bookings") ? bookings : []),
    })),
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function renderDashboard(bookings: unknown[]) {
  mockApi(bookings)
  render(
    <MemoryRouter>
      <AdminDashboard />
    </MemoryRouter>,
  )
  await waitFor(() => expect(screen.getAllByText("Test Guest").length).toBeGreaterThan(0))
}

describe("Admin bookings list: what was booked", () => {
  it("shows the price option and 'x quantity' on a tent booking", async () => {
    await renderDashboard([booking(1, { priceOptionLabel: "Tent 4+1", quantity: 2 })])
    expect(screen.getByTestId("booked-option").textContent).toContain("Tent 4+1 x 2")
  })

  it("shows only the label when there is no quantity", async () => {
    await renderDashboard([booking(1, { priceOptionLabel: "Shared tent", quantity: null })])
    const text = screen.getByTestId("booked-option").textContent ?? ""
    expect(text).toContain("Shared tent")
    expect(text).not.toContain(" x ")
  })

  it("shows nothing extra when both are null or absent", async () => {
    await renderDashboard([booking(1, { priceOptionLabel: null, quantity: null }), booking(2)])
    expect(screen.queryByTestId("booked-option")).toBeNull()
  })
})

describe("Admin bookings list: trek bookings", () => {
  it("shows the trek and its start date without a check-out or a property location", async () => {
    await renderDashboard([
      booking(1, {
        propertyId: null,
        trek: { slug: "churdhar", name: "Churdhar", batchId: 4 },
        camp: { id: null, name: "Churdhar", location: "", price: 4500, rating: 0, image: null },
      }),
    ])
    expect(screen.getByText("Churdhar")).toBeTruthy()
    expect(screen.getByText("2027-02-10").nextElementSibling!.textContent).toBe("Trek start")
    expect(screen.queryByText(/2027-02-11/)).toBeNull()
  })
})
