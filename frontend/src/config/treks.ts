// Treks section data. Edit here only.
//
// EVERYTHING BELOW IS PLACEHOLDER CONTENT. Names of regions, numbers, itineraries and gear
// lists are made up to show the layout and are not facts. While `isSample` is true the site
// shows a "Sample details" badge on the card and a note on the detail page.
//
// To publish real details for a trek: replace its fields with real values and set
// `isSample: false`. The badge and the note disappear for that trek only.
//
// `image` is optional. Use a file you host yourself, e.g. "/images/treks/churdhar-cover.webp" placed in
// frontend/public/images/treks/ (no hot-linking other sites). Without it a gradient is shown.

import { WHATSAPP_NUMBER } from "./events"

export type TrekDifficulty = "Easy" | "Moderate" | "Difficult"

export type TrekItineraryDay = {
  day: number
  title: string
  text: string
}

export type Trek = {
  slug: string
  name: string
  region: string
  difficulty: TrekDifficulty
  durationDays: number
  distanceKm: number
  maxAltitudeM: number
  bestSeason: string
  summary: string
  highlights: string[]
  itinerary: TrekItineraryDay[]
  thingsToCarry: string[]
  image?: string
  isSample: boolean
}

const PLACEHOLDER_REGION = "Region to be confirmed"
const PLACEHOLDER_SEASON = "Season to be confirmed"

const PLACEHOLDER_GEAR = [
  "Placeholder item: backpack",
  "Placeholder item: water bottle",
  "Placeholder item: warm layer",
  "Placeholder item: trekking shoes",
]

export const TREKS: Trek[] = [
  {
    slug: "churdhar",
    name: "Churdhar",
    region: PLACEHOLDER_REGION,
    difficulty: "Moderate",
    durationDays: 2,
    distanceKm: 12,
    maxAltitudeM: 3000,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary. Replace this text with a real description of the Churdhar trek.",
    highlights: [
      "Placeholder highlight one",
      "Placeholder highlight two",
      "Placeholder highlight three",
    ],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the first day of the itinerary." },
      { day: 2, title: "Placeholder day 2", text: "Placeholder text for the second day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    image: "/images/treks/churdhar-cover.webp",
    isSample: true,
  },
  {
    slug: "chanshal-pass",
    name: "Chanshal Pass",
    region: PLACEHOLDER_REGION,
    difficulty: "Difficult",
    durationDays: 3,
    distanceKm: 20,
    maxAltitudeM: 3500,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary. Replace this text with a real description of the Chanshal Pass trek.",
    highlights: [
      "Placeholder highlight one",
      "Placeholder highlight two",
      "Placeholder highlight three",
    ],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the first day of the itinerary." },
      { day: 2, title: "Placeholder day 2", text: "Placeholder text for the second day of the itinerary." },
      { day: 3, title: "Placeholder day 3", text: "Placeholder text for the third day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    isSample: true,
  },
  {
    slug: "sample-ridge-trek",
    name: "Sample Ridge Trek",
    region: PLACEHOLDER_REGION,
    difficulty: "Easy",
    durationDays: 1,
    distanceKm: 6,
    maxAltitudeM: 2000,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary for a sample trek. Replace this entry with a real trek.",
    highlights: ["Placeholder highlight one", "Placeholder highlight two"],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the only day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    isSample: true,
  },
  {
    slug: "sample-meadow-trek",
    name: "Sample Meadow Trek",
    region: PLACEHOLDER_REGION,
    difficulty: "Easy",
    durationDays: 2,
    distanceKm: 9,
    maxAltitudeM: 2400,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary for a sample trek. Replace this entry with a real trek.",
    highlights: ["Placeholder highlight one", "Placeholder highlight two"],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the first day of the itinerary." },
      { day: 2, title: "Placeholder day 2", text: "Placeholder text for the second day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    isSample: true,
  },
  {
    slug: "sample-valley-trek",
    name: "Sample Valley Trek",
    region: PLACEHOLDER_REGION,
    difficulty: "Moderate",
    durationDays: 4,
    distanceKm: 28,
    maxAltitudeM: 3200,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary for a sample trek. Replace this entry with a real trek.",
    highlights: ["Placeholder highlight one", "Placeholder highlight two", "Placeholder highlight three"],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the first day of the itinerary." },
      { day: 2, title: "Placeholder day 2", text: "Placeholder text for the second day of the itinerary." },
      { day: 3, title: "Placeholder day 3", text: "Placeholder text for the third day of the itinerary." },
      { day: 4, title: "Placeholder day 4", text: "Placeholder text for the fourth day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    isSample: true,
  },
  {
    slug: "sample-summit-trek",
    name: "Sample Summit Trek",
    region: PLACEHOLDER_REGION,
    difficulty: "Difficult",
    durationDays: 5,
    distanceKm: 36,
    maxAltitudeM: 4200,
    bestSeason: PLACEHOLDER_SEASON,
    summary: "Placeholder summary for a sample trek. Replace this entry with a real trek.",
    highlights: ["Placeholder highlight one", "Placeholder highlight two", "Placeholder highlight three"],
    itinerary: [
      { day: 1, title: "Placeholder day 1", text: "Placeholder text for the first day of the itinerary." },
      { day: 2, title: "Placeholder day 2", text: "Placeholder text for the second day of the itinerary." },
      { day: 3, title: "Placeholder day 3", text: "Placeholder text for the third day of the itinerary." },
      { day: 4, title: "Placeholder day 4", text: "Placeholder text for the fourth day of the itinerary." },
      { day: 5, title: "Placeholder day 5", text: "Placeholder text for the fifth day of the itinerary." },
    ],
    thingsToCarry: PLACEHOLDER_GEAR,
    isSample: true,
  },
]

export function findTrekBySlug(slug: string | undefined): Trek | undefined {
  return slug ? TREKS.find((trek) => trek.slug === slug) : undefined
}

export function formatDuration(days: number): string {
  return days === 1 ? "1 day" : `${days} days`
}

export function trekWhatsappEnquiryUrl(trek: Pick<Trek, "name">): string {
  const text = `Hi, I would like to enquire about the ${trek.name} trek.`
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`
}
