import { pool } from "../../db"
import { getPeakNightlyGuests } from "./occupancy"
import { expireStaleBookings } from "../bookings/booking.repository"

export type AvailabilityResult = {
  propertyId: number
  capacity: number
  bookedGuests: number
  availableCapacity: number
  available: boolean
  blocked: boolean
  blockReason: string | null
}

export async function checkPropertyAvailability(
  propertyId: number,
  checkIn: string,
  checkOut: string,
): Promise<AvailabilityResult | null> {
  // Free capacity held by abandoned bookings first. Best effort: a failure here must not
  // fail the availability check.
  await expireStaleBookings().catch((error) => {
    console.error("Failed to expire stale bookings before availability check:", error)
  })

  const result = await pool.query(
    `
      SELECT
        p.id AS property_id,
        p.capacity,
        (
          SELECT reason FROM property_availability_blocks pab
          WHERE pab.property_id = p.id
            AND pab.start_date < $2
            AND pab.end_date > $1
          ORDER BY pab.id ASC
          LIMIT 1
        ) AS block_reason,
        EXISTS (
          SELECT 1 FROM property_availability_blocks pab
          WHERE pab.property_id = p.id
            AND pab.start_date < $2
            AND pab.end_date > $1
        ) AS is_blocked
      FROM properties p
      WHERE p.id = $3
        AND p.is_active = TRUE
    `,
    [checkIn, checkOut, propertyId]
  )

  if (result.rows.length === 0) {
    return null
  }

  const row = result.rows[0]
  const capacity = Number(row.capacity)
  const isBlocked = Boolean(row.is_blocked)
  const blockReason = row.block_reason || null
  // Capacity is per night: bookedGuests is the busiest single night in the range.
  const peakGuests = await getPeakNightlyGuests(pool, propertyId, checkIn, checkOut)
  const bookedGuests = isBlocked ? 0 : peakGuests

  let availableCapacity = capacity - bookedGuests
  if (availableCapacity < 0) {
    availableCapacity = 0
  }

  if (isBlocked) {
    availableCapacity = 0
  }

  return {
    propertyId: Number(row.property_id),
    capacity,
    bookedGuests: peakGuests, // busiest night of the range; when blocked, availableCapacity is still forced to 0
    availableCapacity,
    available: !isBlocked && availableCapacity > 0,
    blocked: isBlocked,
    blockReason,
  }
}

export type AdminDailyAvailability = {
  date: string
  bookedGuests: number
  availableCapacity: number
  available: boolean
  blocked: boolean
  blockReason: string | null
}

export type AdminAvailabilityResult = {
  propertyId: number
  capacity: number
  startDate: string
  endDate: string
  days: AdminDailyAvailability[]
}

export async function getAdminPropertyAvailability(
  propertyId: number,
  startDate: string,
  endDate: string,
): Promise<AdminAvailabilityResult | null> {
  // Verify property exists (including inactive for admin)
  const propRes = await pool.query(
    `SELECT id, capacity FROM properties WHERE id = $1`,
    [propertyId]
  )

  if (propRes.rows.length === 0) {
    return null
  }

  const capacity = Number(propRes.rows[0].capacity)

  const result = await pool.query(
    `
      SELECT
        TO_CHAR(d.date, 'YYYY-MM-DD') AS date,
        -- Same rule as occupancy.ts: capacity_units when set, otherwise guests.
        COALESCE(SUM(COALESCE(b.capacity_units, b.guests)), 0) AS booked_guests,
        (
          SELECT reason FROM property_availability_blocks pab
          WHERE pab.property_id = $1
            AND pab.start_date <= d.date
            AND pab.end_date > d.date
          ORDER BY pab.id ASC
          LIMIT 1
        ) AS block_reason,
        EXISTS (
          SELECT 1 FROM property_availability_blocks pab
          WHERE pab.property_id = $1
            AND pab.start_date <= d.date
            AND pab.end_date > d.date
        ) AS is_blocked
      FROM generate_series($2::date, $3::date, '1 day'::interval) AS d(date)
      LEFT JOIN bookings b
        ON b.property_id = $1
        AND b.status != 'cancelled'
        AND b.check_in <= d.date
        AND b.check_out > d.date
      GROUP BY d.date
      ORDER BY d.date
    `,
    [propertyId, startDate, endDate]
  )

  const days: AdminDailyAvailability[] = result.rows.map(row => {
    const bookedGuests = Number(row.booked_guests)
    const isBlocked = Boolean(row.is_blocked)
    const blockReason = row.block_reason || null
    let availableCapacity = capacity - bookedGuests

    if (availableCapacity < 0) availableCapacity = 0
    if (isBlocked) availableCapacity = 0

    return {
      date: row.date,
      bookedGuests, // Preserve actual booked guests for admin visibility
      availableCapacity,
      available: !isBlocked && availableCapacity > 0,
      blocked: isBlocked,
      blockReason,
    }
  })

  return {
    propertyId,
    capacity,
    startDate,
    endDate,
    days,
  }
}

