import { MAX_STAY_NIGHTS, nightsBetween, resolveStay, todayInIndia } from "../src/modules/bookings/stay-dates"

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

describe("todayInIndia", () => {
  it("is still the previous IST day one second before IST midnight", () => {
    expect(todayInIndia(new Date("2030-01-01T18:29:59Z"))).toBe("2030-01-01")
  })

  it("rolls to the next IST day at 18:30 UTC", () => {
    expect(todayInIndia(new Date("2030-01-01T18:30:00Z"))).toBe("2030-01-02")
  })

  it("is the next IST day in the early-morning IST window while UTC is still yesterday", () => {
    expect(todayInIndia(new Date("2030-03-09T20:00:00Z"))).toBe("2030-03-10")
  })

  it("rolls over month and year boundaries", () => {
    expect(todayInIndia(new Date("2030-12-31T18:30:00Z"))).toBe("2031-01-01")
    expect(todayInIndia(new Date("2030-02-28T18:30:00Z"))).toBe("2030-03-01")
  })

  it("does not depend on the process timezone", () => {
    const original = process.env.TZ
    try {
      process.env.TZ = "America/Los_Angeles"
      expect(todayInIndia(new Date("2030-01-01T18:30:00Z"))).toBe("2030-01-02")
    } finally {
      if (original === undefined) delete process.env.TZ
      else process.env.TZ = original
    }
  })
})

describe("resolveStay max nights", () => {
  it("exports a 30-night limit", () => {
    expect(MAX_STAY_NIGHTS).toBe(30)
  })

  it("days: 30 is allowed, 31 is rejected", () => {
    expect(resolveStay({ checkIn: "2030-06-01", days: 30 })).toEqual({
      ok: true,
      checkOut: "2030-07-01",
      nights: 30,
    })
    expect(resolveStay({ checkIn: "2030-06-01", days: 31 })).toEqual({
      ok: false,
      error: "Stays are limited to 30 nights",
    })
  })

  it("checkOut: 30 nights is allowed, 31 is rejected", () => {
    expect(resolveStay({ checkIn: "2030-06-01", checkOut: "2030-07-01" })).toEqual({
      ok: true,
      checkOut: "2030-07-01",
      nights: 30,
    })
    expect(resolveStay({ checkIn: "2030-06-01", checkOut: "2030-07-02" })).toEqual({
      ok: false,
      error: "Stays are limited to 30 nights",
    })
  })

  it("days and checkOut that agree on 31 nights are rejected", () => {
    const result = resolveStay({ checkIn: "2030-06-01", checkOut: "2030-07-02", days: 31 })
    expect(result).toEqual({ ok: false, error: "Stays are limited to 30 nights" })
  })
})
