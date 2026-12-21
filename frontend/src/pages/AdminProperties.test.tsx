import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import AdminProperties from "./AdminProperties"
import { bookedOptionText } from "../utils/pricing"
import { validatePropertyExtras, usableContactPhone, whatsappUrlFor } from "../utils/contactPhone"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { default: toast }
})

// Obviously fake numbers: tests must never carry a real one.
const FAKE_PHONE = "+910000000000"

const property = (extra: Record<string, unknown> = {}) => ({
  id: 3,
  name: "River Tents",
  description: "Tents by the river",
  propertyType: "camp",
  location: "Test Location",
  pricePerNight: 1000,
  priceBasis: "per_person",
  rating: 4.5,
  imageUrl: "https://example.com/tents.webp",
  isActive: true,
  timings: null,
  contactPhone: null,
  ...extra,
})

type Call = { url: string; method: string; body: Record<string, unknown> | null }

function mockApi(properties: unknown[]) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      calls.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      if (url.endsWith("/api/admin/properties") && method === "GET") {
        return { ok: true, status: 200, json: async () => properties }
      }
      if (url.endsWith("/price-options")) return { ok: true, status: 200, json: async () => [] }
      if (method === "POST") return { ok: true, status: 201, json: async () => ({ message: "Created" }) }
      return { ok: true, status: 200, json: async () => ({ message: "Updated" }) }
    }),
  )
  return { writes: () => calls.filter(c => c.method === "POST" || (c.method === "PATCH" && !c.url.includes("/price-options"))) }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

async function openAdd() {
  render(<AdminProperties />)
  fireEvent.click(await screen.findByRole("button", { name: /Add New Camp/ }))
  return screen.getByRole("heading", { name: /Add New Camp/ }).closest("div")!.parentElement!
}

async function openEdit() {
  render(<AdminProperties />)
  fireEvent.click(await screen.findByRole("button", { name: /Edit/ }))
  const form = (await screen.findByRole("heading", { name: /Edit Property/ })).closest("div")!.parentElement!
  return form
}

describe("admin property forms: Image URL, Timings, Contact phone", () => {
  it("has Image URL, Timings and Contact phone in the create form, with the helper text", async () => {
    mockApi([])
    const form = await openAdd()
    expect(within(form).getByLabelText("Image URL")).toBeTruthy()
    const timings = within(form).getByLabelText("Timings") as HTMLTextAreaElement
    expect(timings.tagName).toBe("TEXTAREA")
    expect(timings.getAttribute("maxlength")).toBe("500")
    expect(within(form).getByLabelText("Contact phone")).toBeTruthy()
    expect(within(form).getByText("Digits only, for example +919876543210")).toBeTruthy()
  })

  it("has the same three fields in the edit form, filled from the property", async () => {
    mockApi([property({ timings: "Check-in 2 pm", contactPhone: FAKE_PHONE })])
    const form = await openEdit()
    expect((within(form).getByLabelText("Image URL") as HTMLInputElement).value).toBe("https://example.com/tents.webp")
    expect((within(form).getByLabelText("Timings") as HTMLTextAreaElement).value).toBe("Check-in 2 pm")
    expect((within(form).getByLabelText("Contact phone") as HTMLInputElement).value).toBe(FAKE_PHONE)
  })

  it("sends timings and contactPhone when creating", async () => {
    const api = mockApi([])
    const form = await openAdd()
    type(within(form).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    type(within(form).getByLabelText("Timings"), "  Check-in 2 pm  ")
    type(within(form).getByLabelText("Contact phone"), ` ${FAKE_PHONE} `)
    fireEvent.click(within(form).getByRole("button", { name: "Create Property" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body).toMatchObject({ timings: "Check-in 2 pm", contactPhone: FAKE_PHONE })
  })

  it("sends null for empty Timings and Contact phone when creating, so they stay clear", async () => {
    const api = mockApi([])
    const form = await openAdd()
    type(within(form).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    fireEvent.click(within(form).getByRole("button", { name: "Create Property" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body).toMatchObject({ timings: null, contactPhone: null })
  })

  it("clears timings and contact phone with null when the edit form values are emptied", async () => {
    const api = mockApi([property({ timings: "Check-in 2 pm", contactPhone: FAKE_PHONE })])
    const form = await openEdit()
    type(within(form).getByLabelText("Timings"), "")
    type(within(form).getByLabelText("Contact phone"), "  ")
    fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("PATCH")
    expect(api.writes()[0].body).toMatchObject({
      timings: null,
      contactPhone: null,
      imageUrl: "https://example.com/tents.webp",
    })
  })

  it("refuses an invalid contact phone with a message and sends nothing", async () => {
    const api = mockApi([property()])
    const form = await openEdit()
    type(within(form).getByLabelText("Contact phone"), "98765 43210")
    fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))

    const alert = await within(form).findByRole("alert")
    expect(alert.textContent).toBe("Contact phone must be 10 to 15 digits with an optional leading +")
    expect(within(form).getByLabelText("Contact phone").getAttribute("aria-invalid")).toBe("true")
    expect(api.writes()).toHaveLength(0)
  })

  it("refuses timings longer than 500 characters with a message and sends nothing", async () => {
    const api = mockApi([property()])
    const form = await openEdit()
    // maxLength stops typing past 500, so set an over-long value the way a paste or old data could.
    const timings = within(form).getByLabelText("Timings") as HTMLTextAreaElement
    type(timings, "x".repeat(501))
    fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))

    const alert = await within(form).findByRole("alert")
    expect(alert.textContent).toBe("Timings must be at most 500 characters")
    expect(api.writes()).toHaveLength(0)
  })
})

describe("contact phone and booked-option helpers", () => {
  it("applies the backend rule: 10 to 15 digits, optional leading +", () => {
    expect(validatePropertyExtras("", "")).toEqual({})
    expect(validatePropertyExtras("", FAKE_PHONE)).toEqual({})
    expect(validatePropertyExtras("", "0000000000")).toEqual({})
    expect(validatePropertyExtras("", "000000000").contactPhone).toBeTruthy() // 9 digits
    expect(validatePropertyExtras("", "+0000000000000000").contactPhone).toBeTruthy() // 16 digits
    expect(validatePropertyExtras("", "+91 0000000000").contactPhone).toBeTruthy()
    expect(validatePropertyExtras("", "0000-000000").contactPhone).toBeTruthy()
    expect(validatePropertyExtras("x".repeat(500), "")).toEqual({})
    expect(validatePropertyExtras("x".repeat(501), "").timings).toBeTruthy()
  })

  it("builds links from a usable number only", () => {
    expect(usableContactPhone(` ${FAKE_PHONE} `)).toBe(FAKE_PHONE)
    expect(usableContactPhone("not a number")).toBeNull()
    expect(usableContactPhone(null)).toBeNull()
    expect(whatsappUrlFor(FAKE_PHONE)).toBe("https://wa.me/910000000000")
  })

  it("writes what was booked", () => {
    expect(bookedOptionText("Tent 4+1", 2)).toBe("Tent 4+1 x 2")
    expect(bookedOptionText("Shared tent", null)).toBe("Shared tent")
    expect(bookedOptionText(null, null)).toBe("")
    expect(bookedOptionText(undefined, undefined)).toBe("")
  })
})
