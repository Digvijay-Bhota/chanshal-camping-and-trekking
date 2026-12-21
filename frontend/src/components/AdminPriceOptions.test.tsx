import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import AdminPriceOptions from "./AdminPriceOptions"
import { validatePriceOptionForm, EMPTY_PRICE_OPTION_FORM } from "../utils/priceOptionForm"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { default: toast }
})

const SHARED = {
  id: 7,
  propertyId: 3,
  label: "Shared tent",
  description: "A bed in a shared tent",
  basis: "per_person",
  unitLabel: null,
  price: 750,
  maxGuestsPerUnit: null,
  isActive: true,
  sortOrder: 0,
  hasBookings: true,
}
const WHOLE_OFF = {
  ...SHARED,
  id: 8,
  label: "Whole tent",
  description: null,
  basis: "per_unit",
  unitLabel: "tent",
  price: 1500,
  maxGuestsPerUnit: 4,
  isActive: false,
  sortOrder: 1,
  hasBookings: false,
}

type Call = { url: string; method: string; body: Record<string, unknown> | null }

function mockApi(initial: unknown[], respond?: (call: Call) => { ok: boolean; status: number; json: unknown } | undefined) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      }
      calls.push(call)
      const custom = respond?.(call)
      if (custom) return { ok: custom.ok, status: custom.status, json: async () => custom.json }
      if (call.method === "GET") return { ok: true, status: 200, json: async () => initial }
      return { ok: true, status: 200, json: async () => ({ message: "Saved" }) }
    }),
  )
  return { writes: () => calls.filter(c => c.method !== "GET"), calls }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
const field = (name: RegExp | string) => screen.getByLabelText(name)

