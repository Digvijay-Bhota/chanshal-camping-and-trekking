import { pool } from "../../db"
import { todayInIndia } from "../bookings/stay-dates"

export type Payment = {
  id: number
  bookingId: number
  userId: number
  provider: string
  providerPaymentId: string | null
  providerOrderId: string | null
  providerSignature: string | null
  amount: number
  currency: string
  status: string
  paymentMethod: string | null
  errorMessage: string | null
  createdAt?: Date
  updatedAt?: Date
}

export type PaymentRow = {
  id: number | string
  booking_id: number | string
  user_id: number | string
  provider: string
  provider_payment_id: string | null
  provider_order_id: string | null
  provider_signature: string | null
  amount: number | string
  currency: string
  status: string
  payment_method: string | null
  error_message: string | null
  created_at?: Date | string | null
  updated_at?: Date | string | null
}

function mapRowToPayment(row: PaymentRow): Payment {
  return {
    id: Number(row.id),
    bookingId: Number(row.booking_id),
    userId: Number(row.user_id),
    provider: row.provider,
    providerPaymentId: row.provider_payment_id ?? null,
    providerOrderId: row.provider_order_id ?? null,
    providerSignature: row.provider_signature ?? null,
    amount: Number(row.amount),
    currency: row.currency,
    status: row.status,
    paymentMethod: row.payment_method ?? null,
    errorMessage: row.error_message ?? null,
    createdAt: row.created_at ? new Date(row.created_at) : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
  }
}

// A real Razorpay payment id always starts with "pay_". Anything else in
// payments.provider_payment_id (NULL, or a placeholder written by an older version) cannot be
// used at the gateway. Keep in sync with the LIKE guards in the SQL below.
export function isRealProviderPaymentId(id: unknown): id is string {
  return typeof id === "string" && id.startsWith("pay_")
}

// Stores the gateway payment id on a payment that has none, or only a placeholder. The guard is
// inside the UPDATE, so this is idempotent and can never overwrite a real "pay_" id, even when
// called concurrently. Returns whether this call stored it, and the id that is stored now.
export async function storeMissingProviderPaymentId(
  paymentId: number,
  providerPaymentId: string,
): Promise<{ stored: boolean; providerPaymentId: string | null }> {
  if (!isRealProviderPaymentId(providerPaymentId)) {
    throw new Error("Refusing to store an invalid provider payment id")
  }
  const updated = await pool.query(
    `
      UPDATE payments
      SET provider_payment_id = $2,
          updated_at = NOW()
      WHERE id = $1
        AND (provider_payment_id IS NULL OR provider_payment_id NOT LIKE 'pay\\_%')
    `,
    [paymentId, providerPaymentId],
  )
  if (updated.rowCount) {
    return { stored: true, providerPaymentId }
  }
  const current = await pool.query<{ provider_payment_id: string | null }>(
    `SELECT provider_payment_id FROM payments WHERE id = $1`,
    [paymentId],
  )
  return { stored: false, providerPaymentId: current.rows[0]?.provider_payment_id ?? null }
}

export type CreatePaymentInput = {
  bookingId: number
  userId: number
  provider: string
  providerOrderId?: string | null
  providerPaymentId?: string | null
  providerSignature?: string | null
  amount: number
  currency?: string
  status?: string
  paymentMethod?: string | null
  errorMessage?: string | null
}

export async function createPaymentRecord(
  input: CreatePaymentInput,
): Promise<Payment> {
  const bookingId = input.bookingId
  const userId = input.userId
  const provider = input.provider
  const providerOrderId = input.providerOrderId ?? null
  const providerPaymentId = input.providerPaymentId ?? null
  const providerSignature = input.providerSignature ?? null
  const amount = input.amount
  const currency = input.currency ?? "INR"
  const status = input.status ?? "created"
  const paymentMethod = input.paymentMethod ?? null
  const errorMessage = input.errorMessage ?? null

  const result = await pool.query<PaymentRow>(
    `
      INSERT INTO payments (
        booking_id,
        user_id,
        provider,
        provider_order_id,
        provider_payment_id,
        provider_signature,
        amount,
        currency,
        status,
        payment_method,
        error_message
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      RETURNING
        id,
        booking_id,
        user_id,
        provider,
        provider_payment_id,
        provider_order_id,
        provider_signature,
        amount,
        currency,
        status,
        payment_method,
        error_message,
        created_at,
        updated_at
    `,
    [
      bookingId,
      userId,
      provider,
      providerOrderId,
      providerPaymentId,
      providerSignature,
      amount,
      currency,
      status,
      paymentMethod,
      errorMessage,
    ],
  )

  return mapRowToPayment(result.rows[0])
}

