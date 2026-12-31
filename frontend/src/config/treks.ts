// Treks section data. Edit here only.
//
// Treks are information pages with a WhatsApp enquiry. A trek with `onlineBooking` can also be
// booked and paid online on the dates the owner opens in Admin > Manage Treks; dates, prices and
// seats come only from the server, so do not add any here. Those treks must also be listed in
// backend/src/modules/treks/trek-catalog.ts (a backend test compares the two).
//
// Facts are approximate, from public trek guides and the owner, and every trek page says so. Every fact
// field is optional: leave one out and the site hides that fact or section completely. Never fill
// a gap with filler text.
//
// Itineraries list only the days that are known. Set `itineraryIsPartial` when days are missing,
// so the page says the full plan is fixed with the guide.
//
// Photos are files in frontend/public/images/treks/<slug>/: NN.webp (1600 px long edge) and
// NN-thumb.webp (480 px), with all metadata (GPS included) removed before adding them. The first
// photo is the cover. `alt` describes only what is visible. No hot-linking other sites.
//
// `stayPropertyName` must match a property name exactly (case is ignored). The "Stay near this
// trek" card appears only while the public camps list has a property with that name.

import { WHATSAPP_NUMBER } from "./events"

export type TrekDifficulty = "Easy" | "Easy to Moderate" | "Moderate" | "Moderate to Difficult" | "Difficult"

export type TrekItineraryDay = {
  day: number
  title: string
  text?: string
}

/** Where a reused photo came from. Photos the owner took need none. */
export type PhotoCredit = {
  author: string
  /** Short licence name, e.g. "CC BY-SA 4.0". */
  licence: string
  /** The licence text. */
  licenceUrl: string
  /** The page of the original file, so anyone can check it. */
  sourceUrl: string
}

export type TrekPhoto = {
  src: string
  thumb: string
  alt: string
  credit?: PhotoCredit
}

export type Trek = {
  slug: string
  name: string
  region?: string
  difficulty?: TrekDifficulty
  duration?: string
  distance?: string
  maxAltitude?: string
  bestSeason?: string
  intro: string[]
  highlights?: string[]
  itinerary?: TrekItineraryDay[]
  itineraryIsPartial?: boolean
  thingsToCarry?: string[]
  notice?: string
  photos?: TrekPhoto[]
  stayPropertyName?: string
  /** Can be booked and paid online. Leave out for an enquiry-only trek. */
  onlineBooking?: boolean
}

// Each entry is the alt text, or { alt, credit } for a photo that is not the owner's own.
function photos(slug: string, entries: (string | { alt: string; credit: PhotoCredit })[]): TrekPhoto[] {
  return entries.map((entry, index) => {
    const base = `/images/treks/${slug}/${String(index + 1).padStart(2, "0")}`
    const { alt, credit } = typeof entry === "string" ? { alt: entry, credit: undefined } : entry
    return { src: `${base}.webp`, thumb: `${base}-thumb.webp`, alt, ...(credit ? { credit } : {}) }
  })
}

/** The credited photos of a trek, one entry per author and licence, for the "Photo credits" line. */
export function photoCredits(photos?: TrekPhoto[]): PhotoCredit[] {
  const seen = new Set<string>()
  const credits: PhotoCredit[] = []
  for (const photo of photos ?? []) {
    if (!photo.credit || seen.has(photo.credit.sourceUrl)) continue
    seen.add(photo.credit.sourceUrl)
    credits.push(photo.credit)
  }
  return credits
}

const GEAR = [
  "Backpack (40 to 50 L) with rain cover",
  "Trekking shoes",
  "Warm layers and thermals",
  "Rain jacket",
  "Sun cap and sunglasses",
  "Water bottle (2 L)",
  "Headlamp",
  "Personal medicines",
  "ID proof",
  "A bag to carry your trash",
]

const SNOW_GEAR = [...GEAR, "Gaiters or microspikes (snow, early season)"]

const LAKE_ACCESS_NOTICE =
  "Access to this lake changes from season to season, and the route from the Kwar side is not open at present. More than one route leads to this lake, so ask us which one is open. Most visitors are local trekkers. Please ask us before you travel, and do not attempt this trek without a local guide."

