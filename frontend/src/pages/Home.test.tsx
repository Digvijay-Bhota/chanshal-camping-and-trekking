import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import bookingSource from "./Booking.tsx?raw";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import Home from "./Home";
import StayTypeFilter from "../components/StayTypeFilter";
import { TREKS, trekTagline } from "../config/treks";
import { CAMPS_CACHE_KEY, CAMPS_CACHE_MAX_AGE_MS } from "../utils/campsCache";
import { parseStayFilter, stayKindOf } from "../utils/stayType";

const camp = (id: number, name: string, propertyType?: string) => ({
  id,
  name,
  price: 1000 + id,
  priceBasis: "per_person",
  ...(propertyType === undefined ? {} : { propertyType }),
  location: "Test Location",
  rating: 4,
  image: "/images/test.webp",
});

const MIXED = [
  camp(1, "River Tents", "tent"),
  camp(2, "Hill Homestay", "homestay"),
  camp(3, "Meadow Camp", "Camp"), // admin form default value; counts as a tent
  camp(4, "Valley Lodge", "lodge"),
];

function mockCamps(data: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => data })),
  );
}

// Shows the current URL query and gives the test a browser-style back button.
function Probe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <div>
      <span data-testid="search">{location.search}</span>
      <button onClick={() => navigate(-1)}>history back</button>
    </div>
  );
}

async function renderHome(url = "/") {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Home />
      <Probe />
    </MemoryRouter>,
  );
  await screen
    .findByRole("group", { name: "Filter by stay type" })
    .catch(() => undefined);
  await screen.findByTestId("search");
  // Wait for the list (or its replacement) instead of the loading skeleton.
  await vi.waitFor(() =>
    expect(document.querySelector(".animate-pulse")).toBeNull(),
  );
}

// Card names inside the camps list only (the Events section below has its own headings).
const names = () =>
  within(document.getElementById("camps")!)
    .queryAllByRole("heading", { level: 2 })
    .map((h) => h.textContent);
const chip = (label: RegExp) => screen.getByRole("button", { name: label });

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
  localStorage.clear(); // the list is cached between visits; start every test cold
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("stay type helpers", () => {
  it("classifies property_type values", () => {
    expect(stayKindOf("tent")).toBe("tent");
    expect(stayKindOf(" Tents ")).toBe("tent");
    expect(stayKindOf("CAMP")).toBe("tent");
    expect(stayKindOf("homestay")).toBe("stay");
    expect(stayKindOf("lodge")).toBe("stay");
    expect(stayKindOf("")).toBe("stay");
    expect(stayKindOf(undefined)).toBe("stay");
  });

  it("parses the URL value, falling back to all", () => {
    expect(parseStayFilter("tent")).toBe("tent");
    expect(parseStayFilter("stay")).toBe("stay");
    expect(parseStayFilter("TENT")).toBe("tent");
    expect(parseStayFilter("banana")).toBe("all");
    expect(parseStayFilter("")).toBe("all");
    expect(parseStayFilter(null)).toBe("all");
  });
});

