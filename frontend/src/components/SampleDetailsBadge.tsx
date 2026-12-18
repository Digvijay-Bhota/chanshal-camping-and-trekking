/**
 * Small label shown on treks whose details are placeholders (isSample).
 * Keep wording and styling in this one place.
 */
export const SAMPLE_DETAILS_LABEL = "Sample details"

export default function SampleDetailsBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 ${className}`}
    >
      {SAMPLE_DETAILS_LABEL}
    </span>
  )
}
