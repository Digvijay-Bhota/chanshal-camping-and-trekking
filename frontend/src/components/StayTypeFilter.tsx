import { STAY_FILTER_OPTIONS, type StayFilter } from "../utils/stayType"

type Props = {
  value: StayFilter
  counts: Record<StayFilter, number>
  onChange: (value: StayFilter) => void
}

function StayTypeFilter({ value, counts, onChange }: Props) {
  // A filter only helps when there is something to choose between: with fewer than two kinds of
  // property the whole row is noise, so hide it. (The page keeps its own empty state for a ?type=
  // value that has no items.)
  const kindsWithItems = STAY_FILTER_OPTIONS.filter((o) => o.value !== "all" && counts[o.value] > 0).length
  if (kindsWithItems < 2) return null

  // Hide a chip with nothing behind it, unless it is the one currently selected.
  const options = STAY_FILTER_OPTIONS.filter((o) => counts[o.value] > 0 || o.value === value)

  return (
    <div role="group" aria-label="Filter by stay type" className="mb-6 flex flex-wrap justify-center gap-2">
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`min-h-[44px] rounded-full px-4 py-2 text-sm font-medium transition ${
              active
                ? "bg-green-500 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
            }`}
          >
            {option.label} ({counts[option.value]})
          </button>
        )
      })}
    </div>
  )
}

export default StayTypeFilter
