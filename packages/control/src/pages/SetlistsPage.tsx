import { useEffect, useRef, useState } from "react";
import {
  NO_BACKGROUND_ID,
  NO_STINGER_ID,
  externalLinkDisplayLabel,
  externalLinkSite,
  formatBibleItemReference,
  isAudioMediaPath,
  parseImageListContent,
  parseTarpItemContent,
  serializeImageListContent,
  serializeTarpItemContent,
  formatVerseOrder,
  normalizeSearchText,
  parseVerseOrder,
  songHasChords,
  songPageOrder,
  type BackgroundAsset,
  type BibleBook,
  type BibleItemReference,
  type BibleLayout,
  type BiblePassage,
  type BibleTranslationInfo,
  type ChurchSuiteSyncPreview,
  type ExternalLink,
  type ImageAsset,
  type LiveState,
  type PageSplitInfo,
  type PageSplitMode,
  type PageSplitSettings,
  type PlaybackMode,
  type SetlistDetail,
  type SetlistImportPreview,
  type SetlistImportReport,
  type SetlistItem,
  type SetlistRevisionInfo,
  type SetlistSummary,
  type SiteScraperProviderSummary,
  type Song,
  type SongAlternative,
  type SongLowercaseChordChange,
  type StingerAsset,
  type VideoAsset,
  type TarpPresentationSummary,
  type TextFormat,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError, type SetlistSheetFormat } from "../api";
import { BibleLayoutButtons } from "../components/BibleLayoutButtons";
import { BibleReferenceEditor } from "../components/BibleReferenceEditor";
import { ArchiveDeleteDialog } from "../components/ArchiveDeleteDialog";
import { ChurchSuiteSyncDialog } from "../components/ChurchSuiteSyncDialog";
import { IsoDateInput } from "../components/IsoDateInput";
import { LowercaseChordFixDialog } from "../components/LowercaseChordFixDialog";
import { PageContentEditor } from "../components/PageContentEditor";
import { PageSplitDialog } from "../components/PageSplitDialog";
import { RevisionDialog } from "../components/RevisionDialog";
import { SaveButton } from "../components/SaveButton";
import { SearchableSelect } from "../components/SearchableSelect";
import {
  ExternalLinkButtons,
  ExternalLinkSiteIcon,
  SongExternalLinksEditor,
} from "../components/SongExternalLinksEditor";
import { VerseOrderEditor } from "../components/VerseOrderEditor";
import { changeList } from "../form-changes";
import { ReadOnlyFieldset, usePageAccess } from "../page-access";
import { compactDate, compactDateTime, defaultSetlistName } from "../service-date";
import { songApprovalPrompt } from "../song-approval";
import { useSessionState } from "../session-state";
import { loadActiveSiteProvider, updateSongFromSite as checkAndUpdateSongFromSite } from "../site-update";
import { diffLyrics } from "../song-diff";

const ROOT_FOLDER_KEY = "__root__";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function folderKey(folder: string): string {
  return folder ? folder : ROOT_FOLDER_KEY;
}

function folderFromKey(key: string): string {
  return key === ROOT_FOLDER_KEY ? "" : key;
}

function folderLabel(folder: string): string {
  return folder || "Root images";
}

function imagesForFolder(images: ImageAsset[], folder: string): ImageAsset[] {
  if (!folder) return images.filter((image) => image.folder === "");
  return images.filter(
    (image) => image.folder === folder || image.folder.startsWith(`${folder}/`),
  );
}

function imageFolderOptions(images: ImageAsset[]): string[] {
  const folders = [...new Set(images.map((image) => image.folder))].sort((a, b) =>
    folderLabel(a).localeCompare(folderLabel(b), undefined, { sensitivity: "base" }),
  );
  return folders.sort((a, b) => Number(Boolean(a)) - Number(Boolean(b)));
}

function itemKindLabel(kind: SetlistItem["kind"]): string {
  if (kind === "song") return "Song";
  if (kind === "bible") return "Bible";
  if (kind === "image") return "Image";
  if (kind === "video") return "Video";
  if (kind === "image_list") return "Image list";
  if (kind === "tarp") return "Tarp";
  return "Text";
}

function itemIcon(kind: SetlistItem["kind"]): string {
  if (kind === "song") return "♫";
  if (kind === "bible") return "✝";
  if (kind === "image") return "▣";
  if (kind === "video") return "▶";
  if (kind === "image_list") return "▦";
  if (kind === "tarp") return "✦";
  return "T";
}

function inheritedItemVerseOrder(
  item: SetlistItem,
  song: Song | undefined,
  content: string,
): string {
  if (item.kind === "song" && song?.verseOrder?.trim()) return song.verseOrder;
  return songPageOrder(content || song?.lyrics || item.content || "");
}

function defaultItemVerseOrder(item: SetlistItem, song: Song | undefined): string {
  if (item.verseOrder?.trim()) return item.verseOrder;
  return inheritedItemVerseOrder(item, song, item.content ?? song?.lyrics ?? "");
}

function itemBackingTrackType(item: SetlistItem): "audio" | "video" | null {
  if (item.kind !== "song" || !item.backingTrackEnabled || !item.backingTrackPath) {
    return null;
  }
  return isAudioMediaPath(item.backingTrackPath) ? "audio" : "video";
}

function backingSecondsDraft(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function optionalBackingSeconds(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function externalLinksOverrideDraft(
  links: ExternalLink[] | null | undefined,
): string {
  if (links == null) return "Use song links";
  if (!links.length) return "No links";
  return links.map((link) => link.url).join(", ");
}

function previewLines(item: SetlistItem, song: Song | undefined): string {
  let raw = item.kind === "song" ? (item.content ?? song?.lyrics ?? "") : (item.content ?? "");
  if (!raw.trim()) return "";
  raw = raw.replace(/\r/g, "");
  if (item.kind === "text" || item.kind === "bible") {
    raw = raw
      .replace(/^---\s*\n[\s\S]*?\n---\s*\n/, "")
      .replace(/^\s*(?:type|format|mode)\s*:\s*(?:html|htm|markdown|md|rst|text|plain)\s*\n/i, "")
      .replace(/<[^>]+>/g, " ");
  }
  raw = raw.replace(/<!--[\s\S]*?-->/g, "");
  const lines = raw
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 6);
  const text = lines.join("\n");
  return text.length > 360 ? `${text.slice(0, 360)}…` : text;
}

function extractTextHeader(content: string): { format: TextFormat | null; content: string } {
  const firstLine = content.match(
    /^\s*(?:type|format|mode)\s*:\s*(html|htm|markdown|md|rst|restructuredtext|restructured|text|plain)\s*(?:\n|$)/i,
  );
  if (firstLine) {
    const raw = firstLine[1].toLowerCase();
    const format: TextFormat =
      raw === "html" || raw === "htm"
        ? "html"
        : raw === "markdown" || raw === "md"
          ? "markdown"
          : raw === "rst" || raw.startsWith("restructured")
            ? "rst"
            : "text";
    return { format, content: content.slice(firstLine[0].length) };
  }
  return { format: null, content };
}

function initialTextState(item: SetlistItem): { format: TextFormat; content: string } {
  if (item.kind !== "text") return { format: "text", content: item.content ?? "" };
  if (item.format) return { format: item.format, content: item.content ?? "" };
  const extracted = extractTextHeader(item.content ?? "");
  return {
    format: extracted.format ?? "markdown",
    content: extracted.format ? extracted.content : (item.content ?? ""),
  };
}

function songFirstLines(song: Song): string {
  return song.lyrics
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\[[^\]]+\]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 4)
    .join("\n");
}

function playbackModeLabel(mode: PlaybackMode): string {
  return mode === "bounce" ? "bounce" : mode === "loop" ? "looping" : "single pass";
}

function stingerPageRows(overrides: Record<string, string>) {
  return Object.entries(overrides)
    .map(([page, stingerId]) => ({ page: Number(page), stingerId }))
    .filter((entry) => Number.isInteger(entry.page) && entry.page > 0)
    .sort((a, b) => a.page - b.page);
}

function splitModeLabel(mode: PageSplitMode): string {
  return mode === "balanced" ? "Balanced" : mode === "logical" ? "Logical" : "Fill first";
}

function updatePageSplitSettings(
  settings: PageSplitSettings,
  changes: {
    groupIndex?: number;
    pageIndex?: number;
    mode?: PageSplitMode | null;
    expanded?: boolean;
  },
): PageSplitSettings {
  const next: PageSplitSettings = Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [key, { ...value }]),
  );
  if (changes.groupIndex != null && changes.mode !== undefined) {
    const key = String(changes.groupIndex);
    const entry = { ...(next[key] ?? {}) };
    if (changes.mode === null) delete entry.mode;
    else entry.mode = changes.mode;
    if (entry.mode !== undefined || entry.expanded !== undefined) next[key] = entry;
    else delete next[key];
  }
  if (changes.pageIndex != null && changes.expanded !== undefined) {
    const key = String(changes.pageIndex);
    const entry = { ...(next[key] ?? {}) };
    if (changes.expanded) entry.expanded = true;
    else delete entry.expanded;
    if (entry.mode !== undefined || entry.expanded !== undefined) next[key] = entry;
    else delete next[key];
  }
  return next;
}

interface ItemDraft {
  title: string;
  content: string;
  format: TextFormat;
  textAlign: "left" | "center";
  imageFit: "scale" | "actual" | "crop" | "stretch";
  rotation: number;
  backgroundId: string;
  stingerId: string;
  pageStingers: string;
  listFolder: string;
  listAutoplay: boolean;
  listMode: PlaybackMode;
  listDelay: number;
  tarpPresentationId: string;
  tarpAutoplay: boolean;
  tarpMode: PlaybackMode;
  tarpDelay: number;
  keyOverride: string;
  transpose: number;
  maxLinesOverride: number | null;
  verseOrder: string;
  verseOrderId: string;
  externalLinksOverride: string;
  backingTrackPath: string;
  backingTrackEnabled: boolean;
  backingTrackVideoMode: "fullscreen" | "boxed";
  backingTrackStartSeconds: string;
  backingTrackEndSeconds: string;
  backingTrackOverride: boolean;
  bibleReference: string;
  notes: string;
}

function itemDraftFrom(item: SetlistItem, song: Song | undefined): ItemDraft {
  const text = initialTextState(item);
  const imageList = parseImageListContent(item.content);
  const tarp = parseTarpItemContent(item.content);
  return {
    title: item.title,
    content: item.kind === "song" ? item.content ?? song?.lyrics ?? "" : text.content,
    format: text.format,
    textAlign: item.textAlign ?? "left",
    imageFit: item.imageFit ?? "scale",
    rotation: item.rotation ?? 0,
    backgroundId: item.backgroundId ?? "",
    stingerId: item.stingerId ?? "",
    pageStingers: JSON.stringify(stingerPageRows(item.stingerPageOverrides)),
    listFolder: imageList?.folder ?? "",
    listAutoplay: imageList?.autoplay ?? false,
    listMode: imageList?.mode ?? "loop",
    listDelay: imageList?.delaySeconds ?? 6,
    tarpPresentationId: tarp?.presentationId ?? "",
    tarpAutoplay: tarp?.autoplay ?? false,
    tarpMode: tarp?.mode ?? "loop",
    tarpDelay: tarp?.delaySeconds ?? 6,
    keyOverride: item.keyOverride ?? "",
    transpose: item.transpose,
    maxLinesOverride: item.maxLinesOverride ?? null,
    verseOrder: defaultItemVerseOrder(item, song),
    verseOrderId:
      song?.verseOrders.find((entry) => entry.order === item.verseOrder)?.id ?? "",
    externalLinksOverride: externalLinksOverrideDraft(item.externalLinksOverride),
    backingTrackPath: item.backingTrackPath ?? "",
    backingTrackEnabled: Boolean(item.backingTrackEnabled),
    backingTrackVideoMode: item.backingTrackVideoMode ?? "boxed",
    backingTrackStartSeconds: backingSecondsDraft(item.backingTrackStartSeconds),
    backingTrackEndSeconds: backingSecondsDraft(item.backingTrackEndSeconds),
    backingTrackOverride: Boolean(item.backingTrackOverride),
    bibleReference: item.bibleReference ? JSON.stringify(item.bibleReference) : "",
    notes: item.notes ?? "",
  };
}

