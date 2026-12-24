import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import WhatsAppButton from "./WhatsAppButton"
import { WHATSAPP_NUMBER } from "../config/events"

afterEach(cleanup)

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <WhatsAppButton />
    </MemoryRouter>,
  )

const button = () => screen.queryByRole("link", { name: "Chat on WhatsApp" })

describe("floating WhatsApp button", () => {
  it("renders with the configured number and the prefilled message", () => {
    renderAt("/")

    const link = button()!
    expect(link).toBeTruthy()
    const url = new URL(link.getAttribute("href")!)
    expect(url.origin + url.pathname).toBe(`https://wa.me/${WHATSAPP_NUMBER}`)
    expect(url.searchParams.get("text")).toBe("Hi, I have a question about Chanshal Camping & Trekking")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toContain("noopener")
  })

  it("is at least 48px and sits above the safe-area insets", () => {
    renderAt("/")
    const link = button()!
    expect(link.className).toContain("h-14") // 3.5rem = 56px
    expect(link.className).toContain("w-14")
    expect(link.style.bottom).toContain("safe-area-inset-bottom")
    expect(link.style.right).toContain("safe-area-inset-right")
  })

  it.each(["/", "/treks", "/treks/churdhar", "/my-bookings", "/cancellation-policy", "/login"])("shows on %s", (path) => {
    renderAt(path)
    expect(button()).toBeTruthy()
  })

  it.each([
    "/booking/12",
    "/booking/success/34",
    "/admin/bookings",
    "/admin/properties",
    "/account/password",
  ])("is hidden on %s", (path) => {
    renderAt(path)
    expect(button()).toBeNull()
  })
})
