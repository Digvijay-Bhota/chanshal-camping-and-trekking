// The single place a stay's price is calculated. The booking repository uses it to charge
// the guest; the frontend keeps a copy of the same rule (frontend/src/utils/pricing.ts)
// only to preview the total before the request is sent. The server's figure is the one charged.

export const PRICE_BASES = ["per_person", "per_room"] as const

export type PriceBasis = (typeof PRICE_BASES)[number]

export function isPriceBasis(value: unknown): value is PriceBasis {
  return typeof value === "string" && (PRICE_BASES as readonly string[]).includes(value)
}

// per_person: price x guests x nights. per_room: price x nights (guests do not change the price;
// they are still checked against capacity by the booking transaction).
export function calculateStayTotal(
  priceBasis: PriceBasis,
  pricePerNight: number,
  guests: number,
  nights: number,
): number {
  return priceBasis === "per_room"
    ? pricePerNight * nights
    : pricePerNight * guests * nights
}

/* =========================
   PRICE OPTIONS
========================= */
// A property with at least one ACTIVE price option is priced by its options (the booking must
// name one); a property with none is priced by calculateStayTotal above, exactly as before.
//
// per_person: total = price x guests x nights; quantity absent or 1; holds `guests` capacity.
// per_unit (tent or room): quantity units; 1 <= guests <= quantity x maxGuestsPerUnit;
//   total = price x quantity x nights; holds quantity x maxGuestsPerUnit capacity (a unit
//   blocks its full size even when fewer people use it).

export const PRICE_OPTION_BASES = ["per_person", "per_unit"] as const
export type PriceOptionBasis = (typeof PRICE_OPTION_BASES)[number]

export const UNIT_LABELS = ["tent", "room"] as const
export type UnitLabel = (typeof UNIT_LABELS)[number]

export function isPriceOptionBasis(value: unknown): value is PriceOptionBasis {
  return typeof value === "string" && (PRICE_OPTION_BASES as readonly string[]).includes(value)
}

export function isUnitLabel(value: unknown): value is UnitLabel {
  return typeof value === "string" && (UNIT_LABELS as readonly string[]).includes(value)
}

export const PRICE_OPTION_MESSAGES = {
  required: "Please choose a price option for this property",
  unavailable: "The selected price option is not available for this property",
  invalidId: "Price option ID must be a positive integer",
  invalidQuantity: "Quantity must be a positive integer",
  quantityPerPerson: "Quantity must be 1 for a per-person price option",
} as const

/** What pricing needs to know about an option. */
export type PricedOption = {
  basis: PriceOptionBasis
  price: number
  unitLabel: UnitLabel | null
  maxGuestsPerUnit: number | null
}

export type OptionStayQuote =
  | {
      ok: true
      totalAmount: number
      /** Stored on the booking: the number of units for per_unit, null for per_person. */
      quantity: number | null
      /** Capacity the booking holds on each night of the stay. */
      capacityUnits: number
    }
  | { ok: false; error: string }

/** Rupees with at most two decimals, so float error never reaches the database. */
function toPaise(amount: number): number {
  return Math.round(amount * 100) / 100
}

export function quoteOptionStay(
  option: PricedOption,
  guests: number,
  quantity: number | null | undefined,
  nights: number,
): OptionStayQuote {
  if (!Number.isInteger(guests) || guests < 1) {
    return { ok: false, error: "Guests must be a positive integer" }
  }
  if (quantity !== null && quantity !== undefined && (!Number.isInteger(quantity) || quantity < 1)) {
    return { ok: false, error: PRICE_OPTION_MESSAGES.invalidQuantity }
  }

  if (option.basis === "per_person") {
    if (quantity !== null && quantity !== undefined && quantity !== 1) {
      return { ok: false, error: PRICE_OPTION_MESSAGES.quantityPerPerson }
    }
    return {
      ok: true,
      totalAmount: toPaise(option.price * guests * nights),
      quantity: null,
      capacityUnits: guests,
    }
  }

  const perUnit = option.maxGuestsPerUnit
  if (perUnit === null || !Number.isInteger(perUnit) || perUnit < 1) {
    // The database forbids this; refuse rather than guess a size.
    return { ok: false, error: PRICE_OPTION_MESSAGES.unavailable }
  }
  if (quantity === null || quantity === undefined) {
    return { ok: false, error: PRICE_OPTION_MESSAGES.invalidQuantity }
  }
  const maxGuests = quantity * perUnit
  if (guests > maxGuests) {
    const unit = option.unitLabel ?? "unit"
    const units = quantity === 1 ? `1 ${unit}` : `${quantity} ${unit}s`
    return {
      ok: false,
      error: `Too many guests: ${units} of this option hold${quantity === 1 ? "s" : ""} at most ${maxGuests} guest${maxGuests === 1 ? "" : "s"}`,
    }
  }
  return {
    ok: true,
    totalAmount: toPaise(option.price * quantity * nights),
    quantity,
    capacityUnits: maxGuests,
  }
}

/* =========================
   PRICE OPTION FIELDS (ADMIN)
========================= */

export const PRICE_OPTION_LIMITS = {
  labelMaxLength: 100,
  descriptionMaxLength: 1000,
  maxPrice: 99999999.99, // NUMERIC(10, 2)
  maxGuestsPerUnit: 100,
  sortOrderAbsMax: 1_000_000,
} as const

