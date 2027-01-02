// Keep the numbers in sync with backend/src/config/cancellation-policy.ts
//
// Policy pages (/cancellation-policy, /terms, /privacy) and the booking-page summary
// are all driven from this file. Edit here only.
//
// NOTE: the legal wording below is plain-language draft text. It needs human
// review before real payments are taken.

import { WHATSAPP_NUMBER } from "./events"
import { SITE_NAME as BRAND } from "./site"

/* ================= NUMBERS ================= */

// Normal dates: days are counted before check-in, in Indian time.
export const NORMAL_FULL_REFUND_MIN_DAYS = 7 // 7 or more days  -> 100%
export const NORMAL_PARTIAL_MIN_DAYS = 3 // 3 to under 7    -> 50% (WhatsApp)
export const PARTIAL_REFUND_PERCENT = 50
// Under NORMAL_PARTIAL_MIN_DAYS, or a no-show -> no refund.

// Peak dates.
export const PEAK_FULL_REFUND_MIN_DAYS = 15 // 15 or more days -> 100%
// Not in the backend: these refunds are handled by hand on WhatsApp.
export const PEAK_PARTIAL_MIN_DAYS = 8 // 8 to 14 days     -> 50% (WhatsApp)
// Under PEAK_PARTIAL_MIN_DAYS, or a no-show -> no refund.

// Add other peak dates here only after adding them to backend extraPeakRanges
export const PEAK_DATES_LABEL = "24 or 31 December"

// Unpaid pending bookings are released after this many minutes.
// Keep in sync with UNPAID_BOOKING_EXPIRY_MINUTES in backend/src/modules/bookings/booking.repository.ts
export const UNPAID_BOOKING_EXPIRY_MINUTES = 30

export const LAST_UPDATED = "24 December 2026"

/* ================= CONTACT ================= */

