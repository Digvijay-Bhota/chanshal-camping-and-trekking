import type { Trek } from "../config/treks";
import PhotoPlaceholder from "./PhotoPlaceholder";

// The trek's first photo, or the site's "Photos coming soon" tile when it has none.
function TrekCover({
  trek,
  className = "h-40",
  lazy = true,
  thumb = false,
}: {
  trek: Pick<Trek, "photos">;
  className?: string;
  lazy?: boolean;
  /** Use the small 480 px copy (for cards), not the full-size photo. */
  thumb?: boolean;
}) {
  const cover = trek.photos?.[0];
  if (cover) {
    return (
      <img
        src={thumb ? cover.thumb : cover.src}
        alt={cover.alt}
        loading={lazy ? "lazy" : "eager"}
        className={`w-full object-cover ${className}`}
      />
    );
  }
  return (
    <div className={`w-full overflow-hidden ${className}`}>
      <PhotoPlaceholder />
    </div>
  );
}

export default TrekCover;
