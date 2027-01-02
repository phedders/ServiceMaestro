import { useEffect, useState } from "react";
import type {
  SetlistDetail,
  SetlistRevisionDetail,
  SetlistRevisionInfo,
} from "@sm/shared";
import { api, ApiError } from "../api";
import { compactDateTime } from "../service-date";

const CHANGE_LABELS = {
  added: "Added since this revision",
  removed: "Removed since this revision",
  changed: "Changed since this revision",
  moved: "Moved since this revision",
} as const;

const CHANGE_ORDER: Array<keyof typeof CHANGE_LABELS> = [
  "added",
  "removed",
  "changed",
  "moved",
];

export function RevisionDialog({
  setlistId,
  revision,
  canApplyLive,
  onClose,
  onReverted,
  notify,
}: {
  setlistId: string;
  revision: SetlistRevisionInfo;
  canApplyLive: boolean;
  onClose: () => void;
  onReverted: (setlist: SetlistDetail) => void;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const [detail, setDetail] = useState<SetlistRevisionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmingRevert, setConfirmingRevert] = useState(false);
  const [reverting, setReverting] = useState(false);
  const [liveMode, setLiveMode] = useState<"now" | "after-current" | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .revision(setlistId, revision.id)
      .then((result) => {
        if (!cancelled) setDetail(result);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof ApiError
              ? loadError.message
              : "Could not load this revision",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [setlistId, revision.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !reverting && !liveMode) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, reverting, liveMode]);

  async function revert() {
    setReverting(true);
    try {
      const result = await api.revertRevision(setlistId, revision.id);
      notify(`Set list reverted to revision ${revision.revisionNo}`);
      onReverted(result.setlist);
      onClose();
    } catch (revertError) {
      notify(
        revertError instanceof ApiError
          ? revertError.message
          : "Could not revert this revision",
        "error",
      );
    } finally {
      setReverting(false);
    }
  }

  async function applyLive(mode: "now" | "after-current") {
    setLiveMode(mode);
    try {
      await api.applyLive({ revisionId: revision.id, mode });
      notify(
        `Revision ${revision.revisionNo} loaded ${
          mode === "now" ? "live now" : "after the current item"
        }`,
      );
      onClose();
    } catch (applyError) {
      notify(
        applyError instanceof ApiError
          ? applyError.message
          : "Could not load this revision into the live session",
        "error",
      );
    } finally {
      setLiveMode(null);
    }
  }

  const busy = reverting || liveMode != null;
  const diff = detail?.diff ?? [];

  return (
    <div
      className="alt-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="alt-modal revision-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Revision ${revision.revisionNo}`}
      >
        <div className="alt-modal-heading">
          <div>
            <h3>Revision {revision.revisionNo}</h3>
            <p className="muted">
              Published {compactDateTime(revision.createdAt)}
              {revision.createdBy ? ` by ${revision.createdBy}` : ""}.
            </p>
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

        {error ? (
          <p className="error-text">{error}</p>
        ) : !detail ? (
          <p className="muted">Loading revision…</p>
        ) : (
          <>
            <div className="revision-stats">
              <div className="revision-stat">
                <strong>{detail.stats.itemCount}</strong>
                <span>items</span>
              </div>
              <div className="revision-stat">
                <strong>{detail.stats.songCount}</strong>
                <span>songs</span>
              </div>
              <div className="revision-stat">
                <strong>{detail.stats.textCount}</strong>
                <span>text</span>
              </div>
              <div className="revision-stat">
                <strong>{detail.stats.mediaCount}</strong>
                <span>media</span>
              </div>
              <div className="revision-stat">
                <strong>{detail.stats.uniqueSongCount}</strong>
                <span>unique songs</span>
              </div>
              <div className="revision-stat">
                <strong>{detail.stats.pageCount}</strong>
                <span>pages</span>
              </div>
            </div>
            <p className="hint revision-current-summary">
              Current set list: {detail.currentStats.itemCount} items ·{" "}
              {detail.currentStats.songCount} songs · {detail.currentStats.pageCount}{" "}
              pages.
            </p>

            <section className="revision-section">
              <h4>Diff against the current set list</h4>
              {diff.length ? (
                <div className="revision-diff">
                  {CHANGE_ORDER.map((change) => {
                    const entries = diff.filter(
                      (entry) => entry.change === change,
                    );
                    if (!entries.length) return null;
                    return (
                      <div className={`revision-diff-group ${change}`} key={change}>
                        <h5>
                          {CHANGE_LABELS[change]}
                          <span>{entries.length}</span>
                        </h5>
                        <ul>
                          {entries.map((entry) => (
                            <li
                              key={`${change}:${entry.itemId ?? entry.title}:${entry.currentPosition ?? entry.revisionPosition}`}
                            >
                              <span className={`revision-kind ${entry.kind}`}>
                                {entry.kind === "song"
                                  ? "Song"
                                  : entry.kind === "bible"
                                    ? "Bible"
                                    : entry.kind === "text"
                                      ? "Text"
                                      : entry.kind === "image"
                                        ? "Image"
                                        : entry.kind === "image_list"
                                          ? "Images"
                                          : "Tarp"}
                              </span>
                              <span className="revision-item-title">
                                {entry.title}
                              </span>
                              {entry.fields.length > 0 && (
                                <span className="revision-fields">
                                  {entry.fields.join(", ")}
                                </span>
                              )}
                              <span className="revision-position">
                                {entry.revisionPosition != null
                                  ? `was ${entry.revisionPosition + 1}`
                                  : "new"}
                                {entry.currentPosition != null
                                  ? ` · now ${entry.currentPosition + 1}`
                                  : " · removed"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="muted">
                  This revision matches the current set list exactly.
                </p>
              )}
            </section>

            {canApplyLive && (
              <section className="revision-section">
                <h4>Apply this revision live</h4>
                <div className="revision-actions">
                  <button
                    type="button"
                    className="button"
                    onClick={() => void applyLive("now")}
                    disabled={busy}
                    title="Replace the live queue with this revision"
                  >
                    {liveMode === "now" ? "Loading…" : "Load live now"}
                  </button>
                  <button
                    type="button"
                    className="button ghost"
                    onClick={() => void applyLive("after-current")}
                    disabled={busy}
                    title="Apply this revision after the current live item"
                  >
                    {liveMode === "after-current"
                      ? "Queueing…"
                      : "Load after current item"}
                  </button>
                </div>
              </section>
            )}

            <section className="revision-section revision-revert">
              <h4>Revert</h4>
              {confirmingRevert ? (
                <div className="revision-confirm">
                  <p>
                    Revert the set list to revision {revision.revisionNo}? Items
                    added since then are removed and items removed since then are
                    restored. The live session is not changed until you publish
                    or load this revision.
                  </p>
                  <div className="revision-actions">
                    <button
                      type="button"
                      className="button danger"
                      onClick={() => void revert()}
                      disabled={busy}
                    >
                      {reverting
                        ? "Reverting…"
                        : `Revert set list to revision ${revision.revisionNo}`}
                    </button>
                    <button
                      type="button"
                      className="button ghost"
                      onClick={() => setConfirmingRevert(false)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="button ghost danger-text"
                  onClick={() => setConfirmingRevert(true)}
                  disabled={busy || !diff.length}
                  title={
                    diff.length
                      ? "Replace the current set list with this revision"
                      : "This revision already matches the current set list"
                  }
                >
                  Revert set list to this revision
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
