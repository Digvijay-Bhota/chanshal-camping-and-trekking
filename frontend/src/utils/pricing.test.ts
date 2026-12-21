import { describe, expect, it } from "vitest"
import {
  calculateOptionStayTotal,
  calculateStayTotal,
  formatRupees,
  lowestPriceOption,
  mapsSearchUrl,
  maxGuestsForUnits,
  maxUnitsForCapacity,
  optionPriceText,
  type PriceOption,
} from "./pricing"

const SHARED: PriceOption = {
  id: 1,
  label: "Shared tent",
  description: null,
  basis: "per_person",
  unitLabel: null,
  price: 750,
  maxGuestsPerUnit: null,
}
const WHOLE: PriceOption = {
  id: 2,
  label: "Whole tent",
  description: null,
  basis: "per_unit",
  unitLabel: "tent",
  price: 1500,
  maxGuestsPerUnit: 4,
}

describe("option totals (same rule as the server)", () => {
  it("per_person: price x guests x nights", () => {
    expect(calculateOptionStayTotal(SHARED, 3, 1, 2)).toBe(4500)
  })

  it("per_unit: price x units x nights, whatever the number of guests", () => {
    expect(calculateOptionStayTotal(WHOLE, 1, 2, 3)).toBe(9000)
    expect(calculateOptionStayTotal(WHOLE, 8, 2, 3)).toBe(9000)
  })

  it("rounds to two decimals like the server", () => {
    expect(calculateOptionStayTotal({ basis: "per_person", price: 0.1 }, 3, 1, 1)).toBe(0.3)
  })

  it("leaves the single-price rule untouched", () => {
    expect(calculateStayTotal("per_person", 1000, 2, 3)).toBe(6000)
    expect(calculateStayTotal("per_room", 1000, 2, 3)).toBe(3000)
  })
})

describe("per_unit limits", () => {
  it("units = capacity / unit size, rounded down, at least 1", () => {
    expect(maxUnitsForCapacity(WHOLE, 12)).toBe(3)
    expect(maxUnitsForCapacity(WHOLE, 11)).toBe(2)
    expect(maxUnitsForCapacity(WHOLE, 3)).toBe(1)
    expect(maxUnitsForCapacity(WHOLE, 0)).toBe(1)
  })

  it("has a finite fallback while the capacity is unknown", () => {
    expect(maxUnitsForCapacity(WHOLE, undefined)).toBe(10)
  })

  it("guests = units x unit size", () => {
    expect(maxGuestsForUnits(WHOLE, 2)).toBe(8)
  })
})

describe("price wording", () => {
  it("writes the unit, and the capacity of a tent or room", () => {
    expect(optionPriceText(SHARED)).toBe("₹750 per person per night")
    expect(optionPriceText(WHOLE)).toBe("₹1,500 per tent per night, up to 4 people")
    expect(optionPriceText({ ...WHOLE, unitLabel: "room", maxGuestsPerUnit: 1 })).toBe(
      "₹1,500 per room per night, up to 1 person",
    )
  })

  it("formats rupees with Indian grouping and decimals only when needed", () => {
    expect(formatRupees(1500)).toBe("₹1,500")
    expect(formatRupees(125000)).toBe("₹1,25,000")
    expect(formatRupees(99.5)).toBe("₹99.50")
  })

  it("picks the lowest price, the first of equals, or null", () => {
    expect(lowestPriceOption([WHOLE, SHARED])).toBe(SHARED)
    expect(lowestPriceOption([{ ...WHOLE, id: 3, price: 750 }, SHARED])?.id).toBe(3)
    expect(lowestPriceOption([])).toBeNull()
    expect(lowestPriceOption(undefined)).toBeNull()
  })
})

describe("mapsSearchUrl", () => {
  it("builds a Google Maps search link from the location text", () => {
    expect(mapsSearchUrl("Chanshal Valley, Himachal Pradesh")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Chanshal%20Valley%2C%20Himachal%20Pradesh",
    )
  })

  it("encodes characters that would break the query", () => {
    expect(mapsSearchUrl(" A&B #1 ")).toBe("https://www.google.com/maps/search/?api=1&query=A%26B%20%231")
  })
})
