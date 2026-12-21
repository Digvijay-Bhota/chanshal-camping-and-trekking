// Keep the numbers in sync with backend/src/config/cancellation-policy.ts
//
// Policy pages (/refund-policy, /terms, /privacy) and the booking-page summary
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
export const PEAK_PARTIAL_MIN_DAYS = 8 // 8 to 14 days     -> 50% (WhatsApp)
// Under PEAK_PARTIAL_MIN_DAYS -> no refund.

// Add other peak dates here only after adding them to backend extraPeakRanges
export const PEAK_DATES_LABEL = "24 Dec and 31 Dec"

// Unpaid pending bookings are released after this many minutes.
// Keep in sync with UNPAID_BOOKING_EXPIRY_MINUTES in backend/src/modules/bookings/booking.repository.ts
export const UNPAID_BOOKING_EXPIRY_MINUTES = 30

export const REFUND_WORKING_DAYS = "5 to 7 working days"

export const LAST_UPDATED = "20 December 2026"

/* ================= CONTACT ================= */

export const CONTACT_WHATSAPP_NUMBER = WHATSAPP_NUMBER
export const CONTACT_WHATSAPP_URL = `https://wa.me/${WHATSAPP_NUMBER}`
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

// Short summary shown on the booking page (3 lines).
export const POLICY_SUMMARY: string[] = [
  `${NORMAL_FULL_REFUND_MIN_DAYS} or more days before check-in: 100% refund (${PEAK_FULL_REFUND_MIN_DAYS} or more days on peak dates).`,
  `${NORMAL_PARTIAL_MIN_DAYS} to ${NORMAL_FULL_REFUND_MIN_DAYS} days: ${PARTIAL_REFUND_PERCENT}%, arranged on WhatsApp. Under ${NORMAL_PARTIAL_MIN_DAYS} days or a no-show: no refund.`,
  "Full refund or free date change if we cancel, or if road or weather closes the place.",
]

export const REFUND_POLICY: PolicyPageContent = {
  path: "/refund-policy",
  title: "Refund & Cancellation Policy",
  documentTitle: `Refund Policy | ${BRAND}`,
  intro:
    "This page explains what you get back if you cancel a booking. Days are counted before the check-in date, in Indian time (IST).",
  sections: [
    {
      heading: "Normal dates",
      bullets: [
        `${NORMAL_FULL_REFUND_MIN_DAYS} or more days before check-in: 100% refund.`,
        `${NORMAL_PARTIAL_MIN_DAYS} to ${NORMAL_FULL_REFUND_MIN_DAYS} days before check-in: ${PARTIAL_REFUND_PERCENT}% refund, arranged on WhatsApp.`,
        `Under ${NORMAL_PARTIAL_MIN_DAYS} days before check-in, or if you do not turn up (no-show): no refund.`,
      ],
    },
    {
      heading: "Peak dates",
      paragraphs: [
        `Peak dates are ${PEAK_DATES_LABEL}. Longer notice is needed on these dates.`,
      ],
      bullets: [
        `${PEAK_FULL_REFUND_MIN_DAYS} or more days before check-in: 100% refund.`,
        `${PEAK_PARTIAL_MIN_DAYS} to ${PEAK_FULL_REFUND_MIN_DAYS - 1} days before check-in: ${PARTIAL_REFUND_PERCENT}% refund, arranged on WhatsApp.`,
        `Under ${PEAK_PARTIAL_MIN_DAYS} days before check-in, or a no-show: no refund.`,
      ],
    },
    {
      heading: "If we cancel, or the road or weather closes the place",
      paragraphs: [
        "If we cancel your booking, or if a road closure or bad weather means the place cannot be reached or opened, you get a full refund or a free change of date. The choice is yours.",
      ],
    },
    {
      heading: "How to cancel",
      paragraphs: [
        "You can cancel on the website only when a full refund applies. In every other case, please contact us on WhatsApp and we will arrange it with you.",
        `WhatsApp: ${CONTACT_WHATSAPP_DISPLAY}`,
      ],
    },
    {
      heading: "How refunds are paid",
      paragraphs: [
        `Refunds go back to the original payment method within ${REFUND_WORKING_DAYS}. Your bank may take a little extra time to show it.`,
      ],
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
        "Availability and prices shown on the website can change until a booking is confirmed.",
      ],
    },
    {
      heading: "Cancellations and refunds",
      paragraphs: [
        "Cancellations and refunds follow our Refund & Cancellation Policy. By booking you accept it.",
      ],
    },
    {
      heading: "Your stay",
      paragraphs: [
        "Mountain places depend on weather and road conditions. Please follow the instructions of our team on site and take care of your own belongings.",
        "We may ask a guest to leave if they put others at risk or damage the property.",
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
        "We use this information to create and manage your account, confirm and look after your bookings, and contact you about them.",
      ],
    },
    {
      heading: "Payments",
      paragraphs: [
        "Payments are processed by Razorpay. We never see or store your card details.",
      ],
    },
    {
      heading: "Contact us",
      paragraphs: [
        `For any question about your information, contact us on WhatsApp: ${CONTACT_WHATSAPP_DISPLAY}`,
      ],
    },
  ],
}