describe("admin Price options section", () => {
  it("lists the options of the property, inactive ones too, with status and price", async () => {
    mockApi([SHARED, WHOLE_OFF])
    render(<AdminPriceOptions propertyId={3} />)

    const items = await screen.findAllByRole("listitem")
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toContain("Shared tent")
    expect(items[0].textContent).toContain("Active")
    expect(items[0].textContent).toContain("₹750 per person per night")
    expect(items[1].textContent).toContain("Whole tent")
    expect(items[1].textContent).toContain("Inactive")
    expect(items[1].textContent).toContain("₹1,500 per tent per night, up to 4 people")
  })

  it("has no delete button", async () => {
    mockApi([SHARED, WHOLE_OFF])
    render(<AdminPriceOptions propertyId={3} />)
    await screen.findAllByRole("listitem")
    expect(screen.queryByRole("button", { name: /delete|remove/i })).toBeNull()
  })

  it("adds a per-person option", async () => {
    const api = mockApi([])
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add price option" }))

    type(field("Label *"), "  Shared tent ")
    type(field("Price (₹) *"), "750")
    fireEvent.click(screen.getByRole("button", { name: "Add option" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("POST")
    expect(api.writes()[0].url).toMatch(/\/api\/admin\/properties\/3\/price-options$/)
    expect(api.writes()[0].body).toEqual({
      label: "Shared tent",
      description: null,
      basis: "per_person",
      unitLabel: null,
      maxGuestsPerUnit: null,
      price: 750,
      sortOrder: 0,
    })
  })

  it("adds a per-tent option with its unit and size, and lists again afterwards", async () => {
    const api = mockApi([])
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add price option" }))

    type(field("Label *"), "Whole tent")
    type(field("Description"), "A private tent")
    type(field("Priced *"), "per_unit")
    type(field("Unit *"), "tent")
    type(field("Max guests per unit *"), "4")
    type(field("Price (₹) *"), "1500.50")
    type(field("Sort order"), "2")
    fireEvent.click(screen.getByRole("button", { name: "Add option" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].body).toEqual({
      label: "Whole tent",
      description: "A private tent",
      basis: "per_unit",
      unitLabel: "tent",
      maxGuestsPerUnit: 4,
      price: 1500.5,
      sortOrder: 2,
    })
    await waitFor(() => expect(api.calls.filter(c => c.method === "GET")).toHaveLength(2))
    expect(screen.queryByRole("form", { name: "Add price option" })).toBeNull()
  })

  it("shows validation messages and sends nothing while the form is invalid", async () => {
    const api = mockApi([])
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add price option" }))
    type(field("Priced *"), "per_unit")
    type(field("Price (₹) *"), "10.555")
    fireEvent.click(screen.getByRole("button", { name: "Add option" }))

    const alerts = screen.getAllByRole("alert").map(a => a.textContent)
    expect(alerts).toContain("Label is required")
    expect(alerts).toContain("Price must be a number greater than 0 with at most 2 decimal places")
    expect(alerts).toContain("Choose tent or room for a per-unit option")
    expect(alerts).toContain("Max guests per unit is required for a per-unit option")
    expect(field("Label *").getAttribute("aria-invalid")).toBe("true")
    expect(field("Label *").getAttribute("aria-describedby")).toBeTruthy()
    expect(api.writes()).toHaveLength(0)
  })

  it("hides the unit fields for a per-person option", async () => {
    mockApi([])
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add price option" }))

    expect(screen.queryByLabelText("Unit *")).toBeNull()
    expect(screen.queryByLabelText("Max guests per unit *")).toBeNull()
    type(field("Priced *"), "per_unit")
    expect(screen.getByLabelText("Unit *")).toBeTruthy()
  })

  it("edits an option with its values filled in, and switching to per person drops the unit fields", async () => {
    const api = mockApi([WHOLE_OFF])
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Edit Whole tent" }))

    expect((field("Label *") as HTMLInputElement).value).toBe("Whole tent")
    expect((field("Unit *") as HTMLSelectElement).value).toBe("tent")
    expect((field("Max guests per unit *") as HTMLInputElement).value).toBe("4")
    expect((field("Price (₹) *") as HTMLInputElement).value).toBe("1500")

    type(field("Price (₹) *"), "1800")
    type(field("Priced *"), "per_person")
    fireEvent.click(screen.getByRole("button", { name: "Save option" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("PATCH")
    expect(api.writes()[0].url).toMatch(/\/price-options\/8$/)
    expect(api.writes()[0].body).toMatchObject({
      basis: "per_person",
      unitLabel: null,
      maxGuestsPerUnit: null,
      price: 1800,
    })
  })

  it("deactivates an active option and activates an inactive one", async () => {
    const api = mockApi([SHARED, WHOLE_OFF])
    render(<AdminPriceOptions propertyId={3} />)

    fireEvent.click(await screen.findByRole("button", { name: "Deactivate Shared tent" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("PATCH")
    expect(api.writes()[0].url).toMatch(/\/price-options\/7\/status$/)
    expect(api.writes()[0].body).toEqual({ isActive: false })

    fireEvent.click(await screen.findByRole("button", { name: "Activate Whole tent" }))
    await waitFor(() => expect(api.writes()).toHaveLength(2))
    expect(api.writes()[1].url).toMatch(/\/price-options\/8\/status$/)
    expect(api.writes()[1].body).toEqual({ isActive: true })
  })

  it("shows the server's message when it refuses a save", async () => {
    mockApi([], call =>
      call.method === "POST" ? { ok: false, status: 400, json: { message: "Label is required" } } : undefined,
    )
    render(<AdminPriceOptions propertyId={3} />)
    fireEvent.click(await screen.findByRole("button", { name: "Add price option" }))
    type(field("Label *"), "Shared tent")
    type(field("Price (₹) *"), "750")
    fireEvent.click(screen.getByRole("button", { name: "Add option" }))

    const form = screen.getByRole("form", { name: "Add price option" })
    expect((await within(form).findByRole("alert")).textContent).toBe("Label is required")
  })

  it("offers a retry when the options cannot be loaded", async () => {
    mockApi([], call => (call.method === "GET" ? { ok: false, status: 500, json: {} } : undefined))
    render(<AdminPriceOptions propertyId={3} />)
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load price options")
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy()
  })

  it("gives its buttons a 44px minimum height and a visible focus ring", async () => {
    mockApi([SHARED])
    render(<AdminPriceOptions propertyId={3} />)
    for (const name of ["Add price option", "Edit Shared tent", "Deactivate Shared tent"]) {
      const button = await screen.findByRole("button", { name })
      expect(button.className).toContain("min-h-[44px]")
      expect(button.className).toContain("focus-visible:ring-2")
    }
  })
})

describe("validatePriceOptionForm", () => {
  const valid = { ...EMPTY_PRICE_OPTION_FORM, label: "Shared tent", price: "750" }

  it("accepts a valid per-person option and a valid tent option", () => {
    expect(validatePriceOptionForm(valid)).toEqual({})
    expect(
      validatePriceOptionForm({ ...valid, basis: "per_unit", unitLabel: "room", maxGuestsPerUnit: "2" }),
    ).toEqual({})
  })

  it.each([
    ["label too long", { label: "x".repeat(101) }, "label"],
    ["description too long", { description: "x".repeat(1001) }, "description"],
    ["price zero", { price: "0" }, "price"],
    ["price negative", { price: "-5" }, "price"],
    ["three decimals", { price: "1.234" }, "price"],
    ["price too large", { price: "100000000" }, "price"],
    ["size zero", { basis: "per_unit", unitLabel: "tent", maxGuestsPerUnit: "0" }, "maxGuestsPerUnit"],
    ["size fractional", { basis: "per_unit", unitLabel: "tent", maxGuestsPerUnit: "2.5" }, "maxGuestsPerUnit"],
    ["size over 100", { basis: "per_unit", unitLabel: "tent", maxGuestsPerUnit: "101" }, "maxGuestsPerUnit"],
    ["sort order fractional", { sortOrder: "1.5" }, "sortOrder"],
    ["sort order empty", { sortOrder: "" }, "sortOrder"],
  ] as const)("rejects %s", (_name, change, key) => {
    expect(validatePriceOptionForm({ ...valid, ...change } as typeof valid)[key]).toBeTruthy()
  })
})
