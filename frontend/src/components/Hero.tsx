import { motion } from "framer-motion"

function Hero() {
  const scrollToCamps = () => {
    const section = document.getElementById("camps")
    section?.scrollIntoView({ behavior: "smooth" })
  }

  return (
    <div className="relative h-[90vh] w-full overflow-hidden">

      {/* 🖼 BACKGROUND IMAGE */}
      <img
        src="/images/hero/hero-valley-trek.webp"
        alt="Trekkers resting on a large rock in a green valley below snow-capped peaks"
        loading="eager"
        className="absolute inset-0 w-full h-full object-cover object-[58%_center] scale-105"
      />

      {/* 🌑 GRADIENT OVERLAY */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-black/10 to-black/45" />

      {/* ✨ CONTENT */}
      <div className="relative z-10 flex flex-col justify-center items-center h-full text-center text-white px-4">

        <motion.h1
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="text-4xl md:text-6xl font-bold mb-4 leading-tight drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)]"
        >
          Explore Chanshal Valley 🏔️
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2, duration: 0.6 }}
          className="max-w-2xl text-lg text-white mb-6 drop-shadow-[0_1px_6px_rgba(0,0,0,0.7)]"
        >
          Book camps, treks & unforgettable mountain experiences.
        </motion.p>

        <motion.button
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.6 }}
          onClick={scrollToCamps}
          className="bg-green-700 px-8 py-3 rounded-xl text-lg
                     hover:bg-green-800 transition
                     shadow-lg hover:scale-105"
        >
          Start Your Journey
        </motion.button>

      </div>
    </div>
  )
}

export default Hero