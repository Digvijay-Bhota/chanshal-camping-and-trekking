import type { PoolClient } from "pg"
import { pool } from "../../db"
import { nightsBetween } from "./stay-dates"
import { getPeakNightlyGuests } from "../availability/occupancy"
import {
  calculateStayTotal,
  isPriceBasis,
  isPriceOptionBasis,
  isUnitLabel,
  quoteOptionStay,
} from "../properties/pricing"
import { trekName } from "../treks/trek-catalog"

export type Booking = {
  id: number
  userId: number
  /** The property of a stay; null for a trek booking. */
  propertyId: number | null
  checkIn: string
  checkOut: string
  guests: number
  totalAmount: number
  status: string
  paymentStatus: string
  /** Phone entered at booking time; null for bookings made before migration 008. */
  contactPhone: string | null
  /** Price option booked; null for properties without options and for older bookings. */
  priceOptionId: number | null
  /** Tents or rooms booked (per_unit options only). */
  quantity: number | null
  /** Capacity held per night; null means "guests" (see occupancy.ts). */
  capacityUnits: number | null
  /** The batch of a trek booking (checkIn is its start date); null for a stay. */
  trekBatchId: number | null
  createdAt?: Date
  updatedAt?: Date
}

export type CreateBookingInput = {
  userId: number
  propertyId: number
  checkIn: string | Date
  checkOut: string | Date
  guests?: number
  totalAmount: number
  status?: string
}

export type BookingRow = {
  id: number | string
  user_id: number | string
  property_id: number | string | null
  check_in: string | Date
  check_out: string | Date
  guests: number | string
  total_amount: number | string
  status: string
  payment_status: string
  contact_phone?: string | null
  price_option_id?: number | string | null
  quantity?: number | string | null
  capacity_units?: number | string | null
  trek_batch_id?: number | string | null
  created_at?: Date | string | null
  updated_at?: Date | string | null
}

function formatDate(val: string | Date): string {
  if (val instanceof Date) {
    const year = val.getFullYear()
    const month = String(val.getMonth() + 1).padStart(2, "0")
    const day = String(val.getDate()).padStart(2, "0")
    return `${year}-${month}-${day}`
  }
  if (typeof val === "string") {
    return val.split("T")[0]
  }
  return String(val)
}

function nullableNumber(value: number | string | null | undefined): number | null {
  return value === null || value === undefined ? null : Number(value)
}

export function mapRowToBooking(row: BookingRow): Booking {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    propertyId: nullableNumber(row.property_id),
    checkIn: formatDate(row.check_in),
    checkOut: formatDate(row.check_out),
    guests: Number(row.guests),
    totalAmount: Number(row.total_amount),
    status: row.status,
    paymentStatus: row.payment_status || "unpaid",
    contactPhone: row.contact_phone ?? null,
    priceOptionId: nullableNumber(row.price_option_id),
    quantity: nullableNumber(row.quantity),
    capacityUnits: nullableNumber(row.capacity_units),
    trekBatchId: nullableNumber(row.trek_batch_id),
    createdAt: row.created_at ? new Date(row.created_at) : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
  }
}

// A booking that is still pending and unpaid this long after it was created is abandoned:
// it is cancelled so the capacity it holds goes back to other guests.
export const UNPAID_BOOKING_EXPIRY_MINUTES = 30

// Cancels every stale, unpaid, pending booking and returns the ids it cancelled.
//
// One conditional UPDATE, no read-then-write: the state test and the change happen in the
// same statement, so it is safe to run concurrently and repeatedly. It races correctly with
// payment confirmation too: capturePaymentAndConfirmBooking locks the booking row first, so
// either the payment wins (payment_status becomes 'paid' and this UPDATE re-checks the row
// and skips it) or this wins (the payment then sees a cancelled booking and takes the
// existing auto-refund path). created_at is compared with the database clock (NOW()), the
// same clock that stamped it.
export async function expireStaleBookings(): Promise<number[]> {
  const result = await pool.query<{ id: number | string }>(
    `
      UPDATE bookings
      SET status = 'cancelled',
          updated_at = NOW()
      WHERE status = 'pending'
        AND payment_status = 'unpaid'
        AND created_at < NOW() - make_interval(mins => $1::int)
      RETURNING id
    `,
    [UNPAID_BOOKING_EXPIRY_MINUTES],
  )

  return result.rows.map((row) => Number(row.id))
}

