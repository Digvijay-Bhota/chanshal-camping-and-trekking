import { useEffect, useState } from "react"
import { useLocation } from "react-router-dom"
import Hero from "../components/Hero"
import CampCard from "../components/CampCard"
import { motion } from "framer-motion"
import CampCardSkeleton from "../components/CampCardSkeleton"
import type { PriceBasis } from "../utils/pricing"
import Events from "../components/Events"
const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

export type Camp = {
  id: number
  name: string
  price: number
  priceBasis?: PriceBasis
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

        {/* ✅ CAMPS WITH STAGGER */}
        {!loading && !error && (
          <motion.div
            variants={containerVariants}
            initial="hidden"
            animate="show"
            className="grid md:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            {camps.map((camp) => (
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
