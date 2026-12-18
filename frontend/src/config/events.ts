// Events section settings. Edit here only.

// WhatsApp number in international format, digits only (no +).
export const WHATSAPP_NUMBER = "917626998813"

// YouTube video ID for the New Year Party video. Leave empty to hide the video slot.
export const NEW_YEAR_VIDEO_ID = ""

export type EventInfo = {
  id: string
  name: string
  dateLabel: string
  blurb: string
  videoId?: string
}

export const EVENTS: EventInfo[] = [
  {
    id: "christmas-party",
    name: "Christmas Party",
    dateLabel: "24 December 2026",
    blurb: "Details coming soon.",
  },
  {
    id: "new-year-party",
    name: "New Year Party",
    dateLabel: "31 December 2026",
    blurb: "Details coming soon.",
    videoId: NEW_YEAR_VIDEO_ID,
  },
]

export const EVENT_PRICE_LABEL = "Sample price: ₹1,500 per person"

export function whatsappEnquiryUrl(event: Pick<EventInfo, "name" | "dateLabel">): string {
  const text = `Hi, I would like to enquire about the ${event.name} on ${event.dateLabel}.`
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`
}
