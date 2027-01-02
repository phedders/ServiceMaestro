import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import {
  archiveBulkSchema,
  chordProPreviewSchema,
  fixLowercaseChords,
  simplifySongPageIds,
  songBulkDeleteSchema,
  songDifferentSchema,
  songAlternativeSchema,
  songFullscreenPreviewSchema,
  songApprovalSchema,
  songInputSchema,
  songPageIdFixApplySchema,
  songPageNameCandidates,
  songPrioritySchema,
  songVerseOrderInputSchema,
  songVerseOrderPatchSchema,
  type Song,
  type SongLowercaseChordFixPreview,
  type SongLowercaseChordFixScan,
  type SongPageIdFixPreview,
  type SongPageIdFixScan,
  type SongVerseOrder,
} from "@sm/shared";
import { db } from "../db.js";
import { live } from "../live.js";
import { requireAuth, requirePermission } from "../auth.js";
import { hasSongApprovalPermission } from "../users.js";
import { saveSongToGit, deleteSongFromGit, deleteSongsFromGit } from "../git-store.js";
import { addDefaultVerseTags } from "../lyrics.js";
import { parseChordPro } from "../importers/index.js";
import { getAppSettings } from "../settings.js";
import { parsePageOverrides } from "../page-overrides.js";
import {
  parseSongExternalLinks,
  searchExternalLinks,
  serializeSongExternalLinks,
} from "../external-links.js";
import { findDuplicateGroups, findSongAlternatives } from "../song-matching.js";
import {
  findAlternativeGroups,
  listAlternativeIds,
  listAlternativePairs,
  markSongsAlternative,
  removeAlternativePair,
  unmarkSongsAlternative,
} from "../song-alternatives.js";
import { createSongPreview } from "../song-preview.js";
import { songHistory } from "../reports.js";
import {
  ensureSongVersion,
  getSongVersion,
  listSongVersions,
  parseSongVersions,
  restoreSongVersion,
  summarizeSongVersion,
} from "../song-versions.js";

interface SongRow {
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
  priority: number;
  different_from_ids: string | null;
  source: string;
  source_ref: string | null;
  source_format: string | null;
  source_path: string | null;
  songselect_info: string | null;
  external_links_json?: string | null;
  backing_track_path?: string | null;
  backing_track_enabled?: number | null;
  backing_track_video_mode?: string | null;
  backing_track_start_seconds?: number | null;
  backing_track_end_seconds?: number | null;
  approved_by: string | null;
  approved_at: string | null;
  page_overrides_json?: string | null;
  versions_json?: string | null;
  head_version_id?: string | null;
  created_at: string;
  updated_at: string;
}

interface VerseOrderRow {
  id: string;
  song_id: string;
  name: string;
  order_text: string;
  created_at: string;
  updated_at: string;
}