export const SAFETY_LINE = "Go slowly, watch for altitude sickness, and never trek the high passes without a guide."

export const TREKS: Trek[] = [
  {
    slug: "churdhar",
    name: "Churdhar",
    onlineBooking: true,
    region: "Sirmaur district; starts at Sarain village (Chaupal, Shimla district)",
    difficulty: "Easy to Moderate",
    duration: "2 days (2 to 3)",
    distance: "About 8 km one way from Sarain (about 16 km round trip). From the road head it is about 6 to 6.5 km one way.",
    maxAltitude: "3,647 m (11,965 ft)",
    bestSeason: "Mid to late March, depends on the weather. Roughly April to November. Expect snow in winter.",
    intro: [
      "Churdhar, also called Chur Chandani, is the highest peak in Sirmaur and the outer Himalayas. The trek has forest trails and caves, and a large Shiva statue stands at the top.",
      "The Shirgul Devta temple (Chudeshwar Mahadev) sits just below the summit. This route starts at Sarain village in Chaupal, Shimla district.",
    ],
    highlights: [
      "Highest peak in Sirmaur and the outer Himalayas",
      "Shirgul Devta temple (Chudeshwar Mahadev) below the summit",
      "Large Shiva statue at the top",
      "Forest trails and caves",
    ],
    itinerary: [
      {
        day: 1,
        title: "Sarain and the walk up",
        text: "Reach Sarain (Bijat Maharaj temple) and walk up through deodar forest toward the Shirgul temple area.",
      },
      { day: 2, title: "Summit and back" },
    ],
    itineraryIsPartial: true,
    thingsToCarry: GEAR,
    photos: photos("churdhar", [
      "Wooden temple with a slate roof beside tall rocks, with a person standing on the paved courtyard",
      "Large blue Shiva statue with tridents and flags, with a person standing beside it",
      "Two trekkers with backpacks among large rocks under a deep blue sky",
      "Grey and blue dome tent pitched on grass in a forest",
    ]),
    stayPropertyName: "Bijat Maharaj Camp",
  },
  {
    slug: "chanshal-pass",
    name: "Chanshal Pass",
    onlineBooking: true,
    region: "Pabbar Valley, Shimla district (Rohru side to Dodra-Kwar)",
    difficulty: "Moderate",
    duration: "4 days",
    distance: "About 22 km",
    maxAltitude: "About 4,500 m (14,760 ft)",
    bestSeason:
      "Late June, September and October. The pass road is open about May to November and snowed in otherwise. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "Chanshal Pass is the crossing between the Rohru side of the Pabbar Valley and remote Dodra-Kwar. It is one of the quiet, offbeat treks near Shimla.",
      "The trek starts at Larot village, with open alpine meadows such as Litham Thach and wide Himalayan views.",
    ],
    highlights: [
      "Crossing between the Rohru side and remote Dodra-Kwar",
      "Open alpine meadows such as Litham Thach",
      "Wide Himalayan views",
      "One of the quiet offbeat treks near Shimla",
      "Larot village at the start",
    ],
    itinerary: [
      { day: 1, title: "Shimla to Larot by road", text: "Via Rohru, about 150 km, 6 to 7 hours." },
      { day: 2, title: "Over the pass", text: "Climb to the pass and descend toward Litham Thach." },
    ],
    itineraryIsPartial: true,
    thingsToCarry: GEAR,
    stayPropertyName: "Hotel SSS (The Chanshal Retreat)",
    photos: photos("chanshal-pass", [
      {
        alt: "Horses grazing on a green alpine meadow dotted with grey boulders, with forested ridges behind, on the Chanshal Pass route",
        credit: {
          author: "Prithvijeet Singh Thakur",
          licence: "CC BY-SA 4.0",
          licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
          sourceUrl: "https://commons.wikimedia.org/wiki/File:Chanshal_pass.jpg",
        },
      },
      "Snow-covered ridge with the surrounding peaks near Chanshal, two hikers far off on the right",
    ]),
  },
  {
    slug: "chandranahan-lake",
    name: "Chandranahan Lake",
    onlineBooking: true,
    region: "Janglik, Pabbar Valley, near Rohru, Shimla district",
    difficulty: "Moderate",
    duration: "6 days, Shimla to Shimla",
    distance: "About 32 km",
    maxAltitude: "About 4,200 m (13,900 ft)",
    bestSeason: "May to June and September to October. Guides also go from mid-April to mid-October. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "Chandranahan is a sacred alpine lake reached from Janglik in the Pabbar Valley, near Rohru. It is the source of the Pabbar river and is frozen most of the year.",
      "The trek takes in the Dayara Thach and Litham Thach meadows and the Chandranahan waterfall, and it stays uncrowded.",
    ],
    highlights: [
      "Sacred alpine lake, frozen most of the year",
      "Source of the Pabbar river",
      "Dayara Thach and Litham Thach meadows",
      "Chandranahan waterfall",
      "Uncrowded trail",
    ],
    itinerary: [
      { day: 1, title: "Shimla to Janglik by road", text: "About 9 to 10 hours. The village is at 9,200 ft." },
      { day: 3, title: "Dayara Thach to Litham", text: "About 6 km, 3 to 4 hours." },
      { day: 4, title: "Litham to the lake and back", text: "About 7 km, 4 to 5 hours." },
    ],
    itineraryIsPartial: true,
    thingsToCarry: GEAR,
    photos: photos("chandranahan-lake", [
      "Sheep and goats grazing on a grassy slope with snow-capped mountains behind",
      "Snow-covered mountains at the head of a valley, with a rocky slope in the foreground",
      "Pine forest below snowy peaks, with a pack animal grazing in dry grass",
      "Narrow path across a meadow towards a large rock where a few people stand, between steep slopes",
      "Trekker with a large backpack walking past a fallen tree in a forest",
      "Large flock of sheep spread over a grassy hillside",
      "Stony trail along a hillside leading towards snow-streaked peaks",
    ]),
  },
  {
    slug: "buran-ghati",
    name: "Buran Ghati",
    onlineBooking: true,
    region: "Janglik, Pabbar Valley (Shimla) to Barua, Kinnaur",
    difficulty: "Moderate to Difficult",
    duration: "7 days",
    distance: "About 38 km",
    maxAltitude: "4,572 m (15,000 ft)",
    bestSeason: "May to June and September to October. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "Buran Ghati is a pass crossing from Janglik in Shimla's Pabbar Valley to Barua in Kinnaur, with an ice wall as part of the challenge.",
      "Chandranahan Lake is on the route, along with the Dayara and Litham meadows.",
    ],
    highlights: ["Pass crossing and ice wall", "Chandranahan Lake on the route", "Dayara and Litham meadows"],
    itinerary: [
      { day: 1, title: "Shimla to Janglik by road" },
      { day: 3, title: "Dayara to Litham" },
      { day: 4, title: "Acclimatisation walk to Chandranahan Lake" },
      { day: 5, title: "Litham to Dhunda", text: "About 5 km." },
      {
        day: 6,
        title: "Dhunda over Buran Ghati to the river campsite",
        text: "About 8 km, 9 to 10 hours. The hardest day.",
      },
    ],
    itineraryIsPartial: true,
    thingsToCarry: SNOW_GEAR,
    photos: photos("buran-ghati", [
      "Green meadow with a few tents below a jagged, snow-streaked mountain ridge",
      "Red dome tents in fresh snow below a snowy slope and cloud",
      "Yellow tents spread over a grassy hillside beside a forested valley",
      "Snow-covered mountain peaks under a blue sky",
      "Snowy peaks above a valley under a blue sky with thin cloud",
      "Stream running through a rocky valley below snowy slopes and clouds",
    ]),
  },
  {
    slug: "rupin-pass",
    name: "Rupin Pass",
    onlineBooking: true,
    region: "Jiskun (Himachal) to Sangla (Kinnaur)",
    difficulty: "Moderate to Difficult",
    duration: "7 days",
    distance: "About 44 km",
    maxAltitude: "4,650 m (15,250 ft)",
    bestSeason: "Best in May to June and September to October. Heavy snow closes it from November to April. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "The Rupin Pass trek starts at Jiskun in Himachal and ends at Sangla in Kinnaur; an older route starts from Dhaula in Uttarakhand. Along the way are hanging villages, the Rati Pheri meadow, snow bridges and the pass crossing.",
      "The Upper Waterfall camp looks out on the three-stage Rupin waterfall, and the trek has views of the Kinner Kailash range.",
    ],
    highlights: [
      "Three-stage Rupin waterfall at the Upper Waterfall camp",
      "Hanging villages",
      "Rati Pheri meadow",
      "Snow bridges and the pass crossing",
      "Kinner Kailash range views",
    ],
    itinerary: [
      { day: 1, title: "Shimla to Jiskun by road", text: "About 190 km, about 9 hours." },
      { day: 2, title: "Jiskun to Jakha village" },
      {
        day: 6,
        title: "Upper Waterfall camp over Rupin Pass to Ronti Gad",
        text: "About 12 km, up to 10 hours. The hardest day.",
      },
    ],
    itineraryIsPartial: true,
    thingsToCarry: SNOW_GEAR,
    photos: photos("rupin-pass", [
      "Tents pitched on a grassy valley floor between green slopes and low clouds",
      "Waterfall dropping over a dark cliff on a green mountainside",
      "Wide green valley with a winding stream under heavy clouds",
      "White water rushing between large grey boulders in a forested gorge",
      "Trekkers with backpacks walking down a stony trail towards a forested valley",
      "Horses and a foal on a grassy ridge in thick fog",
      "Person standing on a meadow looking over a valley with a winding stream",
      "Person pointing across a forested hillside towards a village",
    ]),
  },
  {
    slug: "bharadsar-lake",
    name: "Bharadsar Lake",
    difficulty: "Difficult",
    duration: "About 7 days round trip (allow at least a week)",
    maxAltitude: "About 4,300 m",
    bestSeason: "Summer. Not possible in winter snow or in the monsoon. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "Bharadsar Lake is a remote high lake in the Dodra-Kwar area. The climb is very steep, with peaks one after another, and the first peak is Bisting Top.",
    ],
    notice: LAKE_ACCESS_NOTICE,
    photos: photos("bharadsar-lake", [
      "Rocky valley with patches of snow leading to snowy peaks under a cloudy sky",
      "Waterfall on a rocky mountainside, with a trekker carrying a pack among boulders",
      "Waterfall on a rocky mountainside, with two people among boulders below",
    ]),
  },
  {
    slug: "kanasar-lake",
    name: "Kanasar Lake",
    difficulty: "Difficult",
    maxAltitude: "About 4,400 to 4,600 m (guides differ)",
    bestSeason: "May to June and September to October. Dates depend on snow. Message us on WhatsApp to plan early.",
    intro: [
      "Kanasar Lake is a remote lake about a kilometre across, with small islands and thin ice even in mid-June. Expect steep slopes and deep snow, and note that bears have been seen.",
    ],
    photos: photos("kanasar-lake", [
      "Frozen lake in mist below snowy rock slopes",
      "Partly frozen lake among snowy peaks under a cloudy sky",
      "Blue mountain lake below a rocky peak under large clouds",
      "Porter carrying a large red load across a snow slope, with two trekkers far ahead",
      "Wide snow field below a jagged snowy range under a deep blue sky",
    ]),
    notice: LAKE_ACCESS_NOTICE,
  },
]

export function findTrekBySlug(slug: string | undefined): Trek | undefined {
  return slug ? TREKS.find((trek) => trek.slug === slug) : undefined
}

/** "Moderate · 7 days", or as much of it as is known. Empty when neither is. */
export function trekTagline(trek: Pick<Trek, "difficulty" | "duration">): string {
  return [trek.difficulty, trek.duration].filter(Boolean).join(" · ")
}

export function trekWhatsappEnquiryUrl(trek: Pick<Trek, "name">): string {
  const text = `Hi, I would like to enquire about the ${trek.name} trek.`
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`
}
