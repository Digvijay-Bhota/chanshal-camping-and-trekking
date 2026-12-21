import { useCallback, useEffect, useState } from "react"
import toast from "react-hot-toast"
import { Edit3, Plus, Power } from "lucide-react"
import {
  optionPriceText,
  type AdminPriceOption,
} from "../utils/pricing"
import {
  EMPTY_PRICE_OPTION_FORM,
  priceOptionRequestBody,
  validatePriceOptionForm,
  type PriceOptionFormErrors,
  type PriceOptionFormValues,
} from "../utils/priceOptionForm"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

const FIELD_CLASS =
  "w-full min-h-[44px] p-2.5 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 " +
  "text-gray-900 dark:text-white outline-none focus:border-green-500 focus-visible:ring-2 focus-visible:ring-green-600 " +
  "dark:focus-visible:ring-green-400"
const LABEL_CLASS = "block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1"
const ERROR_CLASS = "mt-1 text-xs font-medium text-red-700 dark:text-red-400"
const SECONDARY_BUTTON =
  "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 " +
  "text-sm font-semibold text-gray-700 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-green-600 focus-visible:ring-offset-2 disabled:opacity-50 dark:border-gray-600 " +
  "dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 dark:focus-visible:ring-green-400 " +
  "dark:focus-visible:ring-offset-gray-800"
const PRIMARY_BUTTON =
  "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold " +
  "text-white hover:bg-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600 " +
  "focus-visible:ring-offset-2 disabled:opacity-50 dark:focus-visible:ring-green-400 dark:focus-visible:ring-offset-gray-800"

function toFormValues(option: AdminPriceOption): PriceOptionFormValues {
  return {
    label: option.label,
    description: option.description ?? "",
    basis: option.basis,
    unitLabel: option.unitLabel ?? "",
    maxGuestsPerUnit: option.maxGuestsPerUnit === null ? "" : String(option.maxGuestsPerUnit),
    price: String(option.price),
    sortOrder: String(option.sortOrder),
  }
}

/**
 * "Price options" section of the property edit form: list, add, edit, activate/deactivate.
 * There is no delete: an option that has bookings cannot be removed, so it is deactivated instead.
 * Options are saved on their own (not with the property's Save Changes button).
 */
