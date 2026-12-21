// Validation for the admin "Price options" form. Mirrors validatePriceOptionFields in
// backend/src/modules/properties/pricing.ts so an admin sees the problem next to the field
// instead of after a round trip. The server still checks everything again.

import { PRICE_OPTION_LIMITS, type PriceOptionBasis, type UnitLabel } from "./pricing"

/** Form values as typed: numbers stay strings until they are checked. */
export type PriceOptionFormValues = {
  label: string
  description: string
  basis: PriceOptionBasis
  unitLabel: UnitLabel | ""
  maxGuestsPerUnit: string
  price: string
  sortOrder: string
}

export type PriceOptionFormErrors = Partial<Record<keyof PriceOptionFormValues, string>>

export const EMPTY_PRICE_OPTION_FORM: PriceOptionFormValues = {
  label: "",
  description: "",
  basis: "per_person",
  unitLabel: "",
  maxGuestsPerUnit: "",
  price: "",
  sortOrder: "0",
}

const DECIMAL = /^\d+(\.\d{1,2})?$/
const INTEGER = /^-?\d+$/

export function validatePriceOptionForm(values: PriceOptionFormValues): PriceOptionFormErrors {
  const errors: PriceOptionFormErrors = {}

  const label = values.label.trim()
  if (label === "") errors.label = "Label is required"
  else if (label.length > PRICE_OPTION_LIMITS.labelMaxLength) {
    errors.label = `Label must be at most ${PRICE_OPTION_LIMITS.labelMaxLength} characters`
  }

  if (values.description.trim().length > PRICE_OPTION_LIMITS.descriptionMaxLength) {
    errors.description = `Description must be at most ${PRICE_OPTION_LIMITS.descriptionMaxLength} characters`
  }

  const price = values.price.trim()
  if (price === "") errors.price = "Price is required"
  else if (!DECIMAL.test(price) || Number(price) <= 0 || Number(price) > PRICE_OPTION_LIMITS.maxPrice) {
    errors.price = "Price must be a number greater than 0 with at most 2 decimal places"
  }

  if (values.basis === "per_unit") {
    if (values.unitLabel === "") errors.unitLabel = "Choose tent or room for a per-unit option"
    const size = values.maxGuestsPerUnit.trim()
    if (size === "") {
      errors.maxGuestsPerUnit = "Max guests per unit is required for a per-unit option"
    } else if (
      !/^\d+$/.test(size) ||
      Number(size) < 1 ||
      Number(size) > PRICE_OPTION_LIMITS.maxGuestsPerUnit
    ) {
      errors.maxGuestsPerUnit = `Max guests per unit must be a whole number from 1 to ${PRICE_OPTION_LIMITS.maxGuestsPerUnit}`
    }
  }

  const sortOrder = values.sortOrder.trim()
  if (sortOrder === "" || !INTEGER.test(sortOrder) || Math.abs(Number(sortOrder)) > PRICE_OPTION_LIMITS.sortOrderAbsMax) {
    errors.sortOrder = "Sort order must be a whole number"
  }

  return errors
}

/** The JSON body for create (POST) and update (PATCH). Call only after validation passed. */
export function priceOptionRequestBody(values: PriceOptionFormValues) {
  const perUnit = values.basis === "per_unit"
  return {
    label: values.label.trim(),
    description: values.description.trim() === "" ? null : values.description.trim(),
    basis: values.basis,
    unitLabel: perUnit ? values.unitLabel : null,
    maxGuestsPerUnit: perUnit ? Number(values.maxGuestsPerUnit) : null,
    price: Number(values.price),
    sortOrder: Number(values.sortOrder),
  }
}
