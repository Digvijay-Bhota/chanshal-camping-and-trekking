import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import type { Camp } from "../pages/Home"
import { readCampsCache } from "../utils/campsCache"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const findByName = (camps: Camp[], name: string) =>
  camps.find((camp) => typeof camp?.name === "string" && sameName(camp.name, name))

/**
 * Card linking to the booking page of a stay near a trek. This books the stay, never the trek.
 * The property is looked up by name in the public camps list; without a match nothing is shown.
 */
function TrekStayCard({ propertyName }: { propertyName: string }) {
  // The last list the Home page saw (if any) shows the card at once; the live list then decides.
  const [camp, setCamp] = useState(() => findByName(readCampsCache() ?? [], propertyName))

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      try {
        const res = await fetch(`${API}/api/camps`, { signal: controller.signal })
        if (!res.ok) return
        const data: unknown = await res.json()
        if (Array.isArray(data)) setCamp(findByName(data as Camp[], propertyName))
      } catch {
        // Offline or aborted: the card is an extra, so the page carries on without an error.
      }
    }
    void load()
    return () => controller.abort()
  }, [propertyName])

  if (!camp) return null

  return (
    <section aria-labelledby="stay-near-heading" className="rounded-xl bg-gray-100 p-5 shadow-lg dark:bg-gray-800">
      <h2 id="stay-near-heading" className="text-xl font-semibold">
        Stay near this trek
      </h2>
      <p className="mt-2 font-medium">{camp.name}</p>
      <p className="mt-1 text-sm opacity-80">Stay near the start and book online.</p>
      <Link
        to={`/booking/${camp.id}`}
        aria-label={`View stay: ${camp.name}`}
        className="mt-3 inline-flex min-h-[44px] items-center rounded-lg border border-green-700 px-4 py-2 font-medium text-green-700 transition hover:bg-green-700 hover:text-white dark:border-green-400 dark:text-green-400"
      >
        View stay
      </Link>
    </section>
  )
}

export default TrekStayCard
