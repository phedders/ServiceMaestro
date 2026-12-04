import { randomUUID } from "node:crypto";
import type { PageOverride, SongVersion, SongVersionSummary } from "@sm/shared";
import { db } from "./db.js";
import { parsePageOverrides } from "./page-overrides.js";

const MAX_UNPINNED_VERSIONS = 50;

interface VersionedSongRow {
  id: string;
  title: string;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verse_order: string | null;
  lyrics_markdown: number;
  page_overrides_json: string | null;
  versions_json: string | null;
  head_version_id: string | null;
}

interface StoredVersion {
  id: string;
  songId: string;
  versionNo: number;
  title: string;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  key: string | null;
  lyrics: string;
  verseOrder: string | null;
  lyricsMarkdown: boolean;
  pageOverrides?: Record<string, PageOverride>;
  pageOverridesSignature?: string | null;
  createdAt: string;
  createdBy: string | null;
}

function readRow(songId: string): VersionedSongRow | undefined {
  return db
    .prepare(
      `SELECT id, title, author, copyright, ccli, key, lyrics, verse_order,
              lyrics_markdown, page_overrides_json, versions_json, head_version_id
       FROM songs WHERE id = ?`,
    )
    .get(songId) as VersionedSongRow | undefined;
}

export function parseSongVersions(value: string | null | undefined): StoredVersion[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    const versions: StoredVersion[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const candidate = entry as Partial<StoredVersion>;
      if (
        typeof candidate.id !== "string" ||
        typeof candidate.songId !== "string" ||
        typeof candidate.versionNo !== "number" ||
        typeof candidate.title !== "string" ||
        typeof candidate.lyrics !== "string" ||
        typeof candidate.createdAt !== "string"
      ) {
        continue;
      }
      versions.push({
        id: candidate.id,
        songId: candidate.songId,
        versionNo: candidate.versionNo,
        title: candidate.title,
        author: candidate.author ?? null,
        copyright: candidate.copyright ?? null,
        ccli: candidate.ccli ?? null,
        key: candidate.key ?? null,
        lyrics: candidate.lyrics,
        verseOrder: candidate.verseOrder ?? null,
        lyricsMarkdown: Boolean(candidate.lyricsMarkdown),
        pageOverrides:
          candidate.pageOverrides && typeof candidate.pageOverrides === "object"
            ? candidate.pageOverrides
            : undefined,
        pageOverridesSignature:
          typeof candidate.pageOverridesSignature === "string"
            ? candidate.pageOverridesSignature
            : null,
        createdAt: candidate.createdAt,
        createdBy: candidate.createdBy ?? null,
      });
    }
    return versions.sort((a, b) => a.versionNo - b.versionNo);
  } catch {
    return [];
  }
}

export function summarizeSongVersion(version: StoredVersion): SongVersionSummary {
  return {
    id: version.id,
    songId: version.songId,
    versionNo: version.versionNo,
    title: version.title,
    createdAt: version.createdAt,
    createdBy: version.createdBy,
  };
}

function contentSignature(row: VersionedSongRow): string {
  return JSON.stringify([
    row.title,
    row.author ?? "",
    row.copyright ?? "",
    row.ccli ?? "",
    row.key ?? "",
    row.lyrics,
    row.verse_order ?? "",
    Boolean(row.lyrics_markdown),
  ]);
}

function versionSignature(version: StoredVersion): string {
  return JSON.stringify([
    version.title,
    version.author ?? "",
    version.copyright ?? "",
    version.ccli ?? "",
    version.key ?? "",
    version.lyrics,
    version.verseOrder ?? "",
    Boolean(version.lyricsMarkdown),
  ]);
}

function snapshot(row: VersionedSongRow, versionNo: number, createdBy: string | null): StoredVersion {
  return {
    id: randomUUID(),
    songId: row.id,
    versionNo,
    title: row.title,
    author: row.author,
    copyright: row.copyright,
    ccli: row.ccli,
    key: row.key,
    lyrics: row.lyrics,
    verseOrder: row.verse_order,
    lyricsMarkdown: Boolean(row.lyrics_markdown),
    pageOverrides: parsePageOverrides(row.page_overrides_json),
    pageOverridesSignature: row.page_overrides_json,
    createdAt: new Date().toISOString(),
    createdBy,
  };
}

function writeVersions(songId: string, versions: StoredVersion[], headVersionId: string): void {
  const pinned = new Set(
    (
      db
        .prepare(
          "SELECT DISTINCT song_version_id FROM setlist_items WHERE song_version_id IS NOT NULL",
        )
        .all() as Array<{ song_version_id: string }>
    ).map((row) => row.song_version_id),
  );
  const keep = new Set(
    [...versions]
      .sort((a, b) => a.versionNo - b.versionNo)
      .slice(-MAX_UNPINNED_VERSIONS)
      .map((version) => version.id),
  );
  for (const version of versions) {
    if (pinned.has(version.id)) keep.add(version.id);
  }
  keep.add(headVersionId);
  const retained = versions
    .filter((version) => keep.has(version.id))
    .sort((a, b) => a.versionNo - b.versionNo);
  db.prepare("UPDATE songs SET versions_json = ?, head_version_id = ? WHERE id = ?").run(
    JSON.stringify(retained),
    headVersionId,
    songId,
  );
}

/**
 * Ensure the current song content has an immutable version snapshot. This is
 * idempotent: if the head version already matches the song, nothing is written.
 * It also backfills a first version for songs that predate version history.
 */
export function ensureSongVersion(
  songId: string,
  createdBy: string | null = null,
): SongVersion | null {
  const row = readRow(songId);
  if (!row) return null;
  const versions = parseSongVersions(row.versions_json);
  const head =
    versions.find((version) => version.id === row.head_version_id) ??
    versions[versions.length - 1];
  if (head && versionSignature(head) === contentSignature(row)) {
    return {
      ...head,
      pageOverrides: head.pageOverrides ?? parsePageOverrides(row.page_overrides_json),
    };
  }
  const next = snapshot(row, (versions.at(-1)?.versionNo ?? 0) + 1, createdBy);
  versions.push(next);
  writeVersions(songId, versions, next.id);
  return next;
}

export function listSongVersions(songId: string): SongVersion[] {
  return parseSongVersions(readRow(songId)?.versions_json).map((version) => ({
    ...version,
    pageOverrides: version.pageOverrides,
  }));
}

export function getSongVersion(songId: string, versionId: string): SongVersion | null {
  return listSongVersions(songId).find((version) => version.id === versionId) ?? null;
}

export function songVersionExists(songId: string, versionId: string): boolean {
  return Boolean(getSongVersion(songId, versionId));
}

/**
 * Restore a previous version by appending it as the new head version. The old
 * version stays in history; nothing is overwritten.
 */
export function restoreSongVersion(
  songId: string,
  versionId: string,
  createdBy: string | null = null,
): SongVersion | null {
  const version = getSongVersion(songId, versionId);
  if (!version) return null;
  db.prepare(
    `UPDATE songs SET title = ?, author = ?, copyright = ?, ccli = ?, key = ?,
       lyrics = ?, verse_order = ?, lyrics_markdown = ?, page_overrides_json = ?,
       updated_at = ?
     WHERE id = ?`,
  ).run(
    version.title,
    version.author,
    version.copyright,
    version.ccli,
    version.key,
    version.lyrics,
    version.verseOrder,
    version.lyricsMarkdown ? 1 : 0,
    version.pageOverrides ? JSON.stringify(version.pageOverrides) : null,
    new Date().toISOString(),
    songId,
  );
  return ensureSongVersion(songId, createdBy);
}