describe("Home stay-type filter", () => {
  it("shows chips with counts and every property by default", async () => {
    mockCamps(MIXED);
    await renderHome();

    expect(chip(/^All \(4\)$/).getAttribute("aria-pressed")).toBe("true");
    expect(chip(/^Stays \(2\)$/).getAttribute("aria-pressed")).toBe("false");
    expect(chip(/^Tents \(2\)$/).getAttribute("aria-pressed")).toBe("false");
    expect(names()).toEqual([
      "River Tents",
      "Hill Homestay",
      "Meadow Camp",
      "Valley Lodge",
    ]);
  });

  it("filters with the chips and writes the choice to the URL", async () => {
    mockCamps(MIXED);
    await renderHome();

    fireEvent.click(chip(/^Tents/));
    expect(names()).toEqual(["River Tents", "Meadow Camp"]);
    expect(screen.getByTestId("search").textContent).toBe("?type=tent");
    expect(chip(/^Tents/).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(chip(/^Stays/));
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"]);
    expect(screen.getByTestId("search").textContent).toBe("?type=stay");

    fireEvent.click(chip(/^All/));
    expect(names()).toHaveLength(4);
    expect(screen.getByTestId("search").textContent).toBe("");
  });

  it("reads the filter from the URL on load", async () => {
    mockCamps(MIXED);
    await renderHome("/?type=stay");

    expect(chip(/^Stays/).getAttribute("aria-pressed")).toBe("true");
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"]);
  });

  it("the back button restores the previous filter", async () => {
    mockCamps(MIXED);
    await renderHome();

    fireEvent.click(chip(/^Tents/));
    fireEvent.click(chip(/^Stays/));
    fireEvent.click(screen.getByText("history back"));

    expect(screen.getByTestId("search").textContent).toBe("?type=tent");
    expect(names()).toEqual(["River Tents", "Meadow Camp"]);
  });

  it("an unknown ?type= value falls back to All", async () => {
    mockCamps(MIXED);
    await renderHome("/?type=banana");

    expect(chip(/^All/).getAttribute("aria-pressed")).toBe("true");
    expect(names()).toHaveLength(4);
  });

  it("shows a friendly empty state when a type has no properties, and Show all recovers", async () => {
    mockCamps([camp(1, "Hill Homestay", "homestay")]);
    await renderHome("/?type=tent");

    // Only one kind exists, so there is nothing to filter between: no chip row, but the empty state
    // and its Show all button still work.
    expect(
      screen.queryByRole("group", { name: "Filter by stay type" }),
    ).toBeNull();
    expect(screen.getByTestId("camps-empty").textContent).toContain(
      "No tents are available right now.",
    );
    expect(names()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(screen.queryByTestId("camps-empty")).toBeNull();
    expect(names()).toEqual(["Hill Homestay"]);
    expect(screen.getByTestId("search").textContent).toBe("");
  });

  it("hides the whole chip row when only one kind has items", async () => {
    mockCamps([
      camp(1, "Hill Homestay", "homestay"),
      camp(2, "Valley Lodge", "lodge"),
    ]);
    await renderHome();

    expect(
      screen.queryByRole("group", { name: "Filter by stay type" }),
    ).toBeNull();
    expect(names()).toEqual(["Hill Homestay", "Valley Lodge"]);
  });

  it("keeps the per-person/per-room wording on cards and no longer marks prices as samples", async () => {
    mockCamps(MIXED);
    await renderHome("/?type=tent");

    expect(screen.queryByText(/sample price/i)).toBeNull();
    expect(screen.getAllByText("per person per night")).toHaveLength(2);
  });

  it("hides the chips and ignores ?type= when the API does not send propertyType", async () => {
    mockCamps([camp(1, "Old API Camp"), camp(2, "Old API Stay")]);
    await renderHome("/?type=tent");

    expect(
      screen.queryByRole("group", { name: "Filter by stay type" }),
    ).toBeNull();
    expect(names()).toEqual(["Old API Camp", "Old API Stay"]);
  });
});

describe("StayTypeFilter visibility", () => {
  const noop = () => undefined;
  const row = () =>
    screen.queryByRole("group", { name: "Filter by stay type" });

  it("renders every chip when both kinds have items", () => {
    render(
      <StayTypeFilter
        value="all"
        counts={{ all: 3, stay: 2, tent: 1 }}
        onChange={noop}
      />,
    );
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "All (3)",
      "Stays (2)",
      "Tents (1)",
    ]);
  });

  it("hides the row when a kind has zero items, even if that kind is the active one", () => {
    // One kind with items means nothing to choose between. The active-but-empty chip is not kept
    // either, because the page shows its own empty state with a Show all button instead.
    const { rerender } = render(
      <StayTypeFilter
        value="all"
        counts={{ all: 3, stay: 3, tent: 0 }}
        onChange={noop}
      />,
    );
    expect(row()).toBeNull();
    rerender(
      <StayTypeFilter
        value="tent"
        counts={{ all: 3, stay: 3, tent: 0 }}
        onChange={noop}
      />,
    );
    expect(row()).toBeNull();
  });

  it("hides the row when there are no items at all", () => {
    render(
      <StayTypeFilter
        value="all"
        counts={{ all: 0, stay: 0, tent: 0 }}
        onChange={noop}
      />,
    );
    expect(row()).toBeNull();
  });
});

