import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import {
  formatVerseOrder,
  parseVerseOrder,
  type OpenLpApplyReport,
  type OpenLpScan,
  type OpenLpSongPreview,
  type OpenLpSongStatus,
} from "@sm/shared";
import { DATA_DIR } from "./config.js";
import { db } from "./db.js";
import {
  getOpenLpIgnoreChurchCcli,
  parseRemoteCredentials,
} from "./openlp-remote.js";

const OPENLP_SOURCE = "openlp";
const SCAN_DIR = path.join(DATA_DIR, "imports", "openlp");
const MAX_SCAN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

// Last remote content applied to each local song. Three-way merges use this so
// local edits survive while changes made in OpenLP since the previous sync are
// still applied.
db.exec(`
  CREATE TABLE IF NOT EXISTS openlp_sync_baselines (
    song_id TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
    source_ref TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    synced_at TEXT NOT NULL
  );
`);

interface OpenLpRow {
  id: number;
  title: string;
  alternate_title: string | null;
  lyrics: string;
  verse_order: string | null;
  copyright: string | null;
  ccli_number: string | null;
  temporary: number | null;
  last_modified: string | null;
}

interface ParsedSong {
  openlpId: number;
  sourceRef: string;
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  lyrics: string;
  verseOrder: string | null;
  remoteModified: string | null;
  warnings: string[];
}

interface SongSnapshot {
  title: string;
  alternateTitles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  lyrics: string;
  verseOrder: string | null;
  remoteModified?: string | null;
}

interface LocalSong {
  id: string;
  title: string;
  alternate_titles: string | null;
  author: string | null;
  copyright: string | null;
  ccli: string | null;
  lyrics: string;
  verse_order: string | null;
  source_ref: string | null;
  approved_by: string | null;
  approved_at: string | null;
}

interface Section {
  key: string;
  label: string;
  text: string;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&");
}

function normaliseLines(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function attribute(attributes: string, name: string): string {
  const match = attributes.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"));
  return match?.[1] ?? "";
}

function parseLyrics(xml: string): Section[] {
  const sections: Section[] = [];
  const pattern = /<verse\b([^>]*)>([\s\S]*?)<\/verse>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const type = attribute(match[1], "type").trim().toLowerCase() || "v";
    const label = attribute(match[1], "label").trim();
    const cdata = match[2].match(/<!\[CDATA\[([\s\S]*?)\]\]>/i);
    const raw = cdata
      ? cdata[1]
      : decodeXml(
          match[2]
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(?:p|div|line)>/gi, "\n")
            .replace(/<[^>]+>/g, ""),
        );
    const text = normaliseLines(raw);
    if (!text) continue;
    const key = `${type}${label}`;
    sections.push({
      key,
      // OpenLP stores the type and label separately. Keep the page name as the
      // concatenated key (for example v1, c1, b) so the lyrics and verse_order
      // use exactly the same tokens.
      label: key,
      text,
    });
  }
  return sections;
}

