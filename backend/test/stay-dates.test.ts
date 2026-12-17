import { nightsBetween, resolveStay } from "../src/modules/bookings/stay-dates"

describe("resolveStay", () => {
  it("only days: checkOut = checkIn + days", () => {
    expect(resolveStay({ checkIn: "2030-06-10", days: 3 })).toEqual({
      ok: true,
      checkOut: "2030-06-13",
      nights: 3,
    })
  })

  it("only checkOut: nights = the difference", () => {
    expect(resolveStay({ checkIn: "2030-06-10", checkOut: "2030-06-20" })).toEqual({
      ok: true,
      checkOut: "2030-06-20",
      nights: 10,
    })
  })

  it("both given and they agree: accepted", () => {
    expect(resolveStay({ checkIn: "2030-06-10", checkOut: "2030-06-20", days: 10 })).toEqual({
      ok: true,
      checkOut: "2030-06-20",
      nights: 10,
    })
  })

  it("both given and they disagree: error (10-night checkOut with days=1)", () => {
    const result = resolveStay({ checkIn: "2030-06-10", checkOut: "2030-06-20", days: 1 })
    expect(result.ok).toBe(false)
  })

  it("neither given: error", () => {
    expect(resolveStay({ checkIn: "2030-06-10" }).ok).toBe(false)
  })

  it.each([0, -2, 1.5, Number.NaN])("rejects days=%p", (days) => {
    expect(resolveStay({ checkIn: "2030-06-10", days }).ok).toBe(false)
  })

  it("rejects checkOut on or before checkIn", () => {
    expect(resolveStay({ checkIn: "2030-06-10", checkOut: "2030-06-10" }).ok).toBe(false)
    expect(resolveStay({ checkIn: "2030-06-10", checkOut: "2030-06-09" }).ok).toBe(false)
  })

  it("rejects impossible calendar dates", () => {
    expect(resolveStay({ checkIn: "2030-02-31", days: 1 }).ok).toBe(false)
    expect(resolveStay({ checkIn: "2030-06-10", checkOut: "2030-13-01" }).ok).toBe(false)
  })

  it("counts nights across month, year and leap-day boundaries (UTC, no DST drift)", () => {
    expect(resolveStay({ checkIn: "2030-12-28", days: 5 })).toMatchObject({ checkOut: "2031-01-02", nights: 5 })
    expect(resolveStay({ checkIn: "2032-02-27", days: 3 })).toMatchObject({ checkOut: "2032-03-01", nights: 3 })
    // Spans the 2030 US/EU DST changes; local-time math could be off by an hour here.
    expect(nightsBetween("2030-03-01", "2030-04-01")).toBe(31)
    expect(nightsBetween("2030-10-01", "2030-11-15")).toBe(45)
  })
})
