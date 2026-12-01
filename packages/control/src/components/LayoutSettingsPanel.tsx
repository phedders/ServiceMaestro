import { useState } from "react";
import type { LayoutConfig, LayoutState, LayoutPageId } from "@sm/shared";
import { api, ApiError } from "../api";

export const LAYOUT_PAGE_LABELS: Record<LayoutPageId, string> = {
  live: "Live control",
  setlists: "Set lists",
  songs: "Songs",
  images: "Images",
  bible: "Bible",
  reports: "Reports",
  churchsuite: "ChurchSuite",
  help: "Help",
};

function orderKey(config: LayoutConfig): string {
  return config.navOrder.join(",");
}

export function LayoutSettingsPanel({
  layout,
  draft,
  notify,
  onSaved,
  onDiscard,
}: {
  layout: LayoutState;
  draft: LayoutConfig | null;
  notify: (text: string, kind?: "info" | "error") => void;
  onSaved: (state: LayoutState) => void;
  onDiscard: () => void;
}) {
  const [saving, setSaving] = useState<"local" | "shared" | null>(null);
  const current = draft ?? layout.config;
  const changed = Boolean(draft && orderKey(draft) !== orderKey(layout.config));
  const moved = current.navOrder
    .map((id, index) => {
      const previous = layout.config.navOrder.indexOf(id);
      return previous >= 0 && previous !== index
        ? `${LAYOUT_PAGE_LABELS[id]} ${previous + 1} → ${index + 1}`
        : null;
    })
    .filter((entry): entry is string => Boolean(entry));

  async function save(target: "local" | "shared") {
    setSaving(target);
    try {
      const state = await api.saveInterfaceLayout(target, current);
      onSaved(state);
      notify(
        target === "shared"
          ? "Navigation layout saved to the shared layout config"
          : "Navigation layout saved locally",
      );
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save the navigation layout",
        "error",
      );
    } finally {
      setSaving(null);
    }
  }

  return (
    <section className="panel" id="settings-layout">
      <div className="panel-heading">
        <div>
          <h2>Interface layout</h2>
          <p className="muted">
            Reorder the main navigation tabs from layout mode, then review and save the result
            here. Current source: <strong>{layout.source}</strong>.
          </p>
        </div>
      </div>
      {draft ? (
        <>
          <p className={changed ? "banner warning" : "hint"}>
            {changed
              ? `${moved.length} navigation tab${moved.length === 1 ? "" : "s"} changed.`
              : "The draft matches the saved layout."}
          </p>
          <ol className="layout-change-list">
            {current.navOrder.map((id) => {
              const previous = layout.config.navOrder.indexOf(id);
              const position = current.navOrder.indexOf(id);
              const isMoved = previous >= 0 && previous !== position;
              return (
                <li key={id} className={isMoved ? "moved" : ""}>
                  <span>{LAYOUT_PAGE_LABELS[id]}</span>
                  <span className="muted">
                    {isMoved
                      ? `was ${previous + 1}, now ${position + 1}`
                      : `position ${position + 1}`}
                  </span>
                </li>
              );
            })}
          </ol>
          {moved.length > 0 && (
            <p className="hint">Changes: {moved.join(" · ")}</p>
          )}
          <div className="button-row">
            <button
              type="button"
              className="button primary"
              onClick={() => void save("local")}
              disabled={saving !== null || !changed}
              title="Save this navigation order only on this server"
            >
              {saving === "local" ? "Saving…" : "Save locally"}
            </button>
            <button
              type="button"
              className="button"
              onClick={() => void save("shared")}
              disabled={saving !== null || !changed}
              title="Save this navigation order to the shared layout config"
            >
              {saving === "shared" ? "Saving…" : "Save shared"}
            </button>
            <button
              type="button"
              className="button ghost"
              onClick={onDiscard}
              disabled={saving !== null}
            >
              Discard draft
            </button>
          </div>
        </>
      ) : (
        <>
          <ol className="layout-change-list">
            {layout.config.navOrder.map((id, index) => (
              <li key={id}>
                <span>{LAYOUT_PAGE_LABELS[id]}</span>
                <span className="muted">position {index + 1}</span>
              </li>
            ))}
          </ol>
          <p className="hint">
            Use the layout-mode button in the navigation bar to drag tabs into a new order. The
            draft appears here when you finish.
          </p>
        </>
      )}
    </section>
  );
}
