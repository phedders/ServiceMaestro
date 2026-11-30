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
import { parseRemoteCredentials } from "./openlp-remote.js";

const OPENLP_SOURCE = "openlp";
const SCAN_DIR = path.join(DATA_DIR, "imports", "openlp");
const MAX_SCAN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

interface OpenLpRow {
  id: number;
  title: string;
  alternate_title: string | null;
  lyrics: string;
  verse_order: string | null;
  copyright: string | null;
  ccli_number: string | null;
  temporary: number | null;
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
  warnings: string[];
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

const SECTION_NAMES: Record<string, string> = {
  v: "Verse",
  c: "Chorus",
  b: "Bridge",
  o: "Outro",
  e: "Ending",
  p: "Pre-Chorus",
  i: "Intro",
  m: "Musical",
  t: "Tag",
  r: "Refrain",
};

const TOKEN_PREFIX: Record<string, string> = {
  v: "V",
  c: "C",
  b: "B",
  o: "O",
  e: "E",
  p: "PC",
  i: "I",
  m: "M",
  t: "T",
  r: "R",
};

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

function sectionLabel(type: string, label: string): string {
  const base = SECTION_NAMES[type] ?? (type ? type.toUpperCase() : "Section");
  return label.trim() ? `${base} ${label.trim()}` : base;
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
    sections.push({
      key: `${type}${label}`,
      label: sectionLabel(type, label),
      text,
    });
  }
  return sections;
}

function mapVerseOrder(order: string | null, sections: Section[]): string | null {
  if (!order?.trim()) return null;
  const available = new Set(sections.map((section) => section.key));
  const tokens = order
    .trim()
    .split(/\s+/)
    .filter((token) => available.has(token.toLowerCase()))
    .map((token) => {
      const match = token.match(/^([a-z]+)(\d*)$/i);
      if (!match) return token.toUpperCase();
      const prefix = TOKEN_PREFIX[match[1].toLowerCase()] ?? match[1].toUpperCase();
      return `${prefix}${match[2] ?? ""}`;
    });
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

    const rows = database
      .prepare(
        `SELECT id, title, alternate_title, lyrics, verse_order, copyright,
                ccli_number, temporary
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
      songs.push({
        openlpId: row.id,
        sourceRef: `${OPENLP_SOURCE}:${row.id}`,
        title,
        alternateTitles: cleanText(row.alternate_title),
        author: authors.get(row.id)?.join(", ") || null,
        copyright: cleanText(row.copyright),
        ccli: cleanText(row.ccli_number),
        lyrics: sections.map((section) => `[${section.label}]\n${section.text}`).join("\n\n"),
        verseOrder,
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

function contentChanges(local: LocalSong, remote: ParsedSong): string[] {
  const changes: string[] = [];
  if (normaliseForCompare(local.title) !== normaliseForCompare(remote.title)) {
    changes.push("Title");
  }
  if (
    normaliseForCompare(local.alternate_titles) !==
    normaliseForCompare(remote.alternateTitles)
  ) {
    changes.push("Alternative titles");
  }
  if (normaliseForCompare(local.author) !== normaliseForCompare(remote.author)) {
    changes.push("Author");
  }
  if (normaliseForCompare(local.copyright) !== normaliseForCompare(remote.copyright)) {
    changes.push("Copyright");
  }
  if (normaliseForCompare(local.ccli) !== normaliseForCompare(remote.ccli)) {
    changes.push("CCLI");
  }
  if (normaliseForCompare(local.lyrics) !== normaliseForCompare(remote.lyrics)) {
    changes.push("Lyrics");
  }
  if (verseOrderKey(local.verse_order) !== verseOrderKey(remote.verseOrder)) {
    changes.push("Verse order");
  }
  if (local.source_ref !== remote.sourceRef) {
    changes.push("Source link");
  }
  return changes;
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
    const changes = local ? contentChanges(local.song, remote) : [];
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
    if (local) {
      const changes = contentChanges(local.song, remote);
      const contentChanged = changes.some((change) => change !== "Source link");
      const nextApprovedBy = approvedBy ?? (contentChanged ? null : local.song.approved_by);
      const nextApprovedAt = approvedBy ? now : contentChanged ? null : local.song.approved_at;
      update.run(
        remote.title,
        remote.alternateTitles,
        remote.author,
        remote.copyright,
        remote.ccli,
        remote.lyrics,
        remote.verseOrder,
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
        title: remote.title,
        sourceRef: remote.sourceRef,
      });
      index.bySourceRef.set(remote.sourceRef, {
        ...local.song,
        title: remote.title,
        alternate_titles: remote.alternateTitles,
        author: remote.author,
        copyright: remote.copyright,
        ccli: remote.ccli,
        lyrics: remote.lyrics,
        verse_order: remote.verseOrder,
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
  try {
    fs.unlinkSync(file);
  } catch {
    // The route may already have removed it.
  }
  return report;
}
