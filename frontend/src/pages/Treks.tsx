import { Link } from "react-router-dom"
import { TREKS, formatDuration, type Trek } from "../config/treks"
import { TREKS_META } from "../config/seo"
import { useDocumentMeta } from "../utils/useDocumentMeta"
import { useDocumentTitle } from "../utils/useDocumentTitle"
import SampleDetailsBadge from "../components/SampleDetailsBadge"
import TrekCover from "../components/TrekCover"

export function TrekCard({ trek }: { trek: Trek }) {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl bg-gray-100 shadow-lg dark:bg-gray-800">
      {/* Without a photo a short strip is enough; a tall empty gradient wastes the card. */}
      <TrekCover trek={trek} className={trek.image ? "h-40" : "h-24"} />

      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold">{trek.name}</h2>
          {trek.isSample ? <SampleDetailsBadge /> : null}
        </div>

        <p className="text-sm font-medium text-green-700 dark:text-green-400">
          {trek.difficulty} · {formatDuration(trek.durationDays)}
        </p>

        <p className="text-sm opacity-70">{trek.summary}</p>

        <Link
          to={`/treks/${trek.slug}`}
          className="mt-auto flex min-h-[44px] items-center justify-center rounded-lg bg-green-700 px-4 py-2 text-center text-white transition hover:bg-green-800"
        >
          View details
        </Link>
      </div>
    </div>
  )
}

function Treks() {
  useDocumentTitle(TREKS_META.title)
  useDocumentMeta({ description: TREKS_META.description })

  return (
    <div className="pt-24 pb-10">
      <section className="container">
        <h1 className="mb-2 text-center text-3xl font-bold">Treks</h1>
        <p className="mx-auto mb-8 max-w-xl text-center text-sm opacity-70">
          Trek information only. To ask about a trek, use the Enquire on WhatsApp button on its page.
        </p>

        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {TREKS.map((trek) => (
            <TrekCard key={trek.slug} trek={trek} />
          ))}
        </div>
      </section>
    </div>
  )
}

export default Treks
