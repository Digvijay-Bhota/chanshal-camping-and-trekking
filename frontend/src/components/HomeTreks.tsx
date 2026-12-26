import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { TREKS, trekTagline } from "../config/treks";
import TrekCover from "./TrekCover";

const FEATURED_COUNT = 3;

/** Teaser on the Home page: photo cards for the first few treks from config, each linking to its page. */
function HomeTreks() {
  const featured = TREKS.slice(0, FEATURED_COUNT);
  if (featured.length === 0) return null;

  return (
    <section aria-labelledby="home-treks-heading" className="container py-10">
      <h2
        id="home-treks-heading"
        className="mb-2 text-center text-3xl font-bold"
      >
        Treks
      </h2>
      <p className="mb-8 text-center opacity-80">
        Guided treks from the Chanshal Valley, with local guides.
      </p>

      <ul className="grid gap-6 sm:grid-cols-3">
        {featured.map((trek) => (
          <li
            key={trek.slug}
            className="group overflow-hidden rounded-2xl bg-gray-100 shadow-lg transition hover:-translate-y-1 hover:shadow-2xl dark:bg-gray-800"
          >
            <Link
              to={`/treks/${trek.slug}`}
              className="block"
              aria-label={`${trek.name} trek details`}
            >
              <div className="overflow-hidden">
                <TrekCover
                  trek={trek}
                  thumb
                  className="h-48 transition duration-500 group-hover:scale-105"
                />
              </div>
              <div className="p-4">
                <h3 className="text-xl font-semibold">{trek.name}</h3>
                <p className="mt-1 text-sm font-medium text-green-700 dark:text-green-400">
                  {trekTagline(trek)}
                </p>
                <span className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-green-700 dark:text-green-400">
                  View trek <ArrowRight aria-hidden="true" size={16} />
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-6 text-center">
        <Link
          to="/treks"
          className="inline-flex min-h-[44px] items-center font-medium text-green-700 hover:underline dark:text-green-400"
        >
          See all treks
        </Link>
      </p>
    </section>
  );
}

export default HomeTreks;
