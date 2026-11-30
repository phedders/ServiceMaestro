import { useEffect } from "react";

export function ArchiveDeleteDialog({
  open,
  name,
  kind,
  busy,
  onArchive,
  onDelete,
  onClose,
}: {
  open: boolean;
  name?: string | null;
  kind: string;
  busy?: boolean;
  onArchive: () => void | Promise<void>;
  onDelete: () => void | Promise<void>;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  return (
    <div
      className="alt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="alt-modal archive-delete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-delete-title"
      >
        <div className="alt-modal-heading">
          <div>
            <h3 id="archive-delete-title">Archive or delete?</h3>
            <p className="muted">Archiving keeps the {kind} recoverable from Archives.</p>
          </div>
          <button
            className="button ghost small"
            onClick={onClose}
            disabled={busy}
            title="Close without changing anything"
          >
            Close
          </button>
        </div>
        <p className="archive-delete-message">
          Are you sure you want to delete this {kind}
          {name ? ` “${name}”` : ""}? It is normally better to archive it, so it can be restored
          later.
        </p>
        <div className="archive-delete-actions">
          <button
            className="button danger"
            onClick={() => void onDelete()}
            disabled={busy}
            title="Delete permanently. This cannot be undone."
          >
            {busy ? "Working…" : "Delete permanently"}
          </button>
          <button
            className="button primary"
            onClick={() => void onArchive()}
            disabled={busy}
            autoFocus
            title="Archive it instead; restore it later from Archives"
          >
            {busy ? "Working…" : "Archive (recommended)"}
          </button>
          <button
            className="button ghost"
            onClick={onClose}
            disabled={busy}
            title="Cancel"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
