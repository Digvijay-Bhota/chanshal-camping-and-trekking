import type { Trek } from "../config/treks"

// Locally hosted image when the trek has one, otherwise a gradient placeholder.
// Never hot-links: `image` must be a path on this site.
function TrekCover({ trek, className = "h-40" }: { trek: Pick<Trek, "name" | "image">; className?: string }) {
  if (trek.image) {
    return <img src={trek.image} alt={trek.name} loading="lazy" className={`w-full object-cover ${className}`} />
  }
  return (
    <div
      role="img"
      aria-label={`${trek.name} (no photo yet)`}
      data-testid="trek-cover-placeholder"
      className={`w-full bg-gradient-to-br from-green-600 via-emerald-700 to-slate-800 ${className}`}
    />
  )
}

export default TrekCover
