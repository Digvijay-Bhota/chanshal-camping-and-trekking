import { useCallback, useEffect, useState } from "react"

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000").replace(/\/$/, "")

/** An open, upcoming date of a trek. The server alone decides the price and the seats left. */
export type TrekBatch = {
  id: number
  /** YYYY-MM-DD */
  startDate: string
  pricePerPerson: number
  seatsLeft: number
}

/**
 * The open dates of a trek. `batches` is null while they load, when they could not be loaded, and
 * when `slug` is null (an enquiry-only trek, for which nothing is requested).
 */
export function useTrekBatches(slug: string | null): { batches: TrekBatch[] | null; reload: () => void } {
  const [batches, setBatches] = useState<TrekBatch[] | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!slug) return
    const controller = new AbortController()
    fetch(`${API}/api/treks/${slug}/batches`, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error()
        return res.json()
      })
      .then((data: TrekBatch[]) => setBatches(data))
      .catch(() => {
        // Keep what is shown (nothing on the first load): the WhatsApp enquiry is always there.
      })
    return () => controller.abort()
  }, [slug, version])

  const reload = useCallback(() => setVersion(v => v + 1), [])
  return { batches, reload }
}
