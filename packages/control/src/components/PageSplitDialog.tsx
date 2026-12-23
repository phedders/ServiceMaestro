import { useEffect } from "react";
import type { PageSplitInfo, PageSplitMode } from "@sm/shared";

const MODE_OPTIONS: Array<{
  value: PageSplitMode;
  label: string;
  description: string;
}> = [
  {
    value: "logical",
    label: "Logical (default)",
    description:
      "Prefer breaks after full stops, commas or semicolons, before capitalised lines or joining words such as And, So and Then.",
  },
  {
    value: "balanced",
    label: "Balanced",
    description: "Balance the size of the split pages.",
  },
  {
    value: "fill",
    label: "Fill first",
    description: "Put as many lines as fit into the first page, then fill the pages that follow.",
  },
];

export function PageSplitDialog({
  pageNumber,
  split,
  busy = false,
  onModeChange,
  onExpandedChange,
  onClose,
}: {
  pageNumber: number;
  split: PageSplitInfo;
  busy?: boolean;
  onModeChange: (mode: PageSplitMode) => void;
  onExpandedChange: (expanded: boolean) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="alt-backdrop page-split-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="alt-modal page-split-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Split controls for page ${pageNumber}`}
      >
        <div className="alt-modal-heading">
          <div>
            <h3>
              Split page {pageNumber}
              <span className="muted">
                {" "}
                · part {split.pageNumber} of {split.pageCount}
              </span>
            </h3>
            <p className="muted">Saved in this set list.</p>
          </div>
          <button className="button ghost small" onClick={onClose} title="Close split controls">
            Close
          </button>
        </div>

        <label className="checkbox page-split-expand">
          <input
            type="checkbox"
            checked={split.expanded}
            disabled={busy}
            onChange={(event) => onExpandedChange(event.target.checked)}
          />
          <span>
            <strong>Expand page</strong>
            <span className="hint">
              Allow only this page to exceed the current {split.maxLines} lines/page limit.
            </span>
          </span>
        </label>

        <div className="page-split-modes" role="radiogroup" aria-label="Split mode">
          {MODE_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={`page-split-mode ${split.mode === option.value ? "active" : ""}`}
            >
              <input
                type="radio"
                name={`page-split-mode-${split.groupIndex}`}
                value={option.value}
                checked={split.mode === option.value}
                disabled={busy}
                onChange={() => onModeChange(option.value)}
              />
              <span>
                <strong>{option.label}</strong>
                <span className="hint">{option.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
