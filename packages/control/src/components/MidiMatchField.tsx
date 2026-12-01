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
  compact = false,
}: {
  label: string;
  value: MidiMatchValue | undefined;
  min: number;
  max: number;
  onChange: (value: MidiMatchValue) => void;
  compact?: boolean;
}) {
  const mode = matchMode(value);
  const fallback = Math.max(min, 0);
  const title = `How to match the MIDI ${label.toLowerCase()}`;
  const select = (
    <select
      value={mode}
      aria-label={`${label} match`}
      title={title}
      onChange={(event) => {
        const next = event.target.value;
        if (next === "any") onChange(null);
        else if (next === "none") onChange("none");
        else onChange(typeof value === "number" ? value : fallback);
      }}
    >
      <option value="any">Any</option>
      <option value="none">{compact ? "None" : "No value"}</option>
      <option value="value">{compact ? "=" : "Equals"}</option>
    </select>
  );
  const numeric = mode === "value" && (
    <input
      type="number"
      min={min}
      max={max}
      aria-label={`${label} value`}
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
  );

  if (compact) {
    return (
      <span className="midi-match-field compact" title={title}>
        <span className="midi-match-label">{label}</span>
        {select}
        {numeric}
      </span>
    );
  }

  return (
    <label>
      {label}
      <span className="midi-match-field">
        {select}
        {numeric}
      </span>
    </label>
  );
}
