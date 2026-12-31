import { pool } from "../../db"
import { expireStaleBookingsBeforeCheck } from "../bookings/booking.repository"
import { nightsBetween, todayInIndia } from "../bookings/stay-dates"
import { isOnlineBookingTrek, trekName } from "./trek-catalog"

export type TrekBatchStatus = "open" | "closed"

export type TrekBatch = {
  id: number
  trekSlug: string
  /** YYYY-MM-DD */
  startDate: string
  /** Whole rupees per person for the whole trek. */
  pricePerPerson: number
  maxSeats: number
  status: TrekBatchStatus
}

export type PublicTrekBatch = Pick<TrekBatch, "id" | "startDate" | "pricePerPerson"> & { seatsLeft: number }

export type AdminTrekBatch = TrekBatch & {
  /** Seats of paid bookings (confirmed or completed). */
  seatsBooked: number
  /** Seats held by unpaid bookings that have not expired yet. */
  seatsHeld: number
  seatsLeft: number
}

export type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

export const TREK_PRICE_MAX = 1_000_000
export const TREK_SEATS_MAX = 1000

const BATCH_COLUMNS = `
  t.id, t.trek_slug, to_char(t.start_date, 'YYYY-MM-DD') AS start_date,
  t.price_per_person, t.max_seats, t.status
`

export function mapRowToTrekBatch(row: Record<string, unknown>): TrekBatch {
  return {
    id: Number(row.id),
    trekSlug: String(row.trek_slug),
    startDate: String(row.start_date),
    pricePerPerson: Number(row.price_per_person),
    maxSeats: Number(row.max_seats),
    status: row.status === "open" ? "open" : "closed",
  }
}

// Seats are never stored as a counter: they are the people on every booking of the batch that is
// not cancelled, so an expired, cancelled or refunded booking gives its seats back by itself.
export async function getTakenSeats(db: Queryable, batchId: number): Promise<number> {
  const res = await db.query(
    `SELECT COALESCE(SUM(guests), 0) AS seats FROM bookings WHERE trek_batch_id = $1 AND status != 'cancelled'`,
    [batchId],
  )
  return Number(res.rows[0]?.seats ?? 0)
}

/** Locks the batch row. Every booking and every admin edit of a batch goes through this lock. */
export async function lockTrekBatch(db: Queryable, batchId: number): Promise<TrekBatch | null> {
  const res = await db.query(`SELECT ${BATCH_COLUMNS} FROM trek_batches t WHERE t.id = $1 FOR UPDATE`, [batchId])
  return res.rows.length > 0 ? mapRowToTrekBatch(res.rows[0]) : null
}

/** Open batches of a trek from today (India) on, soonest first. A full batch has 0 seats left. */
export async function findUpcomingOpenBatches(trekSlug: string): Promise<PublicTrekBatch[]> {
  await expireStaleBookingsBeforeCheck()

  const res = await pool.query(
    `
      SELECT ${BATCH_COLUMNS},
        (SELECT COALESCE(SUM(b.guests), 0) FROM bookings b
         WHERE b.trek_batch_id = t.id AND b.status != 'cancelled') AS taken
      FROM trek_batches t
      WHERE t.trek_slug = $1
        AND t.status = 'open'
        AND t.start_date >= $2::date
      ORDER BY t.start_date, t.id
    `,
    [trekSlug, todayInIndia()],
  )
  return res.rows.map((row) => {
    const batch = mapRowToTrekBatch(row)
    return {
      id: batch.id,
      startDate: batch.startDate,
      pricePerPerson: batch.pricePerPerson,
      seatsLeft: Math.max(0, batch.maxSeats - Number(row.taken)),
    }
  })
}

const ADMIN_SELECT = `
  SELECT ${BATCH_COLUMNS},
    COALESCE(SUM(b.guests) FILTER (WHERE b.payment_status = 'paid'), 0) AS seats_booked,
    COALESCE(SUM(b.guests) FILTER (WHERE b.payment_status <> 'paid'), 0) AS seats_held
  FROM trek_batches t
  LEFT JOIN bookings b ON b.trek_batch_id = t.id AND b.status != 'cancelled'
`

function mapRowToAdminBatch(row: Record<string, unknown>): AdminTrekBatch {
  const batch = mapRowToTrekBatch(row)
  const seatsBooked = Number(row.seats_booked)
  const seatsHeld = Number(row.seats_held)
  return { ...batch, seatsBooked, seatsHeld, seatsLeft: Math.max(0, batch.maxSeats - seatsBooked - seatsHeld) }
}

/** Every batch, past and closed ones included, latest start date first. */
export async function findAllBatchesForAdmin(): Promise<AdminTrekBatch[]> {
  await expireStaleBookingsBeforeCheck()
  const res = await pool.query(`${ADMIN_SELECT} GROUP BY t.id ORDER BY t.start_date DESC, t.id DESC`)
  return res.rows.map(mapRowToAdminBatch)
}

async function findBatchForAdmin(db: Queryable, id: number): Promise<AdminTrekBatch> {
  const res = await db.query(`${ADMIN_SELECT} WHERE t.id = $1 GROUP BY t.id`, [id])
  return mapRowToAdminBatch(res.rows[0])
}

