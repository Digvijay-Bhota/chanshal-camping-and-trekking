import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import RefundPolicy from "./RefundPolicy"
import Terms from "./Terms"
import Privacy from "./Privacy"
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
        <Route path="/refund-policy" element={<RefundPolicy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/privacy" element={<Privacy />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe("/refund-policy", () => {
  it("renders the normal and peak rules, refund timing and the WhatsApp rule", () => {
    renderAt("/refund-policy")
    const text = document.body.textContent ?? ""

    expect(screen.getByRole("heading", { level: 1, name: /Refund/ })).toBeTruthy()
    expect(text).toContain("7 or more days before check-in: 100% refund.")
    expect(text).toContain("3 to 7 days before check-in: 50% refund, arranged on WhatsApp.")
    expect(text).toContain("Under 3 days before check-in, or if you do not turn up (no-show): no refund.")
    expect(text).toContain("24 Dec, 31 Dec and long weekends")
    expect(text).toContain("15 or more days before check-in: 100% refund.")
    expect(text).toContain("8 to 14 days before check-in: 50% refund, arranged on WhatsApp.")
    expect(text).toContain("5 to 7 working days")
    expect(text).toContain("Indian time")
    expect(text).toMatch(/cancel on the website only when a full refund applies/)
    expect(text).toMatch(/full refund or a free change of date/)
    expect(text).toContain(`Last updated: ${LAST_UPDATED}`)
  })

  it("links to WhatsApp with the right number and sets the title", () => {
    renderAt("/refund-policy")
    const link = screen.getByRole("link", { name: "Contact us on WhatsApp" })
    expect(link.getAttribute("href")).toBe(`https://wa.me/${WHATSAPP_NUMBER}`)
    expect(link.getAttribute("rel")).toContain("noopener")
    expect(document.title).toMatch(/^Refund Policy/)
  })
})

describe("/terms", () => {
  it("renders, points to the refund policy rules and sets the title", () => {
    renderAt("/terms")
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Use" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Refund Policy" }).getAttribute("href")).toBe("/refund-policy")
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

describe("footer", () => {
  it("links to the three policy pages", () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    )
    expect(screen.getByRole("link", { name: "Refund Policy" }).getAttribute("href")).toBe("/refund-policy")
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms")
    expect(screen.getByRole("link", { name: "Privacy" }).getAttribute("href")).toBe("/privacy")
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

  it("shows a 3-line policy summary with a link to the full policy", async () => {
    await renderBooking()
    const summary = screen.getByLabelText("Cancellation policy summary")
    expect(POLICY_SUMMARY).toHaveLength(3)
    for (const line of POLICY_SUMMARY) {
      expect(summary.textContent).toContain(line)
    }
    const link = screen.getByRole("link", { name: "Read the full refund policy" })
    expect(link.getAttribute("href")).toBe("/refund-policy")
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

  it("links the checkbox label to the Terms and the refund policy", async () => {
    await renderBooking()
    expect(screen.getByRole("link", { name: "Terms" }).getAttribute("href")).toBe("/terms")
    expect(screen.getByRole("link", { name: "Cancellation Policy" }).getAttribute("href")).toBe("/refund-policy")
  })
})
