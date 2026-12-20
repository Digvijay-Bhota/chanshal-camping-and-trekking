// Pure unit tests for the guest cancellation window. No database or server involved.
import {
  CANCELLATION_POLICY,
  cancellationBlockedMessage,
  evaluateCancellation,
} from "../src/config/cancellation-policy"
import { todayInIndia } from "../src/modules/bookings/stay-dates"

// Check-in `n` days after a fixed "today" (2040-06-10, no peak night anywhere near).
function daysAfter(today: string, n: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
}

describe("policy numbers", () => {
  it("are 7 / 15 days, 24 Dec + 31 Dec peak, no extra ranges, the WhatsApp number", () => {
    expect(CANCELLATION_POLICY.standardCutoffDays).toBe(7)
    expect(CANCELLATION_POLICY.peakCutoffDays).toBe(15)
    expect([...CANCELLATION_POLICY.peakMonthDays]).toEqual(["12-24", "12-31"])
    expect(CANCELLATION_POLICY.extraPeakRanges).toHaveLength(0)
    expect(CANCELLATION_POLICY.whatsappNumber).toBe("917626998813")
  })
})

describe("evaluateCancellation: standard dates", () => {
  const today = "2040-06-10"

  it("exactly 7 days before check-in is allowed", () => {
    const checkIn = daysAfter(today, 7)
    expect(evaluateCancellation(checkIn, daysAfter(checkIn, 2), today)).toEqual({
      allowed: true,
      daysBefore: 7,
      isPeak: false,
      cutoffDays: 7,
    })
  })

  it("6 days before check-in is blocked", () => {
    const checkIn = daysAfter(today, 6)
    expect(evaluateCancellation(checkIn, daysAfter(checkIn, 2), today)).toEqual({
      allowed: false,
      daysBefore: 6,
      isPeak: false,
      cutoffDays: 7,
    })
  })

  it("far ahead is allowed; the check-in day itself and the past are blocked", () => {
    expect(evaluateCancellation("2040-09-01", "2040-09-03", today).allowed).toBe(true)
    const sameDay = evaluateCancellation(today, daysAfter(today, 1), today)
    expect(sameDay.allowed).toBe(false)
    expect(sameDay.daysBefore).toBe(0)
    const past = evaluateCancellation(daysAfter(today, -2), today, today)
    expect(past.allowed).toBe(false)
    expect(past.daysBefore).toBe(-2)
  })
})

