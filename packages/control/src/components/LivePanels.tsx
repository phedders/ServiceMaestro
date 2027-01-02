import { useState } from "react";
import type { LivePage, LiveState, PageSplitInfo, TextFormat } from "@sm/shared";
import { PageEditDialog } from "./PageEditDialog";
import { PageSplitDialog } from "./PageSplitDialog";

export function PageList({
  live,
  onCommand,
  fullscreen = true,
}: {
  live: LiveState;
  onCommand: (payload: Record<string, unknown>) => void;
  fullscreen?: boolean;
}) {
  const [editing, setEditing] = useState<LivePage | null>(null);
  const [splitEditing, setSplitEditing] = useState<{
    pageNumber: number;
    itemIndex: number;
    pageIndex: number;
    split: PageSplitInfo;
  } | null>(null);
  const queued = live.queuedItemIndex != null;
  const pages = queued ? live.queuedPages ?? [] : live.pages;
  const currentPage = queued ? 0 : live.pageIndex;
  if (!pages.length) {
    return <p className="muted">{queued ? "Queued item has no pages." : "No pages in the current item."}</p>;
  }

  const isStale = (page: LivePage): boolean => {
    if (queued) {
      return Boolean(live.queuedOutOfDatePages?.includes(page.index));
    }
    if (live.pagesOutOfDate && page.index === currentPage) return true;
    return Boolean(live.outOfDatePages?.includes(page.index));
  };

  const isEditable = (page: LivePage): boolean =>
    page.itemIndex != null &&
    page.itemIndex >= 0 &&
    page.source != null &&
    (page.itemKind === "song" || page.itemKind === "text" || page.itemKind === "bible");

  return (
    <>
      <div className={`page-list ${fullscreen ? "fullscreen-version" : ""}`}>
        {pages.map((page) => {
          const stale = isStale(page);
          const editable = isEditable(page);
          const itemKind =
            page.itemKind ?? live.items[page.itemIndex ?? -1]?.kind ?? null;
          const editPage = { ...page, itemKind: itemKind ?? page.itemKind };
          const canSplit = Boolean(
            page.split && page.itemIndex != null && page.itemIndex >= 0,
          );
          return (
            <div
              className={`page-row-wrap ${canSplit ? "has-split" : ""}`}
              key={page.index}
            >
              <button
                className={`page-row ${page.index === currentPage ? "current" : ""} ${
                  stale ? "stale" : ""
                } ${editable ? "has-edit" : ""} ${canSplit ? "has-split" : ""}`}
                onClick={() => onCommand({ type: "goto", pageIndex: page.index })}
                title={
                  stale
                    ? `This page has an edit waiting. Click to reload page ${page.index + 1}.`
                    : live.pagesOutOfDate && page.index === currentPage
                      ? `Pages are out of date after a lines/page change. Click to reload page ${page.index + 1}.`
                      : `Show page ${page.index + 1}`
                }
              >
                <span className="page-meta">
                  <span className="page-number">{page.index + 1}</span>
                  {page.section && (
                    <strong className="page-section">{page.section}</strong>
                  )}
                </span>
                <span className="page-text" dangerouslySetInnerHTML={{ __html: page.html }} />
                {stale && (
                  <span className="page-stale-icon" aria-hidden="true">
                    ↻
                  </span>
                )}
              </button>
              {canSplit && page.split && page.itemIndex != null && page.itemIndex >= 0 && (
                <button
                  type="button"
                  className="page-split"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSplitEditing({
                      pageNumber: (page.sourcePageIndex ?? page.index) + 1,
                      itemIndex: page.itemIndex!,
                      pageIndex: page.sourcePageIndex ?? page.index,
                      split: page.split!,
                    });
                  }}
                  title={`Split page controls for page ${page.index + 1}`}
                  aria-label={`Split page controls for page ${page.index + 1}`}
                >
                  ⧉
                </button>
              )}
              <button
                type="button"
                className="page-edit"
                disabled={!editable}
                onClick={() => {
                  if (editable) setEditing(editPage);
                }}
                title={
                  editable
                    ? `Edit page ${page.index + 1}`
                    : "This page type cannot be edited here"
                }
                aria-label={`Edit page ${page.index + 1}`}
              >
                ✎
              </button>
            </div>
          );
        })}
      </div>
      {splitEditing && (
        <PageSplitDialog
          pageNumber={splitEditing.pageNumber}
          split={splitEditing.split}
          onClose={() => setSplitEditing(null)}
          onExpandedChange={(expanded) => {
            setSplitEditing((current) =>
              current
                ? { ...current, split: { ...current.split, expanded } }
                : current,
            );
            onCommand({
              type: "setPageSplit",
              itemIndex: splitEditing.itemIndex,
              groupIndex: splitEditing.split.groupIndex,
              pageIndex: splitEditing.pageIndex,
              expanded,
            });
          }}
          onModeChange={(mode) => {
            setSplitEditing((current) =>
              current ? { ...current, split: { ...current.split, mode } } : current,
            );
            onCommand({
              type: "setPageSplit",
              itemIndex: splitEditing.itemIndex,
              groupIndex: splitEditing.split.groupIndex,
              pageIndex: splitEditing.pageIndex,
              mode,
            });
          }}
        />
      )}
      {editing && (
        <PageEditDialog
          page={editing}
          canSaveToSetlist={Boolean(live.setlistId)}
          onClose={() => setEditing(null)}
          onSave={(target, source, format: TextFormat) => {
            onCommand({
              type: "editPage",
              itemIndex: editing.itemIndex,
              pageIndex: editing.sourcePageIndex ?? editing.index,
              source,
              format,
              target,
            });
          }}
          onDelete={(target) => {
            onCommand({
              type: "deletePage",
              itemIndex: editing.itemIndex,
              pageIndex: editing.sourcePageIndex ?? editing.index,
              target,
            });
          }}
        />
      )}
    </>
  );
}

