import { pool } from "../../db"
import {
  isPriceOptionBasis,
  isUnitLabel,
  validatePriceOptionFields,
  type PriceOptionBasis,
  type PriceOptionFields,
  type UnitLabel,
} from "./pricing"

export type PriceOption = {
  id: number
  propertyId: number
  label: string
  description: string | null
  basis: PriceOptionBasis
  unitLabel: UnitLabel | null
  price: number
  maxGuestsPerUnit: number | null
  isActive: boolean
  sortOrder: number
  createdAt: Date
  updatedAt: Date
}

/** Admin view: also says whether any booking (of any status) uses the option. */
export type AdminPriceOption = PriceOption & { hasBookings: boolean }

/** What the public camps API shows for an active option. */
export type PublicPriceOption = Pick<
  PriceOption,
  "id" | "label" | "description" | "basis" | "unitLabel" | "price" | "maxGuestsPerUnit"
>

type PriceOptionRow = {
  id: number | string
  property_id: number | string
  label: string
  description: string | null
  basis: string
  unit_label: string | null
  price: number | string
  max_guests_per_unit: number | string | null
  is_active: boolean
  sort_order: number | string
  created_at: Date | string
  updated_at: Date | string
  has_bookings?: boolean
}

const COLUMNS = `
  id, property_id, label, description, basis, unit_label, price, max_guests_per_unit,
  is_active, sort_order, created_at, updated_at
`

export function mapRowToPriceOption(row: PriceOptionRow): PriceOption {
  return {
    id: Number(row.id),
    propertyId: Number(row.property_id),
    label: row.label,
    description: row.description,
    basis: isPriceOptionBasis(row.basis) ? row.basis : "per_person",
    unitLabel: isUnitLabel(row.unit_label) ? row.unit_label : null,
    price: Number(row.price),
    maxGuestsPerUnit: row.max_guests_per_unit === null ? null : Number(row.max_guests_per_unit),
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }
}

function mapRowToAdminPriceOption(row: PriceOptionRow): AdminPriceOption {
  return { ...mapRowToPriceOption(row), hasBookings: Boolean(row.has_bookings) }
}

export function toPublicPriceOption(option: PriceOption): PublicPriceOption {
  return {
    id: option.id,
    label: option.label,
    description: option.description,
    basis: option.basis,
    unitLabel: option.unitLabel,
    price: option.price,
    maxGuestsPerUnit: option.maxGuestsPerUnit,
  }
}

function toFields(option: PriceOption): PriceOptionFields {
  return {
    label: option.label,
    description: option.description,
    basis: option.basis,
    unitLabel: option.unitLabel,
    price: option.price,
    maxGuestsPerUnit: option.maxGuestsPerUnit,
    isActive: option.isActive,
    sortOrder: option.sortOrder,
  }
}

/** Active options of each property, ordered by sort_order then id. */
export async function findActivePriceOptionsByPropertyIds(
  propertyIds: number[],
): Promise<Map<number, PublicPriceOption[]>> {
  const byProperty = new Map<number, PublicPriceOption[]>()
  if (propertyIds.length === 0) return byProperty

  const result = await pool.query<PriceOptionRow>(
    `
      SELECT ${COLUMNS}
      FROM property_price_options
      WHERE property_id = ANY($1::int[])
        AND is_active = TRUE
      ORDER BY property_id ASC, sort_order ASC, id ASC
    `,
    [propertyIds],
  )

  for (const row of result.rows) {
    const option = mapRowToPriceOption(row)
    const list = byProperty.get(option.propertyId) ?? []
    list.push(toPublicPriceOption(option))
    byProperty.set(option.propertyId, list)
  }
  return byProperty
}

async function propertyExists(propertyId: number): Promise<boolean> {
  const res = await pool.query(`SELECT 1 FROM properties WHERE id = $1`, [propertyId])
  return res.rows.length > 0
}

/** Every option of a property, inactive ones included. null when the property does not exist. */
export async function findPriceOptionsForAdmin(propertyId: number): Promise<AdminPriceOption[] | null> {
  if (!(await propertyExists(propertyId))) return null

  const result = await pool.query<PriceOptionRow>(
    `
      SELECT ${COLUMNS},
        EXISTS (SELECT 1 FROM bookings b WHERE b.price_option_id = o.id) AS has_bookings
      FROM property_price_options o
      WHERE property_id = $1
      ORDER BY sort_order ASC, id ASC
    `,
    [propertyId],
  )
  return result.rows.map(mapRowToAdminPriceOption)
}

export type PriceOptionWriteResult =
  | { status: "success"; option: AdminPriceOption }
  | { status: "property_not_found" }
  | { status: "option_not_found" }
  | { status: "invalid"; error: string }

