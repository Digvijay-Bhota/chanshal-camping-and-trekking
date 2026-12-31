// Treks that can be booked online, by slug. The trek pages themselves live in
// frontend/src/config/treks.ts; the ones with `onlineBooking: true` there must be exactly the
// ones listed here, with the same names (checked by test/trek-catalog.test.ts).
// Every other trek is enquiry-only: no batch can be created or booked for it.

export const ONLINE_BOOKING_TREKS: Readonly<Record<string, string>> = {
  churdhar: "Churdhar",
  "chanshal-pass": "Chanshal Pass",
  "chandranahan-lake": "Chandranahan Lake",
  "buran-ghati": "Buran Ghati",
  "rupin-pass": "Rupin Pass",
}

export function isOnlineBookingTrek(slug: unknown): slug is string {
  return typeof slug === "string" && Object.keys(ONLINE_BOOKING_TREKS).includes(slug)
}

/** The trek's name, or the slug itself for a trek that is no longer in the list. */
export function trekName(slug: string): string {
  return isOnlineBookingTrek(slug) ? ONLINE_BOOKING_TREKS[slug] : slug
}
