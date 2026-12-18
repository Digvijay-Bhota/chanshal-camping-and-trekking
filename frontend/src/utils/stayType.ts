// Home page "stay type" filter. The kind of a property comes from the existing free-text
// properties.property_type column (set in the admin form), so there is no schema change.

export type StayKind = "stay" | "tent"
export type StayFilter = "all" | StayKind

export const STAY_FILTER_OPTIONS: { value: StayFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "stay", label: "Stays" },
  { value: "tent", label: "Tents" },
]

// property_type values that mean "tent" (compared case-insensitively). "camp" is the admin
// form's default value, so it counts as a tent. Every other value (homestay, lodge, ...) is a stay.
const TENT_TYPES = new Set(["tent", "tents", "camp", "camps", "camping"])

export function stayKindOf(propertyType: string | null | undefined): StayKind {
  return TENT_TYPES.has((propertyType ?? "").trim().toLowerCase()) ? "tent" : "stay"
}

// Reads the ?type= URL value. Anything unknown (or missing) means All.
export function parseStayFilter(raw: string | null | undefined): StayFilter {
  const value = (raw ?? "").trim().toLowerCase()
  return value === "stay" || value === "tent" ? value : "all"
}
