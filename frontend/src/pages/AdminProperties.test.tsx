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
  capacity: 6,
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
      if (url.endsWith("/images")) return { ok: true, status: 200, json: async () => [] }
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

  it("has a Photos section in the edit form that loads this property's photos", async () => {
    const api = mockApi([property()])
    await openEdit()
    expect(await screen.findByRole("heading", { name: "Photos" })).toBeTruthy()
    expect(await screen.findByText(/No photos yet/)).toBeTruthy()
    expect(screen.getByRole("form", { name: "Add photo" })).toBeTruthy()
    expect(api.writes()).toHaveLength(0)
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

const CAPACITY_HELP =
  "Total people the property can hold per night. A tent or room uses its full size: a 4-person tent counts as 4."

describe("admin property forms: Capacity", () => {
  it("has a labelled Capacity field in the create form, defaulting to 10, with the helper text", async () => {
    mockApi([])
    const form = await openAdd()
    const field = within(form).getByLabelText("Capacity (people per night)") as HTMLInputElement
    expect(field.type).toBe("number")
    expect(field.value).toBe("10")
    expect(field.className).toContain("min-h-[44px]")
    expect(within(form).getByText(CAPACITY_HELP)).toBeTruthy()
  })

  it("has the Capacity field in the edit form, filled from the property", async () => {
    mockApi([property({ capacity: 24 })])
    const form = await openEdit()
    expect((within(form).getByLabelText("Capacity (people per night)") as HTMLInputElement).value).toBe("24")
    expect(within(form).getByText(CAPACITY_HELP)).toBeTruthy()
  })

  it("sends capacity as a number when creating", async () => {
    const api = mockApi([])
    const form = await openAdd()
    type(within(form).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    fireEvent.click(within(form).getByRole("button", { name: "Create Property" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body?.capacity).toBe(10)

    cleanup()
    const api2 = mockApi([])
    const form2 = await openAdd()
    type(within(form2).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form2).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    type(within(form2).getByLabelText("Capacity (people per night)"), "1000")
    fireEvent.click(within(form2).getByRole("button", { name: "Create Property" }))

    await waitFor(() => expect(api2.writes()).toHaveLength(1))
    expect(api2.writes()[0].body?.capacity).toBe(1000)
  })

  it("sends capacity as a number when updating", async () => {
    const api = mockApi([property({ capacity: 6 })])
    const form = await openEdit()
    fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("PATCH")
    expect(api.writes()[0].body?.capacity).toBe(6)
  })

  it("sends an edited capacity as a number when updating", async () => {
    const api = mockApi([property({ capacity: 6 })])
    const form = await openEdit()
    type(within(form).getByLabelText("Capacity (people per night)"), "8")
    fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body?.capacity).toBe(8)
  })

  it.each(["", "0", "-3", "1001", "2.5", "abc"])(
    "flags %j inline and sends nothing",
    async value => {
      const api = mockApi([property()])
      const form = await openEdit()
      const field = within(form).getByLabelText("Capacity (people per night)")
      type(field, value)
      fireEvent.click(within(form).getByRole("button", { name: "Save Changes" }))

      const alert = await within(form).findByRole("alert")
      expect(alert.textContent).toBe("Capacity must be a whole number from 1 to 1000")
      expect(field.getAttribute("aria-invalid")).toBe("true")
      expect(api.writes()).toHaveLength(0)
    },
  )

  it("also refuses an invalid capacity in the create form", async () => {
    const api = mockApi([])
    const form = await openAdd()
    type(within(form).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    type(within(form).getByLabelText("Capacity (people per night)"), "0")
    fireEvent.click(within(form).getByRole("button", { name: "Create Property" }))

    expect(await within(form).findByRole("alert")).toBeTruthy()
    expect(api.writes()).toHaveLength(0)
  })

  it("shows no error for a valid capacity, including the limits 1 and 1000", async () => {
    mockApi([property()])
    const form = await openEdit()
    const field = within(form).getByLabelText("Capacity (people per night)")
    for (const ok of ["1", "1000", "10"]) {
      type(field, ok)
      expect(within(form).queryByRole("alert")).toBeNull()
    }
  })

  it("shows 'Capacity: N' on each property in the list", async () => {
    mockApi([property({ id: 3, capacity: 6 }), property({ id: 4, name: "Hill Stay", capacity: 30 })])
    render(<AdminProperties />)
    expect(await screen.findByText("Capacity: 6")).toBeTruthy()
    expect(screen.getByText("Capacity: 30")).toBeTruthy()
  })
})

// jsdom does no layout, so these check the classes that cap the height and allow scrolling.
describe("admin property forms: Rating on create", () => {
  async function createWith(rating: string | null) {
    const api = mockApi([])
    const form = await openAdd()
    const field = within(form).getByLabelText("Rating (0 to 5, optional)") as HTMLInputElement
    expect(field.value).toBe("")
    type(within(form).getByPlaceholderText("e.g. Chanshal Meadow Camp"), "New Camp")
    type(within(form).getByPlaceholderText("e.g. Chanshal Valley"), "Test Location")
    if (rating !== null) type(field, rating)
    fireEvent.click(within(form).getByRole("button", { name: "Create Property" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    return api.writes()[0].body!
  }

  it("sends no rating when the admin enters none", async () => {
    expect(await createWith(null)).not.toHaveProperty("rating")
  })

  it("sends the rating the admin enters", async () => {
    expect(await createWith("3.5")).toMatchObject({ rating: 3.5 })
  })
})

describe("admin property modals: scrolling on short screens", () => {
  it.each([
    ["Add", openAdd, "Create Property"],
    ["Edit", openEdit, "Save Changes"],
  ])("caps the %s modal at the screen height and scrolls inside it", async (_name, open, submit) => {
    mockApi([property()])
    const panel = await open()
    expect(panel.className).toContain("max-h-[90vh]")
    expect(panel.className).toContain("overflow-y-auto")
    expect(panel.contains(screen.getByRole("button", { name: submit }))).toBe(true)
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
