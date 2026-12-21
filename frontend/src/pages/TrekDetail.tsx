import { Link, useParams } from "react-router-dom"
import { findTrekBySlug, formatDuration, trekWhatsappEnquiryUrl } from "../config/treks"
import { TREK_NOT_FOUND_META, trekMeta } from "../config/seo"
import { useDocumentMeta } from "../utils/useDocumentMeta"
import { useDocumentTitle } from "../utils/useDocumentTitle"
import SampleDetailsBadge from "../components/SampleDetailsBadge"
import TrekCover from "../components/TrekCover"

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-gray-100 p-3 dark:bg-gray-800">
      <dt className="text-xs uppercase tracking-wide opacity-60">{label}</dt>
      <dd className="mt-1 font-semibold">{value}</dd>
    </div>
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

  return <TrekDetailView trek={trek} />
}

function TrekDetailView({ trek }: { trek: NonNullable<ReturnType<typeof findTrekBySlug>> }) {
  const meta = trekMeta(trek)
  useDocumentTitle(meta.title)
  useDocumentMeta({ description: meta.description })

  return (
    <div className="pt-24 pb-10">
      <article className="container max-w-3xl space-y-8">
        <Link to="/treks" className="text-sm text-green-700 hover:underline dark:text-green-400">
          ← All treks
        </Link>

        <header className="space-y-3">
          <TrekCover trek={trek} className="h-52 rounded-xl sm:h-64" />
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold">{trek.name}</h1>
            {trek.isSample ? <SampleDetailsBadge /> : null}
          </div>
          <p className="text-sm opacity-70">📍 {trek.region}</p>
        </header>

        {trek.isSample ? (
          <p
            role="note"
            className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100"
          >
            Sample details: the information on this page is placeholder content and is not accurate.
            Please enquire on WhatsApp for real details.
          </p>
        ) : null}

        <p>{trek.summary}</p>

        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Fact label="Difficulty" value={trek.difficulty} />
          <Fact label="Duration" value={formatDuration(trek.durationDays)} />
          <Fact label="Distance" value={`${trek.distanceKm} km`} />
          <Fact label="Max altitude" value={`${trek.maxAltitudeM} m`} />
          <Fact label="Best season" value={trek.bestSeason} />
        </dl>

        <section>
          <h2 className="mb-2 text-xl font-semibold">Highlights</h2>
          <ul className="list-inside list-disc space-y-1">
            {trek.highlights.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-semibold">Itinerary</h2>
          <ol className="space-y-3">
            {trek.itinerary.map((day) => (
              <li key={day.day} className="rounded-lg bg-gray-100 p-4 dark:bg-gray-800">
                <p className="font-semibold">
                  Day {day.day}: {day.title}
                </p>
                <p className="mt-1 text-sm opacity-80">{day.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section>
          <h2 className="mb-2 text-xl font-semibold">Things to carry</h2>
          <ul className="list-inside list-disc space-y-1">
            {trek.thingsToCarry.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <a
          href={trekWhatsappEnquiryUrl(trek)}
          target="_blank"
          rel="noopener noreferrer"
          className="block rounded-lg bg-green-700 px-4 py-3 text-center font-semibold text-white transition hover:bg-green-800 sm:inline-block"
        >
          Enquire on WhatsApp
        </a>
      </article>
    </div>
  )
}

export default TrekDetail
