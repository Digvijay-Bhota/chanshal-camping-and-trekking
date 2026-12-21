import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import toast, { Toaster } from "react-hot-toast"
import { paymentFailureToast, paymentUnconfirmedToast } from "./paymentToast"
import { whatsappGeneralUrl, whatsappPaymentUrl } from "../config/events"

afterEach(() => {
  act(() => {
    toast.remove()
  })
  cleanup()
})

function showToast(message = "Payment initialization failed.") {
  render(<Toaster />)
  act(() => {
    paymentFailureToast(message)
  })
}

describe("paymentFailureToast", () => {
  it("shows the message, the retry sentence, a WhatsApp link and a Dismiss button", async () => {
    showToast("Razorpay SDK failed to load.")

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("Razorpay SDK failed to load.")
    expect(alert.textContent).toContain(
      "Your booking is saved. Tap Pay Now to try again, or message us on WhatsApp.",
    )

    const link = screen.getByRole("link", { name: "message us on WhatsApp" })
    expect(link.getAttribute("href")).toBe(whatsappGeneralUrl())

    const dismiss = screen.getByRole("button", { name: "Dismiss" })
    expect(dismiss.className).toContain("min-h-[44px]")
  })

  it("removes the toast when Dismiss is clicked", async () => {
    showToast()
    await screen.findByRole("alert")

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })
})

describe("paymentUnconfirmedToast", () => {
  function showUnconfirmed(bookingId = 57) {
    render(<Toaster />)
    act(() => {
      paymentUnconfirmedToast(bookingId)
    })
  }

  it("tells the guest not to pay again and links WhatsApp with the booking number", async () => {
    showUnconfirmed(57)

    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("We could not confirm your payment yet.")
    expect(alert.textContent).toContain("If money was taken, do NOT pay again.")
    expect(alert.textContent).toContain("Refresh My Bookings in a minute.")
    expect(alert.textContent).toContain("with booking #57 and the time you paid.")

    const link = screen.getByRole("link", { name: "message us on WhatsApp" })
    const href = link.getAttribute("href") ?? ""
    expect(href).toBe(whatsappPaymentUrl(57))
    expect(decodeURIComponent(href)).toContain("booking #57")
  })

  it("removes the toast when Dismiss is clicked", async () => {
    showUnconfirmed()
    await screen.findByRole("alert")

    const dismiss = screen.getByRole("button", { name: "Dismiss" })
    expect(dismiss.className).toContain("min-h-[44px]")
    fireEvent.click(dismiss)

    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })
})
