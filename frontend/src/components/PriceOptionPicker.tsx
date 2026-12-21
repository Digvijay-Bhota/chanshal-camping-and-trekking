import { formatRupees, optionCapacityText, optionUnitText, type PriceOption } from "../utils/pricing"

type PriceOptionPickerProps = {
  options: PriceOption[]
  selectedId: number
  onSelect: (id: number) => void
}

/**
 * The price options of a property as radio cards. A real radio input sits inside each card
 * (visually hidden), so the group has arrow-key navigation and a screen reader announces
 * "label, radio, 1 of 2". The card shows the focus ring and the selected state.
 */
export default function PriceOptionPicker({ options, selectedId, onSelect }: PriceOptionPickerProps) {
  return (
    <fieldset>
      <legend className="block text-sm font-semibold mb-2 text-gray-700 dark:text-gray-200">
        Choose a price option
      </legend>
      <div className="space-y-3">
        {options.map(option => {
          const selected = option.id === selectedId
          const capacity = optionCapacityText(option)
          return (
            <label
              key={option.id}
              className={`relative block min-h-[44px] cursor-pointer rounded-xl border-2 p-4 transition
                focus-within:ring-2 focus-within:ring-green-600 focus-within:ring-offset-2
                dark:focus-within:ring-green-400 dark:focus-within:ring-offset-gray-800
                ${
                  selected
                    ? "border-green-700 bg-green-50 dark:border-green-500 dark:bg-green-950/40"
                    : "border-gray-300 bg-white hover:border-gray-400 dark:border-gray-600 dark:bg-gray-700 dark:hover:border-gray-500"
                }`}
            >
              <input
                type="radio"
                name="price-option"
                value={option.id}
                checked={selected}
                onChange={() => onSelect(option.id)}
                className="sr-only"
              />
              <span className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                    selected ? "border-green-700 dark:border-green-400" : "border-gray-500 dark:border-gray-400"
                  }`}
                >
                  {selected && <span className="h-2.5 w-2.5 rounded-full bg-green-700 dark:bg-green-400" />}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-gray-900 dark:text-white">{option.label}</span>
                  {option.description && (
                    <span className="mt-0.5 block text-sm text-gray-700 dark:text-gray-300">
                      {option.description}
                    </span>
                  )}
                  <span className="mt-1 block font-bold text-green-800 dark:text-green-400">
                    {formatRupees(option.price)}{" "}
                    <span className="text-sm font-normal text-gray-700 dark:text-gray-300">
                      {optionUnitText(option)}
                      {capacity ? `, ${capacity}` : ""}
                    </span>
                  </span>
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
