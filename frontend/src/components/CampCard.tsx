import { motion, type Variants } from "framer-motion"
import { Link } from "react-router-dom"
import { useState } from "react"
import type { Camp } from "../pages/Home"
import PhotoPlaceholder, { hasImage } from "./PhotoPlaceholder"
import { formatRupees, lowestPriceOption, optionUnitText, priceBasisLabel } from "../utils/pricing"

const cardVariants: Variants = {
  hidden: { opacity: 0, y: 40 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: "easeOut" },
  },
}

function CampCard({ camp }: { camp: Camp }) {
  const [loaded, setLoaded] = useState(false)
  // With price options the card says "From" the cheapest one; without them it shows the single price.
  const lowest = lowestPriceOption(camp.priceOptions)

  return (
    <motion.div
      variants={cardVariants}
      initial="hidden"
      animate="show"
      whileHover={{ y: -8, scale: 1.02 }}
      className="group flex h-full flex-col bg-gray-100 dark:bg-gray-800 rounded-xl overflow-hidden
                 shadow-lg hover:shadow-2xl hover:shadow-green-500/20 transition"
    >
      {/* 🖼 IMAGE */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-gray-200 dark:bg-gray-700">

        {hasImage(camp.image) ? (
          <motion.img
            layoutId={`camp-image-${camp.id}`}
            src={camp.image}
            alt={`Photo of ${camp.name} in ${camp.location}`}
            onLoad={() => setLoaded(true)}
            className={`
              h-full w-full object-cover
              transition duration-700
              group-hover:scale-110
              ${loaded ? "blur-0 scale-100" : "blur-md scale-110"}
            `}
          />
        ) : (
          <PhotoPlaceholder />
        )}

        {/* 🌑 GRADIENT (only over a real photo; it would dim the placeholder's text) */}
        {hasImage(camp.image) && (
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent opacity-70" />
        )}
      </div>

      {/* 📦 CONTENT */}
      <div className="flex flex-1 flex-col p-4">

        <h2 className="text-xl font-semibold line-clamp-1 mb-2">
          {camp.name}
        </h2>

        <p className="text-sm opacity-70 line-clamp-1">
          📍 {camp.location}
        </p>

        {/* Price and Book stay pinned to the bottom so cards of different content align. */}
        <div className="mt-auto flex items-center justify-between gap-2 pt-4">

          {lowest ? (
            <span className="text-green-700 dark:text-green-500 font-bold text-lg">
              <span className="mr-1 text-xs font-normal text-gray-600 dark:text-gray-400">From</span>
              {formatRupees(lowest.price)}
              <span className="ml-1 text-xs font-normal text-gray-600 dark:text-gray-400">
                {optionUnitText(lowest)}
              </span>
            </span>
          ) : (
            <span className="text-green-700 dark:text-green-500 font-bold text-lg">
              ₹{camp.price}
              <span className="ml-1 text-xs font-normal text-gray-600 dark:text-gray-400">
                {priceBasisLabel(camp.priceBasis)}
              </span>
            </span>
          )}

          {/* The link is the button: one focus stop, and a 44px minimum tap target. */}
          <Link
            to={`/booking/${camp.id}`}
            aria-label={`Book ${camp.name}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg
                       bg-green-700 px-4 py-2 text-white transition hover:bg-green-800 active:scale-90"
          >
            Book
          </Link>

        </div>
      </div>
    </motion.div>
  )
}

export default CampCard
