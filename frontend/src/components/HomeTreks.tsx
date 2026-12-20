import { Link } from "react-router-dom"
import { TREKS, formatDuration } from "../config/treks"
import SampleDetailsBadge from "./SampleDetailsBadge"

const FEATURED_COUNT = 3

/** Short teaser on the Home page: the first few treks from config, with a link to the full list. */
function HomeTreks() {
  const featured = TREKS.slice(0, FEATURED_COUNT)
  if (featured.length === 0) return null

  return (
    <section aria-labelledby="home-treks-heading" className="container py-10">
      <h2 id="home-treks-heading" className="mb-6 text-center text-3xl font-bold">
        Treks
      </h2>

      <ul className="grid gap-4 sm:grid-cols-3">
        {featured.map((trek) => (
          <li key={trek.slug} className="rounded-xl bg-gray-100 p-4 shadow-lg dark:bg-gray-800">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold">{trek.name}</h3>
              {trek.isSample ? <SampleDetailsBadge /> : null}
            </div>
            <p className="mt-1 text-sm font-medium text-green-600 dark:text-green-400">
              {trek.difficulty} · {formatDuration(trek.durationDays)}
            </p>
          </li>
        ))}
      </ul>

      <p className="mt-6 text-center">
        <Link
          to="/treks"
          className="inline-flex min-h-[44px] items-center font-medium text-green-600 hover:underline dark:text-green-400"
        >
          See all treks
        </Link>
      </p>
    </section>
  )
}

export default HomeTreks