export async function createPriceOption(
  propertyId: number,
  body: unknown,
): Promise<PriceOptionWriteResult> {
  const validated = validatePriceOptionFields(body, null)
  if (!validated.ok) return { status: "invalid", error: validated.error }
  const f = validated.fields

  if (!(await propertyExists(propertyId))) return { status: "property_not_found" }

  try {
    const result = await pool.query<PriceOptionRow>(
      `
        INSERT INTO property_price_options (
          property_id, label, description, basis, unit_label, price, max_guests_per_unit,
          is_active, sort_order
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING ${COLUMNS}, FALSE AS has_bookings
      `,
      [propertyId, f.label, f.description, f.basis, f.unitLabel, f.price, f.maxGuestsPerUnit, f.isActive, f.sortOrder],
    )
    return { status: "success", option: mapRowToAdminPriceOption(result.rows[0]) }
  } catch (error) {
    // The property was deleted between the check and the INSERT.
    if ((error as { code?: string }).code === "23503") return { status: "property_not_found" }
    throw error
  }
}

/** Partial update. The stored option is locked, merged with the input and validated as a whole. */
export async function updatePriceOption(
  propertyId: number,
  optionId: number,
  body: unknown,
): Promise<PriceOptionWriteResult> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const current = await client.query<PriceOptionRow>(
      `SELECT ${COLUMNS} FROM property_price_options WHERE id = $1 AND property_id = $2 FOR UPDATE`,
      [optionId, propertyId],
    )
    if (current.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "option_not_found" }
    }

    const validated = validatePriceOptionFields(body, toFields(mapRowToPriceOption(current.rows[0])))
    if (!validated.ok) {
      await client.query("ROLLBACK")
      return { status: "invalid", error: validated.error }
    }
    const f = validated.fields

    const result = await client.query<PriceOptionRow>(
      `
        UPDATE property_price_options
        SET label = $3,
            description = $4,
            basis = $5,
            unit_label = $6,
            price = $7,
            max_guests_per_unit = $8,
            sort_order = $9,
            updated_at = NOW()
        WHERE id = $1 AND property_id = $2
        RETURNING ${COLUMNS},
          EXISTS (SELECT 1 FROM bookings b WHERE b.price_option_id = $1) AS has_bookings
      `,
      [optionId, propertyId, f.label, f.description, f.basis, f.unitLabel, f.price, f.maxGuestsPerUnit, f.sortOrder],
    )
    await client.query("COMMIT")
    return { status: "success", option: mapRowToAdminPriceOption(result.rows[0]) }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function setPriceOptionActive(
  propertyId: number,
  optionId: number,
  isActive: boolean,
): Promise<AdminPriceOption | null> {
  const result = await pool.query<PriceOptionRow>(
    `
      UPDATE property_price_options
      SET is_active = $3,
          updated_at = NOW()
      WHERE id = $1 AND property_id = $2
      RETURNING ${COLUMNS},
        EXISTS (SELECT 1 FROM bookings b WHERE b.price_option_id = $1) AS has_bookings
    `,
    [optionId, propertyId, isActive],
  )
  return result.rows.length > 0 ? mapRowToAdminPriceOption(result.rows[0]) : null
}

export type DeletePriceOptionResult = "deleted" | "not_found" | "has_bookings"

// An option that any booking (cancelled ones included) refers to is never deleted: it can only
// be deactivated. The bookings foreign key has no ON DELETE action, so the database refuses too
// (23503) if a booking is created between the check and the DELETE.
export async function deletePriceOption(
  propertyId: number,
  optionId: number,
): Promise<DeletePriceOptionResult> {
  try {
    const result = await pool.query<{ found: boolean; has_bookings: boolean; deleted: boolean }>(
      `
        WITH target AS (
          SELECT id FROM property_price_options WHERE id = $1 AND property_id = $2
        ),
        booked AS (
          SELECT EXISTS (SELECT 1 FROM bookings WHERE price_option_id = $1) AS has_bookings
        ),
        removed AS (
          DELETE FROM property_price_options
          WHERE id IN (SELECT id FROM target)
            AND NOT (SELECT has_bookings FROM booked)
          RETURNING id
        )
        SELECT
          EXISTS (SELECT 1 FROM target) AS found,
          (SELECT has_bookings FROM booked) AS has_bookings,
          EXISTS (SELECT 1 FROM removed) AS deleted
      `,
      [optionId, propertyId],
    )
    const row = result.rows[0]
    if (!row.found) return "not_found"
    if (row.deleted) return "deleted"
    return "has_bookings"
  } catch (error) {
    if ((error as { code?: string }).code === "23503") return "has_bookings"
    throw error
  }
}