/** A complete, valid set of option fields, ready to store. */
export type PriceOptionFields = {
  label: string
  description: string | null
  basis: PriceOptionBasis
  unitLabel: UnitLabel | null
  price: number
  maxGuestsPerUnit: number | null
  isActive: boolean
  sortOrder: number
}

type FieldsResult = { ok: true; fields: PriceOptionFields } | { ok: false; error: string }

const EDITABLE_FIELDS = [
  "label",
  "description",
  "basis",
  "unitLabel",
  "price",
  "maxGuestsPerUnit",
  "sortOrder",
] as const

/**
 * Validates an admin's create (existing = null) or partial update (existing = the stored
 * option) and returns the resulting full set of fields. Every field is checked on its own,
 * then the basis rules are checked on the merged result.
 */
export function validatePriceOptionFields(
  body: unknown,
  existing: PriceOptionFields | null,
): FieldsResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object" }
  }
  const input = body as Record<string, unknown>
  const has = (key: string) => input[key] !== undefined

  if (existing && has("isActive")) {
    return { ok: false, error: "Use the status endpoint to activate or deactivate a price option" }
  }
  if (existing && !EDITABLE_FIELDS.some(has)) {
    return { ok: false, error: "At least one editable field must be provided" }
  }

  const merged: PriceOptionFields = existing
    ? { ...existing }
    : {
        label: "",
        description: null,
        basis: "per_person",
        unitLabel: null,
        price: 0,
        maxGuestsPerUnit: null,
        isActive: true,
        sortOrder: 0,
      }

  if (!existing || has("label")) {
    const label = input.label
    if (typeof label !== "string" || label.trim() === "") {
      return { ok: false, error: "Label is required" }
    }
    if (label.trim().length > PRICE_OPTION_LIMITS.labelMaxLength) {
      return { ok: false, error: `Label must be at most ${PRICE_OPTION_LIMITS.labelMaxLength} characters` }
    }
    merged.label = label.trim()
  }

  if (has("description")) {
    const description = input.description
    if (description !== null && typeof description !== "string") {
      return { ok: false, error: "Description must be a string or null" }
    }
    const trimmed = typeof description === "string" ? description.trim() : ""
    if (trimmed.length > PRICE_OPTION_LIMITS.descriptionMaxLength) {
      return {
        ok: false,
        error: `Description must be at most ${PRICE_OPTION_LIMITS.descriptionMaxLength} characters`,
      }
    }
    merged.description = trimmed === "" ? null : trimmed
  }

  if (!existing || has("basis")) {
    if (!isPriceOptionBasis(input.basis)) {
      return { ok: false, error: "Basis must be 'per_person' or 'per_unit'" }
    }
    merged.basis = input.basis
  }

  if (!existing || has("price")) {
    const price = input.price
    if (
      typeof price !== "number" ||
      !Number.isFinite(price) ||
      price <= 0 ||
      price > PRICE_OPTION_LIMITS.maxPrice ||
      Math.round(price * 100) / 100 !== price
    ) {
      return {
        ok: false,
        error: "Price must be a number greater than 0 with at most 2 decimal places",
      }
    }
    merged.price = price
  }

  if (has("unitLabel")) {
    if (input.unitLabel !== null && !isUnitLabel(input.unitLabel)) {
      return { ok: false, error: "Unit label must be 'tent' or 'room'" }
    }
    merged.unitLabel = input.unitLabel as UnitLabel | null
  }

  if (has("maxGuestsPerUnit")) {
    const max = input.maxGuestsPerUnit
    if (
      max !== null &&
      (typeof max !== "number" || !Number.isInteger(max) || max < 1 || max > PRICE_OPTION_LIMITS.maxGuestsPerUnit)
    ) {
      return {
        ok: false,
        error: `Max guests per unit must be an integer from 1 to ${PRICE_OPTION_LIMITS.maxGuestsPerUnit}`,
      }
    }
    merged.maxGuestsPerUnit = max as number | null
  }

  if (has("sortOrder")) {
    const sortOrder = input.sortOrder
    if (
      typeof sortOrder !== "number" ||
      !Number.isInteger(sortOrder) ||
      Math.abs(sortOrder) > PRICE_OPTION_LIMITS.sortOrderAbsMax
    ) {
      return { ok: false, error: "Sort order must be an integer" }
    }
    merged.sortOrder = sortOrder
  }

  if (!existing && has("isActive")) {
    if (typeof input.isActive !== "boolean") {
      return { ok: false, error: "isActive must be a boolean" }
    }
    merged.isActive = input.isActive
  }

  // Basis rules on the merged result.
  if (merged.basis === "per_unit") {
    if (merged.unitLabel === null) {
      return { ok: false, error: "Unit label ('tent' or 'room') is required for a per-unit option" }
    }
    if (merged.maxGuestsPerUnit === null) {
      return { ok: false, error: "Max guests per unit is required for a per-unit option" }
    }
  } else {
    // Switching an option to per_person drops its unit fields unless the admin sent them.
    if (has("unitLabel") && merged.unitLabel !== null) {
      return { ok: false, error: "Unit label is only allowed for a per-unit option" }
    }
    if (has("maxGuestsPerUnit") && merged.maxGuestsPerUnit !== null) {
      return { ok: false, error: "Max guests per unit is only allowed for a per-unit option" }
    }
    merged.unitLabel = null
    merged.maxGuestsPerUnit = null
  }

  return { ok: true, fields: merged }
}
