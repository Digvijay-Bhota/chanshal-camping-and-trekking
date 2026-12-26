export const MAX_STAY_NIGHTS = 30

const INDIA_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

// "Today" as YYYY-MM-DD in India (IST), regardless of the browser's timezone.
export function todayInIndia(now: Date = new Date()): string {
  const parts = INDIA_DATE.formatToParts(now)
  const get = (type: string) => parts.find(p => p.type === type)?.value
  return `${get("year")}-${get("month")}-${get("day")}`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// "2027-01-12" as "12 Jan 2027". Anything else is returned unchanged.
export function formatStayDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const month = match && MONTHS[Number(match[2]) - 1]
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : date
}

// Adds whole days to a YYYY-MM-DD string (UTC math, no timezone drift).
export function addDaysToDateString(date: string, days: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000
  return new Date(ms).toISOString().slice(0, 10)
}