// Used before availability checks and booking creation (Render may be asleep, so the timed
// sweep cannot be relied on). A failure here must not fail the request: at worst some
// stale booking still holds capacity until the next successful run.
export async function expireStaleBookingsBeforeCheck(): Promise<void> {
  try {
    await expireStaleBookings()
  } catch (error) {
    console.error("Failed to expire stale bookings before availability check:", error)
  }
}

export async function createBooking(
  data: CreateBookingInput,
): Promise<Booking> {
  const userId = data.userId
  const propertyId = data.propertyId
  const checkIn = data.checkIn
  const checkOut = data.checkOut
  const guests = data.guests ?? 1
  const totalAmount = data.totalAmount
  const status = data.status ?? "pending"

  const result = await pool.query<BookingRow>(
    `
      INSERT INTO bookings (
        user_id,
        property_id,
        check_in,
        check_out,
        guests,
        total_amount,
        status,
        payment_status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'unpaid')
      RETURNING
        id,
        user_id,
        property_id,
        check_in,
        check_out,
        guests,
        total_amount,
        status,
        payment_status,
        contact_phone,
        price_option_id,
        quantity,
        capacity_units,
        trek_batch_id,
        created_at,
        updated_at
    `,
    [userId, propertyId, checkIn, checkOut, guests, totalAmount, status],
  )

  return mapRowToBooking(result.rows[0])
}

export async function findAllBookings(): Promise<Booking[]> {
  const result = await pool.query<BookingRow>(`
    SELECT
      id,
      user_id,
      property_id,
      check_in,
      check_out,
      guests,
      total_amount,
      status,
      payment_status,
      contact_phone,
      price_option_id,
      quantity,
      capacity_units,
      trek_batch_id,
      created_at,
      updated_at
    FROM bookings
    ORDER BY id ASC
  `)

  return result.rows.map(mapRowToBooking)
}

