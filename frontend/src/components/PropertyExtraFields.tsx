import { TIMINGS_MAX_LENGTH, type PropertyExtrasErrors } from "../utils/contactPhone"

const LABEL_CLASS = "block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1"
const FIELD_CLASS =
  "w-full p-2.5 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 " +
  "text-gray-900 dark:text-white outline-none focus:border-green-500 focus-visible:ring-2 " +
  "focus-visible:ring-green-600 dark:focus-visible:ring-green-400"
const HELP_CLASS = "mt-1 text-xs text-gray-600 dark:text-gray-400"
const ERROR_CLASS = "mt-1 text-xs font-medium text-red-700 dark:text-red-400"

type Props = {
  /** Keeps the ids of the add form and the edit form apart. */
  idPrefix: string
  timings: string
  contactPhone: string
  errors: PropertyExtrasErrors
  onChange: (field: "timings" | "contactPhone", value: string) => void
}

/** "Timings" and "Contact phone" of a property; both optional, an empty value clears the field. */
export default function PropertyExtraFields({ idPrefix, timings, contactPhone, errors, onChange }: Props) {
  const timingsId = `${idPrefix}-timings`
  const phoneId = `${idPrefix}-contact-phone`

  return (
    <>
      <div>
        <label htmlFor={timingsId} className={LABEL_CLASS}>Timings</label>
        <textarea
          id={timingsId}
          rows={2}
          maxLength={TIMINGS_MAX_LENGTH}
          placeholder="e.g. Check-in 2 pm, check-out 11 am"
          value={timings}
          onChange={e => onChange("timings", e.target.value)}
          aria-invalid={errors.timings ? true : undefined}
          aria-describedby={`${timingsId}-help${errors.timings ? ` ${timingsId}-error` : ""}`}
          className={`${FIELD_CLASS} resize-none`}
        />
        <p id={`${timingsId}-help`} className={HELP_CLASS}>
          Shown to guests on the booking page. At most {TIMINGS_MAX_LENGTH} characters.
        </p>
        {errors.timings && (
          <p id={`${timingsId}-error`} role="alert" className={ERROR_CLASS}>{errors.timings}</p>
        )}
      </div>

      <div>
        <label htmlFor={phoneId} className={LABEL_CLASS}>Contact phone</label>
        <input
          id={phoneId}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={contactPhone}
          onChange={e => onChange("contactPhone", e.target.value)}
          aria-invalid={errors.contactPhone ? true : undefined}
          aria-describedby={`${phoneId}-help${errors.contactPhone ? ` ${phoneId}-error` : ""}`}
          className={FIELD_CLASS}
        />
        <p id={`${phoneId}-help`} className={HELP_CLASS}>Digits only, for example +919876543210</p>
        {errors.contactPhone && (
          <p id={`${phoneId}-error`} role="alert" className={ERROR_CLASS}>{errors.contactPhone}</p>
        )}
      </div>
    </>
  )
}
