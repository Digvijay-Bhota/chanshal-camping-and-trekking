import { useEffect, useMemo, useState } from "react"
import { useLocation, useSearchParams } from "react-router-dom"
import Hero from "../components/Hero"
import CampCard from "../components/CampCard"
import { motion } from "framer-motion"
import CampCardSkeleton from "../components/CampCardSkeleton"
import type { PriceBasis } from "../utils/pricing"
import Events from "../components/Events"
import StayTypeFilter from "../components/StayTypeFilter"
import { parseStayFilter, stayKindOf, type StayFilter } from "../utils/stayType"
const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

export type Camp = {
  id: number
  name: string
  price: number
  priceBasis?: PriceBasis
  /** properties.property_type; absent if the API predates the stay-type filter. */
  propertyType?: string
  location: string
  rating: number
  image: string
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
  const [camps, setCamps] = useState<Camp[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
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

    const loadCamps = async () => {
      try {
        const res = await fetch(`${API}/api/camps`, {
          signal: controller.signal,
        })

        if (!res.ok) throw new Error("Failed to fetch camps")

        const data = await res.json()
        setCamps(data)
      } catch (err: any) {
        if (err.name !== "AbortError") {
          setError(err.message)
        }
      } finally {
        setLoading(false)
      }
    }

    loadCamps()
    return () => controller.abort()
  }, [])

  return (
    <div className="bg-white text-black dark:bg-gray-900 dark:text-white">

      <Hero />

      <div id="camps" className="container py-10 scroll-mt-16">

        <h1 className="text-3xl mb-8 font-bold text-center">
          Popular Camps
        </h1>

        {/* ⛺ LOADING SKELETON */}
       {loading && (
  <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
    {Array.from({ length: 6 }).map((_, i) => (
      <CampCardSkeleton key={i} />
    ))}
  </div>
)}

        {/* ❌ ERROR */}
        {error && (
          <div className="text-center text-red-500 text-lg">
            {error}
          </div>
        )}

        {/* 🏷 STAY TYPE FILTER */}
        {!loading && !error && canFilter && (
          <StayTypeFilter value={filter} counts={counts} onChange={selectFilter} />
        )}

        {/* 📭 EMPTY STATE */}
        {!loading && !error && visibleCamps.length === 0 && (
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
                className="mt-4 rounded-lg bg-green-500 px-4 py-2 text-white transition hover:bg-green-600"
              >
                Show all
              </button>
            )}
          </div>
        )}

        {/* ✅ CAMPS WITH STAGGER */}
        {!loading && !error && visibleCamps.length > 0 && (
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="show"
            className="grid md:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            {visibleCamps.map((camp) => (
              <CampCard key={camp.id} camp={camp} />
            ))}
          </motion.div>
        )}

      </div>

      <Events />
    </div>
  )
}

export default Home