export async function findBookingById(
  id: number,
): Promise<Booking | null> {
  const result = await pool.query<BookingRow>(
    `
      SELECT
        id,
        user_id,
        property_id,
        check_in,
        check_out,
        guests,
        total_amount,
        status,
        payment_status,
        contact_phone,
        price_option_id,
        quantity,
        capacity_units,
        trek_batch_id,
        created_at,
        updated_at
      FROM bookings
      WHERE id = $1
    `,
    [id],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToBooking(result.rows[0])
}

export async function deleteBooking(id: number): Promise<boolean> {
  const result = await pool.query(
    `
      DELETE FROM bookings
      WHERE id = $1
    `,
    [id],
  )

  return (result.rowCount ?? 0) > 0
}

/** A user's booking, with the label of the price option it was made with (null when none), the
 *  slug of the trek it is for (null for a stay) and, when money was taken for it, the gateway payment id and amount. */
export type UserBooking = Booking & {
  priceOptionLabel: string | null
  trekSlug: string | null
  providerPaymentId: string | null
  amountPaid: number | null
}

export async function findBookingsByUserId(
  userId: number,
): Promise<UserBooking[]> {
  const result = await pool.query<
    BookingRow & {
      price_option_label: string | null
      trek_slug: string | null
      provider_payment_id: string | null
      amount_paid: number | string | null
    }
  >(
    `
      SELECT
        b.id,
        b.user_id,
        b.property_id,
        b.check_in,
        b.check_out,
        b.guests,
        b.total_amount,
        b.status,
        b.payment_status,
        b.contact_phone,
        b.price_option_id,
        b.quantity,
        b.capacity_units,
        b.trek_batch_id,
        b.created_at,
        b.updated_at,
        o.label AS price_option_label,
        t.trek_slug,
        p.provider_payment_id,
        p.amount AS amount_paid
      FROM bookings b
      LEFT JOIN property_price_options o ON o.id = b.price_option_id
      LEFT JOIN trek_batches t ON t.id = b.trek_batch_id
      LEFT JOIN LATERAL (
        SELECT provider_payment_id, amount
        FROM payments
        WHERE booking_id = b.id
          AND status IN ('captured', 'refund_pending', 'refund_failed', 'refunded')
        ORDER BY id DESC
        LIMIT 1
      ) p ON TRUE
      WHERE b.user_id = $1
      ORDER BY b.id ASC
    `,
    [userId],
  )

  return result.rows.map((row) => ({
    ...mapRowToBooking(row),
    priceOptionLabel: row.price_option_label ?? null,
    trekSlug: row.trek_slug ?? null,
    providerPaymentId: row.provider_payment_id ?? null,
    amountPaid: row.amount_paid === null ? null : Number(row.amount_paid),
  }))
}

export async function cancelBookingForUser(
  id: number,
  userId: number,
): Promise<boolean> {
  const result = await pool.query(
    `
      UPDATE bookings
      SET status = 'cancelled',
          updated_at = NOW()
      WHERE id = $1
        AND user_id = $2
        AND status != 'cancelled'
    `,
    [id, userId],
  )

  return (result.rowCount ?? 0) > 0
}

export async function cancelBookingById(id: number): Promise<boolean> {
  const result = await pool.query(
    `
      UPDATE bookings
      SET status = 'cancelled',
          updated_at = NOW()
      WHERE id = $1
        AND status != 'cancelled'
    `,
    [id],
  )
  return (result.rowCount ?? 0) > 0
}

export async function deleteBookingForUser(
  id: number,
  userId: number,
): Promise<boolean> {
  const result = await pool.query(
    `
      DELETE FROM bookings
      WHERE id = $1 AND user_id = $2
    `,
    [id, userId],
  )

  return (result.rowCount ?? 0) > 0
}

export async function findOverlappingBooking(
  propertyId: number,
  checkIn: string,
  checkOut: string,
): Promise<Booking | null> {
  await expireStaleBookingsBeforeCheck()

  const result = await pool.query<BookingRow>(
    `
      SELECT
        id,
        user_id,
        property_id,
        check_in,
        check_out,
        guests,
        total_amount,
        status,
        payment_status,
        contact_phone,
        price_option_id,
        quantity,
        capacity_units,
        trek_batch_id,
        created_at,
        updated_at
      FROM bookings
      WHERE property_id = $1
        AND status != 'cancelled'
        AND check_in < $3
        AND check_out > $2
      LIMIT 1
    `,
    [propertyId, checkIn, checkOut],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToBooking(result.rows[0])
}

// Remembers the phone entered at booking time on the user, only when it is safe: the user has
// none and no other account uses it. users.phone is UNIQUE, so another account's number (or a
// concurrent claim of the same number) must never fail the booking; the number the customer
// entered is always kept on the booking itself (contact_phone). Runs inside the caller's
// transaction.
export async function claimUserPhone(client: PoolClient, userId: number, phone: string): Promise<void> {
  await client.query("SAVEPOINT claim_user_phone")
  try {
    await client.query(
      `
        UPDATE users
        SET phone = $2, updated_at = NOW()
        WHERE id = $1
          AND phone IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM users other WHERE other.phone = $2 AND other.id <> $1
          )
      `,
      [userId, phone],
    )
    await client.query("RELEASE SAVEPOINT claim_user_phone")
  } catch (err) {
    if ((err as { code?: string }).code !== "23505") {
      throw err
    }
    // Lost a race for the number: keep the booking, leave users.phone unset.
    await client.query("ROLLBACK TO SAVEPOINT claim_user_phone")
  }
}

export type CreateBookingTransactionInput = {
  userId: number
  propertyId: number
  phone: string
  checkIn: string
  checkOut: string
  guests: number
  /** Required when the property has an active price option; refused for an option that is not one of them. */
  priceOptionId?: number | null
  /** Tents or rooms, for a per_unit option. */
  quantity?: number | null
}

export type CreateBookingTransactionResult =
  | { status: "success"; booking: Booking }
  | { status: "price_option_required" }
  | { status: "price_option_unavailable" }
  | { status: "price_option_rejected"; error: string }
  | { status: "user_not_found" }
  | { status: "camp_not_found" }
  | { status: "overlap" }
  | { status: "duplicate" }
  | { status: "capacity_unavailable" }
  | { status: "availability_blocked" }

export async function createBookingTransaction(
  input: CreateBookingTransactionInput,
): Promise<CreateBookingTransactionResult> {
  const nights = nightsBetween(input.checkIn, input.checkOut)
  if (nights === null) {
    throw new Error("checkOut must be a valid date after checkIn")
  }

  // Free capacity held by abandoned bookings first, outside the transaction below.
  await expireStaleBookingsBeforeCheck()

  const client = await pool.connect()

  try {
    await client.query("BEGIN")

    // 1. Check user exists
    const userRes = await client.query(
      `
        SELECT id, phone
        FROM users
        WHERE id = $1
      `,
      [input.userId],
    )
    if (userRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "user_not_found" }
    }
    const userRow = userRes.rows[0]

    // 2. Remember the phone on the user when that is safe.
    const trimmedPhone = input.phone.trim()
    if (trimmedPhone && !userRow.phone) {
      await claimUserPhone(client, input.userId, trimmedPhone)
    }

    // 3. Check property exists & lock property row to serialize concurrent booking attempts for this camp
    const propRes = await client.query(
      `
        SELECT id, price_per_night, price_basis, capacity
        FROM properties
        WHERE id = $1
        FOR UPDATE
      `,
      [input.propertyId],
    )
    if (propRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "camp_not_found" }
    }
    const pricePerNight = Number(propRes.rows[0].price_per_night)
    const capacity = Number(propRes.rows[0].capacity)
    const priceBasis = isPriceBasis(propRes.rows[0].price_basis)
      ? propRes.rows[0].price_basis
      : "per_person"

    // 3.0 Price. The server alone decides it (any total sent by the client is ignored).
    // A property with at least one active price option is priced by the option the booking
    // names; a property with none keeps its single price (and price_option_id, quantity and
    // capacity_units stay NULL, so the booking is stored exactly as before).
    const requestedOptionId = input.priceOptionId ?? null
    const activeOptionsRes = await client.query(
      `SELECT 1 FROM property_price_options WHERE property_id = $1 AND is_active = TRUE LIMIT 1`,
      [input.propertyId],
    )
    const usesOptions = activeOptionsRes.rows.length > 0

    let totalAmount: number
    let priceOptionId: number | null = null
    let quantity: number | null = null
    let capacityUnits: number | null = null

    if (usesOptions || requestedOptionId !== null) {
      if (requestedOptionId === null) {
        await client.query("ROLLBACK")
        return { status: "price_option_required" }
      }
      // FOR SHARE: an admin edit of this option waits until the booking is committed.
      const optionRes = await client.query(
        `
          SELECT id, basis, unit_label, price, max_guests_per_unit
          FROM property_price_options
          WHERE id = $1
            AND property_id = $2
            AND is_active = TRUE
          FOR SHARE
        `,
        [requestedOptionId, input.propertyId],
      )
      const optionRow = optionRes.rows[0]
      if (!optionRow || !isPriceOptionBasis(optionRow.basis)) {
        await client.query("ROLLBACK")
        return { status: "price_option_unavailable" }
      }
      const quote = quoteOptionStay(
        {
          basis: optionRow.basis,
          price: Number(optionRow.price),
          unitLabel: isUnitLabel(optionRow.unit_label) ? optionRow.unit_label : null,
          maxGuestsPerUnit:
            optionRow.max_guests_per_unit === null ? null : Number(optionRow.max_guests_per_unit),
        },
        input.guests,
        input.quantity,
        nights,
      )
      if (!quote.ok) {
        await client.query("ROLLBACK")
        return { status: "price_option_rejected", error: quote.error }
      }
      totalAmount = quote.totalAmount
      priceOptionId = Number(optionRow.id)
      quantity = quote.quantity
      capacityUnits = quote.capacityUnits
    } else {
      totalAmount = calculateStayTotal(priceBasis, pricePerNight, input.guests, nights)
    }
    // What this booking holds on each night (same rule as occupancy.ts).
    const heldCapacity = capacityUnits ?? input.guests

    // 3.1 Duplicate submission check (double click / retry). It runs under the property
    // row lock taken above, so two identical concurrent requests are serialised: the
    // second one sees the first one's committed booking and is rejected.
    const duplicateRes = await client.query(
      `
        SELECT 1
        FROM bookings
        WHERE user_id = $1
          AND property_id = $2
          AND check_in = $3
          AND check_out = $4
          AND guests = $5
          AND total_amount = $6
          AND price_option_id IS NOT DISTINCT FROM $7
          AND quantity IS NOT DISTINCT FROM $8
          AND status != 'cancelled'
          AND created_at >= NOW() - INTERVAL '10 minutes'
        LIMIT 1
      `,
      [
        input.userId,
        input.propertyId,
        input.checkIn,
        input.checkOut,
        input.guests,
        totalAmount,
        priceOptionId,
        quantity,
      ],
    )
    if (duplicateRes.rows.length > 0) {
      await client.query("ROLLBACK")
      return { status: "duplicate" }
    }

    // 3.5 Check Availability Blocks (Blackouts)
    const blockRes = await client.query(
      `
        SELECT 1
        FROM property_availability_blocks
        WHERE property_id = $1
          AND start_date < $3
          AND end_date > $2
        LIMIT 1
      `,
      [input.propertyId, input.checkIn, input.checkOut]
    )
    if (blockRes.rows.length > 0) {
      await client.query("ROLLBACK")
      return { status: "availability_blocked" }
    }

    // 4. Capacity check, per night: the busiest night of the stay must still have room
    // (the property row is locked above, so this cannot race with another booking).
    const bookedCapacity = await getPeakNightlyGuests(
      client,
      input.propertyId,
      input.checkIn,
      input.checkOut,
    )
    const availableCapacity = capacity - bookedCapacity
    if (heldCapacity > availableCapacity) {
      await client.query("ROLLBACK")
      return { status: "capacity_unavailable" }
    }

    // 5. Booking INSERT
    const insertRes = await client.query<BookingRow>(
      `
        INSERT INTO bookings (
          user_id,
          property_id,
          check_in,
          check_out,
          guests,
          total_amount,
          status,
          payment_status,
          contact_phone,
          price_option_id,
          quantity,
          capacity_units
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'unpaid', $8, $9, $10, $11)
        RETURNING
          id,
          user_id,
          property_id,
          check_in,
          check_out,
          guests,
          total_amount,
          status,
          payment_status,
          contact_phone,
          price_option_id,
          quantity,
          capacity_units,
          trek_batch_id,
          created_at,
          updated_at
      `,
      [
        input.userId,
        input.propertyId,
        input.checkIn,
        input.checkOut,
        input.guests,
        totalAmount,
        "pending",
        trimmedPhone || null,
        priceOptionId,
        quantity,
        capacityUnits,
      ],
    )

    await client.query("COMMIT")
    return {
      status: "success",
      booking: mapRowToBooking(insertRes.rows[0]),
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export type AdminBooking = {
  id: number
  userId: number
  /** Null for a trek booking. */
  propertyId: number | null
  checkIn: string
  checkOut: string
  guests: number
  totalAmount: number
  status: string
  paymentStatus: string
  /** Tents or rooms booked (per_unit options); null otherwise. */
  quantity: number | null
  /** Label of the price option booked; null when the booking has none. */
  priceOptionLabel: string | null
  /** Set for a trek booking; `camp` then carries the trek's name. */
  trek: { slug: string; name: string; batchId: number } | null
  createdAt?: Date
  updatedAt?: Date
  user: {
    id: number
    name: string
    email: string | null
    phone: string | null
  }
  camp: {
    id: number | null
    name: string
    location: string
    price: number
    rating: number
    image: string | null
  }
}

export type AdminBookingRow = {
  id: number | string
  user_id: number | string
  property_id: number | string | null
  check_in: string | Date
  check_out: string | Date
  guests: number | string
  total_amount: number | string
  status: string
  payment_status: string
  quantity?: number | string | null
  price_option_label?: string | null
  created_at?: Date | string | null
  updated_at?: Date | string | null
  user_name: string
  user_email?: string | null
  user_phone?: string | null
  trek_batch_id?: number | string | null
  trek_slug?: string | null
  trek_price?: number | string | null
  property_name: string | null
  property_location: string | null
  property_price: number | string | null
  property_rating: number | string | null
  property_image?: string | null
}

function mapRowToAdminBooking(row: AdminBookingRow): AdminBooking {
  const trek = row.trek_slug
    ? { slug: row.trek_slug, name: trekName(row.trek_slug), batchId: Number(row.trek_batch_id) }
    : null
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    propertyId: nullableNumber(row.property_id),
    checkIn: formatDate(row.check_in),
    checkOut: formatDate(row.check_out),
    guests: Number(row.guests),
    totalAmount: Number(row.total_amount),
    status: row.status,
    paymentStatus: row.payment_status || "unpaid",
    quantity: nullableNumber(row.quantity),
    priceOptionLabel: row.price_option_label ?? null,
    trek,
    createdAt: row.created_at ? new Date(row.created_at) : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
    user: {
      id: Number(row.user_id),
      name: row.user_name,
      email: row.user_email ?? null,
      phone: row.user_phone ?? null,
    },
    camp: {
      id: nullableNumber(row.property_id),
      name: trek?.name ?? row.property_name ?? "",
      location: row.property_location ?? "",
      price: Number(row.property_price ?? row.trek_price),
      rating: Number(row.property_rating ?? 0),
      image: row.property_image ?? null,
    },
  }
}

export type BookingFilters = {
  status?: string
  paymentStatus?: string
  propertyId?: number
  startDate?: string
  endDate?: string
}

export async function findAllBookingsWithDetails(filters?: BookingFilters): Promise<AdminBooking[]> {
  const conditions: string[] = []
  const values: any[] = []
  let paramIdx = 1

  if (filters?.status) {
    conditions.push(`b.status = $${paramIdx++}`)
    values.push(filters.status)
  }
  if (filters?.paymentStatus) {
    conditions.push(`b.payment_status = $${paramIdx++}`)
    values.push(filters.paymentStatus)
  }
  if (filters?.propertyId) {
    conditions.push(`b.property_id = $${paramIdx++}`)
    values.push(filters.propertyId)
  }
  if (filters?.startDate) {
    conditions.push(`b.check_in >= $${paramIdx++}`)
    values.push(filters.startDate)
  }
  if (filters?.endDate) {
    conditions.push(`b.check_out <= $${paramIdx++}`)
    values.push(filters.endDate)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""

  const result = await pool.query<AdminBookingRow>(`
    SELECT
      b.id,
      b.user_id,
      b.property_id,
      b.check_in,
      b.check_out,
      b.guests,
      b.total_amount,
      b.status,
      b.payment_status,
      b.quantity,
      o.label AS price_option_label,
      b.created_at,
      b.updated_at,
      u.name AS user_name,
      u.email AS user_email,
      COALESCE(b.contact_phone, u.phone) AS user_phone,
      b.trek_batch_id,
      t.trek_slug,
      t.price_per_person AS trek_price,
      p.name AS property_name,
      p.location AS property_location,
      p.price_per_night AS property_price,
      p.rating AS property_rating,
      p.image_url AS property_image
    FROM bookings b
    JOIN users u ON b.user_id = u.id
    LEFT JOIN properties p ON b.property_id = p.id
    LEFT JOIN trek_batches t ON t.id = b.trek_batch_id
    LEFT JOIN property_price_options o ON o.id = b.price_option_id
    ${whereClause}
    ORDER BY b.id DESC
  `, values)

  return result.rows.map(mapRowToAdminBooking)
}

export async function updateBookingStatus(
  id: number,
  currentStatus: string,
  newStatus: string,
): Promise<Booking | null> {
  if (currentStatus === "pending" && newStatus === "confirmed") {
    throw new Error("Invalid transition: pending to confirmed is allowed only through the payment confirmation flow")
  }
  if (currentStatus === "confirmed" && newStatus === "cancelled") {
    throw new Error("Invalid transition: confirmed to cancelled allowed only through the existing cancellation/refund workflow")
  }
  if (currentStatus === "cancelled") {
    throw new Error("Invalid transition: booking is already cancelled")
  }
  if (currentStatus === "completed" && newStatus !== "completed") {
    throw new Error("Invalid transition: booking is already completed")
  }

  const result = await pool.query<BookingRow>(
    `
      UPDATE bookings
      SET status = $3,
          updated_at = NOW()
      WHERE id = $1
        AND status = $2
      RETURNING
        id,
        user_id,
        property_id,
        check_in,
        check_out,
        guests,
        total_amount,
        status,
        payment_status,
        contact_phone,
        price_option_id,
        quantity,
        capacity_units,
        trek_batch_id,
        created_at,
        updated_at
    `,
    [id, currentStatus, newStatus],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToBooking(result.rows[0])
}