export type AvailabilityBlock = {
  id: number
  propertyId: number
  startDate: string
  endDate: string
  reason: string | null
  createdBy: number
  createdAt: Date
  updatedAt: Date
}

export async function getPropertyAvailabilityBlocks(propertyId: number): Promise<AvailabilityBlock[]> {
  const result = await pool.query(
    `SELECT
       id,
       property_id,
       TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
       TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
       reason,
       created_by,
       created_at,
       updated_at
     FROM property_availability_blocks
     WHERE property_id = $1
     ORDER BY start_date ASC`,
    [propertyId]
  )

  return result.rows.map(row => ({
    id: Number(row.id),
    propertyId: Number(row.property_id),
    startDate: row.start_date,
    endDate: row.end_date,
    reason: row.reason,
    createdBy: Number(row.created_by),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }))
}

export type CreateAvailabilityBlockResult =
  | { status: "success"; block: AvailabilityBlock }
  | { status: "property_not_found" }
  | { status: "active_bookings"; bookings: Array<{ id: number; checkIn: string; checkOut: string }> }

// Creates a block unless an active booking overlaps it. "Active" is any status other than
// 'cancelled', the same definition the capacity check uses. A block [start, end) and a
// booking [check_in, check_out) overlap when start < check_out AND end > check_in, the
// mirror of the test createBookingTransaction applies to blocks. The check and the INSERT
// run in one transaction that first takes the same property row lock as
// createBookingTransaction, so a booking and a block for the same dates cannot both succeed.
export async function createPropertyAvailabilityBlock(
  propertyId: number,
  startDate: string,
  endDate: string,
  reason: string | null,
  createdBy: number
): Promise<CreateAvailabilityBlockResult> {
  const client = await pool.connect()

  try {
    await client.query("BEGIN")

    const propRes = await client.query(
      `SELECT id FROM properties WHERE id = $1 FOR UPDATE`,
      [propertyId]
    )
    if (propRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "property_not_found" }
    }

    const conflictRes = await client.query(
      `SELECT
         id,
         TO_CHAR(check_in, 'YYYY-MM-DD') AS check_in,
         TO_CHAR(check_out, 'YYYY-MM-DD') AS check_out
       FROM bookings
       WHERE property_id = $1
         AND status != 'cancelled'
         AND check_in < $3
         AND check_out > $2
       ORDER BY check_in ASC, id ASC`,
      [propertyId, startDate, endDate]
    )
    if (conflictRes.rows.length > 0) {
      await client.query("ROLLBACK")
      return {
        status: "active_bookings",
        bookings: conflictRes.rows.map(row => ({
          id: Number(row.id),
          checkIn: row.check_in,
          checkOut: row.check_out,
        })),
      }
    }

    const result = await client.query(
      `INSERT INTO property_availability_blocks (property_id, start_date, end_date, reason, created_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING
         id,
         property_id,
         TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
         TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
         reason,
         created_by,
         created_at,
         updated_at`,
      [propertyId, startDate, endDate, reason, createdBy]
    )
    await client.query("COMMIT")

    const row = result.rows[0]
    return {
      status: "success",
      block: {
        id: Number(row.id),
        propertyId: Number(row.property_id),
        startDate: row.start_date,
        endDate: row.end_date,
        reason: row.reason,
        createdBy: Number(row.created_by),
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
      },
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function deletePropertyAvailabilityBlock(blockId: number, propertyId: number): Promise<boolean> {
  const result = await pool.query(
    `DELETE FROM property_availability_blocks WHERE id = $1 AND property_id = $2`,
    [blockId, propertyId]
  )
  return (result.rowCount ?? 0) > 0
}
