import { forwardRef, useMemo, useState } from "react"
import type { KeyboardEvent } from "react"

type RegionComboboxProps = {
  value: string
  options: string[]
  placeholder?: string
  onChange: (value: string) => void
  onFormKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
}

const getRank = (option: string, query: string) => {
  const normalizedOption = option.toLowerCase()
  const normalizedQuery = query.toLowerCase()

  if (!normalizedQuery) return 3
  if (normalizedOption === normalizedQuery) return 0
  if (normalizedOption.startsWith(normalizedQuery)) return 1
  if (normalizedOption.includes(normalizedQuery)) return 2

  return 4
}

const RegionCombobox = forwardRef<HTMLInputElement, RegionComboboxProps>(
  ({ value, options, placeholder = "region", onChange, onFormKeyDown }, ref) => {
    const [isOpen, setIsOpen] = useState(false)
    const [highlightedIndex, setHighlightedIndex] = useState(0)

    const filteredOptions = useMemo(() => {
      const query = value.trim().toLowerCase()

      return options
        .filter((option) => !query || option.toLowerCase().includes(query))
        .sort((first, second) => {
          const rankDifference = getRank(first, query) - getRank(second, query)
          return rankDifference || first.localeCompare(second)
        })
    }, [options, value])

    const selectOption = (option: string) => {
      onChange(option)
      setIsOpen(false)
      setHighlightedIndex(0)
    }

    const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "ArrowDown") {
        event.preventDefault()
        setIsOpen(true)
        setHighlightedIndex((current) =>
          filteredOptions.length ? (current + 1) % filteredOptions.length : 0
        )
        return
      }

      if (event.key === "ArrowUp" && isOpen) {
        event.preventDefault()
        setHighlightedIndex((current) =>
          filteredOptions.length
            ? (current - 1 + filteredOptions.length) % filteredOptions.length
            : 0
        )
        return
      }

      if (event.key === "Enter" && isOpen && filteredOptions[highlightedIndex]) {
        event.preventDefault()
        selectOption(filteredOptions[highlightedIndex])
        return
      }

      if (event.key === "Escape") {
        setIsOpen(false)
        return
      }

      onFormKeyDown?.(event)
    }

    return (
      <div className="relative">
        <input
          ref={ref}
          className="input pr-10"
          placeholder={placeholder}
          value={value}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={`${placeholder}-region-options`}
          onChange={(event) => {
            onChange(event.target.value)
            setIsOpen(true)
            setHighlightedIndex(0)
          }}
          onFocus={() => setIsOpen(true)}
          onBlur={() => {
            window.setTimeout(() => setIsOpen(false), 150)
          }}
          onKeyDown={handleKeyDown}
        />

        {isOpen && (
          <div
            id={`${placeholder}-region-options`}
            role="listbox"
            className="absolute left-0 right-0 z-20 -mt-2 max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-xl"
          >
            {filteredOptions.length ? (
              filteredOptions.map((option, index) => (
                <button
                  key={option}
                  type="button"
                  role="option"
                  aria-selected={index === highlightedIndex}
                  className={`block w-full px-3 py-2 text-left text-sm ${
                    index === highlightedIndex
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-gray-700 hover:bg-gray-50"
                  }`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectOption(option)}
                >
                  {option}
                </button>
              ))
            ) : (
              <div className="px-3 py-2 text-sm text-gray-500">No matching regions</div>
            )}
          </div>
        )}
      </div>
    )
  }
)

export default RegionCombobox
