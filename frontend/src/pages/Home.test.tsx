import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom"
import Home from "./Home"
import StayTypeFilter from "../components/StayTypeFilter"
import { parseStayFilter, stayKindOf } from "../utils/stayType"

const camp = (id: number, name: string, propertyType?: string) => ({
  id,
  name,
  price: 1000 + id,
  priceBasis: "per_person",
  ...(propertyType === undefined ? {} : { propertyType }),
  location: "Test Location",
  rating: 4,
  image: "",
})

const MIXED = [
  camp(1, "River Tents", "tent"),
  camp(2, "Hill Homestay", "homestay"),
  camp(3, "Meadow Camp", "Camp"), // admin form default value; counts as a tent
  camp(4, "Valley Lodge", "lodge"),
]

function mockCamps(data: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => data })),
  )
}

// Shows the current URL query and gives the test a browser-style back button.
function Probe() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <div>
      <span data-testid="search">{location.search}</span>
      <button onClick={() => navigate(-1)}>history back</button>
    </div>
  )
}

async function renderHome(url = "/") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Home />
      <Probe />
    </MemoryRouter>,
  )
  await screen.findByRole("group", { name: "Filter by stay type" }).catch(() => undefined)
  await screen.findByTestId("search")
  // Wait for the list (or its replacement) instead of the loading skeleton.
  await vi.waitFor(() => expect(document.querySelector(".animate-pulse")).toBeNull())
}

// Card names inside the camps list only (the Events section below has its own headings).
const names = () =>
  within(document.getElementById("camps")!)
    .queryAllByRole("heading", { level: 2 })
    .map((h) => h.textContent)
const chip = (label: RegExp) => screen.getByRole("button", { name: label })

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn())
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("stay type helpers", () => {
  it("classifies property_type values", () => {
    expect(stayKindOf("tent")).toBe("tent")
    expect(stayKindOf(" Tents ")).toBe("tent")
    expect(stayKindOf("CAMP")).toBe("tent")
    expect(stayKindOf("homestay")).toBe("stay")
    expect(stayKindOf("lodge")).toBe("stay")
    expect(stayKindOf("")).toBe("stay")
    expect(stayKindOf(undefined)).toBe("stay")
  })

  it("parses the URL value, falling back to all", () => {
    expect(parseStayFilter("tent")).toBe("tent")
    expect(parseStayFilter("stay")).toBe("stay")
    expect(parseStayFilter("TENT")).toBe("tent")
    expect(parseStayFilter("banana")).toBe("all")
    expect(parseStayFilter("")).toBe("all")
    expect(parseStayFilter(null)).toBe("all")
  })
})

