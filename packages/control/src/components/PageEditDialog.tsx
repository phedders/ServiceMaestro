import { useEffect, useState } from "react";
import type { LivePage } from "@sm/shared";
import { api, ApiError } from "../api";

type PageEditTarget = "queue" | "setlist" | "source";

export function PageEditDialog({
  page,
  canSaveToSetlist,
  onSave,
  onDelete,
  onClose,
}: {
  page: LivePage;
  canSaveToSetlist: boolean;
  onSave: (target: PageEditTarget, source: string) => void;
  onDelete: (target: "queue" | "setlist") => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"source" | "rendered">("source");
  const [source, setSource] = useState(page.source ?? "");
  const [preview, setPreview] = useState(page.html);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const itemIndex = page.itemIndex;
  const itemKind = page.itemKind;
  const isBible = itemKind === "bible";
  const pageNumber = (page.sourcePageIndex ?? page.index) + 1;
  const sourceLabel = itemKind === "song" ? "song" : "text";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (mode !== "rendered" || itemIndex == null || itemIndex < 0) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .livePagePreview(itemIndex, source)
        .then((result) => {
          if (cancelled) return;
          setPreview(result.html);
          setPreviewError(null);
        })
        .catch((error) => {
          if (cancelled) return;
          setPreviewError(
            error instanceof ApiError ? error.message : "Could not render this page",
          );
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mode, source, itemIndex]);

  const save = (target: PageEditTarget) => {
    onSave(target, source);
    onClose();
  };

  const remove = (target: "queue" | "setlist") => {
    onDelete(target);
    onClose();
  };

  return (
    <div
      className="alt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="alt-modal page-edit-modal" role="dialog" aria-modal="true">
        <div className="alt-modal-heading">
          <div>
            <h3>Edit page {pageNumber}</h3>
            <p className="muted">
              Change this page without touching the rest of the item.
            </p>
          </div>
          <button className="button ghost small" onClick={onClose} title="Close without saving">
            Close
          </button>
        </div>

        <div className="page-edit-toolbar">
          <div className="page-edit-tabs" role="tablist" aria-label="Page editor view">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "source"}
              className={`button small ${mode === "source" ? "" : "ghost"}`}
              onClick={() => setMode("source")}
            >
              Raw source
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "rendered"}
              className={`button small ${mode === "rendered" ? "" : "ghost"}`}
              onClick={() => setMode("rendered")}
            >
              Rendered text
            </button>
          </div>
          <span className="hint">
            Saving marks this page for reload. Click its ↻ icon when you are ready to
            show it live.
          </span>
        </div>

        {mode === "source" ? (
          <textarea
            className="page-edit-source"
            value={source}
            onChange={(event) => setSource(event.target.value)}
            rows={18}
            spellCheck={false}
            placeholder={
              itemKind === "song"
                ? "[Chorus]\nAmazing grace, how sweet the sound"
                : "Enter the text for this page"
            }
          />
        ) : (
          <div className="page-edit-rendered-wrap">
            {previewError ? (
              <p className="error-text">{previewError}</p>
            ) : (
              <div
                className="page-edit-rendered page-text slide-inner"
                dangerouslySetInnerHTML={{ __html: preview }}
              />
            )}
          </div>
        )}

        <div className="page-edit-actions">
          {confirmingDelete ? (
            <div
              className="page-edit-delete-confirm"
              role="group"
              aria-label="Delete page options"
            >
              <span className="hint">Delete page {pageNumber}?</span>
              <button
                type="button"
                className="button danger small"
                onClick={() => remove("queue")}
                title="Remove this page from the live queue only"
              >
                Delete in queue
              </button>
              <button
                type="button"
                className="button danger small"
                onClick={() => remove("setlist")}
                disabled={!canSaveToSetlist}
                title={
                  canSaveToSetlist
                    ? isBible
                      ? "Remove this page from the set-list item's cached Bible pages"
                      : "Remove this page from the set-list item as well"
                    : "Start this session from a set list to delete it there"
                }
              >
                Delete in setlist
              </button>
              <button
                type="button"
                className="button ghost small"
                onClick={() => setConfirmingDelete(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="button ghost danger-text page-edit-delete"
                onClick={() => setConfirmingDelete(true)}
                title="Delete this page from the queue or the set list"
              >
                Delete page
              </button>
              <button
                type="button"
                className="button ghost"
                onClick={() => save("queue")}
                title="Save in queue — save in the current page queue only."
              >
                Save in queue
              </button>
              <button
                type="button"
                className="button ghost"
                onClick={() => save("setlist")}
                disabled={!canSaveToSetlist}
                title={
                  canSaveToSetlist
                    ? isBible
                      ? "Save this edited page into the set-list item's cached Bible pages"
                      : "Save this page override on the set-list item"
                    : "Start this session from a set list to save there"
                }
              >
                {isBible ? "Save to cached pages" : "Save to setlist"}
              </button>
              {!isBible && (
                <button
                  type="button"
                  className="button"
                  onClick={() => save("source")}
                  disabled={!canSaveToSetlist}
                  title={
                    canSaveToSetlist
                      ? `Save this page override to the ${sourceLabel}`
                      : `Start this session from a set list to save to the ${sourceLabel}`
                  }
                >
                  Save to {sourceLabel}
                </button>
              )}
            </>
          )}
        </div>
        <p className="hint page-edit-save-hint">
          <strong>Save in queue</strong> — save in the current page queue only. If the set-list
          item is reloaded into the queue, the change is discarded.{" "}
          <strong>Delete in queue</strong> removes the page from this session;{" "}
          <strong>Delete in setlist</strong> also removes it from the set-list item.
          {isBible && (
            <>
              {" "}
              For Bible items, saving to the set list updates only this item&apos;s cached pages;
              changing the Bible passage later replaces those cached pages.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
