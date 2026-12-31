import { Link, useParams, useNavigate } from "react-router-dom"
import { ExternalLink } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import toast from "react-hot-toast"
import { motion } from "framer-motion"
import { useAuth } from "../context/AuthContext"
import { MAX_STAY_NIGHTS, addDaysToDateString, formatStayDate, todayInIndia } from "../utils/date"
import { paymentFailureToast, paymentUnconfirmedToast } from "../utils/paymentToast"
import { handleSessionExpired, isUnauthorized } from "../utils/sessionExpired"
import ContactLinks from "../components/ContactLinks"
import { hasImage } from "../components/PhotoPlaceholder"
import PropertyGallery, { type PropertyImage } from "../components/PropertyGallery"
import PriceOptionPicker from "../components/PriceOptionPicker"
import Stepper from "../components/Stepper"
import { POLICY_SUMMARY } from "../config/policy"
import {
  calculateOptionStayTotal,
  calculateStayTotal,
  formatRupees,
  lowestPriceOption,
  mapsSearchUrl,
  maxGuestsForUnits,
  maxUnitsForCapacity,
  optionUnitText,
  priceBasisLabel,
  type PriceBasis,
  type PriceOption,
} from "../utils/pricing"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")
const PAST_DATE_MESSAGE = "Check-in date cannot be in the past"

type Camp = {
  id: number
  name: string
  price: number
  priceBasis?: PriceBasis
  location: string
  rating: number
  /** Null or empty when the property has no photo yet. */
  image: string | null
  /** Ordered photos, the original one first. Absent from an older API: `image` is used then. */
  images?: PropertyImage[]
  /** Free text, e.g. check-in and check-out times; null when not set. */
  timings?: string | null
  /** The property's own phone number (digits, optional leading +); null or absent when not set. */
  contactPhone?: string | null
  /** Active price options. Empty or absent: the single price above applies, as before. */
  priceOptions?: PriceOption[]
}

/* 🎬 CONTENT REVEAL ANIMATION */
const contentVariants = {
  hidden: { opacity: 0, y: 20 },
  show: {
    opacity: 1,
    y: 0,
    transition: { delay: 0.25, duration: 0.4 },
  },
}

/* RAZORPAY TYPES */
interface RazorpaySuccessResponse {
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

interface RazorpayOptions {
  key: string
  amount: number
  currency: string
  name: string
  description?: string
  image?: string
  order_id: string
  handler: (response: RazorpaySuccessResponse) => void
  prefill?: {
    name?: string
    email?: string
    contact?: string
  }
  notes?: Record<string, string>
  theme?: {
    color?: string
  }
  modal?: {
    ondismiss?: () => void
  }
}

interface RazorpayInstance {
  open: () => void
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance
  }
}

