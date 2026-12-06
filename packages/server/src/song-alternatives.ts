import type { SongDuplicateGroup } from "@sm/shared";
import { db } from "./db.js";
import {
  duplicateCandidate,
  type MatchingSongRow,
} from "./song-matching.js";

interface AlternativeLinkRow {
  song_id: string;
  alternative_id: string;
}

export function listAlternativeIds(songId: string): string[] {
  return (
    db
      .prepare(
        "SELECT alternative_id FROM song_alternative_links WHERE song_id = ? ORDER BY created_at, alternative_id",
      )
      .all(songId) as Array<{ alternative_id: string }>
  ).map((row) => row.alternative_id);
}

export function listAlternativePairs(): Array<[string, string]> {
  return (
    db
      .prepare(
        "SELECT song_id, alternative_id FROM song_alternative_links ORDER BY created_at, song_id, alternative_id",
      )
      .all() as AlternativeLinkRow[]
  ).map((row) => [row.song_id, row.alternative_id]);
}

function parseIds(value: string | null | undefined): string[] {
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

function removeDifferentPair(firstId: string, secondId: string, now: string): void {
  const rows = db
    .prepare("SELECT id, different_from_ids FROM songs WHERE id IN (?, ?)")
    .all(firstId, secondId) as Array<{
    id: string;
    different_from_ids: string | null;
  }>;
  const update = db.prepare(
    "UPDATE songs SET different_from_ids = ?, updated_at = ? WHERE id = ?",
  );
  for (const row of rows) {
    const other = row.id === firstId ? secondId : firstId;
    const next = parseIds(row.different_from_ids).filter((id) => id !== other);
    update.run(JSON.stringify(next), now, row.id);
  }
}

function touchSongs(firstId: string, secondId: string, now: string): void {
  const update = db.prepare("UPDATE songs SET updated_at = ? WHERE id = ?");
  update.run(now, firstId);
  update.run(now, secondId);
}

export function removeAlternativePair(firstId: string, secondId: string): void {
  db.prepare(
    `DELETE FROM song_alternative_links
     WHERE (song_id = ? AND alternative_id = ?)
        OR (song_id = ? AND alternative_id = ?)`,
  ).run(firstId, secondId, secondId, firstId);
}

export function markSongsAlternative(firstId: string, secondId: string): void {
  const now = new Date().toISOString();
  db.transaction(() => {
    removeDifferentPair(firstId, secondId, now);
    const insert = db.prepare(
      `INSERT OR IGNORE INTO song_alternative_links
         (song_id, alternative_id, created_at)
       VALUES (?, ?, ?)`,
    );
    insert.run(firstId, secondId, now);
    insert.run(secondId, firstId, now);
    touchSongs(firstId, secondId, now);
  })();
}

export function unmarkSongsAlternative(firstId: string, secondId: string): void {
  const now = new Date().toISOString();
  db.transaction(() => {
    removeAlternativePair(firstId, secondId);
    touchSongs(firstId, secondId, now);
  })();
}

export function findAlternativeGroups(): SongDuplicateGroup[] {
  const songs = db
    .prepare("SELECT * FROM songs WHERE archived_at IS NULL")
    .all() as MatchingSongRow[];
  if (!songs.length) return [];
  const byId = new Map(songs.map((song) => [song.id, song]));
  const parent = new Map(songs.map((song) => [song.id, song.id]));

  function root(id: string): string {
    let current = id;
    while (parent.get(current) !== current) current = parent.get(current)!;
    while (parent.get(id) !== id) {
      const next = parent.get(id)!;
      parent.set(id, current);
      id = next;
    }
    return current;
  }

  function union(a: string, b: string): void {
    if (!byId.has(a) || !byId.has(b) || a === b) return;
    const rootA = root(a);
    const rootB = root(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  }

  const links = db
    .prepare("SELECT song_id, alternative_id FROM song_alternative_links")
    .all() as AlternativeLinkRow[];
  for (const link of links) union(link.song_id, link.alternative_id);

  const groups = new Map<string, MatchingSongRow[]>();
  for (const song of songs) {
    const key = root(song.id);
    groups.set(key, [...(groups.get(key) ?? []), song]);
  }

  return [...groups.values()]
    .filter((members) => members.length > 1)
    .map((members) => {
      const sorted = [...members].sort(
        (a, b) =>
          (b.priority ?? 0) - (a.priority ?? 0) ||
          a.title.localeCompare(b.title),
      );
      const candidates = sorted.map((song) => duplicateCandidate(song));
      return {
        id: `alternative-${candidates[0].id}`,
        reasons: ["Known alternative versions"],
        songs: candidates,
      };
    })
    .sort((a, b) => a.songs[0].title.localeCompare(b.songs[0].title))
    .slice(0, 200);
}
