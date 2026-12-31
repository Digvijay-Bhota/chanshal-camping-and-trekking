import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import AdminPropertyImages from "./AdminPropertyImages"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
  return { default: toast }
})

const ORIGINAL = { id: null, src: "/images/camps/main.webp", alt: "River Tents", sortOrder: 0 }
const A = { id: 11, src: "/images/camps/a.webp", alt: "River Tents - photo 2", sortOrder: 1 }
const B = { id: 12, src: "https://cdn.example.com/b.jpg", alt: "Dining tent", sortOrder: 2 }
const C = { id: 13, src: "/images/camps/c.webp", alt: "Campfire", sortOrder: 3 }

type Call = { url: string; method: string; body: Record<string, unknown> | null }
type Reply = { ok: boolean; status: number; json: unknown }

function mockApi(initial: unknown, respond?: (call: Call) => Reply | undefined) {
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
      return { ok: true, status: 200, json: async () => ({ message: "Saved", images: initial }) }
    }),
  )
  return { writes: () => calls.filter(c => c.method !== "GET") }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

describe("admin Photos section", () => {
  it("lists the main photo (read-only) then the added photos, each with its image and alt text", async () => {
    mockApi([ORIGINAL, A, B])
    render(<AdminPropertyImages propertyId={3} />)

    const items = await screen.findAllByRole("listitem")
    expect(items).toHaveLength(3)
    expect(items[0].textContent).toContain("Main photo")
    expect(within(items[0]).queryByRole("button")).toBeNull()
    expect(within(items[0]).getByRole("img").getAttribute("alt")).toBe("River Tents")
    expect(within(items[1]).getByRole("img").getAttribute("loading")).toBe("lazy")
    expect((screen.getByLabelText("Alt text for photo 3") as HTMLInputElement).value).toBe("Dining tent")
  })

  it("says so when there are no photos, and when loading fails it offers to try again", async () => {
    mockApi([])
    render(<AdminPropertyImages propertyId={3} />)
    expect(await screen.findByText(/No photos yet/)).toBeTruthy()
    cleanup()

    mockApi(null, () => ({ ok: false, status: 500, json: {} }))
    render(<AdminPropertyImages propertyId={3} />)
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load photos")
  })

  it("adds a photo by address with alt text, then clears the form", async () => {
    const api = mockApi([ORIGINAL], call =>
      call.method === "POST"
        ? { ok: true, status: 201, json: { message: "Image added", images: [ORIGINAL, A] } }
        : undefined,
    )
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })

    type(screen.getByLabelText(/Photo address/), " /images/camps/a.webp ")
    type(screen.getByLabelText(/Alt text \(what/), "Tents in snow")
    fireEvent.click(screen.getByRole("button", { name: "Add photo" }))

    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0]).toMatchObject({
      url: expect.stringContaining("/api/admin/properties/3/images"),
      method: "POST",
      body: { imageUrl: "/images/camps/a.webp", altText: "Tents in snow" },
    })
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2))
    expect((screen.getByLabelText(/Photo address/) as HTMLInputElement).value).toBe("")
  })

  it("refuses an unsafe address without calling the server", async () => {
    const api = mockApi([ORIGINAL])
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })

    for (const bad of ["javascript:alert(1)", "data:text/html;base64,AAA", "http://example.com/a.jpg", ""]) {
      type(screen.getByLabelText(/Photo address/), bad)
      fireEvent.click(screen.getByRole("button", { name: "Add photo" }))
      expect((await screen.findByRole("alert")).textContent).toContain("https://")
    }
    expect(api.writes()).toHaveLength(0)
  })

  it("shows the server's own message when it refuses a photo", async () => {
    mockApi([ORIGINAL], call =>
      call.method === "POST" ? { ok: false, status: 400, json: { message: "A property can have at most 20 added photos" } } : undefined,
    )
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })
    type(screen.getByLabelText(/Photo address/), "/images/camps/a.webp")
    fireEvent.click(screen.getByRole("button", { name: "Add photo" }))
    expect((await screen.findByRole("alert")).textContent).toBe("A property can have at most 20 added photos")
  })

  it("moves a photo later and earlier by sending the full new order", async () => {
    const api = mockApi([ORIGINAL, A, B, C])
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })

    // The first added photo cannot go earlier, the last cannot go later.
    expect((screen.getByRole("button", { name: "Move photo 2 earlier" }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole("button", { name: "Move photo 4 later" }) as HTMLButtonElement).disabled).toBe(true)

    fireEvent.click(screen.getByRole("button", { name: "Move photo 2 later" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0]).toMatchObject({ method: "PUT", body: { imageIds: [12, 11, 13] } })
    expect(api.writes()[0].url).toContain("/images/order")

    fireEvent.click(screen.getByRole("button", { name: "Move photo 4 earlier" }))
    await waitFor(() => expect(api.writes()).toHaveLength(2))
    expect(api.writes()[1].body).toEqual({ imageIds: [11, 13, 12] })
  })

  it("saves edited alt text for one photo, and refuses an over-long one", async () => {
    const api = mockApi([ORIGINAL, A])
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })

    const save = screen.getByRole("button", { name: "Save alt text for photo 2" }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    type(screen.getByLabelText("Alt text for photo 2"), "x".repeat(201))
    fireEvent.click(save)
    expect((await screen.findByRole("alert")).textContent).toContain("200")
    expect(api.writes()).toHaveLength(0)

    type(screen.getByLabelText("Alt text for photo 2"), "  Tents in the snow ")
    fireEvent.click(save)
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0]).toMatchObject({ method: "PATCH", body: { altText: "Tents in the snow" } })
    expect(api.writes()[0].url).toContain("/images/11")
  })

  it("deletes only after a confirmation, and Keep cancels", async () => {
    const api = mockApi([ORIGINAL, A, B])
    render(<AdminPropertyImages propertyId={3} />)
    await screen.findByText("Main photo", { exact: false })

    fireEvent.click(screen.getByRole("button", { name: "Delete photo 2" }))
    fireEvent.click(screen.getByRole("button", { name: "Keep" }))
    expect(api.writes()).toHaveLength(0)

    fireEvent.click(screen.getByRole("button", { name: "Delete photo 2" }))
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }))
    await waitFor(() => expect(api.writes()).toHaveLength(1))
    expect(api.writes()[0].method).toBe("DELETE")
    expect(api.writes()[0].url).toContain("/images/11")
  })
})
