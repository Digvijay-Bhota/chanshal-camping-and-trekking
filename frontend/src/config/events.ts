// Events section settings. Edit here only.

// WhatsApp number in international format, digits only (no +).
export const WHATSAPP_NUMBER = "917626998813"

// YouTube video ID for the New Year Party video. Leave empty to hide the video slot.
export const NEW_YEAR_VIDEO_ID = ""

export type EventInfo = {
  id: string
  name: string
  dateLabel: string
  /** YYYY-MM-DD. The event is shown until the end of this day in India, then hidden. */
  date: string
  blurb: string
  videoId?: string
}

export const EVENTS: EventInfo[] = [
  {
    id: "christmas-party",
    name: "Christmas Party",
    dateLabel: "24 December 2026",
    date: "2026-12-24",
    blurb: "Details coming soon.",
  },
  {
    id: "new-year-party",
    name: "New Year Party",
    dateLabel: "31 December 2026",
    date: "2026-12-31",
    blurb: "Details coming soon.",
    videoId: NEW_YEAR_VIDEO_ID,
  },
]

/** Events that have not passed yet, judged by today's date in India. */
export function upcomingEvents(today: string): EventInfo[] {
  return EVENTS.filter((event) => today <= event.date)
}

export const EVENT_PRICE_LABEL = "₹1,500 per person"

export function whatsappEnquiryUrl(event: Pick<EventInfo, "name" | "dateLabel">): string {
  const text = `Hi, I would like to enquire about the ${event.name} on ${event.dateLabel}.`
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`
}

// General enquiry from the floating WhatsApp button (not tied to an event or trek).
export const WHATSAPP_GENERAL_MESSAGE = "Hi, I have a question about Chanshal Camping & Trekking"

export function whatsappGeneralUrl(): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(WHATSAPP_GENERAL_MESSAGE)}`
}

// Sent from the "payment not confirmed yet" toast. Carries the booking number so we can find it.
export function whatsappPaymentUrl(bookingId: number | string): string {
  const text = `Hi, I paid for booking #${bookingId} but it still shows unpaid. I paid at (time): `
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`
}
