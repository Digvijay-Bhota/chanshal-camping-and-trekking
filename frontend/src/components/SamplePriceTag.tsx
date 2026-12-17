/**
 * Small, muted label shown next to every displayed price.
 * Keep wording and styling in this one place.
 */
export const SAMPLE_PRICE_LABEL = "Sample price"

export default function SamplePriceTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`ml-1.5 align-middle text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 ${className}`}
    >
      {SAMPLE_PRICE_LABEL}
    </span>
  )
}
