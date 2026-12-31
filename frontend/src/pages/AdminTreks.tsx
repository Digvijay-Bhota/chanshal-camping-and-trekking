import { useCallback, useEffect, useState, type FormEvent } from "react"
import toast from "react-hot-toast"
import { TREKS } from "../config/treks"
import { formatStayDate, todayInIndia } from "../utils/date"
import { formatRupees } from "../utils/pricing"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")
const BATCHES_URL = `${API}/api/admin/trek-batches`

type AdminTrekBatch = {
  id: number
  trekSlug: string
  startDate: string
  pricePerPerson: number
  maxSeats: number
  status: "open" | "closed"
  /** Seats of paid bookings. */
  seatsBooked: number
  /** Seats held by bookings that are not paid yet. */
  seatsHeld: number
  seatsLeft: number
}

const BOOKABLE_TREKS = TREKS.filter(t => t.onlineBooking)
const trekNameOf = (slug: string) => TREKS.find(t => t.slug === slug)?.name ?? slug

const EMPTY_FORM = { trekSlug: BOOKABLE_TREKS[0]?.slug ?? "", startDate: "", price: "", seats: "" }

const FIELD_CLASS =
  "w-full min-h-[44px] p-2.5 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 " +
  "text-gray-900 dark:text-white dark:[color-scheme:dark] outline-none focus:border-green-500 focus-visible:ring-2 " +
  "focus-visible:ring-green-600 disabled:opacity-60"
const LABEL_CLASS = "block text-sm font-semibold mb-1"
const SECONDARY_BUTTON =
  "min-h-[44px] rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold hover:bg-gray-100 " +
  "disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700"

/** Admin: the dated batches of the treks that take online booking. */
export default function AdminTreks() {
  const [batches, setBatches] = useState<AdminTrekBatch[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [editing, setEditing] = useState<AdminTrekBatch | null>(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch(BATCHES_URL, { credentials: "include" })
      if (!res.ok) throw new Error()
      setBatches(await res.json())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** Sends a create or an edit and reloads the list. Returns whether it was saved. */
  const send = async (method: "POST" | "PATCH", url: string, body: unknown): Promise<boolean> => {
    setSaving(true)
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || "Failed to save")
      toast.success(data.message || "Saved")
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save")
      return false
    } finally {
      await load()
      setSaving(false)
    }
  }

  const resetForm = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const fields = { startDate: form.startDate, pricePerPerson: Number(form.price), maxSeats: Number(form.seats) }
    const saved = editing
      ? await send("PATCH", `${BATCHES_URL}/${editing.id}`, fields)
      : await send("POST", BATCHES_URL, { trekSlug: form.trekSlug, ...fields })
    if (saved) resetForm()
  }

  const startEdit = (b: AdminTrekBatch) => {
    setEditing(b)
    setForm({ trekSlug: b.trekSlug, startDate: b.startDate, price: String(b.pricePerPerson), seats: String(b.maxSeats) })
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  const toggleStatus = (b: AdminTrekBatch) =>
    send("PATCH", `${BATCHES_URL}/${b.id}`, { status: b.status === "open" ? "closed" : "open" })

  const today = todayInIndia()

  return (
    <div className="min-h-screen bg-gray-50 px-4 pb-16 pt-24 text-gray-900 dark:bg-gray-900 dark:text-white">
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <h1 className="text-3xl font-extrabold tracking-tight">Manage Treks</h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
            Open a dated batch and guests can book and pay for it on the trek's page. Close it to stop new bookings.
          </p>
        </header>

        <form
          onSubmit={submit}
          aria-labelledby="batch-form-heading"
          className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
        >
          <h2 id="batch-form-heading" className="mb-3 text-lg font-bold">
            {editing ? `Edit ${trekNameOf(editing.trekSlug)}, ${formatStayDate(editing.startDate)}` : "New batch"}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="batch-trek" className={LABEL_CLASS}>
                Trek
              </label>
              <select
                id="batch-trek"
                value={form.trekSlug}
                disabled={editing !== null}
                onChange={e => setForm({ ...form, trekSlug: e.target.value })}
                className={FIELD_CLASS}
              >
                {BOOKABLE_TREKS.map(t => (
                  <option key={t.slug} value={t.slug}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="batch-date" className={LABEL_CLASS}>
                Start date
              </label>
              <input
                id="batch-date"
                type="date"
                required
                min={editing && editing.startDate < today ? editing.startDate : today}
                value={form.startDate}
                onChange={e => setForm({ ...form, startDate: e.target.value })}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="batch-price" className={LABEL_CLASS}>
                Price per person (₹)
              </label>
              <input
                id="batch-price"
                type="number"
                required
                min={1}
                step={1}
                value={form.price}
                onChange={e => setForm({ ...form, price: e.target.value })}
                className={FIELD_CLASS}
              />
            </div>
            <div>
              <label htmlFor="batch-seats" className={LABEL_CLASS}>
                Seats
              </label>
              <input
                id="batch-seats"
                type="number"
                required
                min={1}
                max={1000}
                step={1}
                value={form.seats}
                onChange={e => setForm({ ...form, seats: e.target.value })}
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
            >
              {saving ? "Saving..." : editing ? "Save changes" : "Create batch"}
            </button>
            {editing && (
              <button type="button" onClick={resetForm} disabled={saving} className={SECONDARY_BUTTON}>
                Cancel edit
              </button>
            )}
          </div>
        </form>

        {failed && <p role="alert">Failed to load the trek batches.</p>}
        {!batches && !failed && <p>Loading batches...</p>}
        {batches?.length === 0 && <p>No batches yet. Create the first one above.</p>}

        {batches && batches.length > 0 && (
          <ul className="space-y-3">
            {batches.map(b => (
              <li
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
              >
                <div>
                  <p className="font-semibold">
                    {trekNameOf(b.trekSlug)}, {formatStayDate(b.startDate)}
                  </p>
                  <p className="text-sm">
                    {formatRupees(b.pricePerPerson)} per person ·{" "}
                    {b.startDate < today ? "Past" : b.status === "open" ? "Open" : "Closed"}
                  </p>
                  <p className="text-sm">
                    {b.seatsBooked} of {b.maxSeats} seats booked
                    {b.seatsHeld > 0 ? `, ${b.seatsHeld} held (not paid yet)` : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={() => startEdit(b)} disabled={saving} className={SECONDARY_BUTTON}>
                    Edit
                  </button>
                  <button type="button" onClick={() => void toggleStatus(b)} disabled={saving} className={SECONDARY_BUTTON}>
                    {b.status === "open" ? "Close" : "Reopen"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
