import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { Server } from "socket.io";
import {
  NO_BACKGROUND_ID,
  NO_STINGER_ID,
  PAGE_SPLIT_MODES,
  formatVerseOrder,
  isAudioMediaPath,
  nextPlaybackPage,
  parseImageListContent,
  parseTarpItemContent,
  parseVerseOrder,
  songPageNameCandidates,
  songPageOrder,
  type PlaybackMode,
} from "@sm/shared";
import type {
  DisplayConfig,
  LiveApplyMode,
  LiveAutoplaySettings,
  LiveAutoplayState,
  LiveBackingPlayback,
  LiveBackingTrack,
  LiveState,
  LivePage,
  PageOverride,
  PageSplitMode,
  PageSplitSettings,
  SetlistRevisionDiffEntry,
  SetlistRevisionDetail,
  SetlistRevisionInfo,
  SetlistRevisionRevertReport,
  SetlistRevisionStats,
  Song,
  SongExternalLink,
  SongVerseOrder,
  TextFormat,
  VerseOrderSource,
} from "@sm/shared";
import { db } from "./db.js";
import { buildPages, renderPageSource, type RenderItem } from "./render.js";
import { resolveTemplates } from "./templates.js";
import { displayOutputsMap } from "./display-outputs.js";
import { getDisplayConfig } from "./display-config.js";
import { getAppSettings } from "./settings.js";
import { resolveImage } from "./images.js";
import { resolveVideo } from "./videos.js";
import { getBackground } from "./backgrounds.js";
import { renderDisplayBackground } from "./display-background.js";
import { getStinger } from "./stingers.js";
import { renderTarpPages } from "./tarp-render.js";
import { parsePageOverrides } from "./page-overrides.js";
import { parsePageSplits, updatePageSplitSettings } from "./page-splits.js";
import { getSongVersion, songVersionExists } from "./song-versions.js";
import { listAssets } from "./assets.js";
import {
  parseSongExternalLinkOverride,
  serializeSongExternalLinkOverride,
} from "./external-links.js";
import {
  parseBibleReferenceJson,
  parseCachedBiblePagesJson,
  serializeBibleReference,
  serializeCachedBiblePages,
} from "./bible-items.js";

interface SnapshotItem extends RenderItem {
  itemId: string | null;
  songId: string | null;
  songVersionId?: string | null;
  verseOrderSource?: VerseOrderSource;
  maxLinesOverride?: number | null;
  externalLinksOverride?: SongExternalLink[] | null;
  backingTrackPath?: string | null;
  backingTrackEnabled?: boolean;
  backingTrackVideoMode?: "fullscreen" | "boxed";
  backingTrackStartSeconds?: number | null;
  backingTrackEndSeconds?: number | null;
  backingTrackOverride?: boolean;
  bibleReference?: import("@sm/shared").BibleItemReference | null;
  cachedPages?: import("@sm/shared").BibleItemPage[];
  cachedPagesMaxLines?: number | null;
  backgroundId?: string | null;
  stingerId?: string | null;
  stingerPageOverrides?: Record<string, string>;
  pageOverrides?: Record<string, PageOverride>;
  pageSplits?: PageSplitSettings;
  sourcePageOverrides?: Record<string, PageOverride>;
  notes: string | null;
}

interface PendingUpdate {
  items: SnapshotItem[];
  revisionId: string | null;
  revisionNo: number | null;
}

interface SessionRecord {
  id: string;
  setlistId: string | null;
  revisionId: string | null;
  setlistName: string;
  status: "live" | "rehearsal";
  items: SnapshotItem[];
  transient: SnapshotItem | null;
  transientReturnItemIndex: number | null;
  pending: PendingUpdate | null;
  state: LiveState;
  autoplayDirection: 1 | -1;
  queuePageOverrides?: Record<string, Record<string, PageOverride>>;
  quickAppendedItems?: SnapshotItem[];
  /** Removed set-list items kept only to preserve the currently live page queue. */
  refreshPinnedItemIds?: Set<string>;
  backingTrackKey?: string;
  backingTrackPlaying?: boolean;
}

function now(): string {
  return new Date().toISOString();
}

/**
 * Find where a page moved after re-pagination. Pages carry a locator tied to
 * the source block and line range, so a line that used to start a page still
 * points at the page that now contains it.
 */
function mappedPageIndex(
  oldPage: LivePage | undefined,
  newPages: LivePage[],
  fallbackIndex: number,
): number {
  const clampIndex = () =>
    Math.max(0, Math.min(fallbackIndex, Math.max(0, newPages.length - 1)));
  if (!oldPage || !newPages.length) return clampIndex();
  const candidates = newPages
    .map((page, index) => ({ page, index }))
    .filter(({ page }) =>
      oldPage.itemIndex != null
        ? page.itemIndex === oldPage.itemIndex
        : page.itemIndex == null,
    );
  if (!candidates.length) return clampIndex();
  const nearest = (matches: Array<{ page: LivePage; index: number }>) => {
    const sorted = [...matches].sort(
      (a, b) =>
        Math.abs(a.index - fallbackIndex) - Math.abs(b.index - fallbackIndex),
    );
    return sorted[0].index;
  };
  const oldLocator = oldPage.locator;
  if (oldLocator) {
    const containsStart = candidates.filter(({ page }) => {
      const locator = page.locator;
      if (!locator) return false;
      if (
        locator.blockIndex !== oldLocator.blockIndex ||
        locator.segmentIndex !== oldLocator.segmentIndex
      ) {
        return false;
      }
      return locator.lineStart <= oldLocator.lineStart && oldLocator.lineStart < locator.lineEnd;
    });
    if (containsStart.length) return nearest(containsStart);
    const overlaps = candidates.filter(({ page }) => {
      const locator = page.locator;
      if (!locator) return false;
      return (
        locator.blockIndex === oldLocator.blockIndex &&
        locator.segmentIndex === oldLocator.segmentIndex &&
        locator.lineStart < oldLocator.lineEnd &&
        oldLocator.lineStart < locator.lineEnd
      );
    });
    if (overlaps.length) return nearest(overlaps);
  }
  if (oldPage.source) {
    const exactSource = candidates.filter(({ page }) => page.source === oldPage.source);
    if (exactSource.length) return nearest(exactSource);
  }
  const sameItem = candidates.filter(({ page }) => page.itemKind === oldPage.itemKind);
  if (sameItem.length === candidates.length) {
    return nearest(candidates);
  }
  return clampIndex();
}

function resolveItemMaxLines(
  item: SnapshotItem | undefined,
  config: DisplayConfig | undefined,
): number {
  const fallback = Math.max(1, Math.min(30, Number(config?.maxLines ?? 4) || 4));
  if (!item) return fallback;
  const value = item.maxLinesOverride ?? fallback;
  return Math.max(1, Math.min(30, Number(value) || fallback));
}

export function idleState(): LiveState {
  return {
    sessionId: "",
    setlistId: null,
    setlistName: "",
    status: "idle",
    itemIndex: 0,
    pageIndex: 0,
    pageCount: 0,
    pagesOutOfDate: false,
    outOfDatePages: [],
    queuedOutOfDatePages: [],
    stagePreview: false,
    obsForward: false,
    rClickerTarget: "sm",
    mode: "idle",
    title: "",
    blank: false,
    transition: "fade",
    halfPageMode: false,
    halfPageOffset: 0,
    maxLines: 4,
    transpose: 0,
    verseOrder: null,
    verseOrderSource: "none",
    pageNames: [],
    savedVerseOrders: [],
    footer: "",
    bibleVerseNumbers: true,
    pages: [],
    items: [],
    queuedMaxLines: null,
    queuedVerseOrder: null,
    queuedVerseOrderSource: "none",
    queuedPageNames: [],
    queuedSavedVerseOrders: [],
    version: 0,
    updatedAt: now(),
    pendingUpdate: false,
    pendingRevision: null,
    refreshChangeCount: 0,
    refreshChangeSummary: null,
    backingTrack: null,
    queuedBackingTrack: null,
    backingPlayback: null,
  };
}

function snapshotItemSignature(item: SnapshotItem): string {
  return JSON.stringify(item);
}

function changedItemFields(a: SnapshotItem, b: SnapshotItem): string[] {
  const first = a as unknown as Record<string, unknown>;
  const second = b as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(first), ...Object.keys(second)]);
  return [...keys]
    .filter((key) => JSON.stringify(first[key]) !== JSON.stringify(second[key]))
    .sort();
}

function lcsIds(first: string[], second: string[]): Set<string> {
  const rows = first.length;
  const cols = second.length;
  const table: number[][] = Array.from({ length: rows + 1 }, () =>
    new Array<number>(cols + 1).fill(0),
  );
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let col = cols - 1; col >= 0; col -= 1) {
      table[row][col] =
        first[row] === second[col]
          ? table[row + 1][col + 1] + 1
          : Math.max(table[row + 1][col], table[row][col + 1]);
    }
  }
  const kept = new Set<string>();
  let row = 0;
  let col = 0;
  while (row < rows && col < cols) {
    if (first[row] === second[col]) {
      kept.add(first[row]);
      row += 1;
      col += 1;
    } else if (table[row + 1][col] >= table[row][col + 1]) {
      row += 1;
    } else {
      col += 1;
    }
  }
  return kept;
}

function refreshChangeSummary(
  liveItems: SnapshotItem[],
  freshItems: SnapshotItem[],
): import("@sm/shared").LiveRefreshChangeSummary {
  const liveById = new Map<string, SnapshotItem>();
  const freshById = new Map<string, SnapshotItem>();
  for (const item of liveItems) {
    if (item.itemId) liveById.set(item.itemId, item);
  }
  for (const item of freshItems) {
    if (item.itemId) freshById.set(item.itemId, item);
  }
  const added = new Set<string>();
  const removed = new Set<string>();
  const changed = new Set<string>();
  const reordered = new Set<string>();
  for (const [id, item] of freshById) {
    const existing = liveById.get(id);
    if (!existing) {
      added.add(id);
    } else if (snapshotItemSignature(existing) !== snapshotItemSignature(item)) {
      changed.add(id);
    }
  }
  for (const id of liveById.keys()) {
    if (!freshById.has(id)) removed.add(id);
  }
  const liveOrder = liveItems
    .map((item) => item.itemId)
    .filter((id): id is string => Boolean(id && freshById.has(id)));
  const freshOrder = freshItems
    .map((item) => item.itemId)
    .filter((id): id is string => Boolean(id && liveById.has(id)));
  if (liveOrder.join("\u0000") !== freshOrder.join("\u0000")) {
    const kept = lcsIds(liveOrder, freshOrder);
    for (const id of freshOrder) {
      if (!kept.has(id) && !changed.has(id)) reordered.add(id);
    }
  }
  return {
    added: added.size,
    removed: removed.size,
    changed: changed.size,
    reordered: reordered.size,
    total: added.size + removed.size + changed.size + reordered.size,
  };
}

function backingTrackForItem(
  item: SnapshotItem | undefined,
  playing = false,
): LiveBackingTrack | null {
  const path =
    item?.kind === "song" && item.backingTrackEnabled && item.backingTrackPath
      ? item.backingTrackPath
      : "";
  if (!path) return null;
  const videoMode =
    item?.backingTrackVideoMode === "fullscreen"
      ? ("fullscreen" as const)
      : ("boxed" as const);
  const startRaw = Number(item?.backingTrackStartSeconds);
  const start =
    Number.isFinite(startRaw) && startRaw >= 0 ? startRaw : null;
  const endRaw = Number(item?.backingTrackEndSeconds);
  const end =
    Number.isFinite(endRaw) &&
    endRaw >= 0 &&
    (start == null || endRaw > start)
      ? endRaw
      : null;
  return {
    path,
    mediaType: isAudioMediaPath(path) ? ("audio" as const) : ("video" as const),
    videoMode,
    startSeconds: start,
    endSeconds: end,
    playing,
  };
}

function summaries(items: SnapshotItem[]): LiveState["items"] {
  return items.map((item, index) => ({
    index,
    kind: item.kind,
    title: item.title,
    notes: item.notes,
    backingTrackType:
      item.kind === "song" && item.backingTrackEnabled && item.backingTrackPath
        ? isAudioMediaPath(item.backingTrackPath)
          ? ("audio" as const)
          : ("video" as const)
        : null,
  }));
}

function itemText(item: SnapshotItem | undefined): string {
  if (!item) return "";
  if (item.kind === "song") return item.lyrics ?? "";
  if (item.kind === "text" || item.kind === "bible") return item.content ?? "";
  return "";
}

function pageNamesFor(item: SnapshotItem | undefined): string[] {
  return item ? songPageNameCandidates(itemText(item)) : [];
}

function resolveVerseOrder(
  override: string | null | undefined,
  songOrder: string | null | undefined,
  text: string,
): { value: string | null; source: VerseOrderSource } {
  const explicit = formatVerseOrder(parseVerseOrder(override));
  if (explicit) return { value: explicit, source: "setlist" };
  const inherited = formatVerseOrder(parseVerseOrder(songOrder));
  if (inherited) return { value: inherited, source: "song" };
  const generated = songPageOrder(text);
  if (generated) return { value: generated, source: "generated" };
  return { value: null, source: "none" };
}

