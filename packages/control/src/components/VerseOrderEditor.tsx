import { useEffect, useMemo, useState, type DragEvent } from "react";
import {
  formatVerseOrder,
  parseVerseOrder,
  songPageNameCandidates,
  type VerseOrderSource,
} from "@sm/shared";
import { GripIcon, TrashIcon } from "./Icons";

const DRAG_TYPE = "application/x-sm-verse-order";

interface DragPayload {
  kind: "page" | "token";
  name: string;
  index?: number;
}

function readDragPayload(event: DragEvent<HTMLElement>): DragPayload | null {
  const raw =
    event.dataTransfer.getData(DRAG_TYPE) ||
    event.dataTransfer.getData("text/plain");
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DragPayload;
    if (parsed && (parsed.kind === "page" || parsed.kind === "token")) {
      return parsed;
    }
  } catch {
    // The text/plain fallback is a page name.
  }
  return { kind: "page", name: raw };
}

export function VerseOrderEditor({
  value,
  lyrics = "",
  pageNames: suppliedPageNames,
  onChange,
  label = "Verse order",
  hint,
  disabled = false,
  compact = false,
  showTextInput = true,
  source,
  savedOrders,
  onUseSavedOrder,
  onUseDefault,
  defaultActive = false,
  className = "",
}: {
  value: string | null;
  lyrics?: string;
  pageNames?: string[];
  onChange: (value: string | null) => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
  compact?: boolean;
  showTextInput?: boolean;
  source?: VerseOrderSource;
  savedOrders?: Array<{ id: string; name: string; order: string }>;
  onUseSavedOrder?: (order: string, name: string) => void;
  onUseDefault?: () => void;
  defaultActive?: boolean;
  className?: string;
}) {
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [draft, setDraft] = useState(() => parseVerseOrder(value));
  const tokens = draft;
  const pageNames = useMemo(
    () =>
      suppliedPageNames ??
      songPageNameCandidates(lyrics),
    [lyrics, suppliedPageNames],
  );
  const generated = source === "generated";
  const sourceLabel =
    source === "setlist"
      ? "Set-list override"
      : source === "song"
        ? "Song default"
        : source === "generated"
          ? "Generated from pages"
          : null;
  const currentKey = tokens.map((token) => token.toLowerCase()).join("\u0000");

  useEffect(() => {
    setDraft(parseVerseOrder(value));
  }, [value]);

  function apply(next: string[]): void {
    if (disabled) return;
    setDraft(next);
    onChange(formatVerseOrder(next));
  }

  function append(name: string): void {
    apply([...tokens, name]);
  }

  function remove(index: number): void {
    apply(tokens.filter((_, current) => current !== index));
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    if (disabled) return;
    const payload = readDragPayload(event);
    setDragging(null);
    if (!payload?.name) return;

    const chips = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("[data-verse-index]"),
    ];
    let index = tokens.length;
    for (const chip of chips) {
      const rect = chip.getBoundingClientRect();
      if (event.clientX < rect.left + rect.width / 2) {
        index = Number(chip.dataset.verseIndex ?? tokens.length);
        break;
      }
    }

    if (payload.kind === "token") {
      const from = payload.index ?? -1;
      if (from < 0 || from >= tokens.length) return;
      const next = [...tokens];
      const [moved] = next.splice(from, 1);
      if (!moved) return;
      if (from < index) index -= 1;
      next.splice(Math.max(0, Math.min(index, next.length)), 0, moved);
      apply(next);
      return;
    }

    const next = [...tokens];
    next.splice(Math.max(0, Math.min(index, next.length)), 0, payload.name);
    apply(next);
  }

  function startDrag(
    event: DragEvent<HTMLElement>,
    payload: DragPayload,
  ): void {
    if (disabled) {
      event.preventDefault();
      return;
    }
    setDragging(payload);
    event.dataTransfer.effectAllowed =
      payload.kind === "page" ? "copy" : "move";
    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload));
    event.dataTransfer.setData("text/plain", payload.name);
  }

  const hasSavedOptions = Boolean((savedOrders && savedOrders.length > 0) || onUseDefault);

  return (
    <div
      className={`verse-order-editor ${compact ? "compact" : ""} ${className}`.trim()}
    >
      <div className="verse-order-editor-heading">
        <span className="verse-order-heading-label">
          <span className="field-label">{label}</span>
          {sourceLabel && (
            <span className={`badge verse-source ${source ?? "none"}`}>
              {sourceLabel}
            </span>
          )}
        </span>
        {(!source || source === "setlist") && tokens.length > 0 && (
          <button
            type="button"
            className="verse-order-clear"
            onClick={() => apply([])}
            disabled={disabled}
            title="Remove every page from this verse order"
          >
            Clear
          </button>
        )}
      </div>

      <div
        className={`verse-order-dropzone ${tokens.length ? "" : "is-empty"} ${
          dragging ? "is-dragging" : ""
        } ${generated ? "is-generated" : ""}`.trim()}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect =
            dragging?.kind === "token" ? "move" : "copy";
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(null);
          }
        }}
        onDrop={handleDrop}
        aria-label={`${label} drop area`}
      >
        {tokens.length === 0 && (
          <span className="verse-order-empty">
            Drag page names here, or click a page name below.
          </span>
        )}
        {tokens.map((token, index) => {
          const known = pageNames.some(
            (name) => name.toLowerCase() === token.toLowerCase(),
          );
          return (
            <span
              key={`${index}:${token}`}
              className={`verse-order-chip ${known ? "" : "unknown"}`.trim()}
              draggable={!disabled}
              data-verse-index={index}
              onDragStart={(event) =>
                startDrag(event, { kind: "token", name: token, index })
              }
              onDragEnd={() => setDragging(null)}
              title={
                known
                  ? `Drag to reorder ${token}`
                  : `“${token}” is not a page name in these lyrics`
              }
            >
              <span className="verse-order-grip" aria-hidden="true">
                <GripIcon />
              </span>
              <span className="verse-order-chip-label">{token}</span>
              <button
                type="button"
                className="verse-order-remove"
                onClick={() => remove(index)}
                disabled={disabled}
                aria-label={`Remove ${token}`}
                title={`Remove ${token}`}
              >
                <TrashIcon />
              </button>
            </span>
          );
        })}
      </div>

      <div className="verse-order-palette" aria-label="Available page names">
        {pageNames.length ? (
          pageNames.map((name) => (
            <button
              key={name}
              type="button"
              className="verse-order-page"
              draggable={!disabled}
              onClick={() => append(name)}
              onDragStart={(event) =>
                startDrag(event, { kind: "page", name })
              }
              onDragEnd={() => setDragging(null)}
              disabled={disabled}
              title={`Add ${name} to the verse order`}
            >
              {name}
            </button>
          ))
        ) : (
          <span className="verse-order-no-pages">
            Add bracketed page names such as [Verse 1] and [Chorus] to the lyrics.
          </span>
        )}
      </div>

      {hasSavedOptions && (
        <div className="verse-order-saved">
          <div className="verse-order-options-heading">
            <span className="field-label">Verse order options</span>
            {hint && <span className="hint verse-order-hint">{hint}</span>}
          </div>
          <div className="verse-order-saved-list">
            {onUseDefault && (
              <button
                type="button"
                className={`verse-order-saved-item ${defaultActive ? "active" : ""}`.trim()}
                onClick={onUseDefault}
                disabled={disabled}
                title="Use the song default, or a generated order when the song has none"
              >
                <strong>Default</strong>
                <span>Song default / generated</span>
              </button>
            )}
            {(savedOrders ?? []).map((order) => {
              const key = parseVerseOrder(order.order)
                .map((token) => token.toLowerCase())
                .join("\u0000");
              const active = Boolean(currentKey) && key === currentKey;
              return (
                <button
                  key={order.id}
                  type="button"
                  className={`verse-order-saved-item ${active ? "active" : ""}`.trim()}
                  onClick={() => onUseSavedOrder?.(order.order, order.name)}
                  disabled={disabled || !onUseSavedOrder}
                  title={`Use “${order.name}” for this set-list item`}
                >
                  <strong>{order.name}</strong>
                  <span>{order.order}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showTextInput && (
        <details className="verse-order-text">
          <summary>Edit as text</summary>
          <input
            value={value ?? ""}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(parseVerseOrder(next));
              onChange(next.trim() ? next : null);
            }}
            disabled={disabled}
            placeholder="Verse 1; Chorus; Verse 2; Chorus"
            aria-label={`${label} as text`}
          />
          <p className="hint">
            Separate page names with semicolons. Page names can contain spaces.
          </p>
        </details>
      )}
      {hint && !hasSavedOptions && <p className="hint verse-order-hint">{hint}</p>}
    </div>
  );
}
