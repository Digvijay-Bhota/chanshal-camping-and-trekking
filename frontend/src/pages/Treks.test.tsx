import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import Treks, { TrekCard } from "./Treks"
import TrekDetail from "./TrekDetail"
import Footer from "../components/Footer"
import { TREKS } from "../config/treks"

// The number the brief asks for, spelled out so a wrong number in config fails a test.
const WHATSAPP_NUMBER = "917626998813"

afterEach(cleanup)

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

describe("trek data", () => {
  it("has 6 treks including Churdhar and Chanshal Pass, all marked as sample, with unique slugs", () => {
    expect(TREKS).toHaveLength(6)
    expect(TREKS.map((t) => t.slug)).toEqual(expect.arrayContaining(["churdhar", "chanshal-pass"]))
    expect(new Set(TREKS.map((t) => t.slug)).size).toBe(TREKS.length)
    expect(TREKS.every((t) => t.isSample)).toBe(true)
  })
})

describe("/treks list", () => {
  it("renders a card for every trek with a link to its detail page", () => {
    renderAt("/treks")

    for (const trek of TREKS) {
      expect(screen.getByRole("heading", { level: 2, name: trek.name })).toBeTruthy()
    }
    const links = screen.getAllByRole("link", { name: "View details" })
    expect(links.map((a) => a.getAttribute("href"))).toEqual(TREKS.map((t) => `/treks/${t.slug}`))
  })

  it("shows the Sample details badge on every sample card", () => {
    renderAt("/treks")
    expect(screen.getAllByText("Sample details")).toHaveLength(TREKS.length)
  })

  it("uses a gradient placeholder only for treks that have no image", () => {
    renderAt("/treks")
    expect(screen.getAllByTestId("trek-cover-placeholder")).toHaveLength(TREKS.filter((t) => !t.image).length)
  })

  it("shows the Churdhar cover photo from a file hosted in public/", () => {
    renderAt("/treks")
    const img = screen.getByRole("img", { name: "Churdhar" })
    expect(img.getAttribute("src")).toBe("/images/treks/churdhar-cover.webp")
    expect(TREKS.find((t) => t.slug === "churdhar")?.image).toBe("/images/treks/churdhar-cover.webp")
  })

  it("uses a compact h-24 header without an image, and keeps the Sample details badge", () => {
    renderAt("/treks")
    for (const placeholder of screen.getAllByTestId("trek-cover-placeholder")) {
      expect(placeholder.className).toContain("h-24")
      expect(placeholder.className).not.toContain("h-40")
    }
    expect(screen.getAllByText("Sample details")).toHaveLength(TREKS.length)
  })

  it("keeps the taller h-40 header for a trek that has an image", () => {
    const withImage = { ...TREKS[0], image: "/treks/churdhar.jpg" }
    render(
      <MemoryRouter>
        <TrekCard trek={withImage} />
      </MemoryRouter>,
    )
    expect(screen.getByRole("img", { name: withImage.name }).className).toContain("h-40")
  })

  it("sets the document title", () => {
    renderAt("/treks")
    expect(document.title).toMatch(/^Treks/)
  })
})

describe("/treks/:slug detail", () => {
  it("renders every field for a valid slug, with the sample note", () => {
    const trek = TREKS.find((t) => t.slug === "churdhar")!
    renderAt("/treks/churdhar")

    expect(screen.getByRole("heading", { level: 1, name: /Churdhar/ })).toBeTruthy()
    expect(screen.getByText("Sample details")).toBeTruthy()
    expect(screen.getByRole("note").textContent).toMatch(/placeholder/i)
    expect(screen.getByText(trek.summary)).toBeTruthy()
    expect(screen.getByText(new RegExp(trek.region))).toBeTruthy()
    expect(screen.getByText(trek.difficulty)).toBeTruthy()
    expect(screen.getByText(`${trek.distanceKm} km`)).toBeTruthy()
    expect(screen.getByText(`${trek.maxAltitudeM} m`)).toBeTruthy()
    expect(screen.getByText(trek.bestSeason)).toBeTruthy()
    for (const day of trek.itinerary) {
      expect(screen.getByText(`Day ${day.day}: ${day.title}`)).toBeTruthy()
    }
    const highlights = within(screen.getByRole("heading", { name: "Highlights" }).parentElement!)
    expect(highlights.getAllByRole("listitem")).toHaveLength(trek.highlights.length)
    const carry = within(screen.getByRole("heading", { name: "Things to carry" }).parentElement!)
    expect(carry.getAllByRole("listitem")).toHaveLength(trek.thingsToCarry.length)
    expect(document.title).toContain("Churdhar")
  })

  it("Enquire on WhatsApp opens wa.me with the number and the trek name", () => {
    renderAt("/treks/chanshal-pass")

    const link = screen.getByRole("link", { name: "Enquire on WhatsApp" })
    const url = new URL(link.getAttribute("href")!)
    expect(url.origin + url.pathname).toBe(`https://wa.me/${WHATSAPP_NUMBER}`)
    expect(url.searchParams.get("text")).toContain("Chanshal Pass")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toContain("noopener")
  })

  it("shows a friendly not-found with a link back to /treks for an unknown slug", () => {
    renderAt("/treks/does-not-exist")

    expect(screen.getByRole("heading", { name: "Trek not found" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Back to all treks" }).getAttribute("href")).toBe("/treks")
    expect(screen.queryByRole("link", { name: "Enquire on WhatsApp" })).toBeNull()
    expect(document.title).toMatch(/not found/i)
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