function ItemRow({
  setlistId,
  item,
  song,
  images,
  videos,
  backgrounds,
  stingers,
  tarpPresentations,
  siteProvider,
  siteUpdatingSongId,
  onUpdateFromSite,
  onUploadImage,
  onUploadVideo,
  ytDlpAvailable,
  onPullYouTube,
  onNeedVideos,
  first,
  last,
  dragging,
  dragOver,
  onMove,
  onDelete,
  onSave,
  onSaveInventory,
  onSavePageSplits,
  onSongReplaced,
  onUpdateVersion,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  notify,
}: {
  setlistId: string;
  item: SetlistItem;
  song: Song | undefined;
  images: ImageAsset[];
  videos: VideoAsset[];
  backgrounds: BackgroundAsset[];
  stingers: StingerAsset[];
  tarpPresentations: TarpPresentationSummary[];
  siteProvider: SiteScraperProviderSummary | null;
  siteUpdatingSongId: string | null;
  onUpdateFromSite: (song: Song) => Promise<void>;
  onUploadImage: (file: File) => Promise<ImageAsset>;
  onUploadVideo: (
    file: File,
    options?: { extractAudio?: boolean },
  ) => Promise<VideoAsset>;
  ytDlpAvailable: boolean;
  onPullYouTube: (
    url: string,
    options?: { extractAudio?: boolean },
  ) => Promise<VideoAsset>;
  onNeedVideos: () => void;
  first: boolean;
  last: boolean;
  dragging: boolean;
  dragOver: boolean;
  onMove: (direction: -1 | 1) => void;
  onDelete: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
  onSaveInventory: (payload: Record<string, unknown>) => Promise<void>;
  onSavePageSplits: (pageSplits: PageSplitSettings) => Promise<void>;
  onSongReplaced: (songId: string) => Promise<void>;
  onUpdateVersion: (versionId: string) => Promise<void>;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: () => void;
  onDrop: () => void;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { canWrite } = usePageAccess();
  const { songSelectEnabled } = useAdapters();
  const [editing, setEditing] = useState(false);
  const [pageSplits, setPageSplits] = useState<PageSplitSettings>(
    item.pageSplits ?? {},
  );
  const [splitDialog, setSplitDialog] = useState<{
    pageNumber: number;
    pageIndex: number;
    split: PageSplitInfo;
  } | null>(null);
  const [savingSplit, setSavingSplit] = useState(false);
  const [pagesPreview, setPagesPreview] = useState<
    Array<{
      index: number;
      section: string | null;
      html: string;
      split?: PageSplitInfo;
    }>
  >([]);
  const [pagesPreviewLoading, setPagesPreviewLoading] = useState(false);
  const [pagesPreviewError, setPagesPreviewError] = useState<string | null>(null);
  const skipItemReset = useRef(false);
  const [title, setTitle] = useState(item.title);
  const initial = initialTextState(item);
  const [content, setContent] = useState(
    item.kind === "song" ? item.content ?? song?.lyrics ?? "" : initial.content,
  );
  const [format, setFormat] = useState<TextFormat>(initial.format);
  const [textAlign, setTextAlign] = useState<"left" | "center">(item.textAlign ?? "left");
  const [imageFit, setImageFit] = useState<"scale" | "actual" | "crop" | "stretch">(
    item.imageFit ?? "scale",
  );
  const [rotation, setRotation] = useState(item.rotation ?? 0);
  const [backgroundId, setBackgroundId] = useState(item.backgroundId ?? "");
  const [stingerId, setStingerId] = useState(item.stingerId ?? "");
  const [pageStingers, setPageStingers] = useState(() =>
    stingerPageRows(item.stingerPageOverrides),
  );
  const initialImageList = parseImageListContent(item.content);
  const [listFolder, setListFolder] = useState(initialImageList?.folder ?? "");
  const [listAutoplay, setListAutoplay] = useState(initialImageList?.autoplay ?? false);
  const [listMode, setListMode] = useState<PlaybackMode>(initialImageList?.mode ?? "loop");
  const [listDelay, setListDelay] = useState(initialImageList?.delaySeconds ?? 6);
  const initialTarp = parseTarpItemContent(item.content);
  const [tarpPresentationId, setTarpPresentationId] = useState(initialTarp?.presentationId ?? "");
  const [tarpAutoplay, setTarpAutoplay] = useState(initialTarp?.autoplay ?? false);
  const [tarpMode, setTarpMode] = useState<PlaybackMode>(initialTarp?.mode ?? "loop");
  const [tarpDelay, setTarpDelay] = useState(initialTarp?.delaySeconds ?? 6);
  const [keyOverride, setKeyOverride] = useState(item.keyOverride ?? "");
  const [transpose, setTranspose] = useState(item.transpose);
  const [maxLinesOverride, setMaxLinesOverride] = useState<number | null>(
    item.maxLinesOverride ?? null,
  );
  const [verseOrder, setVerseOrder] = useState(() => defaultItemVerseOrder(item, song));
  const [verseOrderOverride, setVerseOrderOverride] = useState(
    Boolean(item.verseOrder?.trim()),
  );
  const [verseOrderId, setVerseOrderId] = useState(
    song?.verseOrders.find((entry) => entry.order === item.verseOrder)?.id ?? "",
  );
  const [externalLinksOverride, setExternalLinksOverride] = useState<ExternalLink[] | null>(
    () => item.externalLinksOverride ?? null,
  );
  const [backingTrackPath, setBackingTrackPath] = useState(item.backingTrackPath ?? "");
  const [backingTrackEnabled, setBackingTrackEnabled] = useState(
    Boolean(item.backingTrackEnabled),
  );
  const [backingTrackVideoMode, setBackingTrackVideoMode] = useState<"fullscreen" | "boxed">(
    item.backingTrackVideoMode ?? "boxed",
  );
  const [backingTrackStartSeconds, setBackingTrackStartSeconds] = useState(() =>
    backingSecondsDraft(item.backingTrackStartSeconds),
  );
  const [backingTrackEndSeconds, setBackingTrackEndSeconds] = useState(() =>
    backingSecondsDraft(item.backingTrackEndSeconds),
  );
  const [backingTrackOverride, setBackingTrackOverride] = useState(
    Boolean(item.backingTrackOverride),
  );
  const [bibleReference, setBibleReference] = useState<BibleItemReference | null>(
    () => item.bibleReference ?? null,
  );
  const [extractBackingAudio, setExtractBackingAudio] = useState(false);
  const [backingYoutubeUrl, setBackingYoutubeUrl] = useState("");
  const [backingYoutubeBusy, setBackingYoutubeBusy] = useState(false);
  const [notes, setNotes] = useState(item.notes ?? "");
  const [savedDraft, setSavedDraft] = useState<ItemDraft>(() => itemDraftFrom(item, song));
  const [saving, setSaving] = useState(false);
  const [altOpen, setAltOpen] = useState(false);
  const [altLoading, setAltLoading] = useState(false);
  const [alternatives, setAlternatives] = useState<SongAlternative[]>([]);
  const [altDiffId, setAltDiffId] = useState<string | null>(null);
  const [replacingAltId, setReplacingAltId] = useState<string | null>(null);

  useEffect(() => {
    if (skipItemReset.current) {
      skipItemReset.current = false;
      setPageSplits(item.pageSplits ?? {});
      return;
    }
    const next = initialTextState(item);
    setTitle(item.title);
    setFormat(next.format);
    setTextAlign(item.textAlign ?? "left");
    setImageFit(item.imageFit ?? "scale");
    setRotation(item.rotation ?? 0);
    setBackgroundId(item.backgroundId ?? "");
    setStingerId(item.stingerId ?? "");
    setPageStingers(stingerPageRows(item.stingerPageOverrides));
    const nextImageList = parseImageListContent(item.content);
    setListFolder(nextImageList?.folder ?? "");
    setListAutoplay(nextImageList?.autoplay ?? false);
    setListMode(nextImageList?.mode ?? "loop");
    setListDelay(nextImageList?.delaySeconds ?? 6);
    const nextTarp = parseTarpItemContent(item.content);
    setTarpPresentationId(nextTarp?.presentationId ?? "");
    setTarpAutoplay(nextTarp?.autoplay ?? false);
    setTarpMode(nextTarp?.mode ?? "loop");
    setTarpDelay(nextTarp?.delaySeconds ?? 6);
    setContent(item.kind === "song" ? item.content ?? song?.lyrics ?? "" : next.content);
    setBibleReference(item.bibleReference ?? null);
    setKeyOverride(item.keyOverride ?? "");
    setTranspose(item.transpose);
    setMaxLinesOverride(item.maxLinesOverride ?? null);
    setVerseOrder(defaultItemVerseOrder(item, song));
    setVerseOrderOverride(Boolean(item.verseOrder?.trim()));
    setVerseOrderId(
      song?.verseOrders.find((entry) => entry.order === item.verseOrder)?.id ?? "",
    );
    setExternalLinksOverride(item.externalLinksOverride ?? null);
    setBackingTrackPath(item.backingTrackPath ?? "");
    setBackingTrackEnabled(Boolean(item.backingTrackEnabled));
    setBackingTrackVideoMode(item.backingTrackVideoMode ?? "boxed");
    setBackingTrackStartSeconds(backingSecondsDraft(item.backingTrackStartSeconds));
    setBackingTrackEndSeconds(backingSecondsDraft(item.backingTrackEndSeconds));
    setBackingTrackOverride(Boolean(item.backingTrackOverride));
    setExtractBackingAudio(false);
    setBackingYoutubeUrl("");
    setNotes(item.notes ?? "");
    setPageSplits(item.pageSplits ?? {});
    setSavedDraft(itemDraftFrom(item, song));
  }, [item, song]);

  const pageSplitsKey = JSON.stringify(pageSplits);
  useEffect(() => {
    if (!editing || (item.kind !== "song" && item.kind !== "text")) {
      setPagesPreview([]);
      setPagesPreviewError(null);
      setPagesPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPagesPreviewLoading(true);
    const timer = window.setTimeout(() => {
      api
        .setlistItemPagesPreview(setlistId, item.id, {
          content,
          format,
          textAlign,
          maxLinesOverride,
          pageSplits,
        })
        .then((result) => {
          if (cancelled) return;
          setPagesPreview(result.pages);
          setPagesPreviewError(null);
        })
        .catch((error) => {
          if (cancelled) return;
          setPagesPreviewError(
            error instanceof ApiError ? error.message : "Could not preview pages",
          );
        })
        .finally(() => {
          if (!cancelled) setPagesPreviewLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    editing,
    item.id,
    item.kind,
    content,
    format,
    textAlign,
    maxLinesOverride,
    pageSplitsKey,
    setlistId,
  ]);

  async function applyPageSplitChange(changes: {
    groupIndex?: number;
    pageIndex?: number;
    mode?: PageSplitMode | null;
    expanded?: boolean;
  }) {
    const previous = pageSplits;
    const next = updatePageSplitSettings(pageSplits, changes);
    setPageSplits(next);
    setSplitDialog((current) => {
      if (!current) return current;
      return {
        ...current,
        split: {
          ...current.split,
          ...(changes.mode !== undefined
            ? { mode: changes.mode ?? "logical" }
            : {}),
          ...(changes.expanded !== undefined
            ? { expanded: changes.expanded }
            : {}),
        },
      };
    });
    setSavingSplit(true);
    skipItemReset.current = true;
    try {
      await onSavePageSplits(next);
    } catch (error) {
      skipItemReset.current = false;
      setPageSplits(previous);
      setSplitDialog(null);
      notify(
        error instanceof ApiError ? error.message : "Could not save page split controls",
        "error",
      );
    } finally {
      setSavingSplit(false);
    }
  }

  const displayTitle = item.title || song?.title || "Untitled";
  const backingTrackType = itemBackingTrackType(item);
  const generatedVerseOrder =
    item.kind === "song" &&
    !verseOrderOverride &&
    !song?.verseOrder?.trim() &&
    Boolean(verseOrder);
  const localSongEdit =
    item.kind === "song" && (item.content != null || (song != null && item.title !== song.title));
  const versionOutdated =
    item.kind === "song" &&
    Boolean(item.songVersionId) &&
    Boolean(item.songHeadVersionId) &&
    item.songVersionId !== item.songHeadVersionId;
  const preview =
    item.kind === "image_list" || item.kind === "tarp" ? "" : previewLines(item, song);
  const tarpSummary = item.kind === "tarp" ? initialTarp : null;
  const imageListPreview = initialImageList;
  const listImages = imagesForFolder(images, listFolder);
  const currentDraft: ItemDraft = {
    title,
    content,
    format,
    textAlign,
    imageFit,
    rotation,
    backgroundId,
    stingerId,
    pageStingers: JSON.stringify(pageStingers),
    listFolder,
    listAutoplay,
    listMode,
    listDelay,
    tarpPresentationId,
    tarpAutoplay,
    tarpMode,
    tarpDelay,
    keyOverride,
    transpose,
    maxLinesOverride,
    verseOrder,
    verseOrderId,
    externalLinksOverride: externalLinksOverrideDraft(externalLinksOverride),
    backingTrackPath,
    backingTrackEnabled,
    backingTrackVideoMode,
    backingTrackStartSeconds,
    backingTrackEndSeconds,
    backingTrackOverride,
    bibleReference: bibleReference ? JSON.stringify(bibleReference) : "",
    notes,
  };
  const contentLabel =
    item.kind === "song"
      ? "Lyrics"
      : item.kind === "text"
        ? "Text"
        : item.kind === "bible"
          ? "Cached passage"
          : item.kind === "image"
            ? "Image path"
            : "Content";
  const itemChanges = changeList([
    { label: "Title", before: savedDraft.title, after: currentDraft.title },
    { label: contentLabel, before: savedDraft.content, after: currentDraft.content },
    {
      label: "Bible reference",
      before: savedDraft.bibleReference,
      after: currentDraft.bibleReference,
    },
    { label: "Text format", before: savedDraft.format, after: currentDraft.format },
    { label: "Text alignment", before: savedDraft.textAlign, after: currentDraft.textAlign },
    { label: "Image fit", before: savedDraft.imageFit, after: currentDraft.imageFit },
    { label: "Rotation", before: savedDraft.rotation, after: currentDraft.rotation },
    { label: "Background", before: savedDraft.backgroundId, after: currentDraft.backgroundId },
    { label: "Stinger", before: savedDraft.stingerId, after: currentDraft.stingerId },
    { label: "Page stingers", before: savedDraft.pageStingers, after: currentDraft.pageStingers },
    { label: "Image folder", before: savedDraft.listFolder, after: currentDraft.listFolder },
    { label: "Image autoplay", before: savedDraft.listAutoplay, after: currentDraft.listAutoplay },
    { label: "Image playback", before: savedDraft.listMode, after: currentDraft.listMode },
    { label: "Image delay", before: savedDraft.listDelay, after: currentDraft.listDelay },
    { label: "Tarp presentation", before: savedDraft.tarpPresentationId, after: currentDraft.tarpPresentationId },
    { label: "Tarp autoplay", before: savedDraft.tarpAutoplay, after: currentDraft.tarpAutoplay },
    { label: "Tarp playback", before: savedDraft.tarpMode, after: currentDraft.tarpMode },
    { label: "Tarp delay", before: savedDraft.tarpDelay, after: currentDraft.tarpDelay },
    { label: "Key override", before: savedDraft.keyOverride, after: currentDraft.keyOverride },
    { label: "Transpose", before: savedDraft.transpose, after: currentDraft.transpose },
    {
      label: "Lines / page",
      before: savedDraft.maxLinesOverride,
      after: currentDraft.maxLinesOverride,
    },
    { label: "Verse order", before: savedDraft.verseOrder, after: currentDraft.verseOrder },
    { label: "Saved verse order", before: savedDraft.verseOrderId, after: currentDraft.verseOrderId },
    {
      label: "External media links",
      before: savedDraft.externalLinksOverride,
      after: currentDraft.externalLinksOverride,
    },
    {
      label: "Backing track",
      before: `${savedDraft.backingTrackOverride ? "Override" : "Song default"} · ${
        savedDraft.backingTrackEnabled ? "On" : "Off"
      } · ${savedDraft.backingTrackPath || "none"}`,
      after: `${currentDraft.backingTrackOverride ? "Override" : "Song default"} · ${
        currentDraft.backingTrackEnabled ? "On" : "Off"
      } · ${currentDraft.backingTrackPath || "none"}`,
    },
    {
      label: "Backing video display",
      before: savedDraft.backingTrackVideoMode,
      after: currentDraft.backingTrackVideoMode,
    },
    {
      label: "Backing track clip",
      before: `${savedDraft.backingTrackStartSeconds || "0"}–${savedDraft.backingTrackEndSeconds || "end"}`,
      after: `${currentDraft.backingTrackStartSeconds || "0"}–${currentDraft.backingTrackEndSeconds || "end"}`,
    },
    { label: "Notes", before: savedDraft.notes, after: currentDraft.notes },
  ]);

  function resetDraft() {
    const next = initialTextState(item);
    setPageSplits(item.pageSplits ?? {});
    setTitle(item.title);
    setFormat(next.format);
    setTextAlign(item.textAlign ?? "left");
    setImageFit(item.imageFit ?? "scale");
    setBackgroundId(item.backgroundId ?? "");
    setStingerId(item.stingerId ?? "");
    setPageStingers(stingerPageRows(item.stingerPageOverrides));
    const nextImageList = parseImageListContent(item.content);
    setListFolder(nextImageList?.folder ?? "");
    setListAutoplay(nextImageList?.autoplay ?? false);
    setListMode(nextImageList?.mode ?? "loop");
    setListDelay(nextImageList?.delaySeconds ?? 6);
    const nextTarp = parseTarpItemContent(item.content);
    setTarpPresentationId(nextTarp?.presentationId ?? "");
    setTarpAutoplay(nextTarp?.autoplay ?? false);
    setTarpMode(nextTarp?.mode ?? "loop");
    setTarpDelay(nextTarp?.delaySeconds ?? 6);
    setContent(item.kind === "song" ? item.content ?? song?.lyrics ?? "" : next.content);
    setBibleReference(item.bibleReference ?? null);
    setKeyOverride(item.keyOverride ?? "");
    setTranspose(item.transpose);
    setMaxLinesOverride(item.maxLinesOverride ?? null);
    setVerseOrder(defaultItemVerseOrder(item, song));
    setVerseOrderOverride(Boolean(item.verseOrder?.trim()));
    setVerseOrderId(
      song?.verseOrders.find((entry) => entry.order === item.verseOrder)?.id ?? "",
    );
    setExternalLinksOverride(item.externalLinksOverride ?? null);
    setBackingTrackPath(item.backingTrackPath ?? "");
    setBackingTrackEnabled(Boolean(item.backingTrackEnabled));
    setBackingTrackVideoMode(item.backingTrackVideoMode ?? "boxed");
    setBackingTrackStartSeconds(backingSecondsDraft(item.backingTrackStartSeconds));
    setBackingTrackEndSeconds(backingSecondsDraft(item.backingTrackEndSeconds));
    setBackingTrackOverride(Boolean(item.backingTrackOverride));
    setExtractBackingAudio(false);
    setBackingYoutubeUrl("");
    setNotes(item.notes ?? "");
    setSavedDraft(itemDraftFrom(item, song));
  }

  function closeEditor() {
    resetDraft();
    setEditing(false);
  }

  function toggleEditor() {
    if (editing) {
      resetDraft();
      setEditing(false);
    } else {
      onNeedVideos();
      setEditing(true);
    }
  }

  function stingerFields(): Record<string, unknown> {
    return {
      stingerId: stingerId || null,
      stingerPageOverrides: Object.fromEntries(
        pageStingers
          .filter((entry) => entry.page > 0 && entry.stingerId)
          .map((entry) => [String(entry.page), entry.stingerId]),
      ),
    };
  }

  function payload(): Record<string, unknown> {
    if (item.kind === "bible") {
      if (!bibleReference) throw new Error("Choose a Bible reference");
      return {
        title: title.trim() || formatBibleItemReference(bibleReference),
        bibleReference,
        maxLinesOverride: maxLinesOverride ?? null,
        notes: notes || null,
        backgroundId: backgroundId || null,
        ...stingerFields(),
      };
    }
    if (item.kind === "image" || item.kind === "video") {
      return {
        title:
          title.trim() ||
          content.split("/").pop() ||
          (item.kind === "video" ? "Video" : "Image"),
        content,
        imageFit,
        rotation,
        maxLinesOverride: maxLinesOverride ?? null,
        notes: notes || null,
        ...stingerFields(),
      };
    }
    if (item.kind === "image_list") {
      const listImages = imagesForFolder(images, listFolder);
      if (!listImages.length) throw new Error("Choose a folder with images");
      return {
        title: title.trim() || folderLabel(listFolder),
        content: serializeImageListContent({
          folder: listFolder,
          images: listImages.map((image) => image.path),
          autoplay: listAutoplay,
          mode: listMode,
          delaySeconds: listDelay,
        }),
        imageFit,
        rotation,
        maxLinesOverride: maxLinesOverride ?? null,
        notes: notes || null,
        ...stingerFields(),
      };
    }
    if (item.kind === "tarp") {
      if (!tarpPresentationId) throw new Error("Choose a Tarp presentation");
      return {
        title:
          title.trim() ||
          tarpPresentations.find((presentation) => presentation.id === tarpPresentationId)?.name ||
          "Tarp",
        content: serializeTarpItemContent({
          presentationId: tarpPresentationId,
          autoplay: tarpAutoplay,
          mode: tarpMode,
          delaySeconds: tarpDelay,
        }),
        maxLinesOverride: maxLinesOverride ?? null,
        notes: notes || null,
        ...stingerFields(),
      };
    }
    const nextContent = content;
    return {
      title: title.trim() || (item.kind === "song" ? song?.title ?? displayTitle : "Text"),
      // Songs follow the inventory unless the lyrics were actually changed.
      content:
        item.kind === "song"
          ? song
            ? nextContent === song.lyrics
              ? null
              : nextContent
            : nextContent || null
          : nextContent,
      keyOverride: keyOverride || null,
      transpose: Number(transpose) || 0,
      maxLinesOverride: maxLinesOverride ?? null,
      verseOrder: verseOrderOverride
        ? formatVerseOrder(parseVerseOrder(verseOrder))
        : null,
      ...(item.kind === "song"
        ? {
            externalLinksOverride:
              externalLinksOverride === null
                ? null
                : externalLinksOverride
                    .map((link) => ({
                      url: link.url.trim(),
                      label: link.label?.trim() || null,
                      provider: link.provider?.trim() || null,
                    }))
                    .filter((link) => link.url),
            backingTrackOverride,
            backingTrackPath: backingTrackOverride
              ? backingTrackPath.trim() || null
              : null,
            backingTrackEnabled: backingTrackOverride ? backingTrackEnabled : false,
            backingTrackVideoMode: backingTrackOverride ? backingTrackVideoMode : "boxed",
            backingTrackStartSeconds: backingTrackOverride
              ? optionalBackingSeconds(backingTrackStartSeconds)
              : null,
            backingTrackEndSeconds: backingTrackOverride
              ? optionalBackingSeconds(backingTrackEndSeconds)
              : null,
          }
        : {}),
      notes: notes || null,
      backgroundId: backgroundId || null,
      ...stingerFields(),
      ...(item.kind === "text" ? { format, textAlign } : {}),
    };
  }

  async function saveLocal() {
    setSaving(true);
    try {
      await onSave(payload());
      setEditing(false);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not save item", "error");
    } finally {
      setSaving(false);
    }
  }

  async function saveInventory() {
    setSaving(true);
    try {
      await onSaveInventory(payload());
      setEditing(false);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not save changes to the song library",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function openAlternatives() {
    if (!song) return;
    setAltOpen(true);
    setAltLoading(true);
    setAlternatives([]);
    setAltDiffId(null);
    try {
      const result = await api.songAlternatives(song.id, item.title || song.title);
      setAlternatives(result.alternatives);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not load alternative versions",
        "error",
      );
      setAltOpen(false);
    } finally {
      setAltLoading(false);
    }
  }

  async function chooseAlternative(alternative: SongAlternative) {
    if (
      (item.content != null || (song != null && item.title !== song.title)) &&
      !confirm(
        `Replace this item with “${alternative.title}”? Local edits to the current song will be discarded.`,
      )
    ) {
      return;
    }
    setReplacingAltId(alternative.id);
    try {
      await onSongReplaced(alternative.id);
      setAltOpen(false);
      notify(`Changed this item to “${alternative.title}”`);
    } catch (error) {
      if (error instanceof ApiError && error.code === "song-approval-cancelled") {
        return;
      }
      notify(
        error instanceof ApiError ? error.message : "Could not change the song version",
        "error",
      );
    } finally {
      setReplacingAltId(null);
    }
  }

  async function refreshAlternatives() {
    if (!song) return;
    try {
      const result = await api.songAlternatives(song.id, item.title || song.title);
      setAlternatives(result.alternatives);
    } catch {
      // Keep the current list when a refresh fails.
    }
  }

  async function markKnownAlternative(alternative: SongAlternative) {
    if (!song || !canWrite) return;
    if (
      !confirm(
        `Mark “${alternative.title}” as a known valid alternative of “${song.title}”? ` +
          "It will be listed first in the ALT chooser and stop appearing as a duplicate.",
      )
    ) {
      return;
    }
    try {
      await api.markSongsAlternative(song.id, alternative.id);
      await refreshAlternatives();
      notify(`Marked “${alternative.title}” as a known alternative`);
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not mark the song as a known alternative",
        "error",
      );
    }
  }

  async function unmarkKnownAlternative(alternative: SongAlternative) {
    if (!song || !canWrite) return;
    if (
      !confirm(
        `Remove the known-alternative link between “${song.title}” and “${alternative.title}”?`,
      )
    ) {
      return;
    }
    try {
      await api.unmarkSongsAlternative(song.id, alternative.id);
      await refreshAlternatives();
      notify(`Removed the known-alternative link to “${alternative.title}”`);
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : "Could not remove the known-alternative link",
        "error",
      );
    }
  }

  const currentLyrics = item.content ?? song?.lyrics ?? "";

  const knownAlternatives = alternatives.filter((alternative) => alternative.known);
  const otherAlternatives = alternatives.filter((alternative) => !alternative.known);

  function renderAlternativeCard(alternative: SongAlternative) {
    const diff =
      altDiffId === alternative.id
        ? diffLyrics(currentLyrics, alternative.lyrics)
        : null;
    const changedLines =
      diff?.filter((line) => line.type !== "same").length ?? 0;
    const metadata: Array<[string, string, string]> = [
      ["Title", item.title || song?.title || "", alternative.title],
      ["Author", song?.author ?? "", alternative.author ?? ""],
      ["CCLI", song?.ccli ?? "", alternative.ccli ?? ""],
      ["Key", song?.key ?? "", alternative.key ?? ""],
      [
        "Alternate titles",
        song?.alternateTitles ?? "",
        alternative.alternateTitles ?? "",
      ],
    ];
    return (
      <article key={alternative.id} className="alt-card">
        <div className="alt-card-heading">
          <div>
            <strong>{alternative.title}</strong>
            {alternative.known && (
              <span
                className="badge known"
                title="Marked as a known valid alternative version"
              >
                Known alternative
              </span>
            )}
            <span className="muted">
              {alternative.author || "Unknown author"}
              {alternative.ccli ? ` · CCLI ${alternative.ccli}` : ""}
              {alternative.key ? ` · key ${alternative.key}` : ""}
            </span>
            {alternative.alternateTitles && (
              <span className="alt-alias">
                Also known as: {alternative.alternateTitles}
              </span>
            )}
            <span className="alt-first-lines">{alternative.firstLines}</span>
          </div>
          <div className="button-row">
            {canWrite && (
              <button
                className="button ghost small"
                onClick={() =>
                  void (alternative.known
                    ? unmarkKnownAlternative(alternative)
                    : markKnownAlternative(alternative))
                }
                title={
                  alternative.known
                    ? "Remove this known-alternative link"
                    : "Mark this song as a known valid alternative"
                }
              >
                {alternative.known ? "Remove known" : "Mark as known"}
              </button>
            )}
            <button
              className="button ghost small"
              onClick={() =>
                setAltDiffId((current) =>
                  current === alternative.id ? null : alternative.id,
                )
              }
              title="Show what is different from the current song"
            >
              {altDiffId === alternative.id ? "Hide difference" : "Difference"}
            </button>
            <button
              className="button primary small"
              onClick={() => chooseAlternative(alternative)}
              disabled={replacingAltId !== null}
              title={`Use “${alternative.title}” for this set-list item`}
            >
              {replacingAltId === alternative.id ? "Changing…" : "Use this version"}
            </button>
          </div>
        </div>
        {alternative.reasons.length > 0 && (
          <p className="alt-reasons">{alternative.reasons.join(" · ")}</p>
        )}
        {diff && (
          <div className="alt-diff">
            <table className="alt-diff-meta">
              <thead>
                <tr>
                  <th></th>
                  <th>Current</th>
                  <th>Alternative</th>
                </tr>
              </thead>
              <tbody>
                {metadata.map(([label, current, next]) => (
                  <tr key={label}>
                    <th>{label}</th>
                    <td className={current !== next ? "diff-changed" : ""}>
                      {current || "—"}
                    </td>
                    <td className={current !== next ? "diff-changed" : ""}>
                      {next || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {changedLines === 0 ? (
              <p className="muted">Lyrics are identical.</p>
            ) : (
              <div className="alt-diff-lines">
                <div className="alt-diff-summary">
                  {changedLines} changed or reordered lyric lines
                </div>
                {diff.map((line, index) => (
                  <div
                    key={`${index}-${line.type}`}
                    className={`alt-diff-line ${line.type}`}
                  >
                    <span className="alt-diff-marker" aria-hidden="true">
                      {line.type === "removed" ? "−" : line.type === "added" ? "+" : " "}
                    </span>
                    <span>{line.text || " "}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </article>
    );
  }


  return (
    <div
      className={`setlist-item ${dragging ? "dragging" : ""} ${dragOver ? "drag-over" : ""}`}
      onClick={(event) => {
        if (!editing && event.target === event.currentTarget) toggleEditor();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        onDragOver();
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
    >
      <div className="setlist-item-main">
        <span
          className="drag-handle"
          draggable
          title="Drag to reorder"
          aria-label="Drag to reorder"
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", item.id);
            onDragStart();
          }}
          onDragEnd={onDragEnd}
        >
          ⠿
        </span>
        <span className={`item-icon ${item.kind}`}>{itemIcon(item.kind)}</span>
        <button
          type="button"
          className="setlist-item-summary"
          onClick={toggleEditor}
          title={editing ? "Close editor" : "Click to edit"}
        >
          <span className="setlist-item-title-row">
            <strong>{displayTitle}</strong>
            {backingTrackType && (
              <span
                className={`backing-badge ${backingTrackType}`}
                title={`${backingTrackType === "audio" ? "Audio" : "Video"} backing track enabled`}
              >
                {backingTrackType}
              </span>
            )}
            {localSongEdit && <span className="local-badge">Local edit</span>}
            {versionOutdated && (
              <span className="local-badge version-badge">New version</span>
            )}
          </span>
          <span className="muted">
            {itemKindLabel(item.kind)}
            {item.kind === "image_list" && imageListPreview
              ? ` · ${imageListPreview.images.length} images`
              : ""}
            {item.kind === "bible" && item.cachedPages?.length
              ? ` · ${item.cachedPages.length} cached page${item.cachedPages.length === 1 ? "" : "s"}`
              : ""}
            {item.notes ? ` · ${item.notes}` : ""}
          </span>
          {!editing && item.kind === "image" && content && (
            <img
              className="setlist-image-thumb"
              src={`/display/images/file?path=${encodeURIComponent(content)}`}
              alt={displayTitle}
            />
          )}
          {!editing && item.kind === "video" && content && (
            <video
              className="setlist-image-thumb"
              src={`/display/videos/file?path=${encodeURIComponent(content)}`}
              muted
              preload="metadata"
            />
          )}
          {!editing && item.kind === "image_list" && imageListPreview?.images[0] && (
            <img
              className="setlist-image-thumb"
              src={`/display/images/file?path=${encodeURIComponent(imageListPreview.images[0])}`}
              alt={displayTitle}
            />
          )}
          {!editing && item.kind === "image_list" && imageListPreview && (
            <span className="setlist-item-preview">
              {imageListPreview.autoplay
                ? `Autoplay every ${imageListPreview.delaySeconds}s · ${playbackModeLabel(imageListPreview.mode)}`
                : "Autoplay off · advance manually"}
            </span>
          )}
          {!editing && item.kind === "tarp" && tarpSummary && (
            <span className="setlist-item-preview">
              {tarpSummary.autoplay
                ? `Autoplay every ${tarpSummary.delaySeconds}s · ${playbackModeLabel(tarpSummary.mode)}`
                : "Autoplay off · advance manually"}
            </span>
          )}
          {!editing &&
            preview &&
            item.kind !== "image" &&
            item.kind !== "video" &&
            item.kind !== "image_list" &&
            item.kind !== "tarp" && (
              <span className="setlist-item-preview">{preview}</span>
            )}
        </button>
        <div className="setlist-item-actions">
          <button
            className="button ghost small"
            disabled={first}
            onClick={() => onMove(-1)}
            title="Move this item up"
          >
            ↑
          </button>
          <button
            className="button ghost small"
            disabled={last}
            onClick={() => onMove(1)}
            title="Move this item down"
          >
            ↓
          </button>
          {item.kind === "song" && song && (
            <button
              className="button ghost small alt-button"
              onClick={openAlternatives}
              title="Find alternative versions with similar titles"
            >
              ALT
            </button>
          )}
          {item.kind === "song" && song && songSelectEnabled && siteProvider && (
            <button
              className="button ghost small"
              onClick={() => void onUpdateFromSite(song)}
              disabled={siteUpdatingSongId !== null}
              title={`Update from ${siteProvider.label} — check for missing files or changes`}
            >
              {siteUpdatingSongId === song.id ? "Checking…" : "Update"}
            </button>
          )}
          {versionOutdated && item.songHeadVersionId && (
            <button
              className="button ghost small"
              onClick={() => void onUpdateVersion(item.songHeadVersionId!)}
              title="Update this set-list item to the song's current version"
            >
              Update version
            </button>
          )}
          <button
            className="button ghost small"
            onClick={toggleEditor}
            title={editing ? "Close the item editor" : "Edit this item"}
          >
            {editing ? "Done" : "Edit"}
          </button>
          <button
            className="button ghost small danger-text"
            onClick={onDelete}
            title="Remove this item from the set list"
          >
            Remove
          </button>
        </div>
      </div>

      {editing && (
        <div className="setlist-item-edit">
          <div className="setlist-item-edit-heading">
            <strong>
              {item.kind === "song"
                ? "Edit song for this set list"
                : item.kind === "bible"
                  ? "Edit Bible passage"
                  : item.kind === "image"
                    ? "Edit image"
                  : item.kind === "video"
                    ? "Edit video"
                    : item.kind === "image_list"
                    ? "Edit image list"
                    : item.kind === "tarp"
                      ? "Edit Tarp item"
                      : "Edit text"}
            </strong>
            {item.kind === "song" && (
              <span className="muted">
                Changes stay in this set list unless you choose “Save to song library”.
              </span>
            )}
          </div>
          <label>
            Title
            <input value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label>
            Stinger override
            <select value={stingerId} onChange={(event) => setStingerId(event.target.value)}>
              <option value="">Use set-list stinger</option>
              <option value={NO_STINGER_ID}>No stinger</option>
              {stingers.map((stinger) => (
                <option key={stinger.id} value={stinger.id}>
                  {stinger.name} · {stinger.durationMs} ms
                </option>
              ))}
            </select>
          </label>
          <details className="stinger-page-overrides">
            <summary>
              Page stinger overrides
              {pageStingers.length ? ` (${pageStingers.length})` : ""}
            </summary>
            <p className="hint">
              Overrides are keyed by the 1-based page number shown on stage. They win over the
              item and set-list stingers.
            </p>
            {pageStingers.map((entry, index) => (
              <div className="stinger-page-row" key={`${entry.page}-${index}`}>
                <label>
                  Page
                  <input
                    type="number"
                    min={1}
                    max={999}
                    value={entry.page}
                    onChange={(event) =>
                      setPageStingers((current) =>
                        current.map((candidate, candidateIndex) =>
                          candidateIndex === index
                            ? {
                                ...candidate,
                                page: Math.max(1, Number(event.target.value) || 1),
                              }
                            : candidate,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Stinger
                  <select
                    value={entry.stingerId}
                    onChange={(event) =>
                      setPageStingers((current) =>
                        current.map((candidate, candidateIndex) =>
                          candidateIndex === index
                            ? { ...candidate, stingerId: event.target.value }
                            : candidate,
                        ),
                      )
                    }
                  >
                    <option value={NO_STINGER_ID}>No stinger</option>
                    {stingers.map((stinger) => (
                      <option key={stinger.id} value={stinger.id}>
                        {stinger.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="button ghost small danger-text"
                  onClick={() =>
                    setPageStingers((current) =>
                      current.filter((_candidate, candidateIndex) => candidateIndex !== index),
                    )
                  }
                  title="Remove this page override"
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className="button ghost small"
              onClick={() =>
                setPageStingers((current) => [
                  ...current,
                  {
                    page:
                      current.reduce((highest, entry) => Math.max(highest, entry.page), 0) + 1,
                    stingerId: stingers[0]?.id ?? NO_STINGER_ID,
                  },
                ])
              }
              title="Add a stinger override for one page"
            >
              Add page override
            </button>
          </details>
          {item.kind === "image" && (
            <>
              {content && (
                <img
                  className="image-edit-preview"
                  src={`/display/images/file?path=${encodeURIComponent(content)}`}
                  alt={displayTitle}
                />
              )}
              <label>
                Image
                <SearchableSelect
                  value={content}
                  onChange={setContent}
                  options={images.map((image) => ({
                    value: image.path,
                    label: image.path,
                  }))}
                  placeholder="Choose an image…"
                  searchPlaceholder="Search images…"
                  title="Image"
                />
              </label>
              <label>
                Image display
                <select
                  value={imageFit}
                  onChange={(event) =>
                    setImageFit(event.target.value as "scale" | "actual" | "crop" | "stretch")
                  }
                >
                  <option value="scale">Scale to screen (default)</option>
                  <option value="actual">1:1 actual size</option>
                  <option value="crop">Crop to fill</option>
                  <option value="stretch">Stretch to fill</option>
                </select>
              </label>
              <label>
                Rotation (degrees)
                <input
                  type="number"
                  min={-3600}
                  max={3600}
                  step={1}
                  list={`rotation-options-${item.id}`}
                  value={rotation}
                  onChange={(event) => setRotation(Number(event.target.value) || 0)}
                />
                <datalist id={`rotation-options-${item.id}`}>
                  <option value={0}>0°</option>
                  <option value={90}>90°</option>
                  <option value={180}>180°</option>
                  <option value={270}>270°</option>
                </datalist>
              </label>
              <label>
                Upload replacement
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const uploaded = await onUploadImage(file);
                      setContent(uploaded.path);
                      if (!title.trim()) setTitle(uploaded.name);
                      notify("Image uploaded");
                    } catch (error) {
                      notify(
                        error instanceof ApiError ? error.message : "Could not upload image",
                        "error",
                      );
                    }
                  }}
                />
              </label>
              <label>
                Notes
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional"
                />
              </label>
            </>
          )}
          {item.kind === "video" && (
            <>
              {content && (
                <video
                  className="image-edit-preview"
                  src={`/display/videos/file?path=${encodeURIComponent(content)}`}
                  controls
                  preload="metadata"
                />
              )}
              <label>
                Video
                <SearchableSelect
                  value={content}
                  onChange={setContent}
                  options={videos
                    .filter((video) => video.playable !== false)
                    .map((video) => ({ value: video.path, label: video.path }))}
                  placeholder="Choose a video…"
                  searchPlaceholder="Search videos…"
                  title="Video"
                />
              </label>
              <label>
                Video display
                <select
                  value={imageFit}
                  onChange={(event) =>
                    setImageFit(event.target.value as "scale" | "actual" | "crop" | "stretch")
                  }
                >
                  <option value="scale">Scale to screen (default)</option>
                  <option value="actual">1:1 actual size</option>
                  <option value="crop">Crop to fill</option>
                  <option value="stretch">Stretch to fill</option>
                </select>
              </label>
              <label>
                Rotation (degrees)
                <input
                  type="number"
                  min={-3600}
                  max={3600}
                  step={1}
                  list={`rotation-options-${item.id}`}
                  value={rotation}
                  onChange={(event) => setRotation(Number(event.target.value) || 0)}
                />
                <datalist id={`rotation-options-${item.id}`}>
                  <option value={0}>0°</option>
                  <option value={90}>90°</option>
                  <option value={180}>180°</option>
                  <option value={270}>270°</option>
                </datalist>
              </label>
              <label>
                Upload replacement
                <input
                  type="file"
                  accept="video/mp4,video/x-m4v,video/webm,video/ogg,video/quicktime"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    try {
                      const uploaded = await onUploadVideo(file);
                      setContent(uploaded.path);
                      if (!title.trim()) setTitle(uploaded.name);
                      notify("Video uploaded");
                    } catch (error) {
                      notify(
                        error instanceof ApiError ? error.message : "Could not upload video",
                        "error",
                      );
                    }
                  }}
                />
              </label>
              <label>
                Notes
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional"
                />
              </label>
            </>
          )}
          {item.kind === "image_list" && (
            <>
              {listImages[0] && (
                <img
                  className="image-edit-preview"
                  src={`/display/images/file?path=${encodeURIComponent(listImages[0].path)}`}
                  alt={displayTitle}
                />
              )}
              <label>
                Folder
                <select
                  value={folderKey(listFolder)}
                  onChange={(event) => {
                    const folder = folderFromKey(event.target.value);
                    setListFolder(folder);
                    if (!title.trim()) setTitle(folderLabel(folder));
                  }}
                >
                  <option value="">Choose a folder…</option>
                  {imageFolderOptions(images).map((folder) => (
                    <option key={folderKey(folder)} value={folderKey(folder)}>
                      {folderLabel(folder)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Image display
                <select
                  value={imageFit}
                  onChange={(event) =>
                    setImageFit(event.target.value as "scale" | "actual" | "crop" | "stretch")
                  }
                >
                  <option value="scale">Scale to screen (default)</option>
                  <option value="actual">1:1 actual size</option>
                  <option value="crop">Crop to fill</option>
                  <option value="stretch">Stretch to fill</option>
                </select>
              </label>
              <label>
                Rotation (degrees)
                <input
                  type="number"
                  min={-3600}
                  max={3600}
                  step={1}
                  list={`rotation-options-${item.id}`}
                  value={rotation}
                  onChange={(event) => setRotation(Number(event.target.value) || 0)}
                />
                <datalist id={`rotation-options-${item.id}`}>
                  <option value={0}>0°</option>
                  <option value={90}>90°</option>
                  <option value={180}>180°</option>
                  <option value={270}>270°</option>
                </datalist>
              </label>
              <div className="image-list-options">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={listAutoplay}
                    onChange={(event) => setListAutoplay(event.target.checked)}
                  />
                  Autoplay
                </label>
                <label>
                  Mode
                  <select
                    value={listMode}
                    onChange={(event) => setListMode(event.target.value as PlaybackMode)}
                  >
                    <option value="single">Single</option>
                    <option value="loop">Loop</option>
                    <option value="bounce">Bounce</option>
                  </select>
                </label>
                <label>
                  Delay (seconds)
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={listDelay}
                    onChange={(event) =>
                      setListDelay(Math.max(1, Math.min(300, Number(event.target.value) || 6)))
                    }
                  />
                </label>
              </div>
              <p className="hint">
                {listImages.length} image{listImages.length === 1 ? "" : "s"} selected
                {listImages.length === 0 ? " — choose a folder with images" : ""}.
              </p>
              <label>
                Notes
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional"
                />
              </label>
            </>
          )}
          {item.kind === "tarp" && (
            <>
              <label>
                Presentation
                <select
                  value={tarpPresentationId}
                  onChange={(event) => {
                    const id = event.target.value;
                    setTarpPresentationId(id);
                    if (!title.trim()) {
                      const presentation = tarpPresentations.find((entry) => entry.id === id);
                      if (presentation) setTitle(presentation.name);
                    }
                  }}
                >
                  <option value="">Choose a Tarp presentation…</option>
                  {tarpPresentations.map((presentation) => (
                    <option key={presentation.id} value={presentation.id}>
                      {presentation.name} · {presentation.pageCount} page
                      {presentation.pageCount === 1 ? "" : "s"}
                    </option>
                  ))}
                </select>
              </label>
              <div className="image-list-options">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={tarpAutoplay}
                    onChange={(event) => setTarpAutoplay(event.target.checked)}
                  />
                  Autoplay
                </label>
                <label>
                  Mode
                  <select
                    value={tarpMode}
                    onChange={(event) => setTarpMode(event.target.value as PlaybackMode)}
                  >
                    <option value="single">Single</option>
                    <option value="loop">Loop</option>
                    <option value="bounce">Bounce</option>
                  </select>
                </label>
                <label>
                  Delay (seconds)
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={tarpDelay}
                    onChange={(event) =>
                      setTarpDelay(Math.max(1, Math.min(300, Number(event.target.value) || 6)))
                    }
                  />
                </label>
              </div>
              <p className="hint">
                Tarp items use the referenced presentation&apos;s normal and lower-third views. The
                normal view is used on full/two-thirds/stage; the lower-third view is used on the
                lower-third output.
              </p>
              <label>
                Notes
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Optional"
                />
              </label>
            </>
          )}
          {item.kind === "bible" && (
            <>
              {bibleReference ? (
                <BibleReferenceEditor
                  value={bibleReference}
                  onChange={(next) => {
                    const previousLabel = bibleReference
                      ? formatBibleItemReference(bibleReference)
                      : "";
                    const nextLabel = formatBibleItemReference(next);
                    setBibleReference(next);
                    setTitle((current) =>
                      !current.trim() || current === previousLabel ? nextLabel : current,
                    );
                  }}
                />
              ) : (
                <p className="hint">
                  This Bible item has no saved reference yet. Cached pages remain available
                  for display.
                </p>
              )}
              <div className="setlist-pages-preview">
                <div className="setlist-pages-preview-heading">
                  <span className="field-label">Cached pages</span>
                  <span className="muted">
                    {item.cachedPages?.length ?? 0} page
                    {(item.cachedPages?.length ?? 0) === 1 ? "" : "s"}
                  </span>
                </div>
                {item.cachedPages?.length ? (
                  <div className="page-list setlist-page-list">
                    {item.cachedPages.map((cachedPage) => (
                      <div className="page-row-wrap" key={cachedPage.index}>
                        <div className="page-row">
                          <span className="page-meta">
                            <span className="page-number">{cachedPage.index + 1}</span>
                            {cachedPage.section && (
                              <strong className="page-section">
                                {cachedPage.section}
                              </strong>
                            )}
                          </span>
                          <span
                            className="page-text"
                            dangerouslySetInnerHTML={{ __html: cachedPage.html }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="hint">No cached pages saved yet.</p>
                )}
              </div>
            </>
          )}
          {(item.kind === "song" || item.kind === "text") && (
            <>
              <label>
                Background override
                <select
                  value={backgroundId}
                  onChange={(event) => setBackgroundId(event.target.value)}
                >
                  <option value="">Use set-list background</option>
                  <option value={NO_BACKGROUND_ID}>No background</option>
                  {backgrounds.map((background) => (
                    <option key={background.id} value={background.id}>
                      {background.name}
                    </option>
                  ))}
                </select>
              </label>
              {item.kind === "text" && (
            <>
              <label>
                Text format
                <select
                  value={format}
                  onChange={(event) => setFormat(event.target.value as TextFormat)}
                >
                  <option value="markdown">Markdown (default)</option>
                  <option value="text">Plain text</option>
                  <option value="html">HTML</option>
                  <option value="rst">reStructuredText</option>
                </select>
              </label>
              <label>
                Alignment
                <select
                  value={textAlign}
                  onChange={(event) => setTextAlign(event.target.value as "left" | "center")}
                >
                  <option value="left">Left</option>
                  <option value="center">Centre</option>
                </select>
              </label>
            </>
          )}
          <div className="page-field">
            <span className="field-label">{item.kind === "song" ? "Lyrics" : "Text"}</span>
            <PageContentEditor
              value={content}
              onChange={setContent}
              rows={item.kind === "song" ? 12 : 8}
              textareaClassName="setlist-item-content"
              placeholder={item.kind === "song" ? "Song lyrics and chords…" : "Text or rich text…"}
            />
          </div>
          <div className="setlist-pages-preview">
            <div className="setlist-pages-preview-heading">
              <span className="field-label">Pages</span>
              {pagesPreviewLoading && <span className="muted">Rendering…</span>}
              {!pagesPreviewLoading && pagesPreview.length > 0 && (
                <span className="muted">
                  {pagesPreview.length} page{pagesPreview.length === 1 ? "" : "s"}
                </span>
              )}
            </div>
            {pagesPreviewError && <p className="error-text">{pagesPreviewError}</p>}
            {!pagesPreviewError && !pagesPreviewLoading && pagesPreview.length === 0 && (
              <p className="hint">No pages to preview.</p>
            )}
            {pagesPreview.length > 0 && (
              <div className="page-list setlist-page-list">
                {pagesPreview.map((previewPage) => (
                  <div className="page-row-wrap" key={previewPage.index}>
                    <div
                      className={`page-row ${previewPage.split ? "has-split" : ""}`}
                    >
                      <span className="page-meta">
                        <span className="page-number">{previewPage.index + 1}</span>
                        {previewPage.section && (
                          <strong className="page-section">{previewPage.section}</strong>
                        )}
                      </span>
                      <span
                        className="page-text"
                        dangerouslySetInnerHTML={{ __html: previewPage.html }}
                      />
                    </div>
                    {previewPage.split && (
                      <button
                        type="button"
                        className="page-split"
                        onClick={() =>
                          setSplitDialog({
                            pageNumber: previewPage.index + 1,
                            pageIndex: previewPage.index,
                            split: previewPage.split!,
                          })
                        }
                        title={`Split page controls for page ${previewPage.index + 1} (${splitModeLabel(
                          previewPage.split.mode,
                        )})`}
                        aria-label={`Split page controls for page ${previewPage.index + 1}`}
                      >
                        ⧉
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="setlist-item-settings">
            <label>
              Key
              <input
                value={keyOverride}
                placeholder="auto"
                onChange={(event) => setKeyOverride(event.target.value)}
              />
            </label>
            <label>
              Transpose
              <input
                type="number"
                min={-24}
                max={24}
                value={transpose}
                onChange={(event) => setTranspose(Number(event.target.value))}
              />
            </label>
            {(item.kind === "song" || item.kind === "text") && (
              <label>
                Lines / page
                <select
                  value={maxLinesOverride ?? ""}
                  onChange={(event) =>
                    setMaxLinesOverride(
                      event.target.value ? Number(event.target.value) : null,
                    )
                  }
                  title="Default uses the Display config default. A number overrides it for this item. Changing Lines/page in the live transport stores the value here."
                >
                  <option value="">Default</option>
                  {Array.from({ length: 30 }, (_, index) => index + 1).map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="verse-order-setting">
              <VerseOrderEditor
                value={verseOrder || null}
                lyrics={content || song?.lyrics || ""}
                source={
                  verseOrderOverride
                    ? "setlist"
                    : song?.verseOrder?.trim()
                      ? "song"
                      : generatedVerseOrder
                        ? "generated"
                        : "none"
                }
                savedOrders={song?.verseOrders ?? []}
                onUseSavedOrder={(order) => {
                  setVerseOrder(order);
                  setVerseOrderId(
                    song?.verseOrders.find((entry) => entry.order === order)?.id ?? "",
                  );
                  setVerseOrderOverride(true);
                }}
                onUseDefault={() => {
                  setVerseOrder(inheritedItemVerseOrder(item, song, content));
                  setVerseOrderId("");
                  setVerseOrderOverride(false);
                }}
                defaultActive={!verseOrderOverride}
                onChange={(value) => {
                  setVerseOrder(value ?? "");
                  setVerseOrderId("");
                  setVerseOrderOverride(Boolean(value));
                }}
                hint={
                  generatedVerseOrder
                    ? "Generated from the song's pages in source order. Edit to reorder; saving keeps this order for this set-list item."
                    : "Choose Default to inherit the song order, or save an order for this set-list item."
                }
              />
            </div>
            <label className="grow">
              Notes
              <input
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Optional"
              />
            </label>
          </div>
          {item.kind === "song" && (
            <div className="setlist-item-external-links">
              <div className="setlist-item-external-heading">
                <div>
                  <strong>External media links for musicians</strong>
                  <p className="hint">
                    {externalLinksOverride === null
                      ? "Currently inheriting the external media links from the song library."
                      : "These links replace the song library links for this set list only."}
                  </p>
                </div>
                {externalLinksOverride === null ? (
                  <button
                    type="button"
                    className="button ghost small"
                    onClick={() => setExternalLinksOverride(song?.externalLinks ?? [])}
                    title="Replace the song library external links for this service"
                  >
                    Override for this service
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button ghost small"
                    onClick={() => setExternalLinksOverride(null)}
                    title="Remove the set-list override and use the song library links again"
                  >
                    Use song links
                  </button>
                )}
              </div>
              {externalLinksOverride === null ? (
                (song?.externalLinks ?? []).length ? (
                  <ExternalLinkButtons links={song?.externalLinks ?? []} />
                ) : (
                  <p className="hint">This song has no external media links in the song library.</p>
                )
              ) : (
                <SongExternalLinksEditor
                  value={externalLinksOverride}
                  onChange={setExternalLinksOverride}
                  songTitle={title || song?.title}
                  songAuthor={song?.author ?? undefined}
                  label="Set-list override links"
                />
              )}
            </div>
          )}
          {item.kind === "song" && (
            <div className="setlist-item-backing-track">
              <div className="setlist-item-external-heading">
                <div>
                  <strong>Backing track</strong>
                  <p className="hint">
                    {backingTrackOverride
                      ? "Override the song's backing track for this set list only. Saving does not change the song library."
                      : "Inherited from the song library. Override for this service to use a different track, clip or display mode."}
                  </p>
                </div>
                {backingTrackOverride ? (
                  <div className="button-row">
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={backingTrackEnabled}
                        onChange={(event) => setBackingTrackEnabled(event.target.checked)}
                      />
                      Use backing track
                    </label>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => setBackingTrackOverride(false)}
                      title="Stop overriding the song's backing track for this set list"
                    >
                      Use song backing track
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="button ghost small"
                    onClick={() => setBackingTrackOverride(true)}
                    title="Override the song's backing track for this set list only"
                  >
                    Override for this service
                  </button>
                )}
              </div>
              {!backingTrackOverride && (
                <p className="hint">
                  {backingTrackPath
                    ? `Using song backing track “${backingTrackPath}”${
                        backingTrackEnabled ? "" : " (currently disabled on the song)"
                      }.`
                    : "The song has no backing track set. Override for this service to add one."}
                </p>
              )}
              {backingTrackOverride && (
                <div className="backing-track-fields">
                  <label className="grow">
                    Media file
                    <SearchableSelect
                      value={backingTrackPath}
                      onChange={setBackingTrackPath}
                      onFocus={onNeedVideos}
                      options={videos
                        .filter((video) => video.playable !== false)
                        .map((video) => ({
                          value: video.path,
                          label: `${video.path}${isAudioMediaPath(video.path) ? " · audio" : ""}`,
                          searchText: video.path,
                        }))}
                      placeholder="Choose audio or video…"
                      searchPlaceholder="Search audio & video…"
                      title="Backing track media"
                    />
                  </label>
                  <label>
                    Import media
                    <input
                      type="file"
                      accept="audio/*,video/mp4,video/webm,video/ogg,video/quicktime"
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        try {
                          const uploaded = await onUploadVideo(file, {
                            extractAudio: extractBackingAudio,
                          });
                          setBackingTrackPath(uploaded.path);
                          setBackingTrackEnabled(true);
                          notify(
                            extractBackingAudio && !isAudioMediaPath(file.name)
                              ? `Extracted backing audio “${uploaded.name}”`
                              : `Imported backing media “${uploaded.name}”`,
                          );
                        } catch (error) {
                          notify(
                            error instanceof ApiError
                              ? error.message
                              : "Could not import backing media",
                            "error",
                          );
                        }
                      }}
                    />
                  </label>
                  <label
                    className="checkbox backing-track-extract"
                    title="Keep only an M4A audio track extracted from the uploaded video; the original video is discarded"
                  >
                    <input
                      type="checkbox"
                      checked={extractBackingAudio}
                      onChange={(event) => setExtractBackingAudio(event.target.checked)}
                    />
                    Extract audio only (M4A)
                  </label>
                  {ytDlpAvailable && (
                    <div className="backing-track-youtube">
                      <label className="grow">
                        Pull from YouTube
                        <input
                          value={backingYoutubeUrl}
                          onChange={(event) => setBackingYoutubeUrl(event.target.value)}
                          placeholder="https://www.youtube.com/watch?v=…"
                          disabled={backingYoutubeBusy}
                        />
                      </label>
                      <button
                        type="button"
                        className="button small"
                        disabled={!backingYoutubeUrl.trim() || backingYoutubeBusy}
                        title="Download media from YouTube into the media library with yt-dlp"
                        onClick={async () => {
                          const url = backingYoutubeUrl.trim();
                          if (!url) return;
                          setBackingYoutubeBusy(true);
                          try {
                            const imported = await onPullYouTube(url, {
                              extractAudio: extractBackingAudio,
                            });
                            setBackingTrackPath(imported.path);
                            setBackingTrackEnabled(true);
                            setBackingYoutubeUrl("");
                            notify(
                              extractBackingAudio && !isAudioMediaPath(imported.name)
                                ? `Extracted backing audio from YouTube “${imported.name}”`
                                : `Imported YouTube media “${imported.name}”`,
                            );
                          } catch (error) {
                            notify(
                              error instanceof ApiError
                                ? error.message
                                : "Could not pull from YouTube",
                              "error",
                            );
                          } finally {
                            setBackingYoutubeBusy(false);
                          }
                        }}
                      >
                        {backingYoutubeBusy ? "Pulling…" : "Pull"}
                      </button>
                    </div>
                  )}
                  <label>
                    Clip start (seconds)
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={backingTrackStartSeconds}
                      onChange={(event) => setBackingTrackStartSeconds(event.target.value)}
                      placeholder="Beginning"
                      title="Leave blank to start at the beginning of the media"
                    />
                  </label>
                  <label>
                    Clip end (seconds)
                    <input
                      type="number"
                      min={0}
                      step={0.1}
                      value={backingTrackEndSeconds}
                      onChange={(event) => setBackingTrackEndSeconds(event.target.value)}
                      placeholder="End of media"
                      title="Leave blank to play to the end of the media"
                    />
                  </label>
                  {backingTrackPath && !isAudioMediaPath(backingTrackPath) && (
                    <label>
                      Video display
                      <select
                        value={backingTrackVideoMode}
                        onChange={(event) =>
                          setBackingTrackVideoMode(
                            event.target.value === "fullscreen" ? "fullscreen" : "boxed",
                          )
                        }
                      >
                        <option value="boxed">Boxed above text</option>
                        <option value="fullscreen">Fullscreen video</option>
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>
          )}
            </>
          )}
          <div className="setlist-item-edit-actions">
            <button className="button ghost" onClick={closeEditor} title="Discard changes and close the editor">
              Cancel
            </button>
            <SaveButton
              label="Save in set list"
              onClick={saveLocal}
              changes={itemChanges}
              saving={saving}
              title="Save these changes only in this set list"
              className="button"
            />
            {item.kind === "song" && item.songId && (
              <SaveButton
                label="Save to song library"
                onClick={saveInventory}
                changes={itemChanges}
                saving={saving}
                title="Save these song changes back to the shared song library"
              />
            )}
          </div>
        </div>
      )}

      {splitDialog && (
        <PageSplitDialog
          pageNumber={splitDialog.pageNumber}
          split={splitDialog.split}
          busy={savingSplit}
          onClose={() => setSplitDialog(null)}
          onModeChange={(mode) =>
            void applyPageSplitChange({
              groupIndex: splitDialog.split.groupIndex,
              mode,
            })
          }
          onExpandedChange={(expanded) =>
            void applyPageSplitChange({
              pageIndex: splitDialog.pageIndex,
              expanded,
            })
          }
        />
      )}

      {altOpen && (
        <div
          className="alt-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAltOpen(false);
          }}
        >
          <div className="alt-modal" role="dialog" aria-modal="true">
            <div className="alt-modal-heading">
              <div>
                <h3>Alternative versions</h3>
                <p className="muted">
                  Comparing against “{item.title || song?.title || displayTitle}”. Choose another
                  local song with a similar title.
                </p>
              </div>
              <button
                className="button ghost small"
                onClick={() => setAltOpen(false)}
                title="Close alternatives"
              >
                Close
              </button>
            </div>
            {altLoading && <p className="muted">Looking for similar songs…</p>}
            {!altLoading && !alternatives.length && (
              <p className="muted">
                No other local songs with similar titles were found for this song.
              </p>
            )}
            {!altLoading && alternatives.length > 0 && (
              <div className="alt-list">
                {knownAlternatives.length > 0 && (
                  <>
                    <h4 className="alt-section-title">Known alternatives</h4>
                    {knownAlternatives.map(renderAlternativeCard)}
                  </>
                )}
                {otherAlternatives.length > 0 && (
                  <>
                    <h4 className="alt-section-title">Possible matches</h4>
                    {otherAlternatives.map(renderAlternativeCard)}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function SetlistsPage({
  live,
  onStarted,
  notify,
}: {
  live: LiveState;
  onStarted: (state: LiveState) => void;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const { canWrite } = usePageAccess();
  const { songSelectEnabled, churchSuiteEnabled } = useAdapters();
  const [setlists, setSetlists] = useState<SetlistSummary[]>([]);
  const [selectedId, setSelectedId] = useSessionState<string | null>(
    "setlists:selected",
    null,
  );
  const [detail, setDetail] = useState<SetlistDetail | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedSetlistIds, setSelectedSetlistIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkArchiving, setBulkArchiving] = useState(false);
  const [songs, setSongs] = useState<Song[]>([]);
  const [images, setImages] = useState<ImageAsset[]>([]);
  const [videos, setVideos] = useState<VideoAsset[]>([]);
  const [backgrounds, setBackgrounds] = useState<BackgroundAsset[]>([]);
  const [stingers, setStingers] = useState<StingerAsset[]>([]);
  const [revisions, setRevisions] = useState<SetlistRevisionInfo[]>([]);
  const [revisionOpen, setRevisionOpen] = useState<SetlistRevisionInfo | null>(
    null,
  );
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<SetlistImportPreview | null>(null);
  const [importReport, setImportReport] = useState<SetlistImportReport | null>(null);
  const [importing, setImporting] = useState(false);
  const [churchsuiteSyncPreview, setChurchsuiteSyncPreview] =
    useState<ChurchSuiteSyncPreview | null>(null);
  const [churchsuiteSyncing, setChurchsuiteSyncing] = useState(false);
  const [creatingSongPdf, setCreatingSongPdf] = useState(false);
  const [songPdfFormat, setSongPdfFormat] = useState<SetlistSheetFormat>("pdf");
  const [songPdfOrientation, setSongPdfOrientation] = useState<
    "portrait" | "landscape" | "booklet"
  >("portrait");
  const [songPdfFontSize, setSongPdfFontSize] = useState(15);
  const [songPdfColumns, setSongPdfColumns] = useState(1);
  const [songPdfBold, setSongPdfBold] = useState(true);
  const [songPdfChorusItalic, setSongPdfChorusItalic] = useState(true);
  const [creatingChordPdf, setCreatingChordPdf] = useState(false);
  const [chordPdfFormat, setChordPdfFormat] = useState<SetlistSheetFormat>("pdf");
  const [chordPdfFontSize, setChordPdfFontSize] = useState(15);
  const [chordPdfColumns, setChordPdfColumns] = useState(1);
  const [chordPdfOrientation, setChordPdfOrientation] = useState<"portrait" | "landscape">(
    "portrait",
  );
  const [chordPdfChordsOnly, setChordPdfChordsOnly] = useState(true);
  const [chordPdfBold, setChordPdfBold] = useState(true);
  const [chordPdfChorusItalic, setChordPdfChorusItalic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [siteProvider, setSiteProvider] = useState<SiteScraperProviderSummary | null>(null);
  const [siteUpdatingSongId, setSiteUpdatingSongId] = useState<string | null>(null);
  const [lowercasePrompt, setLowercasePrompt] = useState<{
    songId: string;
    title: string;
    changes: SongLowercaseChordChange[];
  } | null>(null);
  const [fixingLowercaseChords, setFixingLowercaseChords] = useState(false);
  const imagesRequested = useRef(false);
  const videosRequested = useRef(false);
  const detailRequest = useRef(0);

  const [newName, setNewName] = useState(() => defaultSetlistName(today()));
  const [newNameEdited, setNewNameEdited] = useState(false);
  const [newDate, setNewDate] = useState(today());
  const [newTime, setNewTime] = useState("");

  const [name, setName] = useState("");
  const [serviceDate, setServiceDate] = useState(today());
  const [serviceTime, setServiceTime] = useState("");
  const [notes, setNotes] = useState("");
  const [externalLinks, setExternalLinks] = useState<ExternalLink[]>([]);
  const [backgroundId, setBackgroundId] = useState("");
  const [stingerId, setStingerId] = useState("");
  const [syncChurchSuite, setSyncChurchSuite] = useState(false);

  const [addKind, setAddKind] = useState<
    "song" | "text" | "bible" | "image" | "image_list" | "video" | "tarp"
  >("song");
  const [songToAdd, setSongToAdd] = useState("");
  const [imageToAdd, setImageToAdd] = useState("");
  const [imageTitle, setImageTitle] = useState("");
  const [imageFitAdd, setImageFitAdd] = useState<"scale" | "actual" | "crop" | "stretch">("scale");
  const [imageRotationAdd, setImageRotationAdd] = useState(0);
  const [videoToAdd, setVideoToAdd] = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const [videoFitAdd, setVideoFitAdd] = useState<"scale" | "actual" | "crop" | "stretch">("scale");
  const [videoRotationAdd, setVideoRotationAdd] = useState(0);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [ytDlpAvailable, setYtDlpAvailable] = useState(false);
  const [imageListFolder, setImageListFolder] = useState<string | null>(null);
  const [imageListTitle, setImageListTitle] = useState("");
  const [imageListAutoplay, setImageListAutoplay] = useState(false);
  const [imageListMode, setImageListMode] = useState<PlaybackMode>("loop");
  const [imageListDelay, setImageListDelay] = useState(6);
  const [tarpPresentations, setTarpPresentations] = useState<TarpPresentationSummary[]>([]);
  const [tarpToAdd, setTarpToAdd] = useState("");
  const [tarpTitle, setTarpTitle] = useState("");
  const [tarpAutoplay, setTarpAutoplay] = useState(false);
  const [tarpMode, setTarpMode] = useState<PlaybackMode>("loop");
  const [tarpDelay, setTarpDelay] = useState(6);
  const [bibleTranslations, setBibleTranslations] = useState<BibleTranslationInfo[]>([]);
  const [bibleTranslation, setBibleTranslation] = useState("");
  const [bibleBooks, setBibleBooks] = useState<BibleBook[]>([]);
  const [bibleBook, setBibleBook] = useState(1);
  const [bibleChapter, setBibleChapter] = useState(1);
  const [biblePassage, setBiblePassage] = useState<BiblePassage | null>(null);
  const [bibleFrom, setBibleFrom] = useState(1);
  const [bibleTo, setBibleTo] = useState(1);
  const [bibleIncludeReference, setBibleIncludeReference] = useState(true);
  const [bibleSeparateReference, setBibleSeparateReference] = useState(true);
  const [bibleLayout, setBibleLayout] = useState<BibleLayout>("verses");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [songSearch, setSongSearch] = useState("");
  const [songSearchFields, setSongSearchFields] = useState({
    title: true,
    firstLines: true,
    alternateTitles: true,
    body: false,
  });
  const [textTitle, setTextTitle] = useState("");
  const [textContent, setTextContent] = useState("");
  const [textFormat, setTextFormat] = useState<TextFormat>("markdown");
  const [textAlign, setTextAlign] = useState<"left" | "center">("left");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  function ensureImagesLoaded() {
    if (imagesRequested.current) return;
    imagesRequested.current = true;
    api
      .images()
      .then((result) => setImages(result.images))
      .catch(() => undefined);
  }

  function ensureVideosLoaded() {
    if (videosRequested.current) return;
    videosRequested.current = true;
    api
      .videos()
      .then((result) => {
        setVideos(result.videos);
        setYtDlpAvailable(Boolean(result.ytDlp?.available));
      })
      .catch(() => undefined);
  }

  async function loadList(select?: string) {
    setRevisionOpen(null);
    const result = await api.setlists();
    setSetlists(result.setlists);
    const next =
      select ??
      (selectedId && result.setlists.some((setlist) => setlist.id === selectedId)
        ? selectedId
        : result.setlists[0]?.id ?? null);
    setSelectedId(next);
    if (next) await loadDetail(next);
    else setDetail(null);
    setLoading(false);
  }

  async function archiveCurrentSetlist() {
    if (!detail) return;
    setDeleteBusy(true);
    try {
      await api.archiveSetlist(detail.id);
      setDeleteDialogOpen(false);
      setDetail(null);
      setSelectedId(null);
      await loadList();
      notify("Set list archived");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not archive set list", "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function deleteCurrentSetlist() {
    if (!detail) return;
    setDeleteBusy(true);
    try {
      await api.deleteSetlist(detail.id);
      setDeleteDialogOpen(false);
      setDetail(null);
      setSelectedId(null);
      const result = await api.setlists();
      setSetlists(result.setlists);
      if (result.setlists[0]) {
        setSelectedId(result.setlists[0].id);
        await loadDetail(result.setlists[0].id);
      }
      notify("Set list deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete set list", "error");
    } finally {
      setDeleteBusy(false);
    }
  }

  function toggleSetlistSelection(id: string) {
    setSelectedSetlistIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllSetlists() {
    setSelectedSetlistIds((current) => {
      const next = new Set(current);
      const allSelected =
        setlists.length > 0 && setlists.every((setlist) => next.has(setlist.id));
      if (allSelected) {
        for (const setlist of setlists) next.delete(setlist.id);
      } else {
        for (const setlist of setlists) next.add(setlist.id);
      }
      return next;
    });
  }

  function cancelSetlistSelection() {
    setSelectMode(false);
    setSelectedSetlistIds(new Set());
  }

  async function archiveSelectedSetlists() {
    if (!selectedSetlistIds.size) return;
    const ids = [...selectedSetlistIds];
    if (
      !confirm(
        `Archive ${ids.length} set list${ids.length === 1 ? "" : "s"}? They can be restored from Archives.`,
      )
    ) {
      return;
    }
    setBulkArchiving(true);
    try {
      const result = await api.archiveSetlists(ids);
      if (selectedId && selectedSetlistIds.has(selectedId)) {
        setDetail(null);
        setSelectedId(null);
      }
      setSelectMode(false);
      setSelectedSetlistIds(new Set());
      await loadList();
      notify(
        `${result.archived} set list${result.archived === 1 ? "" : "s"} archived`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not archive set lists", "error");
    } finally {
      setBulkArchiving(false);
    }
  }

  async function deleteSelectedSetlists() {
    if (!selectedSetlistIds.size) return;
    const ids = [...selectedSetlistIds];
    if (
      !confirm(
        `Delete ${ids.length} set list${ids.length === 1 ? "" : "s"} permanently? This cannot be undone.`,
      )
    ) {
      return;
    }
    setBulkDeleting(true);
    try {
      const result = await api.deleteSetlists(ids);
      if (selectedId && selectedSetlistIds.has(selectedId)) {
        setDetail(null);
        setSelectedId(null);
      }
      setSelectMode(false);
      setSelectedSetlistIds(new Set());
      await loadList();
      notify(
        `${result.deleted} set list${result.deleted === 1 ? "" : "s"} deleted`,
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete set lists", "error");
    } finally {
      setBulkDeleting(false);
    }
  }

  async function loadDetail(id: string) {
    const requestId = ++detailRequest.current;
    const result = await api.setlist(id);
    if (requestId !== detailRequest.current) return;
    setDetail(result.setlist);
    if (
      result.setlist.items.some(
        (item) => item.kind === "image" || item.kind === "image_list",
      )
    ) {
      ensureImagesLoaded();
    }
    if (
      result.setlist.items.some(
        (item) => item.kind === "video" || Boolean(item.backingTrackPath),
      )
    ) {
      ensureVideosLoaded();
    }
    setName(result.setlist.name);
    setServiceDate(result.setlist.serviceDate);
    setServiceTime(result.setlist.serviceTime ?? "");
    setNotes(result.setlist.notes ?? "");
    setExternalLinks(result.setlist.externalLinks ?? []);
    setBackgroundId(result.setlist.backgroundId ?? "");
    setStingerId(result.setlist.stingerId ?? "");
    setSyncChurchSuite(result.setlist.syncChurchSuite);
    api
      .revisions(id)
      .then((revisionResult) => {
        if (requestId === detailRequest.current) {
          setRevisions(revisionResult.revisions);
        }
      })
      .catch(() => {
        if (requestId === detailRequest.current) setRevisions([]);
      });
  }

  async function updateSongFromSelect(song: Song) {
    if (!siteProvider) return;
    setSiteUpdatingSongId(song.id);
    try {
      const result = await checkAndUpdateSongFromSite(siteProvider, song.id, song.title, notify);
      if (result) {
        const songResult = await api.songs("", { summary: true });
        setSongs(songResult.songs);
        if (selectedId) await loadDetail(selectedId);
        if (result.lowercaseChords.count > 0) {
          setLowercasePrompt({
            songId: result.song.id,
            title: result.song.title,
            changes: result.lowercaseChords.changes,
          });
        }
      }
    } finally {
      setSiteUpdatingSongId(null);
    }
  }

  async function fixLowercaseChords() {
    if (!lowercasePrompt) return;
    setFixingLowercaseChords(true);
    try {
      const result = await api.applySongLowercaseChordFixes([lowercasePrompt.songId]);
      notify(
        result.updated
          ? `Fixed lowercase chords in “${lowercasePrompt.title}”`
          : `No lowercase chord changes needed for “${lowercasePrompt.title}”`,
      );
      setLowercasePrompt(null);
      const songResult = await api.songs("", { summary: true });
      setSongs(songResult.songs);
      if (selectedId) await loadDetail(selectedId);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not fix lowercase chords",
        "error",
      );
    } finally {
      setFixingLowercaseChords(false);
    }
  }

  useEffect(() => {
    loadList().catch((error) => {
      notify(error instanceof ApiError ? error.message : "Could not load set lists", "error");
      setLoading(false);
    });
    api
      .songs("", { summary: true })
      .then((result) => setSongs(result.songs))
      .catch(() => undefined);
    api
      .backgrounds()
      .then((result) => setBackgrounds(result.backgrounds))
      .catch(() => undefined);
    api
      .stingers()
      .then((result) => setStingers(result.stingers))
      .catch(() => undefined);
    api
      .tarpPresentations()
      .then((result) => setTarpPresentations(result.presentations))
      .catch(() => undefined);
    api
      .settings()
      .then((result) => {
        setSongPdfFontSize(result.settings.songSheetFontSize);
        setSongPdfColumns(result.settings.songSheetColumns);
        setChordPdfFontSize(result.settings.songSheetFontSize);
        setChordPdfColumns(result.settings.songSheetColumns);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!songSelectEnabled) {
      setSiteProvider(null);
      return;
    }
    void loadActiveSiteProvider().then(setSiteProvider);
  }, [songSelectEnabled]);

  useEffect(() => {
    if (addKind === "image" || addKind === "image_list") ensureImagesLoaded();
    if (addKind === "video") ensureVideosLoaded();
  }, [addKind]);

  useEffect(() => {
    if (addKind !== "bible" || bibleTranslations.length) return;
    Promise.all([
      api.bibleTranslations(),
      api.settings().catch(() => null),
    ])
      .then(([result, settings]) => {
        setBibleTranslations(result.translations);
        const preferred = settings?.settings.defaultBibleTranslation ?? null;
        const initial =
          result.translations.find((translation) => translation.code === preferred) ??
          result.translations[0];
        if (initial) setBibleTranslation(initial.code);
        if (!result.translations.length) {
          notify("No Bible translations found in the Bible folder", "error");
        }
      })
      .catch((error) =>
        notify(error instanceof ApiError ? error.message : "Could not load translations", "error"),
      );
  }, [addKind, bibleTranslations.length]);

  useEffect(() => {
    if (!bibleTranslation) return;
    api
      .bibleBooks(bibleTranslation)
      .then((result) => {
        setBibleBooks(result.books);
        const first = result.books[0];
        if (first) {
          setBibleBook(first.number);
          setBibleChapter(1);
        }
      })
      .catch(() => undefined);
  }, [bibleTranslation]);

  useEffect(() => {
    if (!bibleTranslation || !bibleBook || !bibleChapter) return;
    setBiblePassage(null);
    api
      .bibleChapter(bibleTranslation, bibleBook, bibleChapter)
      .then((result) => {
        setBiblePassage(result.passage);
        const first = result.passage.verses[0]?.number ?? 1;
        const last = result.passage.verses.at(-1)?.number ?? first;
        setBibleFrom(first);
        setBibleTo(last);
      })
      .catch(() => undefined);
  }, [bibleTranslation, bibleBook, bibleChapter]);

  async function uploadImage(file: File, folder = "setlists"): Promise<ImageAsset> {
    const result = await api.uploadImage(file, folder);
    setImages((current) => [...current, result.image].sort((a, b) => a.path.localeCompare(b.path)));
    return result.image;
  }

  async function uploadVideo(
    file: File,
    options: { folder?: string; extractAudio?: boolean } = {},
  ): Promise<VideoAsset> {
    const result = await api.uploadVideo(file, options.folder ?? "setlists", {
      extractAudio: options.extractAudio,
    });
    setVideos((current) => [...current, result.video].sort((a, b) => a.path.localeCompare(b.path)));
    return result.video;
  }

  async function pullYouTubeMedia(
    url: string,
    options: { extractAudio?: boolean } = {},
  ): Promise<VideoAsset> {
    const result = await api.youtubeVideo(url, "setlists", {
      extractAudio: options.extractAudio,
    });
    setVideos((current) => [...current, result.video].sort((a, b) => a.path.localeCompare(b.path)));
    return result.video;
  }

  async function createSetlist() {
    const name = newName.trim() || defaultSetlistName(newDate);
    try {
      const result = await api.createSetlist({
        name,
        serviceDate: newDate,
        serviceTime: newTime || undefined,
      });
      setNewName(defaultSetlistName(newDate));
      setNewNameEdited(false);
      await loadList(result.setlist.id);
      notify("Set list created");
    } catch (error) {
      if (error instanceof ApiError && error.code === "setlist-name-exists") {
        const existing = (
          error.details as { existing?: SetlistSummary } | undefined
        )?.existing;
        if (
          existing &&
          confirm(
            `A set list named “${existing.name}” already exists. Update its date and time and open it instead?`,
          )
        ) {
          try {
            const result = await api.updateSetlist(existing.id, {
              name,
              serviceDate: newDate,
              serviceTime: newTime || null,
            });
            setNewName(defaultSetlistName(newDate));
            setNewNameEdited(false);
            await loadList(result.setlist.id);
            notify("Existing set list updated");
            return;
          } catch (updateError) {
            notify(
              updateError instanceof ApiError
                ? updateError.message
                : "Could not update the existing set list",
              "error",
            );
            return;
          }
        }
        return;
      }
      notify(error instanceof ApiError ? error.message : "Could not create set list", "error");
    }
  }

  async function saveMeta() {
    if (!detail) return;
    try {
      const result = await api.updateSetlist(detail.id, {
        name,
        serviceDate,
        serviceTime: serviceTime || null,
        notes: notes || null,
        externalLinks: externalLinks
          .map((link) => ({
            url: link.url.trim(),
            label: link.label?.trim() || null,
            provider: link.provider?.trim() || null,
          }))
          .filter((link) => link.url),
        backgroundId: backgroundId || null,
        stingerId: stingerId || null,
        syncChurchSuite,
      });
      setDetail(result.setlist);
      await loadList(detail.id);
      notify("Set list saved");
    } catch (error) {
      if (error instanceof ApiError && error.code === "setlist-name-exists") {
        notify(
          "Another set list already uses that name. Choose a different name.",
          "error",
        );
        return;
      }
      notify(error instanceof ApiError ? error.message : "Could not save set list", "error");
    }
  }

  async function addSong(confirmUnapproved = false) {
    if (!detail || !songToAdd) return;
    try {
      const result = await api.addItem(detail.id, {
        kind: "song",
        songId: songToAdd,
        ...(confirmUnapproved ? { confirmUnapprovedSong: true } : {}),
      });
      setDetail(result.setlist);
      setSongToAdd("");
      await loadList(detail.id);
    } catch (error) {
      const action = songApprovalPrompt(error);
      if (action === "retry") return addSong(true);
      if (action === "cancelled") return;
      notify(error instanceof ApiError ? error.message : "Could not add song", "error");
    }
  }

  async function addImage() {
    if (!detail || !imageToAdd) return;
    try {
      const result = await api.addItem(detail.id, {
        kind: "image",
        title: imageTitle.trim() || imageToAdd.split("/").pop() || "Image",
        content: imageToAdd,
        imageFit: imageFitAdd,
        rotation: imageRotationAdd,
      });
      setDetail(result.setlist);
      setImageTitle("");
      setImageToAdd("");
      setImageFitAdd("scale");
      setImageRotationAdd(0);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add image", "error");
    }
  }

  async function addVideo() {
    if (!detail || !videoToAdd) return;
    try {
      const result = await api.addItem(detail.id, {
        kind: "video",
        title: videoTitle.trim() || videoToAdd.split("/").pop() || "Video",
        content: videoToAdd,
        imageFit: videoFitAdd,
        rotation: videoRotationAdd,
      });
      setDetail(result.setlist);
      setVideoTitle("");
      setVideoToAdd("");
      setVideoFitAdd("scale");
      setVideoRotationAdd(0);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add video", "error");
    }
  }

  async function addImageList() {
    if (!detail || imageListFolder === null) return;
    const listImages = imagesForFolder(images, imageListFolder);
    if (!listImages.length) {
      notify("Choose a folder with images", "error");
      return;
    }
    try {
      const result = await api.addItem(detail.id, {
        kind: "image_list",
        title: imageListTitle.trim() || folderLabel(imageListFolder),
        content: serializeImageListContent({
          folder: imageListFolder,
          images: listImages.map((image) => image.path),
          autoplay: imageListAutoplay,
          mode: imageListMode,
          delaySeconds: imageListDelay,
        }),
        imageFit: "scale",
        rotation: imageRotationAdd,
      });
      setDetail(result.setlist);
      setImageListFolder(null);
      setImageListTitle("");
      setImageListAutoplay(false);
      setImageListMode("loop");
      setImageListDelay(6);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add image list", "error");
    }
  }

  async function addTarp() {
    if (!detail || !tarpToAdd) return;
    const presentation = tarpPresentations.find((entry) => entry.id === tarpToAdd);
    try {
      const result = await api.addItem(detail.id, {
        kind: "tarp",
        title: tarpTitle.trim() || presentation?.name || "Tarp",
        content: serializeTarpItemContent({
          presentationId: tarpToAdd,
          autoplay: tarpAutoplay,
          mode: tarpMode,
          delaySeconds: tarpDelay,
        }),
      });
      setDetail(result.setlist);
      setTarpToAdd("");
      setTarpTitle("");
      setTarpAutoplay(false);
      setTarpMode("loop");
      setTarpDelay(6);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add Tarp item", "error");
    }
  }

  function bibleReference(): string {
    if (!biblePassage) return "";
    return `${biblePassage.bookName} ${biblePassage.chapter}:${bibleFrom}${
      bibleTo !== bibleFrom ? `–${bibleTo}` : ""
    } (${biblePassage.translationName})`;
  }

  async function addBible() {
    if (!detail || !biblePassage) return;
    const verses = biblePassage.verses.filter(
      (verse) => verse.number >= bibleFrom && verse.number <= bibleTo,
    );
    if (!verses.length) return;
    const reference = bibleReference();
    try {
      const result = await api.addItem(detail.id, {
        kind: "bible",
        title: reference || "Bible passage",
        bibleReference: {
          translation: biblePassage.translation,
          translationName: biblePassage.translationName,
          book: biblePassage.book,
          bookName: biblePassage.bookName,
          chapter: biblePassage.chapter,
          toChapter: null,
          from: bibleFrom,
          to: bibleTo,
          layout: bibleLayout,
          includeReference: bibleIncludeReference,
          separateReference: bibleSeparateReference,
        },
      });
      setDetail(result.setlist);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add Bible passage", "error");
    }
  }

  function addSelectedItem() {
    if (!canAddSelected) return;
    if (addKind === "song") void addSong();
    else if (addKind === "text") void addText();
    else if (addKind === "bible") void addBible();
    else if (addKind === "image") void addImage();
    else if (addKind === "video") void addVideo();
    else if (addKind === "image_list") void addImageList();
    else void addTarp();
  }

  async function addText() {
    if (!detail || !textContent.trim()) return;    const extracted = extractTextHeader(textContent);
    try {
      const result = await api.addItem(detail.id, {
        kind: "text",
        title: textTitle.trim() || "Text",
        content: extracted.content,
        format: extracted.format ?? textFormat,
        textAlign,
      });
      setDetail(result.setlist);
      setTextTitle("");
      setTextContent("");
      setTextFormat("markdown");
      setTextAlign("left");
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not add text", "error");
    }
  }

  async function move(item: SetlistItem, direction: -1 | 1) {
    if (!detail) return;
    const items = [...detail.items];
    const index = items.findIndex((candidate) => candidate.id === item.id);
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    try {
      const result = await api.reorder(
        detail.id,
        items.map((candidate) => candidate.id),
      );
      setDetail(result.setlist);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not reorder", "error");
    }
  }

  async function dropItem(targetId: string) {
    const sourceId = dragId;
    setDragId(null);
    setDragOverId(null);
    if (!detail || !sourceId || sourceId === targetId) return;
    const items = [...detail.items];
    const from = items.findIndex((candidate) => candidate.id === sourceId);
    const to = items.findIndex((candidate) => candidate.id === targetId);
    if (from < 0 || to < 0) return;
    const [moved] = items.splice(from, 1);
    items.splice(to, 0, moved);
    try {
      const result = await api.reorder(
        detail.id,
        items.map((candidate) => candidate.id),
      );
      setDetail(result.setlist);
      await loadList(detail.id);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not reorder", "error");
    }
  }

  async function start() {
    if (!detail) return;
    try {
      const result = await api.startLive(detail.id, "live");
      onStarted(result.state);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not start session", "error");
    }
  }

  async function publish() {
    if (!detail) return;
    setBusy(true);
    try {
      const result = await api.publish(detail.id);
      setRevisions((current) => [result.revision, ...current]);
      notify(`Published revision ${result.revision.revisionNo}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not publish", "error");
    } finally {
      setBusy(false);
    }
  }

  async function openChurchsuiteSync() {
    if (!detail?.churchsuitePlanId || !canWrite) return;
    setChurchsuiteSyncing(true);
    try {
      const result = await api.churchsuiteSyncPreview(detail.churchsuitePlanId, {});
      setChurchsuiteSyncPreview(result.preview);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not check ChurchSuite changes",
        "error",
      );
    } finally {
      setChurchsuiteSyncing(false);
    }
  }

  async function syncFromChurchsuite(mode: "create" | "sync") {
    if (!detail?.churchsuitePlanId || !canWrite) return;
    setChurchsuiteSyncing(true);
    try {
      const result = await api.importChurchsuitePlan(detail.churchsuitePlanId, { mode });
      setChurchsuiteSyncPreview(null);
      await loadList(result.report.setlistId);
      notify(
        mode === "sync"
          ? `Updated set list “${result.report.setlistName}” from ChurchSuite`
          : `Created separate set list “${result.report.setlistName}” from ChurchSuite`,
      );
    } catch (error) {
      notify(
        error instanceof ApiError
          ? error.message
          : mode === "sync"
            ? "Could not update set list from ChurchSuite"
            : "Could not create a separate set list",
        "error",
      );
    } finally {
      setChurchsuiteSyncing(false);
    }
  }

  async function createSongPdf() {
    if (!detail) return;
    setCreatingSongPdf(true);
    try {
      const { blob, filename } = await api.downloadSetlistSongsSheet(detail.id, {
        fontSize: songPdfFontSize,
        columns: songPdfColumns,
        orientation: songPdfOrientation,
        format: songPdfFormat,
        boldText: songPdfBold,
        chorusItalic: songPdfChorusItalic,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Song sheet ${songPdfFormat.toUpperCase()} downloaded`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not create the song sheet",
        "error",
      );
    } finally {
      setCreatingSongPdf(false);
    }
  }

  async function createChordPdf() {
    if (!detail) return;
    setCreatingChordPdf(true);
    try {
      const { blob, filename } = await api.downloadSetlistChordsSheet(detail.id, {
        fontSize: chordPdfFontSize,
        columns: chordPdfColumns,
        orientation: chordPdfOrientation,
        chordsOnly: chordPdfChordsOnly,
        format: chordPdfFormat,
        boldText: chordPdfBold,
        chorusItalic: chordPdfChorusItalic,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify(`Chords ${chordPdfFormat.toUpperCase()} downloaded`);
    } catch (error) {
      notify(
        error instanceof ApiError ? error.message : "Could not create the chords sheet",
        "error",
      );
    } finally {
      setCreatingChordPdf(false);
    }
  }

  async function chooseImport(file: File | null) {
    if (!canWrite) return;
    setImportFile(file);
    setImportReport(null);
    setImportPreview(null);
    if (!file) return;
    setImporting(true);
    try {
      const result = await api.previewSetlistImport(file);
      setImportPreview(result.preview);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not read set list file", "error");
      setImportFile(null);
    } finally {
      setImporting(false);
    }
  }

  async function confirmImport() {
    if (!importFile || !canWrite) return;
    setImporting(true);
    try {
      const result = await api.importSetlist(importFile);
      setImportReport(result.report);
      setImportPreview(null);
      setImportFile(null);
      await loadList(result.report.setlistId);
      notify(`Imported “${result.report.setlistName}”`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Import failed", "error");
    } finally {
      setImporting(false);
    }
  }

  async function apply(mode: "after-current" | "now") {
    if (!detail) return;
    setBusy(true);
    try {
      const result = await api.applyLive({ setlistId: detail.id, mode });
      onStarted(result.state);
      const revs = await api.revisions(detail.id);
      setRevisions(revs.revisions);
      notify(
        mode === "now"
          ? "Draft applied immediately"
          : "Update queued — applies after the current item",
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not apply draft", "error");
    } finally {
      setBusy(false);
    }
  }

  const songQuery = normalizeSearchText(songSearch);
  const filteredSongs = songs.filter((song) => {
    if (!songQuery) return true;
    const fields: string[] = [];
    if (songSearchFields.title) fields.push(song.title);
    if (songSearchFields.alternateTitles) fields.push(song.alternateTitles ?? "");
    if (songSearchFields.firstLines) fields.push(songFirstLines(song));
    if (songSearchFields.body) fields.push(song.lyrics);
    return fields.some((value) => normalizeSearchText(value).includes(songQuery));
  });
  const imageListFolderImages =
    imageListFolder === null ? [] : imagesForFolder(images, imageListFolder);
  const bibleVerses =
    biblePassage?.verses.filter(
      (verse) => verse.number >= bibleFrom && verse.number <= bibleTo,
    ) ?? [];
  const songItemCount = detail
    ? detail.items.filter((item) => item.kind === "song").length
    : 0;
  const chordSongCount = detail
    ? detail.items.filter((item) => {
        if (item.kind !== "song") return false;
        const song = item.songId ? songs.find((candidate) => candidate.id === item.songId) : null;
        return songHasChords(item.content ?? song?.lyrics ?? "");
      }).length
    : 0;
  const chordPdfSongCount = chordPdfChordsOnly ? chordSongCount : songItemCount;
  const addKindLabels: Record<typeof addKind, string> = {
    song: "Add song",
    text: "Add text",
    bible: "Add Bible passage",
    image: "Add image",
    video: "Add video",
    image_list: "Add image list",
    tarp: "Add Tarp",
  };
  const canAddSelected =
    addKind === "song"
      ? Boolean(songToAdd)
      : addKind === "text"
        ? Boolean(textContent.trim())
        : addKind === "bible"
          ? bibleVerses.length > 0
          : addKind === "image"
            ? Boolean(imageToAdd) && !uploadingImage
            : addKind === "video"
              ? Boolean(videoToAdd) && !uploadingVideo
              : addKind === "image_list"
              ? imageListFolderImages.length > 0
              : Boolean(tarpToAdd);

  if (loading) return <div className="panel">Loading set lists…</div>;

  const allSetlistsSelected =
    setlists.length > 0 &&
    setlists.every((setlist) => selectedSetlistIds.has(setlist.id));

  const metaChanges = detail
    ? changeList([
        { label: "Name", before: detail.name, after: name },
        { label: "Service date", before: detail.serviceDate, after: serviceDate },
        {
          label: "Service time",
          before: detail.serviceTime ?? "",
          after: serviceTime,
        },
        { label: "Notes", before: detail.notes ?? "", after: notes },
        {
          label: "External links",
          before: (detail.externalLinks ?? []).map((link) => link.url).join(", "),
          after: externalLinks.map((link) => link.url).join(", "),
        },
        {
          label: "Background",
          before: detail.backgroundId ?? "",
          after: backgroundId,
        },
        { label: "Stinger", before: detail.stingerId ?? "", after: stingerId },
        {
          label: "Sync updates from ChurchSuite",
          before: detail.syncChurchSuite,
          after: syncChurchSuite,
        },
      ])
    : [];

  return (
    <div className="two-column">
      <aside className="panel list-panel">
        <div className="panel-heading">
          <h2>Set lists</h2>
          <span className="muted">{setlists.length}</span>
        </div>
        <div className="setlist-list-actions">
          {!selectMode ? (
            <button
              className="button ghost small"
              onClick={() => setSelectMode(true)}
              disabled={!setlists.length}
              title="Select multiple set lists to archive or delete"
            >
              Select
            </button>
          ) : (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={allSetlistsSelected}
                  disabled={!setlists.length}
                  onChange={toggleSelectAllSetlists}
                />
                Select all shown
              </label>
              <span className="muted">{selectedSetlistIds.size} selected</span>
              <button
                className="button small"
                onClick={() => void archiveSelectedSetlists()}
                disabled={
                  !selectedSetlistIds.size || bulkDeleting || bulkArchiving
                }
                title="Archive all selected set lists; restore them later from Archives"
              >
                {bulkArchiving ? "Archiving…" : "Archive selected"}
              </button>
              <button
                className="button small danger"
                onClick={() => void deleteSelectedSetlists()}
                disabled={
                  !selectedSetlistIds.size || bulkDeleting || bulkArchiving
                }
                title="Delete all selected set lists permanently"
              >
                {bulkDeleting ? "Deleting…" : "Delete selected"}
              </button>
              <button
                className="button ghost small"
                onClick={cancelSetlistSelection}
              >
                Cancel
              </button>
            </>
          )}
        </div>
        <div className="setlist-list" data-key-list>
          {setlists.map((setlist) =>
            selectMode ? (
              <label
                key={setlist.id}
                data-key-list-item
                className={`setlist-list-item setlist-select-row ${
                  selectedSetlistIds.has(setlist.id) ? "selected" : ""
                } ${setlist.id === selectedId ? "current" : ""}`}
                title={`Select “${setlist.name}” for bulk actions`}
              >
                <input
                  type="checkbox"
                  checked={selectedSetlistIds.has(setlist.id)}
                  onChange={() => toggleSetlistSelection(setlist.id)}
                  aria-label={`Select ${setlist.name}`}
                />
                <div className="setlist-select-content">
                  <strong>{setlist.name}</strong>
                  <span>
                    {compactDate(setlist.serviceDate)}
                    {setlist.serviceTime ? ` · ${setlist.serviceTime}` : ""} ·{" "}
                    {setlist.itemCount} items
                    {setlist.externalLinks?.length > 0 && (
                      <span
                        className="song-row-links"
                        title={setlist.externalLinks
                          .map((link) => externalLinkDisplayLabel(link))
                          .join(", ")}
                      >
                        {setlist.externalLinks.map((link, index) => (
                          <ExternalLinkSiteIcon
                            key={`${link.url}:${index}`}
                            site={externalLinkSite(link.url, link.provider)}
                            size={13}
                          />
                        ))}
                      </span>
                    )}
                  </span>
                </div>
              </label>
            ) : (
              <button
                key={setlist.id}
                data-key-list-item
                className={`setlist-list-item ${setlist.id === selectedId ? "current" : ""}`}
                onClick={() => {
                  setSelectedId(setlist.id);
                  loadDetail(setlist.id).catch(() => undefined);
                }}
                title={`Edit set list “${setlist.name}”`}
              >
                <strong>
                  {setlist.name}{" "}
                  <span className="badge">
                    {setlist.source === "churchsuite" ? "ChurchSuite" : "Manual"}
                  </span>
                </strong>
                <span>
                  {compactDate(setlist.serviceDate)}
                  {setlist.serviceTime ? ` · ${setlist.serviceTime}` : ""} ·{" "}
                  {setlist.itemCount} items
                  {setlist.externalLinks?.length > 0 && (
                    <span
                      className="song-row-links"
                      title={setlist.externalLinks
                        .map((link) => externalLinkDisplayLabel(link))
                        .join(", ")}
                    >
                      {setlist.externalLinks.map((link, index) => (
                        <ExternalLinkSiteIcon
                          key={`${link.url}:${index}`}
                          site={externalLinkSite(link.url, link.provider)}
                          size={13}
                        />
                      ))}
                    </span>
                  )}
                </span>
              </button>
            ),
          )}
          {!setlists.length && <p className="muted">No set lists yet.</p>}
        </div>
        <ReadOnlyFieldset className="new-setlist">
          <h3>New set list</h3>
          <label>
            Name
            <input
              value={newName}
              onChange={(event) => {
                setNewName(event.target.value);
                setNewNameEdited(true);
              }}
              placeholder={defaultSetlistName(newDate)}
            />
          </label>
          <div className="inline-fields">
            <label>
              Date
              <IsoDateInput
                value={newDate}
                onChange={(nextDate) => {
                  setNewDate(nextDate);
                  if (!newNameEdited) setNewName(defaultSetlistName(nextDate));
                }}
              />
            </label>
            <label>
              Time
              <input type="time" value={newTime} onChange={(event) => setNewTime(event.target.value)} />
            </label>
          </div>
          <button
            className="button primary full"
            onClick={createSetlist}
            title="Create a new draft set list with the entered name, date and time"
          >
            Create
          </button>
        </ReadOnlyFieldset>

        <div className="big-print-pdf">
          <h3>Big Print</h3>
          <p className="hint">
            Large-print song words for elderly members. Page titles are 40% larger than the main
            text and song titles 20% larger. Size, columns and styling apply only to this download;
            defaults live in Settings.
          </p>
          <div className="big-print-controls">
            <label>
              Format
              <select
                value={songPdfFormat}
                onChange={(event) =>
                  setSongPdfFormat(event.target.value as SetlistSheetFormat)
                }
              >
                <option value="pdf">PDF</option>
                <option value="docx" disabled={songPdfOrientation === "booklet"}>
                  Word (DOCX)
                </option>
                <option value="odf" disabled={songPdfOrientation === "booklet"}>
                  OpenDocument (ODF)
                </option>
              </select>
            </label>
            <label>
              Orientation
              <select
                value={songPdfOrientation}
                onChange={(event) => {
                  const orientation = event.target.value as
                    | "portrait"
                    | "landscape"
                    | "booklet";
                  setSongPdfOrientation(orientation);
                  if (orientation === "booklet") setSongPdfFormat("pdf");
                }}
              >
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
                <option value="booklet">Booklet (2-up)</option>
              </select>
            </label>
            <label>
              Text size
              <input
                type="number"
                min={8}
                max={28}
                value={songPdfFontSize}
                onChange={(event) =>
                  setSongPdfFontSize(
                    Math.max(8, Math.min(28, Number(event.target.value) || 15)),
                  )
                }
              />
            </label>
            <label>
              Columns
              <select
                value={songPdfColumns}
                onChange={(event) => setSongPdfColumns(Number(event.target.value))}
              >
                <option value={1}>1 column</option>
                <option value={2}>2 columns</option>
                <option value={3}>3 columns</option>
              </select>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={songPdfBold}
                onChange={(event) => setSongPdfBold(event.target.checked)}
              />
              Bold text
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={songPdfChorusItalic}
                onChange={(event) => setSongPdfChorusItalic(event.target.checked)}
              />
              Italic choruses
            </label>
            <button
              className="button primary small"
              onClick={createSongPdf}
              disabled={!detail || creatingSongPdf || !detail.items.some((item) => item.kind === "song")}
              title={
                detail?.items.some((item) => item.kind === "song")
                  ? `Download a ${songPdfFormat.toUpperCase()} containing the words of every song in this service`
                  : "Add at least one song to create a song sheet"
              }
            >
              {creatingSongPdf ? "Creating…" : `Create ${songPdfFormat.toUpperCase()} of the songs`}
            </button>
          </div>
          {songPdfOrientation === "booklet" && (
            <p className="hint">
              Booklet lays two A5 pages on each landscape A4 side, in saddle-stitch order.
              Print double-sided, flip on the short edge, fold and staple down the middle.
              Booklet output is PDF only.
            </p>
          )}
        </div>

        <div className="big-print-pdf">
          <h3>Chords Print</h3>
          <p className="hint">
            Chord charts for musicians. Chord symbols and section labels are kept, repeated identical
            choruses become &lt;CHORUS&gt; placeholders, and choruses are italic by default. Choose
            portrait or landscape, and include songs with chords or every song in the set list.
          </p>
          <div className="chord-pdf-options">
            <div className="bible-layout-options">
              <span className="field-label">Orientation</span>
              <div
                className="segmented-buttons"
                role="group"
                aria-label="Chords page orientation"
              >
                <button
                  type="button"
                  className={`button ghost small ${
                    chordPdfOrientation === "portrait" ? "active" : ""
                  }`}
                  aria-pressed={chordPdfOrientation === "portrait"}
                  onClick={() => setChordPdfOrientation("portrait")}
                >
                  Portrait
                </button>
                <button
                  type="button"
                  className={`button ghost small ${
                    chordPdfOrientation === "landscape" ? "active" : ""
                  }`}
                  aria-pressed={chordPdfOrientation === "landscape"}
                  onClick={() => setChordPdfOrientation("landscape")}
                >
                  Landscape
                </button>
              </div>
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={chordPdfChordsOnly}
                onChange={(event) => setChordPdfChordsOnly(event.target.checked)}
              />
              Songs with Chords only
            </label>
            <label>
              Format
              <select
                value={chordPdfFormat}
                onChange={(event) =>
                  setChordPdfFormat(event.target.value as SetlistSheetFormat)
                }
              >
                <option value="pdf">PDF</option>
                <option value="docx">Word (DOCX)</option>
                <option value="odf">OpenDocument (ODF)</option>
              </select>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={chordPdfBold}
                onChange={(event) => setChordPdfBold(event.target.checked)}
              />
              Bold text
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={chordPdfChorusItalic}
                onChange={(event) => setChordPdfChorusItalic(event.target.checked)}
              />
              Italic choruses
            </label>
          </div>
          <div className="big-print-controls">
            <label>
              Text size
              <input
                type="number"
                min={8}
                max={28}
                value={chordPdfFontSize}
                onChange={(event) =>
                  setChordPdfFontSize(
                    Math.max(8, Math.min(28, Number(event.target.value) || 15)),
                  )
                }
              />
            </label>
            <label>
              Columns
              <select
                value={chordPdfColumns}
                onChange={(event) => setChordPdfColumns(Number(event.target.value))}
              >
                <option value={1}>1 column</option>
                <option value={2}>2 columns</option>
                <option value={3}>3 columns</option>
              </select>
            </label>
            <button
              className="button primary small"
              onClick={createChordPdf}
              disabled={!detail || creatingChordPdf || chordPdfSongCount === 0}
              title={
                chordPdfSongCount
                  ? `Download a ${chordPdfOrientation} chord chart containing ${chordPdfSongCount} song${
                      chordPdfSongCount === 1 ? "" : "s"
                    }${chordPdfChordsOnly ? " with chords" : ""}`
                  : chordPdfChordsOnly
                    ? "Add a song containing chords to create a chord chart"
                    : "Add at least one song to create a chord chart"
              }
            >
              {creatingChordPdf ? "Creating…" : `Create chords ${chordPdfFormat.toUpperCase()}`}
            </button>
          </div>
          <p className="hint">
            {chordPdfSongCount
              ? `${chordPdfSongCount} song${chordPdfSongCount === 1 ? "" : "s"} will be included${
                  chordPdfChordsOnly ? " (songs with chords only)" : ""
                }.`
              : chordPdfChordsOnly
                ? "No songs with chords in this set list."
                : "No songs in this set list."}
          </p>
        </div>

        <div className="transfer-panel">
          <h3>Share / backup</h3>
          {detail && (
            <div className="button-row">
              <a
                className="button ghost small"
                href={api.exportSetlistUrl(detail.id, "json")}
                title="Download this set list as a JSON reference file"
              >
                Export JSON
              </a>
              <a
                className="button ghost small"
                href={api.exportSetlistUrl(detail.id, "bundle")}
                title="Download a self-contained bundle with songs and assets"
              >
                Export bundle
              </a>
            </div>
          )}
          <ReadOnlyFieldset>
            <label
              className="button ghost full file-button"
              title={
                canWrite
                  ? "Choose a JSON or ZIP set-list file to preview before importing"
                  : "Read-only access to set lists"
              }
            >
              {importing ? "Reading…" : "Import set list file"}
              <input
                type="file"
                accept=".json,.zip,.sm-setlist.json,.sm-bundle.zip"
                hidden
                onChange={(event) => chooseImport(event.target.files?.[0] ?? null)}
              />
            </label>
          </ReadOnlyFieldset>

          {importPreview && (
            <div className="import-preview-card">
              <strong>{importPreview.name}</strong>
              <span className="muted">
                {compactDate(importPreview.serviceDate)}
                {importPreview.serviceTime ? ` · ${importPreview.serviceTime}` : ""} · {importPreview.itemCount}{" "}
                items
              </span>
              <span className="muted">
                {importPreview.songCount} songs ({importPreview.songs.filter((song) => song.matched).length}{" "}
                matched), {importPreview.textCount} text
              </span>
              {!importPreview.selfContained && (
                <span className="hint">Reference file — unmatched songs import as text placeholders.</span>
              )}
              <div className="button-row">
                <button
                  className="button ghost small"
                  onClick={() => chooseImport(null)}
                  title="Cancel this import preview"
                >
                  Cancel
                </button>
                <button
                  className="button primary small"
                  onClick={confirmImport}
                  disabled={!canWrite || importing}
                  title={
                    canWrite
                      ? "Import this file as a new draft set list"
                      : "Read-only access to set lists"
                  }
                >
                  Import as new draft
                </button>
              </div>
            </div>
          )}

          {importReport && (
            <div className="import-preview-card">
              <strong>Imported “{importReport.setlistName}”</strong>
              <span className="muted">
                {importReport.importedItems} items · {importReport.songsMatched} matched ·{" "}
                {importReport.songsCreated} new songs · {importReport.assetsImported} assets
              </span>
              {importReport.skipped.length > 0 && (
                <details>
                  <summary>{importReport.skipped.length} skipped</summary>
                  <ul>
                    {importReport.skipped.map((item, index) => (
                      <li key={`${item.title}-${index}`}>
                        {item.title} — {item.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </div>
      </aside>

      {detail ? (
        <ReadOnlyFieldset className="panel editor-panel">
          <div className="panel-heading">
            <h2>
              {detail.name}{" "}
              <span className="badge">
                {detail.source === "churchsuite" ? "ChurchSuite" : "Manual"}
              </span>
            </h2>
            <div className="button-row">
              {churchSuiteEnabled && detail.churchsuitePlanId != null && detail.syncChurchSuite && (
                <button
                  className="button ghost"
                  onClick={() => void openChurchsuiteSync()}
                  disabled={busy || churchsuiteSyncing || !canWrite}
                  title="Compare this set list with its ChurchSuite plan and sync any changes"
                >
                  {churchsuiteSyncing ? "Checking CS…" : "Sync updates from CS"}
                </button>
              )}
              <button
                className="button ghost"
                onClick={publish}
                disabled={busy}
                title="Publish a new revision of this set list without changing the live session"
              >
                Publish
              </button>
              {live.status !== "idle" && live.setlistId === detail.id ? (
                <>
                  <button
                    className="button primary"
                    onClick={() => apply("now")}
                    disabled={busy}
                    title="Replace the live session with this draft immediately"
                  >
                    Send to live session
                  </button>
                  <button
                    className="button ghost"
                    onClick={() => apply("after-current")}
                    disabled={busy}
                    title="Queue this draft to apply automatically after the current live item"
                  >
                    Add to live
                  </button>
                </>
              ) : (
                <button
                  className="button primary"
                  onClick={start}
                  title="Start a new live session using this set list"
                >
                  Start live
                </button>
              )}
            </div>
          </div>

          {live.pendingUpdate && live.setlistId === detail.id && (
            <div className="banner">
              A published update is queued (revision {live.pendingRevision ?? "?"}); it will apply after the
              current item.
            </div>
          )}

          {revisions.length > 0 && (
            <details className="revision-list">
              <summary>{revisions.length} published revisions</summary>
              <ul>
                {revisions.map((revision) => (
                  <li key={revision.id}>
                    <button
                      type="button"
                      className="revision-link"
                      onClick={() => setRevisionOpen(revision)}
                      title={`Show revision ${revision.revisionNo} stats and diff`}
                    >
                      Revision {revision.revisionNo} · {revision.itemCount} items ·{" "}
                      {compactDateTime(revision.createdAt)}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {revisionOpen && (
            <RevisionDialog
              setlistId={detail.id}
              revision={revisionOpen}
              canApplyLive={
                live.status !== "idle" && live.setlistId === detail.id
              }
              onClose={() => setRevisionOpen(null)}
              onReverted={(setlist) => {
                setDetail(setlist);
                void loadList(setlist.id);
                void api
                  .revisions(setlist.id)
                  .then((result) => setRevisions(result.revisions))
                  .catch(() => undefined);
              }}
              notify={notify}
            />
          )}

          <div className="meta-grid">
            <label>
              Name
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label>
              Date
              <IsoDateInput value={serviceDate} onChange={setServiceDate} />
            </label>
            <label>
              Time
              <input type="time" value={serviceTime} onChange={(event) => setServiceTime(event.target.value)} />
            </label>
            <label>
              Background
              <select
                value={backgroundId}
                onChange={(event) => setBackgroundId(event.target.value)}
              >
                <option value="">No background</option>
                {backgrounds.map((background) => (
                  <option key={background.id} value={background.id}>
                    {background.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Stinger
              <select value={stingerId} onChange={(event) => setStingerId(event.target.value)}>
                <option value="">No stinger</option>
                {stingers.map((stinger) => (
                  <option key={stinger.id} value={stinger.id}>
                    {stinger.name}
                  </option>
                ))}
              </select>
            </label>
            {detail.source === "churchsuite" && detail.churchsuitePlanId != null && (
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={syncChurchSuite}
                  onChange={(event) => setSyncChurchSuite(event.target.checked)}
                />
                Sync updates from ChurchSuite
              </label>
            )}
            <label className="grow">
              Notes
              <input value={notes} onChange={(event) => setNotes(event.target.value)} />
            </label>
            <SaveButton
              label="Save details"
              onClick={saveMeta}
              changes={metaChanges}
              title="Save the set-list name, date, time, background, stinger and notes"
              className="button ghost"
            />
          </div>

          <SongExternalLinksEditor
            value={externalLinks}
            onChange={setExternalLinks}
            songTitle={name}
            label="External media links"
          />

          <div className="items">
            {detail.items.map((item, index) => (
              <ItemRow
                key={item.id}
                setlistId={detail.id}
                item={item}
                song={songs.find((song) => song.id === item.songId)}
                images={images}
                videos={videos}
                backgrounds={backgrounds}
                stingers={stingers}
                tarpPresentations={tarpPresentations}
                siteProvider={siteProvider}
                siteUpdatingSongId={siteUpdatingSongId}
                onUpdateFromSite={updateSongFromSelect}
                onUploadImage={(file) => uploadImage(file)}
                onUploadVideo={(file, options) => uploadVideo(file, options)}
                ytDlpAvailable={ytDlpAvailable}
                onPullYouTube={(url, options) => pullYouTubeMedia(url, options)}
                onNeedVideos={ensureVideosLoaded}
                first={index === 0}
                last={index === detail.items.length - 1}
                dragging={dragId === item.id}
                dragOver={dragOverId === item.id && dragId !== item.id}
                onDragStart={() => setDragId(item.id)}
                onDragEnd={() => {
                  setDragId(null);
                  setDragOverId(null);
                }}
                onDragOver={() => setDragOverId(item.id)}
                onDrop={() => dropItem(item.id)}
                onMove={(direction) => move(item, direction)}
                onDelete={async () => {
                  try {
                    const result = await api.deleteItem(detail.id, item.id);
                    setDetail(result.setlist);
                    await loadList(detail.id);
                  } catch (error) {
                    notify(error instanceof ApiError ? error.message : "Could not remove item", "error");
                  }
                }}
                onSave={async (payload) => {
                  const result = await api.patchItem(detail.id, item.id, payload);
                  setDetail(result.setlist);
                  await loadList(detail.id);
                  notify("Saved to this set list");
                }}
                onSaveInventory={async (payload) => {
                  const result = await api.saveItemToInventory(detail.id, item.id, payload);
                  setDetail(result.setlist);
                  await loadList(detail.id);
                  api
                    .songs()
                    .then((songResult) => setSongs(songResult.songs))
                    .catch(() => undefined);
                  notify("Song library updated");
                }}
                onSavePageSplits={async (pageSplits) => {
                  const result = await api.patchItem(detail.id, item.id, { pageSplits });
                  setDetail(result.setlist);
                  await loadList(detail.id);
                  notify("Page split controls saved");
                }}
                onUpdateVersion={async (versionId) => {
                  try {
                    const result = await api.patchItem(detail.id, item.id, {
                      songVersionId: versionId,
                    });
                    setDetail(result.setlist);
                    await loadList(detail.id);
                    notify("Set-list item updated to the current song version");
                  } catch (error) {
                    notify(
                      error instanceof ApiError
                        ? error.message
                        : "Could not update the song version",
                      "error",
                    );
                  }
                }}
                onSongReplaced={async (songId) => {
                  const replace = async (confirmUnapproved = false) => {
                    try {
                      const result = await api.replaceSetlistSong(
                        detail.id,
                        item.id,
                        songId,
                        confirmUnapproved,
                      );
                      setDetail(result.setlist);
                      await loadList(detail.id);
                    } catch (error) {
                      const action = songApprovalPrompt(error);
                      if (action === "retry") return replace(true);
                      if (action === "cancelled") {
                        throw new ApiError(
                          409,
                          "Cancelled",
                          undefined,
                          "song-approval-cancelled",
                        );
                      }
                      throw error;
                    }
                  };
                  await replace();
                }}
                notify={notify}
              />
            ))}
            {!detail.items.length && <p className="muted">Add an item below.</p>}
          </div>

          <div className="add-item-block">
            <div className="add-card add-item-card">
              <div className="add-item-heading">
                <h3>Add</h3>
                <div className="add-kind-tabs" role="group" aria-label="Item type to add">
                  {(
                    [
                      ["song", "Song"],
                      ["text", "Text"],
                      ["bible", "Bible passage"],
                      ["image", "Image"],
                      ["video", "Video"],
                      ["image_list", "Image list"],
                      ["tarp", "Tarp"],
                    ] as const
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      className={`add-kind-tab ${addKind === kind ? "active" : ""}`}
                      aria-pressed={addKind === kind}
                      onClick={() => setAddKind(kind)}
                      title={`Add ${/^[aeiou]/i.test(label) ? "an" : "a"} ${label.toLowerCase()} item`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {addKind === "song" && (
                <>
                  <input
                    className="search"
                    value={songSearch}
                    onChange={(event) => setSongSearch(event.target.value)}
                    placeholder="Search songs…"
                  />
                  <div className="song-search-fields">
                    {(
                      [
                        ["title", "Titles"],
                        ["firstLines", "First lines"],
                        ["alternateTitles", "Alternative titles"],
                        ["body", "Body / lyrics"],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="checkbox">
                        <input
                          type="checkbox"
                          checked={songSearchFields[key]}
                          onChange={(event) =>
                            setSongSearchFields((current) => ({
                              ...current,
                              [key]: event.target.checked,
                            }))
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                  <span className="hint">
                    {songQuery
                      ? `${filteredSongs.length} match${filteredSongs.length === 1 ? "" : "es"}`
                      : `${songs.length} songs`}
                  </span>
                  <select
                    value={songToAdd}
                    onChange={(event) => setSongToAdd(event.target.value)}
                    title="Song to add"
                  >
                    <option value="">Choose a song…</option>
                    {filteredSongs.map((song) => (
                      <option key={song.id} value={song.id}>
                        {song.title}
                        {song.author ? ` — ${song.author}` : ""}
                      </option>
                    ))}
                  </select>
                  {songQuery && !filteredSongs.length && (
                    <span className="hint">No songs match the selected search fields.</span>
                  )}
                </>
              )}

              {addKind === "text" && (
                <>
                  <input
                    value={textTitle}
                    onChange={(event) => setTextTitle(event.target.value)}
                    placeholder="Title (optional)"
                  />
                  <select
                    value={textFormat}
                    onChange={(event) => setTextFormat(event.target.value as TextFormat)}
                    title="Text format"
                  >
                    <option value="markdown">Markdown (default)</option>
                    <option value="text">Plain text</option>
                    <option value="html">HTML</option>
                    <option value="rst">reStructuredText</option>
                  </select>
                  <select
                    value={textAlign}
                    onChange={(event) => setTextAlign(event.target.value as "left" | "center")}
                    title="Text alignment"
                  >
                    <option value="left">Align left</option>
                    <option value="center">Centre</option>
                  </select>
                  <div className="page-field">
                    <span className="field-label">Text pages</span>
                    <PageContentEditor
                      value={textContent}
                      onChange={setTextContent}
                      rows={4}
                      placeholder={"# Welcome\n\n**Please stand** as we begin."}
                    />
                  </div>
                  <span className="hint">
                    A leading <code>format: markdown</code> header is moved into the format setting
                    automatically. Use <code>&lt;!-- page --&gt;</code> for a page break.
                  </span>
                </>
              )}

              {addKind === "bible" && (
                <>
                  <label>
                    Translation
                    <select
                      value={bibleTranslation}
                      onChange={(event) => setBibleTranslation(event.target.value)}
                    >
                      {!bibleTranslations.length && <option value="">No translations found</option>}
                      {bibleTranslations.map((translation) => (
                        <option
                          key={translation.code}
                          value={translation.code}
                          title={translation.name}
                        >
                          {translation.shortName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="inline-fields">
                    <label>
                      Book
                      <select
                        value={bibleBook}
                        onChange={(event) => {
                          setBibleBook(Number(event.target.value));
                          setBibleChapter(1);
                        }}
                      >
                        {bibleBooks.map((book) => (
                          <option key={book.number} value={book.number}>
                            {book.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Chapter
                      <select
                        value={bibleChapter}
                        onChange={(event) => setBibleChapter(Number(event.target.value))}
                      >
                        {Array.from(
                          {
                            length:
                              bibleBooks.find((book) => book.number === bibleBook)?.chapters ?? 0,
                          },
                          (_, index) => index + 1,
                        ).map((chapter) => (
                          <option key={chapter} value={chapter}>
                            {chapter}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="inline-fields">
                    <label>
                      From verse
                      <select
                        value={bibleFrom}
                        onChange={(event) => setBibleFrom(Number(event.target.value))}
                      >
                        {(biblePassage?.verses ?? []).map((verse) => (
                          <option key={verse.number} value={verse.number}>
                            {verse.number}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      To verse
                      <select
                        value={bibleTo}
                        onChange={(event) => setBibleTo(Number(event.target.value))}
                      >
                        {(biblePassage?.verses ?? []).map((verse) => (
                          <option key={verse.number} value={verse.number}>
                            {verse.number}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={bibleIncludeReference}
                      onChange={(event) => setBibleIncludeReference(event.target.checked)}
                    />
                    Include reference
                  </label>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={bibleSeparateReference}
                      disabled={!bibleIncludeReference}
                      onChange={(event) => setBibleSeparateReference(event.target.checked)}
                      title={
                        bibleIncludeReference
                          ? "Put the Bible reference on its own page before the passage text"
                          : "Enable Include reference first"
                      }
                    />
                    Separate title/reference page
                  </label>
                  <BibleLayoutButtons value={bibleLayout} onChange={setBibleLayout} />
                  <span className="hint">
                    {bibleReference() || "Choose a translation, book, chapter and verse range."}
                  </span>
                </>
              )}

              {addKind === "image" && (
                <>
                  <SearchableSelect
                    value={imageToAdd}
                    onChange={setImageToAdd}
                    options={images.map((image) => ({
                      value: image.path,
                      label: image.path,
                    }))}
                    placeholder="Choose an image…"
                    searchPlaceholder="Search images…"
                    title="Image to add"
                  />
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/svg+xml"
                    title="Choose an image file to upload"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setUploadingImage(true);
                      try {
                        const uploaded = await uploadImage(file);
                        setImageToAdd(uploaded.path);
                        setImageTitle(uploaded.name);
                        notify("Image uploaded");
                      } catch (error) {
                        notify(
                          error instanceof ApiError ? error.message : "Could not upload image",
                          "error",
                        );
                      } finally {
                        setUploadingImage(false);
                      }
                    }}
                  />
                  <input
                    value={imageTitle}
                    onChange={(event) => setImageTitle(event.target.value)}
                    placeholder="Title (optional)"
                  />
                  <select
                    value={imageFitAdd}
                    onChange={(event) =>
                      setImageFitAdd(event.target.value as "scale" | "actual" | "crop" | "stretch")
                    }
                    title="Image display"
                  >
                    <option value="scale">Scale to screen (default)</option>
                    <option value="actual">1:1 actual size</option>
                    <option value="crop">Crop to fill</option>
                    <option value="stretch">Stretch to fill</option>
                  </select>
                  <input
                    type="number"
                    min={-3600}
                    max={3600}
                    step={1}
                    value={imageRotationAdd}
                    onChange={(event) => setImageRotationAdd(Number(event.target.value) || 0)}
                    placeholder="Rotation degrees (0)"
                    title="Rotate the image clockwise by this many degrees"
                  />
                </>
              )}

              {addKind === "video" && (
                <>
                  <SearchableSelect
                    value={videoToAdd}
                    onChange={setVideoToAdd}
                    options={videos
                      .filter((video) => video.playable !== false)
                      .map((video) => ({ value: video.path, label: video.path }))}
                    placeholder="Choose a video…"
                    searchPlaceholder="Search videos…"
                    title="Video to add"
                  />
                  <input
                    type="file"
                    accept="video/mp4,video/x-m4v,video/webm,video/ogg,video/quicktime"
                    title="Choose a video file to upload"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setUploadingVideo(true);
                      try {
                        const uploaded = await uploadVideo(file);
                        setVideoToAdd(uploaded.path);
                        setVideoTitle(uploaded.name);
                        notify("Video uploaded");
                      } catch (error) {
                        notify(
                          error instanceof ApiError ? error.message : "Could not upload video",
                          "error",
                        );
                      } finally {
                        setUploadingVideo(false);
                      }
                    }}
                  />
                  <input
                    value={videoTitle}
                    onChange={(event) => setVideoTitle(event.target.value)}
                    placeholder="Title (optional)"
                  />
                  <select
                    value={videoFitAdd}
                    onChange={(event) =>
                      setVideoFitAdd(event.target.value as "scale" | "actual" | "crop" | "stretch")
                    }
                    title="Video display"
                  >
                    <option value="scale">Scale to screen (default)</option>
                    <option value="actual">1:1 actual size</option>
                    <option value="crop">Crop to fill</option>
                    <option value="stretch">Stretch to fill</option>
                  </select>
                  <input
                    type="number"
                    min={-3600}
                    max={3600}
                    step={1}
                    value={videoRotationAdd}
                    onChange={(event) => setVideoRotationAdd(Number(event.target.value) || 0)}
                    placeholder="Rotation degrees (0)"
                    title="Rotate the video clockwise by this many degrees"
                  />
                </>
              )}

              {addKind === "image_list" && (
                <>
                  <select
                    value={imageListFolder === null ? "" : folderKey(imageListFolder)}
                    title="Image folder"
                    onChange={(event) => {
                      if (!event.target.value) {
                        setImageListFolder(null);
                        return;
                      }
                      const folder = folderFromKey(event.target.value);
                      setImageListFolder(folder);
                      if (!imageListTitle.trim()) setImageListTitle(folderLabel(folder));
                    }}
                  >
                    <option value="">Choose a folder…</option>
                    {imageFolderOptions(images).map((folder) => (
                      <option key={folderKey(folder)} value={folderKey(folder)}>
                        {folderLabel(folder)}
                      </option>
                    ))}
                  </select>
                  <input
                    value={imageListTitle}
                    onChange={(event) => setImageListTitle(event.target.value)}
                    placeholder="Title (optional)"
                  />
                  <input
                    type="number"
                    min={-3600}
                    max={3600}
                    step={1}
                    value={imageRotationAdd}
                    onChange={(event) => setImageRotationAdd(Number(event.target.value) || 0)}
                    placeholder="Rotation degrees (0)"
                    title="Rotate every image in this list clockwise by this many degrees"
                  />
                  <div className="image-list-options">
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={imageListAutoplay}
                        onChange={(event) => setImageListAutoplay(event.target.checked)}
                      />
                      Autoplay
                    </label>
                    <label>
                      Mode
                      <select
                        value={imageListMode}
                        onChange={(event) =>
                          setImageListMode(event.target.value as PlaybackMode)
                        }
                      >
                        <option value="single">Single</option>
                        <option value="loop">Loop</option>
                        <option value="bounce">Bounce</option>
                      </select>
                    </label>
                    <label>
                      Delay (seconds)
                      <input
                        type="number"
                        min={1}
                        max={300}
                        value={imageListDelay}
                        onChange={(event) =>
                          setImageListDelay(
                            Math.max(1, Math.min(300, Number(event.target.value) || 6)),
                          )
                        }
                      />
                    </label>
                  </div>
                  <span className="hint">
                    {imageListFolder === null
                      ? "Choose a folder to create an image list."
                      : `${imageListFolderImages.length} image${
                          imageListFolderImages.length === 1 ? "" : "s"
                        } in ${folderLabel(imageListFolder)}.`}
                  </span>
                </>
              )}

              {addKind === "tarp" && (
                <>
                  <select
                    value={tarpToAdd}
                    onChange={(event) => setTarpToAdd(event.target.value)}
                    title="Tarp presentation to add"
                  >
                    <option value="">Choose a Tarp presentation…</option>
                    {tarpPresentations.map((presentation) => (
                      <option key={presentation.id} value={presentation.id}>
                        {presentation.name} · {presentation.pageCount} page
                        {presentation.pageCount === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                  <input
                    value={tarpTitle}
                    onChange={(event) => setTarpTitle(event.target.value)}
                    placeholder="Title (optional)"
                  />
                  <div className="image-list-options">
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={tarpAutoplay}
                        onChange={(event) => setTarpAutoplay(event.target.checked)}
                      />
                      Autoplay
                    </label>
                    <label>
                      Mode
                      <select
                        value={tarpMode}
                        onChange={(event) => setTarpMode(event.target.value as PlaybackMode)}
                      >
                        <option value="single">Single</option>
                        <option value="loop">Loop</option>
                        <option value="bounce">Bounce</option>
                      </select>
                    </label>
                    <label>
                      Delay (seconds)
                      <input
                        type="number"
                        min={1}
                        max={300}
                        value={tarpDelay}
                        onChange={(event) =>
                          setTarpDelay(Math.max(1, Math.min(300, Number(event.target.value) || 6)))
                        }
                      />
                    </label>
                  </div>
                  <span className="hint">
                    The presentation’s normal view appears on full/two-thirds/stage outputs; its
                    lower-third view appears on the lower-third output.
                  </span>
                </>
              )}

              <div className="add-item-actions">
                <button
                  className="button primary"
                  onClick={addSelectedItem}
                  disabled={!canAddSelected}
                  title={canAddSelected ? addKindLabels[addKind] : "Choose the item content first"}
                >
                  {addKindLabels[addKind]}
                </button>
              </div>
            </div>
          </div>

          <div className="button-row">
            <button
              className="button ghost"
              onClick={() => void archiveCurrentSetlist()}
              disabled={deleteBusy}
              title="Archive this set list and remove it from the list; restore it later from Archives"
            >
              Archive set list
            </button>
            <button
              className="button danger-text"
              onClick={() => setDeleteDialogOpen(true)}
              disabled={deleteBusy}
              title="Delete or archive this set list"
            >
              Delete set list
            </button>
          </div>
        </ReadOnlyFieldset>
      ) : (
        <section className="panel empty-state">Create a set list to get started.</section>
      )}

      <ArchiveDeleteDialog
        open={deleteDialogOpen}
        name={detail?.name}
        kind="set list"
        busy={deleteBusy}
        onArchive={archiveCurrentSetlist}
        onDelete={deleteCurrentSetlist}
        onClose={() => setDeleteDialogOpen(false)}
      />

      {churchsuiteSyncPreview && (
        <ChurchSuiteSyncDialog
          preview={churchsuiteSyncPreview}
          busy={churchsuiteSyncing}
          onSync={() => void syncFromChurchsuite("sync")}
          onCreateNew={() => void syncFromChurchsuite("create")}
          onClose={() => setChurchsuiteSyncPreview(null)}
        />
      )}

      {lowercasePrompt && (
        <LowercaseChordFixDialog
          changes={lowercasePrompt.changes}
          busy={fixingLowercaseChords}
          onKeep={() => setLowercasePrompt(null)}
          onFix={() => void fixLowercaseChords()}
        />
      )}
    </div>
  );
}
