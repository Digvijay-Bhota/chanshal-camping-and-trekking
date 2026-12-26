import { useEffect, useMemo, useState } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import Hero from "../components/Hero"
import CampCard from "../components/CampCard"
import { motion } from "framer-motion"
import CampCardSkeleton from "../components/CampCardSkeleton"
import type { PriceBasis, PriceOption } from "../utils/pricing"
import Events from "../components/Events"
import HomeTreks from "../components/HomeTreks"
import HowBookingWorks from "../components/HowBookingWorks"
import StayTypeFilter from "../components/StayTypeFilter"
import { parseStayFilter, stayKindOf, type StayFilter } from "../utils/stayType"
import { clearCampsCache, readCampsCache, writeCampsCache } from "../utils/campsCache"
const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

// The API host can be asleep on the first visit. After this long without an answer we say so.
const WAKING_MESSAGE_DELAY_MS = 4000
const SKELETON_COUNT = 2
// A failed first request (network error or 5xx) is retried quietly: once after 3s, once more after 6s.
// The error and its Retry button only appear when the last attempt has failed too.
const RETRY_DELAYS_MS = [3000, 6000]

// With 3 or more cards the list is a plain 1/2/3-column grid. With fewer, a 3-column grid would leave
// an empty third column, so the same cards are centred in a wrapping row instead. Each card keeps the
// exact width of one grid column (gap-6 = 1.5rem), so a card looks the same either way.
const GRID_CLASS = "grid md:grid-cols-2 lg:grid-cols-3 gap-6"
const CENTERED_CLASS = "flex flex-wrap justify-center gap-6"
const CENTERED_CELL_CLASS = "grid w-full md:w-[calc((100%-1.5rem)/2)] lg:w-[calc((100%-3rem)/3)]"
// In a full grid the wrapper must not exist as a box, so nothing changes for 3 or more cards.
const GRID_CELL_CLASS = "contents"

export type Camp = {
  id: number
  name: string
  price: number
  priceBasis?: PriceBasis
  /** properties.property_type; absent if the API predates the stay-type filter. */
  propertyType?: string
  location: string
  rating: number
  /** Image URL; null or empty when the property has no photo yet. */
  image: string | null
  /** Check-in / check-out timings, free text; null when not set. */
  timings?: string | null
  /** The property's own phone number (digits, optional leading +); null or absent when not set. */
  contactPhone?: string | null
  /** Active price options, cheapest-first not guaranteed. Empty or absent: the single price applies. */
  priceOptions?: PriceOption[]
}

/* 🔥 STAGGER CONTAINER */
const containerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.15,
    },
  },
}

