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

const EXTRA_PAGE_LABELS: Record<string, string> = {
  settings: "Settings",
  outputs: "Outputs",
  users: "Users",
  tarp: "Tarp",
  backgrounds: "Backgrounds",
  stingers: "Stingers",
  dedupe: "Duplicates",
  archives: "Archives",
  account: "My account",
  mqtt: "MQTT",
};

function pageLabel(page: string): string {
  return (
    LAYOUT_PAGE_LABELS[page as LayoutPageId] ??
    EXTRA_PAGE_LABELS[page] ??
    page
  );
}

function pageChanges(
  saved: LayoutConfig,
  draft: LayoutConfig | null,
): Array<{ page: string; count: number }> {
  if (!draft) return [];
  const pages = new Set([
    ...Object.keys(saved.pages ?? {}),
    ...Object.keys(draft.pages ?? {}),
  ]);
  const changes: Array<{ page: string; count: number }> = [];
  for (const page of pages) {
    const before = saved.pages?.[page] ?? {};
    const after = draft.pages?.[page] ?? {};
    const containers = new Set([...Object.keys(before), ...Object.keys(after)]);
    let count = 0;
    for (const container of containers) {
      if (JSON.stringify(before[container] ?? []) !== JSON.stringify(after[container] ?? [])) {
        count += 1;
      }
    }
    if (count) changes.push({ page, count });
  }
  return changes.sort((a, b) => pageLabel(a.page).localeCompare(pageLabel(b.page)));
}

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
  const navChanged = Boolean(draft && orderKey(draft) !== orderKey(layout.config));
  const pageLayoutChanges = pageChanges(layout.config, draft);
  const changed = navChanged || pageLayoutChanges.length > 0;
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
              ? [
                  navChanged
                    ? `${moved.length} navigation tab${moved.length === 1 ? "" : "s"} changed`
                    : "",
                  pageLayoutChanges.length
                    ? `${pageLayoutChanges.length} page${
                        pageLayoutChanges.length === 1 ? "" : "s"
                      } reordered`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")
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
            <p className="hint">Navigation changes: {moved.join(" · ")}</p>
          )}
          {pageLayoutChanges.length > 0 && (
            <ul className="layout-page-change-list">
              {pageLayoutChanges.map((change) => (
                <li key={change.page}>
                  <span>{pageLabel(change.page)}</span>
                  <span className="muted">
                    {change.count} container{change.count === 1 ? "" : "s"} reordered
                  </span>
                </li>
              ))}
            </ul>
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