/** Which trek a batch is of, for the admin's booking details. */
export async function findTrekOfBatch(id: number): Promise<{ slug: string; name: string } | null> {
  const res = await pool.query<{ trek_slug: string }>(`SELECT trek_slug FROM trek_batches WHERE id = $1`, [id])
  const slug = res.rows[0]?.trek_slug
  return slug ? { slug, name: trekName(slug) } : null
}

export type TrekBatchInput = {
  trekSlug: string
  startDate: string
  pricePerPerson: number
  maxSeats: number
  status: TrekBatchStatus
}

export type ParsedBatchInput<T> = { ok: true; value: T } | { ok: false; error: string }

function isWholeNumber(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max
}

function isIsoDate(value: unknown): value is string {
  // Any real date is one night before a far-future one; this rejects 2030-02-31 and the like.
  return typeof value === "string" && nightsBetween(value, "9999-12-31") !== null
}

/** Checks the fields that are present. trekSlug can only be set when a batch is created. */
export function parseTrekBatchChanges(body: unknown): ParsedBatchInput<Partial<Omit<TrekBatchInput, "trekSlug">>> {
  const { startDate, pricePerPerson, maxSeats, status } = (body ?? {}) as Record<string, unknown>
  const value: Partial<Omit<TrekBatchInput, "trekSlug">> = {}

  if (startDate !== undefined) {
    if (!isIsoDate(startDate)) return { ok: false, error: "Start date must be a valid date (YYYY-MM-DD)" }
    value.startDate = startDate
  }
  if (pricePerPerson !== undefined) {
    if (!isWholeNumber(pricePerPerson, TREK_PRICE_MAX)) {
      return { ok: false, error: `Price per person must be whole rupees from 1 to ${TREK_PRICE_MAX}` }
    }
    value.pricePerPerson = pricePerPerson
  }
  if (maxSeats !== undefined) {
    if (!isWholeNumber(maxSeats, TREK_SEATS_MAX)) {
      return { ok: false, error: `Seats must be a whole number from 1 to ${TREK_SEATS_MAX}` }
    }
    value.maxSeats = maxSeats
  }
  if (status !== undefined) {
    if (status !== "open" && status !== "closed") return { ok: false, error: "Status must be 'open' or 'closed'" }
    value.status = status
  }
  return { ok: true, value }
}

export function parseNewTrekBatch(body: unknown): ParsedBatchInput<TrekBatchInput> {
  const { trekSlug } = (body ?? {}) as Record<string, unknown>
  if (!isOnlineBookingTrek(trekSlug)) return { ok: false, error: "This trek does not take online bookings" }

  const parsed = parseTrekBatchChanges(body)
  if (!parsed.ok) return parsed
  const { startDate, pricePerPerson, maxSeats, status = "open" } = parsed.value
  if (startDate === undefined || pricePerPerson === undefined || maxSeats === undefined) {
    return { ok: false, error: "Start date, price per person and seats are required" }
  }
  if (startDate < todayInIndia()) return { ok: false, error: "Start date cannot be in the past" }
  return { ok: true, value: { trekSlug, startDate, pricePerPerson, maxSeats, status } }
}

export async function createTrekBatch(input: TrekBatchInput): Promise<AdminTrekBatch> {
  const res = await pool.query(
    `
      INSERT INTO trek_batches (trek_slug, start_date, price_per_person, max_seats, status)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING id
    `,
    [input.trekSlug, input.startDate, input.pricePerPerson, input.maxSeats, input.status],
  )
  return findBatchForAdmin(pool, Number(res.rows[0].id))
}

export type UpdateTrekBatchResult =
  | { status: "success"; batch: AdminTrekBatch }
  | { status: "not_found" }
  | { status: "past_date" }
  | { status: "date_has_bookings" }
  | { status: "seats_below_taken"; taken: number }

// Runs under the batch row lock, so it cannot interleave with a booking: seats can never be cut
// below what is already taken, and the date cannot move under somebody's booking. A price change
// applies to new bookings only; existing ones keep their stored total.
export async function updateTrekBatch(
  id: number,
  changes: Partial<Omit<TrekBatchInput, "trekSlug">>,
): Promise<UpdateTrekBatchResult> {
  await expireStaleBookingsBeforeCheck()

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const fail = async (result: UpdateTrekBatchResult) => {
      await client.query("ROLLBACK")
      return result
    }

    const batch = await lockTrekBatch(client, id)
    if (!batch) return await fail({ status: "not_found" })

    const next = { ...batch, ...changes }
    const taken = await getTakenSeats(client, id)
    if (next.startDate !== batch.startDate) {
      if (taken > 0) return await fail({ status: "date_has_bookings" })
      if (next.startDate < todayInIndia()) return await fail({ status: "past_date" })
    }
    if (next.maxSeats < batch.maxSeats && next.maxSeats < taken) {
      return await fail({ status: "seats_below_taken", taken })
    }

    await client.query(
      `
        UPDATE trek_batches
        SET start_date = $2, price_per_person = $3, max_seats = $4, status = $5, updated_at = NOW()
        WHERE id = $1
      `,
      [id, next.startDate, next.pricePerPerson, next.maxSeats, next.status],
    )
    const updated = await findBatchForAdmin(client, id)
    await client.query("COMMIT")
    return { status: "success", batch: updated }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