// A request we resolve or reject by hand, to test the in-between states.
function deferredFetch() {
  let resolve!: (data: unknown[]) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<unknown[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const fetchMock = vi.fn(async () => ({ ok: true, json: () => promise }));
  vi.stubGlobal("fetch", fetchMock);
  return { resolve, reject, fetchMock };
}

const WAKING =
  "Waking up our server. This can take a few seconds on the first visit.";

describe("Home slow first load", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows 2 skeleton cards while the list is loading", () => {
    deferredFetch();
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    expect(screen.getAllByTestId("camp-skeleton")).toHaveLength(2);
  });

  it("shows the waking-up message (role=status) only after 4 seconds, and removes it when the list arrives", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { resolve } = deferredFetch();
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );

    // The live region exists from the start (so screen readers will announce it) but is empty.
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.queryByText(WAKING)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("status").textContent).toBe(WAKING);

    await act(async () => {
      resolve([camp(1, "River Tents", "tent")]);
    });
    expect(screen.queryByText(WAKING)).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "River Tents" }),
    ).toBeTruthy();
  });

  it("does not show the waking-up message when the list arrives in time", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { resolve } = deferredFetch();
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    await act(async () => {
      resolve([camp(1, "River Tents", "tent")]);
    });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByText(WAKING)).toBeNull();
  });
});

