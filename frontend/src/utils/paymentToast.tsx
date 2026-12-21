import toast from "react-hot-toast"
import { whatsappGeneralUrl, whatsappPaymentUrl } from "../config/events"

export const PAYMENT_TOAST_ID = "payment-failure"
export const PAYMENT_TOAST_DURATION_MS = 15000
export const PAYMENT_UNCONFIRMED_TOAST_ID = "payment-unconfirmed"
export const PAYMENT_UNCONFIRMED_TOAST_DURATION_MS = 30000

// Payment-failure message that stays for 15 seconds and can be dismissed. The booking is
// already saved when this shows, so it tells the guest how to try again. Pass our own fixed
// message only, never raw server text. Same id every time so repeated failures replace
// the old toast instead of stacking.
export function paymentFailureToast(message: string): string {
  return toast.custom(
    (t) =>
      t.visible ? (
        <div
          role="alert"
          className="w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-red-300 bg-white p-4 text-sm text-gray-900 shadow-lg dark:border-red-700 dark:bg-gray-800 dark:text-gray-100"
        >
          <p className="font-semibold">{message}</p>
          <p className="mt-1">
            Your booking is saved. Tap Pay Now to try again, or{" "}
            <a
              href={whatsappGeneralUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-800 underline dark:text-emerald-300"
            >
              message us on WhatsApp
            </a>
            .
          </p>
          <button
            type="button"
            onClick={() => toast.dismiss(t.id)}
            className="mt-3 min-h-[44px] w-full rounded-md border border-gray-300 bg-gray-100 px-4 text-sm font-semibold text-gray-900 hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-gray-500 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600"
          >
            Dismiss
          </button>
        </div>
      ) : null,
    { id: PAYMENT_TOAST_ID, duration: PAYMENT_TOAST_DURATION_MS },
  )
}

// Shown when /api/payments/verify fails or the network drops after the guest has paid. The money
// may already be taken and the webhook usually confirms it, so the guest must not pay again.
// Fixed text only, never server text. Stays 30 seconds and can be dismissed.
export function paymentUnconfirmedToast(bookingId: number | string): string {
  return toast.custom(
    (t) =>
      t.visible ? (
        <div
          role="alert"
          className="w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-red-300 bg-white p-4 text-sm text-gray-900 shadow-lg dark:border-red-700 dark:bg-gray-800 dark:text-gray-100"
        >
          <p className="font-semibold">We could not confirm your payment yet.</p>
          <p className="mt-1">
            If money was taken, do NOT pay again. Refresh My Bookings in a minute. If it still shows
            unpaid,{" "}
            <a
              href={whatsappPaymentUrl(bookingId)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-emerald-800 underline dark:text-emerald-300"
            >
              message us on WhatsApp
            </a>{" "}
            with booking #{bookingId} and the time you paid.
          </p>
          <button
            type="button"
            onClick={() => toast.dismiss(t.id)}
            className="mt-3 min-h-[44px] w-full rounded-md border border-gray-300 bg-gray-100 px-4 text-sm font-semibold text-gray-900 hover:bg-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-gray-500 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600"
          >
            Dismiss
          </button>
        </div>
      ) : null,
    { id: PAYMENT_UNCONFIRMED_TOAST_ID, duration: PAYMENT_UNCONFIRMED_TOAST_DURATION_MS },
  )
}
