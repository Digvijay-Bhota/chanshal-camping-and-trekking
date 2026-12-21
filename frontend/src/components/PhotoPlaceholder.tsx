import { ImageOff } from "lucide-react"

/** True when a property has a usable image URL. The API sends null (or "") when it has none. */
export function hasImage(image: string | null | undefined): image is string {
  return typeof image === "string" && image.trim() !== ""
}

/**
 * Neutral tile shown instead of a picture when a property has no image URL, so a guest never sees
 * a broken image or a photo of some other place. Keep wording and styling in this one place.
 *
 * Contrast (WCAG AA needs 4.5:1): gray-700 on gray-200 is 8.6:1; dark gray-200 on gray-700 is 7.8:1.
 */
export const PHOTO_PLACEHOLDER_TEXT = "Photos coming soon"

export default function PhotoPlaceholder({ className = "" }: { className?: string }) {
  return (
    <div
      data-testid="photo-placeholder"
      className={`flex h-full w-full flex-col items-center justify-center gap-2 bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200 ${className}`}
    >
      <ImageOff aria-hidden="true" size={28} />
      <span className="text-sm font-medium">{PHOTO_PLACEHOLDER_TEXT}</span>
    </div>
  )
}
