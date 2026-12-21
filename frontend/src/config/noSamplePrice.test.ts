import { describe, expect, it } from "vitest"
import { EVENT_PRICE_LABEL } from "./events"

// Every non-test source file of the app, as text.
const sources = import.meta.glob(["../**/*.ts", "../**/*.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

describe("prices are real, not samples", () => {
  it("has no SamplePriceTag component and no 'Sample price' wording in the app", () => {
    const offenders = Object.entries(sources)
      .filter(([path]) => !/\.test\.tsx?$/.test(path))
      .filter(([, text]) => /SamplePriceTag|sample price/i.test(text))
      .map(([path]) => path)
    expect(offenders).toEqual([])
  })

  it("shows the event price without a sample marker", () => {
    expect(EVENT_PRICE_LABEL).toBe("₹1,500 per person")
  })
})
