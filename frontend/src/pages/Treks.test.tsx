import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import Treks, { TrekCard } from "./Treks"
import TrekDetail, { TrekDetailView } from "./TrekDetail"
import Footer from "../components/Footer"
import { SAFETY_LINE, TREKS, type Trek } from "../config/treks"
import { writeCampsCache } from "../utils/campsCache"
import type { Camp } from "./Home"

// The number the brief asks for, spelled out so a wrong number in config fails a test.
const WHATSAPP_NUMBER = "917626998813"

const SLUGS = [
  "churdhar",
  "chanshal-pass",
  "chandranahan-lake",
  "buran-ghati",
  "rupin-pass",
  "bharadsar-lake",
  "kanasar-lake",
]
const THIN = ["bharadsar-lake", "kanasar-lake"]
const FULL = SLUGS.filter((slug) => !THIN.includes(slug))
const trekOf = (slug: string) => TREKS.find((t) => t.slug === slug)!

// Every photo file shipped in public/, as the URL the site serves it at.
const PHOTO_FILES = Object.keys(import.meta.glob("../../public/images/treks/**/*.webp")).map((path) =>
  path.replace("../../public", ""),
)

const camp = (id: number, name: string): Camp => ({
  id,
  name,
  location: "Test Location",
  price: 1000,
  rating: 0,
  image: null,
})
const CAMPS = [camp(41, "Bijat Maharaj Camp"), camp(57, "Hotel SSS (The Chanshal Retreat)")]

const respondWith = (body: unknown, ok = true) =>
  vi.fn(async (_url: string, _init?: RequestInit) => ({ ok, json: async () => body }) as Response)

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal("fetch", respondWith(CAMPS))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/treks" element={<Treks />} />
        <Route path="/treks/:slug" element={<TrekDetail />} />
      </Routes>
    </MemoryRouter>,
  )
}

const sectionHeadings = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent)
// Lets the stubbed camps request and its state update finish.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("trek data", () => {
  it("has the 7 treks, in order", () => {
    expect(TREKS.map((t) => t.slug)).toEqual(SLUGS)
  })

  it("points every photo at a file in public/, and ships no unused photo", () => {
    const used = TREKS.flatMap((t) => t.photos ?? []).flatMap((p) => [p.src, p.thumb])
    expect([...used].sort()).toEqual([...PHOTO_FILES].sort())
  })

  it("has no photos yet for three treks, and alt text on every photo", () => {
    expect(TREKS.filter((t) => !t.photos).map((t) => t.slug)).toEqual(["chanshal-pass", "buran-ghati", "kanasar-lake"])
    for (const photo of TREKS.flatMap((t) => t.photos ?? [])) expect(photo.alt.length).toBeGreaterThan(10)
  })

  it("gives snow gear to Rupin Pass and Buran Ghati only, and no gear to the lake pages", () => {
    const withSnowGear = TREKS.filter((t) => t.thingsToCarry?.some((i) => /microspikes/.test(i))).map((t) => t.slug)
    expect(withSnowGear).toEqual(["buran-ghati", "rupin-pass"])
    expect(TREKS.filter((t) => t.thingsToCarry).map((t) => t.slug)).toEqual(FULL)
  })
})

describe("/treks list", () => {
  it("renders a card for every trek, in order, with a link to its detail page", () => {
    renderAt("/treks")

    expect(sectionHeadings()).toEqual(TREKS.map((t) => t.name))
    const links = screen.getAllByRole("link", { name: "View details" })
    expect(links.map((a) => a.getAttribute("href"))).toEqual(SLUGS.map((slug) => `/treks/${slug}`))
  })

  it("shows the cover photo, or Photos coming soon when there is none", () => {
    renderAt("/treks")
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("src"))).toEqual(
      TREKS.flatMap((t) => (t.photos ? [t.photos[0].src] : [])),
    )
    expect(screen.getAllByText("Photos coming soon")).toHaveLength(TREKS.filter((t) => !t.photos).length)
  })

  it("uses a compact header without a photo and a taller one with it", () => {
    const { container } = render(
      <MemoryRouter>
        <TrekCard trek={trekOf("churdhar")} />
        <TrekCard trek={trekOf("buran-ghati")} />
      </MemoryRouter>,
    )
    expect(container.querySelector("img")!.className).toContain("h-40")
    expect(screen.getByTestId("photo-placeholder").parentElement!.className).toContain("h-24")
  })

  it("sets the document title", () => {
    renderAt("/treks")
    expect(document.title).toMatch(/^Treks/)
  })
})