function Home() {
  // Last good list from a previous visit (at most 24h old), read once before the first paint.
  // It is shown straight away and replaced as soon as the live response arrives.
  const [cached] = useState(readCampsCache)
  const [camps, setCamps] = useState<Camp[]>(cached ?? [])
  // `loaded`: we have a list to show (cached or live). `loading`: a request is in flight.
  // `failed`: the last request failed.
  const [loaded, setLoaded] = useState(cached !== null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [slow, setSlow] = useState(false)
  // A quiet automatic retry is waiting or in flight: keep the waking-up message up, hide the error.
  const [retrying, setRetrying] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const { hash } = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()

  // The filter lives in the URL (?type=tent) so it survives reload, back and sharing.
  // Unknown values fall back to All.
  const urlFilter = parseStayFilter(searchParams.get("type"))

  const selectFilter = (next: StayFilter) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (next === "all") params.delete("type")
      else params.set("type", next)
      return params
    })
  }

  // Without propertyType from the API (older backend) the chips would all be wrong: hide them.
  const canFilter = camps.some((camp) => typeof camp.propertyType === "string")
  const filter: StayFilter = canFilter ? urlFilter : "all"

  const counts = useMemo(() => {
    const result: Record<StayFilter, number> = { all: camps.length, stay: 0, tent: 0 }
    for (const camp of camps) result[stayKindOf(camp.propertyType)] += 1
    return result
  }, [camps])

  const visibleCamps = useMemo(
    () => (filter === "all" ? camps : camps.filter((camp) => stayKindOf(camp.propertyType) === filter)),
    [camps, filter],
  )

  // Arriving from another page via /#events: scroll once the section exists.
  useEffect(() => {
    if (hash === "#events") {
      document.getElementById("events")?.scrollIntoView({ behavior: "smooth" })
    }
  }, [hash])

  useEffect(() => {
    const controller = new AbortController()
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    setLoading(true)
    setFailed(false)
    setRetrying(false)

    const loadCamps = async (retriesDone: number) => {
      // Only a network error or a 5xx response is worth trying again. A 4xx, or a 200 with a body
      // we cannot use, will not get better by waiting.
      let retryable = false
      try {
        let res: Response
        try {
          res = await fetch(`${API}/api/camps`, { signal: controller.signal })
        } catch (err) {
          retryable = true
          throw err
        }

        if (!res.ok) {
          retryable = res.status >= 500
          throw new Error("Failed to fetch camps")
        }

        const data = await res.json()
        if (!Array.isArray(data)) throw new Error("Unexpected response")
        setCamps(data)
        setLoaded(true)
        // An empty live list must not leave an older non-empty one behind.
        if (data.length > 0) writeCampsCache(data)
        else clearCampsCache()
        setRetrying(false)
        setLoading(false)
      } catch {
        // An aborted request belongs to an effect that has already been replaced or unmounted.
        if (controller.signal.aborted) return

        if (retryable && retriesDone < RETRY_DELAYS_MS.length) {
          setRetrying(true)
          retryTimer = setTimeout(() => void loadCamps(retriesDone + 1), RETRY_DELAYS_MS[retriesDone])
          return
        }
        setRetrying(false)
        setFailed(true)
        setLoading(false)
      }
    }

    void loadCamps(0)
    return () => {
      controller.abort()
      clearTimeout(retryTimer)
    }
  }, [attempt])

  // Nothing to show yet and still waiting: after a few seconds, explain why.
  useEffect(() => {
    if (!loading || loaded) {
      setSlow(false)
      return
    }
    const timer = setTimeout(() => setSlow(true), WAKING_MESSAGE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [loading, loaded])

  const centerCards = visibleCamps.length < 3
  const showSkeleton = loading && !loaded
  const showWaking = showSkeleton && (slow || retrying)
  // With a list on screen a failed refresh is a note above it; without one it replaces the page body.
  const showLoadError = failed && !loading

  return (
    <div className="bg-white text-black dark:bg-gray-900 dark:text-white">

      <Hero />

      <p className="px-4 pt-8 text-center text-lg font-semibold text-green-800 dark:text-green-400 md:text-xl">
        Just arrive. We've got the rest.
      </p>

      <div id="camps" className="container py-10 scroll-mt-16">

        <h1 className="text-3xl mb-8 font-bold text-center">
          Popular Camps
        </h1>

        {/* Polite status for screen readers; the text only appears when the server is slow. */}
        <p role="status" className={`text-center text-sm opacity-80 ${showWaking ? "-mt-4 mb-6" : ""}`}>
          {showWaking ? "Waking up our server. This can take a few seconds on the first visit." : ""}
        </p>

        {/* ⛺ LOADING SKELETON */}
        {showSkeleton && (
          <div className={SKELETON_COUNT < 3 ? CENTERED_CLASS : GRID_CLASS}>
            {Array.from({ length: SKELETON_COUNT }).map((_, i) => (
              <div key={i} className={SKELETON_COUNT < 3 ? CENTERED_CELL_CLASS : GRID_CELL_CLASS}>
                <CampCardSkeleton />
              </div>
            ))}
          </div>
        )}

        {/* ❌ ERROR */}
        {showLoadError && (
          <div role="alert" className={`text-center ${loaded ? "pb-6" : "py-10"}`} data-testid="camps-error">
            <p className="text-lg">
              {loaded
                ? "We couldn't refresh the latest details. You are seeing the last saved list."
                : "We couldn't load our camps just now. Please check your connection and try again."}
            </p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-4 min-h-[44px] rounded-lg bg-green-700 px-4 py-2 text-white transition hover:bg-green-800"
            >
              Retry
            </button>
          </div>
        )}

        {/* 🏷 STAY TYPE FILTER */}
        {loaded && canFilter && (
          <StayTypeFilter value={filter} counts={counts} onChange={selectFilter} />
        )}

        {/* 📭 EMPTY STATE */}
        {loaded && visibleCamps.length === 0 && (
          <div className="text-center py-10" data-testid="camps-empty">
            <p className="text-lg">
              {filter === "tent"
                ? "No tents are available right now."
                : filter === "stay"
                  ? "No stays are available right now."
                  : "No properties are available right now."}
            </p>
            {filter !== "all" && (
              <button
                type="button"
                onClick={() => selectFilter("all")}
                className="mt-4 min-h-[44px] rounded-lg bg-green-700 px-4 py-2 text-white transition hover:bg-green-800"
              >
                Show all
              </button>
            )}
          </div>
        )}

        {/* ✅ CAMPS WITH STAGGER */}
        {loaded && visibleCamps.length > 0 && (
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="show"
            className={centerCards ? CENTERED_CLASS : GRID_CLASS}
          >
            {visibleCamps.map((camp) => (
              <div key={camp.id} className={centerCards ? CENTERED_CELL_CLASS : GRID_CELL_CLASS}>
                <CampCard camp={camp} />
              </div>
            ))}
          </motion.div>
        )}

      </div>

      <HowBookingWorks />
      <HomeTreks />
      <Events />
    </div>
  )
}

export default Home