function loadRazorpayScript(): Promise<boolean> {
  return new Promise(resolve => {
    if (window.Razorpay) {
      resolve(true)
      return
    }
    const script = document.createElement("script")
    script.src = "https://checkout.razorpay.com/v1/checkout.js"
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

function Booking() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user, isAuthenticated, refreshUser } = useAuth()

  const [camp, setCamp] = useState<Camp | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [acceptedPolicy, setAcceptedPolicy] = useState(false)
  const [testMode, setTestMode] = useState(false)

  const [checkingAvailability, setCheckingAvailability] = useState(false)
  const [availability, setAvailability] = useState<{
    available: boolean
    availableCapacity?: number
    capacity?: number
    message?: string
    blocked?: boolean
  } | null>(null)

  // Price options: the chosen option (null = the first one) and, for a tent/room option, how many.
  const [optionId, setOptionId] = useState<number | null>(null)
  const [unitCount, setUnitCount] = useState(1)

  const [form, setForm] = useState({
    name: user?.name || "",
    phone: user?.phone || "",
    date: "",
    people: 1,
    days: 1,
  })

  // On a reload or direct link the user loads after the form is created, so fill Name and Phone
  // when they arrive. A field the guest has typed in (even if they cleared it) is left alone.
  const typed = useRef({ name: false, phone: false })

  useEffect(() => {
    setForm(prev => ({
      ...prev,
      name: typed.current.name ? prev.name : user?.name || prev.name,
      phone: typed.current.phone ? prev.phone : user?.phone || prev.phone,
    }))
  }, [user?.name, user?.phone])

  useEffect(() => {
    if (!id) return

    fetch(`${API}/api/camps/${id}`)
      .then(res => {
        if (!res.ok) throw new Error()
        return res.json()
      })
      .then(data => setCamp(data))
      .catch(() => toast.error("Failed to load camp"))
      .finally(() => setLoading(false))
  }, [id])

  // Says so only when the server reports test payments; a failed check shows nothing.
  useEffect(() => {
    fetch(`${API}/api/health/db`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => setTestMode(data?.paymentMode === "test"))
      .catch(() => {})
  }, [])

  // 🔍 CHECK AVAILABILITY
  useEffect(() => {
    if (
      !id ||
      !form.date ||
      form.date < todayInIndia() ||
      !form.days ||
      form.days < 1 ||
      form.days > MAX_STAY_NIGHTS
    ) {
      setAvailability(null)
      setCheckingAvailability(false)
      return
    }

    const checkOutStr = addDaysToDateString(form.date, form.days)

    const controller = new AbortController()
    setCheckingAvailability(true)

    fetch(
      `${API}/api/properties/${id}/availability?checkIn=${encodeURIComponent(form.date)}&checkOut=${encodeURIComponent(checkOutStr)}`,
      {
        credentials: "include",
        signal: controller.signal,
      }
    )
      .then(async res => {
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}))
          throw new Error(errData.message || "Failed to check availability")
        }
        return res.json()
      })
      .then(data => {
        setAvailability({
          available: Boolean(data.available),
          availableCapacity: data.availableCapacity,
          capacity: data.capacity,
          blocked: Boolean(data.blocked),
        })
      })
      .catch(err => {
        if (err.name !== "AbortError") {
          toast.error(err.message || "Failed to check availability")
          setAvailability(null)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCheckingAvailability(false)
        }
      })

    return () => controller.abort()
  }, [id, form.date, form.days])

  if (loading)
    return (
      <div className="min-h-screen flex items-center justify-center text-xl animate-pulse">
        ⛺ Loading Camp...
      </div>
    )

  if (!camp)
    return (
      <div className="min-h-screen flex items-center justify-center">
        Camp not found ❌
      </div>
    )

  // A property with active price options is priced by them; the first one is preselected.
  // A property without options behaves exactly as before.
  const priceOptions = camp.priceOptions ?? []
  const selectedOption = priceOptions.find(o => o.id === optionId) ?? priceOptions[0] ?? null
  const isPerUnit = selectedOption?.basis === "per_unit"
  const unitName = selectedOption?.unitLabel ?? "unit"

  // Tents/rooms: at most capacity / size (capacity is known once dates are chosen), and guests
  // at most units x size. The server enforces the same rules; this keeps the steppers honest.
  const maxUnits =
    isPerUnit && selectedOption
      ? maxUnitsForCapacity(selectedOption, availability?.availableCapacity ?? availability?.capacity)
      : 1
  const quantity = isPerUnit ? Math.min(Math.max(1, unitCount), maxUnits) : 1
  const maxGuests = isPerUnit && selectedOption ? maxGuestsForUnits(selectedOption, quantity) : Infinity
  const guests = isPerUnit ? Math.min(Math.max(1, Number(form.people) || 1), maxGuests) : Number(form.people || 1)
  // Capacity the stay holds: a tent or room blocks its full size, however many people use it.
  const heldCapacity = isPerUnit ? maxGuests : form.people

  const total = selectedOption
    ? calculateOptionStayTotal(selectedOption, guests, quantity, Number(form.days || 1))
    : calculateStayTotal(
        camp.priceBasis,
        camp.price,
        Number(form.people || 1),
        Number(form.days || 1),
      )
  const lowestOption = lowestPriceOption(priceOptions)

  const today = todayInIndia()
  // The picker's min date does not stop a typed date. The server rejects these too.
  const isPastDate = form.date !== "" && form.date < today
  const staysTooLong = Number(form.days) > MAX_STAY_NIGHTS

  const isSubmitDisabled =
    submitting ||
    !acceptedPolicy ||
    checkingAvailability ||
    staysTooLong ||
    isPastDate ||
    (availability !== null && (!availability.available || heldCapacity > (availability.availableCapacity ?? 0)))

  const handleSubmit = async () => {
    if (!acceptedPolicy) {
      toast.error("Please accept the Terms and the Cancellation Policy")
      return
    }

    if (!isAuthenticated || !user) {
      toast.error("Please login to create a booking")
      return
    }

    if (!form.name || !form.phone || !form.date) {
      toast.error("Please fill all fields")
      return
    }

    if (form.date < todayInIndia()) {
      toast.error(PAST_DATE_MESSAGE)
      return
    }

    if (Number(form.days) > MAX_STAY_NIGHTS) {
      toast.error(`Stays are limited to ${MAX_STAY_NIGHTS} nights`)
      return
    }

    setSubmitting(true)

    try {
      // 1. Create Booking
      const res = await fetch(`${API}/api/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          ...form,
          campId: id,
          total,
          // Only for a property with price options. The server prices the stay from these.
          ...(selectedOption ? { people: guests, priceOptionId: selectedOption.id, quantity } : {}),
        }),
      })

      if (isUnauthorized(res)) {
        await handleSessionExpired({ refreshUser, navigate, returnTo: `/booking/${id}` })
        setSubmitting(false)
        return
      }

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        if (res.status === 409 && errorData.message === "Not enough capacity available for the selected dates") {
          throw new Error("These dates no longer have enough capacity. Please adjust your dates or guest count.")
        }
        if (res.status === 409 && errorData.message === "Property is closed for the selected dates") {
          throw new Error("Property is closed for the selected dates. Please choose different dates.")
        }
        throw new Error(errorData.message || "Booking creation failed")
      }

      const bookingData = await res.json()
      const newBookingId = bookingData.booking?.id

      if (!newBookingId) {
        throw new Error("Invalid booking response from server")
      }

      // 2. Create Razorpay Payment Order
      const orderRes = await fetch(`${API}/api/payments/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ bookingId: newBookingId }),
      })

      if (isUnauthorized(orderRes)) {
        // The booking is saved, so bring the guest back to My Bookings after they sign in.
        await handleSessionExpired({ refreshUser, navigate, returnTo: "/my-bookings" })
        setSubmitting(false)
        return
      }

      if (!orderRes.ok) {
        paymentFailureToast("Booking created, but payment initialization failed.")
        navigate("/my-bookings")
        return
      }

      const orderData = await orderRes.json()

      // 3. Load Razorpay Script
      const scriptLoaded = await loadRazorpayScript()
      if (!scriptLoaded || !window.Razorpay) {
        paymentFailureToast("Razorpay SDK failed to load. Please complete payment in My Bookings.")
        navigate("/my-bookings")
        return
      }

      // 4. Open Razorpay Checkout Modal
      const options: RazorpayOptions = {
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: camp.name,
        description: `Booking #${newBookingId} - ${camp.name}`,
        image: hasImage(camp.image) ? camp.image : undefined,
        order_id: orderData.orderId,
        prefill: {
          name: form.name,
          email: user.email || "",
          // The server's copy has spaces, dashes and brackets removed.
          contact: bookingData.booking.phone || form.phone,
        },
        notes: {
          bookingId: String(newBookingId),
        },
        theme: {
          color: "#22c55e",
        },
        handler: async (response: RazorpaySuccessResponse) => {
          try {
            const verifyRes = await fetch(`${API}/api/payments/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                bookingId: newBookingId,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            })

            if (verifyRes.ok) {
              toast.success("Payment successful & booking confirmed! 🎉")
              navigate(`/booking/success/${newBookingId}`)
            } else if (isUnauthorized(verifyRes)) {
              // Money may already be taken, so keep the "do not pay again" warning as well.
              paymentUnconfirmedToast(newBookingId)
              await handleSessionExpired({ refreshUser, navigate, returnTo: "/my-bookings" })
            } else {
              paymentUnconfirmedToast(newBookingId)
              navigate("/my-bookings")
            }
          } catch {
            paymentUnconfirmedToast(newBookingId)
            navigate("/my-bookings")
          } finally {
            setSubmitting(false)
          }
        },
        modal: {
          ondismiss: () => {
            toast.error("Checkout closed. You can complete payment anytime in My Bookings.")
            setSubmitting(false)
            navigate("/my-bookings")
          },
        },
      }

      const rzp = new window.Razorpay(options)
      rzp.open()
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Booking failed"
      toast.error(message)
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen pt-24 p-6 bg-white text-black dark:bg-gray-900 dark:text-white">

      {/* 🔙 BACK */}
      <button
        onClick={() => navigate(-1)}
        className="mb-6 bg-gray-200 dark:bg-gray-700 px-4 py-2 rounded"
      >
        ⬅ Back
      </button>

      <motion.div
        layout
        className="max-w-3xl mx-auto bg-gray-100 dark:bg-gray-800 rounded-xl overflow-hidden shadow-lg"
      >

        {/* 🖼 PHOTOS: main photo, thumbnails and full-screen view */}
        <div className="p-4 pb-0">
          <PropertyGallery name={camp.name} image={camp.image} images={camp.images} />
        </div>

        {/* 🎬 CONTENT */}
        <motion.div
          variants={contentVariants}
          initial="hidden"
          animate="show"
          className="p-6"
        >

          <h1 className="text-3xl font-bold">{camp.name}</h1>
          <p className="mt-2">📍 {camp.location}</p>

          {/* Google Maps search for the location text; opens in a new tab. */}
          <a
            href={mapsSearchUrl(camp.location)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded font-semibold text-green-800 underline
                       hover:text-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600
                       focus-visible:ring-offset-2 dark:text-green-400 dark:hover:text-green-300
                       dark:focus-visible:ring-green-400 dark:focus-visible:ring-offset-gray-800"
          >
            How to reach
            <ExternalLink aria-hidden="true" size={16} />
            <span className="sr-only">(opens in a new tab)</span>
          </a>

          <ContactLinks phone={camp.contactPhone} />

          {camp.timings && (
            <p className="mt-1 text-sm text-gray-800 dark:text-gray-200">
              <span className="font-semibold">Timings</span>
              <span className="whitespace-pre-line">: {camp.timings}</span>
            </p>
          )}

          {lowestOption ? (
            <p className="text-green-700 dark:text-green-500 text-xl font-bold">
              <span className="mr-1 text-sm font-normal text-gray-600 dark:text-gray-400">From</span>
              {formatRupees(lowestOption.price)}
              <span className="ml-1 text-sm font-normal text-gray-600 dark:text-gray-400">
                {optionUnitText(lowestOption)}
              </span>
            </p>
          ) : (
            <p className="text-green-700 dark:text-green-500 text-xl font-bold">
              ₹{camp.price}
              <span className="ml-1 text-sm font-normal text-gray-600 dark:text-gray-400">
                {priceBasisLabel(camp.priceBasis)}
              </span>
            </p>
          )}

          {/* 📝 FORM */}
          <div className="mt-6 space-y-4 pb-28">

            <div>
              <label htmlFor="booking-name" className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
                👤 Full Name
              </label>
              <input
                id="booking-name"
                placeholder="Your Name"
                value={form.name}
                onChange={e => {
                  typed.current.name = true
                  setForm({ ...form, name: e.target.value })
                }}
                className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-300 outline-none focus:border-green-500 transition"
              />
            </div>

            <div>
              <label htmlFor="booking-phone" className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
                📞 Phone Number
              </label>
              <input
                id="booking-phone"
                placeholder="Phone Number"
                value={form.phone}
                onChange={e => {
                  typed.current.phone = true
                  setForm({ ...form, phone: e.target.value })
                }}
                className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-500 dark:placeholder-gray-300 outline-none focus:border-green-500 transition"
              />
            </div>

            {/* 🏷️ PRICE OPTIONS (only for a property that has them) */}
            {selectedOption && (
              <PriceOptionPicker
                options={priceOptions}
                selectedId={selectedOption.id}
                onSelect={setOptionId}
              />
            )}

            {/* 📅 STAY PARAMETERS SECTION */}
            <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900/60 border border-gray-200 dark:border-gray-700 space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-2">
                Stay Details
              </h3>

              <div>
                <label htmlFor="booking-date" className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
                  📅 Check-in Date
                </label>
                <input
                  id="booking-date"
                  type="date"
                  min={today}
                  value={form.date}
                  onChange={e =>
                    setForm({ ...form, date: e.target.value })
                  }
                  className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white dark:[color-scheme:dark] outline-none focus:border-green-500 transition"
                />
                {isPastDate && (
                  <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
                    {PAST_DATE_MESSAGE}
                  </p>
                )}
              </div>

              {/* Tent/room option: how many units, then guests up to what those units hold. */}
              {isPerUnit && selectedOption && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Stepper
                    id="unit-count"
                    label={`Number of ${unitName}s`}
                    value={quantity}
                    max={maxUnits}
                    onChange={setUnitCount}
                    hint={`Up to ${maxUnits} ${maxUnits === 1 ? unitName : `${unitName}s`} for these dates`}
                  />
                  <Stepper
                    id="guest-count"
                    label="Guests"
                    value={guests}
                    max={maxGuests}
                    onChange={n => setForm({ ...form, people: n })}
                    hint={`Up to ${maxGuests} ${maxGuests === 1 ? "guest" : "guests"} in ${quantity} ${quantity === 1 ? unitName : `${unitName}s`}`}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                {!isPerUnit && (
                  <div>
                    <label htmlFor="booking-guests" className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
                      👥 Number of Guests
                    </label>
                    <input
                      id="booking-guests"
                      type="number"
                      min="1"
                      value={form.people}
                      onChange={e =>
                        setForm({
                          ...form,
                          people: Number(e.target.value),
                        })
                      }
                      className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white outline-none focus:border-green-500 transition"
                      placeholder="Number of People"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="booking-days" className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
                    🗓 Nights
                  </label>
                  <input
                    id="booking-days"
                    type="number"
                    min="1"
                    max={MAX_STAY_NIGHTS}
                    value={form.days}
                    onChange={e =>
                      setForm({
                        ...form,
                        days: Number(e.target.value),
                      })
                    }
                    className="w-full p-3 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-white outline-none focus:border-green-500 transition"
                    placeholder="Nights"
                  />
                  {staysTooLong && (
                    <p className="mt-1 text-xs text-red-700 dark:text-red-400">
                      Stays are limited to {MAX_STAY_NIGHTS} nights.
                    </p>
                  )}
                </div>
              </div>

              {form.date && form.days >= 1 && form.days <= MAX_STAY_NIGHTS && Number.isInteger(form.days) && (
                <p className="text-sm text-gray-700 dark:text-gray-200">
                  Check-out:{" "}
                  <span className="font-semibold">{formatStayDate(addDaysToDateString(form.date, form.days))}</span>
                </p>
              )}

              {/* 🔍 AVAILABILITY STATUS BADGE */}
              {(checkingAvailability || availability !== null) && (
                <div className="pt-1">
                  {checkingAvailability ? (
                    <span className="text-xs font-semibold text-gray-600 dark:text-gray-400 animate-pulse">
                      Checking availability...
                    </span>
                  ) : availability !== null ? (
                    <span
                      className={`text-xs font-bold ${
                        availability.available && heldCapacity <= (availability.availableCapacity ?? 0)
                          ? "text-green-700 dark:text-green-400"
                          : "text-red-700 dark:text-red-400"
                      }`}
                    >
                      {!availability.available
                        ? availability.blocked
                          ? "Property is closed for the selected dates."
                          : "Not available for these dates"
                        : heldCapacity > (availability.availableCapacity ?? 0)
                        ? `Only ${availability.availableCapacity} guests are available for these dates.`
                        : `Available — ${availability.availableCapacity} guests remaining`}
                    </span>
                  ) : null}
                </div>
              )}
            </div>

          </div>

          {/* 💰 STICKY TOTAL BAR */}
          <div className="sticky bottom-0 bg-gray-100/90 dark:bg-gray-800/90 backdrop-blur pt-4 border-t border-gray-300 dark:border-gray-700">

            <section
              aria-label="Cancellation policy summary"
              className="mb-3 rounded-lg border border-gray-200 bg-white p-3 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-900/60 dark:text-gray-300"
            >
              <ul className="list-inside list-disc space-y-1">
                {POLICY_SUMMARY.map(line => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <Link
                to="/cancellation-policy"
                target="_blank"
                className="mt-2 inline-block font-semibold text-green-700 hover:underline dark:text-green-400"
              >
                Read the full cancellation policy
              </Link>
            </section>

            <label className="mb-3 flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={acceptedPolicy}
                onChange={e => setAcceptedPolicy(e.target.checked)}
                required
                className="mt-0.5 h-5 w-5 shrink-0 rounded border-gray-300 text-green-700 focus:ring-green-500"
              />
              <span>
                I accept the{" "}
                <Link to="/terms" target="_blank" className="font-semibold text-green-700 underline dark:text-green-400">
                  Terms
                </Link>{" "}
                and the{" "}
                <Link to="/cancellation-policy" target="_blank" className="font-semibold text-green-700 underline dark:text-green-400">
                  Cancellation Policy
                </Link>
              </span>
            </label>

            <div className="flex justify-between text-lg font-bold">
              <span>Total</span>
              <span className="text-green-700 dark:text-green-500">
                {isPastDate ? "—" : selectedOption ? formatRupees(total) : `₹ ${total}`}
              </span>
            </div>

            {testMode && (
              <p
                role="note"
                className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-2 text-center text-sm font-semibold text-amber-900
                           dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
              >
                Test mode: no real money is charged.
              </p>
            )}

            <p className="mt-3 text-center text-sm font-semibold text-gray-700 dark:text-gray-200">
              Book once, relax completely.
            </p>

            <button
              onClick={handleSubmit}
              disabled={isSubmitDisabled}
              className="w-full mt-2 bg-green-700 py-3 rounded text-lg text-white hover:bg-green-800 transition disabled:opacity-50 font-semibold"
            >
              {submitting ? "Initializing Payment..." : "Proceed to Payment 💳"}
            </button>

          </div>

        </motion.div>
      </motion.div>
    </div>
  )
}

export default Booking
