import { pool } from "../../db"
import {
  Booking,
  BookingRow,
  claimUserPhone,
  expireStaleBookingsBeforeCheck,
  mapRowToBooking,
} from "../bookings/booking.repository"
import { todayInIndia } from "../bookings/stay-dates"
import { getTakenSeats, lockTrekBatch, TrekBatch } from "./trek-batch.repository"
import { isOnlineBookingTrek } from "./trek-catalog"

export const MAX_PEOPLE_PER_TREK_BOOKING = 10

export type CreateTrekBookingInput = {
  userId: number
  batchId: number
  people: number
  phone: string
}

export type CreateTrekBookingResult =
  | { status: "success"; booking: Booking; batch: TrekBatch }
  | { status: "user_not_found" }
  | { status: "batch_not_found" }
  | { status: "batch_closed" }
  | { status: "batch_past" }
  | { status: "invalid_people" }
  | { status: "duplicate" }
  | { status: "not_enough_seats"; seatsLeft: number }

// Reserves seats in a batch as a pending, unpaid booking, exactly like a stay: paying confirms it
// (capturePaymentAndConfirmBooking) and expireStaleBookings cancels it, which frees the seats, if
// it stays unpaid. The batch row is locked FOR UPDATE before the seats are counted and until the
// booking is committed, so two guests can never both get the last seat. The price and the seats
// left are read under that same lock; nothing about them comes from the client.
export async function createTrekBookingTransaction(
  input: CreateTrekBookingInput,
): Promise<CreateTrekBookingResult> {
  if (!Number.isInteger(input.people) || input.people < 1 || input.people > MAX_PEOPLE_PER_TREK_BOOKING) {
    return { status: "invalid_people" }
  }

  // Free seats held by abandoned bookings first, outside the transaction below.
  await expireStaleBookingsBeforeCheck()

  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const fail = async (result: CreateTrekBookingResult) => {
      await client.query("ROLLBACK")
      return result
    }

    const userRes = await client.query(`SELECT phone FROM users WHERE id = $1`, [input.userId])
    if (userRes.rows.length === 0) return await fail({ status: "user_not_found" })

    const phone = input.phone.trim()
    if (phone && !userRes.rows[0].phone) await claimUserPhone(client, input.userId, phone)

    const batch = await lockTrekBatch(client, input.batchId)
    if (!batch || !isOnlineBookingTrek(batch.trekSlug)) return await fail({ status: "batch_not_found" })
    if (batch.status !== "open") return await fail({ status: "batch_closed" })
    if (batch.startDate < todayInIndia()) return await fail({ status: "batch_past" })

    // Double click / retry, same rule as stays. Under the lock, so the second of two identical
    // concurrent requests sees the first one's booking.
    const duplicateRes = await client.query(
      `
        SELECT 1
        FROM bookings
        WHERE user_id = $1
          AND trek_batch_id = $2
          AND guests = $3
          AND status != 'cancelled'
          AND created_at >= NOW() - INTERVAL '10 minutes'
        LIMIT 1
      `,
      [input.userId, batch.id, input.people],
    )
    if (duplicateRes.rows.length > 0) return await fail({ status: "duplicate" })

    const seatsLeft = Math.max(0, batch.maxSeats - (await getTakenSeats(client, batch.id)))
    if (input.people > seatsLeft) return await fail({ status: "not_enough_seats", seatsLeft })

    // check_out is the day after the start only to satisfy valid_booking_dates (migration 012).
    const insertRes = await client.query<BookingRow>(
      `
        INSERT INTO bookings (
          user_id, trek_batch_id, check_in, check_out, guests, total_amount,
          status, payment_status, contact_phone
        )
        VALUES ($1, $2, $3::date, $3::date + 1, $4, $5, 'pending', 'unpaid', $6)
        RETURNING *
      `,
      [input.userId, batch.id, batch.startDate, input.people, batch.pricePerPerson * input.people, phone || null],
    )

    await client.query("COMMIT")
    return { status: "success", booking: mapRowToBooking(insertRes.rows[0]), batch }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
