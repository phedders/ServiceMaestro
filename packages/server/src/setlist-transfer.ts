import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import type {
  SetlistImportPreview,
  SetlistImportReport,
  SongAssetKind,
} from "@sm/shared";
import {
  PAGE_SPLIT_MODES,
  bibleItemPageSchema,
  bibleItemReferenceSchema,
  parseTarpItemContent,
} from "@sm/shared";
import { db } from "./db.js";
import { parsePageOverrides } from "./page-overrides.js";
import { parsePageSplits } from "./page-splits.js";
import { getAsset, listAssets, saveAsset } from "./assets.js";
import { addDefaultVerseTags } from "./lyrics.js";
import { exportTarpBundle, importTarpBundle, tarpBundleSchema } from "./tarp-export.js";
import { parseSongVersions, songVersionExists } from "./song-versions.js";
import {
  parseSongExternalLinkOverride,
  parseSongExternalLinks,
  serializeSongExternalLinkOverride,
  serializeSongExternalLinks,
} from "./external-links.js";
import {
  parseBibleReferenceJson,
  parseCachedBiblePagesJson,
  serializeBibleReference,
  serializeCachedBiblePages,
} from "./bible-items.js";

const FORMAT = "sm.setlist";
const FORMAT_VERSION = 1;
const MAX_BUNDLE = 200 * 1024 * 1024;

const songSchema = z.object({
  title: z.string(),
  alternateTitles: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  copyright: z.string().nullable().optional(),
  ccli: z.string().nullable().optional(),
  key: z.string().nullable().optional(),
  lyrics: z.string(),
  verseOrder: z.string().nullable().optional(),
  lyricsMarkdown: z.boolean().optional(),
  songSelectInfo: z.string().nullable().optional(),
  externalLinks: z
    .array(
      z.object({
        url: z.string(),
        label: z.string().nullable().optional(),
        provider: z.string().nullable().optional(),
      }),
    )
    .optional(),
  backingTrackPath: z.string().nullable().optional(),
  backingTrackEnabled: z.boolean().optional(),
  backingTrackVideoMode: z.enum(["fullscreen", "boxed"]).optional(),
  backingTrackStartSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackEndSeconds: z.number().min(0).max(86_400).nullable().optional(),
  source: z.string().nullable().optional(),
  sourceRef: z.string().nullable().optional(),
  approvedBy: z.string().nullable().optional(),
  approvedAt: z.string().nullable().optional(),
  verseOrders: z
    .array(z.object({ name: z.string(), order: z.string() }))
    .optional(),
  headVersionId: z.string().nullable().optional(),
  versions: z.array(z.unknown()).optional(),
});

