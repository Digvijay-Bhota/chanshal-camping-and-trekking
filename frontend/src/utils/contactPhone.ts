// A property's own contact number (the API field `contactPhone`). Same rule as the backend
// (CONTACT_PHONE_PATTERN in backend/src/server.ts): 10 to 15 digits with an optional leading +,
// nothing else inside. Keep the two in sync.

export const CONTACT_PHONE_PATTERN = /^\+?\d{10,15}$/
export const CONTACT_PHONE_ERROR = "Contact phone must be 10 to 15 digits with an optional leading +"
export const TIMINGS_MAX_LENGTH = 500
export const TIMINGS_ERROR = `Timings must be at most ${TIMINGS_MAX_LENGTH} characters`

/** The number trimmed, or null when it is empty or not a valid number (then nothing is shown). */
export function usableContactPhone(phone: string | null | undefined): string | null {
  const trimmed = typeof phone === "string" ? phone.trim() : ""
  return CONTACT_PHONE_PATTERN.test(trimmed) ? trimmed : null
}

export function telUrl(phone: string): string {
  return `tel:${phone}`
}

/** wa.me wants the number as digits only, country code included, no + sign. */
export function whatsappUrlFor(phone: string): string {
  return `https://wa.me/${phone.replace(/\D/g, "")}`
}

export type PropertyExtrasErrors = { timings?: string; contactPhone?: string }

/** Checks the admin form's Timings and Contact phone (both optional). */
export function validatePropertyExtras(timings: string, contactPhone: string): PropertyExtrasErrors {
  const errors: PropertyExtrasErrors = {}
  if (timings.trim().length > TIMINGS_MAX_LENGTH) errors.timings = TIMINGS_ERROR
  const phone = contactPhone.trim()
  if (phone !== "" && !CONTACT_PHONE_PATTERN.test(phone)) errors.contactPhone = CONTACT_PHONE_ERROR
  return errors
}

/** What to send: an empty value goes as null so the server clears the field. */
export function emptyToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === "" ? null : trimmed
}