describe("/treks/:slug detail", () => {
  it("renders the facts and sections in blog order", async () => {
    const trek = trekOf("churdhar")
    renderAt("/treks/churdhar")
    await screen.findByRole("link", { name: /View stay/ })

    expect(screen.getByRole("heading", { level: 1, name: "Churdhar" })).toBeTruthy()
    for (const value of [trek.difficulty, trek.duration, trek.distance, trek.maxAltitude, trek.bestSeason]) {
      expect(screen.getByText(value!)).toBeTruthy()
    }
    expect(sectionHeadings()).toEqual([
      "Why go",
      "Day by day",
      "Best time",
      "Things to carry",
      "Stay near this trek",
      "Interested? Enquire on WhatsApp",
    ])
    expect(document.title).toContain("Churdhar")

    // Quick facts, intro, gallery, then the highlights.
    const order = [
      screen.getByText(trek.maxAltitude!),
      screen.getByText(trek.intro[0]),
      screen.getByRole("region", { name: "Churdhar photo gallery" }),
      screen.getByRole("heading", { name: "Why go" }),
    ]
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it.each(SLUGS)("%s has the approximate note, the safety line and the enquiry text", (slug) => {
    renderAt(`/treks/${slug}`)
    expect(screen.getByRole("note").textContent).toBe(
      "Details are approximate and based on public trek guides. Your guide confirms the exact route, timings and price when you enquire.",
    )
    expect(screen.getByText(SAFETY_LINE)).toBeTruthy()
    expect(
      screen.getByText(
        "Treks are arranged on enquiry. Message us on WhatsApp to talk about dates, group size and price.",
      ),
    ).toBeTruthy()
    expect(screen.getByText("Enquire to plan this trek with local guides.")).toBeTruthy()

    const url = new URL(screen.getByRole("link", { name: "Enquire on WhatsApp" }).getAttribute("href")!)
    expect(url.origin + url.pathname).toBe(`https://wa.me/${WHATSAPP_NUMBER}`)
    expect(url.searchParams.get("text")).toContain(trekOf(slug).name)
  })

  it.each(SLUGS)("%s has no booking or Pay Now button and no price", async (slug) => {
    renderAt(`/treks/${slug}`)
    await settle()

    const controls = [...screen.queryAllByRole("button"), ...screen.queryAllByRole("link")]
    for (const control of controls) {
      const name = `${control.getAttribute("aria-label") ?? ""} ${control.textContent}`
      // Stay property names are not actions; the only booking link allowed is the stay card's.
      expect(name).not.toMatch(/\bbook\b|book now|pay now/i)
    }
    const stayLinks = screen.queryAllByRole("link").filter((a) => a.getAttribute("href")!.startsWith("/booking"))
    expect(stayLinks).toHaveLength(trekOf(slug).stayPropertyName ? 1 : 0)
    expect(document.body.textContent).not.toMatch(/₹|per person|seats/i)
  })

  it.each(["/treks", ...SLUGS.map((s) => `/treks/${s}`)])("%s has no filler wording", (path) => {
    renderAt(path)
    const labels = [...document.body.querySelectorAll("[alt], [aria-label]")].map(
      (el) => `${el.getAttribute("alt")} ${el.getAttribute("aria-label")}`,
    )
    expect(`${document.body.textContent} ${labels.join(" ")}`).not.toMatch(
      /placeholder|sample details|to be confirmed/i,
    )
  })

  it.each(THIN)("%s shows only the intro, gallery and enquiry", (slug) => {
    renderAt(`/treks/${slug}`)
    const trek = trekOf(slug)

    expect(screen.getByText(trek.intro[0])).toBeTruthy()
    expect(
      screen.getByText("For experienced trekkers only, with local guides and the permission of local people."),
    ).toBeTruthy()
    expect(sectionHeadings()).toEqual(["Interested? Enquire on WhatsApp"])
    expect(screen.queryByRole("region", { name: `${trek.name} photo gallery` }) !== null).toBe(Boolean(trek.photos))
    expect(screen.queryAllByRole("listitem")).toHaveLength(trek.photos?.length ?? 0)
    expect(document.querySelector("dl")).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("hides every fact and section that has no data", () => {
    const bare: Trek = { slug: "bare", name: "Bare Trek", intro: ["Only an intro."], highlights: [], itinerary: [] }
    render(
      <MemoryRouter>
        <TrekDetailView trek={bare} />
      </MemoryRouter>,
    )
    expect(sectionHeadings()).toEqual(["Interested? Enquire on WhatsApp"])
    expect(document.querySelector("dl, dt, dd, ul, ol")).toBeNull()
    expect(screen.queryByText(/📍/)).toBeNull()
  })

  it("shows only the facts it has", () => {
    const partial: Trek = { slug: "partial", name: "Partial", intro: ["Intro."], distance: "About 5 km" }
    render(
      <MemoryRouter>
        <TrekDetailView trek={partial} />
      </MemoryRouter>,
    )
    expect([...document.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Distance"])
  })

  it("lists only the known days and says the full plan comes later", () => {
    renderAt("/treks/rupin-pass")
    const timeline = screen.getByRole("heading", { name: "Day by day" }).parentElement!
    expect(within(timeline).getAllByRole("listitem").map((li) => li.querySelector("p")!.textContent)).toEqual([
      "Day 1: Shimla to Jiskun by road",
      "Day 2: Jiskun to Jakha village",
      "Day 6: Upper Waterfall camp over Rupin Pass to Ronti Gad",
    ])
    expect(screen.getByText("The full day plan is fixed with your guide when you enquire.")).toBeTruthy()
  })

  it("does not add that line to a complete itinerary", () => {
    renderAt("/treks/churdhar")
    expect(screen.queryByText(/full day plan/)).toBeNull()
  })

  it("shows a friendly not-found with a link back to /treks for an unknown slug", () => {
    renderAt("/treks/sample-ridge-trek")

    expect(screen.getByRole("heading", { name: "Trek not found" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Back to all treks" }).getAttribute("href")).toBe("/treks")
    expect(screen.queryByRole("link", { name: "Enquire on WhatsApp" })).toBeNull()
    expect(document.title).toMatch(/not found/i)
  })
})

describe("trek gallery", () => {
  const trek = trekOf("rupin-pass")
  const shots = trek.photos!
  const gallery = () => screen.getByRole("region", { name: "Rupin Pass photo gallery" })
  const opener = () => within(gallery()).getByRole("button", { name: /full screen/ })
  const shown = (element: HTMLElement) => element.querySelector("img")!.getAttribute("src")
  const open = () => {
    renderAt("/treks/rupin-pass")
    fireEvent.click(opener())
    return screen.getByRole("dialog", { name: "Rupin Pass photos" })
  }
  const press = (key: string, shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key, shiftKey })

  it("changes the main photo when a thumbnail is clicked, and lazy-loads thumbnails", () => {
    renderAt("/treks/rupin-pass")
    expect(shown(opener())).toBe(shots[0].src)

    const third = within(gallery()).getByRole("button", { name: `Show photo 3 of ${shots.length}` })
    fireEvent.click(third)
    expect(shown(opener())).toBe(shots[2].src)
    expect(third.getAttribute("aria-current")).toBe("true")
    expect(third.querySelector("img")!.getAttribute("loading")).toBe("lazy")
    expect(shown(third)).toBe(shots[2].thumb)
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("opens full screen with focus inside, and returns focus on close", () => {
    const dialog = open()
    expect(shown(dialog)).toBe(shots[0].src)
    expect(dialog.getAttribute("aria-modal")).toBe("true")
    const close = within(dialog).getByRole("button", { name: "Close" })
    expect(document.activeElement).toBe(close)
    expect(document.body.style.overflow).toBe("hidden")

    fireEvent.click(close)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(opener())
    expect(document.body.style.overflow).toBe("")
  })

  it("closes on Escape", () => {
    open()
    press("Escape")
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(opener())
  })

  it("moves with the arrow keys and the buttons, wrapping at both ends", () => {
    const dialog = open()
    press("ArrowRight")
    expect(shown(dialog)).toBe(shots[1].src)
    press("ArrowLeft")
    press("ArrowLeft")
    expect(shown(dialog)).toBe(shots.at(-1)!.src)
    fireEvent.click(within(dialog).getByRole("button", { name: "Next photo" }))
    expect(shown(dialog)).toBe(shots[0].src)
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous photo" }))
    expect(shown(dialog)).toBe(shots.at(-1)!.src)
  })

  it("moves on a sideways swipe, not on a tap or a vertical drag", () => {
    const dialog = open()
    const swipe = (dx: number, dy = 0) => {
      fireEvent.touchStart(dialog, { touches: [{ clientX: 200, clientY: 200 }] })
      fireEvent.touchEnd(dialog, { changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] })
    }
    swipe(-120)
    expect(shown(dialog)).toBe(shots[1].src)
    swipe(120)
    expect(shown(dialog)).toBe(shots[0].src)
    swipe(10)
    swipe(-60, 200)
    expect(shown(dialog)).toBe(shots[0].src)
  })

  it("keeps Tab focus inside the dialog", () => {
    const dialog = open()
    const [close, previous, next] = within(dialog).getAllByRole("button")
    press("Tab", true)
    expect(document.activeElement).toBe(next)
    press("Tab")
    expect(document.activeElement).toBe(close)
    press("Tab")
    expect(document.activeElement).toBe(previous)
  })

  it("is not shown for a trek without photos", () => {
    renderAt("/treks/buran-ghati")
    expect(screen.queryByRole("region", { name: /photo gallery/ })).toBeNull()
    expect(screen.getByText("Photos coming soon")).toBeTruthy()
  })
})

describe("stay near this trek", () => {
  it.each([
    ["churdhar", "Bijat Maharaj Camp", "/booking/41"],
    ["chanshal-pass", "Hotel SSS (The Chanshal Retreat)", "/booking/57"],
  ])("%s links to the booking page of %s, found by name", async (slug, name, href) => {
    renderAt(`/treks/${slug}`)

    const link = await screen.findByRole("link", { name: `View stay: ${name}` })
    expect(link.getAttribute("href")).toBe(href)
    expect(screen.getByText("Stay near the start and book online.")).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls[0][0]).toMatch(/\/api\/camps$/)
  })

  it.each([
    ["the property is not in the list", respondWith([camp(1, "Another Camp")])],
    ["the request fails", respondWith({ message: "down" }, false)],
  ])("shows no card when %s", async (_, fetchStub) => {
    vi.stubGlobal("fetch", fetchStub)
    renderAt("/treks/churdhar")
    await settle()
    expect(fetchStub).toHaveBeenCalled()
    expect(screen.queryByRole("heading", { name: "Stay near this trek" })).toBeNull()
  })

  it("removes a cached card when the live list no longer has the property", async () => {
    writeCampsCache(CAMPS)
    vi.stubGlobal("fetch", respondWith([]))
    renderAt("/treks/churdhar")
    expect(screen.getByRole("heading", { name: "Stay near this trek" })).toBeTruthy()
    await settle()
    expect(screen.queryByRole("heading", { name: "Stay near this trek" })).toBeNull()
  })

  it("is on no other trek page", async () => {
    for (const slug of SLUGS.filter((s) => s !== "churdhar" && s !== "chanshal-pass")) {
      renderAt(`/treks/${slug}`)
      await settle()
      expect(screen.queryByRole("heading", { name: "Stay near this trek" })).toBeNull()
      cleanup()
    }
  })
})

describe("footer", () => {
  it("links to /treks", () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    )
    expect(screen.getByRole("link", { name: "Treks" }).getAttribute("href")).toBe("/treks")
  })
})
