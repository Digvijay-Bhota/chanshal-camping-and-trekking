import { useEffect, useRef, useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import toast from "react-hot-toast"
import { POLICY_SUMMARY, UNPAID_BOOKING_EXPIRY_MINUTES } from "../config/policy"
import type { Trek } from "../config/treks"
import { useAuth } from "../context/AuthContext"
import { formatStayDate } from "../utils/date"
import { paymentFailureToast, paymentUnconfirmedToast } from "../utils/paymentToast"
import { formatRupees } from "../utils/pricing"
import { loadRazorpayScript, type RazorpayOptions, type RazorpaySuccessResponse } from "../utils/razorpay"
import { handleSessionExpired, isUnauthorized } from "../utils/sessionExpired"
import type { TrekBatch } from "../utils/useTrekBatches"
import Stepper from "./Stepper"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

// Keep in sync with MAX_PEOPLE_PER_TREK_BOOKING in backend/src/modules/treks/trek-booking.repository.ts
export const MAX_PEOPLE_PER_TREK_BOOKING = 10

type Props = {
  trek: Trek
  batches: TrekBatch[]
  /** Called when the server refuses a booking, so the dates and seats shown are read again. */
  onStale: () => void
}

const seatsText = (seats: number) => (seats === 0 ? "Full" : `${seats} ${seats === 1 ? "seat" : "seats"} left`)

const postJson = (path: string, body: unknown) =>
  fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  })

