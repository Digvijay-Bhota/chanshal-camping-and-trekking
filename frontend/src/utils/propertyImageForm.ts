// Checks for the "Photos" editor in Admin. They mirror the server's rules
// (backend/src/modules/properties/property-image.repository.ts), which stay the authority:
// this only saves a round trip and gives a clear message.

export const MAX_IMAGE_REF_LENGTH = 500
export const MAX_ALT_TEXT_LENGTH = 200

export const IMAGE_REF_MESSAGE =
  "Enter an https:// address or a path under /images, for example /images/camps/tent.webp (up to 500 characters)"
export const ALT_TEXT_MESSAGE = `Alt text can be at most ${MAX_ALT_TEXT_LENGTH} characters`

/** An error message for the image address, or null when it is acceptable. */
export function validateImageRef(value: string): string | null {
  const ref = value.trim()
  if (ref === "" || ref.length > MAX_IMAGE_REF_LENGTH || /[\s\u0000-\u001f\u007f\\]/.test(ref)) {
    return IMAGE_REF_MESSAGE
  }
  if (ref.startsWith("/")) {
    const ok = /^\/images\/[A-Za-z0-9._~%\-/]+$/.test(ref) && !ref.split("/").includes("..")
    return ok ? null : IMAGE_REF_MESSAGE
  }
  try {
    const url = new URL(ref)
    const ok = url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === ""
    return ok ? null : IMAGE_REF_MESSAGE
  } catch {
    return IMAGE_REF_MESSAGE
  }
}

/** An error message for the alt text, or null when it is acceptable (empty is fine). */
export function validateAltText(value: string): string | null {
  return value.trim().length <= MAX_ALT_TEXT_LENGTH ? null : ALT_TEXT_MESSAGE
}