// Lets pending promises settle, then moves the (fake) clock forward and lets the work it triggers settle.
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("Home load failure", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a friendly message and a Retry button that loads the list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The first request and both quiet automatic retries fail; the manual Retry then succeeds.
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [camp(1, "River Tents", "tent")],
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    await advance(3000 + 6000);

    const error = screen.getByTestId("camps-error");
    expect(error.textContent).toContain("We couldn't load our camps just now");
    expect(error.textContent).not.toContain("Failed to fetch"); // no raw error text for visitors
    expect(screen.queryAllByTestId("camp-skeleton")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advance(0);

    expect(
      screen.getByRole("heading", { level: 2, name: "River Tents" }),
    ).toBeTruthy();
    expect(screen.queryByTestId("camps-error")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("treats a non-OK response as a failure too", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => ({}) })),
    );
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("Home quiet auto-retry", () => {
  const ok = (data: unknown[]) => ({
    ok: true,
    status: 200,
    json: async () => data,
  });
  const http = (status: number) => ({
    ok: false,
    status,
    json: async () => ({}),
  });
  const networkError = () => new TypeError("Failed to fetch");
  const renderPlain = () =>
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
  const noErrorShown = () => {
    expect(screen.queryByTestId("camps-error")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("succeeds on the 2nd attempt after 3s without ever showing the error", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(ok([camp(1, "River Tents", "tent")]));
    vi.stubGlobal("fetch", fetchMock);
    renderPlain();

    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    noErrorShown();
    // Still loading, and the waking-up message is already up while the retry is pending.
    expect(screen.getAllByTestId("camp-skeleton")).toHaveLength(2);
    expect(screen.getByRole("status").textContent).toBe(WAKING);

    await advance(2999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    noErrorShown();

    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      screen.getByRole("heading", { level: 2, name: "River Tents" }),
    ).toBeTruthy();
    noErrorShown();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("succeeds on the 3rd attempt after a further 6s, retrying a 5xx too, without showing the error", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(http(503))
      .mockResolvedValueOnce(ok([camp(1, "River Tents", "tent")]));
    vi.stubGlobal("fetch", fetchMock);
    renderPlain();

    await advance(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    noErrorShown();
    expect(screen.getByRole("status").textContent).toBe(WAKING); // kept visible across the retries

    await advance(5999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    noErrorShown();

    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      screen.getByRole("heading", { level: 2, name: "River Tents" }),
    ).toBeTruthy();
    noErrorShown();
  });

  it("shows the error and Retry only after the 3rd failure, and stops retrying", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(http(500))
      .mockRejectedValue(networkError());
    vi.stubGlobal("fetch", fetchMock);
    renderPlain();

    await advance(3000 + 5999);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    noErrorShown();

    await advance(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("camps-error").textContent).toContain(
      "We couldn't load our camps just now",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryAllByTestId("camp-skeleton")).toHaveLength(0);

    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(3); // no fourth automatic attempt
  });

  it("does not retry a 404: the error shows straight away", async () => {
    const fetchMock = vi.fn(async () => http(404));
    vi.stubGlobal("fetch", fetchMock);
    renderPlain();

    await advance(0);
    expect(screen.getByTestId("camps-error")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();

    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears the pending retry timer on unmount", async () => {
    const fetchMock = vi.fn().mockRejectedValue(networkError());
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = renderPlain();

    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBeGreaterThan(0); // the 3s retry is waiting

    unmount();
    expect(vi.getTimerCount()).toBe(0);

    await advance(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a manual Retry starts a fresh cycle and cancels any timer from the old one", async () => {
    const fetchMock = vi.fn().mockRejectedValue(networkError());
    vi.stubGlobal("fetch", fetchMock);
    renderPlain();

    await advance(3000 + 6000);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await advance(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    noErrorShown(); // quiet again: the new cycle gets its own retries
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    await advance(3000 + 6000);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(screen.getByTestId("camps-error")).toBeTruthy();
  });
});

describe("Home cached list (stale-while-revalidate)", () => {
  const seed = (camps: unknown[], savedAt = Date.now()) =>
    localStorage.setItem(CAMPS_CACHE_KEY, JSON.stringify({ savedAt, camps }));
  const renderPlain = () =>
    render(
      <MemoryRouter>
        <Home />
      </MemoryRouter>,
    );
  const cardNames = () => names();

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders cached cards instantly, then replaces them with the live response", async () => {
    seed([camp(1, "Cached Tents", "tent"), camp(2, "Cached Stay", "homestay")]);
    const { resolve } = deferredFetch();
    renderPlain();

    // No await: the cards are in the very first render, before the request has answered.
    expect(cardNames()).toEqual(["Cached Tents", "Cached Stay"]);
    expect(screen.queryAllByTestId("camp-skeleton")).toHaveLength(0);
    expect(screen.getByText("₹1001")).toBeTruthy();

    await act(async () => {
      resolve([
        { ...camp(1, "Live Tents", "tent"), price: 2500 },
        camp(2, "Cached Stay", "homestay"),
      ]);
    });
    expect(cardNames()).toEqual(["Live Tents", "Cached Stay"]);
    expect(screen.getByText("₹2500")).toBeTruthy();
    expect(screen.queryByText("₹1001")).toBeNull();
  });

  it("writes the live response to the versioned cache key", async () => {
    mockCamps(MIXED);
    await renderHome();

    const stored = JSON.parse(localStorage.getItem(CAMPS_CACHE_KEY)!);
    expect(CAMPS_CACHE_KEY).toMatch(/:v\d+$/);
    expect(stored.camps.map((c: { name: string }) => c.name)).toEqual(
      MIXED.map((c) => c.name),
    );
    expect(Math.abs(stored.savedAt - Date.now())).toBeLessThan(5000);
  });

  it("ignores a cache older than 24 hours", () => {
    seed(
      [camp(1, "Old Tents", "tent")],
      Date.now() - CAMPS_CACHE_MAX_AGE_MS - 1000,
    );
    deferredFetch();
    renderPlain();

    expect(cardNames()).toEqual([]);
    expect(screen.getAllByTestId("camp-skeleton")).toHaveLength(2);
  });

  it("ignores an entry saved under another version, and corrupt or malformed entries", () => {
    localStorage.setItem(
      "chanshal:camps:v0",
      JSON.stringify({ savedAt: Date.now(), camps: [camp(1, "Old Shape")] }),
    );
    localStorage.setItem(CAMPS_CACHE_KEY, "{not json");
    deferredFetch();
    const { unmount } = renderPlain();
    expect(cardNames()).toEqual([]);
    unmount();

    seed([{ id: "x", name: 5 }]);
    renderPlain();
    expect(cardNames()).toEqual([]);
  });

  it("keeps working when localStorage throws on every call", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    mockCamps(MIXED);
    await renderHome();

    expect(names()).toHaveLength(4);
  });

  it("keeps the cached cards and offers Retry when the refresh fails", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    seed([camp(1, "Cached Tents", "tent")]);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    renderPlain();
    await advance(3000 + 6000);

    expect(screen.getByTestId("camps-error").textContent).toContain(
      "last saved list",
    );
    expect(cardNames()).toEqual(["Cached Tents"]);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("clears the cache when the live list is empty", async () => {
    seed([camp(1, "Cached Tents", "tent")]);
    mockCamps([]);
    await renderHome();

    expect(localStorage.getItem(CAMPS_CACHE_KEY)).toBeNull();
    expect(screen.getByTestId("camps-empty")).toBeTruthy();
  });

  it("the booking page does not read the list cache", () => {
    // Prices and availability on /booking/:id must be live. Guard against someone wiring the cache in.
    expect(bookingSource).not.toContain("campsCache");
    expect(bookingSource).not.toContain("localStorage");
  });
});

describe("Home treks teaser and booking steps", () => {
  it("lists up to 3 treks from config with difficulty, duration and a link to /treks", async () => {
    mockCamps(MIXED);
    await renderHome();

    const section = screen.getByRole("region", { name: "Treks" });
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    TREKS.slice(0, 3).forEach((trek, i) => {
      expect(
        within(items[i]).getByRole("heading", { level: 3, name: trek.name }),
      ).toBeTruthy();
      expect(items[i].textContent).toContain(trekTagline(trek));
    });
    expect(
      within(section)
        .getByRole("link", { name: "See all treks" })
        .getAttribute("href"),
    ).toBe("/treks");
  });

  it("shows a photo (or the coming-soon tile) on each trek card, and links the card to its trek page", async () => {
    mockCamps(MIXED);
    await renderHome();

    const section = screen.getByRole("region", { name: "Treks" });
    const items = within(section).getAllByRole("listitem");
    TREKS.slice(0, 3).forEach((trek, i) => {
      expect(within(items[i]).getByRole("link").getAttribute("href")).toBe(
        `/treks/${trek.slug}`,
      );
      const cover = trek.photos?.[0];
      if (cover) {
        const img = within(items[i]).getByRole("img");
        expect(img.getAttribute("src")).toBe(cover.thumb);
        expect(img.getAttribute("alt")).toBe(cover.alt);
      } else {
        expect(within(items[i]).getByTestId("photo-placeholder")).toBeTruthy();
      }
    });
  });

  it("explains booking in 3 steps and links to the cancellation policy", async () => {
    mockCamps(MIXED);
    await renderHome();

    const section = screen.getByRole("region", { name: "How booking works" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(3);
    expect(
      within(section)
        .getByRole("link", { name: /cancellation and refund policy/i })
        .getAttribute("href"),
    ).toBe("/cancellation-policy");
  });
});

describe("Home basics: alt text and tap targets", () => {
  it("gives every property image descriptive alt text", async () => {
    mockCamps(MIXED);
    await renderHome();

    const images = within(document.getElementById("camps")!).getAllByRole(
      "img",
    );
    expect(images).toHaveLength(4);
    expect(images.map((img) => img.getAttribute("alt"))).toEqual(
      MIXED.map((c) => `Photo of ${c.name} in Test Location`),
    );
  });

  it("renders Book as a single link to the booking page with a 44px minimum size", async () => {
    mockCamps(MIXED);
    await renderHome();

    const book = screen.getByRole("link", { name: "Book River Tents" });
    expect(book.getAttribute("href")).toBe("/booking/1");
    expect(book.className).toContain("min-h-[44px]");
    // No nested <button> inside the link: that would be two focus stops for one action.
    expect(book.querySelector("button")).toBeNull();
  });

  it("gives the chips a 44px minimum height", async () => {
    mockCamps(MIXED);
    await renderHome();

    for (const label of [/^All/, /^Stays/, /^Tents/]) {
      expect(chip(label).className).toContain("min-h-[44px]");
    }
  });

  it("keeps the price unit wording in a colour that passes contrast on the card", async () => {
    // gray-600 (light) and gray-400 (dark); gray-500 on the gray-100 card was only 4.4:1.
    mockCamps(MIXED);
    await renderHome();
    const unit = screen.getAllByText("per person per night")[0];
    expect(unit.className).toContain("text-gray-600");
    expect(unit.className).toContain("dark:text-gray-400");
    expect(unit.className).not.toContain("text-gray-500");
  });
});

const SHARED_TENT = {
  id: 7,
  label: "Shared tent",
  description: "A bed in a shared tent",
  basis: "per_person",
  unitLabel: null,
  price: 750,
  maxGuestsPerUnit: null,
};
const WHOLE_TENT = {
  id: 8,
  label: "Whole tent",
  description: null,
  basis: "per_unit",
  unitLabel: "tent",
  price: 1500,
  maxGuestsPerUnit: 4,
};

describe("Home cards: price options and missing photos", () => {
  const card = (name: string) =>
    screen.getByRole("heading", { level: 2, name }).closest("div")!
      .parentElement!;

  it("shows From the lowest option with its unit, whatever the option order", async () => {
    mockCamps([
      {
        ...camp(1, "River Tents", "tent"),
        priceOptions: [WHOLE_TENT, SHARED_TENT],
      },
    ]);
    await renderHome();

    const text = card("River Tents").textContent ?? "";
    expect(text).toContain("From");
    expect(text).toContain("₹750");
    expect(text).toContain("per person per night");
    expect(text).not.toContain("₹1,500");
    expect(text).not.toContain("₹1001");
  });

  it("uses the unit of the lowest option when that option is per tent", async () => {
    mockCamps([
      { ...camp(1, "River Tents", "tent"), priceOptions: [WHOLE_TENT] },
    ]);
    await renderHome();

    const text = card("River Tents").textContent ?? "";
    expect(text).toContain("From");
    expect(text).toContain("₹1,500");
    expect(text).toContain("per tent per night");
  });

  it("keeps today's price for a property without options (absent or empty list)", async () => {
    mockCamps([
      camp(1, "Plain Camp", "tent"),
      { ...camp(2, "Empty Options", "tent"), priceOptions: [] },
    ]);
    await renderHome();

    for (const [name, price] of [
      ["Plain Camp", "₹1001"],
      ["Empty Options", "₹1002"],
    ]) {
      const text = card(name).textContent ?? "";
      expect(text).toContain(price);
      expect(text).toContain("per person per night");
      expect(text).not.toContain("From");
    }
  });

  it("shows only the first photo on a card, even when the property has a whole gallery", async () => {
    mockCamps([
      {
        ...camp(1, "Gallery Camp"),
        images: [
          { id: null, src: "/images/test.webp", alt: "Gallery Camp", sortOrder: 0 },
          { id: 5, src: "/images/second.webp", alt: "Second", sortOrder: 1 },
          { id: 6, src: "/images/third.webp", alt: "Third", sortOrder: 2 },
        ],
      },
    ]);
    await renderHome();

    const images = within(card("Gallery Camp")).getAllByRole("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe("/images/test.webp");
  });

  it("shows a neutral Photos coming soon tile, and no image, when there is no image URL", async () => {
    mockCamps([
      { ...camp(1, "No Photo Camp"), image: null },
      { ...camp(2, "Blank Photo Camp"), image: "  " },
      camp(3, "Photo Camp"),
    ]);
    await renderHome();

    expect(screen.getAllByText("Photos coming soon")).toHaveLength(2);
    expect(within(card("No Photo Camp")).queryByRole("img")).toBeNull();
    expect(within(card("Blank Photo Camp")).queryByRole("img")).toBeNull();
    expect(
      within(card("Photo Camp")).getByRole("img").getAttribute("src"),
    ).toBe("/images/test.webp");
  });
});
