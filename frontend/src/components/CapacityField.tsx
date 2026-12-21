export const CAPACITY_MIN = 1
export const CAPACITY_MAX = 1000
export const CAPACITY_DEFAULT = 10

/** Why `value` cannot be a capacity, or null when it can (a whole number from 1 to 1000). */
export function validateCapacity(value: string): string | null {
  const text = value.trim()
  if (!/^\d+$/.test(text)) return `Capacity must be a whole number from ${CAPACITY_MIN} to ${CAPACITY_MAX}`
  const n = Number(text)
  if (n < CAPACITY_MIN || n > CAPACITY_MAX) {
    return `Capacity must be a whole number from ${CAPACITY_MIN} to ${CAPACITY_MAX}`
  }
  return null
}

const LABEL_CLASS = "block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1"
const FIELD_CLASS =
  "w-full min-h-[44px] p-2.5 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 " +
  "text-gray-900 dark:text-white outline-none focus:border-green-500 focus-visible:ring-2 " +
  "focus-visible:ring-green-600 dark:focus-visible:ring-green-400"
const HELP_CLASS = "mt-1 text-xs text-gray-600 dark:text-gray-400"
const ERROR_CLASS = "mt-1 text-xs font-medium text-red-700 dark:text-red-400"

type Props = {
  /** Keeps the ids of the add form and the edit form apart. */
  idPrefix: string
  /** Kept as text so an unfinished or invalid entry can be shown and flagged. */
  value: string
  onChange: (value: string) => void
}

/** People the property can hold per night; a tent or room uses its full size. */
export default function CapacityField({ idPrefix, value, onChange }: Props) {
  const id = `${idPrefix}-capacity`
  const error = validateCapacity(value)

  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>Capacity (people per night)</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={CAPACITY_MIN}
        max={CAPACITY_MAX}
        step={1}
        required
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
        className={FIELD_CLASS}
      />
      <p id={`${id}-help`} className={HELP_CLASS}>
        Total people the property can hold per night. A tent or room uses its full size: a 4-person tent counts as 4.
      </p>
      {error && <p id={`${id}-error`} role="alert" className={ERROR_CLASS}>{error}</p>}
    </div>
  )
}