export function ItemList({ live, onCommand }: { live: LiveState; onCommand: (payload: Record<string, unknown>) => void }) {
  if (!live.items.length) {
    return <p className="muted">No items in the current session.</p>;
  }
  const currentItem = live.queuedItemIndex ?? live.itemIndex;
  return (
    <div className="item-list">
      {live.items.map((item) => {
        const queueItem = () =>
          onCommand({ type: "queueItem", itemIndex: item.index });
        const appendItem = () =>
          onCommand({ type: "appendItem", itemIndex: item.index });
        const previewAvailable =
          item.index === live.queuedItemIndex && Boolean(live.queuedPages?.length);
        return (
          <div
            key={item.index}
            className={`item-row ${item.index === currentItem ? "current" : ""}`}
            onClick={queueItem}
          >
            <button
              className="item-row-main"
              onClick={(event) => {
                event.stopPropagation();
                queueItem();
              }}
              title="Queue this item's page list"
            >
              <span className="item-icon">
                {item.kind === "song"
                  ? "♫"
                  : item.kind === "bible"
                    ? "✝"
                    : item.kind === "image"
                      ? "▣"
                      : item.kind === "image_list"
                        ? "▦"
                        : item.kind === "tarp"
                          ? "✦"
                          : "T"}
              </span>
              <span className="item-title-group">
                <span className="item-title">{item.title}</span>
                {item.backingTrackType && (
                  <span
                    className={`backing-badge ${item.backingTrackType}`}
                    title={`${item.backingTrackType === "audio" ? "Audio" : "Video"} backing track enabled`}
                  >
                    {item.backingTrackType}
                  </span>
                )}
              </span>
              {item.notes && <span className="item-notes">{item.notes}</span>}
            </button>
            {previewAvailable && (
              <button
                type="button"
                className={`item-preview ${live.stagePreview ? "active" : ""}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onCommand({ type: "stagePreview" });
                }}
                title={
                  live.stagePreview
                    ? "Hide the queued item preview"
                    : `Preview ${item.title} on outputs with Show previews enabled`
                }
                aria-label={`Preview ${item.title}`}
                aria-pressed={live.stagePreview}
              >
                Preview
              </button>
            )}
            <button
              className="item-live"
              onClick={(event) => {
                event.stopPropagation();
                onCommand({ type: "goto", itemIndex: item.index });
              }}
              title={`Take ${item.title} live from its first page`}
              aria-label={`Take ${item.title} live`}
            >
              Live
            </button>
            <button
              className="item-append"
              onClick={(event) => {
                event.stopPropagation();
                appendItem();
              }}
              title="Append this item's pages to the current live queue"
              aria-label={`Append ${item.title} pages to the live queue`}
            >
              +
            </button>
          </div>
        );
      })}
    </div>
  );
}
