import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import RefundPolicy from "./RefundPolicy"
import Terms from "./Terms"
import Privacy from "./Privacy"
import Contact from "./Contact"
import Booking from "./Booking"
import Footer from "../components/Footer"
import { AuthContext, type AuthContextType } from "../context/AuthContext"
import { LAST_UPDATED, POLICY_SUMMARY } from "../config/policy"

const WHATSAPP_NUMBER = "917626998813"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/cancellation-policy" element={<RefundPolicy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/privacy" element={<Privacy />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe("/cancellation-policy", () => {
  it("states the agreed rules for other dates and for 24 or 31 December, speaking to the guest", () => {
    renderAt("/cancellation-policy")
    const text = document.body.textContent ?? ""
    const selfCancel = "You can cancel in My Bookings and the refund goes back to your original payment method."
    const whatsApp = "Ask on WhatsApp 7626998813; we process it by hand."
    const rulesUnder = (name: string) =>
      Array.from(screen.getByRole("heading", { level: 2, name }).parentElement!.querySelectorAll("li"), (li) => li.textContent)

    expect(screen.getByRole("heading", { level: 1, name: "Cancellation Policy" })).toBeTruthy()
    expect(rulesUnder("Other dates")).toEqual([
      `7 or more days before check-in: full refund. ${selfCancel}`,
      `3 to 7 days before check-in: 50% refund. ${whatsApp}`,
      "Under 3 days, or no-show: no refund.",
    ])
    expect(rulesUnder("Stays that include 24 or 31 December")).toEqual([
      `15 or more days before check-in: full refund. ${selfCancel}`,
      `8 to 14 days before check-in: 50% refund. ${whatsApp}`,
      "Under 8 days, or no-show: no refund.",
    ])
    expect(text).toContain("Unpaid bookings are released after 30 minutes.")
    expect(text).toContain("If the host cancels, you get a full refund.")
    expect(text).not.toMatch(/the guest|road|weather|change of date|date change|working days/i)
    expect(text).toContain(`Last updated: ${LAST_UPDATED}`)
  })

  it("links to WhatsApp with the right number and sets the title", () => {
    renderAt("/cancellation-policy")
    const link = screen.getByRole("link", { name: "Contact us on WhatsApp" })
    expect(link.getAttribute("href")).toBe(`https://wa.me/${WHATSAPP_NUMBER}`)
    expect(link.getAttribute("rel")).toContain("noopener")
    expect(document.title).toMatch(/^Cancellation Policy/)
  })
})

describe("/terms", () => {
  it("renders, points to the cancellation policy and sets the title", () => {
    renderAt("/terms")
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Use" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Cancellation Policy" }).getAttribute("href")).toBe("/cancellation-policy")
    expect(document.body.textContent).toContain(`Last updated: ${LAST_UPDATED}`)
    expect(document.title).toMatch(/^Terms/)
  })
})

describe("/privacy", () => {
  it("covers what is collected, Razorpay and WhatsApp contact", () => {
    renderAt("/privacy")
    const text = document.body.textContent ?? ""
    expect(screen.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeTruthy()
    for (const item of ["Your name", "Your email address", "Your phone number", "Your bookings"]) {
      expect(text).toContain(item)
    }
    expect(text).toContain("Razorpay")
    expect(text).toMatch(/never see or store your card details/)
    expect(text).toContain(`Last updated: ${LAST_UPDATED}`)
    expect(document.title).toMatch(/^Privacy/)
  })
})

describe("/contact", () => {
  it("links to WhatsApp and Instagram, has no email address and sets the title", () => {
    render(
      <MemoryRouter>
        <Contact />
      </MemoryRouter>,
    )
    expect(screen.getByRole("link", { name: "WhatsApp 7626998813" }).getAttribute("href")).toBe(
      `https://wa.me/${WHATSAPP_NUMBER}`,
    )
    expect(screen.getByRole("link", { name: "Instagram @wild_parvat_" }).getAttribute("href")).toBe(
      "https://instagram.com/wild_parvat_",
    )
    expect(document.body.innerHTML).not.toMatch(/mailto:|[\w.]+@\w+\.\w+/)
    expect(document.title).toMatch(/^Contact/)
  })
})

describe("footer", () => {
  it("links to the policy and contact pages", () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    )
    expect(screen.getByRole("link", { name: "Cancellation Policy" }).getAttribute("href")).toBe("/cancellation-policy")
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms")
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy")
    expect(screen.getByRole("link", { name: "Contact" }).getAttribute("href")).toBe("/contact")
  })
})

describe("booking page policy acceptance", () => {
  const auth: AuthContextType = {
    user: { id: 1, name: "Test Guest", email: "g@example.com", phone: "9999999999", role: "user" },
    isAuthenticated: true,
    loading: false,
    refreshUser: async () => {},
  }

  async function renderBooking() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          id: 1,
          name: "River Tents",
          price: 1000,
          priceBasis: "per_person",
          location: "Test Location",
          rating: 4,
          image: "",
        }),
      })),
    )
    render(
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={["/booking/1"]}>
          <Routes>
            <Route path="/booking/:id" element={<Booking />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    )
    await waitFor(() => screen.getByRole("button", { name: /Proceed to Payment/ }))
  }

  it("shows a 4-line policy summary with a link to the full policy", async () => {
    await renderBooking()
    const summary = screen.getByLabelText("Cancellation policy summary")
    expect(POLICY_SUMMARY).toHaveLength(4)
    expect(summary.textContent).toContain(
      "Stays that include 24 or 31 December: full refund 15 or more days before check-in, 50% at 8 to 14 days (on WhatsApp), no refund under 8 days or for a no-show.",
    )
    for (const line of POLICY_SUMMARY) {
      expect(summary.textContent).toContain(line)
    }
    const link = screen.getByRole("link", { name: "Read the full cancellation policy" })
    expect(link.getAttribute("href")).toBe("/cancellation-policy")
  })

  it("keeps the pay button disabled until the checkbox is ticked", async () => {
    await renderBooking()
    const pay = screen.getByRole("button", { name: /Proceed to Payment/ }) as HTMLButtonElement
    const box = screen.getByRole("checkbox", {
      name: "I accept the Terms and the Cancellation Policy",
    }) as HTMLInputElement

    expect(box.required).toBe(true)
    expect(box.checked).toBe(false)
    expect(pay.disabled).toBe(true)

    fireEvent.click(box)
    expect(pay.disabled).toBe(false)

    fireEvent.click(box)
    expect(pay.disabled).toBe(true)
  })

  it("links the checkbox label to the Terms and the cancellation policy", async () => {
    await renderBooking()
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms")
    expect(screen.getByRole("link", { name: "Cancellation Policy" }).getAttribute("href")).toBe("/cancellation-policy")
  })
})
