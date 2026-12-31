import { useCallback, useEffect, useRef, useState, type TouchEvent } from "react"
import { createPortal } from "react-dom"
import { ChevronLeft, ChevronRight, X } from "lucide-react"
import type { PhotoCredit, TrekPhoto } from "../config/treks"

// A finger has to travel this far sideways before a touch counts as a swipe.
const SWIPE_MIN_PX = 50

const ROUND_BUTTON =
  "flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"

/** "Photo: author, licence", linked to the original file. Nothing for the owner's own photos. */
export function CreditCaption({ credit, className = "" }: { credit?: PhotoCredit; className?: string }) {
  if (!credit) return null
  return (
    <p className={`text-xs ${className}`}>
      Photo:{" "}
      <a href={credit.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {credit.author}
      </a>
      ,{" "}
      <a href={credit.licenceUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {credit.licence}
      </a>
    </p>
  )
}

function Lightbox({
  photos,
  index,
  label,
  onStep,
  onClose,
}: {
  photos: TrekPhoto[]
  index: number
  label: string
  onStep: (step: number) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const many = photos.length > 1
  const photo = photos[index]

  // Focus moves into the dialog and the page behind stops scrolling while it is open.
  useEffect(() => {
    closeRef.current?.focus()
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [])

  // On the document, not the dialog, so the keys still work after a tap on the photo itself.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onClose()
      else if (event.key === "ArrowRight" && many) onStep(1)
      else if (event.key === "ArrowLeft" && many) onStep(-1)
      else if (event.key === "Tab") {
        // Keep focus inside: wrap from the last button to the first and back.
        const buttons = Array.from(dialogRef.current?.querySelectorAll("button") ?? [])
        if (buttons.length === 0) return
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
        const step = event.shiftKey ? -1 : 1
        const next = current === -1 ? 0 : (current + step + buttons.length) % buttons.length
        event.preventDefault()
        buttons[next].focus()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [many, onStep, onClose])

  const onTouchStart = (event: TouchEvent) => {
    // Two fingers is a pinch to zoom, not a swipe.
    touchStart.current =
      event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
  }

  const onTouchEnd = (event: TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start || !many) return
    const dx = event.changedTouches[0].clientX - start.x
    const dy = event.changedTouches[0].clientY - start.y
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy)) return
    onStep(dx < 0 ? 1 : -1)
  }

  // In <body>: the page wrapper is animated with a transform, which would trap a fixed overlay.
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      className="fixed inset-0 z-[100] flex flex-col bg-black/95 p-3"
    >
      <div className="flex items-center justify-between gap-3 text-white">
        <p aria-live="polite" className="text-sm">
          {index + 1} of {photos.length}
        </p>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className={ROUND_BUTTON}>
          <X aria-hidden="true" size={22} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center py-3">
        <img src={photo.src} alt={photo.alt} className="max-h-full max-w-full object-contain" />
      </div>

      <CreditCaption credit={photo.credit} className="pb-2 text-center text-white/80" />

      {many ? (
        <div className="flex justify-center gap-6">
          <button type="button" onClick={() => onStep(-1)} aria-label="Previous photo" className={ROUND_BUTTON}>
            <ChevronLeft aria-hidden="true" size={24} />
          </button>
          <button type="button" onClick={() => onStep(1)} aria-label="Next photo" className={ROUND_BUTTON}>
            <ChevronRight aria-hidden="true" size={24} />
          </button>
        </div>
      ) : null}
    </div>,
    document.body,
  )
}

/** One large photo, a row of thumbnails, and a full-screen view. Renders nothing without photos. */
function TrekGallery({
  photos,
  name,
  aspectClass = "aspect-[4/3]",
}: {
  photos?: TrekPhoto[]
  name: string
  /** Shape of the main photo's box. Fixed, so the page does not move while photos load. */
  aspectClass?: string
}) {
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  const openerRef = useRef<HTMLButtonElement>(null)
  const count = photos?.length ?? 0

  // Stable identities, so the lightbox does not re-attach its key listener on every photo.
  const step = useCallback((by: number) => setIndex((i) => (i + by + count) % count), [count])
  const close = useCallback(() => {
    setOpen(false)
    openerRef.current?.focus()
  }, [])

  if (!photos || count === 0) return null
  const current = photos[index]

  return (
    <section aria-label={`${name} photo gallery`} className="space-y-2">
      <button
        ref={openerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open photo ${index + 1} full screen: ${current.alt}`}
        className={`block ${aspectClass} w-full overflow-hidden rounded-xl bg-gray-100 dark:bg-gray-800`}
      >
        {/* contain, not cover: tall photos would otherwise lose most of the picture. */}
        <img src={current.src} alt={current.alt} className="h-full w-full object-contain" />
      </button>
      <CreditCaption credit={current.credit} className="opacity-70" />

      {count > 1 ? (
        <ul className="flex gap-2 overflow-x-auto p-1">
          {photos.map((photo, i) => (
            <li key={`${i}:${photo.src}`} className="shrink-0">
              <button
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Show photo ${i + 1} of ${count}`}
                aria-current={i === index ? "true" : undefined}
                className={`block h-16 w-24 overflow-hidden rounded-lg ring-green-600 ${
                  i === index ? "ring-2" : "opacity-70 hover:opacity-100"
                }`}
              >
                <img src={photo.thumb} alt={photo.alt} loading="lazy" className="h-full w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <Lightbox photos={photos} index={index} label={`${name} photos`} onStep={step} onClose={close} />
      ) : null}
    </section>
  )
}

export default TrekGallery
