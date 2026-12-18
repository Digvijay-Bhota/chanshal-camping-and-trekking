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
