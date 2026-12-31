import TrekGallery from "./TrekGallery"
import PhotoPlaceholder, { hasImage } from "./PhotoPlaceholder"

/** A photo of a property as the API sends it. id is null for the property's original photo. */
export type PropertyImage = {
  id: number | null
  src: string
  alt: string
  sortOrder?: number
}

/**
 * The photos to show, in order. Uses `images` from the API; an API that does not send it yet
 * (or sends it empty) falls back to the single `image`, so a property never loses its photo.
 */
export function galleryImages(camp: {
  name: string
  image?: string | null
  images?: PropertyImage[] | null
}): PropertyImage[] {
  const fromApi = (camp.images ?? []).filter((image) => hasImage(image.src))
  if (fromApi.length > 0) {
    return fromApi.map((image) => ({ ...image, alt: image.alt.trim() !== "" ? image.alt : camp.name }))
  }
  return hasImage(camp.image) ? [{ id: null, src: camp.image, alt: camp.name }] : []
}

// Shape of the main photo box (and of the placeholder), so nothing moves while photos load.
const MAIN_ASPECT = "aspect-[4/3] sm:aspect-[16/9]"

/**
 * The photo gallery of one property: a main photo, thumbnails and a full-screen view with
 * keyboard and swipe, all from TrekGallery. Shows the "Photos coming soon" tile when it has none.
 */
export default function PropertyGallery({
  name,
  image,
  images,
}: {
  name: string
  image?: string | null
  images?: PropertyImage[] | null
}) {
  const list = galleryImages({ name, image, images })
  if (list.length === 0) {
    // Same height as the gallery's main photo would take, so nothing moves when photos are added.
    return (
      <div className={`${MAIN_ASPECT} w-full overflow-hidden rounded-xl`}>
        <PhotoPlaceholder />
      </div>
    )
  }
  return (
    <TrekGallery
      name={name}
      aspectClass={MAIN_ASPECT}
      photos={list.map((photo) => ({ src: photo.src, thumb: photo.src, alt: photo.alt }))}
    />
  )
}
