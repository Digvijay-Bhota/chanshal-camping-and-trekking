// Mirrors backend/src/modules/properties/pricing.ts. This is only a preview of the total;
// the server recalculates it with the same rule when the booking is created. Keep the two in sync.

export type PriceBasis = "per_person" | "per_room"

export const PRICE_BASIS_OPTIONS: { value: PriceBasis; label: string }[] = [
  { value: "per_person", label: "Per person per night" },
  { value: "per_room", label: "Per room per night" },
]

export function priceBasisLabel(basis: PriceBasis | undefined): string {
  return basis === "per_room" ? "per room per night" : "per person per night"
}

export function calculateStayTotal(
  basis: PriceBasis | undefined,
  pricePerNight: number,
  guests: number,
  nights: number,
): number {
  return basis === "per_room"
    ? pricePerNight * nights
    : pricePerNight * guests * nights
}

/* =========================
   PRICE OPTIONS
========================= */
// A property with at least one active price option is priced by its options (the booking must
// name one); a property without any keeps the single price above, exactly as before.
//
// per_person: total = price x guests x nights; holds `guests` capacity.
// per_unit (tent or room): total = price x quantity x nights; 1 <= guests <= quantity x
//   maxGuestsPerUnit; holds quantity x maxGuestsPerUnit capacity.

export type PriceOptionBasis = "per_person" | "per_unit"
export type UnitLabel = "tent" | "room"

/** An active option as /api/camps and /api/camps/:id return it. */
export type PriceOption = {
  id: number
  label: string
  description: string | null
  basis: PriceOptionBasis
  unitLabel: UnitLabel | null
  price: number
  maxGuestsPerUnit: number | null
}

/** An option as the admin endpoint returns it (inactive ones included). */
export type AdminPriceOption = PriceOption & {
  propertyId: number
  isActive: boolean
  sortOrder: number
  hasBookings: boolean
}

export const PRICE_OPTION_LIMITS = {
  labelMaxLength: 100,
  descriptionMaxLength: 1000,
  maxPrice: 99999999.99,
  maxGuestsPerUnit: 100,
  sortOrderAbsMax: 1_000_000,
} as const

/** Rupees with at most two decimals, so float error never reaches the total. Same as the server. */
function roundRupees(amount: number): number {
  return Math.round(amount * 100) / 100
}

export function calculateOptionStayTotal(
  option: Pick<PriceOption, "basis" | "price">,
  guests: number,
  quantity: number,
  nights: number,
): number {
  return option.basis === "per_unit"
    ? roundRupees(option.price * quantity * nights)
    : roundRupees(option.price * guests * nights)
}

/** Guests that `quantity` units of a per_unit option hold. */
export function maxGuestsForUnits(option: Pick<PriceOption, "maxGuestsPerUnit">, quantity: number): number {
  return quantity * (option.maxGuestsPerUnit ?? 1)
}

/**
 * Most units a guest may pick: the capacity (in guests) divided by the unit size, rounded down,
 * never below 1 so the stepper always has a value. `capacity` is unknown until dates are chosen;
 * then the server's own check is the limit and `fallback` only keeps the stepper finite.
 */
export function maxUnitsForCapacity(
  option: Pick<PriceOption, "maxGuestsPerUnit">,
  capacity: number | undefined,
  fallback = 10,
): number {
  const size = option.maxGuestsPerUnit ?? 1
  if (capacity === undefined || !Number.isFinite(capacity)) return fallback
  return Math.max(1, Math.floor(capacity / size))
}

/** Rupees in Indian grouping, no decimals unless needed: 1500 -> "₹1,500", 99.5 -> "₹99.50". */
export function formatRupees(amount: number): string {
  const whole = Number.isInteger(amount)
  return `₹${amount.toLocaleString("en-IN", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}

/** "per person per night", "per tent per night" or "per room per night". */
export function optionUnitText(option: Pick<PriceOption, "basis" | "unitLabel">): string {
  return option.basis === "per_unit" ? `per ${option.unitLabel ?? "unit"} per night` : "per person per night"
}

/** "up to 4 people", or "" for a per_person option. */
export function optionCapacityText(option: Pick<PriceOption, "basis" | "maxGuestsPerUnit">): string {
  if (option.basis !== "per_unit" || !option.maxGuestsPerUnit) return ""
  return `up to ${option.maxGuestsPerUnit} ${option.maxGuestsPerUnit === 1 ? "person" : "people"}`
}

/** "₹750 per person per night" or "₹1,500 per tent per night, up to 4 people". */
export function optionPriceText(option: PriceOption): string {
  const capacity = optionCapacityText(option)
  return `${formatRupees(option.price)} ${optionUnitText(option)}${capacity ? `, ${capacity}` : ""}`
}

/** The cheapest option (the first of equals), or null when there are none. */
export function lowestPriceOption(options: PriceOption[] | undefined | null): PriceOption | null {
  if (!options || options.length === 0) return null
  return options.reduce((lowest, option) => (option.price < lowest.price ? option : lowest))
}

/** Google Maps search link for a place described in words. Opens a search, not a pinned point. */
export function mapsSearchUrl(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location.trim())}`
}

/**
 * What a booking bought, for booking lists: "Tent 4+1" or, for a tent/room option, "Tent 4+1 x 2".
 * Empty string when the booking has neither (no price options at the time).
 */
export function bookedOptionText(label: string | null | undefined, quantity: number | null | undefined): string {
  const name = typeof label === "string" ? label.trim() : ""
  const count = typeof quantity === "number" && quantity > 0 ? `x ${quantity}` : ""
  return [name, count].filter(Boolean).join(" ")
}