export default function AdminPriceOptions({ propertyId }: { propertyId: number }) {
  const [options, setOptions] = useState<AdminPriceOption[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  // null = no editor open, "new" = adding, a number = editing that option.
  const [editing, setEditing] = useState<"new" | number | null>(null)
  const [values, setValues] = useState<PriceOptionFormValues>(EMPTY_PRICE_OPTION_FORM)
  const [errors, setErrors] = useState<PriceOptionFormErrors>({})
  // The server's own message for a save it refused (400), shown inside the editor.
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [togglingId, setTogglingId] = useState<number | null>(null)

  const base = `${API}/api/admin/properties/${propertyId}/price-options`

  const load = useCallback(async () => {
    setLoadFailed(false)
    try {
      const res = await fetch(base, { credentials: "include" })
      if (!res.ok) throw new Error()
      const data: AdminPriceOption[] = await res.json()
      setOptions(Array.isArray(data) ? data : [])
    } catch {
      setLoadFailed(true)
    }
  }, [base])

  useEffect(() => {
    void load()
  }, [load])

  const openNew = () => {
    setValues(EMPTY_PRICE_OPTION_FORM)
    setErrors({})
    setFormError(null)
    setEditing("new")
  }

  const openEdit = (option: AdminPriceOption) => {
    setValues(toFormValues(option))
    setErrors({})
    setFormError(null)
    setEditing(option.id)
  }

  const closeEditor = () => {
    setEditing(null)
    setErrors({})
    setFormError(null)
  }

  const set = <K extends keyof PriceOptionFormValues>(key: K, value: PriceOptionFormValues[K]) =>
    setValues(prev => ({ ...prev, [key]: value }))

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const found = validatePriceOptionForm(values)
    setErrors(found)
    setFormError(null)
    if (Object.keys(found).length > 0) return

    setSaving(true)
    try {
      const isNew = editing === "new"
      const res = await fetch(isNew ? base : `${base}/${editing}`, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(priceOptionRequestBody(values)),
      })
      const data = await res.json().catch(() => ({}))

      if (res.ok) {
        toast.success(data.message || (isNew ? "Price option created" : "Price option updated"))
        closeEditor()
        await load()
      } else if (res.status === 401 || res.status === 403) {
        toast.error("Unauthorized: Admin access required")
      } else {
        // 400 carries the server's own wording; show it here and as a toast.
        const message = data.message || "Failed to save price option"
        setFormError(message)
        toast.error(message)
      }
    } catch {
      toast.error("Network error saving price option")
    } finally {
      setSaving(false)
    }
  }

  const toggleActive = async (option: AdminPriceOption) => {
    setTogglingId(option.id)
    try {
      const res = await fetch(`${base}/${option.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isActive: !option.isActive }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        toast.success(data.message || (option.isActive ? "Price option deactivated" : "Price option activated"))
        await load()
      } else if (res.status === 401 || res.status === 403) {
        toast.error("Unauthorized: Admin access required")
      } else {
        toast.error(data.message || "Failed to update price option status")
      }
    } catch {
      toast.error("Network error updating price option status")
    } finally {
      setTogglingId(null)
    }
  }

  const errorId = (field: keyof PriceOptionFormValues) => `price-option-${field}-error`
  const fieldProps = (field: keyof PriceOptionFormValues) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? errorId(field) : undefined,
  })
  const fieldError = (field: keyof PriceOptionFormValues) =>
    errors[field] ? (
      <p id={errorId(field)} role="alert" className={ERROR_CLASS}>
        {errors[field]}
      </p>
    ) : null

  const perUnit = values.basis === "per_unit"

  return (
    <section aria-labelledby="price-options-heading" className="space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      <div className="flex items-center justify-between gap-3">
        <h4 id="price-options-heading" className="text-base font-bold text-gray-900 dark:text-white">
          Price options
        </h4>
        {editing === null && (
          <button type="button" onClick={openNew} className={SECONDARY_BUTTON}>
            <Plus size={16} aria-hidden="true" /> Add price option
          </button>
        )}
      </div>

      <p className="text-xs text-gray-600 dark:text-gray-400">
        While a property has an active price option, guests are priced by its options and the single price above is not
        used. Options are saved here, on their own, not with Save Changes.
      </p>

      {loadFailed ? (
        <div role="alert" className="text-sm text-red-700 dark:text-red-400">
          Could not load price options.{" "}
          <button type="button" onClick={() => void load()} className="font-semibold underline">
            Try again
          </button>
        </div>
      ) : options === null ? (
        <p role="status" className="text-sm text-gray-600 dark:text-gray-400">Loading price options...</p>
      ) : options.length === 0 && editing === null ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          No price options. Guests are priced with the single price above.
        </p>
      ) : (
        <ul className="space-y-2">
          {options.map(option => (
            <li
              key={option.id}
              className={`rounded-lg border p-3 ${
                option.isActive
                  ? "border-gray-200 dark:border-gray-700"
                  : "border-rose-200 bg-rose-50/40 dark:border-rose-900/50 dark:bg-rose-950/10"
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 dark:text-white">
                    {option.label}{" "}
                    <span
                      className={`ml-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                        option.isActive
                          ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200"
                          : "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-200"
                      }`}
                    >
                      {option.isActive ? "Active" : "Inactive"}
                    </span>
                  </p>
                  <p className="text-sm text-green-800 dark:text-green-400">{optionPriceText(option)}</p>
                  {option.description && (
                    <p className="text-xs text-gray-700 dark:text-gray-300">{option.description}</p>
                  )}
                  <p className="text-xs text-gray-600 dark:text-gray-400">Sort order {option.sortOrder}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(option)}
                    aria-label={`Edit ${option.label}`}
                    className={SECONDARY_BUTTON}
                  >
                    <Edit3 size={14} aria-hidden="true" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleActive(option)}
                    disabled={togglingId === option.id}
                    aria-label={`${option.isActive ? "Deactivate" : "Activate"} ${option.label}`}
                    className={SECONDARY_BUTTON}
                  >
                    <Power size={14} aria-hidden="true" /> {option.isActive ? "Deactivate" : "Activate"}
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing !== null && (
        <form
          onSubmit={handleSave}
          noValidate
          aria-label={editing === "new" ? "Add price option" : "Edit price option"}
          className="space-y-3 rounded-lg border border-green-700/40 bg-gray-50 p-4 dark:bg-gray-900/40"
        >
          <div>
            <label htmlFor="price-option-label" className={LABEL_CLASS}>Label *</label>
            <input
              id="price-option-label"
              type="text"
              value={values.label}
              onChange={e => set("label", e.target.value)}
              placeholder="e.g. Shared tent"
              className={FIELD_CLASS}
              {...fieldProps("label")}
            />
            {fieldError("label")}
          </div>

          <div>
            <label htmlFor="price-option-description" className={LABEL_CLASS}>Description</label>
            <textarea
              id="price-option-description"
              rows={2}
              value={values.description}
              onChange={e => set("description", e.target.value)}
              placeholder="What the guest gets"
              className={`${FIELD_CLASS} resize-none`}
              {...fieldProps("description")}
            />
            {fieldError("description")}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="price-option-basis" className={LABEL_CLASS}>Priced *</label>
              <select
                id="price-option-basis"
                value={values.basis}
                onChange={e => set("basis", e.target.value as PriceOptionFormValues["basis"])}
                className={FIELD_CLASS}
              >
                <option value="per_person">Per person per night</option>
                <option value="per_unit">Per tent or room per night</option>
              </select>
            </div>

            <div>
              <label htmlFor="price-option-price" className={LABEL_CLASS}>Price (₹) *</label>
              <input
                id="price-option-price"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={values.price}
                onChange={e => set("price", e.target.value)}
                className={FIELD_CLASS}
                {...fieldProps("price")}
              />
              {fieldError("price")}
            </div>
          </div>

          {perUnit && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="price-option-unit" className={LABEL_CLASS}>Unit *</label>
                <select
                  id="price-option-unit"
                  value={values.unitLabel}
                  onChange={e => set("unitLabel", e.target.value as PriceOptionFormValues["unitLabel"])}
                  className={FIELD_CLASS}
                  {...fieldProps("unitLabel")}
                >
                  <option value="">Choose...</option>
                  <option value="tent">Tent</option>
                  <option value="room">Room</option>
                </select>
                {fieldError("unitLabel")}
              </div>

              <div>
                <label htmlFor="price-option-size" className={LABEL_CLASS}>Max guests per unit *</label>
                <input
                  id="price-option-size"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={values.maxGuestsPerUnit}
                  onChange={e => set("maxGuestsPerUnit", e.target.value)}
                  className={FIELD_CLASS}
                  {...fieldProps("maxGuestsPerUnit")}
                />
                {fieldError("maxGuestsPerUnit")}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="price-option-sort" className={LABEL_CLASS}>Sort order</label>
            <input
              id="price-option-sort"
              type="number"
              inputMode="numeric"
              step="1"
              value={values.sortOrder}
              onChange={e => set("sortOrder", e.target.value)}
              className={FIELD_CLASS}
              {...fieldProps("sortOrder")}
            />
            <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">Lower numbers are shown first.</p>
            {fieldError("sortOrder")}
          </div>

          {formError && (
            <p role="alert" className={ERROR_CLASS}>
              {formError}
            </p>
          )}

          <div className="flex items-center justify-end gap-3">
            <button type="button" onClick={closeEditor} className={SECONDARY_BUTTON}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={PRIMARY_BUTTON}>
              {saving ? "Saving..." : editing === "new" ? "Add option" : "Save option"}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
