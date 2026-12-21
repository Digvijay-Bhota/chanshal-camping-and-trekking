import { useEffect, useId, useRef } from "react"
import type { KeyboardEvent } from "react"

type Props = {
  bookingId: number
  /** Formatted refund amount (e.g. "5,000") for a paid, refundable booking; null otherwise. */
  refundAmount: string | null
  /** True while the cancel request is running. */
  pending: boolean
  onKeep: () => void
  onConfirm: () => void
}

/**
 * Confirm step shown before a booking is cancelled. Sends nothing itself: the parent decides what
 * "confirm" does. The parent is also responsible for returning focus to the button that opened it.
 */
export default function CancelBookingDialog({ bookingId, refundAmount, pending, onKeep, onConfirm }: Props) {
  const titleId = useId()
  const descId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)

  // Safe default: focus lands on "Keep booking", never on the destructive button.
  useEffect(() => {
    keepRef.current?.focus()
  }, [])

  // Disabled buttons cannot hold focus, so park it on the dialog itself to keep it inside.
  useEffect(() => {
    if (pending) panelRef.current?.focus()
  }, [pending])

  // Esc closes the dialog, except while the request is running.
  useEffect(() => {
    if (pending) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onKeep()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [pending, onKeep])

  // Keep Tab / Shift+Tab inside the dialog.
  const trapTab = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return
    const first = keepRef.current
    const last = confirmRef.current
    if (!first || !last) return
    if (pending) {
      e.preventDefault()
      return
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={e => {
        if (e.target === e.currentTarget && !pending) onKeep()
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        onKeyDown={trapTab}
        className="w-full max-w-md rounded-xl bg-white p-6 text-gray-900 shadow-2xl outline-none dark:bg-gray-800 dark:text-white"
      >
        <h2 id={titleId} className="mb-2 text-xl font-bold">
          Cancel booking #{bookingId}?
        </h2>

        <p id={descId} className="mb-6 text-sm text-gray-700 dark:text-gray-200">
          {refundAmount !== null
            ? `Your full refund of ₹${refundAmount} will be started right away. This cannot be undone.`
            : "This cannot be undone."}
        </p>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            ref={keepRef}
            type="button"
            onClick={onKeep}
            disabled={pending}
            className="min-h-[44px] rounded bg-gray-200 px-4 py-2 text-sm font-semibold text-gray-900 transition hover:bg-gray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-500 focus-visible:ring-offset-2 disabled:opacity-50 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600 dark:focus-visible:ring-gray-300 dark:focus-visible:ring-offset-gray-800"
          >
            Keep booking
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="min-h-[44px] rounded bg-red-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-700 focus-visible:ring-offset-2 disabled:opacity-50 dark:focus-visible:ring-red-400 dark:focus-visible:ring-offset-gray-800"
          >
            {pending ? "Cancelling..." : "Yes, cancel booking"}
          </button>
        </div>
      </div>
    </div>
  )
}
