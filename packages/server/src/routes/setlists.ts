import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import {
  archiveBulkSchema,
  formatBibleItemReference,
  parseImageListContent,
  parseTarpItemContent,
  reorderSchema,
  songPageOrder,
  setlistInputSchema,
  setlistItemInputSchema,
  setlistItemPatchSchema,
  setlistSongReplacementSchema,
  type SetlistDetail,
  type SetlistItem,
  type SetlistSummary,
} from "@sm/shared";
import { db } from "../db.js";
import { ensureSongVersion, getSongVersion, songVersionExists } from "../song-versions.js";
import { requireAuth, requirePermission } from "../auth.js";
import {
  live,
  revertSetlistToRevision,
  setlistRevisionDetail,
} from "../live.js";
import { saveSetlistToGit, deleteSetlistFromGit, saveSongToGit } from "../git-store.js";
import { buildPages, extractTextFormat } from "../render.js";
import { getDisplayConfig } from "../display-config.js";
import { parsePageOverrides } from "../page-overrides.js";
import { parsePageSplits } from "../page-splits.js";
import { checkSongApproval, songApprovalErrorBody } from "../song-approval.js";
import {
  parseSongExternalLinkOverride,
  parseSongExternalLinks,
  serializeSongExternalLinkOverride,
  serializeSongExternalLinks,
} from "../external-links.js";
import {
  parseBibleReferenceJson,
  parseCachedBiblePagesJson,
  resolveBibleItemData,
  serializeBibleReference,
  serializeCachedBiblePages,
  type CachedBiblePages,
} from "../bible-items.js";

interface SetlistRow {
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
  created_at: string;
  updated_at: string;
  item_count?: number;
}

interface ItemRow {
  id: string;
  position: number;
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
}

interface SongRow {
  id: string;
  title: string;
  key: string | null;
  lyrics: string;
  verse_order: string | null;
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

function songHeadVersionId(songId: string | null): string | null {
  if (!songId) return null;
  return (
    db.prepare("SELECT head_version_id FROM songs WHERE id = ?").get(songId) as
      | { head_version_id: string | null }
      | undefined
  )?.head_version_id ?? null;
}

function mapItem(row: ItemRow): SetlistItem {
  const cachedBiblePages = parseCachedBiblePagesJson(row.cached_pages_json);
  const backingTrackOverride = Boolean(row.backing_track_override);
  const songBacking =
    !backingTrackOverride && row.kind === "song" && row.song_id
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
  const backingPath = backingTrackOverride
    ? row.backing_track_path ?? null
    : songBacking?.backing_track_path ?? null;
  const backingEnabled = backingTrackOverride
    ? Boolean(row.backing_track_enabled)
    : Boolean(songBacking?.backing_track_enabled);
  const backingVideoMode = backingTrackOverride
    ? row.backing_track_video_mode === "fullscreen"
      ? "fullscreen"
      : "boxed"
    : songBacking?.backing_track_video_mode === "fullscreen"
      ? "fullscreen"
      : "boxed";
  const backingStart = backingTrackOverride
    ? typeof row.backing_track_start_seconds === "number"
      ? row.backing_track_start_seconds
      : null
    : typeof songBacking?.backing_track_start_seconds === "number"
      ? songBacking.backing_track_start_seconds
      : null;
  const backingEnd = backingTrackOverride
    ? typeof row.backing_track_end_seconds === "number"
      ? row.backing_track_end_seconds
      : null
    : typeof songBacking?.backing_track_end_seconds === "number"
      ? songBacking.backing_track_end_seconds
      : null;
  return {
    id: row.id,
    position: row.position,
    kind: row.kind,
    songId: row.song_id,
    title: row.title,
    content: row.content,
    contentSource: row.content_source === "bible" ? "bible" : "text",
    format: (row.text_format as SetlistItem["format"]) ?? null,
    textAlign: row.text_align === "center" ? "center" : "left",
    imageFit:
      row.image_fit === "actual" || row.image_fit === "crop" || row.image_fit === "stretch"
        ? row.image_fit
        : "scale",
    rotation: Number(row.rotation) || 0,
    backgroundId: row.background_id,
    stingerId: row.stinger_id,
    stingerPageOverrides: parseStingerOverrides(row.stinger_overrides_json),
    keyOverride: row.key_override,
    transpose: row.transpose,
    maxLines: row.max_lines,
    maxLinesOverride: row.max_lines_override ?? null,
    verseOrder: row.verse_order,
    songVersionId: row.song_version_id ?? null,
    songHeadVersionId: songHeadVersionId(row.song_id),
    externalLinksOverride: parseSongExternalLinkOverride(row.external_links_override_json),
    backingTrackPath: backingPath,
    backingTrackEnabled: backingEnabled,
    backingTrackVideoMode: backingVideoMode,
    backingTrackStartSeconds: backingStart,
    backingTrackEndSeconds: backingEnd,
    backingTrackOverride,
    bibleReference: parseBibleReferenceJson(row.bible_reference_json),
    cachedPages: cachedBiblePages.pages,
    cachedPagesMaxLines: cachedBiblePages.maxLines,
    notes: row.notes,
    pageOverrides: parsePageOverrides(row.page_overrides_json),
    pageSplits: parsePageSplits(row.page_splits_json),
  };
}

function mapSetlist(row: SetlistRow): SetlistSummary {
  return {
    id: row.id,
    name: row.name,
    serviceDate: row.service_date,
    serviceTime: row.service_time,
    notes: row.notes,
    externalLinks: parseSongExternalLinks(row.external_links_json),
    backgroundId: row.background_id,
    stingerId: row.stinger_id,
    churchsuitePlanId: row.churchsuite_plan_id ?? null,
    source: row.source === "churchsuite" ? "churchsuite" : "manual",
    syncChurchSuite: Boolean(row.churchsuite_sync),
    itemCount: row.item_count ?? 0,
    updatedAt: row.updated_at,
  };
}

async function persistGit(id: string, request: FastifyRequest): Promise<void> {
  live.notifySetlistChanged(id);
  await saveSetlistToGit(id).catch((error) => request.log.warn({ err: error }, "git set list save failed"));
}

function activeSetlistNamed(
  name: string,
  excludeId?: string,
): SetlistRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM setlists
       WHERE archived_at IS NULL
         AND lower(trim(name)) = lower(trim(?))
         ${excludeId ? "AND id <> ?" : ""}
       LIMIT 1`,
    )
    .get(...(excludeId ? [name, excludeId] : [name])) as SetlistRow | undefined;
  return row;
}

function duplicateNameResponse(row: SetlistRow) {
  return {
    error: `A set list named “${row.name}” already exists`,
    code: "setlist-name-exists",
    existing: mapSetlist(row),
  };
}

function detail(id: string): SetlistDetail | null {  const row = db
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS item_count
       FROM setlists s WHERE s.id = ?`,
    )
    .get(id) as SetlistRow | undefined;
  if (!row) return null;
  const items = db
    .prepare("SELECT * FROM setlist_items WHERE setlist_id = ? ORDER BY position ASC, rowid ASC")
    .all(id) as ItemRow[];
  return { ...mapSetlist(row), items: items.map(mapItem) };
}