function mapVerseOrder(order: string | null, sections: Section[]): string | null {
  if (!order?.trim()) return null;
  const byKey = new Map(
    sections.map((section) => [section.key.toLowerCase(), section.key]),
  );
  const tokens = order
    .trim()
    .split(/\s+/)
    .map((token) => byKey.get(token.toLowerCase()))
    .filter((token): token is string => Boolean(token));
  return formatVerseOrder(tokens);
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseOpenLpDatabase(filePath: string): {
  songs: ParsedSong[];
  errors: string[];
} {
  const songs: ParsedSong[] = [];
  const errors: string[] = [];
  const ignoreChurchCcli = getOpenLpIgnoreChurchCcli();
  const database = new Database(filePath, { readonly: true, fileMustExist: true });
  try {
    const authors = new Map<number, string[]>();
    const authorRows = database
      .prepare(
        `SELECT l.song_id AS songId, a.display_name AS name
           FROM authors_songs l
           JOIN authors a ON a.id = l.author_id
          ORDER BY l.song_id, a.display_name`,
      )
      .all() as Array<{ songId: number; name: string }>;
    for (const row of authorRows) {
      if (!row.name?.trim()) continue;
      const list = authors.get(row.songId) ?? [];
      list.push(row.name.trim());
      authors.set(row.songId, list);
    }

    const columns = database.prepare("PRAGMA table_info(songs)").all() as Array<{
      name: string;
    }>;
    const hasModified = columns.some((column) => column.name === "last_modified");
    const rows = database
      .prepare(
        `SELECT id, title, alternate_title, lyrics, verse_order, copyright,
                ccli_number, temporary${hasModified ? ", last_modified" : ", NULL AS last_modified"}
           FROM songs ORDER BY id`,
      )
      .all() as OpenLpRow[];
    for (const row of rows) {
      const title = row.title?.trim();
      if (!title) {
        errors.push(`OpenLP song ${row.id}: missing title`);
        continue;
      }
      const sections = parseLyrics(row.lyrics ?? "");
      if (!sections.length) {
        errors.push(`${title}: no lyric content`);
        continue;
      }
      const verseOrder = mapVerseOrder(row.verse_order, sections);
      const rawCcli = cleanText(row.ccli_number);
      const ccli =
        rawCcli &&
        ignoreChurchCcli &&
        rawCcli.replace(/\D+/g, "") === ignoreChurchCcli
          ? null
          : rawCcli;
      songs.push({
        openlpId: row.id,
        sourceRef: `${OPENLP_SOURCE}:${row.id}`,
        title,
        alternateTitles: cleanText(row.alternate_title),
        author: authors.get(row.id)?.join(", ") || null,
        copyright: cleanText(row.copyright),
        ccli,
        lyrics: sections.map((section) => `[${section.label}]\n${section.text}`).join("\n\n"),
        verseOrder,
        remoteModified: cleanText(row.last_modified),
        warnings: row.temporary ? ["Marked temporary in OpenLP"] : [],
      });
    }
  } finally {
    database.close();
  }
  return { songs, errors };
}

function normaliseTitle(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/\s+oh$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

function normaliseForCompare(value: string | null | undefined): string {
  return normaliseLines(value ?? "");
}

function verseOrderKey(value: string | null | undefined): string {
  return parseVerseOrder(value)
    .map((token) => token.toLowerCase())
    .join(";");
}

function snapshotFromLocal(song: LocalSong): SongSnapshot {
  return {
    title: song.title,
    alternateTitles: song.alternate_titles,
    author: song.author,
    copyright: song.copyright,
    ccli: song.ccli,
    lyrics: song.lyrics,
    verseOrder: song.verse_order,
  };
}

function snapshotFromRemote(remote: ParsedSong): SongSnapshot {
  return {
    title: remote.title,
    alternateTitles: remote.alternateTitles,
    author: remote.author,
    copyright: remote.copyright,
    ccli: remote.ccli,
    lyrics: remote.lyrics,
    verseOrder: remote.verseOrder,
    remoteModified: remote.remoteModified,
  };
}

function compareSnapshots(a: SongSnapshot, b: SongSnapshot): string[] {
  const changes: string[] = [];
  if (normaliseForCompare(a.title) !== normaliseForCompare(b.title)) {
    changes.push("Title");
  }
  if (normaliseForCompare(a.alternateTitles) !== normaliseForCompare(b.alternateTitles)) {
    changes.push("Alternative titles");
  }
  if (normaliseForCompare(a.author) !== normaliseForCompare(b.author)) {
    changes.push("Author");
  }
  if (normaliseForCompare(a.copyright) !== normaliseForCompare(b.copyright)) {
    changes.push("Copyright");
  }
  if (normaliseForCompare(a.ccli) !== normaliseForCompare(b.ccli)) {
    changes.push("CCLI");
  }
  if (normaliseForCompare(a.lyrics) !== normaliseForCompare(b.lyrics)) {
    changes.push("Lyrics");
  }
  if (verseOrderKey(a.verseOrder) !== verseOrderKey(b.verseOrder)) {
    changes.push("Verse order");
  }
  return changes;
}

function contentChanges(local: LocalSong, remote: ParsedSong): string[] {
  const changes = compareSnapshots(snapshotFromLocal(local), snapshotFromRemote(remote));
  if (local.source_ref !== remote.sourceRef) changes.push("Source link");
  return changes;
}

interface BaselineRow {
  song_id: string;
  source_ref: string;
  snapshot_json: string;
  synced_at: string;
}

function getBaseline(songId: string): SongSnapshot | null {
  const row = db
    .prepare("SELECT snapshot_json FROM openlp_sync_baselines WHERE song_id = ?")
    .get(songId) as { snapshot_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.snapshot_json) as SongSnapshot;
  } catch {
    return null;
  }
}

function saveBaseline(songId: string, sourceRef: string, snapshot: SongSnapshot): void {
  db.prepare(
    `INSERT INTO openlp_sync_baselines (song_id, source_ref, snapshot_json, synced_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(song_id) DO UPDATE SET
       source_ref = excluded.source_ref,
       snapshot_json = excluded.snapshot_json,
       synced_at = excluded.synced_at`,
  ).run(songId, sourceRef, JSON.stringify(snapshot), new Date().toISOString());
}

function mergeScalar(
  baseline: string | null,
  local: string | null,
  remote: string | null,
  normalise: (value: string | null | undefined) => string = normaliseForCompare,
): { value: string | null; conflict: boolean } {
  if (normalise(local) === normalise(remote)) return { value: local, conflict: false };
  if (normalise(local) === normalise(baseline)) return { value: remote, conflict: false };
  if (normalise(remote) === normalise(baseline)) return { value: local, conflict: false };
  return { value: local, conflict: true };
}

interface LyricSection {
  label: string;
  lines: string[];
}

interface ParsedLyrics {
  preamble: string[];
  sections: LyricSection[];
}

function parseLyricSections(value: string): ParsedLyrics {
  const lines = (value ?? "").replace(/\r\n?/g, "\n").split("\n");
  const preamble: string[] = [];
  const sections: LyricSection[] = [];
  let current: LyricSection | null = null;
  for (const line of lines) {
    const match = line.match(/^\[([^\]]+)\]\s*$/);
    if (match) {
      current = { label: match[1], lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      preamble.push(line);
    }
  }
  for (const section of sections) {
    while (section.lines.length && !section.lines[0].trim()) section.lines.shift();
    while (section.lines.length && !section.lines[section.lines.length - 1].trim()) {
      section.lines.pop();
    }
  }
  while (preamble.length && !preamble[0].trim()) preamble.shift();
  while (preamble.length && !preamble[preamble.length - 1].trim()) preamble.pop();
  return { preamble, sections };
}

function serialiseLyrics(parsed: ParsedLyrics): string {
  const parts: string[] = [];
  if (parsed.preamble.length) parts.push(parsed.preamble.join("\n"));
  for (const section of parsed.sections) {
    parts.push(`[${section.label}]\n${section.lines.join("\n")}`);
  }
  return parts.join("\n\n");
}

interface DiffHunk {
  start: number;
  end: number;
  lines: string[];
  side: "local" | "remote";
}

function diffHunks(base: string[], other: string[], side: "local" | "remote"): DiffHunk[] {
  const n = base.length;
  const m = other.length;
  const table = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] =
        base[i] === other[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const matches: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (base[i] === other[j]) {
      matches.push([i, j]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  const hunks: DiffHunk[] = [];
  let baseIndex = 0;
  let otherIndex = 0;
  for (const [matchBase, matchOther] of matches) {
    if (matchBase > baseIndex || matchOther > otherIndex) {
      hunks.push({
        start: baseIndex,
        end: matchBase,
        lines: other.slice(otherIndex, matchOther),
        side,
      });
    }
    baseIndex = matchBase + 1;
    otherIndex = matchOther + 1;
  }
  if (baseIndex < n || otherIndex < m) {
    hunks.push({
      start: baseIndex,
      end: n,
      lines: other.slice(otherIndex, m),
      side,
    });
  }
  return hunks;
}

function hunksOverlap(a: DiffHunk, b: DiffHunk): boolean {
  const aInsertion = a.start === a.end;
  const bInsertion = b.start === b.end;
  if (aInsertion && bInsertion) return false;
  if (aInsertion) return a.start > b.start && a.start < b.end;
  if (bInsertion) return b.start > a.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
}

function sameHunk(a: DiffHunk, b: DiffHunk): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.lines.length === b.lines.length &&
    a.lines.every((line, index) => line === b.lines[index])
  );
}

function mergeLineVersions(
  baseline: string[],
  local: string[],
  remote: string[],
): string[] | null {
  if (local.join("\n") === remote.join("\n")) return local;
  if (local.join("\n") === baseline.join("\n")) return remote;
  if (remote.join("\n") === baseline.join("\n")) return local;

  const localHunks = diffHunks(baseline, local, "local");
  const remoteHunks = diffHunks(baseline, remote, "remote");
  const hunks: DiffHunk[] = [];
  const usedRemote = new Set<number>();
  for (const localHunk of localHunks) {
    const matchingIndex = remoteHunks.findIndex(
      (remoteHunk, index) => !usedRemote.has(index) && sameHunk(localHunk, remoteHunk),
    );
    if (matchingIndex >= 0) {
      usedRemote.add(matchingIndex);
      hunks.push(localHunk);
      continue;
    }
    if (remoteHunks.some((remoteHunk) => hunksOverlap(localHunk, remoteHunk))) {
      return null;
    }
    hunks.push(localHunk);
  }
  for (let index = 0; index < remoteHunks.length; index += 1) {
    if (usedRemote.has(index)) continue;
    const remoteHunk = remoteHunks[index];
    if (localHunks.some((localHunk) => hunksOverlap(localHunk, remoteHunk))) return null;
    hunks.push(remoteHunk);
  }
  hunks.sort((a, b) => a.start - b.start || a.end - b.end || (a.side === "local" ? -1 : 1));
  const merged: string[] = [];
  let cursor = 0;
  for (const hunk of hunks) {
    if (hunk.start < cursor) return null;
    merged.push(...baseline.slice(cursor, hunk.start));
    merged.push(...hunk.lines);
    cursor = hunk.end;
  }
  merged.push(...baseline.slice(cursor));
  return merged;
}

function mergeSectionBody(
  baseline: string[] | null,
  local: string[] | null,
  remote: string[] | null,
): { lines: string[] | null; conflict: boolean } {
  if (baseline === null) {
    if (local === null) return { lines: remote, conflict: false };
    if (remote === null) return { lines: local, conflict: false };
    if (local.join("\n") === remote.join("\n")) return { lines: local, conflict: false };
    return { lines: local, conflict: true };
  }
  if (local === null) {
    if (remote === null) return { lines: null, conflict: false };
    if (remote.join("\n") === baseline.join("\n")) return { lines: null, conflict: false };
    return { lines: null, conflict: true };
  }
  if (remote === null) {
    if (local.join("\n") === baseline.join("\n")) return { lines: null, conflict: false };
    return { lines: local, conflict: true };
  }
  if (local.join("\n") === remote.join("\n")) return { lines: local, conflict: false };
  if (local.join("\n") === baseline.join("\n")) return { lines: remote, conflict: false };
  if (remote.join("\n") === baseline.join("\n")) return { lines: local, conflict: false };
  const merged = mergeLineVersions(baseline, local, remote);
  return merged ? { lines: merged, conflict: false } : { lines: local, conflict: true };
}

function mergeLyrics(
  baseline: string,
  local: string,
  remote: string,
): { lyrics: string; conflict: boolean } {
  if (normaliseForCompare(local) === normaliseForCompare(remote)) {
    return { lyrics: local, conflict: false };
  }
  if (normaliseForCompare(local) === normaliseForCompare(baseline)) {
    return { lyrics: remote, conflict: false };
  }
  if (normaliseForCompare(remote) === normaliseForCompare(baseline)) {
    return { lyrics: local, conflict: false };
  }

  const base = parseLyricSections(baseline);
  const mine = parseLyricSections(local);
  const theirs = parseLyricSections(remote);
  const hasDuplicateLabels = (sections: LyricSection[]) =>
    new Set(sections.map((section) => section.label.toLowerCase())).size !== sections.length;
  // Repeated page labels are ambiguous for section matching; preserving the
  // local copy is safer than silently dropping one of the repeated sections.
  if (
    hasDuplicateLabels(base.sections) ||
    hasDuplicateLabels(mine.sections) ||
    hasDuplicateLabels(theirs.sections)
  ) {
    return { lyrics: local, conflict: true };
  }
  const baseMap = new Map(base.sections.map((section) => [section.label.toLowerCase(), section]));
  const localMap = new Map(mine.sections.map((section) => [section.label.toLowerCase(), section]));
  const remoteMap = new Map(theirs.sections.map((section) => [section.label.toLowerCase(), section]));
  const key = (section: LyricSection) => section.label.toLowerCase();
  const localOrder = mine.sections.map(key);
  const remoteOrder = theirs.sections.map(key);
  const baseOrder = base.sections.map(key);
  const sameOrder = (a: string[], b: string[]) =>
    a.length === b.length && a.every((value, index) => value === b[index]);

  let order: string[];
  if (sameOrder(localOrder, baseOrder)) {
    order = [...remoteOrder, ...localOrder.filter((label) => !remoteOrder.includes(label))];
  } else if (sameOrder(remoteOrder, baseOrder)) {
    order = [...localOrder, ...remoteOrder.filter((label) => !localOrder.includes(label))];
  } else {
    order = [...localOrder, ...remoteOrder.filter((label) => !localOrder.includes(label))];
  }

  const sections: LyricSection[] = [];
  let conflict = false;
  for (const label of order) {
    const baseSection = baseMap.get(label) ?? null;
    const localSection = localMap.get(label) ?? null;
    const remoteSection = remoteMap.get(label) ?? null;
    const result = mergeSectionBody(
      baseSection?.lines ?? null,
      localSection?.lines ?? null,
      remoteSection?.lines ?? null,
    );
    if (result.conflict) conflict = true;
    if (result.lines === null) continue;
    sections.push({
      label: localSection?.label ?? remoteSection?.label ?? baseSection?.label ?? label,
      lines: result.lines,
    });
  }

  const preamble = mergeLineVersions(base.preamble, mine.preamble, theirs.preamble);
  if (!preamble) conflict = true;
  return {
    lyrics: serialiseLyrics({ preamble: preamble ?? mine.preamble, sections }),
    conflict,
  };
}

function mergeSnapshots(
  baseline: SongSnapshot,
  local: SongSnapshot,
  remote: SongSnapshot,
): { snapshot: SongSnapshot; conflicts: string[] } {
  const conflicts: string[] = [];
  const title = mergeScalar(baseline.title, local.title, remote.title);
  const alternateTitles = mergeScalar(
    baseline.alternateTitles,
    local.alternateTitles,
    remote.alternateTitles,
  );
  const author = mergeScalar(baseline.author, local.author, remote.author);
  const copyright = mergeScalar(baseline.copyright, local.copyright, remote.copyright);
  const ccli = mergeScalar(baseline.ccli, local.ccli, remote.ccli);
  const verseOrder = mergeScalar(
    baseline.verseOrder,
    local.verseOrder,
    remote.verseOrder,
    verseOrderKey,
  );
  const lyrics = mergeLyrics(baseline.lyrics, local.lyrics, remote.lyrics);
  for (const [name, result] of [
    ["Title", title],
    ["Alternative titles", alternateTitles],
    ["Author", author],
    ["Copyright", copyright],
    ["CCLI", ccli],
    ["Verse order", verseOrder],
  ] as const) {
    if (result.conflict) conflicts.push(name);
  }
  if (lyrics.conflict) conflicts.push("Lyrics");
  return {
    snapshot: {
      title: title.value ?? "",
      alternateTitles: alternateTitles.value,
      author: author.value,
      copyright: copyright.value,
      ccli: ccli.value,
      lyrics: lyrics.lyrics,
      verseOrder: verseOrder.value,
      remoteModified: remote.remoteModified,
    },
    conflicts,
  };
}

function mergeLegacyLinked(
  local: SongSnapshot,
  remote: SongSnapshot,
): { snapshot: SongSnapshot; conflicts: string[] } {
  const conflicts: string[] = [];
  const takeRemoteIfLocalEmpty = (
    localValue: string | null,
    remoteValue: string | null,
    normalise: (value: string | null | undefined) => string = normaliseForCompare,
  ): { value: string | null; conflict: boolean } => {
    if (!normalise(localValue)) return { value: remoteValue, conflict: false };
    if (normalise(localValue) === normalise(remoteValue)) {
      return { value: localValue, conflict: false };
    }
    return { value: localValue, conflict: true };
  };
  const title = takeRemoteIfLocalEmpty(local.title, remote.title);
  const alternateTitles = takeRemoteIfLocalEmpty(
    local.alternateTitles,
    remote.alternateTitles,
  );
  const author = takeRemoteIfLocalEmpty(local.author, remote.author);
  const copyright = takeRemoteIfLocalEmpty(local.copyright, remote.copyright);
  const ccli = takeRemoteIfLocalEmpty(local.ccli, remote.ccli);
  const verseOrder = takeRemoteIfLocalEmpty(local.verseOrder, remote.verseOrder, verseOrderKey);
  for (const [name, result] of [
    ["Title", title],
    ["Alternative titles", alternateTitles],
    ["Author", author],
    ["Copyright", copyright],
    ["CCLI", ccli],
    ["Verse order", verseOrder],
  ] as const) {
    if (result.conflict) conflicts.push(name);
  }

  let lyrics = local.lyrics;
  if (!normaliseForCompare(local.lyrics)) {
    lyrics = remote.lyrics;
  } else if (normaliseForCompare(local.lyrics) !== normaliseForCompare(remote.lyrics)) {
    const mine = parseLyricSections(local.lyrics);
    const theirs = parseLyricSections(remote.lyrics);
    const known = new Set(mine.sections.map((section) => section.label.toLowerCase()));
    const additions = theirs.sections.filter(
      (section) => !known.has(section.label.toLowerCase()),
    );
    if (additions.length) {
      lyrics = serialiseLyrics({
        preamble: mine.preamble,
        sections: [...mine.sections, ...additions],
      });
    }
    if (
      theirs.sections.some((section) =>
        mine.sections.some(
          (mineSection) =>
            mineSection.label.toLowerCase() === section.label.toLowerCase() &&
            mineSection.lines.join("\n") !== section.lines.join("\n"),
        ),
      ) ||
      (!mine.sections.length && theirs.sections.length)
    ) {
      conflicts.push("Lyrics");
    }
  }
  return {
    snapshot: {
      title: title.value ?? local.title,
      alternateTitles: alternateTitles.value,
      author: author.value,
      copyright: copyright.value,
      ccli: ccli.value,
      lyrics,
      verseOrder: verseOrder.value,
      remoteModified: remote.remoteModified,
    },
    conflicts,
  };
}

interface LocalIndex {
  bySourceRef: Map<string, LocalSong>;
  byCcli: Map<string, LocalSong>;
  byTitle: Map<string, LocalSong>;
}

function localSongs(): LocalSong[] {
  return db
    .prepare(
      `SELECT id, title, alternate_titles, author, copyright, ccli, lyrics,
              verse_order, source_ref, approved_by, approved_at
         FROM songs
        WHERE archived_at IS NULL`,
    )
    .all() as LocalSong[];
}

function buildLocalIndex(songs = localSongs()): LocalIndex {
  const bySourceRef = new Map<string, LocalSong>();
  const byCcli = new Map<string, LocalSong>();
  const byTitle = new Map<string, LocalSong>();
  for (const song of songs) {
    if (song.source_ref) bySourceRef.set(song.source_ref, song);
    const ccli = song.ccli?.trim();
    if (ccli && !byCcli.has(ccli.toLowerCase())) byCcli.set(ccli.toLowerCase(), song);
    const titles = [song.title, song.alternate_titles ?? ""]
      .flatMap((value) => value.split(/[\n,;]+/))
      .map((value) => normaliseTitle(value))
      .filter(Boolean);
    for (const title of titles) {
      if (!byTitle.has(title)) byTitle.set(title, song);
    }
  }
  return { bySourceRef, byCcli, byTitle };
}

function findLocal(
  remote: ParsedSong,
  index: LocalIndex,
): { song: LocalSong; matchedBy: "source" | "ccli" | "title" } | null {
  const bySource = index.bySourceRef.get(remote.sourceRef);
  if (bySource) return { song: bySource, matchedBy: "source" };
  const ccli = remote.ccli?.trim().toLowerCase();
  if (ccli) {
    const byCcli = index.byCcli.get(ccli);
    if (byCcli) return { song: byCcli, matchedBy: "ccli" };
  }
  const byTitle = index.byTitle.get(normaliseTitle(remote.title));
  if (byTitle) return { song: byTitle, matchedBy: "title" };
  return null;
}

function previewSongs(
  parsed: ParsedSong[],
  index: LocalIndex,
): OpenLpSongPreview[] {
  return parsed.map((remote) => {
    const local = findLocal(remote, index);
    const remoteSnapshot = snapshotFromRemote(remote);
    const baseline = local ? getBaseline(local.song.id) : null;
    let changes: string[] = [];
    let localChanges: string[] = [];
    if (local) {
      if (baseline) {
        changes = compareSnapshots(baseline, remoteSnapshot);
        localChanges = compareSnapshots(baseline, snapshotFromLocal(local.song));
      } else {
        changes = contentChanges(local.song, remote);
        localChanges = changes.filter((change) => change !== "Source link");
        // A song that already matches this OpenLP snapshot has no local
        // divergence to preserve, so capture the baseline immediately.
        if (!changes.length) saveBaseline(local.song.id, remote.sourceRef, remoteSnapshot);
      }
    }
    const status: OpenLpSongStatus = local
      ? changes.length
        ? "changed"
        : "unchanged"
      : "new";
    return {
      sourceRef: remote.sourceRef,
      openlpId: remote.openlpId,
      title: remote.title,
      alternateTitles: remote.alternateTitles,
      author: remote.author,
      copyright: remote.copyright,
      ccli: remote.ccli,
      lyrics: remote.lyrics,
      verseOrder: remote.verseOrder,
      status,
      localSongId: local?.song.id ?? null,
      previousTitle: local?.song.title ?? null,
      matchedBy: local?.matchedBy ?? null,
      changes,
      localChanges,
      warnings: remote.warnings,
    };
  });
}

function cleanupScans(): void {
  if (!fs.existsSync(SCAN_DIR)) return;
  const cutoff = Date.now() - MAX_SCAN_AGE_MS;
  for (const name of fs.readdirSync(SCAN_DIR)) {
    if (!name.endsWith(".sqlite")) continue;
    const full = path.join(SCAN_DIR, name);
    try {
      if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
    } catch {
      // Ignore files that disappear during cleanup.
    }
  }
}

export async function downloadOpenLpRemote(
  url: string | null,
  username = "",
  password = "",
): Promise<{ buffer: Buffer; filename: string }> {
  const value = url?.trim();
  if (!value) throw new Error("No OpenLP remote URL is configured in Settings");
  let parsed: URL;
  const inline = parseRemoteCredentials(value);
  const user = username || inline.username;
  const pass = password || inline.password;
  try {
    parsed = new URL(inline.url ?? value);
  } catch {
    throw new Error("The OpenLP remote URL is not valid");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("The OpenLP remote URL must use HTTP or HTTPS");
  }
  const headers: Record<string, string> = {};
  if (user || pass) {
    headers.authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  }
  let response: Response;
  try {
    response = await fetch(parsed.toString(), {
      redirect: "follow",
      headers,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new Error(`Could not download the OpenLP database: ${(error as Error).message}`);
  }
  if (!response.ok) {
    throw new Error(`Could not download the OpenLP database: HTTP ${response.status}`);
  }
  const length = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_DOWNLOAD_BYTES) {
    throw new Error("The OpenLP database is larger than the 50 MB download limit");
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_DOWNLOAD_BYTES) {
    throw new Error("The OpenLP database is larger than the 50 MB download limit");
  }
  if (
    buffer.length < 16 ||
    buffer.subarray(0, 16).toString("utf8") !== "SQLite format 3\u0000"
  ) {
    throw new Error("The downloaded file is not a SQLite database");
  }
  const filename = decodeURIComponent(parsed.pathname.split("/").pop() || "songs.sqlite");
  return { buffer, filename };
}

export function storeOpenLpScan(buffer: Buffer, filename: string): string {
  fs.mkdirSync(SCAN_DIR, { recursive: true });
  cleanupScans();
  const scanId = randomUUID();
  fs.writeFileSync(path.join(SCAN_DIR, `${scanId}.sqlite`), buffer);
  return scanId;
}

function scanPath(scanId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(scanId)) throw new Error("Invalid scan id");
  const file = path.join(SCAN_DIR, `${scanId}.sqlite`);
  if (!fs.existsSync(file)) throw new Error("Import scan has expired; scan the database again");
  return file;
}

export function discardOpenLpScan(scanId: string): void {
  try {
    fs.unlinkSync(scanPath(scanId));
  } catch {
    // Ignore missing or already-removed scans.
  }
}

export function previewOpenLpScan(scanId: string, filename: string): OpenLpScan {
  const file = scanPath(scanId);
  const parsed = parseOpenLpDatabase(file);
  const songs = previewSongs(parsed.songs, buildLocalIndex());
  return {
    scanId,
    filename,
    total: songs.length,
    newCount: songs.filter((song) => song.status === "new").length,
    changedCount: songs.filter((song) => song.status === "changed").length,
    unchangedCount: songs.filter((song) => song.status === "unchanged").length,
    songs,
    errors: parsed.errors,
  };
}

export function applyOpenLpScan(
  scanId: string,
  sourceRefs: string[],
  approvedBy: string | null = null,
): OpenLpApplyReport {
  const file = scanPath(scanId);
  const parsed = parseOpenLpDatabase(file);
  const selected = new Set(sourceRefs);
  const index = buildLocalIndex();
  const report: OpenLpApplyReport = {
    imported: 0,
    updated: 0,
    skipped: 0,
    songs: [],
    errors: [...parsed.errors],
    conflicts: [],
  };
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO songs
       (id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order,
        lyrics_markdown, songselect_info, source, source_ref, source_format, source_path,
        created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, NULL, 'openlp', ?, 'openlp-db', ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE songs SET title = ?, alternate_titles = ?, author = ?, copyright = ?,
       ccli = ?, lyrics = ?, verse_order = ?, source = 'openlp', source_ref = ?,
       source_format = 'openlp-db', source_path = ?, approved_by = ?, approved_at = ?,
       updated_at = ?
     WHERE id = ?`,
  );

  for (const remote of parsed.songs) {
    if (!selected.has(remote.sourceRef)) {
      report.skipped += 1;
      continue;
    }
    const local = findLocal(remote, index);
    const remoteSnapshot = snapshotFromRemote(remote);
    if (local) {
      const baseline = getBaseline(local.song.id);
      const localSnapshot = snapshotFromLocal(local.song);
      const remoteChanges = baseline
        ? compareSnapshots(baseline, remoteSnapshot)
        : contentChanges(local.song, remote);
      if (baseline && !remoteChanges.length) {
        // OpenLP has not changed since the last sync; leave local edits alone.
        saveBaseline(local.song.id, remote.sourceRef, remoteSnapshot);
        report.skipped += 1;
        continue;
      }

      const merged = baseline
        ? mergeSnapshots(baseline, localSnapshot, remoteSnapshot)
        : local.song.source_ref === remote.sourceRef
          ? mergeLegacyLinked(localSnapshot, remoteSnapshot)
          : { snapshot: remoteSnapshot, conflicts: [] };
      const nextTitle = merged.snapshot.title || local.song.title;
      const contentChanged = remoteChanges.some((change) => change !== "Source link");
      const nextApprovedBy = approvedBy ?? (contentChanged ? null : local.song.approved_by);
      const nextApprovedAt = approvedBy ? now : contentChanged ? null : local.song.approved_at;
      update.run(
        nextTitle,
        merged.snapshot.alternateTitles,
        merged.snapshot.author,
        merged.snapshot.copyright,
        merged.snapshot.ccli,
        merged.snapshot.lyrics,
        merged.snapshot.verseOrder,
        remote.sourceRef,
        `openlp-db/${remote.openlpId}`,
        nextApprovedBy,
        nextApprovedAt,
        now,
        local.song.id,
      );
      report.updated += 1;
      report.songs.push({
        id: local.song.id,
        title: nextTitle,
        sourceRef: remote.sourceRef,
      });
      if (merged.conflicts.length) {
        report.conflicts!.push({
          id: local.song.id,
          title: nextTitle,
          sourceRef: remote.sourceRef,
          fields: merged.conflicts,
        });
      }
      saveBaseline(local.song.id, remote.sourceRef, remoteSnapshot);
      index.bySourceRef.set(remote.sourceRef, {
        ...local.song,
        title: nextTitle,
        alternate_titles: merged.snapshot.alternateTitles,
        author: merged.snapshot.author,
        copyright: merged.snapshot.copyright,
        ccli: merged.snapshot.ccli,
        lyrics: merged.snapshot.lyrics,
        verse_order: merged.snapshot.verseOrder,
        source_ref: remote.sourceRef,
        approved_by: nextApprovedBy,
        approved_at: nextApprovedAt,
      });
    } else {
      const id = randomUUID();
      insert.run(
        id,
        remote.title,
        remote.alternateTitles,
        remote.author,
        remote.copyright,
        remote.ccli,
        remote.lyrics,
        remote.verseOrder,
        remote.sourceRef,
        `openlp-db/${remote.openlpId}`,
        now,
        now,
      );
      if (approvedBy) {
        db.prepare("UPDATE songs SET approved_by = ?, approved_at = ? WHERE id = ?").run(
          approvedBy,
          now,
          id,
        );
      }
      saveBaseline(id, remote.sourceRef, remoteSnapshot);
      report.imported += 1;
      report.songs.push({ id, title: remote.title, sourceRef: remote.sourceRef });
      index.bySourceRef.set(remote.sourceRef, {
        id,
        title: remote.title,
        alternate_titles: remote.alternateTitles,
        author: remote.author,
        copyright: remote.copyright,
        ccli: remote.ccli,
        lyrics: remote.lyrics,
        verse_order: remote.verseOrder,
        source_ref: remote.sourceRef,
        approved_by: approvedBy,
        approved_at: approvedBy ? now : null,
      });
    }
  }

  // Capture baselines for matching songs that were not selected but already
  // match this snapshot exactly. This makes the next sync three-way even when
  // the first sync only reviewed changed songs.
  for (const remote of parsed.songs) {
    if (selected.has(remote.sourceRef)) continue;
    const local = findLocal(remote, index);
    if (!local || getBaseline(local.song.id)) continue;
    if (!contentChanges(local.song, remote).length) {
      saveBaseline(local.song.id, remote.sourceRef, snapshotFromRemote(remote));
    }
  }

  try {
    fs.unlinkSync(file);
  } catch {
    // The route may already have removed it.
  }
  return report;
}
