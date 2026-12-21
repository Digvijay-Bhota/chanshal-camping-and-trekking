// Stale-while-revalidate cache for the Home page property list.
//
// Only the public list shown on the Home cards is cached. The booking page never reads this: it
// loads the property, prices and availability live from the API every time.
//
// Every storage call is wrapped in try/catch: localStorage can be missing, full, or blocked
// (private mode, strict browser settings) and none of that may break the page.

import type { Camp } from "../pages/Home"

// Bump the version when the Camp shape changes so old entries are ignored instead of misread.
export const CAMPS_CACHE_KEY = "chanshal:camps:v2"
export const CAMPS_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000

type CachedCamps = { savedAt: number; camps: Camp[] }

function looksLikeCamp(value: unknown): value is Camp {
  if (typeof value !== "object" || value === null) return false
  const c = value as Record<string, unknown>
  return typeof c.id === "number" && typeof c.name === "string" && typeof c.price === "number"
}

/** The cached list, or null when there is none, it is older than 24h, or it is unreadable. */
export function readCampsCache(now: number = Date.now()): Camp[] | null {
  try {
    const raw = window.localStorage.getItem(CAMPS_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CachedCamps> | null
    if (!parsed || typeof parsed.savedAt !== "number" || !Array.isArray(parsed.camps)) return null
    const age = now - parsed.savedAt
    // A negative age means the clock moved backwards; do not trust it.
    if (age < 0 || age > CAMPS_CACHE_MAX_AGE_MS) return null
    if (parsed.camps.length === 0 || !parsed.camps.every(looksLikeCamp)) return null
    return parsed.camps
  } catch {
    return null
  }
}

export function writeCampsCache(camps: Camp[], now: number = Date.now()): void {
  try {
    const payload: CachedCamps = { savedAt: now, camps }
    window.localStorage.setItem(CAMPS_CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Storage unavailable or full: caching is only an optimisation.
  }
}

export function clearCampsCache(): void {
  try {
    window.localStorage.removeItem(CAMPS_CACHE_KEY)
  } catch {
    // ignore
  }
}
