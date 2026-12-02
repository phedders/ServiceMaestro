import type { IntegrationPlacement } from "@sm/shared";

const PLACEMENTS: Array<{
  id: IntegrationPlacement;
  label: string;
  title: string;
}> = [
  {
    id: "live",
    label: "Live",
    title: "Show these controls on the Live control page",
  },
  {
    id: "automate",
    label: "Automate",
    title: "Show these controls on the Automate page",
  },
  {
    id: "self",
    label: "Self page",
    title: "Show these controls on this integration's own page",
  },
];

export function IntegrationPlacementPicker({
  value,
  onChange,
}: {
  value: IntegrationPlacement[];
  onChange: (value: IntegrationPlacement[]) => void;
}) {
  function toggle(id: IntegrationPlacement) {
    onChange(
      value.includes(id)
        ? value.filter((entry) => entry !== id)
        : [...value, id],
    );
  }

  return (
    <div className="placement-picker" role="group" aria-label="Show controls in">
      <span className="placement-picker-label">Show in</span>
      {PLACEMENTS.map((placement) => {
        const active = value.includes(placement.id);
        return (
          <button
            key={placement.id}
            type="button"
            className={`button small ${active ? "primary" : "ghost"}`}
            aria-pressed={active}
            onClick={() => toggle(placement.id)}
            title={placement.title}
          >
            {placement.label}
          </button>
        );
      })}
    </div>
  );
}
