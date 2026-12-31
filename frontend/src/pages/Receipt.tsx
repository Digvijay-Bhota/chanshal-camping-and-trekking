import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { useAuth } from "../context/AuthContext"
import { addDaysToDateString, formatStayDate } from "../utils/date"
import { formatRupees } from "../utils/pricing"
import { handleSessionExpired, isUnauthorized } from "../utils/sessionExpired"
import { useDocumentTitle } from "../utils/useDocumentTitle"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

type ReceiptBooking = {
  id: number
  name: string
  people: number
  /** Tents or rooms booked; only the option's label says which. */
  quantity?: number | null
  priceOptionLabel?: string | null
  date: string
  checkOut?: string
  days: number
  total: number
  status: string
  paymentStatus: string
  paymentId?: string | null
  amountPaid?: number | null
  camp?: { name: string }
  /** Set for a trek booking, which has a start date and people but no nights or check-out. */
  trek?: { name: string; startDate: string } | null
}

const STATUS_TEXT: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  completed: "Completed",
  cancelled: "Cancelled",
  paid: "Paid",
  refunded: "Refunded",
}

/** Read-only receipt for a booking that was paid for, including one later cancelled or refunded. */
function Receipt() {
  const { bookingId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { refreshUser } = useAuth()

  const [booking, setBooking] = useState<ReceiptBooking | null>(null)
  const [message, setMessage] = useState("Loading receipt...")

  useDocumentTitle(`Receipt for booking #${bookingId}`)

  useEffect(() => {
    const controller = new AbortController()

    fetch(`${API}/api/bookings`, { credentials: "include", signal: controller.signal })
      .then(async res => {
        if (isUnauthorized(res)) {
          await handleSessionExpired({ refreshUser, navigate, returnTo: location.pathname })
          return
        }
        if (!res.ok) throw new Error("Failed to load the receipt")

        const bookings: ReceiptBooking[] = await res.json()
        const found = bookings.find(b => b.id === Number(bookingId))
        if (!found) setMessage("Booking not found")
        else if (found.paymentStatus !== "paid" && found.paymentStatus !== "refunded") {
          setMessage("There is no receipt: this booking has not been paid")
        } else setBooking(found)
      })
      .catch(err => {
        if (err.name !== "AbortError") setMessage("Failed to load the receipt")
      })

    return () => controller.abort()
  }, [bookingId, navigate, location.pathname, refreshUser])

  // The API sends one count for tents and rooms alike, so the option's label tells them apart.
  const rooms = /\brooms?\b/i.test(booking?.priceOptionLabel ?? "") ? booking?.quantity : null

  const rows: [string, string][] = booking
    ? [
        ["Booking ID", `#${booking.id}`],
        ["Guest name", booking.name],
        ...(booking.trek
          ? ([
              ["Trek", booking.trek.name],
              ["Start date", formatStayDate(booking.trek.startDate)],
              ["People", String(booking.people)],
            ] as [string, string][])
          : ([
              ["Stay", booking.camp?.name ?? "Not available"],
              ["Guests", String(booking.people)],
              ...(rooms ? [["Rooms", String(rooms)]] : []),
              ["Check-in", formatStayDate(booking.date)],
              ["Check-out", formatStayDate(booking.checkOut ?? addDaysToDateString(booking.date, booking.days))],
              ["Nights", String(booking.days)],
            ] as [string, string][])),
        ["Amount paid", formatRupees(booking.amountPaid ?? booking.total)],
        ["Payment ID", booking.paymentId ?? "Not available"],
        [
          "Status",
          [booking.status, booking.paymentStatus].map(s => STATUS_TEXT[s] ?? s).join(" · "),
        ],
      ]
    : []

  return (
    <div className="min-h-screen bg-white px-4 pb-16 pt-24 text-gray-900 dark:bg-gray-900 dark:text-white print:min-h-0 print:!bg-white print:pt-0 print:[&_*]:!text-black">
      <div className="mx-auto max-w-xl">
        <h1 className="mb-1 text-2xl font-bold">Booking receipt</h1>
        <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">Chanshal Camping &amp; Trekking</p>

        {booking ? (
          <dl className="divide-y divide-gray-200 rounded-xl border border-gray-200 px-4 dark:divide-gray-700 dark:border-gray-700">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-3">
                <dt className="shrink-0 text-sm text-gray-600 dark:text-gray-300">{label}</dt>
                <dd className="min-w-0 break-words text-right font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p role="status">{message}</p>
        )}

        <div className="mt-6 flex flex-wrap gap-3 print:hidden">
          {booking && (
            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[44px] rounded-lg bg-green-700 px-6 font-semibold text-white hover:bg-green-800"
            >
              Print
            </button>
          )}
          <Link
            to="/my-bookings"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 px-6 font-semibold dark:border-gray-600"
          >
            Back to My Bookings
          </Link>
        </div>
      </div>
    </div>
  )
}

export default Receipt
