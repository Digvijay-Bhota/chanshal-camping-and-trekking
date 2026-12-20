// Guest cancellation window for PAID bookings. Edit the numbers here only.
//
// - Check-in at least `standardCutoffDays` away: guest can cancel and gets a full refund.
// - Stay includes a peak night: the cutoff is `peakCutoffDays` instead.
// - Inside the cutoff the guest must contact us (WhatsApp); only an admin can cancel.
// Unpaid bookings are not covered: a guest can always cancel those.

import { nightsBetween } from "../modules/bookings/stay-dates"

const DAY_MS = 24 * 60 * 60 * 1000

export const CANCELLATION_POLICY = {
  standardCutoffDays: 7,
  peakCutoffDays: 15,
  // A night that starts on one of these dates is a peak night, every year ("MM-DD").
  peakMonthDays: ["12-24", "12-31"] as readonly string[],
  // Extra peak nights for specific years: inclusive "YYYY-MM-DD" ranges of nights.
  // Empty for now, e.g. { from: "2027-03-05", to: "2027-03-07" }.
  extraPeakRanges: [] as readonly { from: string; to: string }[],
  // International format, digits only (no +).
  whatsappNumber: "917626998813",
}

export type CancellationDecision = {
  allowed: boolean
  /** Whole days from `today` (India date) to check-in; negative once check-in has passed. */
  daysBefore: number
  isPeak: boolean
  cutoffDays: number
}

function dayNumber(isoDate: string): number {
  return Math.round(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS)
}

function isPeakNight(isoDate: string): boolean {
  if (CANCELLATION_POLICY.peakMonthDays.includes(isoDate.slice(5))) return true
  return CANCELLATION_POLICY.extraPeakRanges.some((r) => isoDate >= r.from && isoDate <= r.to)
}

// A stay is peak if any of its nights is peak. Nights run from checkIn up to, but not
// including, checkOut (a guest leaving on 31 Dec does not stay the night of 31 Dec).
function isPeakStay(checkIn: string, checkOut: string): boolean {
  const nights = nightsBetween(checkIn, checkOut)
  if (nights === null) return isPeakNight(checkIn)
  const start = dayNumber(checkIn)
  for (let i = 0; i < nights; i++) {
    const night = new Date((start + i) * DAY_MS).toISOString().slice(0, 10)
    if (isPeakNight(night)) return true
  }
  return false
}

/**
 * Whether a guest may cancel a paid booking for a refund. All arguments are YYYY-MM-DD
 * strings; `today` must be the India date (todayInIndia()), so the count is in whole days
 * in India time.
 */
export function evaluateCancellation(
  checkIn: string,
  checkOut: string,
  today: string,
): CancellationDecision {
  const isPeak = isPeakStay(checkIn, checkOut)
  const cutoffDays = isPeak
    ? CANCELLATION_POLICY.peakCutoffDays
    : CANCELLATION_POLICY.standardCutoffDays
  const daysBefore = dayNumber(checkIn) - dayNumber(today)
  return { allowed: daysBefore >= cutoffDays, daysBefore, isPeak, cutoffDays }
}

export function cancellationBlockedMessage(decision: CancellationDecision): string {
  return (
    `Paid bookings can only be cancelled online ${decision.cutoffDays} or more days before check-in` +
    `${decision.isPeak ? " (peak dates)" : ""}. ` +
    `Please contact us on WhatsApp (${CANCELLATION_POLICY.whatsappNumber}) to cancel this booking.`
  )
}
