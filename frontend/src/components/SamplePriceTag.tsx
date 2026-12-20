/**
 * Small, muted label shown next to every displayed price.
 * Keep wording and styling in this one place.
 *
 * Contrast (WCAG AA needs 4.5:1 for small text): light gray-600 on the gray-100 card is 6.9:1
 * (gray-500 was 4.4:1); dark gray-400 is 5.8:1 on gray-800 and 7.0:1 on gray-900.
 */
export const SAMPLE_PRICE_LABEL = "Sample price"

export default function SamplePriceTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`ml-1.5 align-middle text-[10px] font-medium uppercase tracking-wide text-gray-600 dark:text-gray-400 ${className}`}
    >
      {SAMPLE_PRICE_LABEL}
    </span>
  )
}
