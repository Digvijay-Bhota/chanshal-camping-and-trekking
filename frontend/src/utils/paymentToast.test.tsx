import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import toast, { Toaster } from "react-hot-toast"
import { paymentFailureToast } from "./paymentToast"
import { whatsappGeneralUrl } from "../config/events"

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
