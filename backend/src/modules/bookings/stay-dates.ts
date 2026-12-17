// Resolves a stay's checkOut and nights from the same dates, so the nights a guest is
// charged for always match the nights they are booked for. All date math is UTC.

const DAY_MS = 24 * 60 * 60 * 1000
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function parseIsoDateUtc(value: string): number | null {
  if (!ISO_DATE.test(value)) return null
  const ms = Date.parse(`${value}T00:00:00Z`)
  if (Number.isNaN(ms)) return null
  // Reject dates JS silently rolls over (e.g. 2030-02-31).
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null
}

export function nightsBetween(checkIn: string, checkOut: string): number | null {
  const inMs = parseIsoDateUtc(checkIn)
  const outMs = parseIsoDateUtc(checkOut)
  if (inMs === null || outMs === null) return null
  const nights = Math.round((outMs - inMs) / DAY_MS)
  return nights >= 1 ? nights : null
}

export type StayInput = {
  checkIn: string
  checkOut?: string | null
  days?: number | null
}

export type ResolvedStay =
  | { ok: true; checkOut: string; nights: number }
  | { ok: false; error: string }

export function resolveStay(input: StayInput): ResolvedStay {
  const inMs = parseIsoDateUtc(input.checkIn)
  if (inMs === null) return { ok: false, error: "Invalid check-in date" }

  const hasCheckOut = input.checkOut !== undefined && input.checkOut !== null
  const hasDays = input.days !== undefined && input.days !== null

  if (hasDays && (!Number.isInteger(input.days) || (input.days as number) < 1)) {
    return { ok: false, error: "Days must be a positive integer" }
  }

  if (!hasCheckOut && !hasDays) {
    return { ok: false, error: "Provide checkOut or days" }
  }

  if (!hasCheckOut) {
    const nights = input.days as number
    const checkOut = new Date(inMs + nights * DAY_MS).toISOString().slice(0, 10)
    return { ok: true, checkOut, nights }
  }

  const checkOut = input.checkOut as string
  if (parseIsoDateUtc(checkOut) === null) {
    return { ok: false, error: "Invalid check-out date" }
  }
  const nights = nightsBetween(input.checkIn, checkOut)
  if (nights === null) {
    return { ok: false, error: "Check-out date must be after check-in date" }
  }
  if (hasDays && input.days !== nights) {
    return {
      ok: false,
      error: `days (${input.days}) does not match the ${nights} night(s) between checkIn and checkOut`,
    }
  }
  return { ok: true, checkOut, nights }
}
