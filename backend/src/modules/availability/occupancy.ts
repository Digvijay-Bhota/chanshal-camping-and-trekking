// Capacity is a per-night limit: on every night of a stay, the guests already booked plus
// the new guests must fit in the property's capacity. Both the booking check and the
// availability endpoint use this one query so they cannot disagree.

export type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

// $1 = property id, $2 = check-in date, $3 = check-out date (exclusive).
// Nights are [checkIn, checkOut). Cancelled bookings never count.
const PEAK_NIGHTLY_GUESTS_SQL = `
  SELECT COALESCE(MAX(nightly.guests), 0) AS peak_guests
  FROM (
    SELECT COALESCE(SUM(b.guests), 0) AS guests
    FROM generate_series(0, GREATEST($3::date - $2::date, 0) - 1) AS g(i)
    LEFT JOIN bookings b
      ON b.property_id = $1
      AND b.status != 'cancelled'
      AND b.check_in <= ($2::date + g.i)
      AND b.check_out > ($2::date + g.i)
    GROUP BY g.i
  ) AS nightly
`

/** Guests booked on the busiest single night of [checkIn, checkOut). */
export async function getPeakNightlyGuests(
  db: Queryable,
  propertyId: number,
  checkIn: string,
  checkOut: string,
): Promise<number> {
  const res = await db.query(PEAK_NIGHTLY_GUESTS_SQL, [propertyId, checkIn, checkOut])
  return Number(res.rows[0]?.peak_guests ?? 0)
}
