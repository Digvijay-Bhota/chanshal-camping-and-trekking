import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import toast from "react-hot-toast"
import AdminTreks from "./AdminTreks"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { default: toast }
})

const BATCH = {
  id: 4,
  trekSlug: "rupin-pass",
  startDate: "2099-05-10",
  pricePerPerson: 12000,
  maxSeats: 15,
  status: "open",
  seatsBooked: 6,
  seatsHeld: 2,
  seatsLeft: 7,
}

function mockApi(batches: unknown[], save: { status: number; body: unknown } = { status: 200, body: { message: "ok" } }) {
  const writes: { method: string; url: string; body: unknown }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method) {
        writes.push({ method: init.method, url: url.replace(/^.*\/api/, "/api"), body: JSON.parse(init.body as string) })
        return { ok: save.status < 400, status: save.status, json: async () => save.body }
      }
      return { ok: true, status: 200, json: async () => batches }
    }),
  )
  return writes
}

const fill = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const priceInput = () => screen.getByLabelText(/Price per person/) as HTMLInputElement

beforeEach(() => vi.stubGlobal("scrollTo", vi.fn()))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("Admin: Manage Treks", () => {
  it("lists batches with the seats booked and held", async () => {
    mockApi([BATCH])
    render(<AdminTreks />)
    const row = (await screen.findByText("Rupin Pass, 10 May 2099")).closest("li")!
    expect(row.textContent).toContain("₹12,000 per person · Open")
    expect(row.textContent).toContain("6 of 15 seats booked, 2 held (not paid yet)")
  })

  it("offers only the treks that take online booking and creates a batch", async () => {
    const writes = mockApi([])
    render(<AdminTreks />)
    await screen.findByText(/No batches yet/)
    const options = within(screen.getByLabelText("Trek")).getAllByRole("option").map(o => o.getAttribute("value"))
    expect(options).toEqual(["churdhar", "chanshal-pass", "chandranahan-lake", "buran-ghati", "rupin-pass"])

    fill("Trek", "buran-ghati")
    fill("Start date", "2099-06-01")
    fill(/Price per person/, "9500")
    fill("Seats", "12")
    fireEvent.click(screen.getByRole("button", { name: "Create batch" }))
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
    expect(writes).toEqual([
      {
        method: "POST",
        url: "/api/admin/trek-batches",
        body: { trekSlug: "buran-ghati", startDate: "2099-06-01", pricePerPerson: 9500, maxSeats: 12 },
      },
    ])
    await waitFor(() => expect(priceInput().value).toBe(""))
  })

  it("edits a batch, keeping the form when the server refuses", async () => {
    const writes = mockApi([BATCH], { status: 409, body: { message: "8 seats are already taken; seats cannot be fewer" } })
    render(<AdminTreks />)
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }))
    expect((screen.getByLabelText("Trek") as HTMLSelectElement).disabled).toBe(true)
    fill("Seats", "5")
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("8 seats are already taken; seats cannot be fewer"))
    expect(writes).toEqual([
      {
        method: "PATCH",
        url: "/api/admin/trek-batches/4",
        body: { startDate: "2099-05-10", pricePerPerson: 12000, maxSeats: 5 },
      },
    ])
    expect(priceInput().value).toBe("12000")
  })

  it.each([
    ["open", "Close", "closed"],
    ["closed", "Reopen", "open"],
  ])("an %s batch has a %s button", async (status, label, next) => {
    const writes = mockApi([{ ...BATCH, status }])
    render(<AdminTreks />)
    fireEvent.click(await screen.findByRole("button", { name: label }))
    await waitFor(() => expect(writes).toEqual([{ method: "PATCH", url: "/api/admin/trek-batches/4", body: { status: next } }]))
  })
})