function savedVerseOrders(songId: string): SongVerseOrder[] {
  return (
    db
      .prepare(
        "SELECT * FROM song_verse_orders WHERE song_id = ? ORDER BY name COLLATE NOCASE",
      )
      .all(songId) as Array<{
      id: string;
      song_id: string;
      name: string;
      order_text: string;
      created_at: string;
      updated_at: string;
    }>
  ).map((row) => ({
    id: row.id,
    songId: row.song_id,
    name: row.name,
    order: row.order_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

function itemSongVerseOrder(item: SnapshotItem | undefined): string | null {
  if (!item || item.kind !== "song" || !item.songId) return null;
  if (item.songVersionId) {
    const version = getSongVersion(item.songId, item.songVersionId);
    if (version) return version.verseOrder;
  }
  const row = db
    .prepare("SELECT verse_order FROM songs WHERE id = ?")
    .get(item.songId) as { verse_order: string | null } | undefined;
  return row?.verse_order ?? null;
}

function parseStingerOverrides(value: string | null): Record<string, string> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        ([key, entry]) => /^\d+$/.test(key) && typeof entry === "string",
      ),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

function resolveSetlistItems(setlistId: string): { name: string; items: SnapshotItem[] } {
  const setlist = db
    .prepare("SELECT id, name, background_id, stinger_id FROM setlists WHERE id = ?")
    .get(setlistId) as
    | { id: string; name: string; background_id: string | null; stinger_id: string | null }
    | undefined;
  if (!setlist) throw new Error("Set list not found");

  const rows = db
    .prepare("SELECT * FROM setlist_items WHERE setlist_id = ? ORDER BY position ASC, rowid ASC")
    .all(setlistId) as Array<{
    id: string;
    kind: "song" | "text" | "bible" | "image" | "image_list" | "video" | "tarp";
    song_id: string | null;
    title: string;
    content: string | null;
    content_source: string | null;
    text_format: string | null;
    text_align: string | null;
    image_fit: string | null;
    rotation: number;
    background_id: string | null;
    stinger_id: string | null;
    stinger_overrides_json: string | null;
    key_override: string | null;
    transpose: number;
    max_lines: number;
    max_lines_override: number | null;
    verse_order: string | null;
    song_version_id: string | null;
    external_links_override_json?: string | null;
    backing_track_path?: string | null;
    backing_track_enabled?: number | null;
    backing_track_video_mode?: string | null;
    backing_track_start_seconds?: number | null;
    backing_track_end_seconds?: number | null;
    backing_track_override?: number | null;
    bible_reference_json?: string | null;
    cached_pages_json?: string | null;
    notes: string | null;
    page_overrides_json: string | null;
    page_splits_json: string | null;
  }>;

  const items: SnapshotItem[] = rows.map((row) => {
    if (row.kind === "song" && row.song_id) {
      const song = db.prepare("SELECT * FROM songs WHERE id = ?").get(row.song_id) as
        | (Song & {
            lyrics_markdown: number;
            verse_order: string | null;
            page_overrides_json?: string | null;
          })
        | undefined;
      const version = row.song_version_id
        ? getSongVersion(row.song_id, row.song_version_id)
        : null;
      const text = row.content ?? version?.lyrics ?? song?.lyrics ?? "";
      const resolved = resolveVerseOrder(
        row.verse_order,
        version?.verseOrder ?? song?.verse_order ?? null,
        text,
      );
      return {
        kind: "song",
        itemId: row.id,
        songId: row.song_id,
        songVersionId: version?.id ?? null,
        title: row.title || version?.title || song?.title || "Untitled song",
        // A song item may carry a local lyric override for this set list only.
        lyrics: text,
        lyricsMarkdown: version ? version.lyricsMarkdown : Boolean(song?.lyrics_markdown),
        key: version?.key ?? song?.key ?? null,
        keyOverride: row.key_override,
        transpose: row.transpose,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: resolved.value,
        verseOrderSource: resolved.source,
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        sourcePageOverrides:
          version?.pageOverrides ?? parsePageOverrides(song?.page_overrides_json),
        notes: row.notes,
      };
    }
    if (row.kind === "bible") {
      return {
        kind: "bible",
        itemId: row.id,
        songId: null,
        title: row.title || "Bible passage",
        content: row.content ?? "",
        format: "text",
        textAlign: "left",
        transpose: 0,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: null,
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        notes: row.notes,
      };
    }
    if (row.kind === "tarp") {
      return {
        kind: "tarp",
        itemId: row.id,
        songId: null,
        title: row.title || "Tarp",
        content: row.content ?? "",
        transpose: 0,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: null,
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        notes: row.notes,
      };
    }
    if (row.kind === "image" || row.kind === "image_list" || row.kind === "video") {
      return {
        kind: row.kind,
        itemId: row.id,
        songId: null,
        title: row.title || (row.kind === "image_list" ? "Image list" : "Image"),
        content: row.content ?? "",
        imageFit:
          row.image_fit === "actual" || row.image_fit === "crop" || row.image_fit === "stretch"
            ? row.image_fit
            : "scale",
        rotation: Number(row.rotation) || 0,
        transpose: 0,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: null,
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        notes: row.notes,
      };
    }
    const text = row.content ?? "";
    const resolved = resolveVerseOrder(row.verse_order, null, text);
    return {
      kind: "text",
      itemId: row.id,
      songId: null,
      title: row.title || "Text",
      content: text,
      format: (row.text_format as TextFormat | null) ?? null,
      textAlign: row.text_align === "center" ? "center" : "left",
      transpose: 0,
      maxLines: row.max_lines,
      maxLinesOverride: row.max_lines_override ?? null,
      verseOrder: resolved.value,
      verseOrderSource: resolved.source,
      pageOverrides: parsePageOverrides(row.page_overrides_json),
      notes: row.notes,
    };
  });

  for (const [index, item] of items.entries()) {
    const row = rows[index];
    item.contentSource =
      row?.kind === "bible" || row?.content_source === "bible" ? "bible" : "text";
    const cachedBible = parseCachedBiblePagesJson(row?.cached_pages_json ?? null);
    item.bibleReference = parseBibleReferenceJson(row?.bible_reference_json ?? null);
    item.cachedPages = cachedBible.pages;
    item.cachedPagesMaxLines = cachedBible.maxLines;
    const backgroundOverride = row?.background_id;
    item.backgroundId =
      backgroundOverride === NO_BACKGROUND_ID
        ? null
        : backgroundOverride ?? setlist.background_id ?? null;
    const stingerOverride = row?.stinger_id;
    item.stingerId =
      stingerOverride === NO_STINGER_ID
        ? null
        : stingerOverride ?? setlist.stinger_id ?? null;
    item.stingerPageOverrides = parseStingerOverrides(row?.stinger_overrides_json ?? null);
    item.pageSplits = parsePageSplits(row?.page_splits_json ?? null);
    item.externalLinksOverride = parseSongExternalLinkOverride(
      row?.external_links_override_json ?? null,
    );
    const backingOverride = Boolean(row?.backing_track_override);
    item.backingTrackOverride = backingOverride;
    const songBacking =
      !backingOverride && row?.kind === "song" && row.song_id
        ? (db
            .prepare(
              `SELECT backing_track_path, backing_track_enabled, backing_track_video_mode,
                      backing_track_start_seconds, backing_track_end_seconds
               FROM songs WHERE id = ?`,
            )
            .get(row.song_id) as
            | {
                backing_track_path: string | null;
                backing_track_enabled: number;
                backing_track_video_mode: string | null;
                backing_track_start_seconds: number | null;
                backing_track_end_seconds: number | null;
              }
            | undefined)
        : undefined;
    if (songBacking) {
      item.backingTrackPath = songBacking.backing_track_path ?? null;
      item.backingTrackEnabled = Boolean(songBacking.backing_track_enabled);
      item.backingTrackVideoMode =
        songBacking.backing_track_video_mode === "fullscreen" ? "fullscreen" : "boxed";
      item.backingTrackStartSeconds =
        typeof songBacking.backing_track_start_seconds === "number"
          ? songBacking.backing_track_start_seconds
          : null;
      item.backingTrackEndSeconds =
        typeof songBacking.backing_track_end_seconds === "number"
          ? songBacking.backing_track_end_seconds
          : null;
    } else {
      item.backingTrackPath = row?.backing_track_path ?? null;
      item.backingTrackEnabled = Boolean(row?.backing_track_enabled);
      item.backingTrackVideoMode =
        row?.backing_track_video_mode === "fullscreen" ? "fullscreen" : "boxed";
      item.backingTrackStartSeconds =
        typeof row?.backing_track_start_seconds === "number"
          ? row.backing_track_start_seconds
          : null;
      item.backingTrackEndSeconds =
        typeof row?.backing_track_end_seconds === "number"
          ? row.backing_track_end_seconds
          : null;
    }
  }

  if (!items.length) throw new Error("Set list is empty");
  return { name: setlist.name, items };
}

function createRevision(
  setlistId: string,
  items: SnapshotItem[],
  userId: string | null,
): { id: string; revisionNo: number } {
  const row = db
    .prepare("SELECT COALESCE(MAX(revision_no), 0) + 1 AS next FROM setlist_revisions WHERE setlist_id = ?")
    .get(setlistId) as { next: number };
  const id = randomUUID();
  db.prepare(
    `INSERT INTO setlist_revisions (id, setlist_id, revision_no, snapshot_json, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, setlistId, row.next, JSON.stringify(items), now(), userId);
  return { id, revisionNo: row.next };
}

function revisionRow(id: string):
  | { id: string; setlist_id: string; revision_no: number; snapshot_json: string; created_at: string; created_by: string | null }
  | undefined {
  return db.prepare("SELECT * FROM setlist_revisions WHERE id = ?").get(id) as
    | {
        id: string;
        setlist_id: string;
        revision_no: number;
        snapshot_json: string;
        created_at: string;
        created_by: string | null;
      }
    | undefined;
}

function mapRevision(row: {
  id: string;
  setlist_id: string;
  revision_no: number;
  snapshot_json?: string | null;
  item_count?: number | null;
  created_at: string;
  created_by: string | null;
}): SetlistRevisionInfo {
  let count = 0;
  if (typeof row.item_count === "number") {
    count = row.item_count;
  } else if (row.snapshot_json) {
    try {
      count = (JSON.parse(row.snapshot_json) as unknown[]).length;
    } catch {
      count = 0;
    }
  }
  return {
    id: row.id,
    setlistId: row.setlist_id,
    revisionNo: row.revision_no,
    itemCount: count,
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}

function revisionSnapshot(row: { snapshot_json: string }): SnapshotItem[] {
  try {
    const parsed = JSON.parse(row.snapshot_json) as unknown;
    return Array.isArray(parsed) ? (parsed as SnapshotItem[]) : [];
  } catch {
    return [];
  }
}

function revisionStats(items: SnapshotItem[]): SetlistRevisionStats {
  const config = getDisplayConfig();
  const options = {
    maxWords: config.maxWords,
    smartPageSplits: config.smartPageSplits,
    smartWrapMinWords: config.smartWrapMinWords,
    smartWrapModules: config.smartWrapModules,
    textScale: config.textScale,
  };
  let pageCount = 0;
  let songCount = 0;
  let textCount = 0;
  let mediaCount = 0;
  const songs = new Set<string>();
  for (const item of items) {
    if (item.kind === "song") {
      songCount += 1;
      if (item.songId) songs.add(item.songId);
    } else if (item.kind === "text" || item.kind === "bible") {
      textCount += 1;
    } else {
      mediaCount += 1;
    }
    if (item.kind === "tarp") {
      const content = parseTarpItemContent(item.content ?? "");
      pageCount += content ? renderTarpPages(content.presentationId).length : 0;
    } else {
      pageCount += buildPages(item, 0, options).length;
    }
  }
  return {
    itemCount: items.length,
    songCount,
    textCount,
    mediaCount,
    uniqueSongCount: songs.size,
    pageCount,
  };
}

function revisionItemFields(
  revision: SnapshotItem,
  current: SnapshotItem,
): string[] {
  const fields: string[] = [];
  if (revision.kind !== current.kind) fields.push("type");
  if (revision.title !== current.title) fields.push("title");
  if ((revision.songId ?? "") !== (current.songId ?? "")) fields.push("song");
  if (
    (revision.lyrics ?? "") !== (current.lyrics ?? "") ||
    (revision.content ?? "") !== (current.content ?? "")
  ) {
    fields.push("content");
  }
  if (revision.transpose !== current.transpose) fields.push("transpose");
  if ((revision.keyOverride ?? "") !== (current.keyOverride ?? "")) fields.push("key");
  if (
    (revision.maxLines ?? "") !== (current.maxLines ?? "") ||
    (revision.maxLinesOverride ?? null) !== (current.maxLinesOverride ?? null)
  ) {
    fields.push("line limit");
  }
  if ((revision.verseOrder ?? "") !== (current.verseOrder ?? "")) {
    fields.push("verse order");
  }
  if ((revision.backgroundId ?? "") !== (current.backgroundId ?? "")) {
    fields.push("background");
  }
  if ((revision.stingerId ?? "") !== (current.stingerId ?? "")) {
    fields.push("stinger");
  }
  if ((revision.notes ?? "") !== (current.notes ?? "")) fields.push("notes");
  if (
    JSON.stringify(revision.externalLinksOverride ?? null) !==
    JSON.stringify(current.externalLinksOverride ?? null)
  ) {
    fields.push("external media links");
  }
  if (
    (revision.backingTrackPath ?? "") !== (current.backingTrackPath ?? "") ||
    Boolean(revision.backingTrackEnabled) !== Boolean(current.backingTrackEnabled) ||
    (revision.backingTrackVideoMode ?? "boxed") !==
      (current.backingTrackVideoMode ?? "boxed") ||
    (revision.backingTrackStartSeconds ?? null) !==
      (current.backingTrackStartSeconds ?? null) ||
    (revision.backingTrackEndSeconds ?? null) !==
      (current.backingTrackEndSeconds ?? null) ||
    Boolean(revision.backingTrackOverride) !== Boolean(current.backingTrackOverride)
  ) {
    fields.push("backing track");
  }
  if (
    JSON.stringify(revision.bibleReference ?? null) !==
      JSON.stringify(current.bibleReference ?? null) ||
    JSON.stringify(revision.cachedPages ?? []) !==
      JSON.stringify(current.cachedPages ?? [])
  ) {
    fields.push("Bible reference");
  }
  if (
    JSON.stringify(revision.stingerPageOverrides ?? {}) !==
    JSON.stringify(current.stingerPageOverrides ?? {})
  ) {
    fields.push("stinger page overrides");
  }
  if (
    JSON.stringify(revision.pageOverrides ?? {}) !==
    JSON.stringify(current.pageOverrides ?? {})
  ) {
    fields.push("page edits");
  }
  if (
    JSON.stringify(revision.pageSplits ?? {}) !==
    JSON.stringify(current.pageSplits ?? {})
  ) {
    fields.push("page splits");
  }
  return fields;
}

/**
 * Compare a published revision snapshot with the set list as it stands now.
 * "added" means the item exists only in the current set list, "removed" means
 * it exists only in the revision, so a revert restores it.
 */
function revisionDiff(
  revisionItems: SnapshotItem[],
  currentItems: SnapshotItem[],
): SetlistRevisionDiffEntry[] {
  const revisionById = new Map<string, { item: SnapshotItem; position: number }>();
  revisionItems.forEach((item, position) => {
    if (item.itemId) revisionById.set(item.itemId, { item, position });
  });
  const currentById = new Map<string, { item: SnapshotItem; position: number }>();
  currentItems.forEach((item, position) => {
    if (item.itemId) currentById.set(item.itemId, { item, position });
  });

  const entries: SetlistRevisionDiffEntry[] = [];
  currentItems.forEach((item, position) => {
    const previous = item.itemId ? revisionById.get(item.itemId) : undefined;
    if (!previous) {
      entries.push({
        itemId: item.itemId,
        kind: item.kind,
        title: item.title,
        change: "added",
        fields: [],
        revisionPosition: null,
        currentPosition: position,
      });
      return;
    }
    const fields = revisionItemFields(previous.item, item);
    if (fields.length) {
      entries.push({
        itemId: item.itemId,
        kind: item.kind,
        title: item.title,
        change: "changed",
        fields,
        revisionPosition: previous.position,
        currentPosition: position,
      });
    } else if (previous.position !== position) {
      entries.push({
        itemId: item.itemId,
        kind: item.kind,
        title: item.title,
        change: "moved",
        fields: [],
        revisionPosition: previous.position,
        currentPosition: position,
      });
    }
  });
  revisionItems.forEach((item, position) => {
    if (!item.itemId || !currentById.has(item.itemId)) {
      entries.push({
        itemId: item.itemId,
        kind: item.kind,
        title: item.title,
        change: "removed",
        fields: [],
        revisionPosition: position,
        currentPosition: null,
      });
    }
  });
  return entries;
}

export function setlistRevisionDetail(
  setlistId: string,
  revisionId: string,
): SetlistRevisionDetail | null {
  const row = revisionRow(revisionId);
  if (!row || row.setlist_id !== setlistId) return null;
  const revisionItems = revisionSnapshot(row);
  let currentItems: SnapshotItem[] = [];
  try {
    currentItems = resolveSetlistItems(setlistId).items;
  } catch {
    currentItems = [];
  }
  return {
    revision: mapRevision(row),
    stats: revisionStats(revisionItems),
    currentStats: revisionStats(currentItems),
    diff: revisionDiff(revisionItems, currentItems),
  };
}

export function revertSetlistToRevision(
  setlistId: string,
  revisionId: string,
): SetlistRevisionRevertReport | null {
  const row = revisionRow(revisionId);
  if (!row || row.setlist_id !== setlistId) return null;
  const setlist = db
    .prepare("SELECT id, background_id, stinger_id FROM setlists WHERE id = ?")
    .get(setlistId) as
    | { id: string; background_id: string | null; stinger_id: string | null }
    | undefined;
  if (!setlist) return null;
  const snapshot = revisionSnapshot(row);
  const currentIds = (
    db
      .prepare("SELECT id FROM setlist_items WHERE setlist_id = ?")
      .all(setlistId) as Array<{ id: string }>
  ).map((entry) => entry.id);
  const revisionIds = new Set(
    snapshot.map((item) => item.itemId).filter((id): id is string => Boolean(id)),
  );
  const removedItems = currentIds.filter((id) => !revisionIds.has(id)).length;

  let restoredItems = 0;
  let skippedItems = 0;
  const insert = db.prepare(
    `INSERT INTO setlist_items
     (id, setlist_id, position, kind, song_id, title, content, content_source,
      text_format, text_align, image_fit, rotation, background_id, stinger_id,
      stinger_overrides_json, key_override, transpose, max_lines, max_lines_override,
      page_splits_json, verse_order, song_version_id, external_links_override_json,
      backing_track_path, backing_track_enabled, backing_track_video_mode,
      backing_track_start_seconds, backing_track_end_seconds, backing_track_override,
      bible_reference_json, cached_pages_json,
      notes, page_overrides_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const restore = db.transaction(() => {
    db.prepare("DELETE FROM setlist_items WHERE setlist_id = ?").run(setlistId);
    snapshot.forEach((item, position) => {
      if (item.kind === "song") {
        const song = item.songId
          ? (db
              .prepare("SELECT id, lyrics FROM songs WHERE id = ?")
              .get(item.songId) as { id: string; lyrics: string } | undefined)
          : undefined;
        if (!song) {
          skippedItems += 1;
          return;
        }
      }
      const used = item.itemId
        ? (db
            .prepare("SELECT setlist_id FROM setlist_items WHERE id = ?")
            .get(item.itemId) as { setlist_id: string } | undefined)
        : undefined;
      const itemId =
        item.itemId && (!used || used.setlist_id === setlistId)
          ? item.itemId
          : randomUUID();

      let content = item.content ?? null;
      let songVersionId: string | null = null;
      if (item.kind === "song" && item.songId) {
        const version =
          item.songVersionId && songVersionExists(item.songId, item.songVersionId)
            ? getSongVersion(item.songId, item.songVersionId)
            : null;
        songVersionId = version?.id ?? null;
        const song = db
          .prepare("SELECT lyrics FROM songs WHERE id = ?")
          .get(item.songId) as { lyrics: string } | undefined;
        const sourceLyrics = version?.lyrics ?? song?.lyrics ?? "";
        content =
          (item.lyrics ?? "") === sourceLyrics ? null : (item.lyrics ?? null);
      }

      const backgroundId =
        (item.backgroundId ?? null) === setlist.background_id
          ? null
          : item.backgroundId ??
            (setlist.background_id ? NO_BACKGROUND_ID : null);
      const stingerId =
        (item.stingerId ?? null) === setlist.stinger_id
          ? null
          : item.stingerId ?? (setlist.stinger_id ? NO_STINGER_ID : null);
      const stingerOverrides = item.stingerPageOverrides ?? {};
      const pageOverrides = item.pageOverrides ?? {};
      const pageSplits = item.pageSplits ?? {};

      insert.run(
        itemId,
        setlistId,
        position,
        item.kind,
        item.kind === "song" ? item.songId ?? null : null,
        item.title,
        content,
        item.contentSource ?? "text",
        item.format ?? null,
        item.kind === "text" ? item.textAlign ?? "left" : null,
        item.kind === "image" || item.kind === "image_list" || item.kind === "video"
          ? item.imageFit ?? "scale"
          : "scale",
        item.rotation ?? 0,
        backgroundId,
        stingerId,
        Object.keys(stingerOverrides).length
          ? JSON.stringify(stingerOverrides)
          : null,
        item.keyOverride ?? null,
        item.transpose ?? 0,
        Math.max(1, Math.min(30, Number(item.maxLines) || 4)),
        item.maxLinesOverride ?? null,
        Object.keys(pageSplits).length ? JSON.stringify(pageSplits) : null,
        item.verseOrder ?? null,
        songVersionId,
        serializeSongExternalLinkOverride(item.externalLinksOverride),
        item.backingTrackOverride ? item.backingTrackPath ?? null : null,
        item.backingTrackOverride && item.backingTrackEnabled ? 1 : 0,
        item.backingTrackOverride && item.backingTrackVideoMode === "fullscreen"
          ? "fullscreen"
          : "boxed",
        item.backingTrackOverride ? item.backingTrackStartSeconds ?? null : null,
        item.backingTrackOverride ? item.backingTrackEndSeconds ?? null : null,
        item.backingTrackOverride ? 1 : 0,
        serializeBibleReference(item.bibleReference),
        serializeCachedBiblePages({
          pages: item.cachedPages ?? [],
          maxLines: item.cachedPagesMaxLines ?? null,
        }),
        item.notes ?? null,
        Object.keys(pageOverrides).length ? JSON.stringify(pageOverrides) : null,
      );
      restoredItems += 1;
    });
    db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
      now(),
      setlistId,
    );
  });
  restore();
  return {
    revisionNo: row.revision_no,
    restoredItems,
    removedItems,
    skippedItems,
  };
}

interface AutoplayConfig {
  autoplay: boolean;
  mode: PlaybackMode;
  delaySeconds: number;
}

function autoplayConfigFor(item: SnapshotItem | null | undefined): AutoplayConfig | null {
  if (!item) return null;
  if (item.kind === "image_list") {
    const list = parseImageListContent(item.content);
    return list
      ? { autoplay: list.autoplay, mode: list.mode, delaySeconds: list.delaySeconds }
      : null;
  }
  if (item.kind === "tarp") {
    const tarp = parseTarpItemContent(item.content);
    return tarp
      ? { autoplay: tarp.autoplay, mode: tarp.mode, delaySeconds: tarp.delaySeconds }
      : null;
  }
  return null;
}

function autoplayKey(item: SnapshotItem, index: number): string {
  return item.itemId ? `item:${item.itemId}` : `index:${index}`;
}

function resolvedAutoplayConfig(
  item: SnapshotItem | null | undefined,
  override: LiveAutoplaySettings | null | undefined,
): AutoplayConfig | null {
  const base = autoplayConfigFor(item);
  if (!base) return null;
  return override ? { ...base, ...override } : base;
}

class LiveService {
  private ios = new Set<Server>();
  private listeners = new Set<(state: LiveState) => void>();
  private active: SessionRecord | null = null;
  private autoplayTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.restore();
  }

  attach(io: Server): void {
    this.ios.add(io);
  }

  detach(io: Server): void {
    this.ios.delete(io);
  }

  onChange(listener: (state: LiveState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(room: "control" | "outputs", state: LiveState): void {
    for (const io of this.ios) io.to(room).emit("live:snapshot", state);
  }

  private emitEvent(room: "control" | "outputs", event: string, payload: unknown): void {
    for (const io of this.ios) io.to(room).emit(event, payload);
  }

  reportVideoStatus(payload: unknown): void {
    if (!this.active) return;
    if (payload == null) {
      this.active.state.videoPlayback = null;
      this.emitEvent("control", "live:video", null);
      return;
    }
    if (typeof payload !== "object" || Array.isArray(payload)) return;
    const value = payload as Record<string, unknown>;
    const path = typeof value.path === "string" ? value.path.slice(0, 2000) : "";
    if (!path) return;
    const currentTime = Number(value.currentTime);
    const duration = Number(value.duration);
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return;
    const playback = {
      path,
      currentTime: Math.max(0, currentTime),
      duration: Math.max(0, duration),
      playing: value.playing === true,
      outputId: typeof value.outputId === "string" ? value.outputId.slice(0, 80) : undefined,
      updatedAt: Date.now(),
    };
    this.active.state.videoPlayback = playback;
    this.emitEvent("control", "live:video", playback);
  }

  reportBackingStatus(payload: unknown): void {
    if (!this.active) return;
    if (payload == null) {
      this.active.state.backingPlayback = null;
      this.emitEvent("control", "live:backing", null);
      return;
    }
    if (typeof payload !== "object" || Array.isArray(payload)) return;
    const value = payload as Record<string, unknown>;
    const path = typeof value.path === "string" ? value.path.slice(0, 2000) : "";
    if (!path) return;
    const currentTime = Number(value.currentTime);
    const duration = Number(value.duration);
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration)) return;
    const playback: LiveBackingPlayback = {
      path,
      currentTime: Math.max(0, currentTime),
      duration: Math.max(0, duration),
      playing: value.playing === true,
      blocked: value.blocked === true,
      outputId: typeof value.outputId === "string" ? value.outputId.slice(0, 80) : undefined,
      updatedAt: Date.now(),
    };
    this.active.state.backingPlayback = playback;
    this.emitEvent("control", "live:backing", playback);
  }

  reportBackingTrackEnded(payload: unknown): void {
    if (!this.active) return;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const value = payload as Record<string, unknown>;
    const path = typeof value.path === "string" ? value.path.slice(0, 2000) : "";
    if (!path) return;
    const record = this.active;
    const state = record.state;
    const item = record.transient ?? record.items[state.itemIndex];
    const currentPath =
      item?.kind === "song" && item.backingTrackEnabled && item.backingTrackPath
        ? item.backingTrackPath
        : "";
    if (!currentPath || currentPath !== path || !record.backingTrackPlaying) return;
    record.backingTrackPlaying = false;
    state.version += 1;
    state.updatedAt = now();
    this.persist();
    this.broadcast();
  }

  private notify(state: LiveState): void {
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch {
        // Optional integrations must not interrupt live control.
      }
    }
  }

  getState(): LiveState {
    const config = getDisplayConfig();
    if (!this.active) {
      return {
        ...idleState(),
        background: null,
        templates: resolveTemplates(null),
        outputs: displayOutputsMap(),
        displayConfig: config,
      };
    }
    const state = this.active.state;
    state.pendingUpdate = Boolean(this.active.pending);
    state.pendingRevision = this.active.pending?.revisionNo ?? null;
    const refreshSummary = this.setlistRefreshChanges(this.active);
    state.refreshChangeSummary = refreshSummary;
    state.refreshChangeCount = refreshSummary?.total ?? 0;
    state.displayConfig = config;
    const item = this.active.transient ?? this.active.items[state.itemIndex];
    const queuedItem =
      state.queuedItemIndex != null
        ? this.active.items[state.queuedItemIndex]
        : undefined;
    const itemBackground = item?.backgroundId ? getBackground(item.backgroundId) : null;
    const configuredBackground = itemBackground
      ? null
      : renderDisplayBackground(config.background);
    const record = this.active;
    const backingPath =
      item?.kind === "song" && item.backingTrackEnabled && item.backingTrackPath
        ? item.backingTrackPath
        : "";
    const backingVideoMode =
      item?.backingTrackVideoMode === "fullscreen"
        ? ("fullscreen" as const)
        : ("boxed" as const);
    const backingStartRaw = Number(item?.backingTrackStartSeconds);
    const backingStart =
      Number.isFinite(backingStartRaw) && backingStartRaw >= 0 ? backingStartRaw : null;
    const backingEndRaw = Number(item?.backingTrackEndSeconds);
    const backingEnd =
      Number.isFinite(backingEndRaw) &&
      backingEndRaw >= 0 &&
      (backingStart == null || backingEndRaw > backingStart)
        ? backingEndRaw
        : null;
    const backingKey = backingPath
      ? `${item?.itemId ?? ""}:${backingPath}:${backingVideoMode}:${backingStart ?? ""}:${backingEnd ?? ""}`
      : "";
    if (record.backingTrackKey !== backingKey) {
      record.backingTrackKey = backingKey;
      record.backingTrackPlaying = false;
      state.backingPlayback = null;
    }
    const backingTrack = backingTrackForItem(
      item,
      Boolean(record.backingTrackPlaying),
    );
    const queuedBackingTrack =
      queuedItem && state.queuedItemIndex != null && state.queuedItemIndex !== state.itemIndex
        ? backingTrackForItem(queuedItem, false)
        : null;
    state.queuedBackingTrack = queuedBackingTrack;
    return {
      ...state,
      pages: state.pages,
      backingTrack,
      queuedBackingTrack,
      verseOrder: item?.verseOrder ?? null,
      verseOrderSource: item?.verseOrderSource ?? "none",
      pageNames: pageNamesFor(item),
      savedVerseOrders: item?.songId ? savedVerseOrders(item.songId) : [],
      queuedVerseOrder: queuedItem?.verseOrder ?? null,
      queuedVerseOrderSource: queuedItem?.verseOrderSource ?? "none",
      queuedPageNames: pageNamesFor(queuedItem),
      queuedSavedVerseOrders: queuedItem?.songId
        ? savedVerseOrders(queuedItem.songId)
        : [],
      songAssets: item?.songId ? listAssets(item.songId) : [],
      queuedSongAssets: queuedItem?.songId ? listAssets(queuedItem.songId) : [],
      background:
        itemBackground ??
        (configuredBackground ? { render: configuredBackground, global: true } : null),
      templates: resolveTemplates(this.active.setlistId),
      outputs: displayOutputsMap(),
      displayConfig: config,
      autoplay: this.currentAutoplayState(),
    };
  }

  private currentAutoplayState(): LiveAutoplayState | null {
    const record = this.active;
    if (!record || record.transient) return null;
    const item = record.items[record.state.itemIndex];
    if (!item || (item.kind !== "image_list" && item.kind !== "tarp")) return null;
    const key = autoplayKey(item, record.state.itemIndex);
    const override = record.state.autoplayOverrides?.[key] ?? null;
    const config = resolvedAutoplayConfig(item, override);
    if (!config) return null;
    return {
      itemIndex: record.state.itemIndex,
      itemKind: item.kind,
      autoplay: config.autoplay,
      mode: config.mode,
      delaySeconds: config.delaySeconds,
      overridden: Boolean(override),
    };
  }

  private restore(): void {
    const row = db
      .prepare(
        `SELECT s.id, s.setlist_id, s.revision_id, s.setlist_name, s.snapshot_json,
                s.pending_json, s.status, l.state_json
         FROM service_sessions s
         LEFT JOIN live_state l ON l.session_id = s.id
         WHERE s.status IN ('live', 'rehearsal')
         ORDER BY s.started_at DESC LIMIT 1`,
      )
      .get() as
      | {
          id: string;
          setlist_id: string | null;
          revision_id: string | null;
          setlist_name: string;
          snapshot_json: string;
          pending_json: string | null;
          status: "live" | "rehearsal";
          state_json: string | null;
        }
      | undefined;
    if (!row) return;
    try {
      const items = JSON.parse(row.snapshot_json) as SnapshotItem[];
      const state = row.state_json ? (JSON.parse(row.state_json) as LiveState) : null;
      if (!state) return;
      const pending = row.pending_json
        ? (JSON.parse(row.pending_json) as PendingUpdate)
        : null;
      state.pendingUpdate = Boolean(pending);
      state.pendingRevision = pending?.revisionNo ?? null;
      if (typeof state.bibleVerseNumbers !== "boolean") state.bibleVerseNumbers = true;
      if ((state as Partial<LiveState>).backingTrack === undefined) state.backingTrack = null;
      if ((state as Partial<LiveState>).backingPlayback === undefined) {
        state.backingPlayback = null;
      }
      if ((state as Partial<LiveState>).queuedBackingTrack === undefined) {
        state.queuedBackingTrack = null;
      }
      if (typeof state.pagesOutOfDate !== "boolean") state.pagesOutOfDate = false;
      if (typeof state.obsForward !== "boolean") state.obsForward = false;
      if (state.rClickerTarget !== "obs") state.rClickerTarget = "sm";
      state.stagePreview = false;
      if (state.transition !== "scroll") state.transition = "fade";
      if (typeof state.halfPageMode !== "boolean") state.halfPageMode = false;
      if (!Number.isInteger(state.halfPageOffset)) state.halfPageOffset = 0;
      this.active = {
        id: row.id,
        setlistId: row.setlist_id,
        revisionId: row.revision_id,
        setlistName: row.setlist_name,
        status: row.status,
        items,
        transient: null,
        transientReturnItemIndex: null,
        pending,
        state,
        autoplayDirection: 1,
      };
      this.active.state.queuedItemIndex = null;
      this.active.state.queuedTitle = null;
      this.active.state.queuedPages = [];
      this.active.state.queuedMaxLines = null;
      if (this.active.state.itemIndex < 0) {
        this.active.state.itemIndex = 0;
        this.active.state.pageIndex = 0;
      }
      // Pages are persisted as rendered HTML. Rebuild them from the source item
      // on restore so a deploy that changes the renderer (for example chord
      // parsing) does not keep serving stale HTML from the previous version.
      this.renderCurrent();
      if (!this.active.state.blank) this.scheduleAutoplay();
    } catch {
      // Ignore corrupt restore; a new session can be started.
    }
  }

  start(setlistId: string, status: "live" | "rehearsal", userId: string | null = null): LiveState {
    const { name, items } = resolveSetlistItems(setlistId);
    const revision = createRevision(setlistId, items, userId);
    const id = randomUUID();

    db.prepare(
      "UPDATE service_sessions SET status = 'ended', ended_at = ? WHERE status IN ('live', 'rehearsal')",
    ).run(now());
    db.prepare(
      `INSERT INTO service_sessions
       (id, setlist_id, revision_id, setlist_name, snapshot_json, pending_json, status, started_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(id, setlistId, revision.id, name, JSON.stringify(items), status, now());

    const first = items[0];
    const displayConfig = getDisplayConfig();
    const state: LiveState = {
      sessionId: id,
      setlistId,
      setlistName: name,
      status,
      itemIndex: 0,
      pageIndex: 0,
      pageCount: 0,
      pagesOutOfDate: false,
      outOfDatePages: [],
      queuedOutOfDatePages: [],
      stagePreview: false,
      obsForward: false,
      rClickerTarget: "sm",
      mode: first.kind,
      title: first.title,
      blank: true,
      transition: "fade",
      halfPageMode: false,
      halfPageOffset: 0,
      maxLines: resolveItemMaxLines(first, displayConfig),
      transpose: 0,
      verseOrder: first.verseOrder ?? null,
      verseOrderSource: first.verseOrderSource ?? "none",
      pageNames: pageNamesFor(first),
      savedVerseOrders: first.songId ? savedVerseOrders(first.songId) : [],
      footer: "",
      bibleVerseNumbers: true,
      pages: [],
      items: summaries(items),
      version: 1,
      updatedAt: now(),
      pendingUpdate: false,
      pendingRevision: null,
      refreshChangeCount: 0,
      refreshChangeSummary: null,
      queuedItemIndex: null,
      queuedTitle: null,
      queuedPages: [],
      queuedMaxLines: null,
      queuedVerseOrder: null,
      queuedVerseOrderSource: "none",
      queuedPageNames: [],
      queuedSavedVerseOrders: [],
      appendedItems: [],
      displayConfig,
      backingTrack: null,
      queuedBackingTrack: null,
    };

    this.active = {
      id,
      setlistId,
      revisionId: revision.id,
      setlistName: name,
      status,
      items,
      transient: null,
      transientReturnItemIndex: null,
      pending: null,
      state,
      autoplayDirection: 1,
    };
    this.renderCurrent();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  stop(): LiveState {
    if (this.autoplayTimer) {
      clearTimeout(this.autoplayTimer);
      this.autoplayTimer = null;
    }
    if (!this.active) return idleState();
    db.prepare("UPDATE service_sessions SET status = 'ended', ended_at = ? WHERE id = ?").run(
      now(),
      this.active.id,
    );
    this.active = null;
    const state = idleState();
    this.emit("control", state);
    this.emit("outputs", state);
    this.notify(state);
    return state;
  }

  publish(setlistId: string, userId: string | null): SetlistRevisionInfo {
    const { items } = resolveSetlistItems(setlistId);
    const revision = createRevision(setlistId, items, userId);
    const row = revisionRow(revision.id)!;
    return mapRevision(row);
  }

  listRevisions(setlistId: string): SetlistRevisionInfo[] {
    // Avoid transferring/parsing every full snapshot_json just to count items.
    const rows = db
      .prepare(
        `SELECT id, setlist_id, revision_no, created_at, created_by,
          CASE WHEN json_valid(snapshot_json) THEN json_array_length(snapshot_json) ELSE 0 END AS item_count
         FROM setlist_revisions
         WHERE setlist_id = ?
         ORDER BY revision_no DESC`,
      )
      .all(setlistId) as Array<{
      id: string;
      setlist_id: string;
      revision_no: number;
      item_count: number;
      created_at: string;
      created_by: string | null;
    }>;
    return rows.map(mapRevision);
  }

  private setlistRefreshChanges(
    record: SessionRecord,
  ): import("@sm/shared").LiveRefreshChangeSummary | null {
    if (!record.setlistId) return null;
    try {
      const { items } = resolveSetlistItems(record.setlistId);
      const pinned = record.refreshPinnedItemIds;
      const liveItems = pinned?.size
        ? record.items.filter(
            (item) => !item.itemId || !pinned.has(item.itemId),
          )
        : record.items;
      return refreshChangeSummary(liveItems, items);
    } catch {
      return null;
    }
  }

  refreshDebug(): Record<string, unknown> {
    const record = this.active;
    if (!record) return { active: false, changes: [] };
    if (!record.setlistId) {
      return {
        active: true,
        sessionId: record.id,
        setlistId: null,
        summary: null,
        pinned: [],
        changes: [],
      };
    }
    try {
      const { items } = resolveSetlistItems(record.setlistId);
      const pinned = record.refreshPinnedItemIds;
      const liveItems = pinned?.size
        ? record.items.filter((item) => !item.itemId || !pinned.has(item.itemId))
        : record.items;
      const summary = refreshChangeSummary(liveItems, items);
      const liveById = new Map<string, SnapshotItem>();
      const freshById = new Map<string, SnapshotItem>();
      for (const item of liveItems) {
        if (item.itemId) liveById.set(item.itemId, item);
      }
      for (const item of items) {
        if (item.itemId) freshById.set(item.itemId, item);
      }
      const changes: Array<Record<string, unknown>> = [];
      for (const [id, item] of freshById) {
        const existing = liveById.get(id);
        if (!existing) {
          changes.push({ id, title: item.title, status: "added" });
        } else if (snapshotItemSignature(existing) !== snapshotItemSignature(item)) {
          changes.push({
            id,
            title: item.title,
            status: "changed",
            fields: changedItemFields(existing, item),
          });
        }
      }
      for (const [id, item] of liveById) {
        if (!freshById.has(id)) {
          changes.push({ id, title: item.title, status: "removed" });
        }
      }
      const liveOrder = liveItems
        .map((item) => item.itemId)
        .filter((id): id is string => Boolean(id && freshById.has(id)));
      const freshOrder = items
        .map((item) => item.itemId)
        .filter((id): id is string => Boolean(id && liveById.has(id)));
      if (liveOrder.join("\u0000") !== freshOrder.join("\u0000")) {
        const kept = lcsIds(liveOrder, freshOrder);
        for (const id of freshOrder) {
          if (!kept.has(id)) {
            const item = freshById.get(id);
            changes.push({ id, title: item?.title ?? "", status: "reordered" });
          }
        }
      }
      return {
        active: true,
        sessionId: record.id,
        setlistId: record.setlistId,
        summary,
        pinned: [...(pinned ?? [])],
        changes,
      };
    } catch (error) {
      return {
        active: true,
        sessionId: record.id,
        setlistId: record.setlistId,
        error: error instanceof Error ? error.message : String(error),
        changes: [],
      };
    }
  }

  /** Re-broadcast the live state after the active set list is edited. */
  notifySetlistChanged(setlistId: string): void {
    if (!this.active || this.active.setlistId !== setlistId) return;
    this.emit("control", this.getState());
  }

  /** Re-broadcast the live state after a song used by the active set list changes. */
  notifySongChanged(songId: string): void {
    const setlistId = this.active?.setlistId;
    if (!setlistId) return;
    const row = db
      .prepare(
        "SELECT 1 AS found FROM setlist_items WHERE setlist_id = ? AND song_id = ? LIMIT 1",
      )
      .get(setlistId, songId) as { found: number } | undefined;
    if (row) this.notifySetlistChanged(setlistId);
  }

  /**
   * Refresh the session's items list from the current set list without
   * changing the live page queue, current page, or queued item pages.
   */
  refreshItems(): LiveState {
    if (!this.active) throw new Error("No live session");
    const record = this.active;
    if (!record.setlistId) return this.getState();
    const { items, name } = resolveSetlistItems(record.setlistId);
    const state = record.state;
    const previousItems = record.items;

    // Preserve any old item still referenced by the live queue (for example
    // the currently live item if it was removed from the draft set list).
    const requiredOldIndices = new Set<number>();
    const addOldIndex = (value: number | null | undefined) => {
      if (
        value != null &&
        Number.isInteger(value) &&
        value >= 0 &&
        value < previousItems.length
      ) {
        requiredOldIndices.add(value);
      }
    };
    if (!record.transient) addOldIndex(state.itemIndex);
    addOldIndex(state.queuedItemIndex);
    addOldIndex(record.transientReturnItemIndex);
    for (const page of state.pages) addOldIndex(page.itemIndex);
    for (const page of state.queuedPages ?? []) addOldIndex(page.itemIndex);
    for (const index of state.appendedItems ?? []) addOldIndex(index);

    const freshIds = new Set(
      items
        .map((item) => item.itemId)
        .filter((id): id is string => Boolean(id)),
    );
    let nextItems = [...items];
    const nextIndexById = new Map<string, number>();
    const indexItems = () => {
      nextIndexById.clear();
      nextItems.forEach((item, index) => {
        if (item.itemId && !nextIndexById.has(item.itemId)) {
          nextIndexById.set(item.itemId, index);
        }
      });
    };
    indexItems();
    const pinned = new Set<string>();
    for (const oldIndex of [...requiredOldIndices].sort((a, b) => a - b)) {
      const item = previousItems[oldIndex];
      if (!item) continue;
      const mapped = item.itemId ? nextIndexById.get(item.itemId) : undefined;
      if (mapped !== undefined) continue;
      nextItems.splice(Math.min(oldIndex, nextItems.length), 0, item);
      indexItems();
      if (item.itemId && !freshIds.has(item.itemId)) pinned.add(item.itemId);
    }

    const indexMap = new Map<number, number>();
    previousItems.forEach((item, oldIndex) => {
      const newIndex = item.itemId ? nextIndexById.get(item.itemId) : undefined;
      if (newIndex !== undefined) indexMap.set(oldIndex, newIndex);
    });
    const mapPageItemIndex = <T extends { itemIndex?: number | null }>(page: T): T => {
      if (page.itemIndex == null) return page;
      const mapped = indexMap.get(page.itemIndex);
      return mapped === undefined ? page : { ...page, itemIndex: mapped };
    };

    record.items = nextItems;
    record.refreshPinnedItemIds = pinned.size ? pinned : undefined;
    record.setlistName = name;
    state.setlistName = name;
    state.items = summaries(nextItems);

    if (!record.transient && state.itemIndex >= 0) {
      state.itemIndex = indexMap.get(state.itemIndex) ?? state.itemIndex;
    }
    if (record.transientReturnItemIndex != null) {
      record.transientReturnItemIndex =
        indexMap.get(record.transientReturnItemIndex) ??
        record.transientReturnItemIndex;
    }
    if (state.queuedItemIndex != null) {
      const mapped = indexMap.get(state.queuedItemIndex);
      if (mapped === undefined) {
        state.queuedItemIndex = null;
        state.queuedTitle = null;
        state.queuedPages = [];
        state.queuedMaxLines = null;
        state.queuedOutOfDatePages = [];
        state.stagePreview = false;
      } else {
        state.queuedItemIndex = mapped;
        state.queuedTitle = nextItems[mapped]?.title ?? state.queuedTitle;
      }
    }
    state.pages = state.pages.map(mapPageItemIndex);
    state.queuedPages = (state.queuedPages ?? []).map(mapPageItemIndex);
    state.appendedItems = (state.appendedItems ?? [])
      .map((index) => indexMap.get(index))
      .filter((index): index is number => index !== undefined);
    if (record.queuePageOverrides) {
      const remapped: Record<string, Record<string, PageOverride>> = {};
      for (const [key, value] of Object.entries(record.queuePageOverrides)) {
        const mapped = indexMap.get(Number(key));
        if (mapped !== undefined) remapped[String(mapped)] = value;
      }
      record.queuePageOverrides = Object.keys(remapped).length ? remapped : undefined;
    }
    if (state.autoplayOverrides) {
      const remapped: typeof state.autoplayOverrides = {};
      for (const [key, value] of Object.entries(state.autoplayOverrides)) {
        if (key.startsWith("index:")) {
          const oldIndex = Number(key.slice("index:".length));
          const mapped = indexMap.get(oldIndex);
          if (mapped !== undefined) remapped[`index:${mapped}`] = value;
        } else {
          remapped[key] = value;
        }
      }
      state.autoplayOverrides = remapped;
    }

    state.refreshChangeCount = 0;
    state.refreshChangeSummary = null;
    state.version += 1;
    state.updatedAt = now();
    this.persistSnapshotItems();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  applyCurrent(setlistId: string, mode: LiveApplyMode, userId: string | null): LiveState {
    if (!this.active) throw new Error("No live session");
    const { items, name } = resolveSetlistItems(setlistId);
    const revision = createRevision(setlistId, items, userId);
    this.active.setlistId = setlistId;
    this.active.setlistName = name;
    this.active.state.setlistId = setlistId;
    this.active.state.setlistName = name;
    return this.applySnapshot(items, revision.id, revision.revisionNo, mode);
  }

  applyRevision(revisionId: string, mode: LiveApplyMode): LiveState {
    if (!this.active) throw new Error("No live session");
    const row = revisionRow(revisionId);
    if (!row) throw new Error("Revision not found");
    const items = JSON.parse(row.snapshot_json) as SnapshotItem[];
    if (!items.length) throw new Error("Revision is empty");
    return this.applySnapshot(items, row.id, row.revision_no, mode);
  }

  updateDisplayConfig(config: DisplayConfig): LiveState {
    if (!this.active) return this.getState();
    // This is the default for the next queue load. The transport maxLines
    // command remains the live override for the current queue. If the current
    // pages are already stale, keep them stale until the operator explicitly
    // reloads a page.
    const pagesOutOfDate = this.active.state.pagesOutOfDate;
    this.active.state.displayConfig = config;
    if (!pagesOutOfDate) this.renderCurrent();
    this.active.state.version += 1;
    this.active.state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  private applySnapshot(
    items: SnapshotItem[],
    revisionId: string | null,
    revisionNo: number | null,
    mode: LiveApplyMode,
  ): LiveState {
    if (!this.active) throw new Error("No live session");
    const record = this.active;
    record.state.queuedItemIndex = null;
    record.state.queuedTitle = null;
    record.state.queuedPages = [];
    record.state.queuedMaxLines = null;
    record.state.appendedItems = [];
    record.state.stagePreview = false;
    if (mode === "now") {
      record.items = items;
      record.refreshPinnedItemIds = undefined;
      record.revisionId = revisionId;
      record.pending = null;
      record.transient = null;
      record.transientReturnItemIndex = null;
      record.state.itemIndex = 0;
      record.state.pageIndex = 0;
      record.state.halfPageMode = false;
      record.state.halfPageOffset = 0;
      record.state.maxLines = resolveItemMaxLines(
        items[0],
        record.state.displayConfig ?? getDisplayConfig(),
      );
      record.state.items = summaries(items);
      record.state.pendingUpdate = false;
      record.state.pendingRevision = null;
      this.renderCurrent();
    } else {
      record.pending = { items, revisionId, revisionNo };
      record.state.pendingUpdate = true;
      record.state.pendingRevision = revisionNo;
    }
    record.state.version += 1;
    record.state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  private applyPending(): void {
    const record = this.active;
    if (!record?.pending) return;
    record.items = record.pending.items;
    record.refreshPinnedItemIds = undefined;
    record.revisionId = record.pending.revisionId;
    record.pending = null;
    record.transient = null;
    record.transientReturnItemIndex = null;
    record.state.itemIndex = 0;
    record.state.pageIndex = 0;
    record.state.halfPageMode = false;
    record.state.halfPageOffset = 0;
    record.state.maxLines = resolveItemMaxLines(
      record.items[0],
      record.state.displayConfig ?? getDisplayConfig(),
    );
    record.state.items = summaries(record.items);
    record.state.pendingUpdate = false;
    record.state.pendingRevision = null;
    record.state.queuedMaxLines = null;
    record.state.appendedItems = [];
    record.state.stagePreview = false;
    this.renderCurrent();
  }

  command(command: Record<string, unknown>): LiveState {
    if (!this.active) return idleState();
    const state = this.active.state;
    const settings = getAppSettings();
    const previousItemIndex = state.itemIndex;
    const previousPageIndex = state.pageIndex;

    switch (command.type) {
      case "next":
        this.move(1);
        break;
      case "prev":
        this.move(-1);
        break;
      case "transition": {
        state.transition = command.value === "scroll" ? "scroll" : "fade";
        break;
      }
      case "stagePreview": {
        if (
          state.queuedItemIndex == null ||
          state.queuedItemIndex === state.itemIndex ||
          !state.queuedPages?.length
        ) {
          break;
        }
        state.stagePreview = !state.stagePreview;
        break;
      }
      case "obsForward": {
        state.obsForward =
          typeof command.value === "boolean" ? command.value : !state.obsForward;
        break;
      }
      case "rClickerTarget": {
        state.rClickerTarget =
          command.value === "obs"
            ? "obs"
            : command.value === "sm"
              ? "sm"
              : state.rClickerTarget === "sm"
                ? "obs"
                : "sm";
        break;
      }
      case "nextHalf": {
        if (state.pagesOutOfDate) this.renderCurrent();
        const pages = state.pages;
        if (!pages.length) break;
        if (!state.halfPageMode) {
          if (state.pageIndex + 1 < pages.length) {
            state.halfPageMode = true;
            state.halfPageOffset = 1;
            state.blank = false;
          }
          break;
        }
        if (state.halfPageOffset === 1 && state.pageIndex + 1 < pages.length) {
          state.pageIndex += 1;
          state.halfPageOffset = state.pageIndex + 1 < pages.length ? 1 : 0;
          state.blank = false;
        } else if (state.halfPageOffset === 0 && state.pageIndex + 1 >= pages.length) {
          state.halfPageMode = false;
          state.halfPageOffset = 0;
          state.blank = false;
        }
        break;
      }
      case "prevHalf": {
        if (state.pagesOutOfDate) this.renderCurrent();
        const pages = state.pages;
        if (!pages.length) break;
        const lastPage = pages.length - 1;
        if (!state.halfPageMode) {
          if (state.pageIndex > 0) {
            if (state.pageIndex >= lastPage) {
              state.halfPageMode = true;
              state.halfPageOffset = 0;
            } else {
              state.pageIndex -= 1;
              state.halfPageMode = true;
              state.halfPageOffset = 1;
            }
            state.blank = false;
          }
          break;
        }
        if (state.halfPageOffset === 0) {
          if (state.pageIndex > 0) {
            state.pageIndex -= 1;
            state.halfPageOffset = 1;
            state.blank = false;
          } else {
            state.halfPageMode = false;
            state.halfPageOffset = 0;
          }
          break;
        }
        if (state.pageIndex > 0) {
          state.pageIndex -= 1;
        } else {
          state.halfPageMode = false;
          state.halfPageOffset = 0;
        }
        state.blank = false;
        break;
      }
      case "page": {
        const delta = Number(command.delta ?? 0);
        if (state.pagesOutOfDate) this.renderCurrent();
        if (delta > 0 && this.commitQueuedItem()) {
          break;
        }
        if (this.active.transient) {
          this.setPage(state.pageIndex + delta);
          break;
        }
        if (settings.pageNavigation === "next-item" && Math.abs(delta) === 1) {
          const lastPage = Math.max(0, state.pageCount - 1);
          if (delta > 0 && state.pageIndex >= lastPage) {
            const nextItem = state.itemIndex + 1;
            if (nextItem >= 0 && nextItem < this.active.items.length) {
              this.setItem(nextItem);
              state.blank = false;
              break;
            }
          }
          if (delta < 0 && state.pageIndex <= 0) {
            const previousItem = state.itemIndex - 1;
            if (previousItem >= 0 && previousItem < this.active.items.length) {
              this.setItem(previousItem);
              state.pageIndex = Math.max(0, state.pageCount - 1);
              state.blank = false;
              break;
            }
          }
        }
        this.setPage(state.pageIndex + delta);
        break;
      }
      case "goto": {
        let selected = false;
        if (typeof command.pageIndex === "number") {
          const clickedIndex = command.pageIndex;
          const queuedPreview = state.queuedItemIndex != null;
          const oldClickedPage = queuedPreview
            ? state.queuedPages?.[clickedIndex]
            : state.pages?.[clickedIndex];
          if (state.pagesOutOfDate) this.renderCurrent();
          else if (!queuedPreview) this.reloadPage(clickedIndex);
          if (queuedPreview) {
            this.setItem(state.queuedItemIndex!);
          }
          this.setPage(
            mappedPageIndex(oldClickedPage, state.pages, clickedIndex),
          );
          selected = true;
        }
        if (typeof command.itemIndex === "number") {
          this.setItem(command.itemIndex);
          selected = true;
        }
        if (selected) state.blank = false;
        break;
      }
      case "queueItem": {
        this.queueItem(Number(command.itemIndex));
        break;
      }
      case "appendItem": {
        this.appendItem(Number(command.itemIndex));
        break;
      }
      case "refreshItems": {
        return this.refreshItems();
      }
      case "backingTrack": {
        const record = this.active;
        if (!record) break;
        const requestedIndex =
          typeof command.itemIndex === "number" && Number.isInteger(command.itemIndex)
            ? command.itemIndex
            : null;
        if (
          requestedIndex != null &&
          requestedIndex >= 0 &&
          requestedIndex < record.items.length &&
          requestedIndex !== state.itemIndex &&
          command.playing === true &&
          backingTrackForItem(record.items[requestedIndex], false)
        ) {
          // Starting a selected queued item's backing track also takes that
          // item live so the display receives the matching backing track.
          this.setItem(requestedIndex);
        }
        const currentItem = record.transient ?? record.items[state.itemIndex];
        const path =
          currentItem?.kind === "song" &&
          currentItem.backingTrackEnabled &&
          currentItem.backingTrackPath
            ? currentItem.backingTrackPath
            : "";
        if (path) {
          const mode =
            currentItem?.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed";
          const startRaw = Number(currentItem?.backingTrackStartSeconds);
          const start =
            Number.isFinite(startRaw) && startRaw >= 0 ? startRaw : null;
          const endRaw = Number(currentItem?.backingTrackEndSeconds);
          const end =
            Number.isFinite(endRaw) &&
            endRaw >= 0 &&
            (start == null || endRaw > start)
              ? endRaw
              : null;
          record.backingTrackKey = `${currentItem?.itemId ?? ""}:${path}:${mode}:${start ?? ""}:${end ?? ""}`;
          record.backingTrackPlaying = command.playing === true;
        }
        break;
      }
      case "blank":
        state.blank = typeof command.value === "boolean" ? command.value : !state.blank;
        break;
      case "transpose": {
        const delta = Number(command.delta ?? 0);
        state.transpose = Math.max(-24, Math.min(24, state.transpose + delta));
        this.renderCurrent();
        break;
      }
      case "maxLines": {
        const value = Math.max(1, Math.min(30, Number(command.value ?? 4)));
        const record = this.active;
        if (
          record &&
          state.queuedItemIndex != null &&
          state.queuedItemIndex !== state.itemIndex
        ) {
          const queued = record.items[state.queuedItemIndex];
          if (queued) {
            queued.maxLines = value;
            queued.maxLinesOverride = value;
            state.queuedMaxLines = value;
            this.persistItemMaxLines(queued, value);
            state.queuedPages = this.pagesFor(queued, value, state.queuedItemIndex);
            state.queuedOutOfDatePages = [];
            break;
          }
        }
        state.maxLines = value;
        this.rememberItemMaxLines(value);
        state.pagesOutOfDate = true;
        break;
      }
      case "videoSeek": {
        const seconds = Number(command.seconds ?? 0);
        if (Number.isFinite(seconds) && seconds >= 0) {
          state.videoSeek = {
            seconds: Math.min(86_400, seconds),
            token: (state.videoSeek?.token ?? 0) + 1,
          };
        }
        break;
      }
      case "verseOrder": {
        const value =
          typeof command.value === "string"
            ? formatVerseOrder(parseVerseOrder(command.value.slice(0, 1000)))
            : null;
        const record = this.active;
        if (
          record &&
          state.queuedItemIndex != null &&
          state.queuedItemIndex !== state.itemIndex
        ) {
          const queued = record.items[state.queuedItemIndex];
          if (queued && (queued.kind === "song" || queued.kind === "text")) {
            const resolved = value
              ? { value, source: "setlist" as const }
              : resolveVerseOrder(
                  null,
                  itemSongVerseOrder(queued),
                  itemText(queued),
                );
            queued.verseOrder = resolved.value;
            queued.verseOrderSource = resolved.source;
            this.persistItemVerseOrder(queued, value);
            state.queuedVerseOrder = resolved.value;
            state.queuedVerseOrderSource = resolved.source;
            state.queuedPageNames = pageNamesFor(queued);
            const maxLines =
              state.queuedMaxLines ??
              resolveItemMaxLines(
                queued,
                state.displayConfig ?? getDisplayConfig(),
              );
            state.queuedMaxLines = maxLines;
            state.queuedPages = this.pagesFor(
              queued,
              maxLines,
              state.queuedItemIndex,
            );
            state.queuedOutOfDatePages = [];
            break;
          }
        }
        const item = record
          ? record.transient ?? record.items[state.itemIndex]
          : undefined;
        if (item && (item.kind === "song" || item.kind === "text")) {
          const resolved = value
            ? { value, source: "setlist" as const }
            : resolveVerseOrder(
                null,
                itemSongVerseOrder(item),
                itemText(item),
              );
          item.verseOrder = resolved.value;
          item.verseOrderSource = resolved.source;
          this.persistItemVerseOrder(item, value);
          state.verseOrder = resolved.value;
          state.verseOrderSource = resolved.source;
        } else {
          state.verseOrder = value;
          state.verseOrderSource = value ? "setlist" : "none";
        }
        state.pageNames = pageNamesFor(item);
        state.pagesOutOfDate = true;
        break;
      }
      case "editPage": {
        const format =
          command.format === "text" ||
          command.format === "markdown" ||
          command.format === "html" ||
          command.format === "rst"
            ? command.format
            : null;
        this.editPage(
          Number(command.itemIndex),
          Number(command.pageIndex),
          String(command.source ?? ""),
          command.target === "setlist" || command.target === "source"
            ? command.target
            : "queue",
          format,
        );
        break;
      }
      case "deletePage": {
        this.deletePage(
          Number(command.itemIndex),
          Number(command.pageIndex),
          command.target === "setlist" ? "setlist" : "queue",
        );
        break;
      }
      case "setPageSplit": {
        const mode =
          command.mode === null
            ? null
            : typeof command.mode === "string" &&
                (PAGE_SPLIT_MODES as readonly string[]).includes(command.mode)
              ? (command.mode as PageSplitMode)
              : undefined;
        this.setPageSplit(
          Number(command.itemIndex),
          Number(command.groupIndex),
          Number(command.pageIndex),
          mode,
          typeof command.expanded === "boolean" ? command.expanded : undefined,
        );
        break;
      }
      case "footer":
        state.footer = String(command.text ?? "");
        break;
      case "bibleVerseNumbers":
        state.bibleVerseNumbers =
          typeof command.value === "boolean" ? command.value : !state.bibleVerseNumbers;
        break;
      case "autoplay": {
        const record = this.active;
        const item = record.items[state.itemIndex];
        if (!item || (item.kind !== "image_list" && item.kind !== "tarp")) break;
        const base = autoplayConfigFor(item);
        if (!base) break;
        const key = autoplayKey(item, state.itemIndex);
        if (command.reset === true) {
          if (state.autoplayOverrides?.[key]) {
            const next = { ...state.autoplayOverrides };
            delete next[key];
            state.autoplayOverrides = next;
          }
          break;
        }
        const current = state.autoplayOverrides?.[key] ?? base;
        const requestedMode: PlaybackMode | null =
          command.mode === "single" || command.mode === "loop" || command.mode === "bounce"
            ? command.mode
            : null;
        const nextSettings: LiveAutoplaySettings = {
          autoplay:
            typeof command.autoplay === "boolean" ? command.autoplay : current.autoplay,
          mode: requestedMode ?? current.mode,
          delaySeconds:
            typeof command.delaySeconds === "number" && Number.isFinite(command.delaySeconds)
              ? Math.max(1, Math.min(300, Math.round(command.delaySeconds)))
              : current.delaySeconds,
        };
        if (
          nextSettings.autoplay === base.autoplay &&
          nextSettings.mode === base.mode &&
          nextSettings.delaySeconds === base.delaySeconds
        ) {
          if (state.autoplayOverrides?.[key]) {
            const next = { ...state.autoplayOverrides };
            delete next[key];
            state.autoplayOverrides = next;
          }
        } else {
          state.autoplayOverrides = {
            ...(state.autoplayOverrides ?? {}),
            [key]: nextSettings,
          };
        }
        break;
      }
      default:
        break;
    }

    if (
      settings.autoShowOnPageChange &&
      (state.itemIndex !== previousItemIndex || state.pageIndex !== previousPageIndex)
    ) {
      state.blank = false;
    }

    this.syncPagePresentation();
    state.version += 1;
    state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  quickText(text: string): LiveState {
    if (!this.active) return idleState();
    const record = this.active;
    const resolved = resolveVerseOrder(null, null, text);
    const item: SnapshotItem = {
      kind: "text",
      itemId: null,
      songId: null,
      title: "Quick text",
      content: text,
      format: "text",
      textAlign: "left",
      transpose: 0,
      maxLines: record.state.maxLines,
      verseOrder: resolved.value,
      verseOrderSource: resolved.source,
      notes: null,
    };
    return this.appendQuickItem(item);
  }

  /**
   * Replace the live page queue with a one-off text overlay, mirroring the
   * Songs page "Make LIVE Now" action. The set list is never modified.
   */
  quickTextNow(text: string): LiveState {
    if (!this.active) return idleState();
    const record = this.active;
    const resolved = resolveVerseOrder(null, null, text);
    const item: SnapshotItem = {
      kind: "text",
      itemId: null,
      songId: null,
      title: "Quick text",
      content: text,
      format: "text",
      textAlign: "left",
      transpose: 0,
      maxLines: record.state.maxLines,
      verseOrder: resolved.value,
      verseOrderSource: resolved.source,
      notes: null,
    };
    if (!record.transient) {
      record.transientReturnItemIndex =
        record.state.itemIndex >= 0 ? record.state.itemIndex : 0;
    }
    record.transient = item;
    record.quickAppendedItems = [];
    record.state.mode = "text";
    record.state.title = "Quick text";
    record.state.itemIndex = -1;
    record.state.pageIndex = 0;
    record.state.halfPageMode = false;
    record.state.halfPageOffset = 0;
    record.state.blank = false;
    record.state.appendedItems = [];
    record.state.queuedItemIndex = null;
    record.state.queuedTitle = null;
    record.state.queuedPages = [];
    record.state.queuedMaxLines = null;
    record.state.queuedOutOfDatePages = [];
    record.state.stagePreview = false;
    this.renderCurrent();
    record.state.version += 1;
    record.state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  private songSnapshot(
    songId: string,
    options: { keyOverride?: string | null; transpose?: number; verseOrder?: string | null },
    maxLines: number,
  ): SnapshotItem {
    const song = db.prepare("SELECT * FROM songs WHERE id = ?").get(songId) as
      | (Song & {
          lyrics_markdown: number;
          verse_order: string | null;
          page_overrides_json?: string | null;
        })
      | undefined;
    if (!song) throw new Error("Song not found");
    const resolved = resolveVerseOrder(
      options.verseOrder,
      song.verse_order,
      song.lyrics,
    );
    return {
      kind: "song",
      itemId: null,
      songId: song.id,
      title: song.title,
      lyrics: song.lyrics,
      lyricsMarkdown: Boolean(song.lyrics_markdown),
      key: song.key,
      keyOverride: options.keyOverride ?? null,
      transpose: options.transpose ?? 0,
      maxLines,
      verseOrder: resolved.value,
      verseOrderSource: resolved.source,
      sourcePageOverrides: parsePageOverrides(song.page_overrides_json),
      notes: null,
    };
  }

  quickSong(
    songId: string,
    options: { keyOverride?: string | null; transpose?: number; verseOrder?: string | null } = {},
  ): LiveState {
    if (!this.active) return idleState();
    const record = this.active;
    const item = this.songSnapshot(songId, options, record.state.maxLines);
    if (!record.transient) {
      record.transientReturnItemIndex =
        record.state.itemIndex >= 0 ? record.state.itemIndex : 0;
    }
    record.transient = item;
    record.quickAppendedItems = [];
    record.state.mode = "song";
    record.state.title = item.title;
    record.state.itemIndex = -1;
    record.state.pageIndex = 0;
    record.state.halfPageMode = false;
    record.state.halfPageOffset = 0;
    record.state.blank = false;
    record.state.appendedItems = [];
    this.renderCurrent();
    record.state.version += 1;
    record.state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  appendSong(
    songId: string,
    options: { keyOverride?: string | null; transpose?: number; verseOrder?: string | null } = {},
  ): LiveState {
    if (!this.active) throw new Error("Start a live session first");
    const item = this.songSnapshot(songId, options, this.active.state.maxLines);
    return this.appendQuickItem(item);
  }

  quickVideo(videoPath: string, title?: string): LiveState {
    if (!this.active) throw new Error("Start a live session first");
    const content = videoPath.replace(/\\/g, "/").replace(/^\/+/, "");
    const absolute = resolveVideo(content);
    if (!absolute || !fs.existsSync(absolute)) throw new Error("Video not found");
    const record = this.active;
    const item: SnapshotItem = {
      kind: "video",
      itemId: null,
      songId: null,
      title: title?.trim() || content.split("/").pop() || "Video",
      content,
      imageFit: "scale",
      transpose: 0,
      maxLines: record.state.maxLines,
      verseOrder: null,
      notes: null,
    };
    return this.appendQuickItem(item);
  }

  quickImage(imagePath: string, title?: string): LiveState {
    if (!this.active) throw new Error("Start a live session first");
    const content = imagePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const absolute = resolveImage(content);
    if (!absolute || !fs.existsSync(absolute)) throw new Error("Image not found");
    const record = this.active;
    const item: SnapshotItem = {
      kind: "image",
      itemId: null,
      songId: null,
      title: title?.trim() || content.split("/").pop() || "Image",
      content,
      imageFit: "scale",
      transpose: 0,
      maxLines: record.state.maxLines,
      verseOrder: null,
      notes: null,
    };
    return this.appendQuickItem(item);
  }

  /**
   * Append a one-off text/image to the live page queue and make its first page
   * active. Existing set-list and appended pages stay in the queue.
   */
  private appendQuickItem(item: SnapshotItem): LiveState {
    const record = this.active;
    if (!record) return idleState();
    const state = record.state;

    // Leave a quick-song overlay without discarding the
    // underlying live page queue.
    if (record.transient) {
      const returnIndex = record.transientReturnItemIndex;
      record.transient = null;
      record.transientReturnItemIndex = null;
      if (
        returnIndex != null &&
        returnIndex >= 0 &&
        returnIndex < record.items.length
      ) {
        state.itemIndex = returnIndex;
      } else if (state.itemIndex < 0 || state.itemIndex >= record.items.length) {
        state.itemIndex = 0;
      }
      state.pageIndex = 0;
      state.halfPageMode = false;
      state.halfPageOffset = 0;
    }

    record.quickAppendedItems = [...(record.quickAppendedItems ?? []), item];
    state.queuedItemIndex = null;
    state.queuedTitle = null;
    state.queuedPages = [];
    state.queuedMaxLines = null;
    state.queuedOutOfDatePages = [];
    state.stagePreview = false;

    const addedPages = this.pagesFor(
      item,
      resolveItemMaxLines(item, state.displayConfig ?? getDisplayConfig()),
    ).length;
    this.renderCurrent();
    const firstPage = addedPages
      ? state.pageCount - addedPages
      : Math.max(0, state.pageCount - 1);
    state.pageIndex = Math.max(
      0,
      Math.min(firstPage, Math.max(0, state.pageCount - 1)),
    );
    state.blank = false;
    state.halfPageMode = false;
    state.halfPageOffset = 0;
    this.syncPagePresentation();
    state.version += 1;
    state.updatedAt = now();
    this.persist();
    this.broadcast();
    return this.getState();
  }

  /**
   * Keep the display mode and title in step with appended pages so an image
   * or text page added to the queue renders with the right template.
   */
  private syncPagePresentation(): void {
    const record = this.active;
    if (!record) return;
    const page = record.state.pages[record.state.pageIndex];
    if (!page) return;
    if (page.itemKind) record.state.mode = page.itemKind;
    if (page.itemTitle) record.state.title = page.itemTitle;
  }

  private clearQueuePageOverrides(itemIndex: number): void {
    const record = this.active;
    if (!record?.queuePageOverrides) return;
    delete record.queuePageOverrides[String(itemIndex)];
    if (!Object.keys(record.queuePageOverrides).length) {
      record.queuePageOverrides = undefined;
    }
  }

  private setItem(index: number): void {
    if (!this.active) return;
    const { state, items } = this.active;
    if (index < 0 || index >= items.length) return;
    // Committing the queued item keeps its queue-only page edits. Loading an
    // item from anywhere else is a fresh queue load and discards them.
    if (state.queuedItemIndex !== index) this.clearQueuePageOverrides(index);
    this.active.transient = null;
    this.active.transientReturnItemIndex = null;
    state.queuedItemIndex = null;
    state.queuedTitle = null;
    state.queuedPages = [];
    state.queuedMaxLines = null;
    state.queuedOutOfDatePages = [];
    state.outOfDatePages = [];
    state.appendedItems = [];
    this.active.quickAppendedItems = [];
    state.itemIndex = index;
    state.pageIndex = 0;
    state.halfPageMode = false;
    state.halfPageOffset = 0;
    state.stagePreview = false;
    state.mode = items[index].kind;
    state.title = items[index].title;
    state.maxLines = resolveItemMaxLines(
      items[index],
      state.displayConfig ?? getDisplayConfig(),
    );
    this.renderCurrent();
  }

  private queueItem(index: number): void {
    if (!this.active) return;
    const { state, items } = this.active;
    if (!Number.isFinite(index) || index < 0 || index >= items.length) return;
    this.clearQueuePageOverrides(index);
    const item = items[index];
    state.queuedItemIndex = index;
    state.queuedTitle = item.title;
    state.stagePreview = false;
    state.queuedMaxLines = resolveItemMaxLines(
      item,
      state.displayConfig ?? getDisplayConfig(),
    );
    state.queuedPages = this.pagesFor(item, state.queuedMaxLines, index);
    state.queuedOutOfDatePages = [];
  }

  private commitQueuedItem(): boolean {
    if (!this.active) return false;
    const state = this.active.state;
    const index = state.queuedItemIndex;
    if (index == null) return false;
    if (index < 0 || index >= this.active.items.length) {
      state.queuedItemIndex = null;
      state.queuedTitle = null;
      state.queuedPages = [];
      return false;
    }
    this.setItem(index);
    return true;
  }

  private appendItem(index: number): void {
    if (!this.active) return;
    const { state, items } = this.active;
    if (!Number.isFinite(index) || index < 0 || index >= items.length) return;
    this.clearQueuePageOverrides(index);
    // Appending affects the live page queue; return the Pages panel to the
    // live queue instead of leaving a previously queued item preview visible.
    state.queuedItemIndex = null;
    state.queuedTitle = null;
    state.queuedPages = [];
    state.queuedOutOfDatePages = [];
    state.outOfDatePages = [];
    state.appendedItems = [...(state.appendedItems ?? []), index];
    state.halfPageMode = false;
    state.halfPageOffset = 0;
    this.renderCurrent();
  }

  private setPage(index: number): void {
    if (!this.active) return;
    const state = this.active.state;
    state.pageIndex = Math.max(0, Math.min(index, Math.max(0, state.pageCount - 1)));
    state.halfPageMode = false;
    state.halfPageOffset = 0;
    this.syncPagePresentation();
  }

  private move(delta: number): void {
    if (!this.active) return;
    const record = this.active;
    const { state, items } = record;
    if (state.pagesOutOfDate) this.renderCurrent();
    state.halfPageMode = false;
    state.halfPageOffset = 0;

    if (delta > 0 && this.commitQueuedItem()) return;

    if (record.transient) {
      // A quick song/text/image is a temporary overlay item. Its pages behave
      // like any other item; don't discard it just because the operator
      // advances or goes back a page.
      const nextPage = state.pageIndex + delta;
      if (nextPage >= 0 && nextPage < state.pageCount) {
        state.pageIndex = nextPage;
        return;
      }
      // At the end of a transient item, resume the item that was live before
      // it, or apply a queued snapshot when one is waiting.
      if (delta > 0) {
        if (record.pending) {
          this.applyPending();
        } else if (items.length) {
          const returnIndex = record.transientReturnItemIndex ?? 0;
          this.setItem(Math.max(0, Math.min(returnIndex, items.length - 1)));
        }
      }
      return;
    }

    if (delta > 0 && record.pending && state.pageIndex >= Math.max(0, state.pageCount - 1)) {
      this.applyPending();
      return;
    }

    const nextPage = state.pageIndex + delta;
    if (nextPage >= 0 && nextPage < state.pageCount) {
      state.pageIndex = nextPage;
      return;
    }

    const nextItem = state.itemIndex + (delta > 0 ? 1 : -1);
    if (nextItem < 0 || nextItem >= items.length) return;
    this.setItem(nextItem);
  }

  private saveActiveSetlistToGit(): void {
    const setlistId = this.active?.setlistId;
    if (!setlistId) return;
    void import("./git-store.js")
      .then(({ saveSetlistToGit }) => saveSetlistToGit(setlistId))
      .catch(() => undefined);
  }

  private saveSongToGit(songId: string): void {
    void import("./git-store.js")
      .then(({ saveSongToGit }) => saveSongToGit(songId))
      .catch(() => undefined);
  }

  private persistItemMaxLines(item: SnapshotItem, value: number): void {
    const record = this.active;
    if (!record || !item.itemId) return;
    db.prepare(
      "UPDATE setlist_items SET max_lines = ?, max_lines_override = ? WHERE id = ?",
    ).run(value, value, item.itemId);
    if (record.setlistId) {
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        now(),
        record.setlistId,
      );
    }
    this.persistSnapshotItems();
    this.saveActiveSetlistToGit();
  }

  private rememberItemMaxLines(value: number): void {
    const record = this.active;
    if (!record || record.transient) return;
    const item = record.items[record.state.itemIndex];
    if (!item) return;
    item.maxLines = value;
    item.maxLinesOverride = value;
    this.persistItemMaxLines(item, value);
  }

  private persistItemVerseOrder(
    item: SnapshotItem,
    value: string | null,
  ): void {
    const record = this.active;
    if (!record || !item.itemId) return;
    db.prepare("UPDATE setlist_items SET verse_order = ? WHERE id = ?").run(
      value,
      item.itemId,
    );
    if (record.setlistId) {
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        now(),
        record.setlistId,
      );
    }
    this.persistSnapshotItems();
    this.saveActiveSetlistToGit();
  }

  private renderCurrent(): void {
    if (!this.active) return;
    const record = this.active;
    const previousPage = record.state.pages[record.state.pageIndex];
    const previousPageIndex = record.state.pageIndex;
    const item = record.transient ?? record.items[record.state.itemIndex];
    if (!item) {
      record.state.pages = [];
      record.state.pageCount = 0;
      record.state.pagesOutOfDate = false;
      return;
    }
    const pages = this.pagesFor(
      item,
      undefined,
      record.transient ? -1 : record.state.itemIndex,
    );
    const displayConfig = record.state.displayConfig ?? getDisplayConfig();
    const appendedPages = record.transient
      ? []
      : (record.state.appendedItems ?? []).flatMap((index) => {
          const appended = record.items[index];
          return appended
            ? this.pagesFor(
                appended,
                resolveItemMaxLines(appended, displayConfig),
                index,
              )
            : [];
        });
    const quickPages = record.transient
      ? []
      : (record.quickAppendedItems ?? []).flatMap((quick) =>
          this.pagesFor(quick, resolveItemMaxLines(quick, displayConfig)),
        );
    record.state.pages = [...pages, ...appendedPages, ...quickPages].map(
      (page, index) => ({
        ...page,
        index,
      }),
    );
    record.state.pageCount = record.state.pages.length;
    record.state.pageIndex = mappedPageIndex(
      previousPage,
      record.state.pages,
      previousPageIndex,
    );
    if (record.state.halfPageMode && record.state.pageIndex + 1 >= record.state.pages.length) {
      record.state.halfPageOffset = 0;
    }
    record.state.title = item.title;
    record.state.mode = item.kind;

    if (record.state.queuedItemIndex != null) {
      const queued = record.items[record.state.queuedItemIndex];
      if (queued) {
        record.state.queuedMaxLines = resolveItemMaxLines(queued, displayConfig);
        record.state.queuedPages = this.pagesFor(
          queued,
          record.state.queuedMaxLines,
          record.state.queuedItemIndex ?? 0,
        );
      }
    }
    record.state.pagesOutOfDate = false;
    record.state.outOfDatePages = [];
    record.state.queuedOutOfDatePages = [];
    this.syncPagePresentation();
  }

  previewPageSource(
    itemIndex: number,
    source: string,
    format?: TextFormat | null,
  ): { html: string; section: string | null } {
    const record = this.active;
    if (!record) throw new Error("No live session");
    const item = record.items[itemIndex];
    if (!item) throw new Error("Item not found");
    if (item.kind !== "song" && item.kind !== "text" && item.kind !== "bible") {
      throw new Error("This page cannot be edited here");
    }
    const effectiveFormat = format ?? item.format ?? null;
    return renderPageSource(item, source, record.state.transpose, effectiveFormat);
  }

  private editPage(
    itemIndex: number,
    pageIndex: number,
    source: string,
    target: "queue" | "setlist" | "source",
    format: TextFormat | null = null,
  ): void {
    const record = this.active;
    if (!record || !Number.isInteger(itemIndex) || itemIndex < 0) return;
    if (!Number.isInteger(pageIndex) || pageIndex < 0) return;
    const item = record.items[itemIndex];
    if (!item) return;
    if (item.kind !== "song" && item.kind !== "text" && item.kind !== "bible") return;

    const effectiveFormat = format ?? item.format ?? null;
    const rendered = renderPageSource(
      item,
      source,
      record.state.transpose,
      effectiveFormat,
    );
    const override: PageOverride = {
      source,
      html: rendered.html,
      section: rendered.section,
      format: effectiveFormat,
      updatedAt: now(),
    };
    const key = String(pageIndex);
    const isQueued =
      record.state.queuedItemIndex != null &&
      itemIndex === record.state.queuedItemIndex &&
      itemIndex !== record.state.itemIndex;

    if (target !== "queue") {
      const queue = record.queuePageOverrides?.[String(itemIndex)];
      if (queue) {
        delete queue[key];
        if (!Object.keys(queue).length) delete record.queuePageOverrides?.[String(itemIndex)];
      }
    }

    if (item.kind === "bible" && target !== "queue") {
      if (!item.itemId) return;
      const cachedPages = [...(item.cachedPages ?? [])];
      const existing = cachedPages[pageIndex];
      const nextPage = {
        index: pageIndex,
        section: rendered.section,
        html: rendered.html,
        source,
        format: effectiveFormat ?? "text",
      };
      if (existing) cachedPages[pageIndex] = { ...existing, ...nextPage };
      else cachedPages[pageIndex] = nextPage;
      item.cachedPages = cachedPages.map((page, index) => ({ ...page, index }));
      if (item.pageOverrides?.[key]) {
        const nextOverrides = { ...item.pageOverrides };
        delete nextOverrides[key];
        item.pageOverrides = nextOverrides;
        this.persistItemPageOverrides(item);
      }
      this.persistItemCachedBiblePages(item);
      this.persistSnapshotItems();
    } else if (target === "setlist") {
      if (!item.itemId) return;
      item.pageOverrides = { ...(item.pageOverrides ?? {}), [key]: override };
      this.persistItemPageOverrides(item);
    } else if (target === "source") {
      if (item.kind === "song" && item.songId) {
        item.sourcePageOverrides = {
          ...(item.sourcePageOverrides ?? {}),
          [key]: override,
        };
        if (item.pageOverrides?.[key]) {
          const next = { ...item.pageOverrides };
          delete next[key];
          item.pageOverrides = next;
        }
        this.persistSongPageOverrides(item.songId, item.sourcePageOverrides);
        this.persistItemPageOverrides(item);
      } else if (item.itemId) {
        // Text items live only inside a set list, so "Save to text" persists
        // the same page-level override on the item that owns the text.
        item.pageOverrides = { ...(item.pageOverrides ?? {}), [key]: override };
        this.persistItemPageOverrides(item);
      } else {
        return;
      }
    } else {
      record.queuePageOverrides ??= {};
      record.queuePageOverrides[String(itemIndex)] ??= {};
      record.queuePageOverrides[String(itemIndex)][key] = override;
    }

    if (target !== "queue") this.persistSnapshotItems();

    if (isQueued) {
      const queuedPages = (record.state.queuedPages ?? [])
        .filter(
          (page) =>
            page.itemIndex === itemIndex &&
            page.sourcePageIndex === pageIndex,
        )
        .map((page) => page.index);
      record.state.queuedOutOfDatePages = [
        ...new Set([
          ...(record.state.queuedOutOfDatePages ?? []),
          ...queuedPages,
        ]),
      ].sort((a, b) => a - b);
    } else {
      const livePages = record.state.pages
        .filter(
          (page) =>
            page.itemIndex === itemIndex && page.sourcePageIndex === pageIndex,
        )
        .map((page) => page.index);
      record.state.outOfDatePages = [
        ...new Set([...(record.state.outOfDatePages ?? []), ...livePages]),
      ].sort((a, b) => a - b);
    }
  }

  /**
   * Remove one page from an item's page queue. Queue deletions live only in
   * the running session; set-list deletions are persisted on the item and
   * survive reloads. Deleted pages are represented as override tombstones so
   * later page edits keep their original page numbering.
   */
  private deletePage(
    itemIndex: number,
    pageIndex: number,
    target: "queue" | "setlist",
  ): void {
    const record = this.active;
    if (!record || !Number.isInteger(itemIndex) || itemIndex < 0) return;
    if (!Number.isInteger(pageIndex) || pageIndex < 0) return;
    const item = record.items[itemIndex];
    if (!item) return;
    if (item.kind !== "song" && item.kind !== "text" && item.kind !== "bible") return;

    if (item.kind === "bible" && target === "setlist") {
      if (!item.itemId) return;
      const key = String(pageIndex);
      const queue = record.queuePageOverrides?.[String(itemIndex)];
      if (queue) {
        delete queue[key];
        if (!Object.keys(queue).length) {
          delete record.queuePageOverrides?.[String(itemIndex)];
        }
      }
      item.cachedPages = (item.cachedPages ?? [])
        .filter((_page, index) => index !== pageIndex)
        .map((page, index) => ({ ...page, index }));
      if (item.pageOverrides && Object.keys(item.pageOverrides).length) {
        item.pageOverrides = {};
        this.persistItemPageOverrides(item);
      }
      this.persistItemCachedBiblePages(item);
      this.persistSnapshotItems();
      this.renderCurrent();
      return;
    }

    const tombstone: PageOverride = {
      source: "",
      html: "",
      section: null,
      updatedAt: now(),
      deleted: true,
    };
    const key = String(pageIndex);

    if (target === "setlist") {
      if (!item.itemId) return;
      const queue = record.queuePageOverrides?.[String(itemIndex)];
      if (queue) {
        delete queue[key];
        if (!Object.keys(queue).length) {
          delete record.queuePageOverrides?.[String(itemIndex)];
        }
      }
      item.pageOverrides = { ...(item.pageOverrides ?? {}), [key]: tombstone };
      this.persistItemPageOverrides(item);
      this.persistSnapshotItems();
    } else {
      record.queuePageOverrides ??= {};
      record.queuePageOverrides[String(itemIndex)] ??= {};
      record.queuePageOverrides[String(itemIndex)][key] = tombstone;
    }

    this.renderCurrent();
  }

  private setPageSplit(
    itemIndex: number,
    groupIndex: number,
    pageIndex: number,
    mode: PageSplitMode | null | undefined,
    expanded: boolean | undefined,
  ): void {
    const record = this.active;
    if (!record) return;
    if (!Number.isInteger(itemIndex) || itemIndex < 0) return;
    const item = record.items[itemIndex];
    if (!item) return;
    if (item.kind !== "song" && item.kind !== "text") return;
    item.pageSplits = updatePageSplitSettings(item.pageSplits ?? {}, {
      ...(mode !== undefined
        ? { groupIndex: Math.max(0, Math.trunc(groupIndex)), mode }
        : {}),
      ...(expanded !== undefined
        ? { pageIndex: Math.max(0, Math.trunc(pageIndex)), expanded }
        : {}),
    });
    this.persistItemPageSplits(item);
    this.persistSnapshotItems();
    const queuedOnly =
      record.state.queuedItemIndex != null &&
      record.state.queuedItemIndex === itemIndex &&
      record.state.queuedItemIndex !== record.state.itemIndex;
    if (queuedOnly) {
      const displayConfig = record.state.displayConfig ?? getDisplayConfig();
      record.state.queuedMaxLines =
        record.state.queuedMaxLines ?? resolveItemMaxLines(item, displayConfig);
      record.state.queuedPages = this.pagesFor(
        item,
        record.state.queuedMaxLines ?? resolveItemMaxLines(item, displayConfig),
        itemIndex,
      );
      record.state.queuedOutOfDatePages = [];
      return;
    }
    this.renderCurrent();
  }

  private persistItemPageSplits(item: SnapshotItem): void {
    const record = this.active;
    if (!record || !item.itemId) return;
    const settings = item.pageSplits ?? {};
    db.prepare("UPDATE setlist_items SET page_splits_json = ? WHERE id = ?").run(
      Object.keys(settings).length ? JSON.stringify(settings) : null,
      item.itemId,
    );
    if (record.setlistId) {
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        now(),
        record.setlistId,
      );
    }
    this.saveActiveSetlistToGit();
  }

  private persistItemPageOverrides(item: SnapshotItem): void {
    const record = this.active;
    if (!record || !item.itemId) return;
    db.prepare("UPDATE setlist_items SET page_overrides_json = ? WHERE id = ?").run(
      JSON.stringify(item.pageOverrides ?? {}),
      item.itemId,
    );
    if (record.setlistId) {
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        now(),
        record.setlistId,
      );
    }
    this.saveActiveSetlistToGit();
  }

  private persistItemCachedBiblePages(item: SnapshotItem): void {
    const record = this.active;
    if (!record || !item.itemId) return;
    db.prepare("UPDATE setlist_items SET cached_pages_json = ? WHERE id = ?").run(
      serializeCachedBiblePages({
        pages: item.cachedPages ?? [],
        maxLines: item.cachedPagesMaxLines ?? null,
      }),
      item.itemId,
    );
    if (record.setlistId) {
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        now(),
        record.setlistId,
      );
    }
    this.saveActiveSetlistToGit();
  }

  private persistSongPageOverrides(
    songId: string,
    overrides: Record<string, PageOverride>,
  ): void {
    db.prepare(
      "UPDATE songs SET page_overrides_json = ?, updated_at = ? WHERE id = ?",
    ).run(JSON.stringify(overrides), now(), songId);
    this.saveSongToGit(songId);
  }

  private persistSnapshotItems(): void {
    const record = this.active;
    if (!record) return;
    db.prepare("UPDATE service_sessions SET snapshot_json = ? WHERE id = ?").run(
      JSON.stringify(record.items),
      record.id,
    );
  }

  private pageOverrideFor(
    item: SnapshotItem,
    itemIndex: number,
    pageIndex: number,
  ): PageOverride | undefined {
    const key = String(pageIndex);
    return (
      this.active?.queuePageOverrides?.[String(itemIndex)]?.[key] ??
      item.pageOverrides?.[key] ??
      item.sourcePageOverrides?.[key]
    );
  }

  /**
   * Apply a saved page edit to the live page in place. Unlike a full
   * renderCurrent this leaves every other page (and the item's pagination)
   * exactly as the operator last saw it.
   */
  private reloadPage(pageIndex: number): void {
    const record = this.active;
    if (!record) return;
    const page = record.state.pages[pageIndex];
    if (!page) return;
    let nextPage = page;
    if (page.itemIndex != null && page.sourcePageIndex != null) {
      const item = record.items[page.itemIndex];
      const override = item
        ? this.pageOverrideFor(item, page.itemIndex, page.sourcePageIndex)
        : undefined;
      if (item && override) {
        const rendered = renderPageSource(
          item,
          override.source,
          record.state.transpose,
          override.format ?? null,
        );
        nextPage = {
          ...page,
          html: rendered.html,
          section: rendered.section,
          source: override.source,
          format: override.format ?? page.format ?? null,
          edited: true,
        };
      } else if (item && item.kind === "bible") {
        const cached = item.cachedPages?.[page.sourcePageIndex];
        if (cached) {
          nextPage = {
            ...page,
            html: cached.html,
            section: cached.section,
            source: cached.source ?? page.source,
            format: cached.format ?? page.format ?? null,
            edited: true,
          };
        }
      }
    }
    if (nextPage !== page) {
      record.state.pages = record.state.pages.map((entry, index) =>
        index === pageIndex ? nextPage : entry,
      );
    }
    record.state.outOfDatePages = (record.state.outOfDatePages ?? []).filter(
      (index) => index !== pageIndex,
    );
  }

  private pagesFor(
    item: SnapshotItem,
    maxLinesOverride?: number,
    itemIndex?: number,
  ): LiveState["pages"] {
    if (!this.active) return [];
    const stored = this.active.state.displayConfig;
    const config = { ...getDisplayConfig(), ...(stored ?? {}) };
    const pages =
      item.kind === "tarp"
        ? (() => {
            const content = parseTarpItemContent(item.content);
            return content ? renderTarpPages(content.presentationId) : [];
          })()
        : buildPages(item, this.active.state.transpose, {
            maxLines: maxLinesOverride ?? (this.active.state.maxLines || config.maxLines),
            maxWords: config.maxWords,
            smartPageSplits: config.smartPageSplits,
            smartWrapMinWords: config.smartWrapMinWords,
            smartWrapModules: config.smartWrapModules,
            textScale: config.textScale,
          });
    const visible: LiveState["pages"] = [];
    for (const page of pages) {
      page.itemIndex = itemIndex;
      page.sourcePageIndex = page.index;
      page.itemKind = item.kind;
      page.itemTitle = item.title;
      const override =
        itemIndex == null
          ? undefined
          : this.pageOverrideFor(item, itemIndex, page.index);
      // Deleted pages are filtered after sourcePageIndex is recorded so page
      // overrides and tombstones keep referring to the item's original page.
      if (override?.deleted) continue;
      if (override) {
        const rendered = renderPageSource(
          item,
          override.source,
          this.active.state.transpose,
          override.format ?? null,
        );
        page.html = rendered.html;
        page.section = rendered.section;
        page.source = override.source;
        page.format = override.format ?? page.format ?? null;
        page.edited = true;
      }
      const stingerOverride = item.stingerPageOverrides?.[String(page.index + 1)];
      const stingerId =
        stingerOverride === NO_STINGER_ID
          ? null
          : stingerOverride ?? item.stingerId ?? null;
      page.stinger = stingerId ? getStinger(stingerId) : null;
      visible.push(page);
    }
    return visible.map((page, index) => ({ ...page, index }));
  }

  private scheduleAutoplay(): void {
    if (this.autoplayTimer) {
      clearTimeout(this.autoplayTimer);
      this.autoplayTimer = null;
    }
    const record = this.active;
    if (!record || record.state.blank) return;
    const item = record.transient ?? record.items[record.state.itemIndex];
    if (!item) return;
    const override = record.transient
      ? null
      : record.state.autoplayOverrides?.[autoplayKey(item, record.state.itemIndex)];
    const autoplay = resolvedAutoplayConfig(item, override);
    if (!autoplay?.autoplay) return;
    const count = this.pagesFor(item).length;
    if (count < 2 || record.state.pageIndex >= count) return;
    if (autoplay.mode === "single" && record.state.pageIndex >= count - 1) return;
    this.autoplayTimer = setTimeout(
      () => this.advanceAutoplay(),
      Math.max(1, autoplay.delaySeconds) * 1000,
    );
  }

  private advanceAutoplay(): void {
    this.autoplayTimer = null;
    const record = this.active;
    if (!record || record.state.blank) return;
    const item = record.transient ?? record.items[record.state.itemIndex];
    if (!item) return;
    const override = record.transient
      ? null
      : record.state.autoplayOverrides?.[autoplayKey(item, record.state.itemIndex)];
    const autoplay = resolvedAutoplayConfig(item, override);
    if (!autoplay?.autoplay) return;
    const count = this.pagesFor(item).length;
    if (count < 2) return;
    const step = nextPlaybackPage(
      record.state.pageIndex,
      count,
      autoplay.mode,
      record.autoplayDirection,
    );
    record.autoplayDirection = step.direction;
    if (step.done || step.pageIndex === record.state.pageIndex) return;
    record.state.pageIndex = step.pageIndex;
    this.syncPagePresentation();
    record.state.version += 1;
    record.state.updatedAt = now();
    this.persist();
    this.broadcast();
  }

  private persist(): void {
    if (!this.active) return;
    db.prepare(
      `INSERT INTO live_state (session_id, state_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
    ).run(this.active.id, JSON.stringify(this.active.state), now());
    db.prepare(
      "UPDATE service_sessions SET status = ?, revision_id = ?, pending_json = ? WHERE id = ?",
    ).run(
      this.active.status,
      this.active.revisionId,
      this.active.pending ? JSON.stringify(this.active.pending) : null,
      this.active.id,
    );
  }

  private broadcast(): void {
    if (!this.active) return;
    const state = this.getState();
    this.emit("control", state);
    this.emit("outputs", state);
    this.notify(state);
    this.scheduleAutoplay();
  }
}

export const live = new LiveService();
export type { SnapshotItem };