export const CONTACT_WHATSAPP_NUMBER = WHATSAPP_NUMBER
export const CONTACT_WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}`
// The 10 digit number without the country code, as guests dial it in India.
export const CONTACT_LOCAL_NUMBER = WHATSAPP_NUMBER.slice(2)
// Display form, e.g. "+91 76269 98813" (assumes a 91 country code + 10 digit number).
export const CONTACT_WHATSAPP_DISPLAY = `+${WHATSAPP_NUMBER.slice(0, 2)} ${WHATSAPP_NUMBER.slice(2, 7)} ${WHATSAPP_NUMBER.slice(7)}`

/* ================= PAGE CONTENT ================= */

export type PolicySection = {
  heading: string
  // Each entry is one paragraph.
  paragraphs?: string[]
  // Optional bullet list shown after the paragraphs.
  bullets?: string[]
}

export type PolicyPageContent = {
  path: string
  title: string // page <h1>
  documentTitle: string
  intro: string
  sections: PolicySection[]
}

// Short summary shown on the booking page (4 lines).
export const POLICY_SUMMARY: string[] = [
  `Other dates: full refund ${NORMAL_FULL_REFUND_MIN_DAYS} or more days before check-in.`,
  `Other dates, ${NORMAL_PARTIAL_MIN_DAYS} to ${NORMAL_FULL_REFUND_MIN_DAYS} days: ${PARTIAL_REFUND_PERCENT}% refund, asked on WhatsApp. Under ${NORMAL_PARTIAL_MIN_DAYS} days or no-show: no refund.`,
  `Stays that include ${PEAK_DATES_LABEL}: full refund ${PEAK_FULL_REFUND_MIN_DAYS} or more days before check-in, ${PARTIAL_REFUND_PERCENT}% at ${PEAK_PARTIAL_MIN_DAYS} to ${PEAK_FULL_REFUND_MIN_DAYS - 1} days (on WhatsApp), no refund under ${PEAK_PARTIAL_MIN_DAYS} days or for a no-show.`,
  "If the host cancels: full refund.",
]

const SELF_CANCEL = "You can cancel in My Bookings and the refund goes back to your original payment method."
const ASK_ON_WHATSAPP = `Ask on WhatsApp ${CONTACT_LOCAL_NUMBER}; we process it by hand.`

export const REFUND_POLICY: PolicyPageContent = {
  path: "/cancellation-policy",
  title: "Cancellation Policy",
  documentTitle: `Cancellation Policy | ${BRAND}`,
  intro:
    "This page explains what you get back if your booking is cancelled. Days are counted before the check-in date, in Indian time (IST).",
  sections: [
    {
      heading: "Other dates",
      paragraphs: [`For stays that do not include ${PEAK_DATES_LABEL}.`],
      bullets: [
        `${NORMAL_FULL_REFUND_MIN_DAYS} or more days before check-in: full refund. ${SELF_CANCEL}`,
        `${NORMAL_PARTIAL_MIN_DAYS} to ${NORMAL_FULL_REFUND_MIN_DAYS} days before check-in: ${PARTIAL_REFUND_PERCENT}% refund. ${ASK_ON_WHATSAPP}`,
        `Under ${NORMAL_PARTIAL_MIN_DAYS} days, or no-show: no refund.`,
      ],
    },
    {
      heading: `Stays that include ${PEAK_DATES_LABEL}`,
      bullets: [
        `${PEAK_FULL_REFUND_MIN_DAYS} or more days before check-in: full refund. ${SELF_CANCEL}`,
        `${PEAK_PARTIAL_MIN_DAYS} to ${PEAK_FULL_REFUND_MIN_DAYS - 1} days before check-in: ${PARTIAL_REFUND_PERCENT}% refund. ${ASK_ON_WHATSAPP}`,
        `Under ${PEAK_PARTIAL_MIN_DAYS} days, or no-show: no refund.`,
      ],
    },
    {
      heading: "Unpaid bookings",
      paragraphs: [`Unpaid bookings are released after ${UNPAID_BOOKING_EXPIRY_MINUTES} minutes.`],
    },
    {
      heading: "If the host cancels",
      paragraphs: ["If the host cancels, you get a full refund."],
    },
  ],
}

export const TERMS: PolicyPageContent = {
  path: "/terms",
  title: "Terms of Use",
  documentTitle: `Terms | ${BRAND}`,
  intro: `These are the simple terms for using this website and booking with ${BRAND}.`,
  sections: [
    {
      heading: "Bookings",
      paragraphs: [
        "A booking is confirmed only after your payment is successful. Please check your dates, number of guests and phone number before you pay.",
        "You are booking a stay at the host's property.",
        "Prices are in Indian rupees (INR). Availability and prices shown on the website can change until a booking is confirmed.",
      ],
    },
    {
      heading: "Cancellations and refunds",
      paragraphs: [
        "Cancellations and refunds follow our Cancellation Policy. By booking you accept it.",
      ],
    },
    {
      heading: "Your stay",
      paragraphs: [
        "Check-in and check-out follow the property's timings.",
        "Mountain places depend on weather and road conditions. Please follow the instructions of our team on site and take care of your own belongings.",
        "We may refuse unsafe or abusive guests, and ask a guest to leave if they put others at risk or damage the property.",
      ],
    },
    {
      heading: "Your account",
      paragraphs: [
        "Please give correct details and keep your password private. You are responsible for activity on your account.",
      ],
    },
    {
      heading: "Changes to these terms",
      paragraphs: [
        "We may update these terms. The date at the top of this page shows when they last changed.",
      ],
    },
    {
      heading: "Questions",
      paragraphs: [`Contact us on WhatsApp: ${CONTACT_WHATSAPP_DISPLAY}`],
    },
  ],
}

export const PRIVACY: PolicyPageContent = {
  path: "/privacy",
  title: "Privacy Policy",
  documentTitle: `Privacy | ${BRAND}`,
  intro: "This page explains what information we collect and how we use it.",
  sections: [
    {
      heading: "What we collect",
      bullets: [
        "Your name",
        "Your email address",
        "Your phone number",
        "Your bookings (dates, guests, property and payment status)",
      ],
    },
    {
      heading: "How we use it",
      paragraphs: [
        "We collect your name, email, phone number and booking details only to run bookings: to manage your account, confirm your bookings and contact you about them.",
        "We do not sell your data.",
      ],
    },
    {
      heading: "Visit statistics",
      paragraphs: [
        "We use Vercel Web Analytics to count page views. It does not use cookies, and we do not send it your name, email or phone number.",
      ],
    },
    {
      heading: "Payments",
      paragraphs: [
        "Payments are handled by Razorpay. We never see or store your card details.",
      ],
    },
    {
      heading: "Deleting your data",
      paragraphs: [`To ask us to delete your data, message us on WhatsApp: ${CONTACT_WHATSAPP_DISPLAY}`],
    },
    {
      heading: "Contact us",
      paragraphs: [
        `For any question about your information, contact us on WhatsApp: ${CONTACT_WHATSAPP_DISPLAY}`,
      ],
    },
  ],
}