function mapVerseOrder(row: VerseOrderRow): SongVerseOrder {
  return {
    id: row.id,
    songId: row.song_id,
    name: row.name,
    order: row.order_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function verseOrders(songId: string): SongVerseOrder[] {
  const rows = db
    .prepare(
      "SELECT * FROM song_verse_orders WHERE song_id = ? ORDER BY name COLLATE NOCASE ASC",
    )
    .all(songId) as VerseOrderRow[];
  return rows.map(mapVerseOrder);
}

function parseDifferentIds(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string" && Boolean(id))
      : [];
  } catch {
    return [];
  }
}

function songVersionState(songId: string): {
  headVersionId: string | null;
  versions: ReturnType<typeof summarizeSongVersion>[];
} {
  const row = db
    .prepare("SELECT versions_json, head_version_id FROM songs WHERE id = ?")
    .get(songId) as { versions_json: string | null; head_version_id: string | null } | undefined;
  const versions = parseSongVersions(row?.versions_json).map(summarizeSongVersion);
  return {
    headVersionId: row?.head_version_id ?? versions.at(-1)?.id ?? null,
    versions,
  };
}

function mapSong(
  row: SongRow,
  options: {
    light?: boolean;
    verseOrders?: SongVerseOrder[];
  } = {},
): Song {
  let headVersionId: string | null;
  let versions: ReturnType<typeof summarizeSongVersion>[];
  if (options.light) {
    // List views only need the library metadata; avoid reading and parsing
    // every historical song version for every row in large libraries.
    headVersionId = row.head_version_id ?? null;
    versions = [];
  } else {
    ensureSongVersion(row.id);
    const state = songVersionState(row.id);
    headVersionId = state.headVersionId;
    versions = state.versions;
  }
  return {
    id: row.id,
    title: row.title,
    alternateTitles: row.alternate_titles,
    author: row.author,
    copyright: row.copyright,
    ccli: row.ccli,
    key: row.key,
    lyrics: row.lyrics,
    verseOrder: row.verse_order,
    lyricsMarkdown: Boolean(row.lyrics_markdown),
    verseOrders: options.verseOrders ?? verseOrders(row.id),
    priority: row.priority ?? 0,
    differentFromIds: parseDifferentIds(row.different_from_ids),
    source: row.source ?? "manual",
    sourceRef: row.source_ref ?? null,
    sourceFormat: row.source_format,
    sourcePath: row.source_path,
    songSelectInfo: row.songselect_info,
    externalLinks: parseSongExternalLinks(row.external_links_json),
    backingTrackPath: row.backing_track_path ?? null,
    backingTrackEnabled: Boolean(row.backing_track_enabled),
    backingTrackVideoMode:
      row.backing_track_video_mode === "fullscreen" ? "fullscreen" : "boxed",
    backingTrackStartSeconds:
      typeof row.backing_track_start_seconds === "number"
        ? row.backing_track_start_seconds
        : null,
    backingTrackEndSeconds:
      typeof row.backing_track_end_seconds === "number"
        ? row.backing_track_end_seconds
        : null,
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ?? null,
    pageOverrides: parsePageOverrides(row.page_overrides_json),
    headVersionId,
    versions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function verseOrdersBySongIds(ids: string[]): Map<string, SongVerseOrder[]> {
  const grouped = new Map<string, SongVerseOrder[]>();
  if (!ids.length) return grouped;
  const rows = db
    .prepare(
      `SELECT * FROM song_verse_orders
       WHERE song_id IN (${ids.map(() => "?").join(",")})
       ORDER BY name COLLATE NOCASE ASC`,
    )
    .all(...ids) as VerseOrderRow[];
  for (const row of rows) {
    const entry = mapVerseOrder(row);
    const list = grouped.get(entry.songId);
    if (list) list.push(entry);
    else grouped.set(entry.songId, [entry]);
  }
  return grouped;
}

function pageIdFixScan(songIds?: string[]): SongPageIdFixScan {
  const shortcuts = getAppSettings().pageIdShortcuts;
  const rows = (songIds?.length
    ? db
        .prepare(
          `SELECT id, title, lyrics, verse_order FROM songs
           WHERE archived_at IS NULL AND id IN (${songIds.map(() => "?").join(",")})`,
        )
        .all(...songIds)
    : db
        .prepare("SELECT id, title, lyrics, verse_order FROM songs WHERE archived_at IS NULL")
        .all()) as Array<{
    id: string;
    title: string;
    lyrics: string;
    verse_order: string | null;
  }>;
  const songs: SongPageIdFixPreview[] = [];
  let totalLabels = 0;
  for (const row of rows) {
    const simplified = simplifySongPageIds(row.lyrics, row.verse_order, shortcuts);
    const verseOrderChanged = (simplified.verseOrder ?? null) !== (row.verse_order ?? null);
    if (!simplified.changes.length && !verseOrderChanged) continue;
    songs.push({
      songId: row.id,
      title: row.title,
      changes: simplified.changes,
      lyricsChanged: simplified.lyrics !== row.lyrics,
      verseOrderChanged,
    });
    totalLabels += simplified.changes.length;
  }
  songs.sort((a, b) => a.title.localeCompare(b.title));
  return { songs, totalSongs: songs.length, totalLabels };
}

function lowercaseChordFixScan(songIds?: string[]): SongLowercaseChordFixScan {
  const rows = (songIds?.length
    ? db
        .prepare(
          `SELECT id, title, lyrics FROM songs
           WHERE archived_at IS NULL AND id IN (${songIds.map(() => "?").join(",")})`,
        )
        .all(...songIds)
    : db
        .prepare("SELECT id, title, lyrics FROM songs WHERE archived_at IS NULL")
        .all()) as Array<{ id: string; title: string; lyrics: string }>;
  const songs: SongLowercaseChordFixPreview[] = [];
  let totalChords = 0;
  for (const row of rows) {
    const fixed = fixLowercaseChords(row.lyrics);
    if (!fixed.changes.length) continue;
    songs.push({
      songId: row.id,
      title: row.title,
      changes: fixed.changes,
      lyricsChanged: fixed.lyrics !== row.lyrics,
    });
    totalChords += fixed.changes.reduce((total, change) => total + change.count, 0);
  }
  songs.sort((a, b) => a.title.localeCompare(b.title));
  return { songs, totalSongs: songs.length, totalChords };
}

export async function songRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/songs", { preHandler: requireAuth }, async (request) => {
    const params = request.query as {
      q?: string;
      limit?: string;
      offset?: string;
      summary?: string;
    };
    const query = params.q?.trim();
    const summary = params.summary === "1" || params.summary === "true";
    const requestedLimit = Number(params.limit);
    const requestedOffset = Number(params.offset);
    // No limit parameter means "show the whole library". Callers that need
    // paging (for example the musicians list) still pass an explicit limit.
    const limit =
      Number.isInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(2000, requestedLimit)
        : -1;
    const offset =
      Number.isInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
    const rows = query
      ? (db
          .prepare(
            `SELECT * FROM songs
             WHERE archived_at IS NULL
               AND (title LIKE ? OR alternate_titles LIKE ? OR author LIKE ? OR lyrics LIKE ?)
             ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
          )
          .all(
            `%${query}%`,
            `%${query}%`,
            `%${query}%`,
            `%${query}%`,
            limit,
            offset,
          ) as SongRow[])
      : (db
          .prepare(
            `SELECT * FROM songs WHERE archived_at IS NULL
             ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?`,
          )
          .all(limit, offset) as SongRow[]);
    const groupedVerseOrders = verseOrdersBySongIds(rows.map((row) => row.id));
    return {
      songs: rows.map((row) =>
        mapSong(row, {
          light: summary,
          verseOrders: groupedVerseOrders.get(row.id) ?? [],
        }),
      ),
    };
  });

  app.get("/api/songs/:id/alternatives", { preHandler: requireAuth }, async (request, reply) => {
    const id = (request.params as { id: string }).id;
    const current = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow | undefined;
    if (!current) return reply.code(404).send({ error: "Song not found" });
    const query = (request.query as { q?: string }).q?.trim() || null;
    const songs = db
      .prepare("SELECT * FROM songs WHERE archived_at IS NULL")
      .all() as SongRow[];
    const settings = getAppSettings();
    return {
      alternatives: findSongAlternatives(
        current,
        songs,
        query,
        12,
        listAlternativeIds(id),
        {
          value: settings.songTitleFilter,
          mode: settings.songTitleFilterMode,
        },
      ),
    };
  });

  app.get(
    "/api/songs/external-links/search",
    { preHandler: requireAuth },
    async (request, reply) => {
      const params = request.query as { provider?: string; q?: string };
      const provider = params.provider?.trim().toLowerCase();
      const query = params.q?.trim() ?? "";
      if (provider !== "youtube" && provider !== "spotify") {
        return reply.code(400).send({ error: "Choose YouTube or Spotify to search" });
      }
      if (!query) return reply.code(400).send({ error: "Enter a search query" });
      if (query.length > 200) return reply.code(400).send({ error: "Search query is too long" });
      try {
        const suggestions = await searchExternalLinks(provider, query);
        return { suggestions };
      } catch (error) {
        return reply.code(502).send({
          error:
            error instanceof Error
              ? error.message
              : `Could not search ${provider === "youtube" ? "YouTube" : "Spotify"}`,
        });
      }
    },
  );

  app.get("/api/songs/page-names", { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare("SELECT lyrics FROM songs WHERE archived_at IS NULL")
      .all() as Array<{ lyrics: string }>;
    const names = new Map<string, string>();
    for (const row of rows) {
      for (const name of songPageNameCandidates(row.lyrics)) {
        if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
      }
    }
    return {
      names: [...names.values()].sort((a, b) => a.localeCompare(b)),
    };
  });

  app.post(
    "/api/songs/chordpro-preview",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = chordProPreviewSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid ChordPro file", issues: parsed.error.issues });
      }
      const song = parseChordPro(parsed.data.filename, parsed.data.content);
      return {
        preview: {
          filename: parsed.data.filename,
          title: song.title,
          alternateTitles: song.alternateTitles,
          author: song.author,
          copyright: song.copyright,
          ccli: song.ccli,
          key: song.key,
          lyrics: song.lyrics,
          songSelectInfo: song.songSelectInfo,
          warnings: song.warnings,
        },
      };
    },
  );

  app.post(
    "/api/songs/preview-fullscreen",
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = songFullscreenPreviewSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid preview", issues: parsed.error.issues });
      }
      try {
        return createSongPreview(parsed.data);
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : "Could not build the preview",
        });
      }
    },
  );

  app.get("/api/songs/duplicates", { preHandler: requireAuth }, async () => {
    const rows = db
      .prepare("SELECT * FROM songs WHERE archived_at IS NULL")
      .all() as SongRow[];
    const settings = getAppSettings();
    return {
      groups: findDuplicateGroups(rows, listAlternativePairs(), {
        value: settings.songTitleFilter,
        mode: settings.songTitleFilterMode,
      }),
    };
  });

  app.patch(
    "/api/songs/:id/priority",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songPrioritySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid priority", issues: parsed.error.issues });
      }
      const id = (request.params as { id: string }).id;
      const result = db
        .prepare("UPDATE songs SET priority = ?, updated_at = ? WHERE id = ?")
        .run(parsed.data.priority, new Date().toISOString(), id);
      if (!result.changes) return reply.code(404).send({ error: "Song not found" });
      await saveSongToGit(id).catch((error) =>
        request.log.warn({ err: error }, "git song priority save failed"),
      );
      const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow;
      return { song: mapSong(row) };
    },
  );

  app.post(
    "/api/songs/different",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songDifferentSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid song pair", issues: parsed.error.issues });
      }
      const [firstId, secondId] = parsed.data.songIds;
      if (firstId === secondId) {
        return reply.code(400).send({ error: "Choose two different songs" });
      }
      const first = db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as
        | SongRow
        | undefined;
      const second = db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as
        | SongRow
        | undefined;
      if (!first || !second) return reply.code(404).send({ error: "Song not found" });
      const firstDifferent = new Set(parseDifferentIds(first.different_from_ids));
      const secondDifferent = new Set(parseDifferentIds(second.different_from_ids));
      firstDifferent.add(secondId);
      secondDifferent.add(firstId);
      const now = new Date().toISOString();
      const update = db.prepare(
        "UPDATE songs SET different_from_ids = ?, updated_at = ? WHERE id = ?",
      );
      db.transaction(() => {
        removeAlternativePair(firstId, secondId);
        update.run(JSON.stringify([...firstDifferent]), now, firstId);
        update.run(JSON.stringify([...secondDifferent]), now, secondId);
      })();
      await Promise.all([
        saveSongToGit(firstId).catch((error) =>
          request.log.warn({ err: error }, "git song difference save failed"),
        ),
        saveSongToGit(secondId).catch((error) =>
          request.log.warn({ err: error }, "git song difference save failed"),
        ),
      ]);
      return {
        songs: [
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as SongRow),
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as SongRow),
        ],
      };
    },
  );

  app.get(
    "/api/songs/alternative-groups",
    { preHandler: requireAuth },
    async () => ({ groups: findAlternativeGroups() }),
  );

  app.post(
    "/api/songs/alternative",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songAlternativeSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "Invalid song pair", issues: parsed.error.issues });
      }
      const [firstId, secondId] = parsed.data.songIds;
      if (firstId === secondId) {
        return reply.code(400).send({ error: "Choose two different songs" });
      }
      const first = db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as
        | SongRow
        | undefined;
      const second = db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as
        | SongRow
        | undefined;
      if (!first || !second) return reply.code(404).send({ error: "Song not found" });
      markSongsAlternative(firstId, secondId);
      await Promise.all([
        saveSongToGit(firstId).catch((error) =>
          request.log.warn({ err: error }, "git song alternative save failed"),
        ),
        saveSongToGit(secondId).catch((error) =>
          request.log.warn({ err: error }, "git song alternative save failed"),
        ),
      ]);
      return {
        songs: [
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as SongRow),
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as SongRow),
        ],
      };
    },
  );

  app.post(
    "/api/songs/alternative/remove",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songAlternativeSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: "Invalid song pair", issues: parsed.error.issues });
      }
      const [firstId, secondId] = parsed.data.songIds;
      if (firstId === secondId) {
        return reply.code(400).send({ error: "Choose two different songs" });
      }
      const first = db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as
        | SongRow
        | undefined;
      const second = db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as
        | SongRow
        | undefined;
      if (!first || !second) return reply.code(404).send({ error: "Song not found" });
      unmarkSongsAlternative(firstId, secondId);
      await Promise.all([
        saveSongToGit(firstId).catch((error) =>
          request.log.warn({ err: error }, "git song alternative save failed"),
        ),
        saveSongToGit(secondId).catch((error) =>
          request.log.warn({ err: error }, "git song alternative save failed"),
        ),
      ]);
      return {
        songs: [
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(firstId) as SongRow),
          mapSong(db.prepare("SELECT * FROM songs WHERE id = ?").get(secondId) as SongRow),
        ],
      };
    },
  );

  app.get(
    "/api/songs/page-id-fixes",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async () => pageIdFixScan(),
  );

  app.post(
    "/api/songs/page-id-fixes/apply",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songPageIdFixApplySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid fix request", issues: parsed.error.issues });
      }
      const preview = pageIdFixScan(parsed.data.songIds);
      const ids = new Set(preview.songs.map((song) => song.songId));
      const rows = (ids.size
        ? db
            .prepare(
              `SELECT id, lyrics, verse_order FROM songs
               WHERE id IN (${[...ids].map(() => "?").join(",")})`,
            )
            .all(...ids)
        : []) as Array<{ id: string; lyrics: string; verse_order: string | null }>;
      const shortcuts = getAppSettings().pageIdShortcuts;
      const now = new Date().toISOString();
      const update = db.prepare(
        "UPDATE songs SET lyrics = ?, verse_order = ?, updated_at = ? WHERE id = ?",
      );
      const updatedIds: string[] = [];
      const transaction = db.transaction(() => {
        for (const row of rows) {
          const simplified = simplifySongPageIds(row.lyrics, row.verse_order, shortcuts);
          if (
            simplified.lyrics === row.lyrics &&
            (simplified.verseOrder ?? null) === (row.verse_order ?? null)
          ) {
            continue;
          }
          update.run(simplified.lyrics, simplified.verseOrder, now, row.id);
          updatedIds.push(row.id);
        }
      });
      transaction();
      for (const id of updatedIds) {
        live.notifySongChanged(id);
        await saveSongToGit(id).catch((error) =>
          request.log.warn({ err: error }, "git page id fix save failed"),
        );
      }
      return { ok: true, updated: updatedIds.length, ids: updatedIds };
    },
  );

  app.get(
    "/api/songs/lowercase-chord-fixes",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async () => lowercaseChordFixScan(),
  );

  app.post(
    "/api/songs/lowercase-chord-fixes/apply",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songPageIdFixApplySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid fix request", issues: parsed.error.issues });
      }
      const preview = lowercaseChordFixScan(parsed.data.songIds);
      const ids = new Set(preview.songs.map((song) => song.songId));
      const rows = (ids.size
        ? db
            .prepare(
              `SELECT id, lyrics FROM songs WHERE id IN (${[...ids].map(() => "?").join(",")})`,
            )
            .all(...ids)
        : []) as Array<{ id: string; lyrics: string }>;
      const now = new Date().toISOString();
      const update = db.prepare("UPDATE songs SET lyrics = ?, updated_at = ? WHERE id = ?");
      const updatedIds: string[] = [];
      const transaction = db.transaction(() => {
        for (const row of rows) {
          const fixed = fixLowercaseChords(row.lyrics);
          if (fixed.lyrics === row.lyrics) continue;
          update.run(fixed.lyrics, now, row.id);
          updatedIds.push(row.id);
        }
      });
      transaction();
      for (const id of updatedIds) {
        live.notifySongChanged(id);
        await saveSongToGit(id).catch((error) =>
          request.log.warn({ err: error }, "git lowercase chord fix save failed"),
        );
      }
      return { ok: true, updated: updatedIds.length, ids: updatedIds };
    },
  );

  app.get("/api/songs/:id", { preHandler: requireAuth }, async (request, reply) => {
    const row = db.prepare("SELECT * FROM songs WHERE id = ?").get((request.params as { id: string }).id) as
      | SongRow
      | undefined;
    if (!row) return reply.code(404).send({ error: "Song not found" });
    return { song: mapSong(row) };
  });

  app.get(
    "/api/songs/:id/versions",
    { preHandler: requireAuth },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      if (!db.prepare("SELECT id FROM songs WHERE id = ?").get(id)) {
        return reply.code(404).send({ error: "Song not found" });
      }
      ensureSongVersion(id);
      return { versions: listSongVersions(id) };
    },
  );

  app.post(
    "/api/songs/:id/versions/:versionId/restore",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const { id, versionId } = request.params as { id: string; versionId: string };
      if (!db.prepare("SELECT id FROM songs WHERE id = ?").get(id)) {
        return reply.code(404).send({ error: "Song not found" });
      }
      if (!getSongVersion(id, versionId)) {
        return reply.code(404).send({ error: "Song version not found" });
      }
      const restored = restoreSongVersion(id, versionId, request.user!.username);
      if (!restored) return reply.code(404).send({ error: "Song version not found" });
      const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow;
      live.notifySongChanged(id);
      await saveSongToGit(id).catch((error) =>
        request.log.warn({ err: error }, "git save failed"),
      );
      return { song: mapSong(row), version: restored };
    },
  );

  app.get(
    "/api/songs/:id/history",
    { preHandler: requireAuth },
    async (request, reply) => {
      const history = songHistory((request.params as { id: string }).id);
      if (!history) return reply.code(404).send({ error: "Song not found" });
      return { history };
    },
  );

  app.post(
    "/api/songs",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songInputSchema.safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid song", issues: parsed.error.issues });
      const id = randomUUID();
      const now = new Date().toISOString();
      const approved = parsed.data.approved === true;
      if (approved && !hasSongApprovalPermission(request.user!)) {
        return reply.code(403).send({ error: "No song approval permission" });
      }
      const backingStart = parsed.data.backingTrackStartSeconds ?? null;
      const backingEnd = parsed.data.backingTrackEndSeconds ?? null;
      if (backingStart != null && backingEnd != null && backingEnd <= backingStart) {
        return reply
          .code(400)
          .send({ error: "Backing track end must be greater than start" });
      }
      db.prepare(
        `INSERT INTO songs
           (id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order,
            lyrics_markdown, songselect_info, external_links_json,
            backing_track_path, backing_track_enabled, backing_track_video_mode,
            backing_track_start_seconds, backing_track_end_seconds,
            approved_by, approved_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        parsed.data.title,
        parsed.data.alternateTitles ?? null,
        parsed.data.author ?? null,
        parsed.data.copyright ?? null,
        parsed.data.ccli ?? null,
        parsed.data.key ?? null,
        addDefaultVerseTags(parsed.data.lyrics),
        parsed.data.verseOrder ?? null,
        parsed.data.lyricsMarkdown ? 1 : 0,
        parsed.data.songSelectInfo ?? null,
        serializeSongExternalLinks(parsed.data.externalLinks),
        parsed.data.backingTrackPath?.trim() || null,
        parsed.data.backingTrackEnabled ? 1 : 0,
        parsed.data.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed",
        backingStart,
        backingEnd,
        approved ? request.user!.username : null,
        approved ? now : null,
        now,
        now,
      );
      ensureSongVersion(id, request.user!.username);
      const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow;
      await saveSongToGit(id).catch((error) => request.log.warn({ err: error }, "git save failed"));
      return reply.code(201).send({ song: mapSong(row) });
    },
  );

  app.patch(
    "/api/songs/:id",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songInputSchema.partial().safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid song", issues: parsed.error.issues });
      const id = (request.params as { id: string }).id;
      const existing = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow | undefined;
      if (!existing) return reply.code(404).send({ error: "Song not found" });
      const data = parsed.data;
      if (data.approved !== undefined && !hasSongApprovalPermission(request.user!)) {
        return reply.code(403).send({ error: "No song approval permission" });
      }
      const now = new Date().toISOString();
      const approvedBy =
        data.approved === undefined
          ? existing.approved_by
          : data.approved
            ? request.user!.username
            : null;
      const approvedAt =
        data.approved === undefined
          ? existing.approved_at
          : data.approved
            ? now
            : null;
      const nextBackingStart =
        data.backingTrackStartSeconds !== undefined
          ? data.backingTrackStartSeconds
          : existing.backing_track_start_seconds ?? null;
      const nextBackingEnd =
        data.backingTrackEndSeconds !== undefined
          ? data.backingTrackEndSeconds
          : existing.backing_track_end_seconds ?? null;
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
        `UPDATE songs SET title = ?, alternate_titles = ?, author = ?, copyright = ?, ccli = ?, key = ?, lyrics = ?, verse_order = ?,
           lyrics_markdown = ?, songselect_info = ?, external_links_json = ?,
           backing_track_path = ?, backing_track_enabled = ?, backing_track_video_mode = ?,
           backing_track_start_seconds = ?, backing_track_end_seconds = ?,
           approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`,
      ).run(
        data.title ?? existing.title,
        data.alternateTitles !== undefined ? data.alternateTitles : existing.alternate_titles,
        data.author !== undefined ? data.author : existing.author,
        data.copyright !== undefined ? data.copyright : existing.copyright,
        data.ccli !== undefined ? data.ccli : existing.ccli,
        data.key !== undefined ? data.key : existing.key,
        data.lyrics !== undefined ? addDefaultVerseTags(data.lyrics) : existing.lyrics,
        data.verseOrder !== undefined ? data.verseOrder : existing.verse_order,
        data.lyricsMarkdown !== undefined ? (data.lyricsMarkdown ? 1 : 0) : existing.lyrics_markdown,
        data.songSelectInfo !== undefined ? data.songSelectInfo : existing.songselect_info,
        data.externalLinks !== undefined
          ? serializeSongExternalLinks(data.externalLinks)
          : existing.external_links_json ?? null,
        data.backingTrackPath !== undefined
          ? data.backingTrackPath?.trim() || null
          : existing.backing_track_path ?? null,
        data.backingTrackEnabled !== undefined
          ? data.backingTrackEnabled
            ? 1
            : 0
          : existing.backing_track_enabled ?? 0,
        data.backingTrackVideoMode !== undefined
          ? data.backingTrackVideoMode === "fullscreen"
            ? "fullscreen"
            : "boxed"
          : existing.backing_track_video_mode === "fullscreen"
            ? "fullscreen"
            : "boxed",
        nextBackingStart,
        nextBackingEnd,
        approvedBy,
        approvedAt,
        now,
        id,
      );
      ensureSongVersion(id, request.user!.username);
      const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow;
      live.notifySongChanged(id);
      await saveSongToGit(id).catch((error) => request.log.warn({ err: error }, "git save failed"));
      return { song: mapSong(row) };
    },
  );

  app.patch(
    "/api/songs/:id/approval",
    { preHandler: requireAuth },
    async (request, reply) => {
      if (!hasSongApprovalPermission(request.user!)) {
        return reply.code(403).send({ error: "No song approval permission" });
      }
      const parsed = songApprovalSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid approval", issues: parsed.error.issues });
      }
      const id = (request.params as { id: string }).id;
      if (!db.prepare("SELECT id FROM songs WHERE id = ?").get(id)) {
        return reply.code(404).send({ error: "Song not found" });
      }
      const now = new Date().toISOString();
      db.prepare(
        "UPDATE songs SET approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?",
      ).run(
        parsed.data.approved ? request.user!.username : null,
        parsed.data.approved ? now : null,
        now,
        id,
      );
      const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as SongRow;
      await saveSongToGit(id).catch((error) => request.log.warn({ err: error }, "git approval save failed"));
      return { song: mapSong(row) };
    },
  );

  app.post(
    "/api/songs/:id/verse-orders",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const songId = (request.params as { id: string }).id;
      if (!db.prepare("SELECT id FROM songs WHERE id = ?").get(songId)) {
        return reply.code(404).send({ error: "Song not found" });
      }
      const parsed = songVerseOrderInputSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid verse order", issues: parsed.error.issues });
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      try {
        db.prepare(
          `INSERT INTO song_verse_orders (id, song_id, name, order_text, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, songId, parsed.data.name, parsed.data.order, now, now);
      } catch {
        return reply.code(409).send({ error: "A verse order with that name already exists" });
      }
      await saveSongToGit(songId).catch((error) =>
        request.log.warn({ err: error }, "git save failed"),
      );
      const row = db.prepare("SELECT * FROM song_verse_orders WHERE id = ?").get(id) as VerseOrderRow;
      return reply.code(201).send({ verseOrder: mapVerseOrder(row) });
    },
  );

  app.patch(
    "/api/songs/:id/verse-orders/:verseOrderId",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const { id: songId, verseOrderId } = request.params as {
        id: string;
        verseOrderId: string;
      };
      const parsed = songVerseOrderPatchSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid verse order", issues: parsed.error.issues });
      }
      const existing = db
        .prepare("SELECT * FROM song_verse_orders WHERE id = ? AND song_id = ?")
        .get(verseOrderId, songId) as VerseOrderRow | undefined;
      if (!existing) return reply.code(404).send({ error: "Verse order not found" });
      try {
        db.prepare(
          "UPDATE song_verse_orders SET name = ?, order_text = ?, updated_at = ? WHERE id = ?",
        ).run(
          parsed.data.name ?? existing.name,
          parsed.data.order ?? existing.order_text,
          new Date().toISOString(),
          verseOrderId,
        );
      } catch {
        return reply.code(409).send({ error: "A verse order with that name already exists" });
      }
      await saveSongToGit(songId).catch((error) =>
        request.log.warn({ err: error }, "git save failed"),
      );
      const row = db
        .prepare("SELECT * FROM song_verse_orders WHERE id = ?")
        .get(verseOrderId) as VerseOrderRow;
      return { verseOrder: mapVerseOrder(row) };
    },
  );

  app.delete(
    "/api/songs/:id/verse-orders/:verseOrderId",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const { id: songId, verseOrderId } = request.params as {
        id: string;
        verseOrderId: string;
      };
      const result = db
        .prepare("DELETE FROM song_verse_orders WHERE id = ? AND song_id = ?")
        .run(verseOrderId, songId);
      if (!result.changes) return reply.code(404).send({ error: "Verse order not found" });
      await saveSongToGit(songId).catch((error) =>
        request.log.warn({ err: error }, "git save failed"),
      );
      return { ok: true };
    },
  );

  app.post(
    "/api/songs/:id/archive",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const now = new Date().toISOString();
      const result = db
        .prepare(
          "UPDATE songs SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL",
        )
        .run(now, now, id);
      if (!result.changes) {
        const exists = db.prepare("SELECT id FROM songs WHERE id = ?").get(id);
        if (!exists) return reply.code(404).send({ error: "Song not found" });
      }
      await saveSongToGit(id).catch((error) =>
        request.log.warn({ err: error }, "git song archive save failed"),
      );
      return { ok: true };
    },
  );

  app.post(
    "/api/songs/bulk-archive",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = archiveBulkSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid song selection", issues: parsed.error.issues });
      }
      const ids = [...new Set(parsed.data.ids)];
      const now = new Date().toISOString();
      const update = db.prepare(
        "UPDATE songs SET archived_at = ?, updated_at = ? WHERE id = ? AND archived_at IS NULL",
      );
      const archived: string[] = [];
      const archive = db.transaction(() => {
        for (const id of ids) {
          if (update.run(now, now, id).changes) archived.push(id);
        }
      });
      archive();
      for (const id of archived) {
        await saveSongToGit(id).catch((error) =>
          request.log.warn({ err: error }, "git bulk song archive save failed"),
        );
      }
      return { ok: true, archived: archived.length, ids: archived };
    },
  );

  app.post(
    "/api/songs/bulk-delete",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const parsed = songBulkDeleteSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid song selection", issues: parsed.error.issues });
      }
      const ids = [...new Set(parsed.data.ids)];
      const remove = db.prepare("DELETE FROM songs WHERE id = ?");
      const removeTx = db.transaction(() => {
        const removed: string[] = [];
        for (const id of ids) {
          if (remove.run(id).changes) removed.push(id);
        }
        return removed;
      });
      const removed = removeTx();
      for (const id of removed) live.notifySongChanged(id);
      await deleteSongsFromGit(removed).catch((error) =>
        request.log.warn({ err: error }, "git bulk song delete failed"),
      );
      return { ok: true, deleted: removed.length, ids: removed };
    },
  );

  app.delete(
    "/api/songs/:id",
    { preHandler: [requireAuth, requirePermission("songs")] },
    async (request, reply) => {
      const id = (request.params as { id: string }).id;
      const result = db.prepare("DELETE FROM songs WHERE id = ?").run(id);
      if (!result.changes) return reply.code(404).send({ error: "Song not found" });
      live.notifySongChanged(id);
      await deleteSongFromGit(id).catch((error) => request.log.warn({ err: error }, "git delete failed"));
      return { ok: true };
    },
  );
}
