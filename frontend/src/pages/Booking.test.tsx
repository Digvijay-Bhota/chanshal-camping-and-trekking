import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import Booking from "./Booking"
import { AuthContext, type AuthContextType } from "../context/AuthContext"

vi.mock("react-hot-toast", () => {
  const toast = Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), custom: vi.fn(), dismiss: vi.fn() })
  return { default: toast }
})

const auth: AuthContextType = {
  user: { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" },
  isAuthenticated: true,
  loading: false,
  refreshUser: async () => {},
}

const SHARED_TENT = {
  id: 7,
  label: "Shared tent",
  description: "A bed in a shared tent",
  basis: "per_person",
  unitLabel: null,
  price: 750,
  maxGuestsPerUnit: null,
}
const WHOLE_TENT = {
  id: 8,
  label: "Whole tent",
  description: "A private tent for your group",
  basis: "per_unit",
  unitLabel: "tent",
  price: 1500,
  maxGuestsPerUnit: 4,
}

const BASE_CAMP = {
  id: 1,
  name: "River Tents",
  price: 1000,
  priceBasis: "per_person",
  location: "Chanshal Valley, Himachal",
  rating: 4,
  image: "/images/test.webp",
  timings: null,
  priceOptions: [],
}

type Call = { url: string; method: string; body: Record<string, unknown> | null }

function mockApi(camp: Record<string, unknown>, availability = { available: true, availableCapacity: 12, capacity: 12 }) {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      calls.push({ url, method, body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      if (url.includes("/availability")) return { ok: true, json: async () => availability }
      if (method === "POST" && url.endsWith("/api/bookings")) {
        return { ok: true, status: 201, json: async () => ({ booking: { id: 99 } }) }
      }
      if (url.includes("/api/payments/create-order")) return { ok: false, status: 500, json: async () => ({}) }
      return { ok: true, json: async () => camp }
    }),
  )
  return { bookingRequests: () => calls.filter(c => c.method === "POST" && c.url.endsWith("/api/bookings")) }
}

