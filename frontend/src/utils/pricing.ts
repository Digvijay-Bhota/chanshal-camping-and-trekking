// Mirrors backend/src/modules/properties/pricing.ts. This is only a preview of the total;
// the server recalculates it with the same rule when the booking is created.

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
