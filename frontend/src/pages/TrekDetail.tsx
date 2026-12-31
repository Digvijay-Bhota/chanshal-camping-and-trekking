import type { ReactNode } from "react"
import { Link, useParams } from "react-router-dom"
import { SAFETY_LINE, findTrekBySlug, photoCredits, trekWhatsappEnquiryUrl, type Trek } from "../config/treks"
import { TREK_NOT_FOUND_META, trekMeta } from "../config/seo"
import { useDocumentMeta } from "../utils/useDocumentMeta"
import { useDocumentTitle } from "../utils/useDocumentTitle"
import { useTrekBatches } from "../utils/useTrekBatches"
import TrekBooking from "../components/TrekBooking"
import TrekCover from "../components/TrekCover"
import TrekGallery from "../components/TrekGallery"
import TrekStayCard from "../components/TrekStayCard"

// Facts that are not known are left out altogether, and with none of them there is no strip.
function QuickFacts({ trek }: { trek: Trek }) {
  const facts = [
    ["Difficulty", trek.difficulty],
    ["Duration", trek.duration],
    ["Distance", trek.distance],
    ["Max altitude", trek.maxAltitude],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]))

  if (facts.length === 0) return null

  return (
    <dl aria-label="Quick facts" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {facts.map(([label, value]) => (
        <div key={label} className="rounded-lg bg-gray-100 p-3 dark:bg-gray-800">
          <dt className="text-xs uppercase tracking-wide opacity-60">{label}</dt>
          <dd className="mt-1 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="list-outside list-disc space-y-1 pl-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

function Itinerary({ trek }: { trek: Trek }) {
  if (!trek.itinerary?.length) return null

  return (
    <Section title="Day by day">
      <ol className="ml-2 border-l-2 border-green-600/40">
        {trek.itinerary.map((day) => (
          <li key={day.day} className="relative pb-5 pl-5 last:pb-0">
            <span
              aria-hidden="true"
              className="absolute -left-[7px] top-1.5 h-3 w-3 rounded-full bg-green-700 dark:bg-green-500"
            />
            <p className="font-semibold">
              Day {day.day}: {day.title}
            </p>
            {day.text ? <p className="mt-1 text-sm opacity-80">{day.text}</p> : null}
          </li>
        ))}
      </ol>
      {trek.itineraryIsPartial ? (
        <p className="mt-4 text-sm opacity-80">The full day plan is fixed with your guide when you enquire.</p>
      ) : null}
    </Section>
  )
}

const ENQUIRY_TEXT = {
  // Enquiry-only treks, and while the open dates are loading or could not be loaded.
  default: "Treks are arranged on enquiry. Message us on WhatsApp to talk about dates, group size and price.",
  noDates: "No dates open right now. Message us to plan one.",
  // Second option below the open dates.
  otherDates: "Want another date or a private group? Message us on WhatsApp.",
}

function Enquiry({ trek, text }: { trek: Trek; text: string }) {
  return (
    <section aria-labelledby="enquiry-heading" className="rounded-xl bg-green-50 p-5 dark:bg-green-900/30">
      <h2 id="enquiry-heading" className="text-xl font-semibold">
        Interested? Enquire on WhatsApp
      </h2>
      <p className="mt-2">{text}</p>
      <p className="mt-1 text-sm opacity-80">Enquire to plan this trek with local guides.</p>
      <a
        href={trekWhatsappEnquiryUrl(trek)}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-4 flex min-h-[44px] items-center justify-center rounded-lg bg-green-700 px-4 py-3 font-semibold text-white transition hover:bg-green-800 sm:inline-flex"
      >
        Enquire on WhatsApp
      </a>
    </section>
  )
}

function PhotoCreditsLine({ trek }: { trek: Trek }) {
  const credits = photoCredits(trek.photos)
  if (credits.length === 0) return null
  return (
    <p className="text-xs opacity-70">
      Photo credits:{" "}
      {credits.map((credit, i) => (
        <span key={credit.sourceUrl}>
          {i > 0 ? "; " : ""}
          <a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
            {credit.author}
          </a>{" "}
          (
          <a href={credit.licenceUrl} target="_blank" rel="noopener noreferrer" className="underline">
            {credit.licence}
          </a>
          )
        </span>
      ))}
      . Photos from Wikimedia Commons, resized.
    </p>
  )
}

function TrekNotFound() {
  useDocumentTitle(TREK_NOT_FOUND_META.title)
  useDocumentMeta({ description: TREK_NOT_FOUND_META.description })

  return (
    <div className="container pt-24 pb-10 text-center">
      <h1 className="text-2xl font-bold">Trek not found</h1>
      <p className="mt-2 opacity-70">We couldn't find that trek. It may have moved or the link may be wrong.</p>
      <Link
        to="/treks"
        className="mt-6 inline-block rounded-lg bg-green-700 px-4 py-2 text-white transition hover:bg-green-800"
      >
        Back to all treks
      </Link>
    </div>
  )
}

function TrekDetail() {
  const { slug } = useParams<{ slug: string }>()
  const trek = findTrekBySlug(slug)

  if (!trek) {
    return <TrekNotFound />
  }

  // Keyed so the gallery and stay card start afresh on another trek.
  return <TrekDetailView key={trek.slug} trek={trek} />
}

export function TrekDetailView({ trek }: { trek: Trek }) {
  const meta = trekMeta(trek)
  useDocumentTitle(meta.title)
  useDocumentMeta({ description: meta.description })
  // Null until the open dates are known, and always for an enquiry-only trek.
  const { batches, reload } = useTrekBatches(trek.onlineBooking ? trek.slug : null)

  return (
    <div className="pt-24 pb-10">
      <article className="container max-w-3xl space-y-8">
        <Link
          to="/treks"
          className="inline-flex min-h-[44px] items-center text-sm text-green-700 hover:underline dark:text-green-400"
        >
          ← All treks
        </Link>

        <header className="space-y-3">
          <TrekCover trek={trek} lazy={false} className="h-52 rounded-xl sm:h-64" />
          <h1 className="text-3xl font-bold">{trek.name}</h1>
          {trek.region ? <p className="text-sm opacity-70">📍 {trek.region}</p> : null}
        </header>

        <div className="space-y-3">
          <QuickFacts trek={trek} />
          <p role="note" className="text-sm opacity-70">
            Details are approximate and based on public trek guides. Your guide confirms the exact route, timings
            and price when you enquire.
          </p>
        </div>

        <div className="space-y-4 text-lg leading-relaxed">
          {trek.intro.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>

        <TrekGallery photos={trek.photos} name={trek.name} />

        {trek.highlights?.length ? (
          <Section title="Why go">
            <BulletList items={trek.highlights} />
          </Section>
        ) : null}

        <Itinerary trek={trek} />

        {trek.bestSeason ? (
          <Section title="Best time">
            <p>{trek.bestSeason}</p>
          </Section>
        ) : null}

        {trek.thingsToCarry?.length ? (
          <Section title="Things to carry">
            <BulletList items={trek.thingsToCarry} />
          </Section>
        ) : null}

        {trek.notice ? <p className="font-semibold">{trek.notice}</p> : null}

        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100">
          {SAFETY_LINE}
        </p>

        {trek.stayPropertyName ? <TrekStayCard propertyName={trek.stayPropertyName} /> : null}

        {batches?.length ? <TrekBooking trek={trek} batches={batches} onStale={reload} /> : null}

        <Enquiry
          trek={trek}
          text={!batches ? ENQUIRY_TEXT.default : batches.length ? ENQUIRY_TEXT.otherDates : ENQUIRY_TEXT.noDates}
        />

        <PhotoCreditsLine trek={trek} />
      </article>
    </div>
  )
}

export default TrekDetail