async function renderBooking() {
  render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={["/booking/1"]}>
        <Routes>
          <Route path="/booking/:id" element={<Booking />} />
          <Route path="/my-bookings" element={<p>My bookings page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
  await screen.findByRole("heading", { level: 1, name: "River Tents" })
}

const total = () => screen.getByText("Total").parentElement!.textContent
const unitsInput = () => screen.getByRole("spinbutton", { name: "Number of tents" }) as HTMLInputElement
const guestsInput = () => screen.getByRole("spinbutton", { name: "Guests" }) as HTMLInputElement
const type = (el: HTMLElement, value: string | number) => fireEvent.change(el, { target: { value: String(value) } })

/** Picks a check-in date and waits for the availability answer. */
async function chooseDate() {
  type(screen.getByLabelText(/Check-in Date/), "2099-01-10")
  await screen.findByText(/guests remaining/)
}

beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("Booking: a property with price options", () => {
  const withOptions = { ...BASE_CAMP, priceOptions: [SHARED_TENT, WHOLE_TENT] }

  it("shows the options as radio cards with their prices, first one preselected", async () => {
    mockApi(withOptions)
    await renderBooking()

    const group = screen.getByRole("group", { name: "Choose a price option" })
    const radios = within(group).getAllByRole("radio") as HTMLInputElement[]
    expect(radios).toHaveLength(2)
    expect(radios[0].checked).toBe(true)
    expect(radios[1].checked).toBe(false)

    const text = group.textContent ?? ""
    expect(text).toContain("Shared tent")
    expect(text).toContain("A bed in a shared tent")
    expect(text).toContain("₹750 per person per night")
    expect(text).toContain("Whole tent")
    expect(text).toContain("₹1,500 per tent per night, up to 4 people")
    // The header says From the lowest option.
    expect(screen.getByText("From").parentElement!.textContent).toContain("₹750per person per night")
  })

  it("changes the total when another option is chosen, and with guests, tents and nights", async () => {
    mockApi(withOptions)
    await renderBooking()
    await chooseDate()

    // per person: 750 x 1 guest x 1 night
    expect(total()).toBe("Total₹750")
    type(screen.getByLabelText(/Number of Guests/), 3)
    expect(total()).toBe("Total₹2,250")

    // per tent: 1500 x 1 tent x 1 night, however many guests
    fireEvent.click(screen.getByRole("radio", { name: /Whole tent/ }))
    expect(total()).toBe("Total₹1,500")
    fireEvent.click(screen.getByRole("button", { name: "Increase Number of tents" }))
    expect(total()).toBe("Total₹3,000")
    type(screen.getByLabelText(/Nights/), 2)
    expect(total()).toBe("Total₹6,000")
  })

  it("limits tents to capacity / unit size and guests to tents x unit size", async () => {
    mockApi(withOptions)
    await renderBooking()
    fireEvent.click(screen.getByRole("radio", { name: /Whole tent/ }))
    await chooseDate() // capacity 12, 4 per tent -> 3 tents

    expect(screen.getByText("Up to 3 tents for these dates")).toBeTruthy()
    const moreTents = screen.getByRole("button", { name: "Increase Number of tents" }) as HTMLButtonElement
    const moreGuests = screen.getByRole("button", { name: "Increase Guests" }) as HTMLButtonElement

    // 1 tent holds 4 guests
    expect(screen.getByText("Up to 4 guests in 1 tent")).toBeTruthy()
    type(guestsInput(), 9)
    expect(guestsInput().value).toBe("4")
    expect(moreGuests.disabled).toBe(true)

    // 3 tents is the most; 12 guests is the most for them
    fireEvent.click(moreTents)
    fireEvent.click(moreTents)
    expect(unitsInput().value).toBe("3")
    expect(moreTents.disabled).toBe(true)
    type(unitsInput(), 10)
    expect(unitsInput().value).toBe("3")
    type(guestsInput(), 20)
    expect(guestsInput().value).toBe("12")

    // fewer tents pull the guests back to what they hold
    fireEvent.click(screen.getByRole("button", { name: "Decrease Number of tents" }))
    expect(unitsInput().value).toBe("2")
    expect(guestsInput().value).toBe("8")
    expect((screen.getByRole("button", { name: "Decrease Number of tents" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("lets a per-person option take guests with the usual number field, no tent stepper", async () => {
    mockApi(withOptions)
    await renderBooking()

    expect(screen.getByLabelText(/Number of Guests/)).toBeTruthy()
    expect(screen.queryByRole("spinbutton", { name: "Number of tents" })).toBeNull()
  })

  it("sends priceOptionId and quantity for a tent option", async () => {
    const api = mockApi(withOptions)
    await renderBooking()
    fireEvent.click(screen.getByRole("radio", { name: /Whole tent/ }))
    await chooseDate()
    fireEvent.click(screen.getByRole("button", { name: "Increase Number of tents" }))
    type(guestsInput(), 5)
    fireEvent.click(screen.getByRole("checkbox"))
    const pay = screen.getByRole("button", { name: /Proceed to Payment/ })
    await waitFor(() => expect((pay as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(pay)

    await waitFor(() => expect(api.bookingRequests()).toHaveLength(1))
    expect(api.bookingRequests()[0].body).toMatchObject({
      campId: "1",
      date: "2099-01-10",
      days: 1,
      people: 5,
      priceOptionId: 8,
      quantity: 2,
    })
  })

  it("sends priceOptionId and quantity 1 for a per-person option", async () => {
    const api = mockApi(withOptions)
    await renderBooking()
    await chooseDate()
    type(screen.getByLabelText(/Number of Guests/), 3)
    fireEvent.click(screen.getByRole("checkbox"))
    const pay = screen.getByRole("button", { name: /Proceed to Payment/ })
    await waitFor(() => expect((pay as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(pay)

    await waitFor(() => expect(api.bookingRequests()).toHaveLength(1))
    expect(api.bookingRequests()[0].body).toMatchObject({ people: 3, priceOptionId: 7, quantity: 1 })
  })

  it("disables payment when the tents would hold more than what is left", async () => {
    mockApi(withOptions, { available: true, availableCapacity: 2, capacity: 12 })
    await renderBooking()
    fireEvent.click(screen.getByRole("radio", { name: /Whole tent/ }))
    type(screen.getByLabelText(/Check-in Date/), "2099-01-10")
    await screen.findByText("Only 2 guests are available for these dates.")
    fireEvent.click(screen.getByRole("checkbox"))
    expect((screen.getByRole("button", { name: /Proceed to Payment/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it("gives the option radios, steppers and buttons a 44px minimum size and a visible focus ring", async () => {
    mockApi(withOptions)
    await renderBooking()
    const group = screen.getByRole("group", { name: "Choose a price option" })
    for (const card of group.querySelectorAll("label")) {
      expect(card.className).toContain("min-h-[44px]")
      expect(card.className).toContain("focus-within:ring-2")
    }
    fireEvent.click(screen.getByRole("radio", { name: /Whole tent/ }))
    for (const name of ["Decrease Number of tents", "Increase Number of tents", "Decrease Guests", "Increase Guests"]) {
      const button = screen.getByRole("button", { name })
      expect(button.className).toContain("min-h-[44px]")
      expect(button.className).toContain("min-w-[44px]")
      expect(button.className).toContain("focus-visible:ring-2")
    }
    expect(unitsInput().className).toContain("min-h-[44px]")
  })
})

describe("Booking: a property without price options is unchanged", () => {
  it("shows the single price, no option picker, and today's guests field", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()

    expect(screen.queryByRole("group", { name: "Choose a price option" })).toBeNull()
    expect(screen.queryByRole("radio")).toBeNull()
    expect(screen.queryByText("From")).toBeNull()
    expect(screen.getByText("₹1000").parentElement!.textContent).toContain("per person per night")
    expect(screen.getByLabelText(/Number of Guests/)).toBeTruthy()
    expect(screen.queryByRole("spinbutton", { name: "Guests" })).toBeNull()
  })

  it("shows the check-out date for the chosen nights", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()
    expect(screen.queryByText(/Check-out:/)).toBeNull()
    await chooseDate()
    const checkOut = () => screen.getByText(/Check-out:/).textContent
    expect(checkOut()).toBe("Check-out: 11 Jan 2099")
    type(screen.getByLabelText("🗓 Nights"), 22)
    expect(checkOut()).toBe("Check-out: 1 Feb 2099")
  })

  it("prices by guests and nights as before, and sends no option fields", async () => {
    const api = mockApi(BASE_CAMP)
    await renderBooking()
    await chooseDate()
    type(screen.getByLabelText(/Number of Guests/), 2)
    type(screen.getByLabelText(/Nights/), 3)
    expect(total()).toBe("Total₹ 6000")

    fireEvent.click(screen.getByRole("checkbox"))
    const pay = screen.getByRole("button", { name: /Proceed to Payment/ })
    await waitFor(() => expect((pay as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(pay)

    await waitFor(() => expect(api.bookingRequests()).toHaveLength(1))
    const body = api.bookingRequests()[0].body!
    expect(body).toMatchObject({ people: 2, days: 3, total: 6000, campId: "1" })
    expect(body).not.toHaveProperty("priceOptionId")
    expect(body).not.toHaveProperty("quantity")
  })

  it("keeps per-room pricing", async () => {
    mockApi({ ...BASE_CAMP, priceBasis: "per_room" })
    await renderBooking()
    await chooseDate()
    type(screen.getByLabelText(/Number of Guests/), 4)
    expect(total()).toBe("Total₹ 1000")
  })
})

describe("Booking: property info and photo", () => {
  it("shows Timings only when set", async () => {
    mockApi({ ...BASE_CAMP, timings: "Check-in 2 pm, check-out 11 am" })
    await renderBooking()
    expect(screen.getByText("Timings").parentElement!.textContent).toBe("Timings: Check-in 2 pm, check-out 11 am")
  })

  it("leaves Timings out when not set", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()
    expect(screen.queryByText("Timings")).toBeNull()
  })

  it("links How to reach to a Google Maps search of the location, in a new tab", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()

    const link = screen.getByRole("link", { name: /How to reach/ })
    expect(link.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Chanshal%20Valley%2C%20Himachal",
    )
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(link.className).toContain("min-h-[44px]")
    expect(link.textContent).toContain("(opens in a new tab)")
  })

  it("shows the photo when there is one", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()
    expect(screen.getByRole("img", { name: "River Tents" }).getAttribute("src")).toBe("/images/test.webp")
    expect(screen.queryByText("Photos coming soon")).toBeNull()
  })

  it("shows a neutral Photos coming soon tile instead of a picture when there is no image URL", async () => {
    mockApi({ ...BASE_CAMP, image: null })
    await renderBooking()
    expect(screen.getByText("Photos coming soon")).toBeTruthy()
    expect(screen.queryByRole("img", { name: "River Tents" })).toBeNull()
    expect(document.querySelector("img")).toBeNull()
  })

  describe("photo gallery", () => {
    const IMAGES = [
      { id: null, src: "/images/main.webp", alt: "River Tents", sortOrder: 0 },
      { id: 5, src: "/images/second.webp", alt: "Tents in the snow", sortOrder: 1 },
      { id: 6, src: "https://cdn.example.com/third.jpg", alt: "Dining tent", sortOrder: 2 },
    ]
    const withImages = { ...BASE_CAMP, image: "/images/main.webp", images: IMAGES }
    const gallery = () => screen.getByRole("region", { name: "River Tents photo gallery" })
    const dialog = () => screen.getByRole("dialog", { name: "River Tents photos" })

    it("shows the first photo big, a lazy thumbnail per photo, and alt text on every image", async () => {
      mockApi(withImages)
      await renderBooking()

      const images = within(gallery()).getAllByRole("img") as HTMLImageElement[]
      // main photo + 3 thumbnails
      expect(images).toHaveLength(4)
      expect(images[0].getAttribute("src")).toBe("/images/main.webp")
      expect(images.slice(1).map(i => i.getAttribute("src"))).toEqual(IMAGES.map(i => i.src))
      expect(images.slice(1).every(i => i.getAttribute("loading") === "lazy")).toBe(true)
      expect(images.map(i => i.getAttribute("alt"))).toEqual(["River Tents", ...IMAGES.map(i => i.alt)])
      for (const img of document.querySelectorAll("img")) {
        expect((img.getAttribute("alt") ?? "").trim()).not.toBe("")
      }
    })

    it("reserves the main photo's box with a fixed aspect ratio, so the page does not jump", async () => {
      mockApi(withImages)
      await renderBooking()
      const opener = within(gallery()).getByRole("button", { name: /Open photo 1 full screen/ })
      expect(opener.className).toContain("aspect-[4/3]")
      expect(opener.className).toContain("w-full")
    })

    it("a thumbnail changes the main photo", async () => {
      mockApi(withImages)
      await renderBooking()
      fireEvent.click(within(gallery()).getByRole("button", { name: "Show photo 2 of 3" }))
      const opener = within(gallery()).getByRole("button", { name: /Open photo 2 full screen: Tents in the snow/ })
      expect(within(opener).getByRole("img").getAttribute("src")).toBe("/images/second.webp")
    })

    it("opens full screen, steps with the buttons and the arrow keys, and closes with Escape", async () => {
      mockApi(withImages)
      await renderBooking()
      fireEvent.click(within(gallery()).getByRole("button", { name: /Open photo 1 full screen/ }))

      expect(within(dialog()).getByText("1 of 3")).toBeTruthy()
      expect(within(dialog()).getByRole("img").getAttribute("alt")).toBe("River Tents")

      fireEvent.click(within(dialog()).getByRole("button", { name: "Next photo" }))
      expect(within(dialog()).getByText("2 of 3")).toBeTruthy()
      expect(within(dialog()).getByRole("img").getAttribute("alt")).toBe("Tents in the snow")

      fireEvent.keyDown(document, { key: "ArrowRight" })
      expect(within(dialog()).getByRole("img").getAttribute("src")).toBe("https://cdn.example.com/third.jpg")
      fireEvent.keyDown(document, { key: "ArrowRight" })
      expect(within(dialog()).getByText("1 of 3")).toBeTruthy() // wraps around
      fireEvent.keyDown(document, { key: "ArrowLeft" })
      expect(within(dialog()).getByText("3 of 3")).toBeTruthy()

      fireEvent.keyDown(document, { key: "Escape" })
      expect(screen.queryByRole("dialog")).toBeNull()
    })

    it("swipes between photos in the full-screen view", async () => {
      mockApi(withImages)
      await renderBooking()
      fireEvent.click(within(gallery()).getByRole("button", { name: /Open photo 1 full screen/ }))

      const swipe = (fromX: number, toX: number) => {
        fireEvent.touchStart(dialog(), { touches: [{ clientX: fromX, clientY: 100 }] })
        fireEvent.touchEnd(dialog(), { changedTouches: [{ clientX: toX, clientY: 105 }] })
      }
      swipe(300, 100) // finger moves left: next photo
      expect(within(dialog()).getByText("2 of 3")).toBeTruthy()
      swipe(100, 300) // finger moves right: previous photo
      expect(within(dialog()).getByText("1 of 3")).toBeTruthy()
      swipe(200, 180) // too short to count
      expect(within(dialog()).getByText("1 of 3")).toBeTruthy()
    })

    it("an older API without images still shows the single photo, with the property name as alt", async () => {
      mockApi(BASE_CAMP)
      await renderBooking()
      const main = within(gallery()).getAllByRole("img")[0]
      expect(main.getAttribute("src")).toBe("/images/test.webp")
      expect(main.getAttribute("alt")).toBe("River Tents")
      // One photo: no row of thumbnails.
      expect(within(gallery()).queryByRole("list")).toBeNull()
    })

    it("falls back to the single image when images is empty, and fills in a missing alt", async () => {
      mockApi({ ...BASE_CAMP, images: [] })
      await renderBooking()
      expect(within(gallery()).getAllByRole("img")[0].getAttribute("src")).toBe("/images/test.webp")

      cleanup()
      mockApi({ ...BASE_CAMP, images: [{ id: null, src: "/images/a.webp", alt: "  ", sortOrder: 0 }] })
      await renderBooking()
      expect(within(gallery()).getAllByRole("img")[0].getAttribute("alt")).toBe("River Tents")
    })

    it("shows Photos coming soon when there are no photos at all", async () => {
      mockApi({ ...BASE_CAMP, image: null, images: [] })
      await renderBooking()
      expect(screen.getByText("Photos coming soon")).toBeTruthy()
      expect(document.querySelector("img")).toBeNull()
    })
  })

  it("no longer marks prices as samples", async () => {
    mockApi({ ...BASE_CAMP, priceOptions: [SHARED_TENT] })
    await renderBooking()
    expect(screen.queryByText(/sample/i)).toBeNull()
  })
})

// Obviously fake numbers: tests must never carry a real one.
const FAKE_PHONE = "+910000000000"

describe("Booking: contact links", () => {
  it("shows Call and WhatsApp links when the property has a contact phone", async () => {
    mockApi({ ...BASE_CAMP, contactPhone: FAKE_PHONE })
    await renderBooking()

    const call = screen.getByRole("link", { name: "Call" })
    expect(call.getAttribute("href")).toBe(`tel:${FAKE_PHONE}`)
    expect(call.getAttribute("target")).toBeNull()

    const whatsapp = screen.getByRole("link", { name: /WhatsApp/ })
    expect(whatsapp.getAttribute("href")).toBe("https://wa.me/910000000000") // digits only, no +
    expect(whatsapp.getAttribute("target")).toBe("_blank")
    expect(whatsapp.getAttribute("rel")).toBe("noopener noreferrer")

    for (const link of [call, whatsapp]) {
      expect(link.className).toContain("min-h-[44px]")
      expect(link.className).toContain("focus-visible:ring-2")
      expect(link.className).toContain("dark:text-green-300")
      expect(link.className).toContain("text-green-800")
    }
  })

  it.each([
    ["absent", undefined],
    ["null", null],
    ["empty", ""],
    ["blank", "   "],
    ["not a valid number", "call us"],
  ])("shows nothing when the contact phone is %s", async (_name, contactPhone) => {
    mockApi({ ...BASE_CAMP, contactPhone })
    await renderBooking()

    expect(screen.queryByRole("link", { name: "Call" })).toBeNull()
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).toBeNull()
    expect(screen.queryByRole("group", { name: "Contact the property" })).toBeNull()
  })
})

describe("Booking: Name and Phone prefill when the user loads after the page", () => {
  const signedOut: AuthContextType = { ...auth, user: null, isAuthenticated: false, loading: true }
  const signedIn = (extra: Partial<NonNullable<AuthContextType["user"]>> = {}): AuthContextType => ({
    ...auth,
    user: { ...auth.user!, ...extra },
  })

  const page = (value: AuthContextType) => (
    <AuthContext.Provider value={value}>
      <MemoryRouter initialEntries={["/booking/1"]}>
        <Routes>
          <Route path="/booking/:id" element={<Booking />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>
  )

  /** Opens the page by its address, before the session check has answered. */
  async function openBeforeUser() {
    mockApi(BASE_CAMP)
    const view = render(page(signedOut))
    await screen.findByRole("heading", { level: 1, name: "River Tents" })
    return (value: AuthContextType) => view.rerender(page(value))
  }

  const nameInput = () => screen.getByLabelText(/Full Name/) as HTMLInputElement
  const phoneInput = () => screen.getByLabelText(/Phone Number/) as HTMLInputElement

  it("fills both once the user is available", async () => {
    const setAuth = await openBeforeUser()
    expect(nameInput().value).toBe("")
    expect(phoneInput().value).toBe("")

    setAuth(signedIn())
    expect(nameInput().value).toBe("Test Guest")
    expect(phoneInput().value).toBe("9999999999")
  })

  it("keeps a typed name and still fills the phone", async () => {
    const setAuth = await openBeforeUser()
    type(nameInput(), "A Friend")

    setAuth(signedIn())
    expect(nameInput().value).toBe("A Friend")
    expect(phoneInput().value).toBe("9999999999")
  })

  it("keeps a typed phone and still fills the name", async () => {
    const setAuth = await openBeforeUser()
    type(phoneInput(), "0000000000")

    setAuth(signedIn())
    expect(nameInput().value).toBe("Test Guest")
    expect(phoneInput().value).toBe("0000000000")
  })

  it("does not refill a field the guest cleared", async () => {
    const setAuth = await openBeforeUser()
    setAuth(signedIn())
    type(nameInput(), "")
    type(phoneInput(), "")
    expect(nameInput().value).toBe("")
    expect(phoneInput().value).toBe("")

    setAuth(signedIn({ name: "New Name", phone: "8888888888" }))
    expect(nameInput().value).toBe("")
    expect(phoneInput().value).toBe("")
  })

  it("leaves Phone empty for a user without one", async () => {
    const setAuth = await openBeforeUser()
    setAuth(signedIn({ phone: null }))
    expect(nameInput().value).toBe("Test Guest")
    expect(phoneInput().value).toBe("")
  })
})

describe("Booking: phone passed to the payment window", () => {
  it("uses the cleaned number the server returns, not the typed one", async () => {
    const opened: { prefill?: { contact?: string } }[] = []
    vi.stubGlobal(
      "Razorpay",
      class {
        constructor(options: { prefill?: { contact?: string } }) {
          opened.push(options)
        }
        on() {}
        open() {}
      },
    )
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes("/availability")) {
          return { ok: true, json: async () => ({ available: true, availableCapacity: 12, capacity: 12 }) }
        }
        if (init?.method === "POST" && url.endsWith("/api/bookings")) {
          return { ok: true, status: 201, json: async () => ({ booking: { id: 99, phone: "9876543210" } }) }
        }
        if (url.includes("/api/payments/create-order")) {
          return { ok: true, json: async () => ({ keyId: "k", amount: 1, currency: "INR", orderId: "o" }) }
        }
        return { ok: true, json: async () => BASE_CAMP }
      }),
    )
    await renderBooking()
    await chooseDate()
    type(screen.getByLabelText(/Phone Number/), "98765 43210")
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByRole("button", { name: /Pay/ }))

    await waitFor(() => expect(opened).toHaveLength(1))
    expect(opened[0].prefill?.contact).toBe("9876543210")
  })
})

describe("Booking: test mode notice", () => {
  const NOTICE = "Test mode: no real money is charged."

  /** Renders the page with the given health answer, after that answer has been handled. */
  async function renderWithHealth(health: () => Promise<unknown>) {
    mockApi(BASE_CAMP)
    const campFetch = globalThis.fetch
    const healthFetch = vi.fn(health)
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
      url.endsWith("/api/health/db") ? healthFetch() : campFetch(url, init),
    )
    await renderBooking()
    await waitFor(() => expect(healthFetch).toHaveBeenCalled())
    await new Promise(resolve => setTimeout(resolve, 0))
  }

  const answer = (body: unknown, ok = true) => async () => ({ ok, json: async () => body })

  it("shows the notice next to the pay button in test mode", async () => {
    await renderWithHealth(answer({ status: "ok", paymentMode: "test" }))

    const notice = await screen.findByText(NOTICE)
    const tagline = screen.getByText("Book once, relax completely.")
    expect(notice.nextElementSibling).toBe(tagline)
    expect(tagline.nextElementSibling).toBe(screen.getByRole("button", { name: /Proceed to Payment/ }))
  })

  it.each([
    ["the mode is live", answer({ paymentMode: "live" })],
    ["payments are unconfigured", answer({ paymentMode: "unconfigured" })],
    ["the field is missing", answer({ status: "ok" })],
    ["the health route fails", answer({ paymentMode: "test" }, false)],
    ["the request itself fails", async () => Promise.reject(new Error("offline"))],
  ])("shows nothing when %s", async (_name, health) => {
    await renderWithHealth(health)

    expect(screen.queryByText(NOTICE)).toBeNull()
    expect(screen.getByRole("button", { name: /Proceed to Payment/ })).toBeTruthy()
  })
})

describe("past check-in date", () => {
  it("shows an error, no availability or total, and cannot be submitted", async () => {
    mockApi(BASE_CAMP)
    await renderBooking()
    fireEvent.click(screen.getByRole("checkbox"))
    type(screen.getByLabelText(/Check-in Date/), "2020-12-20")

    expect(screen.getByRole("alert").textContent).toBe("Check-in date cannot be in the past")
    expect(screen.queryByText(/guests remaining|Checking availability/)).toBeNull()
    expect(total()).toBe("Total—")
    expect((screen.getByRole("button", { name: /Proceed to Payment/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