/** Open dates of a trek with a people selector and Pay Now. Same payment steps as pages/Booking.tsx. */
export default function TrekBooking({ trek, batches, onStale }: Props) {
  const navigate = useNavigate()
  const { user, isAuthenticated, refreshUser } = useAuth()

  const [batchId, setBatchId] = useState<number | null>(null)
  const [peopleCount, setPeopleCount] = useState(1)
  const [phone, setPhone] = useState(user?.phone || "")
  const [acceptedPolicy, setAcceptedPolicy] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [testMode, setTestMode] = useState(false)

  // The user may load after this does; a phone the guest has typed is left alone.
  const phoneTyped = useRef(false)
  useEffect(() => {
    if (!phoneTyped.current && user?.phone) setPhone(user.phone)
  }, [user?.phone])

  // Says so only when the server reports test payments; a failed check shows nothing.
  useEffect(() => {
    fetch(`${API}/api/health/db`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => setTestMode(data?.paymentMode === "test"))
      .catch(() => {})
  }, [])

  // The first date with seats is preselected. The server checks everything again.
  const available = batches.filter(b => b.seatsLeft > 0)
  const batch = available.find(b => b.id === batchId) ?? available[0] ?? null
  const maxPeople = Math.min(MAX_PEOPLE_PER_TREK_BOOKING, batch?.seatsLeft ?? 1)
  const people = Math.min(peopleCount, maxPeople)

  const pay = async (chosen: TrekBatch) => {
    if (!phone.trim()) {
      toast.error("Please enter your phone number")
      return
    }

    setSubmitting(true)
    try {
      // 1. Hold the seats. No price is sent: the server alone decides it.
      const res = await postJson("/api/trek-bookings", { batchId: chosen.id, people, phone })
      if (isUnauthorized(res)) {
        await handleSessionExpired({ refreshUser, navigate, returnTo: `/treks/${trek.slug}` })
        setSubmitting(false)
        return
      }
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        onStale()
        throw new Error(data.message || "Booking failed")
      }
      const bookingId = data.booking?.id
      if (!bookingId) throw new Error("Invalid booking response from server")

      // 2. Create the Razorpay order. From here on the booking is saved, so every problem leads
      // to My Bookings, where it can still be paid.
      let order
      try {
        const orderRes = await postJson("/api/payments/create-order", { bookingId })
        if (isUnauthorized(orderRes)) {
          await handleSessionExpired({ refreshUser, navigate, returnTo: "/my-bookings" })
          return
        }
        if (!orderRes.ok) throw new Error()
        order = await orderRes.json()
      } catch {
        paymentFailureToast("Booking created, but payment initialization failed.")
        navigate("/my-bookings")
        return
      }

      // 3. Load and open Razorpay Checkout
      if (!(await loadRazorpayScript()) || !window.Razorpay) {
        paymentFailureToast("Razorpay SDK failed to load. Please complete payment in My Bookings.")
        navigate("/my-bookings")
        return
      }

      const options: RazorpayOptions = {
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        name: `${trek.name} trek`,
        description: `Booking #${bookingId} - ${trek.name}, ${formatStayDate(chosen.startDate)}`,
        order_id: order.orderId,
        prefill: {
          name: user?.name || "",
          email: user?.email || "",
          contact: data.booking.phone || phone,
        },
        notes: { bookingId: String(bookingId) },
        theme: { color: "#22c55e" },
        handler: async (response: RazorpaySuccessResponse) => {
          try {
            const verifyRes = await postJson("/api/payments/verify", {
              bookingId,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
            })
            if (verifyRes.ok) {
              toast.success("Payment successful & booking confirmed! 🎉")
              navigate(`/booking/success/${bookingId}`)
              return
            }
            // Money may already be taken, so always show the "do not pay again" warning.
            paymentUnconfirmedToast(bookingId)
            if (isUnauthorized(verifyRes)) {
              await handleSessionExpired({ refreshUser, navigate, returnTo: "/my-bookings" })
            } else {
              navigate("/my-bookings")
            }
          } catch {
            paymentUnconfirmedToast(bookingId)
            navigate("/my-bookings")
          }
        },
        modal: {
          ondismiss: () => {
            toast.error(
              `Checkout closed. Your seats are held for ${UNPAID_BOOKING_EXPIRY_MINUTES} minutes; pay in My Bookings.`,
            )
            navigate("/my-bookings")
          },
        },
      }
      new window.Razorpay(options).open()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Booking failed")
      setSubmitting(false)
    }
  }

  return (
    <section aria-labelledby="trek-booking-heading" className="rounded-xl border border-gray-200 p-5 dark:border-gray-700">
      <h2 id="trek-booking-heading" className="text-xl font-semibold">
        Book this trek
      </h2>

      <fieldset className="mt-4">
        <legend className="mb-2 text-sm font-semibold">Choose a start date</legend>
        <div className="space-y-2">
          {batches.map(b => (
            <label
              key={b.id}
              className={`flex min-h-[44px] items-center gap-3 rounded-lg border p-3 ${
                b.id === batch?.id ? "border-green-700 dark:border-green-500" : "border-gray-300 dark:border-gray-600"
              } ${b.seatsLeft === 0 ? "opacity-60" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="trek-batch"
                checked={b.id === batch?.id}
                disabled={b.seatsLeft === 0 || submitting}
                onChange={() => setBatchId(b.id)}
                className="h-5 w-5 shrink-0 text-green-700 focus:ring-green-500"
              />
              <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-4">
                <span className="font-semibold">{formatStayDate(b.startDate)}</span>
                <span>{formatRupees(b.pricePerPerson)} per person</span>
                <span className="w-full text-sm opacity-80">{seatsText(b.seatsLeft)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {batch && (
        <div className="mt-4 space-y-4">
          <Stepper
            id="trek-people"
            label="People"
            value={people}
            max={maxPeople}
            onChange={setPeopleCount}
            hint={`Up to ${maxPeople} ${maxPeople === 1 ? "person" : "people"} in one booking`}
          />

          <p className="flex justify-between text-lg font-bold">
            <span>Total</span>
            <span className="text-green-700 dark:text-green-500">{formatRupees(batch.pricePerPerson * people)}</span>
          </p>

          {isAuthenticated ? (
            <>
              <div>
                <label htmlFor="trek-phone" className="mb-1 block text-sm font-semibold">
                  Phone number
                </label>
                <input
                  id="trek-phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={e => {
                    phoneTyped.current = true
                    setPhone(e.target.value)
                  }}
                  className="min-h-[44px] w-full rounded-lg border border-gray-300 bg-white p-3 text-gray-900 outline-none focus:border-green-500 focus-visible:ring-2 focus-visible:ring-green-600 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                />
              </div>

              <section
                aria-label="Cancellation policy summary"
                className="rounded-lg border border-gray-200 p-3 text-xs dark:border-gray-700"
              >
                <ul className="list-inside list-disc space-y-1">
                  {POLICY_SUMMARY.map(line => (
                    <li key={line}>{line}</li>
                  ))}
                  <li>For a trek, the check-in date is the start date.</li>
                </ul>
              </section>

              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={e => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 text-green-700 focus:ring-green-500"
                />
                <span>
                  I accept the{" "}
                  <Link to="/terms" target="_blank" className="font-semibold text-green-700 underline dark:text-green-400">
                    Terms
                  </Link>{" "}
                  and the{" "}
                  <Link
                    to="/cancellation-policy"
                    target="_blank"
                    className="font-semibold text-green-700 underline dark:text-green-400"
                  >
                    Cancellation Policy
                  </Link>
                </span>
              </label>

              {testMode && (
                <p
                  role="note"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-center text-sm font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  Test mode: no real money is charged.
                </p>
              )}

              <button
                type="button"
                onClick={() => void pay(batch)}
                disabled={submitting || !acceptedPolicy}
                className="min-h-[44px] w-full rounded-lg bg-green-700 px-4 py-3 font-semibold text-white transition hover:bg-green-800 disabled:opacity-50"
              >
                {submitting ? "Opening checkout..." : "Pay Now"}
              </button>
              <p className="text-center text-xs opacity-80">
                Your seats are held for {UNPAID_BOOKING_EXPIRY_MINUTES} minutes while you pay.
              </p>
            </>
          ) : (
            <Link
              to="/login"
              state={{ from: { pathname: `/treks/${trek.slug}` } }}
              className="flex min-h-[44px] items-center justify-center rounded-lg bg-green-700 px-4 py-3 font-semibold text-white transition hover:bg-green-800"
            >
              Log in to book
            </Link>
          )}
        </div>
      )}
    </section>
  )
}
