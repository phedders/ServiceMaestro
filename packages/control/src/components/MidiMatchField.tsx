import type { MidiMatchValue } from "@sm/shared";

function matchMode(value: MidiMatchValue | undefined): "any" | "none" | "value" {
  if (value === "none") return "none";
  if (typeof value === "number") return "value";
  return "any";
}

export function MidiMatchField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: MidiMatchValue | undefined;
  min: number;
  max: number;
  onChange: (value: MidiMatchValue) => void;
}) {
  const mode = matchMode(value);
  const fallback = Math.max(min, 0);
  return (
    <label>
      {label}
      <span className="midi-match-field">
        <select
          value={mode}
          aria-label={`${label} match`}
          title={`How to match the MIDI ${label.toLowerCase()}`}
          onChange={(event) => {
            const next = event.target.value;
            if (next === "any") onChange(null);
            else if (next === "none") onChange("none");
            else onChange(typeof value === "number" ? value : fallback);
          }}
        >
          <option value="any">Any</option>
          <option value="none">No value</option>
          <option value="value">Equals</option>
        </select>
        {mode === "value" && (
          <input
            type="number"
            min={min}
            max={max}
            value={typeof value === "number" ? value : fallback}
            onChange={(event) => {
              if (!event.target.value.trim()) {
                onChange(null);
                return;
              }
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed)) onChange(Math.trunc(parsed));
            }}
          />
        )}
      </span>
    </label>
  );
}
