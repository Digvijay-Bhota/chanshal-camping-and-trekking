import { STAY_FILTER_OPTIONS, type StayFilter } from "../utils/stayType"

type Props = {
  value: StayFilter
  counts: Record<StayFilter, number>
  onChange: (value: StayFilter) => void
}

function StayTypeFilter({ value, counts, onChange }: Props) {
  return (
    <div role="group" aria-label="Filter by stay type" className="mb-6 flex flex-wrap justify-center gap-2">
      {STAY_FILTER_OPTIONS.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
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
