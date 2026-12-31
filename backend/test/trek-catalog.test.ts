// The backend's list of bookable treks must match the `onlineBooking` flags in the website's trek
// config: a trek missing here could not be booked, an extra one could be sold without a page.
import { readFileSync } from "fs"
import { join } from "path"
import { ONLINE_BOOKING_TREKS, isOnlineBookingTrek, trekName } from "../src/modules/treks/trek-catalog"

const config = readFileSync(join(__dirname, "../../frontend/src/config/treks.ts"), "utf8")

describe("bookable treks", () => {
  it("are exactly the treks with onlineBooking: true in the frontend config, with the same names", () => {
    const entries = config.slice(config.indexOf("export const TREKS")).split(/\n  \{\n/).slice(1)
    expect(entries).toHaveLength(7)
    const flagged = entries
      .filter((entry) => /^    onlineBooking: true,$/m.test(entry))
      .map((entry) => [/slug: "([^"]+)"/.exec(entry)![1], /name: "([^"]+)"/.exec(entry)![1]])
    expect(Object.fromEntries(flagged)).toEqual(ONLINE_BOOKING_TREKS)
  })

  it("leaves the two lake treks enquiry-only", () => {
    expect(Object.keys(ONLINE_BOOKING_TREKS)).toHaveLength(5)
    for (const slug of ["bharadsar-lake", "kanasar-lake", "toString", "", undefined]) {
      expect(isOnlineBookingTrek(slug)).toBe(false)
    }
    expect(trekName("rupin-pass")).toBe("Rupin Pass")
  })
})
