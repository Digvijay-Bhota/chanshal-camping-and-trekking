import { useCallback, useEffect, useState } from "react"
import toast from "react-hot-toast"
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react"
import type { PropertyImage } from "./PropertyGallery"
import { validateAltText, validateImageRef } from "../utils/propertyImageForm"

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

/**
 * "Photos" section of the property edit form: the photos guests see on the booking page.
 * The original photo (the Image URL field above) is always first and is changed there; the
 * photos added here follow it and can be re-ordered, given alt text, and deleted.
 * There is no file upload: a photo is added by https address or by a path under /images.
 * Changes are saved here, on their own (not with the property's Save Changes button).
 */
export default function AdminPropertyImages({ propertyId }: { propertyId: number }) {
  const [images, setImages] = useState<PropertyImage[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [newUrl, setNewUrl] = useState("")
  const [newAlt, setNewAlt] = useState("")
  const [addError, setAddError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Alt text being typed, per image id, until it is saved.
  const [altDrafts, setAltDrafts] = useState<Record<number, string>>({})
  const [altErrors, setAltErrors] = useState<Record<number, string>>({})
  const [confirmingId, setConfirmingId] = useState<number | null>(null)

  const base = `${API}/api/admin/properties/${propertyId}/images`

  const load = useCallback(async () => {
    setLoadFailed(false)
    try {
      const res = await fetch(base, { credentials: "include" })
      if (!res.ok) throw new Error()
      const data: PropertyImage[] = await res.json()
      setImages(Array.isArray(data) ? data : [])
    } catch {
      setLoadFailed(true)
    }
  }, [base])

  useEffect(() => {
    void load()
  }, [load])

  /** One request; on success the server's new list replaces ours. Returns true when it worked. */
  const send = async (
    url: string,
    method: string,
    body: unknown,
    failure: string,
    onRefused?: (message: string) => void,
  ): Promise<boolean> => {
    setBusy(true)
    try {
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        if (Array.isArray(data.images)) setImages(data.images)
        else await load()
        toast.success(data.message || "Saved")
        return true
      }
      if (res.status === 401 || res.status === 403) {
        toast.error("Unauthorized: Admin access required")
      } else {
        const message = data.message || failure
        onRefused?.(message)
        toast.error(message)
      }
      return false
    } catch {
      toast.error("Network error. Please try again.")
      return false
    } finally {
      setBusy(false)
    }
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    const urlProblem = validateImageRef(newUrl)
    const altProblem = validateAltText(newAlt)
    setAddError(urlProblem ?? altProblem)
    if (urlProblem || altProblem) return
    const ok = await send(base, "POST", { imageUrl: newUrl.trim(), altText: newAlt.trim() }, "Failed to add photo", setAddError)
    if (ok) {
      setNewUrl("")
      setNewAlt("")
    }
  }

  const added = (images ?? []).filter(image => image.id !== null)

  const move = async (index: number, by: -1 | 1) => {
    const ids = added.map(image => image.id as number)
    const target = index + by
    if (target < 0 || target >= ids.length) return
    ;[ids[index], ids[target]] = [ids[target], ids[index]]
    await send(`${base}/order`, "PUT", { imageIds: ids }, "Failed to reorder photos")
  }

  const saveAlt = async (image: PropertyImage) => {
    const id = image.id as number
    const draft = altDrafts[id] ?? ""
    const problem = validateAltText(draft)
    setAltErrors(prev => ({ ...prev, [id]: problem ?? "" }))
    if (problem) return
    const ok = await send(`${base}/${id}`, "PATCH", { altText: draft.trim() }, "Failed to save alt text", message =>
      setAltErrors(prev => ({ ...prev, [id]: message })),
    )
    if (ok) setAltDrafts(({ [id]: _saved, ...rest }) => rest)
  }

  const remove = async (id: number) => {
    setConfirmingId(null)
    await send(`${base}/${id}`, "DELETE", undefined, "Failed to delete photo")
  }

  return (
    <section aria-labelledby="property-images-heading" className="space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      <h4 id="property-images-heading" className="text-base font-bold text-gray-900 dark:text-white">
        Photos
      </h4>
      <p className="text-xs text-gray-600 dark:text-gray-400">
        Guests see these on the booking page, in this order. The photo from Image URL above always comes first. Add more by
        pasting an https:// address or a path under /images. Photos are saved here, on their own, not with Save Changes.
      </p>

      {loadFailed ? (
        <div role="alert" className="text-sm text-red-700 dark:text-red-400">
          Could not load photos.{" "}
          <button type="button" onClick={() => void load()} className="font-semibold underline">
            Try again
          </button>
        </div>
      ) : images === null ? (
        <p role="status" className="text-sm text-gray-600 dark:text-gray-400">Loading photos...</p>
      ) : images.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">No photos yet. Guests see "Photos coming soon".</p>
      ) : (
        <ul className="space-y-2">
          {images.map((image, position) => {
            const id = image.id
            const addedIndex = added.findIndex(a => a.id === id)
            return (
              <li key={id ?? "original"} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
                <div className="flex gap-3">
                  <img
                    src={image.src}
                    alt={image.alt}
                    loading="lazy"
                    className="h-16 w-24 shrink-0 rounded-md bg-gray-100 object-cover dark:bg-gray-800"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    {id === null ? (
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">
                        Main photo <span className="font-normal text-gray-600 dark:text-gray-400">(change it with Image URL above)</span>
                      </p>
                    ) : (
                      <>
                        <p className="break-all text-xs text-gray-600 dark:text-gray-400">{image.src}</p>
                        <div>
                          <label htmlFor={`photo-alt-${id}`} className={LABEL_CLASS}>
                            Alt text for photo {position + 1}
                          </label>
                          <div className="flex gap-2">
                            <input
                              id={`photo-alt-${id}`}
                              type="text"
                              value={altDrafts[id] ?? image.alt}
                              onChange={e => setAltDrafts(prev => ({ ...prev, [id]: e.target.value }))}
                              aria-invalid={altErrors[id] ? true : undefined}
                              className={FIELD_CLASS}
                            />
                            <button
                              type="button"
                              onClick={() => void saveAlt(image)}
                              disabled={busy || altDrafts[id] === undefined}
                              aria-label={`Save alt text for photo ${position + 1}`}
                              className={SECONDARY_BUTTON}
                            >
                              Save
                            </button>
                          </div>
                          {altErrors[id] ? (
                            <p role="alert" className={ERROR_CLASS}>
                              {altErrors[id]}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void move(addedIndex, -1)}
                            disabled={busy || addedIndex === 0}
                            aria-label={`Move photo ${position + 1} earlier`}
                            className={SECONDARY_BUTTON}
                          >
                            <ArrowUp size={14} aria-hidden="true" /> Earlier
                          </button>
                          <button
                            type="button"
                            onClick={() => void move(addedIndex, 1)}
                            disabled={busy || addedIndex === added.length - 1}
                            aria-label={`Move photo ${position + 1} later`}
                            className={SECONDARY_BUTTON}
                          >
                            <ArrowDown size={14} aria-hidden="true" /> Later
                          </button>
                          {confirmingId === id ? (
                            <span className="flex items-center gap-2" role="group" aria-label={`Confirm deleting photo ${position + 1}`}>
                              <button
                                type="button"
                                onClick={() => void remove(id)}
                                disabled={busy}
                                className="inline-flex min-h-[44px] items-center rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                              >
                                Yes, delete
                              </button>
                              <button type="button" onClick={() => setConfirmingId(null)} className={SECONDARY_BUTTON}>
                                Keep
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmingId(id)}
                              disabled={busy}
                              aria-label={`Delete photo ${position + 1}`}
                              className={SECONDARY_BUTTON}
                            >
                              <Trash2 size={14} aria-hidden="true" /> Delete
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <form
        onSubmit={handleAdd}
        noValidate
        aria-label="Add photo"
        className="space-y-3 rounded-lg border border-green-700/40 bg-gray-50 p-4 dark:bg-gray-900/40"
      >
        <div>
          <label htmlFor="new-photo-url" className={LABEL_CLASS}>Photo address *</label>
          <input
            id="new-photo-url"
            type="text"
            inputMode="url"
            value={newUrl}
            onChange={e => setNewUrl(e.target.value)}
            placeholder="https://... or /images/camps/tent.webp"
            aria-invalid={addError ? true : undefined}
            aria-describedby={addError ? "new-photo-error" : undefined}
            className={FIELD_CLASS}
          />
        </div>
        <div>
          <label htmlFor="new-photo-alt" className={LABEL_CLASS}>Alt text (what the photo shows)</label>
          <input
            id="new-photo-alt"
            type="text"
            value={newAlt}
            onChange={e => setNewAlt(e.target.value)}
            placeholder="e.g. Tents in the snow at sunrise"
            className={FIELD_CLASS}
          />
        </div>
        {addError ? (
          <p id="new-photo-error" role="alert" className={ERROR_CLASS}>
            {addError}
          </p>
        ) : null}
        <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
          <Plus size={16} aria-hidden="true" /> Add photo
        </button>
      </form>
    </section>
  )
}