describe("evaluateCancellation: peak dates", () => {
  it("peak stay: exactly 15 days is allowed, 14 is blocked", () => {
    const checkIn = "2040-12-24"
    const ok = evaluateCancellation(checkIn, "2040-12-26", daysAfter(checkIn, -15))
    expect(ok).toEqual({ allowed: true, daysBefore: 15, isPeak: true, cutoffDays: 15 })
    const blocked = evaluateCancellation(checkIn, "2040-12-26", daysAfter(checkIn, -14))
    expect(blocked).toEqual({ allowed: false, daysBefore: 14, isPeak: true, cutoffDays: 15 })
  })

  it("a stay spanning 31 Dec is peak even when check-in is days before it", () => {
    // 30 Dec -> 2 Jan includes the night of 31 Dec.
    const d = evaluateCancellation("2040-12-30", "2041-01-02", "2040-12-16") // 14 days out
    expect(d.isPeak).toBe(true)
    expect(d.cutoffDays).toBe(15)
    expect(d.allowed).toBe(false) // would be allowed at the standard 7-day cutoff
  })

  it("a stay that starts on 31 Dec is peak (night of the 31st)", () => {
    expect(evaluateCancellation("2040-12-31", "2041-01-02", "2040-06-01").isPeak).toBe(true)
  })

  it("a stay that starts on 24 Dec is peak; one that checks out on 24 Dec is not", () => {
    expect(evaluateCancellation("2040-12-24", "2040-12-25", "2040-06-01").isPeak).toBe(true)
    // Nights are 22 and 23 Dec only: the guest has left by the night of the 24th.
    expect(evaluateCancellation("2040-12-22", "2040-12-24", "2040-06-01").isPeak).toBe(false)
  })

  it("a stay that checks out on 31 Dec is not peak", () => {
    expect(evaluateCancellation("2040-12-28", "2040-12-31", "2040-06-01").isPeak).toBe(false)
  })

  it("a stay that checks in on 1 Jan is not peak", () => {
    expect(evaluateCancellation("2041-01-01", "2041-01-03", "2040-06-01").isPeak).toBe(false)
  })

  it("applies to every year, not one", () => {
    for (const year of [2027, 2031, 2040]) {
      expect(evaluateCancellation(`${year}-12-24`, `${year}-12-25`, `${year}-01-01`).isPeak).toBe(true)
    }
  })

  it("extra peak ranges mark their nights peak (inclusive of both ends)", () => {
    const original = CANCELLATION_POLICY.extraPeakRanges
    ;(CANCELLATION_POLICY as { extraPeakRanges: readonly { from: string; to: string }[] }).extraPeakRanges = [
      { from: "2040-03-05", to: "2040-03-07" },
    ]
    try {
      expect(evaluateCancellation("2040-03-04", "2040-03-05", "2040-01-01").isPeak).toBe(false)
      expect(evaluateCancellation("2040-03-04", "2040-03-06", "2040-01-01").isPeak).toBe(true) // night of 5th
      expect(evaluateCancellation("2040-03-07", "2040-03-08", "2040-01-01").isPeak).toBe(true) // night of 7th
      expect(evaluateCancellation("2040-03-08", "2040-03-09", "2040-01-01").isPeak).toBe(false)
    } finally {
      ;(CANCELLATION_POLICY as { extraPeakRanges: readonly { from: string; to: string }[] }).extraPeakRanges = original
    }
  })
})

describe("evaluateCancellation: India-time date edges", () => {
  // Check-in 2040-06-17. 18:30 UTC is midnight in India (IST = UTC+5:30).
  const checkIn = "2040-06-17"
  const checkOut = "2040-06-19"

  it("one second before India midnight it is still the earlier India day: 7 days, allowed", () => {
    const today = todayInIndia(new Date("2040-06-10T18:29:59Z"))
    expect(today).toBe("2040-06-10")
    expect(evaluateCancellation(checkIn, checkOut, today)).toMatchObject({ allowed: true, daysBefore: 7 })
  })

  it("at India midnight the next day starts: 6 days, blocked, even though UTC is still the 10th", () => {
    const today = todayInIndia(new Date("2040-06-10T18:30:00Z"))
    expect(today).toBe("2040-06-11")
    expect(evaluateCancellation(checkIn, checkOut, today)).toMatchObject({ allowed: false, daysBefore: 6 })
  })

  it("early morning in India (still the previous UTC day) counts as the India date", () => {
    // 2040-06-10 00:30 IST == 2040-06-09 19:00 UTC.
    const today = todayInIndia(new Date("2040-06-09T19:00:00Z"))
    expect(today).toBe("2040-06-10")
    expect(evaluateCancellation(checkIn, checkOut, today).daysBefore).toBe(7)
  })

  it("counts whole days across a month and year boundary", () => {
    expect(evaluateCancellation("2041-01-05", "2041-01-07", "2040-12-29").daysBefore).toBe(7)
  })
})

describe("cancellationBlockedMessage", () => {
  it("points the guest to WhatsApp and states the notice needed", () => {
    const std = cancellationBlockedMessage({ allowed: false, daysBefore: 3, isPeak: false, cutoffDays: 7 })
    expect(std).toContain("917626998813")
    expect(std).toContain("WhatsApp")
    expect(std).toContain("7 or more days")
    const peak = cancellationBlockedMessage({ allowed: false, daysBefore: 3, isPeak: true, cutoffDays: 15 })
    expect(peak).toContain("15 or more days")
  })
})