const itemSchema = z.object({
  id: z.string().optional(),
  position: z.number().int().min(0),
  kind: z.enum(["song", "text", "bible", "image", "image_list", "video", "tarp"]),
  title: z.string(),
  songId: z.string().optional().nullable(),
  keyOverride: z.string().nullable().optional(),
  transpose: z.number().int().optional(),
  maxLines: z.number().int().optional(),
  maxLinesOverride: z.number().int().nullable().optional(),
  verseOrder: z.string().nullable().optional(),
  songVersionId: z.string().nullable().optional(),
  externalLinksOverride: z
    .array(
      z.object({
        url: z.string(),
        label: z.string().nullable().optional(),
        provider: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  backingTrackPath: z.string().nullable().optional(),
  backingTrackEnabled: z.boolean().optional(),
  backingTrackVideoMode: z.enum(["fullscreen", "boxed"]).optional(),
  backingTrackStartSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackEndSeconds: z.number().min(0).max(86_400).nullable().optional(),
  backingTrackOverride: z.boolean().optional(),
  bibleReference: bibleItemReferenceSchema.nullable().optional(),
  cachedPages: z.array(bibleItemPageSchema).optional(),
  cachedPagesMaxLines: z.number().int().min(1).max(30).nullable().optional(),
  notes: z.string().nullable().optional(),
  content: z.string().nullable().optional(),
  contentSource: z.enum(["text", "bible"]).optional(),
  format: z.enum(["text", "markdown", "html", "rst"]).nullable().optional(),
  textAlign: z.enum(["left", "center"]).nullable().optional(),
  imageFit: z.enum(["scale", "actual", "crop", "stretch"]).nullable().optional(),
  rotation: z.number().min(-3600).max(3600).optional(),
  backgroundId: z.string().nullable().optional(),
  stingerId: z.string().nullable().optional(),
  stingerPageOverrides: z.record(z.string(), z.string()).optional(),
  pageSplits: z
    .record(
      z.string().regex(/^\d+$/),
      z.object({
        mode: z.enum(PAGE_SPLIT_MODES).optional(),
        expanded: z.boolean().optional(),
      }),
    )
    .optional(),
  pageOverrides: z
    .record(
      z.string().regex(/^\d+$/),
      z.object({
        source: z.string(),
        html: z.string(),
        section: z.string().nullable().optional(),
        format: z.enum(["text", "markdown", "html", "rst"]).nullable().optional(),
        updatedAt: z.string().optional(),
        deleted: z.boolean().optional(),
      }),
    )
    .optional(),
  churchsuiteItemId: z.number().int().positive().nullable().optional(),
  churchsuiteSnapshot: z.string().max(2000).nullable().optional(),
  song: songSchema.nullable().optional(),
  assetIds: z.array(z.string()).optional(),
});

const assetSchema = z.object({
  id: z.string(),
  kind: z.enum(["score_pdf", "guitar_tab", "chordpro", "lyrics", "image"]),
  title: z.string(),
  key: z.string().nullable().optional(),
  format: z.string(),
  mime: z.string(),
  sha256: z.string(),
  bytes: z.number().int().min(0),
  path: z.string().optional(),
});

const manifestSchema = z.object({
  format: z.literal(FORMAT),
  formatVersion: z.literal(FORMAT_VERSION),
  exportedAt: z.string(),
  generator: z.string().optional(),
  selfContained: z.boolean(),
  setlist: z.object({
    id: z.string().optional(),
    name: z.string(),
    serviceDate: z.string(),
    serviceTime: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    externalLinks: z
      .array(
        z.object({
          url: z.string(),
          label: z.string().nullable().optional(),
          provider: z.string().nullable().optional(),
        }),
      )
      .optional(),
    backgroundId: z.string().nullable().optional(),
    stingerId: z.string().nullable().optional(),
    churchsuitePlanId: z.number().int().positive().nullable().optional(),
    source: z.enum(["manual", "churchsuite"]).optional(),
    syncChurchSuite: z.boolean().optional(),
    archivedAt: z.string().nullable().optional(),
  }),
  items: z.array(itemSchema).max(1000),
  assets: z.array(assetSchema).max(1000).optional(),
  tarp: tarpBundleSchema.optional(),
});

export type SetlistManifest = z.infer<typeof manifestSchema>;

interface ParsedSetlist {
  manifest: SetlistManifest;
  files: Map<string, Uint8Array>;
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

function pageSplitsForExport(value: string | null): SetlistManifest["items"][number]["pageSplits"] {
  const settings = parsePageSplits(value);
  return Object.keys(settings).length ? settings : undefined;
}

function safeName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "setlist";
}

function isZip(buffer: Buffer): boolean {
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

export function parseSetlistFile(buffer: Buffer, filename: string): ParsedSetlist {
  if (buffer.length > MAX_BUNDLE) throw new Error("Import file is too large");
  let json: unknown;
  const files = new Map<string, Uint8Array>();

  if (isZip(buffer)) {
    const entries = unzipSync(new Uint8Array(buffer));
    const manifestBytes = entries["manifest.json"];
    if (!manifestBytes) throw new Error("Bundle has no manifest.json");
    json = JSON.parse(strFromU8(manifestBytes));
    for (const [name, data] of Object.entries(entries)) {
      if (name.startsWith("assets/")) files.set(name, data);
    }
  } else {
    try {
      json = JSON.parse(buffer.toString("utf8"));
    } catch {
      throw new Error(`${filename} is not valid JSON`);
    }
  }

  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Invalid set list file: ${parsed.error.issues[0]?.message ?? "schema error"}`);
  }
  return { manifest: parsed.data, files };
}

function songRow(id: string): {
  id: string;
  title: string;
  alternate_titles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verse_order: string | null;
  lyrics_markdown: number;
  songselect_info: string | null;
  external_links_json?: string | null;
  backing_track_path?: string | null;
  backing_track_enabled?: number | null;
  backing_track_video_mode?: string | null;
  backing_track_start_seconds?: number | null;
  backing_track_end_seconds?: number | null;
  source: string;
  source_ref: string | null;
  approved_by: string | null;
  approved_at: string | null;
  versions_json: string | null;
  head_version_id: string | null;
} | undefined {
  return db
    .prepare(
      "SELECT id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order, lyrics_markdown, songselect_info, external_links_json, backing_track_path, backing_track_enabled, backing_track_video_mode, backing_track_start_seconds, backing_track_end_seconds, source, source_ref, approved_by, approved_at, versions_json, head_version_id FROM songs WHERE id = ?",
    )
    .get(id) as
    | {
        id: string;
        title: string;
        alternate_titles: string | null;
        author: string | null;
        copyright: string | null;
        ccli: string | null;
        key: string | null;
        lyrics: string;
        verse_order: string | null;
        lyrics_markdown: number;
        songselect_info: string | null;
        external_links_json?: string | null;
        backing_track_path?: string | null;
        backing_track_enabled?: number | null;
        backing_track_video_mode?: string | null;
        backing_track_start_seconds?: number | null;
        backing_track_end_seconds?: number | null;
        source: string;
        source_ref: string | null;
        approved_by: string | null;
        approved_at: string | null;
        versions_json: string | null;
        head_version_id: string | null;
      }
    | undefined;
}

function songVerseOrders(id: string): Array<{ name: string; order: string }> {
  return (
    db
      .prepare("SELECT name, order_text FROM song_verse_orders WHERE song_id = ? ORDER BY name COLLATE NOCASE")
      .all(id) as Array<{ name: string; order_text: string }>
  ).map((row) => ({ name: row.name, order: row.order_text }));
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function buildSetlistExport(
  setlistId: string,
  selfContained: boolean,
): { manifest: SetlistManifest; files: Record<string, Uint8Array>; filename: string } {
  const setlist = db.prepare("SELECT * FROM setlists WHERE id = ?").get(setlistId) as
    | {
        id: string;
        name: string;
        service_date: string;
        service_time: string | null;
        notes: string | null;
        external_links_json?: string | null;
        background_id: string | null;
        stinger_id: string | null;
        churchsuite_plan_id: number | null;
        source: string | null;
        churchsuite_sync: number | null;
        archived_at: string | null;
      }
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
    churchsuite_item_id: number | null;
    churchsuite_snapshot: string | null;
    page_splits_json: string | null;
    page_overrides_json: string | null;
  }>;

  const assets: NonNullable<SetlistManifest["assets"]> = [];
  const assetFiles: Record<string, Uint8Array> = {};
  const seenAssets = new Set<string>();

  const items = rows.map((row, index) => {
    if (row.kind === "song" && row.song_id) {
      const song = songRow(row.song_id);
      const songAssets = listAssets(row.song_id);
      const assetIds: string[] = [];
      for (const asset of songAssets) {
        assetIds.push(asset.id);
        if (seenAssets.has(asset.id)) continue;
        seenAssets.add(asset.id);
        const found = getAsset(asset.id);
        if (!found || !fs.existsSync(found.absolutePath)) continue;
        const entry = {
          id: asset.id,
          kind: asset.kind,
          title: asset.title,
          key: asset.key,
          format: asset.format,
          mime: asset.mime,
          sha256: asset.sha256,
          bytes: asset.bytes,
          path: `assets/${asset.id}.${asset.format}`,
        };
        assets.push(entry);
        if (selfContained) {
          assetFiles[entry.path] = new Uint8Array(fs.readFileSync(found.absolutePath));
        }
      }
      return {
        id: row.id,
        position: index,
        kind: "song" as const,
        title: row.title,
        songId: row.song_id,
        keyOverride: row.key_override,
        transpose: row.transpose,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: row.verse_order,
        songVersionId: row.song_version_id ?? null,
        externalLinksOverride: parseSongExternalLinkOverride(
          row.external_links_override_json ?? null,
        ),
        backingTrackPath: row.backing_track_path ?? null,
        backingTrackEnabled: Boolean(row.backing_track_enabled),
        backingTrackVideoMode:
          row.backing_track_video_mode === "fullscreen"
            ? ("fullscreen" as const)
            : ("boxed" as const),
        backingTrackStartSeconds:
          typeof row.backing_track_start_seconds === "number"
            ? row.backing_track_start_seconds
            : null,
        backingTrackEndSeconds:
          typeof row.backing_track_end_seconds === "number"
            ? row.backing_track_end_seconds
            : null,
        backingTrackOverride: Boolean(row.backing_track_override),
        notes: row.notes,
        content: row.content,
        format: null,
        textAlign: null,
        backgroundId: row.background_id,
        stingerId: row.stinger_id,
        stingerPageOverrides: parseStingerOverrides(row.stinger_overrides_json),
        pageSplits: pageSplitsForExport(row.page_splits_json),
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        churchsuiteItemId: row.churchsuite_item_id ?? null,
        churchsuiteSnapshot: row.churchsuite_snapshot ?? null,
        song: song
          ? {
              title: song.title,
              alternateTitles: song.alternate_titles,
              author: song.author,
              copyright: song.copyright,
              ccli: song.ccli,
              key: song.key,
              lyrics: song.lyrics,
              verseOrder: song.verse_order,
              lyricsMarkdown: Boolean(song.lyrics_markdown),
              songSelectInfo: song.songselect_info,
              externalLinks: parseSongExternalLinks(song.external_links_json),
              backingTrackPath: song.backing_track_path ?? null,
              backingTrackEnabled: Boolean(song.backing_track_enabled),
              backingTrackVideoMode:
                song.backing_track_video_mode === "fullscreen"
                  ? ("fullscreen" as const)
                  : ("boxed" as const),
              backingTrackStartSeconds:
                typeof song.backing_track_start_seconds === "number"
                  ? song.backing_track_start_seconds
                  : null,
              backingTrackEndSeconds:
                typeof song.backing_track_end_seconds === "number"
                  ? song.backing_track_end_seconds
                  : null,
              source: song.source,
              sourceRef: song.source_ref,
              approvedBy: song.approved_by,
              approvedAt: song.approved_at,
              verseOrders: songVerseOrders(song.id),
              headVersionId: song.head_version_id,
              versions: parseSongVersions(song.versions_json),
            }
          : null,
        assetIds,
      };
    }
    if (row.kind === "bible") {
      const reference = parseBibleReferenceJson(row.bible_reference_json);
      const cached = parseCachedBiblePagesJson(row.cached_pages_json);
      return {
        id: row.id,
        position: index,
        kind: "bible" as const,
        title: row.title,
        songId: null,
        keyOverride: row.key_override,
        transpose: row.transpose,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: null,
        notes: row.notes,
        content: row.content ?? "",
        contentSource: "bible" as const,
        format: "text" as const,
        textAlign: (row.text_align === "center" ? "center" : "left") as "left" | "center",
        imageFit: (row.image_fit as "scale" | "actual" | "crop" | "stretch" | null) ?? "scale",
        rotation: Number(row.rotation) || 0,
        backgroundId: row.background_id,
        stingerId: row.stinger_id,
        stingerPageOverrides: parseStingerOverrides(row.stinger_overrides_json),
        pageSplits: pageSplitsForExport(row.page_splits_json),
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        churchsuiteItemId: row.churchsuite_item_id ?? null,
        churchsuiteSnapshot: row.churchsuite_snapshot ?? null,
        bibleReference: reference,
        cachedPages: cached.pages,
        cachedPagesMaxLines: cached.maxLines,
      };
    }
    if (row.kind === "image" || row.kind === "image_list" || row.kind === "video" || row.kind === "tarp") {
      return {
        id: row.id,
        position: index,
        kind: row.kind,
        title: row.title,
        songId: null,
        keyOverride: null,
        transpose: 0,
        maxLines: row.max_lines,
        maxLinesOverride: row.max_lines_override ?? null,
        verseOrder: null,
        notes: row.notes,
        content: row.content ?? "",
        format: null,
        textAlign: null,
        imageFit: (row.image_fit as "scale" | "actual" | "crop" | "stretch" | null) ?? "scale",
        rotation: Number(row.rotation) || 0,
        backgroundId: row.background_id,
        stingerId: row.stinger_id,
        stingerPageOverrides: parseStingerOverrides(row.stinger_overrides_json),
        pageSplits: pageSplitsForExport(row.page_splits_json),
        pageOverrides: parsePageOverrides(row.page_overrides_json),
        churchsuiteItemId: row.churchsuite_item_id ?? null,
        churchsuiteSnapshot: row.churchsuite_snapshot ?? null,
      };
    }
    return {
      id: row.id,
      position: index,
      kind: "text" as const,
      title: row.title,
      songId: null,
      keyOverride: row.key_override,
      transpose: row.transpose,
      maxLines: row.max_lines,
      maxLinesOverride: row.max_lines_override ?? null,
      verseOrder: row.verse_order,
      notes: row.notes,
      content: row.content ?? "",
      contentSource: (row.content_source === "bible" ? "bible" : "text") as
        | "text"
        | "bible",
      format: (row.text_format as SetlistManifest["items"][number]["format"]) ?? null,
      textAlign: (row.text_align === "center" ? "center" : "left") as "left" | "center",
      backgroundId: row.background_id,
      stingerId: row.stinger_id,
      stingerPageOverrides: parseStingerOverrides(row.stinger_overrides_json),
      pageSplits: pageSplitsForExport(row.page_splits_json),
      pageOverrides: parsePageOverrides(row.page_overrides_json),
      churchsuiteItemId: row.churchsuite_item_id ?? null,
      churchsuiteSnapshot: row.churchsuite_snapshot ?? null,
    };
  });

  const tarpPresentationIds = [
    ...new Set(
      rows
        .filter((row) => row.kind === "tarp")
        .map((row) => parseTarpItemContent(row.content)?.presentationId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  const tarp =
    tarpPresentationIds.length > 0 ? exportTarpBundle(tarpPresentationIds) : undefined;

  const manifest: SetlistManifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    generator: "service-maestro/0.2.1",
    selfContained,
    setlist: {
      id: setlist.id,
      name: setlist.name,
      serviceDate: setlist.service_date,
      serviceTime: setlist.service_time,
      notes: setlist.notes,
      externalLinks: parseSongExternalLinks(setlist.external_links_json),
      backgroundId: setlist.background_id,
      stingerId: setlist.stinger_id,
      churchsuitePlanId: setlist.churchsuite_plan_id ?? null,
      source: setlist.source === "churchsuite" ? "churchsuite" : "manual",
      syncChurchSuite: Boolean(setlist.churchsuite_sync),
      archivedAt: setlist.archived_at ?? null,
    },
    items,
    assets: assets.length ? assets : undefined,
    tarp: tarp && (tarp.presentations?.length || tarp.themes?.length) ? tarp : undefined,
  };

  const base = `${safeName(setlist.name)}-${setlist.service_date}`;
  return {
    manifest,
    files: assetFiles,
    filename: selfContained ? `${base}.sm-bundle.zip` : `${base}.sm-setlist.json`,
  };
}

export function exportSetlistBuffer(
  setlistId: string,
  selfContained: boolean,
): { buffer: Buffer; filename: string; contentType: string } {
  const { manifest, files, filename } = buildSetlistExport(setlistId, selfContained);
  if (!selfContained) {
    return {
      buffer: Buffer.from(JSON.stringify(manifest, null, 2)),
      filename,
      contentType: "application/json",
    };
  }
  const zipEntries: Record<string, Uint8Array> = {
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    ...files,
  };
  return {
    buffer: Buffer.from(zipSync(zipEntries)),
    filename,
    contentType: "application/zip",
  };
}

function findSongForItem(item: z.infer<typeof itemSchema>): { id: string; title: string } | null {
  if (item.song?.ccli) {
    const byCcli = db.prepare("SELECT id, title FROM songs WHERE ccli = ? LIMIT 1").get(item.song.ccli) as
      | { id: string; title: string }
      | undefined;
    if (byCcli) return byCcli;
  }
  if (item.song?.title) {
    const byTitle = db
      .prepare("SELECT id, title, author FROM songs WHERE lower(title) = lower(?)")
      .all(item.song.title) as Array<{ id: string; title: string; author: string | null }>;
    if (byTitle.length === 1) return byTitle[0];
    if (byTitle.length > 1 && item.song.author) {
      const byAuthor = byTitle.find(
        (song) => normalize(song.author ?? "") === normalize(item.song?.author ?? ""),
      );
      if (byAuthor) return byAuthor;
    }
  }
  return null;
}

export function previewSetlistImport(buffer: Buffer, filename: string): SetlistImportPreview {
  const { manifest } = parseSetlistFile(buffer, filename);
  const songs = manifest.items
    .filter((item) => item.kind === "song")
    .map((item) => {
      const match = findSongForItem(item);
      return {
        title: item.title,
        matched: Boolean(match),
        matchTitle: match?.title ?? null,
        ccli: item.song?.ccli ?? null,
      };
    });
  return {
    fileName: filename,
    selfContained: manifest.selfContained,
    name: manifest.setlist.name,
    serviceDate: manifest.setlist.serviceDate,
    serviceTime: manifest.setlist.serviceTime ?? null,
    itemCount: manifest.items.length,
    songCount: songs.length,
    textCount: manifest.items.filter((item) => item.kind === "text" || item.kind === "bible").length,
    songs,
  };
}

export function importSetlistFile(
  buffer: Buffer,
  filename: string,
  userId: string | null,
): SetlistImportReport {
  const { manifest, files } = parseSetlistFile(buffer, filename);
  if (manifest.tarp) importTarpBundle(manifest.tarp);
  const nameExists = db
    .prepare("SELECT id FROM setlists WHERE lower(name) = lower(?) LIMIT 1")
    .get(manifest.setlist.name);
  const name = nameExists ? `${manifest.setlist.name} (imported)` : manifest.setlist.name;
  const setlistId = randomUUID();
  const now = new Date().toISOString();
  const churchsuitePlanId = manifest.setlist.churchsuitePlanId ?? null;
  const syncChurchSuite =
    churchsuitePlanId != null &&
    (manifest.setlist.syncChurchSuite ?? manifest.setlist.source !== "manual");
  const source =
    churchsuitePlanId == null
      ? "manual"
      : manifest.setlist.source === "manual"
        ? "manual"
        : "churchsuite";

  db.prepare(
    `INSERT INTO setlists
     (id, name, service_date, service_time, notes, external_links_json,
      background_id, stinger_id, churchsuite_plan_id, source, churchsuite_sync,
      created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    setlistId,
    name,
    manifest.setlist.serviceDate,
    manifest.setlist.serviceTime ?? null,
    manifest.setlist.notes ?? null,
    serializeSongExternalLinks(manifest.setlist.externalLinks),
    manifest.setlist.backgroundId ?? null,
    manifest.setlist.stingerId ?? null,
    churchsuitePlanId,
    source,
    syncChurchSuite ? 1 : 0,
    now,
    now,
  );

  const insertItem = db.prepare(
    `INSERT INTO setlist_items
     (id, setlist_id, position, kind, song_id, title, content, content_source,
      text_format, text_align, image_fit, rotation, background_id, stinger_id,
      stinger_overrides_json, key_override, transpose, max_lines, max_lines_override,
      page_splits_json, verse_order, song_version_id, external_links_override_json,
      backing_track_path, backing_track_enabled, backing_track_video_mode,
      backing_track_start_seconds, backing_track_end_seconds, backing_track_override,
      bible_reference_json, cached_pages_json,
      notes, churchsuite_item_id, churchsuite_snapshot, page_overrides_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  let importedItems = 0;
  let songsCreated = 0;
  let songsMatched = 0;
  let assetsImported = 0;
  const skipped: Array<{ title: string; reason: string }> = [];

  for (const item of manifest.items) {
    let songId: string | null = null;
    let content = item.content ?? null;

    if (item.kind === "song") {
      const match =
        (item.songId
          ? (db.prepare("SELECT id, title FROM songs WHERE id = ?").get(item.songId) as
              | { id: string; title: string }
              | undefined)
          : undefined) ?? findSongForItem(item);
      if (match) {
        songId = match.id;
        songsMatched += 1;
      } else if (item.song?.lyrics) {
        songId = randomUUID();
        const embeddedVersions = parseSongVersions(
          item.song.versions ? JSON.stringify(item.song.versions) : null,
        );
        db.prepare(
          `INSERT INTO songs
           (id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order,
            lyrics_markdown, songselect_info, external_links_json,
            backing_track_path, backing_track_enabled, backing_track_video_mode,
            backing_track_start_seconds, backing_track_end_seconds,
            source, source_ref, approved_by, approved_at, source_format, source_path,
            versions_json, head_version_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import', NULL, ?, ?, ?, ?)`,
        ).run(
          songId,
          item.song.title,
          item.song.alternateTitles ?? null,
          item.song.author ?? null,
          item.song.copyright ?? null,
          item.song.ccli ?? null,
          item.song.key ?? null,
          addDefaultVerseTags(item.song.lyrics),
          item.song.verseOrder ?? null,
          item.song.lyricsMarkdown ? 1 : 0,
          item.song.songSelectInfo ?? null,
          serializeSongExternalLinks(item.song.externalLinks),
          item.song.backingTrackPath?.trim() || null,
          item.song.backingTrackEnabled ? 1 : 0,
          item.song.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed",
          item.song.backingTrackStartSeconds ?? null,
          item.song.backingTrackEndSeconds ?? null,
          item.song.source ?? "import",
          item.song.sourceRef ?? null,
          item.song.approvedBy ?? null,
          item.song.approvedAt ?? null,
          embeddedVersions.length ? JSON.stringify(embeddedVersions) : null,
          item.song.headVersionId ??
            embeddedVersions[embeddedVersions.length - 1]?.id ??
            null,
          now,
          now,
        );
        for (const verseOrder of item.song.verseOrders ?? []) {
          db.prepare(
            `INSERT OR IGNORE INTO song_verse_orders (id, song_id, name, order_text, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          ).run(randomUUID(), songId, verseOrder.name, verseOrder.order, now, now);
        }
        songsCreated += 1;
      } else {
        content = item.title;
        skipped.push({ title: item.title, reason: "No local match or embedded song; imported as text placeholder" });
      }
    }

    const maxLinesOverride =
      item.maxLinesOverride ??
      (item.maxLines && item.maxLines !== 4 ? item.maxLines : null);
    const backingOverride =
      item.backingTrackOverride ??
      (Boolean(item.backingTrackPath) ||
        item.backingTrackEnabled === true ||
        item.backingTrackStartSeconds != null ||
        item.backingTrackEndSeconds != null);
    insertItem.run(
      randomUUID(),
      setlistId,
      item.position,
      (item.kind === "image" ||
      item.kind === "image_list" ||
      item.kind === "video" ||
      item.kind === "tarp" ||
      item.kind === "bible")
        ? item.kind
        : songId
          ? "song"
          : "text",
      songId,
      item.title,
      content,
      item.kind === "bible" ? "bible" : item.contentSource ?? "text",
      item.kind === "bible" ? "text" : item.kind === "text" ? item.format ?? null : null,
      item.kind === "text" || item.kind === "bible" ? item.textAlign ?? "left" : null,
      item.kind === "image" || item.kind === "image_list" || item.kind === "video" ? item.imageFit ?? "scale" : "scale",
      item.rotation ?? 0,
      item.backgroundId ?? null,
      item.stingerId ?? null,
      item.stingerPageOverrides ? JSON.stringify(item.stingerPageOverrides) : null,
      item.keyOverride ?? null,
      item.transpose ?? 0,
      maxLinesOverride ?? 4,
      maxLinesOverride,
      item.pageSplits && Object.keys(item.pageSplits).length
        ? JSON.stringify(item.pageSplits)
        : null,
      item.verseOrder ?? null,
      songId &&
      item.songVersionId &&
      songVersionExists(songId, item.songVersionId)
        ? item.songVersionId
        : null,
      serializeSongExternalLinkOverride(item.externalLinksOverride),
      backingOverride ? item.backingTrackPath ?? null : null,
      backingOverride && item.backingTrackEnabled ? 1 : 0,
      backingOverride && item.backingTrackVideoMode === "fullscreen"
        ? "fullscreen"
        : "boxed",
      backingOverride ? item.backingTrackStartSeconds ?? null : null,
      backingOverride ? item.backingTrackEndSeconds ?? null : null,
      backingOverride ? 1 : 0,
      serializeBibleReference(item.bibleReference ?? null),
      serializeCachedBiblePages({
        pages: item.cachedPages ?? [],
        maxLines: item.cachedPagesMaxLines ?? null,
      }),
      item.notes ?? null,
      item.churchsuiteItemId ?? null,
      item.churchsuiteSnapshot ?? null,
      item.pageOverrides && Object.keys(item.pageOverrides).length
        ? JSON.stringify(item.pageOverrides)
        : null,
    );
    importedItems += 1;

    if (songId && item.assetIds?.length) {
      for (const assetId of item.assetIds) {
        const asset = manifest.assets?.find((candidate) => candidate.id === assetId);
        if (!asset?.path) continue;
        const data = files.get(asset.path);
        if (!data) continue;
        try {
          saveAsset({
            songId,
            buffer: Buffer.from(data),
            filename: asset.path,
            mime: asset.mime,
            kind: asset.kind as SongAssetKind,
            title: asset.title,
            key: asset.key ?? null,
            source: "import",
            userId,
          });
          assetsImported += 1;
        } catch (error) {
          skipped.push({ title: `${item.title} — ${asset.title}`, reason: (error as Error).message });
        }
      }
    }
  }

  return {
    setlistId,
    setlistName: name,
    importedItems,
    songsCreated,
    songsMatched,
    assetsImported,
    skipped,
  };
}