describe("Home stay-type filter", () => {
  it("shows chips with counts and every property by default", async () => {
    mockCamps(MIXED)
    await renderHome()

    expect(chip(/^All \(4\)$/).getAttribute("aria-pressed")).toBe("true")
    expect(chip(/^Stays \(2\)$/).getAttribute("aria-pressed")).toBe("false")
    expect(chip(/^Tents \(2\)$/).getAttribute("aria-pressed")).toBe("false")
    expect(names()).toEqual(["River Tents", "Hill Homestay", "Meadow Camp", "Valley Lodge"])
  })

  it("filters with the chips and writes the choice to the URL", async () => {
    mockCamps(MIXED)
    await renderHome()

    fireEvent.click(chip(/^Tents/))
    expect(names()).toEqual(["River Tents", "Meadow Camp"])
    expect(screen.getByTestId("search").textContent).toBe("?type=tent")
    expect(chip(/^Tents/).getAttribute("aria-pressed")).toBe("true")

    fireEvent.click(chip(/^Stays/))
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"])
    expect(screen.getByTestId("search").textContent).toBe("?type=stay")

    fireEvent.click(chip(/^All/))
    expect(names()).toHaveLength(4)
    expect(screen.getByTestId("search").textContent).toBe("")
  })

  it("reads the filter from the URL on load", async () => {
    mockCamps(MIXED)
    await renderHome("/?type=stay")

    expect(chip(/^Stays/).getAttribute("aria-pressed")).toBe("true")
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"])
  })

  it("the back button restores the previous filter", async () => {
    mockCamps(MIXED)
    await renderHome()

    fireEvent.click(chip(/^Tents/))
    fireEvent.click(chip(/^Stays/))
    fireEvent.click(screen.getByText("history back"))

    expect(screen.getByTestId("search").textContent).toBe("?type=tent")
    expect(names()).toEqual(["River Tents", "Meadow Camp"])
  })

  it("an unknown ?type= value falls back to All", async () => {
    mockCamps(MIXED)
    await renderHome("/?type=banana")

    expect(chip(/^All/).getAttribute("aria-pressed")).toBe("true")
    expect(names()).toHaveLength(4)
  })

  it("shows a friendly empty state when a type has no properties, and Show all recovers", async () => {
    mockCamps([camp(1, "Hill Homestay", "homestay")])
    await renderHome("/?type=tent")

    // Only one kind exists, so there is nothing to filter between: no chip row, but the empty state
    // and its Show all button still work.
    expect(screen.queryByRole("group", { name: "Filter by stay type" })).toBeNull()
    expect(screen.getByTestId("camps-empty").textContent).toContain("No tents are available right now.")
    expect(names()).toEqual([])

    fireEvent.click(screen.getByRole("button", { name: "Show all" }))
    expect(screen.queryByTestId("camps-empty")).toBeNull()
    expect(names()).toEqual(["Hill Homestay"])
    expect(screen.getByTestId("search").textContent).toBe("")
  })

  it("hides the whole chip row when only one kind has items", async () => {
    mockCamps([camp(1, "Hill Homestay", "homestay"), camp(2, "Valley Lodge", "lodge")])
    await renderHome()

    expect(screen.queryByRole("group", { name: "Filter by stay type" })).toBeNull()
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"])
  })

  it("keeps the Sample price label and per-person/per-room wording on cards", async () => {
    mockCamps(MIXED)
    await renderHome("/?type=tent")

    expect(screen.getAllByText("Sample price")).toHaveLength(2)
    expect(screen.getAllByText("per person per night")).toHaveLength(2)
  })

  it("hides the chips and ignores ?type= when the API does not send propertyType", async () => {
    mockCamps([camp(1, "Old API Camp"), camp(2, "Old API Stay")])
    await renderHome("/?type=tent")

    expect(screen.queryByRole("group", { name: "Filter by stay type" })).toBeNull()
    expect(names()).toEqual(["Old API Camp", "Old API Stay"])
  })
})

describe("StayTypeFilter visibility", () => {
  const noop = () => undefined
  const row = () => screen.queryByRole("group", { name: "Filter by stay type" })

  it("renders every chip when both kinds have items", () => {
    render(<StayTypeFilter value="all" counts={{ all: 3, stay: 2, tent: 1 }} onChange={noop} />)
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["All (3)", "Stays (2)", "Tents (1)"])
  })

  it("hides the row when a kind has zero items, even if that kind is the active one", () => {
    // One kind with items means nothing to choose between. The active-but-empty chip is not kept
    // either, because the page shows its own empty state with a Show all button instead.
    const { rerender } = render(<StayTypeFilter value="all" counts={{ all: 3, stay: 3, tent: 0 }} onChange={noop} />)
    expect(row()).toBeNull()
    rerender(<StayTypeFilter value="tent" counts={{ all: 3, stay: 3, tent: 0 }} onChange={noop} />)
    expect(row()).toBeNull()
  })

  it("hides the row when there are no items at all", () => {
    render(<StayTypeFilter value="all" counts={{ all: 0, stay: 0, tent: 0 }} onChange={noop} />)
    expect(row()).toBeNull()
  })
})
