import { Minus, Plus } from "lucide-react"

type StepperProps = {
  id: string
  label: string
  value: number
  min?: number
  max: number
  onChange: (next: number) => void
  /** Short line under the control, e.g. what the limit is. */
  hint?: string
}

const BUTTON_CLASS =
  "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-gray-300 " +
  "bg-white text-gray-900 transition hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-green-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 " +
  "dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600 " +
  "dark:focus-visible:ring-green-400 dark:focus-visible:ring-offset-gray-800"

/** A number with − and + buttons. Every button and the field are at least 44px high. */
export default function Stepper({ id, label, value, min = 1, max, onChange, hint }: StepperProps) {
  const upper = Math.max(min, max)
  const clamp = (n: number) => Math.min(upper, Math.max(min, n))
  const hintId = hint ? `${id}-hint` : undefined

  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold mb-1 text-gray-700 dark:text-gray-200">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          className={BUTTON_CLASS}
          disabled={value <= min}
          onClick={() => onChange(clamp(value - 1))}
        >
          <Minus aria-hidden="true" size={18} />
        </button>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={upper}
          value={value}
          aria-describedby={hintId}
          onChange={e => {
            const n = Number(e.target.value)
            if (Number.isFinite(n)) onChange(clamp(Math.trunc(n)))
          }}
          className="min-h-[44px] w-full min-w-0 rounded-lg border border-gray-200 bg-white p-2 text-center text-gray-900 outline-none transition focus:border-green-500 focus-visible:ring-2 focus-visible:ring-green-600 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:focus-visible:ring-green-400"
        />
        <button
          type="button"
          aria-label={`Increase ${label}`}
          className={BUTTON_CLASS}
          disabled={value >= upper}
          onClick={() => onChange(clamp(value + 1))}
        >
          <Plus aria-hidden="true" size={18} />
        </button>
      </div>
      {hint && (
        <p id={hintId} className="mt-1 text-xs text-gray-600 dark:text-gray-400">
          {hint}
        </p>
      )}
    </div>
  )
}