export async function setlistRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/setlists", { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare(
        `SELECT s.*, (SELECT COUNT(*) FROM setlist_items i WHERE i.setlist_id = s.id) AS item_count
         FROM setlists s WHERE s.archived_at IS NULL
         ORDER BY s.service_date DESC, s.service_time DESC, s.name COLLATE NOCASE`,
      )
      .all() as SetlistRow[];
    return { setlists: rows.map(mapSetlist) };
  });

  app.get("/api/setlists/:id", { preHandler: requireAuth }, async (request, reply) => {
    const result = detail((request.params as { id: string }).id);
    if (!result) return reply.code(404).send({ error: "Set list not found" });
    return { setlist: result };
  });

  app.post(
    "/api/setlists/:id/items/:itemId/fullscreen-preview",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const row = db
        .prepare("SELECT * FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .get(itemId, id) as ItemRow | undefined;
      if (!row) return reply.code(404).send({ error: "Set list item not found" });
      if (row.kind !== "text" && row.kind !== "bible") {
        return reply.code(400).send({ error: "Only text and Bible items have a fullscreen text preview" });
      }
      const item = mapItem(row);
      const body = (request.body ?? {}) as { transpose?: unknown };
      const requestedTranspose = Number(body.transpose);
      const transpose = Number.isFinite(requestedTranspose)
        ? Math.max(-24, Math.min(24, Math.trunc(requestedTranspose)))
        : 0;
      const config = getDisplayConfig();
      const maxLines = item.maxLinesOverride ?? config.maxLines;
      const pages = buildPages(
        {
          kind: row.kind === "bible" ? "bible" : "text",
          title: item.title,
          content: item.content,
          format: row.kind === "bible" ? "text" : item.format,
          textAlign: item.textAlign,
          contentSource: row.kind === "bible" ? "bible" : item.contentSource,
          cachedPages: item.cachedPages,
          cachedPagesMaxLines: item.cachedPagesMaxLines,
          transpose,
          maxLines,
        },
        0,
        {
          maxLines,
          maxWords: config.maxWords,
          smartPageSplits: config.smartPageSplits,
          smartWrapMinWords: config.smartWrapMinWords,
          smartWrapModules: config.smartWrapModules,
          textScale: config.textScale,
        },
      );
      return {
        pages: pages.map(({ index, section, html }) => ({ index, section, html })),
      };
    },
  );

  app.post(
    "/api/setlists/:id/items/:itemId/pages-preview",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const row = db
        .prepare("SELECT * FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .get(itemId, id) as ItemRow | undefined;
      if (!row) return reply.code(404).send({ error: "Set list item not found" });
      if (row.kind !== "song" && row.kind !== "text" && row.kind !== "bible") {
        return reply.code(400).send({ error: "Only song, text and Bible items have page previews" });
      }
      const item = mapItem(row);
      const body = (request.body ?? {}) as {
        content?: unknown;
        format?: unknown;
        textAlign?: unknown;
        transpose?: unknown;
        maxLinesOverride?: unknown;
        pageSplits?: unknown;
      };
      const song =
        row.kind === "song" && row.song_id
          ? (db.prepare("SELECT * FROM songs WHERE id = ?").get(row.song_id) as
              | {
                  lyrics: string;
                  lyrics_markdown: number;
                  verse_order: string | null;
                  key: string | null;
                }
              | undefined)
          : undefined;
      const version =
        row.kind === "song" && row.song_id && row.song_version_id
          ? getSongVersion(row.song_id, row.song_version_id)
          : null;
      const content =
        typeof body.content === "string"
          ? body.content
          : row.kind === "song"
            ? row.content ?? version?.lyrics ?? song?.lyrics ?? ""
            : row.content ?? "";
      const textSource =
        row.kind === "song"
          ? row.content ?? version?.lyrics ?? song?.lyrics ?? ""
          : row.content ?? "";
      const resolvedVerseOrder =
        item.verseOrder ??
        version?.verseOrder ??
        song?.verse_order ??
        (row.kind === "song" ? songPageOrder(textSource) : null);
      const requestedFormat =
        body.format === "text" ||
        body.format === "markdown" ||
        body.format === "html" ||
        body.format === "rst"
          ? body.format
          : item.format;
      const requestedAlign =
        body.textAlign === "left" || body.textAlign === "center"
          ? body.textAlign
          : item.textAlign;
      const requestedTranspose = Number(body.transpose);
      const transpose = Number.isFinite(requestedTranspose)
        ? Math.max(-24, Math.min(24, Math.trunc(requestedTranspose)))
        : item.transpose;
      const config = getDisplayConfig();
      const requestedMaxLines =
        body.maxLinesOverride === null
          ? null
          : Number.isInteger(body.maxLinesOverride)
            ? Math.max(1, Math.min(30, body.maxLinesOverride as number))
            : item.maxLinesOverride;
      const maxLines = requestedMaxLines ?? config.maxLines;
      const pageSplits =
        body.pageSplits && typeof body.pageSplits === "object"
          ? parsePageSplits(JSON.stringify(body.pageSplits))
          : item.pageSplits ?? {};
      const pages = buildPages(
        {
          kind: row.kind,
          title: item.title,
          lyrics: row.kind === "song" ? content : undefined,
          content:
            row.kind === "text" || row.kind === "bible" ? content : item.content,
          format:
            row.kind === "bible"
              ? "text"
              : row.kind === "text"
                ? requestedFormat
                : null,
          textAlign: requestedAlign,
          contentSource: row.kind === "bible" ? "bible" : item.contentSource,
          cachedPages: row.kind === "bible" ? item.cachedPages : undefined,
          cachedPagesMaxLines:
            row.kind === "bible" ? item.cachedPagesMaxLines : undefined,
          key: version?.key ?? song?.key ?? null,
          keyOverride: item.keyOverride,
          transpose,
          maxLines,
          verseOrder: resolvedVerseOrder,
          lyricsMarkdown: version ? version.lyricsMarkdown : Boolean(song?.lyrics_markdown),
          pageSplits,
        },
        0,
        {
          maxLines,
          maxWords: config.maxWords,
          smartPageSplits: config.smartPageSplits,
          smartWrapMinWords: config.smartWrapMinWords,
          smartWrapModules: config.smartWrapModules,
          textScale: config.textScale,
        },
      );
      return {
        maxLines,
        pageSplits,
        pages: pages.map(({ index, section, html, source, split, locator }) => ({
          index,
          section,
          html,
          source,
          split,
          locator,
        })),
      };
    },
  );

  app.post(
    "/api/setlists",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const parsed = setlistInputSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid set list", issues: parsed.error.issues });
      const duplicate = activeSetlistNamed(parsed.data.name);
      if (duplicate) return reply.code(409).send(duplicateNameResponse(duplicate));
      const id = randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO setlists
         (id, name, service_date, service_time, notes, external_links_json,
          background_id, stinger_id, source, churchsuite_sync, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', 0, ?, ?)`,
      ).run(
        id,
        parsed.data.name,
        parsed.data.serviceDate,
        parsed.data.serviceTime ?? null,
        parsed.data.notes ?? null,
        serializeSongExternalLinks(parsed.data.externalLinks),
        parsed.data.backgroundId ?? null,
        parsed.data.stingerId ?? null,
        now,
        now,
      );
      await persistGit(id, request);
      return reply.code(201).send({ setlist: detail(id) });
    },
  );

  app.patch(
    "/api/setlists/:id",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const parsed = setlistInputSchema.partial().safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid set list", issues: parsed.error.issues });
      const id = (request.params as { id: string }).id;
      const existing = db.prepare("SELECT * FROM setlists WHERE id = ?").get(id) as SetlistRow | undefined;
      if (!existing) return reply.code(404).send({ error: "Set list not found" });
      const data = parsed.data;
      if (data.syncChurchSuite === true && existing.churchsuite_plan_id == null) {
        return reply.code(400).send({
          error: "This set list is not linked to a ChurchSuite plan",
        });
      }
      if (data.name !== undefined) {
        const duplicate = activeSetlistNamed(data.name, id);
        if (duplicate) return reply.code(409).send(duplicateNameResponse(duplicate));
      }
      db.prepare(
        `UPDATE setlists SET name = ?, service_date = ?, service_time = ?, notes = ?,
         external_links_json = ?, background_id = ?, stinger_id = ?,
         churchsuite_sync = ?, updated_at = ? WHERE id = ?`,
      ).run(
        data.name ?? existing.name,
        data.serviceDate ?? existing.service_date,
        data.serviceTime !== undefined ? data.serviceTime : existing.service_time,
        data.notes !== undefined ? data.notes : existing.notes,
        data.externalLinks !== undefined
          ? serializeSongExternalLinks(data.externalLinks)
          : existing.external_links_json ?? null,
        data.backgroundId !== undefined ? data.backgroundId : existing.background_id,
        data.stingerId !== undefined ? data.stingerId : existing.stinger_id,
        data.syncChurchSuite !== undefined
          ? data.syncChurchSuite
            ? 1
            : 0
          : existing.churchsuite_sync,
        new Date().toISOString(),
        id,
      );
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.post(
    "/api/setlists/:id/archive",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const now = new Date().toISOString();
      const result = db
        .prepare(
          "UPDATE setlists SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL",
        )
        .run(now, now, id);
      if (!result.changes) {
        const exists = db.prepare("SELECT id FROM setlists WHERE id = ?").get(id);
        if (!exists) return reply.code(404).send({ error: "Set list not found" });
      }
      await persistGit(id, request);
      return { ok: true };
    },
  );

  app.post(
    "/api/setlists/bulk-archive",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const parsed = archiveBulkSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid set list selection", issues: parsed.error.issues });
      }
      const ids = [...new Set(parsed.data.ids)];
      const now = new Date().toISOString();
      const update = db.prepare(
        "UPDATE setlists SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL",
      );
      const archived: string[] = [];
      const archive = db.transaction(() => {
        for (const id of ids) {
          if (update.run(now, now, id).changes) archived.push(id);
        }
      });
      archive();
      for (const id of archived) await persistGit(id, request);
      return { ok: true, archived: archived.length, ids: archived };
    },
  );

  app.post(
    "/api/setlists/bulk-delete",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const parsed = archiveBulkSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid set list selection", issues: parsed.error.issues });
      }
      const ids = [...new Set(parsed.data.ids)];
      const remove = db.prepare("DELETE FROM setlists WHERE id = ?");
      const removed: string[] = [];
      const removeTx = db.transaction(() => {
        for (const id of ids) {
          if (remove.run(id).changes) removed.push(id);
        }
      });
      removeTx();
      for (const id of removed) {
        live.notifySetlistChanged(id);
        await deleteSetlistFromGit(id).catch((error) =>
          request.log.warn({ err: error }, "git bulk set list delete failed"),
        );
      }
      return { ok: true, deleted: removed.length, ids: removed };
    },
  );

  app.delete(
    "/api/setlists/:id",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const result = db.prepare("DELETE FROM setlists WHERE id = ?").run(id);
      if (!result.changes) return reply.code(404).send({ error: "Set list not found" });
      live.notifySetlistChanged(id);
      await deleteSetlistFromGit(id).catch((error) => request.log.warn({ err: error }, "git delete failed"));
      return { ok: true };
    },
  );

  app.post(
    "/api/setlists/:id/items",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      if (!db.prepare("SELECT id FROM setlists WHERE id = ?").get(id)) {
        return reply.code(404).send({ error: "Set list not found" });
      }
      const parsed = setlistItemInputSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid item", issues: parsed.error.issues });
      const data = parsed.data;

      let title = data.title?.trim() ?? "";
      let content = data.content ?? null;
      let format =
        data.kind === "text" ? data.format ?? null : data.kind === "bible" ? "text" : null;
      let bibleReference: ReturnType<typeof parseBibleReferenceJson> = null;
      let cachedBible: CachedBiblePages = { pages: [], maxLines: null };
      const maxLinesOverride =
        data.maxLinesOverride !== undefined
          ? data.maxLinesOverride
          : data.maxLines !== undefined
            ? data.maxLines
            : null;
      if (data.kind === "song") {
        if (!data.songId) return reply.code(400).send({ error: "songId is required for song items" });
        const song = db
          .prepare("SELECT id, title, approved_by FROM songs WHERE id = ?")
          .get(data.songId) as
          | { id: string; title: string; approved_by: string | null }
          | undefined;
        if (!song) return reply.code(400).send({ error: "Song not found" });
        const approval = checkSongApproval(
          request.user!,
          song,
          data.confirmUnapprovedSong === true,
        );
        if (!approval.allowed) {
          return reply.code(409).send(songApprovalErrorBody(approval));
        }
        title = title || song.title;
        content = null;
      } else if (
        data.kind === "image" ||
        data.kind === "image_list" ||
        data.kind === "video"
      ) {
        if (!content) {
          return reply
            .code(400)
            .send({ error: `content is required for ${data.kind} items` });
        }
        if (data.kind === "image_list") {
          const list = parseImageListContent(content);
          if (!list) return reply.code(400).send({ error: "Image list has no images" });
          title = title || list.folder.split("/").pop() || "Image list";
        } else {
          title =
            title ||
            content.split("/").pop() ||
            (data.kind === "video" ? "Video" : "Image");
        }
      } else if (data.kind === "tarp") {
        if (!content) return reply.code(400).send({ error: "content is required for Tarp items" });
        const tarp = parseTarpItemContent(content);
        if (!tarp) return reply.code(400).send({ error: "Invalid Tarp item" });
        title = title || "Tarp";
      } else if (data.kind === "bible") {
        if (!data.bibleReference) {
          return reply.code(400).send({ error: "bibleReference is required for Bible items" });
        }
        try {
          const resolved = resolveBibleItemData(data.bibleReference, {
            maxLines: maxLinesOverride,
            title: title || null,
          });
          bibleReference = resolved.reference;
          cachedBible = resolved.cache;
          content = resolved.content;
          format = "text";
          title = title || formatBibleItemReference(resolved.reference);
        } catch (error) {
          return reply
            .code(400)
            .send({ error: error instanceof Error ? error.message : "Invalid Bible reference" });
        }
      } else {
        if (!content) return reply.code(400).send({ error: "content is required for text items" });
        const extracted = extractTextFormat(content);
        if (extracted.format) {
          content = extracted.content;
          if (!format) format = extracted.format;
        }
        title = title || content.split("\n").find((line) => line.trim())?.trim() || "Text";
      }

      const row = db
        .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS next FROM setlist_items WHERE setlist_id = ?")
        .get(id) as { next: number };
      const itemId = randomUUID();
      const songVersionId =
        data.kind === "song" && data.songId
          ? data.songVersionId && songVersionExists(data.songId, data.songVersionId)
            ? data.songVersionId
            : ensureSongVersion(data.songId, request.user!.username)?.id ?? null
          : null;
      const hasBackingInput =
        data.backingTrackPath !== undefined ||
        data.backingTrackEnabled !== undefined ||
        data.backingTrackVideoMode !== undefined ||
        data.backingTrackStartSeconds !== undefined ||
        data.backingTrackEndSeconds !== undefined;
      const backingOverride =
        data.backingTrackOverride !== undefined
          ? data.backingTrackOverride
          : hasBackingInput;
      const backingStart = backingOverride
        ? data.backingTrackStartSeconds ?? null
        : null;
      const backingEnd = backingOverride
        ? data.backingTrackEndSeconds ?? null
        : null;
      if (backingStart != null && backingEnd != null && backingEnd <= backingStart) {
        return reply
          .code(400)
          .send({ error: "Backing track end must be greater than start" });
      }
      db.prepare(
        `INSERT INTO setlist_items
         (id, setlist_id, position, kind, song_id, title, content, content_source,
          text_format, text_align, image_fit, rotation, background_id, stinger_id,
          stinger_overrides_json, key_override, transpose, max_lines, max_lines_override,
          page_splits_json, verse_order, song_version_id, external_links_override_json,
          backing_track_path, backing_track_enabled, backing_track_video_mode,
          backing_track_start_seconds, backing_track_end_seconds,
          backing_track_override, bible_reference_json, cached_pages_json, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        itemId,
        id,
        row.next,
        data.kind,
        data.songId ?? null,
        title,
        content,
        data.kind === "bible" ? "bible" : data.contentSource ?? "text",
        format,
        data.kind === "text" || data.kind === "bible"
          ? data.textAlign ?? "left"
          : null,
        data.kind === "image" || data.kind === "image_list" || data.kind === "video"
          ? data.imageFit ?? "scale"
          : "scale",
        data.kind === "image" || data.kind === "image_list" || data.kind === "video"
          ? data.rotation ?? 0
          : 0,
        data.backgroundId ?? null,
        data.stingerId ?? null,
        data.stingerPageOverrides ? JSON.stringify(data.stingerPageOverrides) : null,
        data.keyOverride ?? null,
        data.transpose ?? 0,
        maxLinesOverride ?? 4,
        maxLinesOverride,
        data.pageSplits && Object.keys(data.pageSplits).length
          ? JSON.stringify(data.pageSplits)
          : null,
        data.verseOrder ?? null,
        songVersionId,
        serializeSongExternalLinkOverride(data.externalLinksOverride),
        backingOverride ? data.backingTrackPath?.trim() || null : null,
        backingOverride && data.backingTrackEnabled ? 1 : 0,
        backingOverride && data.backingTrackVideoMode === "fullscreen"
          ? "fullscreen"
          : "boxed",
        backingStart,
        backingEnd,
        backingOverride ? 1 : 0,
        serializeBibleReference(bibleReference),
        serializeCachedBiblePages(cachedBible),
        data.notes ?? null,
      );
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      await persistGit(id, request);
      return reply.code(201).send({ setlist: detail(id) });
    },
  );

  app.patch(
    "/api/setlists/:id/items/:itemId/song",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const parsed = setlistSongReplacementSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid song", issues: parsed.error.issues });
      }
      const item = db
        .prepare("SELECT * FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .get(itemId, id) as ItemRow | undefined;
      if (!item) return reply.code(404).send({ error: "Item not found" });
      if (item.kind !== "song") {
        return reply.code(400).send({ error: "Only song items can be replaced" });
      }
      const song = db
        .prepare("SELECT id, title, approved_by FROM songs WHERE id = ?")
        .get(parsed.data.songId) as
        | { id: string; title: string; approved_by: string | null }
        | undefined;
      if (!song) return reply.code(404).send({ error: "Song not found" });
      const approval = checkSongApproval(
        request.user!,
        song,
        parsed.data.confirmUnapprovedSong === true,
      );
      if (!approval.allowed) {
        return reply.code(409).send(songApprovalErrorBody(approval));
      }
      const headVersion = ensureSongVersion(song.id, request.user!.username);
      db.prepare(
        `UPDATE setlist_items SET song_id = ?, title = ?, content = NULL,
         verse_order = NULL, song_version_id = ?, external_links_override_json = NULL,
         backing_track_path = NULL, backing_track_enabled = 0
         WHERE id = ? AND setlist_id = ?`,
      ).run(song.id, song.title, headVersion?.id ?? null, itemId, id);
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        id,
      );
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.patch(
    "/api/setlists/:id/items/:itemId",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const parsed = setlistItemPatchSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid item", issues: parsed.error.issues });
      const existing = db
        .prepare("SELECT * FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .get(itemId, id) as ItemRow | undefined;
      if (!existing) return reply.code(404).send({ error: "Item not found" });
      const data = parsed.data;
      let nextTitle = data.title ?? existing.title;
      let nextContent = data.content !== undefined ? data.content : existing.content;
      let nextContentSource =
        existing.kind === "bible"
          ? "bible"
          : data.contentSource ?? existing.content_source ?? "text";
      let nextFormat =
        data.format !== undefined
          ? data.format
          : (existing.text_format as SetlistItem["format"] | null);
      let nextBibleReferenceJson = existing.bible_reference_json ?? null;
      let nextCachedPagesJson = existing.cached_pages_json ?? null;
      if (existing.kind === "bible" && data.content !== undefined) {
        nextContent = existing.content;
      }
      if (existing.kind === "text" && data.content !== undefined) {
        const extracted = extractTextFormat(nextContent ?? "");
        if (extracted.format) {
          nextContent = extracted.content;
          if (data.format === undefined) nextFormat = extracted.format;
        }
      }
      const nextMaxLinesOverride =
        data.maxLinesOverride !== undefined
          ? data.maxLinesOverride
          : data.maxLines !== undefined
            ? data.maxLines
            : (existing.max_lines_override ?? null);
      let nextSongVersionId = existing.song_version_id ?? null;
      if (data.songVersionId !== undefined) {
        if (data.songVersionId) {
          if (
            !existing.song_id ||
            !songVersionExists(existing.song_id, data.songVersionId)
          ) {
            return reply.code(400).send({ error: "Invalid song version" });
          }
          nextSongVersionId = data.songVersionId;
        } else {
          nextSongVersionId = null;
        }
      }
      if (existing.kind === "bible" && data.bibleReference !== undefined) {
        if (!data.bibleReference) {
          return reply.code(400).send({ error: "Bible reference is required for Bible items" });
        }
        try {
          const previousReference = parseBibleReferenceJson(existing.bible_reference_json);
          const previousLabel = previousReference
            ? formatBibleItemReference(previousReference)
            : "";
          const resolved = resolveBibleItemData(data.bibleReference, {
            maxLines: nextMaxLinesOverride,
            title: data.title ?? existing.title,
          });
          nextContent = resolved.content;
          nextContentSource = "bible";
          nextFormat = "text";
          nextBibleReferenceJson = serializeBibleReference(resolved.reference);
          nextCachedPagesJson = serializeCachedBiblePages(resolved.cache);
          if (
            data.title === undefined &&
            (!existing.title.trim() || existing.title === previousLabel)
          ) {
            nextTitle = formatBibleItemReference(resolved.reference);
          }
        } catch (error) {
          return reply
            .code(400)
            .send({ error: error instanceof Error ? error.message : "Invalid Bible reference" });
        }
      }
      const hasBackingInput =
        data.backingTrackPath !== undefined ||
        data.backingTrackEnabled !== undefined ||
        data.backingTrackVideoMode !== undefined ||
        data.backingTrackStartSeconds !== undefined ||
        data.backingTrackEndSeconds !== undefined;
      const nextBackingOverride =
        data.backingTrackOverride !== undefined
          ? data.backingTrackOverride
          : hasBackingInput
            ? true
            : Boolean(existing.backing_track_override);
      const nextBackingPath = nextBackingOverride
        ? data.backingTrackPath !== undefined
          ? data.backingTrackPath?.trim() || null
          : existing.backing_track_path ?? null
        : null;
      const nextBackingEnabled = nextBackingOverride
        ? data.backingTrackEnabled !== undefined
          ? data.backingTrackEnabled
          : Boolean(existing.backing_track_enabled)
        : false;
      const nextBackingMode = nextBackingOverride
        ? data.backingTrackVideoMode !== undefined
          ? data.backingTrackVideoMode === "fullscreen"
            ? "fullscreen"
            : "boxed"
          : existing.backing_track_video_mode === "fullscreen"
            ? "fullscreen"
            : "boxed"
        : "boxed";
      const nextBackingStart = nextBackingOverride
        ? data.backingTrackStartSeconds !== undefined
          ? data.backingTrackStartSeconds
          : existing.backing_track_start_seconds ?? null
        : null;
      const nextBackingEnd = nextBackingOverride
        ? data.backingTrackEndSeconds !== undefined
          ? data.backingTrackEndSeconds
          : existing.backing_track_end_seconds ?? null
        : null;
      if (
        nextBackingStart != null &&
        nextBackingEnd != null &&
        nextBackingEnd <= nextBackingStart
      ) {
        return reply
          .code(400)
          .send({ error: "Backing track end must be greater than start" });
      }
      db.prepare(
        `UPDATE setlist_items SET title = ?, content = ?, content_source = ?, text_format = ?,
         text_align = ?, image_fit = ?, rotation = ?, background_id = ?, stinger_id = ?,
         stinger_overrides_json = ?, key_override = ?, transpose = ?, max_lines = ?,
         max_lines_override = ?, page_splits_json = ?, verse_order = ?, song_version_id = ?,
         external_links_override_json = ?, backing_track_path = ?,
         backing_track_enabled = ?, backing_track_video_mode = ?,
         backing_track_start_seconds = ?, backing_track_end_seconds = ?,
         backing_track_override = ?,
         bible_reference_json = ?, cached_pages_json = ?, notes = ? WHERE id = ?`,
      ).run(
        nextTitle,
        nextContent,
        nextContentSource,
        nextFormat,
        existing.kind === "text" || existing.kind === "bible"
          ? data.textAlign ?? existing.text_align ?? "left"
          : null,
        data.imageFit ?? existing.image_fit ?? "scale",
        data.rotation ?? existing.rotation ?? 0,
        data.backgroundId !== undefined ? data.backgroundId : existing.background_id,
        data.stingerId !== undefined ? data.stingerId : existing.stinger_id,
        data.stingerPageOverrides !== undefined
          ? JSON.stringify(data.stingerPageOverrides)
          : existing.stinger_overrides_json,
        data.keyOverride !== undefined ? data.keyOverride : existing.key_override,
        data.transpose ?? existing.transpose,
        nextMaxLinesOverride ?? 4,
        nextMaxLinesOverride,
        data.pageSplits !== undefined
          ? Object.keys(data.pageSplits).length
            ? JSON.stringify(data.pageSplits)
            : null
          : existing.page_splits_json,
        data.verseOrder !== undefined ? data.verseOrder : existing.verse_order,
        nextSongVersionId,
        data.externalLinksOverride !== undefined
          ? serializeSongExternalLinkOverride(data.externalLinksOverride)
          : existing.external_links_override_json ?? null,
        nextBackingPath,
        nextBackingEnabled ? 1 : 0,
        nextBackingMode,
        nextBackingStart,
        nextBackingEnd,
        nextBackingOverride ? 1 : 0,
        nextBibleReferenceJson,
        nextCachedPagesJson,
        data.notes !== undefined ? data.notes : existing.notes,
        itemId,
      );
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.post(
    "/api/setlists/:id/items/:itemId/save-to-inventory",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const parsed = setlistItemPatchSchema.safeParse(request.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: "Invalid item", issues: parsed.error.issues });
      const existing = db
        .prepare("SELECT * FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .get(itemId, id) as ItemRow | undefined;
      if (!existing) return reply.code(404).send({ error: "Item not found" });
      if (existing.kind !== "song" || !existing.song_id) {
        return reply.code(400).send({ error: "Only song items can be saved to the song library" });
      }
      const song = db
        .prepare("SELECT id, title, key, lyrics, verse_order FROM songs WHERE id = ?")
        .get(existing.song_id) as SongRow | undefined;
      if (!song) return reply.code(404).send({ error: "Song not found" });

      const data = parsed.data;
      const title = (data.title !== undefined ? data.title.trim() : existing.title) || song.title;
      const content = data.content !== undefined ? data.content : existing.content;
      const key = data.keyOverride !== undefined ? data.keyOverride : existing.key_override;
      const transpose = data.transpose ?? existing.transpose;
      const maxLinesOverride =
        data.maxLinesOverride !== undefined
          ? data.maxLinesOverride
          : data.maxLines !== undefined
            ? data.maxLines
            : (existing.max_lines_override ?? null);
      const verseOrder = data.verseOrder !== undefined ? data.verseOrder : existing.verse_order;
      const notes = data.notes !== undefined ? data.notes : existing.notes;
      const now = new Date().toISOString();

      const apply = db.transaction(() => {
        db.prepare(
          `UPDATE songs SET title = ?, key = ?, lyrics = ?, verse_order = ?, updated_at = ? WHERE id = ?`,
        ).run(
          title,
          key !== undefined ? key : song.key,
          content !== undefined && content !== null ? content : song.lyrics,
          verseOrder !== undefined ? verseOrder : song.verse_order,
          now,
          song.id,
        );
        // The item now follows the library version again; transpose, notes and
        // screen/page settings remain specific to this set list.
        const headVersion = ensureSongVersion(song.id, request.user!.username);
        db.prepare(
          `UPDATE setlist_items SET title = ?, content = NULL, key_override = NULL,
             transpose = ?, max_lines = ?, max_lines_override = ?, verse_order = NULL,
             song_version_id = ?, notes = ? WHERE id = ?`,
        ).run(
          title,
          transpose,
          maxLinesOverride ?? 4,
          maxLinesOverride,
          headVersion?.id ?? null,
          notes,
          itemId,
        );
        db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(now, id);
      });
      apply();

      await saveSongToGit(song.id).catch((error) =>
        request.log.warn({ err: error }, "git song save failed"),
      );
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.delete(
    "/api/setlists/:id/items/:itemId",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const { id, itemId } = request.params as { id: string; itemId: string };
      const result = db
        .prepare("DELETE FROM setlist_items WHERE id = ? AND setlist_id = ?")
        .run(itemId, id);
      if (!result.changes) return reply.code(404).send({ error: "Item not found" });
      db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.post(
    "/api/setlists/:id/reorder",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const parsed = reorderSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid order" });
      const current = db.prepare("SELECT id FROM setlist_items WHERE setlist_id = ?").all(id) as Array<{ id: string }>;
      const currentIds = new Set(current.map((row) => row.id));
      if (parsed.data.ids.length !== currentIds.size || parsed.data.ids.some((itemId) => !currentIds.has(itemId))) {
        return reply.code(400).send({ error: "Reorder must include every item exactly once" });
      }
      const updateOrder = db.transaction((ids: string[]) => {
        const stmt = db.prepare("UPDATE setlist_items SET position = ? WHERE id = ? AND setlist_id = ?");
        ids.forEach((itemId, index) => stmt.run(index, itemId, id));
        db.prepare("UPDATE setlists SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      });
      updateOrder(parsed.data.ids);
      await persistGit(id, request);
      return { setlist: detail(id) };
    },
  );

  app.get("/api/setlists/:id/revisions", { preHandler: requireAuth }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    if (!db.prepare("SELECT id FROM setlists WHERE id = ?").get(id)) {
      return reply.code(404).send({ error: "Set list not found" });
    }
    return { revisions: live.listRevisions(id) };
  });

  app.get(
    "/api/setlists/:id/revisions/:revisionId",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { id, revisionId } = request.params as {
        id: string;
        revisionId: string;
      };
      const result = setlistRevisionDetail(id, revisionId);
      if (!result) return reply.code(404).send({ error: "Revision not found" });
      return result;
    },
  );

  app.post(
    "/api/setlists/:id/revisions/:revisionId/revert",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const { id, revisionId } = request.params as {
        id: string;
        revisionId: string;
      };
      const report = revertSetlistToRevision(id, revisionId);
      if (!report) return reply.code(404).send({ error: "Revision not found" });
      await persistGit(id, request);
      return { setlist: detail(id), report };
    },
  );

  app.post(
    "/api/setlists/:id/publish",
    { preHandler: [requireAuth, requirePermission("setlists")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      try {
        const revision = live.publish(id, request.user?.id ?? null);
        return reply.code(201).send({ revision });
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
    },
  );
}
