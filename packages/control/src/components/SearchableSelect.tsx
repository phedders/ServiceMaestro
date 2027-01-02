import { useState } from "react";
import { normalizeSearchText } from "@sm/shared";

export interface SearchableSelectOption {
  value: string;
  label: string;
  searchText?: string;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "Choose…",
  searchPlaceholder = "Search media…",
  title,
  disabled = false,
  onFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  title?: string;
  disabled?: boolean;
  onFocus?: () => void;
}) {
  const [query, setQuery] = useState("");
  const normalizedQuery = normalizeSearchText(query.trim());
  const allOptions =
    value && !options.some((option) => option.value === value)
      ? [{ value, label: value }, ...options]
      : options;
  const matchedOptions = normalizedQuery
    ? allOptions.filter((option) =>
        normalizeSearchText(`${option.searchText ?? option.label}`).includes(
          normalizedQuery,
        ),
      )
    : allOptions;
  const visibleOptions =
    value && !matchedOptions.some((option) => option.value === value)
      ? [{ value, label: allOptions.find((option) => option.value === value)?.label ?? value }, ...matchedOptions]
      : matchedOptions;
  const hasMatch =
    !normalizedQuery ||
    allOptions.some((option) =>
      normalizeSearchText(`${option.searchText ?? option.label}`).includes(
        normalizedQuery,
      ),
    );

  return (
    <div className="searchable-select">
      <input
        type="search"
        className="searchable-select-filter"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={searchPlaceholder}
        disabled={disabled}
        onFocus={onFocus}
        aria-label={title ? `Filter ${title}` : "Filter media"}
      />
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setQuery("");
        }}
        title={title}
        disabled={disabled}
        onFocus={onFocus}
      >
        <option value="">{placeholder}</option>
        {visibleOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {!hasMatch && (
        <span className="searchable-select-empty">
          No media matches “{query.trim()}”
        </span>
      )}
    </div>
  );
}
