import { expireStaleBookings } from "./booking.repository"

export const EXPIRY_SWEEP_INTERVAL_MS = 5 * 60 * 1000

export type SweepLogger = {
  info: (message: string, context?: Record<string, unknown>) => void
  error: (message: string, context?: Record<string, unknown>) => void
}

// True while a sweep is running, so a slow sweep is never started a second time on top
// of itself (the timer just skips that tick).
let sweepInProgress = false

// Runs one sweep. Never throws: errors are logged and swallowed so a failing sweep cannot
// crash the server or stop the timer. Returns the cancelled ids, or null when the sweep
// was skipped (one already running) or failed.
export async function runExpirySweep(log: SweepLogger): Promise<number[] | null> {
  if (sweepInProgress) return null
  sweepInProgress = true
  try {
    const expiredIds = await expireStaleBookings()
    if (expiredIds.length > 0) {
      log.info("Expired unpaid bookings", { count: expiredIds.length, bookingIds: expiredIds })
    }
    return expiredIds
  } catch (error) {
    log.error("Booking expiry sweep failed", { error })
    return null
  } finally {
    sweepInProgress = false
  }
}

// Starts the periodic sweep (plus one run right away, since the process may just have woken
// up). The timer is unref'd so it never keeps the process alive by itself.
export function startExpirySweep(
  log: SweepLogger,
  intervalMs: number = EXPIRY_SWEEP_INTERVAL_MS,
): NodeJS.Timeout {
  void runExpirySweep(log)
  const timer = setInterval(() => {
    void runExpirySweep(log)
  }, intervalMs)
  timer.unref()
  return timer
}