export async function findPaymentByOrderId(
  orderId: string,
): Promise<Payment | null> {
  const result = await pool.query<PaymentRow>(
    `
      SELECT
        id,
        booking_id,
        user_id,
        provider,
        provider_payment_id,
        provider_order_id,
        provider_signature,
        amount,
        currency,
        status,
        payment_method,
        error_message,
        created_at,
        updated_at
      FROM payments
      WHERE provider_order_id = $1
    `,
    [orderId],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToPayment(result.rows[0])
}

export type UpdatePaymentInput = {
  status?: string
  providerPaymentId?: string | null
  providerSignature?: string | null
  paymentMethod?: string | null
  errorMessage?: string | null
}

export async function updatePaymentRecord(
  id: number,
  input: UpdatePaymentInput,
): Promise<Payment | null> {
  const updates: string[] = []
  const values: (string | number | null)[] = []
  let paramIndex = 1

  if (input.status !== undefined) {
    updates.push(`status = $${paramIndex++}`)
    values.push(input.status)
  }

  if (input.providerPaymentId !== undefined) {
    updates.push(`provider_payment_id = $${paramIndex++}`)
    values.push(input.providerPaymentId)
  }

  if (input.providerSignature !== undefined) {
    updates.push(`provider_signature = $${paramIndex++}`)
    values.push(input.providerSignature)
  }

  if (input.paymentMethod !== undefined) {
    updates.push(`payment_method = $${paramIndex++}`)
    values.push(input.paymentMethod)
  }

  if (input.errorMessage !== undefined) {
    updates.push(`error_message = $${paramIndex++}`)
    values.push(input.errorMessage)
  }

  if (updates.length === 0) {
    const res = await pool.query<PaymentRow>(
      `
        SELECT
          id,
          booking_id,
          user_id,
          provider,
          provider_payment_id,
          provider_order_id,
          provider_signature,
          amount,
          currency,
          status,
          payment_method,
          error_message,
          created_at,
          updated_at
        FROM payments
        WHERE id = $1
      `,
      [id],
    )
    return res.rows.length > 0 ? mapRowToPayment(res.rows[0]) : null
  }

  updates.push(`updated_at = NOW()`)
  values.push(id)
  const idParamIndex = paramIndex

  const query = `
    UPDATE payments
    SET ${updates.join(", ")}
    WHERE id = $${idParamIndex}
    RETURNING
      id,
      booking_id,
      user_id,
      provider,
      provider_payment_id,
      provider_order_id,
      provider_signature,
      amount,
      currency,
      status,
      payment_method,
      error_message,
      created_at,
      updated_at
  `

  const result = await pool.query<PaymentRow>(query, values)

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToPayment(result.rows[0])
}

// Thrown by capturePaymentAndConfirmBooking when the booking can no longer be confirmed
// because it was cancelled (or its payment was already refunded). The message is the same
// as before; the class lets callers tell this case apart from a genuine failure.
export class BookingNotConfirmableError extends Error {
  constructor(bookingStatus: string, bookingPaymentStatus: string) {
    super(`Invalid transition: booking is already ${bookingStatus} / ${bookingPaymentStatus}`)
    this.name = "BookingNotConfirmableError"
  }
}

export async function capturePaymentAndConfirmBooking(
  paymentId: number,
  bookingId: number,
  providerPaymentId: string,
  providerSignature: string,
): Promise<{ payment: Payment; bookingPaymentStatus: string; bookingStatus: string }> {
  if (!isRealProviderPaymentId(providerPaymentId)) {
    throw new Error("Refusing to capture a payment without a real provider payment id")
  }

  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const bookingCheck = await client.query(`SELECT status, payment_status FROM bookings WHERE id = $1 FOR UPDATE`, [bookingId])
    if (bookingCheck.rows.length === 0) {
      throw new Error("Booking not found")
    }

    const { status: bStatus, payment_status: pStatus } = bookingCheck.rows[0]
    if (bStatus === "cancelled" || pStatus === "refunded") {
      throw new BookingNotConfirmableError(bStatus, pStatus)
    }

    const paymentRes = await client.query<PaymentRow>(
      `
        UPDATE payments
        SET status = 'captured',
            provider_payment_id = CASE
              WHEN provider_payment_id LIKE 'pay\\_%' THEN provider_payment_id
              ELSE $2
            END,
            provider_signature = $3,
            updated_at = NOW()
        WHERE id = $1
        RETURNING
          id,
          booking_id,
          user_id,
          provider,
          provider_payment_id,
          provider_order_id,
          provider_signature,
          amount,
          currency,
          status,
          payment_method,
          error_message,
          created_at,
          updated_at
      `,
      [paymentId, providerPaymentId, providerSignature],
    )

    await client.query(
      `
        UPDATE bookings
        SET payment_status = 'paid',
            status = 'confirmed',
            updated_at = NOW()
        WHERE id = $1
      `,
      [bookingId],
    )

    await client.query("COMMIT")

    return {
      payment: mapRowToPayment(paymentRes.rows[0]),
      bookingPaymentStatus: "paid",
      bookingStatus: "confirmed",
    }
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}

// Atomically marks a payment failed. The settled-state guard lives in the UPDATE itself (no
// read-then-write race): a payment that is captured or in any refund state is never touched.
// Returns null when no row was updated (unknown id, or payment already settled).
export async function markPaymentFailed(
  paymentId: number,
  errorMessage: string | null,
): Promise<Payment | null> {
  const result = await pool.query<PaymentRow>(
    `
      UPDATE payments
      SET status = 'failed',
          error_message = $2,
          updated_at = NOW()
      WHERE id = $1
        AND status NOT IN ('captured', 'refunded', 'refund_pending', 'refund_failed')
      RETURNING
        id,
        booking_id,
        user_id,
        provider,
        provider_payment_id,
        provider_order_id,
        provider_signature,
        amount,
        currency,
        status,
        payment_method,
        error_message,
        created_at,
        updated_at
    `,
    [paymentId, errorMessage],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToPayment(result.rows[0])
}

export type PrepareRefundResult =
  | {
      status: "ready"
      payment: Payment
      bookingId: number
    }
  | { status: "not_found" }
  | { status: "unauthorized" }
  | { status: "not_paid" }
  | { status: "already_refunded" }
  | { status: "missing_payment_id" }

export async function prepareRefundTransaction(
  bookingId: number,
  userId?: number,
): Promise<PrepareRefundResult> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    // 1. Lock booking row
    const bookingRes = await client.query<{
      id: number
      user_id: number
      status: string
      payment_status: string
    }>(
      `
        SELECT id, user_id, status, payment_status
        FROM bookings
        WHERE id = $1
        FOR UPDATE
      `,
      [bookingId],
    )

    if (bookingRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "not_found" }
    }

    const bookingRow = bookingRes.rows[0]

    if (userId !== undefined && Number(bookingRow.user_id) !== userId) {
      await client.query("ROLLBACK")
      return { status: "unauthorized" }
    }

    if (bookingRow.payment_status !== "paid") {
      await client.query("ROLLBACK")
      return { status: "not_paid" }
    }

    // 2. Lock payment row
    const paymentRes = await client.query<PaymentRow>(
      `
        SELECT
          id,
          booking_id,
          user_id,
          provider,
          provider_payment_id,
          provider_order_id,
          provider_signature,
          amount,
          currency,
          status,
          payment_method,
          error_message,
          created_at,
          updated_at
        FROM payments
        WHERE booking_id = $1
        ORDER BY id DESC
        LIMIT 1
        FOR UPDATE
      `,
      [bookingId],
    )

    if (paymentRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "not_found" }
    }

    const paymentRow = paymentRes.rows[0]
    const payment = mapRowToPayment(paymentRow)

    if (
      payment.status === "refunded" ||
      payment.status === "refund_pending"
    ) {
      await client.query("ROLLBACK")
      return { status: "already_refunded" }
    }

    // Without a real payment id the refund executor looks it up at the gateway by order id, so
    // only a payment with neither is hopeless.
    const canIdentifyPayment =
      isRealProviderPaymentId(payment.providerPaymentId) || Boolean(payment.providerOrderId)

    if (
      (payment.status !== "captured" && payment.status !== "refund_failed") ||
      !canIdentifyPayment
    ) {
      await client.query("ROLLBACK")
      if (!canIdentifyPayment) {
        return { status: "missing_payment_id" }
      }
      return { status: "not_paid" }
    }

    // 3. Mark payment status as 'refund_pending'
    await client.query(
      `
        UPDATE payments
        SET status = 'refund_pending', updated_at = NOW()
        WHERE id = $1
      `,
      [payment.id],
    )

    await client.query("COMMIT")

    return {
      status: "ready",
      payment,
      bookingId: Number(bookingRow.id),
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export type ClaimCancelledBookingRefundResult =
  | {
      // This caller now owns the refund: payment is refund_pending in the DB.
      status: "ready"
      payment: Payment
      // payments.status before the claim. "refund_failed" means a previous attempt may
      // have reached the gateway, so the executor must check the gateway first.
      previousStatus: string
    }
  | { status: "already_handled"; paymentStatus: string }
  | { status: "booking_not_cancelled" }
  | { status: "payment_not_found" }
  | { status: "payment_id_mismatch" }

// A real, signature-verified gateway payment arrived for a booking that is already
// cancelled. Atomically (booking row locked, then payment row locked, same order as
// prepareRefundTransaction) record the gateway payment id on the payment and move it to
// refund_pending, WITHOUT touching the booking. Exactly one concurrent caller gets
// "ready"; everyone else sees refund_pending / refunded and gets "already_handled".
export async function claimRefundForCancelledBookingPayment(
  paymentId: number,
  bookingId: number,
  providerPaymentId: string,
  providerSignature: string,
): Promise<ClaimCancelledBookingRefundResult> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    const bookingRes = await client.query<{ status: string; payment_status: string }>(
      `SELECT status, payment_status FROM bookings WHERE id = $1 FOR UPDATE`,
      [bookingId],
    )
    if (bookingRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "payment_not_found" }
    }

    const paymentRes = await client.query<PaymentRow>(
      `
        SELECT
          id, booking_id, user_id, provider, provider_payment_id, provider_order_id,
          provider_signature, amount, currency, status, payment_method, error_message,
          created_at, updated_at
        FROM payments
        WHERE id = $1 AND booking_id = $2
        FOR UPDATE
      `,
      [paymentId, bookingId],
    )
    if (paymentRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "payment_not_found" }
    }

    const payment = mapRowToPayment(paymentRes.rows[0])

    if (payment.status === "refunded" || payment.status === "refund_pending") {
      await client.query("ROLLBACK")
      return { status: "already_handled", paymentStatus: payment.status }
    }

    const booking = bookingRes.rows[0]
    if (booking.status !== "cancelled" && booking.payment_status !== "refunded") {
      await client.query("ROLLBACK")
      return { status: "booking_not_cancelled" }
    }

    // Never refund a different gateway payment id than the real one we stored earlier. A stored
    // placeholder is not an id, so it is replaced below.
    if (
      isRealProviderPaymentId(payment.providerPaymentId) &&
      payment.providerPaymentId !== providerPaymentId
    ) {
      await client.query("ROLLBACK")
      return { status: "payment_id_mismatch" }
    }

    await client.query(
      `
        UPDATE payments
        SET status = 'refund_pending',
            provider_payment_id = $2,
            provider_signature = $3,
            updated_at = NOW()
        WHERE id = $1
      `,
      [payment.id, providerPaymentId, providerSignature],
    )

    await client.query("COMMIT")

    return {
      status: "ready",
      payment: { ...payment, providerPaymentId, providerSignature, status: "refund_pending" },
      previousStatus: payment.status,
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

// A refund claim (refund_pending) that has not been touched for this long is assumed to
// have been abandoned by a crashed or failed refund attempt.
export const STALE_REFUND_PENDING_MINUTES = 15

// Takes over refund_pending payments whose updated_at is older than `staleMinutes`, like a
// lease: ONE conditional UPDATE sets updated_at = NOW() and returns the rows it won. Because
// the row is no longer stale afterwards, a second sweep (or a refund that is still running
// and later writes its own result) cannot take the same payment in the same window.
// FOR UPDATE SKIP LOCKED makes concurrent sweeps skip rows another one is already taking
// instead of waiting on them. No migration: this only uses the existing updated_at column.
export async function takeOverStaleRefundPayments(
  staleMinutes: number = STALE_REFUND_PENDING_MINUTES,
  limit: number = 50,
): Promise<Payment[]> {
  const res = await pool.query<PaymentRow>(
    `
      UPDATE payments
      SET updated_at = NOW()
      WHERE id IN (
        SELECT id
        FROM payments
        WHERE status = 'refund_pending'
          AND updated_at < NOW() - make_interval(mins => $1::int)
        ORDER BY updated_at
        LIMIT $2
        FOR UPDATE SKIP LOCKED
      )
        AND status = 'refund_pending'
        AND updated_at < NOW() - make_interval(mins => $1::int)
      RETURNING
        id, booking_id, user_id, provider, provider_payment_id, provider_order_id,
        provider_signature, amount, currency, status, payment_method, error_message,
        created_at, updated_at
    `,
    [staleMinutes, limit],
  )
  return res.rows.map(mapRowToPayment)
}

export async function recordRefundSuccess(
  paymentId: number,
  bookingId: number,
  refundId: string,
): Promise<boolean> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    await client.query(
      `
        UPDATE payments
        SET status = 'refunded',
            provider_signature = $2,
            updated_at = NOW()
        WHERE id = $1
      `,
      [paymentId, refundId],
    )

    await client.query(
      `
        UPDATE bookings
        SET payment_status = 'refunded',
            status = 'cancelled',
            updated_at = NOW()
        WHERE id = $1
      `,
      [bookingId],
    )

    await client.query("COMMIT")
    return true
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function recordRefundFailure(
  paymentId: number,
  errorMessage: string,
): Promise<boolean> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")

    await client.query(
      `
        UPDATE payments
        SET status = 'refund_failed',
            error_message = $2,
            updated_at = NOW()
        WHERE id = $1
      `,
      [paymentId, errorMessage],
    )

    await client.query("COMMIT")
    return true
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function createPaymentOrderWithLock(
  bookingId: number,
  userId: number,
  createOrderCallback: (booking: { id: number; totalAmount: number }) => Promise<any>,
): Promise<any> {
  const client = await pool.connect()
  try {
    // Acquire session-level advisory lock
    await client.query(`SELECT pg_advisory_lock($1::bigint)`, [bookingId])

    await client.query("BEGIN")

    const bookingRes = await client.query(
      `SELECT id, user_id, status, payment_status, total_amount,
              to_char(check_in, 'YYYY-MM-DD') AS check_in
       FROM bookings WHERE id = $1`,
      [bookingId]
    )

    if (bookingRes.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "booking_not_found" }
    }

    const bookingRow = bookingRes.rows[0]

    if (Number(bookingRow.user_id) !== userId) {
      await client.query("ROLLBACK")
      return { status: "unauthorized" }
    }

    if (bookingRow.status !== "pending") {
      await client.query("ROLLBACK")
      return { status: "booking_not_pending" }
    }

    if (bookingRow.payment_status !== "unpaid") {
      await client.query("ROLLBACK")
      return { status: "already_paid" }
    }

    // No new or reused order for a stay whose check-in day (IST) has passed.
    if (bookingRow.check_in < todayInIndia()) {
      await client.query("ROLLBACK")
      return { status: "past_date" }
    }

    const totalAmount = Number(bookingRow.total_amount)
    if (isNaN(totalAmount) || totalAmount <= 0) {
      await client.query("ROLLBACK")
      return { status: "invalid_amount" }
    }

    const paymentRes = await client.query<PaymentRow>(
      `
        SELECT
          id,
          booking_id,
          user_id,
          provider,
          provider_payment_id,
          provider_order_id,
          provider_signature,
          amount,
          currency,
          status,
          payment_method,
          error_message,
          created_at,
          updated_at
        FROM payments
        WHERE booking_id = $1
        ORDER BY id DESC
        LIMIT 1
      `,
      [bookingId]
    )

    if (paymentRes.rows.length > 0) {
      const existingPayment = mapRowToPayment(paymentRes.rows[0])
      if (existingPayment.status === "created" && existingPayment.providerOrderId) {
        await client.query("ROLLBACK")
        return { status: "existing_order", payment: existingPayment }
      }
      if (
        existingPayment.status === "captured" ||
        existingPayment.status === "refunded" ||
        existingPayment.status === "refund_pending"
      ) {
        await client.query("ROLLBACK")
        return { status: "already_paid" }
      }
      // If status is 'failed', we allow a new attempt
    }

    await client.query("COMMIT")

    // Outside Postgres transaction, perform network call while holding advisory lock
    const booking = { id: bookingId, totalAmount }
    const rzpOrder = await createOrderCallback(booking)

    await client.query("BEGIN")
    const newPaymentRes = await client.query<PaymentRow>(
      `
        INSERT INTO payments (
          booking_id,
          user_id,
          provider,
          provider_order_id,
          amount,
          currency,
          status
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING
          id,
          booking_id,
          user_id,
          provider,
          provider_payment_id,
          provider_order_id,
          provider_signature,
          amount,
          currency,
          status,
          payment_method,
          error_message,
          created_at,
          updated_at
      `,
      [bookingId, userId, "razorpay", rzpOrder.id, totalAmount, "INR", "created"]
    )
    await client.query("COMMIT")

    return { status: "created", payment: mapRowToPayment(newPaymentRes.rows[0]) }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {})
    throw error
  } finally {
    try {
      await client.query(`SELECT pg_advisory_unlock($1::bigint)`, [bookingId])
    } catch (e) {
      // Ignored
    }
    client.release()
  }
}
