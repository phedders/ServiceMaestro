import fs from "node:fs";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { simpleGit, type SimpleGit } from "simple-git";
import { z } from "zod";
import type { GitConflict, LayoutConfig, SongAssetKind } from "@sm/shared";
import { ASSETS_DIR, DATA_DIR } from "./config.js";
import { getAsset, listAssets } from "./assets.js";
import { db } from "./db.js";
import {
  ensureSongVersion,
  parseSongVersions,
  songVersionExists,
} from "./song-versions.js";
import {
  GIT_AUTHOR_EMAIL,
  GIT_AUTHOR_NAME,
  GIT_ENABLED,
  GIT_REPOS,
  type GitRepoConfig,
} from "./config.js";
import { getAppSettings, getGitSettings } from "./settings.js";
import { buildSetlistExport, parseSetlistFile, type SetlistManifest } from "./setlist-transfer.js";
import { reloadBibleCatalog, setBibleDir } from "./bible.js";
import { addDefaultVerseTags } from "./lyrics.js";
import {
  parseSongExternalLinks,
  serializeSongExternalLinkOverride,
  serializeSongExternalLinks,
} from "./external-links.js";
import {
  serializeBibleReference,
  serializeCachedBiblePages,
} from "./bible-items.js";
import { getDisplayConfig } from "./display-config.js";
import { sharedDisplayOutputs } from "./display-outputs.js";
import { getBackgroundColors } from "./backgrounds.js";
import { live } from "./live.js";
import { reloadMqttBridge } from "./mqtt-bridge.js";
import {
  exportTarpBundle,
  importTarpBundle,
  tarpPresentationFile,
  tarpThemeFile,
} from "./tarp-export.js";
import {
  applySharedSettings,
  legacyFontSettingsPath,
  localDownloadedFonts,
  localSharedAdapterSettings,
  mergeSharedAdapterSettings,
  mergeSharedFonts,
  readSharedSettings,
  sharedSettingsEqual,
  sharedSettingsJson,
  sharedSettingsPath,
  sharedSettingsPayload,
} from "./shared-settings.js";
import { SHARED_LAYOUT_RELATIVE_PATH } from "./layout-settings.js";

interface RepoRuntime {
  config: GitRepoConfig;
  git: SimpleGit;
  lastError: string | null;
  lastPullAt: string | null;
  lastPushAt: string | null;
  localCommit: string | null;
  conflict: GitConflict | null;
  nextPushRetryAt: string | null;
  pushAttempts: number;
}

const runtimes = new Map<string, RepoRuntime>();
let queue: Promise<unknown> = Promise.resolve();
let timer: NodeJS.Timeout | null = null;
let retryTimer: NodeJS.Timeout | null = null;

const songFileSchema = z.object({
  schemaVersion: z.number().optional(),
  id: z.string(),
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
  priority: z.number().int().min(0).max(10).optional(),
  differentFromIds: z.array(z.string()).optional(),
  alternativeIds: z.array(z.string()).optional(),
  verseOrders: z.array(z.object({ name: z.string(), order: z.string() })).optional(),
  headVersionId: z.string().nullish(),
  versions: z.array(z.unknown()).optional(),
  assets: z
    .array(
      z.object({
        id: z.string(),
        kind: z.enum(["score_pdf", "guitar_tab", "chordpro", "lyrics", "image"]),
        title: z.string(),
        key: z.string().nullable().optional(),
        format: z.string(),
        mime: z.string(),
        path: z.string(),
        sha256: z.string(),
        bytes: z.number().int().nonnegative(),
        pages: z.number().int().nullable().optional(),
        source: z.string().nullable().optional(),
        createdAt: z.string().optional(),
        createdBy: z.string().nullable().optional(),
      }),
    )
    .optional(),
  archivedAt: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
});

function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function redactRemote(remote: string | null): string | null {
  if (!remote) return null;
  try {
    const url = new URL(remote);
    if (url.username || url.password) {
      url.username = url.username ? "***" : "";
      url.password = url.password ? "***" : "";
    }
    return url.toString();
  } catch {
    // scp-like SSH URIs do not contain credentials.
    return remote;
  }
}

function safeError(error: unknown, remote: string | null): string {
  let message = (error as Error).message ?? String(error);
  if (remote) message = message.split(remote).join(redactRemote(remote) ?? "");
  return message.replace(/https?:\/\/[^@\s/]+@/g, "https://***@");
}

const CONFLICT_MARKERS = [
  "non-fast-forward",
  "not possible to fast-forward",
  "diverg",
  "would be overwritten",
  "automatic merge failed",
  "failed to push some refs",
  "not fully merged",
  "rejected",
  "conflict",
];

export function isGitConflictError(message: string): boolean {
  const lower = message.toLowerCase();
  return CONFLICT_MARKERS.some((marker) => lower.includes(marker));
}

const PUSH_RETRY_BASE_MS = 30_000;
const PUSH_RETRY_MAX_MS = 15 * 60_000;

export function gitPushRetryDelayMs(attempts: number): number {
  const exponent = Math.max(0, Math.min(10, attempts - 1));
  return Math.min(PUSH_RETRY_MAX_MS, PUSH_RETRY_BASE_MS * 2 ** exponent);
}

async function captureConflict(
  runtime: RepoRuntime,
  kind: "push" | "pull",
  error: unknown,
): Promise<void> {
  const message = safeError(error, runtime.config.remote);
  if (!isGitConflictError(message)) {
    runtime.conflict = null;
    return;
  }
  const branch = runtime.config.branch;
  let localCommit: string | null = null;
  let remoteCommit: string | null = null;
  let paths: string[] = [];
  try {
    localCommit = (await runtime.git.revparse(["HEAD"])).trim() || null;
  } catch {
    localCommit = null;
  }
  try {
    remoteCommit =
      (await runtime.git.revparse([`origin/${branch}`])).trim() || null;
  } catch {
    remoteCommit = null;
  }
  try {
    const output = await runtime.git.raw([
      "diff",
      "--name-only",
      `origin/${branch}...HEAD`,
    ]);
    paths = output
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    paths = [];
  }
  runtime.conflict = {
    id: randomUUID(),
    repository: runtime.config.name,
    kind,
    message,
    paths,
    localCommit,
    remoteCommit,
    detectedAt: new Date().toISOString(),
  };
}

async function ensureRepo(config: GitRepoConfig): Promise<RepoRuntime> {
  fs.mkdirSync(config.path, { recursive: true });
  let git = simpleGit({ baseDir: config.path, maxConcurrentProcesses: 1 });
  const hasRepo = fs.existsSync(path.join(config.path, ".git"));

  if (!hasRepo) {
    if (config.remote) {
      try {
        await simpleGit().clone(config.remote, config.path, ["--branch", config.branch]);
        git = simpleGit({ baseDir: config.path, maxConcurrentProcesses: 1 });
      } catch {
        // Fall back to an empty local repo; a later sync can pull.
        await git.init(["--initial-branch", config.branch]);
        await git.addRemote("origin", config.remote);
      }
    } else {
      await git.init(["--initial-branch", config.branch]);
    }
  }

  await git.addConfig("user.name", GIT_AUTHOR_NAME, false, "local");
  await git.addConfig("user.email", GIT_AUTHOR_EMAIL, false, "local");

  if (config.remote) {
    const remotes = await git.getRemotes();
    if (remotes.some((remote) => remote.name === "origin")) {
      await git.remote(["set-url", "origin", config.remote]);
    } else {
      await git.addRemote("origin", config.remote);
    }
    try {
      await git.raw(["fetch", "origin", config.branch]);
      await git.raw(["pull", "--ff-only", "origin", config.branch]);
    } catch {
      // Offline or a new empty remote; keep the local state.
    }
  }

  if ((config.name === "bibles" || config.name === "songs") && config.lfs !== "off") {
    try {
      await git.raw(["lfs", "version"]);
      if (config.lfs === "required" || config.name === "songs") {
        await git.raw(["lfs", "install", "--local"]);
      }
      if (config.name === "songs") {
        const attributes = path.join(config.path, ".gitattributes");
        const rule = "assets/** filter=lfs diff=lfs merge=lfs -text\n";
        const current = fs.existsSync(attributes) ? fs.readFileSync(attributes, "utf8") : "";
        if (!current.split(/\r?\n/).includes(rule.trim())) {
          fs.writeFileSync(attributes, `${current}${current.endsWith("\n") || !current ? "" : "\n"}${rule}`);
        }
      }
      if (config.remote) await git.raw(["lfs", "pull"]);
    } catch (error) {
      if (config.lfs === "required") {
        throw new Error(`Git LFS operation failed: ${(error as Error).message}`);
      }
      // "auto" keeps working without git-lfs; assets are then stored as normal blobs.
    }
  }

  const runtime: RepoRuntime = {
    config,
    git,
    lastError: null,
    lastPullAt: null,
    lastPushAt: null,
    localCommit: null,
    conflict: null,
    nextPushRetryAt: null,
    pushAttempts: 0,
  };
  runtimes.set(config.name, runtime);
  return runtime;
}

async function commit(runtime: RepoRuntime, message: string): Promise<void> {
  await runtime.git.add(["-A"]);
  const status = await runtime.git.status();
  if (!status.files.length) return;
  await runtime.git.commit(message);
  runtime.localCommit = (await runtime.git.revparse(["HEAD"])).trim();
  if (getGitSettings().autoPush && runtime.config.remote) {
    await pushRuntime(runtime);
  }
}

function writeAtomically(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
}

interface GitSongAsset {
  id: string;
  kind: SongAssetKind;
  title: string;
  key: string | null;
  format: string;
  mime: string;
  path: string;
  sha256: string;
  bytes: number;
  pages: number | null;
  source: string | null;
  createdAt: string;
  createdBy: string | null;
}

function repoId(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]/g, "_");
}

function assetExtension(asset: { format?: string; path?: string; sha256?: string }): string {
  const fromFormat = asset.format ? `.${asset.format.replace(/^\./, "")}` : "";
  if (/^\.[a-z0-9]{1,10}$/i.test(fromFormat)) return fromFormat.toLowerCase();
  const fromPath = asset.path ? path.extname(asset.path) : "";
  return /^\.[a-z0-9]{1,10}$/i.test(fromPath) ? fromPath.toLowerCase() : ".bin";
}

function repoAssetPath(id: string, asset: { sha256: string; format?: string; path?: string }): string {
  return path.posix.join("assets", repoId(id), `${asset.sha256}${assetExtension(asset)}`);
}

function songAssets(id: string): GitSongAsset[] {
  return listAssets(id).map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    title: asset.title,
    key: asset.key,
    format: asset.format,
    mime: asset.mime,
    path: repoAssetPath(id, asset),
    sha256: asset.sha256,
    bytes: asset.bytes,
    pages: asset.pages,
    source: asset.source,
    createdAt: asset.createdAt,
    createdBy: asset.createdBy,
  }));
}

async function copySongAssetsToRepo(runtime: RepoRuntime, id: string): Promise<void> {
  const dir = path.join(runtime.config.path, "assets", repoId(id));
  const assets = listAssets(id);
  if (!assets.length) {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  const keep = new Set<string>();
  for (const asset of assets) {
    const found = getAsset(asset.id);
    if (!found || !fs.existsSync(found.absolutePath)) continue;
    const target = path.join(runtime.config.path, repoAssetPath(id, asset));
    keep.add(path.basename(target));
    if (!fs.existsSync(target) || fs.statSync(target).size !== asset.bytes) {
      await fsp.copyFile(found.absolutePath, target);
      await yieldToEventLoop();
    }
  }
  for (const name of fs.readdirSync(dir)) {
    if (!keep.has(name)) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

async function backfillSongAssets(runtime: RepoRuntime): Promise<void> {
  const dir = path.join(runtime.config.path, "assets");
  // Only migrate repositories created before assets lived in Git. After the
  // first pass the directory exists and normal song saves keep it current.
  if (fs.existsSync(dir)) return;
  const rows = db
    .prepare("SELECT DISTINCT song_id FROM song_assets ORDER BY song_id")
    .all() as Array<{ song_id: string }>;
  if (!rows.length) return;
  let written = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (index > 0 && index % 20 === 0) await yieldToEventLoop();
    const row = rows[index];
    const json = songJson(row.song_id);
    if (!json) continue;
    await copySongAssetsToRepo(runtime, row.song_id);
    writeAtomically(
      path.join(runtime.config.path, "songs", `${row.song_id}.json`),
      json,
    );
    written += 1;
  }
  if (written) await commit(runtime, `songs: add assets for ${written} songs`);
}

async function importSongAssets(
  runtime: RepoRuntime,
  songId: string,
  assets: z.infer<typeof songFileSchema>["assets"],
): Promise<number> {
  if (!assets?.length) return 0;
  const root = path.resolve(runtime.config.path, "assets");
  let imported = 0;
  for (let assetIndex = 0; assetIndex < assets.length; assetIndex += 1) {
    const asset = assets[assetIndex];
    if (assetIndex > 0) await yieldToEventLoop();
    const relative = asset.path.replace(/\\/g, "/");
    if (!relative || relative.startsWith("/") || relative.split("/").includes("..")) continue;
    const source = path.resolve(runtime.config.path, relative);
    if (!source.startsWith(`${root}${path.sep}`) || !fs.existsSync(source)) continue;
    const data = await fsp.readFile(source);
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (asset.sha256 && sha256 !== asset.sha256) continue;

    const extension = assetExtension({ ...asset, sha256 });
    const absolute = path.join(ASSETS_DIR, "songs", songId, `${sha256}${extension}`);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    if (!fs.existsSync(absolute)) await fsp.writeFile(absolute, data);
    const localPath = path.relative(DATA_DIR, absolute);

    const existing = db
      .prepare(
        `SELECT id, path FROM song_assets
          WHERE song_id = ? AND sha256 = ? AND kind = ? AND COALESCE(key, '') = ?
          LIMIT 1`,
      )
      .get(songId, sha256, asset.kind, asset.key ?? "") as
      | { id: string; path: string }
      | undefined;
    if (existing) {
      if (existing.path !== localPath) {
        db.prepare("UPDATE song_assets SET path = ?, bytes = ?, mime = ? WHERE id = ?").run(
          localPath,
          data.byteLength,
          asset.mime,
          existing.id,
        );
      }
      continue;
    }

    const id = db.prepare("SELECT id FROM song_assets WHERE id = ?").get(asset.id)
      ? randomUUID()
      : asset.id;
    db.prepare(
      `INSERT INTO song_assets
       (id, song_id, kind, title, key, format, mime, path, bytes, sha256, pages, source, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      songId,
      asset.kind,
      asset.title,
      asset.key ?? null,
      extension.slice(1),
      asset.mime,
      localPath,
      data.byteLength,
      sha256,
      asset.pages ?? null,
      asset.source ?? "git",
      asset.createdAt ?? new Date().toISOString(),
      asset.createdBy ?? null,
    );
    imported += 1;
  }
  return imported;
}

function songJson(id: string): string | null {
  const row = db.prepare("SELECT * FROM songs WHERE id = ?").get(id) as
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
        external_links_json: string | null;
        backing_track_path: string | null;
        backing_track_enabled: number;
        backing_track_video_mode: string | null;
        backing_track_start_seconds: number | null;
        backing_track_end_seconds: number | null;
        source: string;
        source_ref: string | null;
        approved_by: string | null;
        approved_at: string | null;
        priority: number;
        different_from_ids: string | null;
        archived_at: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  ensureSongVersion(id);
  const storedVersions = (
    db.prepare("SELECT versions_json FROM songs WHERE id = ?").get(id) as
      | { versions_json: string | null }
      | undefined
  )?.versions_json;
  const verseOrders = (
    db
      .prepare("SELECT name, order_text FROM song_verse_orders WHERE song_id = ? ORDER BY name COLLATE NOCASE")
      .all(id) as Array<{ name: string; order_text: string }>
  ).map((entry) => ({ name: entry.name, order: entry.order_text }));
  const alternativeIds = (
    db
      .prepare(
        "SELECT alternative_id FROM song_alternative_links WHERE song_id = ? ORDER BY created_at, alternative_id",
      )
      .all(id) as Array<{ alternative_id: string }>
  ).map((entry) => entry.alternative_id);
  return JSON.stringify(
    {
      schemaVersion: 2,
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
      songSelectInfo: row.songselect_info ?? null,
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
      source: row.source ?? "manual",
      sourceRef: row.source_ref ?? null,
      approvedBy: row.approved_by ?? null,
      approvedAt: row.approved_at ?? null,
      priority: row.priority ?? 0,
      differentFromIds: (() => {
        try {
          const parsed = JSON.parse(row.different_from_ids ?? "[]") as unknown;
          return Array.isArray(parsed)
            ? parsed.filter((id): id is string => typeof id === "string" && Boolean(id))
            : [];
        } catch {
          return [];
        }
      })(),
      alternativeIds,
      verseOrders,
      headVersionId:
        (
          db.prepare("SELECT head_version_id FROM songs WHERE id = ?").get(id) as
            | { head_version_id: string | null }
            | undefined
        )?.head_version_id ?? null,
      versions: parseSongVersions(storedVersions),
      assets: (() => {
        const assets = songAssets(id);
        return assets.length ? assets : undefined;
      })(),
      archivedAt: row.archived_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    null,
    2,
  );
}

async function writeSong(runtime: RepoRuntime, id: string): Promise<void> {
  const json = songJson(id);
  if (!json) return;
  await copySongAssetsToRepo(runtime, id);
  writeAtomically(path.join(runtime.config.path, "songs", `${id}.json`), json);
  await commit(runtime, `song: update ${id}`);
}

async function deleteSong(runtime: RepoRuntime, id: string): Promise<void> {
  let changed = false;
  const file = path.join(runtime.config.path, "songs", `${id}.json`);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    changed = true;
  }
  const assets = path.join(runtime.config.path, "assets", repoId(id));
  if (fs.existsSync(assets)) {
    fs.rmSync(assets, { recursive: true, force: true });
    changed = true;
  }
  if (changed) await commit(runtime, `song: delete ${id}`);
}

function findSong(item: SetlistManifest["items"][number]): { id: string } | null {
  if (item.songId) {
    const byId = db.prepare("SELECT id FROM songs WHERE id = ?").get(item.songId) as
      | { id: string }
      | undefined;
    if (byId) return byId;
  }
  if (item.song?.ccli) {
    const byCcli = db.prepare("SELECT id FROM songs WHERE ccli = ? LIMIT 1").get(item.song.ccli) as
      | { id: string }
      | undefined;
    if (byCcli) return byCcli;
  }
  const title = item.song?.title || item.title;
  const rows = db
    .prepare("SELECT id, author FROM songs WHERE lower(title) = lower(?)")
    .all(title) as Array<{ id: string; author: string | null }>;
  if (rows.length === 1) return rows[0];
  if (item.song?.author) {
    const found = rows.find(
      (row) =>
        (row.author ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") ===
        item.song!.author!.toLowerCase().replace(/[^a-z0-9]/g, ""),
    );
    if (found) return found;
  }
  return null;
}

function importSetlist(manifest: SetlistManifest): void {
  if (manifest.tarp) importTarpBundle(manifest.tarp);
  const id = manifest.setlist.id ?? `git-${Date.now()}`;
  const existing = db.prepare("SELECT id FROM setlists WHERE id = ?").get(id);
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
  const existingItems = existing
    ? (db
        .prepare(
          `SELECT id, position, kind, song_id, title, page_overrides_json
           FROM setlist_items WHERE setlist_id = ? ORDER BY position ASC, rowid ASC`,
        )
        .all(id) as Array<{
        id: string;
        position: number;
        kind: string;
        song_id: string | null;
        title: string;
        page_overrides_json: string | null;
      }>)
    : [];
  const existingById = new Map(existingItems.map((row) => [row.id, row]));
  const existingByPosition = new Map<number, (typeof existingItems)[number]>();
  for (const row of existingItems) {
    if (!existingByPosition.has(row.position)) existingByPosition.set(row.position, row);
  }
  if (existing) {
    db.prepare(
      `UPDATE setlists SET name = ?, service_date = ?, service_time = ?, notes = ?,
       external_links_json = ?, background_id = ?, stinger_id = ?,
       churchsuite_plan_id = ?, source = ?, churchsuite_sync = ?, archived_at = ?,
       updated_at = ? WHERE id = ?`,
    ).run(
      manifest.setlist.name,
      manifest.setlist.serviceDate,
      manifest.setlist.serviceTime ?? null,
      manifest.setlist.notes ?? null,
      serializeSongExternalLinks(manifest.setlist.externalLinks),
      manifest.setlist.backgroundId ?? null,
      manifest.setlist.stingerId ?? null,
      churchsuitePlanId,
      source,
      syncChurchSuite ? 1 : 0,
      manifest.setlist.archivedAt ?? null,
      now,
      id,
    );
    db.prepare("DELETE FROM setlist_items WHERE setlist_id = ?").run(id);
  } else {
    db.prepare(
      `INSERT INTO setlists
       (id, name, service_date, service_time, notes, external_links_json,
        background_id, stinger_id, churchsuite_plan_id, source, churchsuite_sync,
        archived_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      manifest.setlist.name,
      manifest.setlist.serviceDate,
      manifest.setlist.serviceTime ?? null,
      manifest.setlist.notes ?? null,
      serializeSongExternalLinks(manifest.setlist.externalLinks),
      manifest.setlist.backgroundId ?? null,
      manifest.setlist.stingerId ?? null,
      churchsuitePlanId,
      source,
      syncChurchSuite ? 1 : 0,
      manifest.setlist.archivedAt ?? null,
      now,
      now,
    );
  }

  const insert = db.prepare(
    `INSERT INTO setlist_items
     (id, setlist_id, position, kind, song_id, title, content, content_source,
      text_format, text_align, image_fit, rotation, background_id, stinger_id,
      stinger_overrides_json, key_override, transpose, max_lines, max_lines_override,
      page_splits_json, verse_order, song_version_id, external_links_override_json,
      backing_track_path, backing_track_enabled, backing_track_video_mode,
      backing_track_start_seconds, backing_track_end_seconds, backing_track_override,
      bible_reference_json, cached_pages_json, notes, page_overrides_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const usedItemIds = new Set<string>();
  for (const item of manifest.items) {
    let songId: string | null = null;
    let content = item.content ?? null;
    if (item.kind === "song") {
      const found = findSong(item);
      if (found) {
        songId = found.id;
      } else if (item.song?.lyrics) {
        songId = `git-${manifest.setlist.id}-${item.position}`;
        const exists = db.prepare("SELECT id FROM songs WHERE id = ?").get(songId);
        if (!exists) {
          const embeddedVersions = parseSongVersions(
            item.song.versions ? JSON.stringify(item.song.versions) : null,
          );
          db.prepare(
            `INSERT INTO songs
             (id, title, author, copyright, ccli, key, lyrics, verse_order,
              backing_track_path, backing_track_enabled, backing_track_video_mode,
              backing_track_start_seconds, backing_track_end_seconds,
              versions_json, head_version_id, source_format, source_path, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'git', NULL, ?, ?)`,
          ).run(
            songId,
            item.song.title,
            item.song.author ?? null,
            item.song.copyright ?? null,
            item.song.ccli ?? null,
            item.song.key ?? null,
            addDefaultVerseTags(item.song.lyrics),
            item.song.verseOrder ?? null,
            item.song.backingTrackPath?.trim() || null,
            item.song.backingTrackEnabled ? 1 : 0,
            item.song.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed",
            item.song.backingTrackStartSeconds ?? null,
            item.song.backingTrackEndSeconds ?? null,
            embeddedVersions.length ? JSON.stringify(embeddedVersions) : null,
            item.song.headVersionId ??
              embeddedVersions[embeddedVersions.length - 1]?.id ??
              null,
            now,
            now,
          );
        }
      } else {
        content = item.title;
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
    const positionMatch = existingByPosition.get(item.position);
    const matchingExisting =
      (item.id ? existingById.get(item.id) : undefined) ??
      (positionMatch &&
      positionMatch.kind === item.kind &&
      (positionMatch.song_id ?? null) === (songId ?? null) &&
      positionMatch.title === item.title
        ? positionMatch
        : undefined);
    let itemId =
      (item.id && !usedItemIds.has(item.id) ? item.id : undefined) ??
      matchingExisting?.id ??
      `git-item-${manifest.setlist.id}-${item.position}`;
    if (
      usedItemIds.has(itemId) ||
      db.prepare("SELECT setlist_id FROM setlist_items WHERE id = ?").get(itemId)
    ) {
      itemId = randomUUID();
    }
    usedItemIds.add(itemId);
    const pageOverrides = item.pageOverrides ?? null;
    const pageOverridesJson =
      pageOverrides && Object.keys(pageOverrides).length
        ? JSON.stringify(pageOverrides)
        : matchingExisting?.page_overrides_json ?? null;
    insert.run(
      itemId,
      id,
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
      pageOverridesJson,
    );
  }
}

async function importSongsFromRepo(runtime: RepoRuntime): Promise<number> {
  const dir = path.join(runtime.config.path, "songs");
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const names = fs.readdirSync(dir);
  for (let index = 0; index < names.length; index += 1) {
    if (index > 0) await yieldToEventLoop();
    const name = names[index];
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = songFileSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
      if (!parsed.success) continue;
      const song = parsed.data;
      const versionsJson = song.versions?.length ? JSON.stringify(song.versions) : null;
      const headVersionId = song.headVersionId ?? null;
      const existing = db.prepare("SELECT id FROM songs WHERE id = ?").get(song.id);
      if (existing) {
        db.prepare(
          `UPDATE songs SET title = ?, alternate_titles = ?, author = ?, copyright = ?, ccli = ?, key = ?, lyrics = ?,
             verse_order = ?, lyrics_markdown = ?, songselect_info = ?, external_links_json = ?,
             backing_track_path = ?, backing_track_enabled = ?, backing_track_video_mode = ?,
             backing_track_start_seconds = ?, backing_track_end_seconds = ?,
             source = COALESCE(?, source),
             source_ref = COALESCE(?, source_ref), approved_by = ?, approved_at = ?,
             priority = ?, different_from_ids = ?, archived_at = ?,
             versions_json = COALESCE(?, versions_json),
             head_version_id = COALESCE(?, head_version_id),
             updated_at = ? WHERE id = ?`,
        ).run(
          song.title,
          song.alternateTitles ?? null,
          song.author ?? null,
          song.copyright ?? null,
          song.ccli ?? null,
          song.key ?? null,
          addDefaultVerseTags(song.lyrics),
          song.verseOrder ?? null,
          song.lyricsMarkdown ? 1 : 0,
          song.songSelectInfo ?? null,
          serializeSongExternalLinks(song.externalLinks),
          song.backingTrackPath?.trim() || null,
          song.backingTrackEnabled ? 1 : 0,
          song.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed",
          song.backingTrackStartSeconds ?? null,
          song.backingTrackEndSeconds ?? null,
          song.source ?? null,
          song.sourceRef ?? null,
          song.approvedBy ?? null,
          song.approvedAt ?? null,
          song.priority ?? 0,
          JSON.stringify(song.differentFromIds ?? []),
          song.archivedAt ?? null,
          versionsJson,
          headVersionId,
          song.updatedAt ?? new Date().toISOString(),
          song.id,
        );
      } else {
        db.prepare(
          `INSERT INTO songs
           (id, title, alternate_titles, author, copyright, ccli, key, lyrics, verse_order,
            lyrics_markdown, songselect_info, external_links_json,
            backing_track_path, backing_track_enabled, backing_track_video_mode,
            backing_track_start_seconds, backing_track_end_seconds,
            source, source_ref, approved_by, approved_at, priority, different_from_ids,
            source_format, source_path, archived_at, versions_json, head_version_id,
            created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'git', NULL, ?, ?, ?, ?, ?)`,
        ).run(
          song.id,
          song.title,
          song.alternateTitles ?? null,
          song.author ?? null,
          song.copyright ?? null,
          song.ccli ?? null,
          song.key ?? null,
          addDefaultVerseTags(song.lyrics),
          song.verseOrder ?? null,
          song.lyricsMarkdown ? 1 : 0,
          song.songSelectInfo ?? null,
          serializeSongExternalLinks(song.externalLinks),
          song.backingTrackPath?.trim() || null,
          song.backingTrackEnabled ? 1 : 0,
          song.backingTrackVideoMode === "fullscreen" ? "fullscreen" : "boxed",
          song.backingTrackStartSeconds ?? null,
          song.backingTrackEndSeconds ?? null,
          song.source ?? "git",
          song.sourceRef ?? null,
          song.approvedBy ?? null,
          song.approvedAt ?? null,
          song.priority ?? 0,
          JSON.stringify(song.differentFromIds ?? []),
          song.archivedAt ?? null,
          versionsJson,
          headVersionId,
          song.createdAt ?? new Date().toISOString(),
          song.updatedAt ?? new Date().toISOString(),
        );
      }
      const linkNow = song.updatedAt ?? new Date().toISOString();
      db.transaction(() => {
        db.prepare(
          "DELETE FROM song_alternative_links WHERE song_id = ? OR alternative_id = ?",
        ).run(song.id, song.id);
        const insert = db.prepare(
          `INSERT OR IGNORE INTO song_alternative_links
             (song_id, alternative_id, created_at)
           VALUES (?, ?, ?)`,
        );
        const exists = db.prepare("SELECT 1 FROM songs WHERE id = ?");
        for (const alternativeId of song.alternativeIds ?? []) {
          if (!alternativeId || alternativeId === song.id) continue;
          if (!exists.get(alternativeId)) continue;
          insert.run(song.id, alternativeId, linkNow);
          insert.run(alternativeId, song.id, linkNow);
        }
      })();
      for (const verseOrder of song.verseOrders ?? []) {
        db.prepare(
          `INSERT INTO song_verse_orders (id, song_id, name, order_text, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(song_id, name) DO UPDATE SET order_text = excluded.order_text, updated_at = excluded.updated_at`,
        ).run(
          `git-vo-${song.id}-${verseOrder.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
          song.id,
          verseOrder.name,
          verseOrder.order,
          song.createdAt ?? new Date().toISOString(),
          song.updatedAt ?? new Date().toISOString(),
        );
      }
      await importSongAssets(runtime, song.id, song.assets);
      count += 1;
    } catch {
      // Ignore invalid files; they remain in the repo for inspection.
    }
  }
  return count;
}

async function importSetlistsFromRepo(runtime: RepoRuntime): Promise<number> {
  const dir = path.join(runtime.config.path, "setlists");
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const names = fs.readdirSync(dir);
  for (let index = 0; index < names.length; index += 1) {
    if (index > 0) await yieldToEventLoop();
    const name = names[index];
    if (!name.endsWith(".json")) continue;
    try {
      const parsed = parseSetlistFile(fs.readFileSync(path.join(dir, name)), name);
      importSetlist(parsed.manifest);
      count += 1;
    } catch {
      // Ignore invalid files.
    }
  }
  return count;
}

async function importTarpFromRepo(runtime: RepoRuntime): Promise<number> {
  const themeDir = path.join(runtime.config.path, "tarp", "themes");
  const presentationDir = path.join(runtime.config.path, "tarp", "presentations");
  const themes: unknown[] = [];
  const presentations: unknown[] = [];
  for (const [dir, target] of [
    [themeDir, themes],
    [presentationDir, presentations],
  ] as const) {
    if (!fs.existsSync(dir)) continue;
    const names = fs.readdirSync(dir);
    for (let index = 0; index < names.length; index += 1) {
      if (index > 0) await yieldToEventLoop();
      const name = names[index];
      if (!name.endsWith(".json")) continue;
      try {
        target.push(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")));
      } catch {
        // Ignore malformed files; they remain in the repository.
      }
    }
  }
  if (!themes.length && !presentations.length) return 0;
  importTarpBundle({ themes, presentations });
  return themes.length + presentations.length;
}

async function exportAllTarp(runtime: RepoRuntime): Promise<void> {
  const bundle = exportTarpBundle();
  const themeDir = path.join(runtime.config.path, "tarp", "themes");
  const presentationDir = path.join(runtime.config.path, "tarp", "presentations");
  fs.mkdirSync(themeDir, { recursive: true });
  fs.mkdirSync(presentationDir, { recursive: true });

  const themeFiles = new Set((bundle.themes ?? []).map((theme) => `${theme.id}.json`));
  const presentationFiles = new Set(
    (bundle.presentations ?? []).map((presentation) => `${presentation.id}.json`),
  );
  for (const name of fs.readdirSync(themeDir)) {
    if (name.endsWith(".json") && !themeFiles.has(name)) fs.unlinkSync(path.join(themeDir, name));
  }
  for (const name of fs.readdirSync(presentationDir)) {
    if (name.endsWith(".json") && !presentationFiles.has(name)) {
      fs.unlinkSync(path.join(presentationDir, name));
    }
  }

  for (const theme of bundle.themes ?? []) {
    writeAtomically(path.join(themeDir, `${theme.id}.json`), tarpThemeFile(theme));
  }
  for (const presentation of bundle.presentations ?? []) {
    writeAtomically(
      path.join(presentationDir, `${presentation.id}.json`),
      tarpPresentationFile(presentation),
    );
  }
  await commit(
    runtime,
    `tarp: export ${bundle.presentations?.length ?? 0} presentations`,
  );
}

function importSharedSettingsFromRepo(runtime: RepoRuntime): void {
  const shared = readSharedSettings(runtime.config.path);
  if (
    shared.appSettings ||
    shared.displayConfig ||
    shared.backgroundColors ||
    shared.outputs ||
    shared.adapters
  ) {
    try {
      applySharedSettings(shared);
      live.updateDisplayConfig(getDisplayConfig());
      reloadMqttBridge();
    } catch (error) {
      console.error(
        `[sm] Could not apply shared settings: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

async function exportSharedSettings(runtime: RepoRuntime): Promise<void> {
  const file = sharedSettingsPath(runtime.config.path);
  const legacyFile = legacyFontSettingsPath(runtime.config.path);
  const existing = readSharedSettings(runtime.config.path);
  const merged = mergeSharedFonts(existing.fonts, localDownloadedFonts());
  const adapters = mergeSharedAdapterSettings(
    existing.adapters,
    localSharedAdapterSettings(),
  );
  const payload = sharedSettingsPayload(
    merged,
    getAppSettings(),
    getDisplayConfig(),
    getBackgroundColors(),
    sharedDisplayOutputs(),
    adapters,
  );
  const unchanged =
    fs.existsSync(file) &&
    existing.appSettings !== null &&
    existing.displayConfig !== null &&
    existing.backgroundColors !== null &&
    existing.outputs !== null &&
    sharedSettingsEqual(
      sharedSettingsPayload(
        existing.fonts,
        existing.appSettings,
        existing.displayConfig,
        existing.backgroundColors,
        existing.outputs,
        existing.adapters ?? {},
      ),
      payload,
    );
  if (unchanged) {
    if (fs.existsSync(legacyFile)) {
      fs.unlinkSync(legacyFile);
      await commit(runtime, "settings: migrate shared settings file");
    }
    return;
  }
  writeAtomically(file, sharedSettingsJson(merged));
  if (fs.existsSync(legacyFile)) fs.unlinkSync(legacyFile);
  await commit(runtime, `settings: update shared configuration (${merged.length} fonts)`);
}

async function pullRuntime(runtime: RepoRuntime): Promise<boolean> {
  if (!runtime.config.remote) return false;
  const before = (await runtime.git.revparse(["HEAD"]).catch(() => "")).trim();
  try {
    await runtime.git.raw(["fetch", "origin", runtime.config.branch]);
    const mergeMode = getGitSettings().mergeMode;
    await runtime.git.raw([
      "pull",
      mergeMode === "merge" ? "--no-rebase" : "--ff-only",
      "origin",
      runtime.config.branch,
    ]);
    runtime.lastPullAt = new Date().toISOString();
    runtime.lastError = null;
    runtime.conflict = null;
  } catch (error) {
    const message = (error as Error).message;
    if (message.includes("couldn't find remote ref")) {
      runtime.lastError = null;
      return false;
    }
    runtime.lastError = `Pull failed: ${safeError(error, runtime.config.remote)}`;
    await captureConflict(runtime, "pull", error);
    return false;
  }
  const after = (await runtime.git.revparse(["HEAD"]).catch(() => "")).trim();
  return Boolean(after && after !== before);
}

async function refreshRepoData(runtime: RepoRuntime): Promise<void> {
  if (runtime.config.name === "songs") {
    await importSongsFromRepo(runtime);
    await backfillSongAssets(runtime);
  }
  if (runtime.config.name === "setlists") {
    importSharedSettingsFromRepo(runtime);
    await importTarpFromRepo(runtime);
    await importSetlistsFromRepo(runtime);
  }
  if (runtime.config.name === "bibles") {
    const hasFiles =
      fs.existsSync(runtime.config.path) &&
      fs.readdirSync(runtime.config.path).some((name) => /\.(sqlite3?|db|json)$/i.test(name));
    if (hasFiles) {
      setBibleDir(runtime.config.path);
      reloadBibleCatalog();
    }
  }
}

export async function syncGitFromRemotes(): Promise<void> {
  if (!GIT_ENABLED) return;
  for (const runtime of runtimes.values()) {
    const changed = await pullRuntime(runtime);
    if (changed && !runtime.conflict) await refreshRepoData(runtime);
  }
}

function repoRuntime(name: string): RepoRuntime {
  const runtime = runtimes.get(name);
  if (!runtime) throw new Error(`Unknown Git repository: ${name}`);
  return runtime;
}

export async function pullGitRepo(name: string): Promise<void> {
  const runtime = repoRuntime(name);
  await serial(async () => {
    const changed = await pullRuntime(runtime);
    if (changed && !runtime.conflict) await refreshRepoData(runtime);
  });
}

async function pushRuntime(runtime: RepoRuntime): Promise<void> {
  if (!runtime.config.remote) return;
  try {
    await runtime.git.raw(["push", "origin", runtime.config.branch]);
    runtime.lastPushAt = new Date().toISOString();
    runtime.lastError = null;
    runtime.conflict = null;
    runtime.nextPushRetryAt = null;
    runtime.pushAttempts = 0;
  } catch (error) {
    runtime.lastError = `Push failed: ${safeError(error, runtime.config.remote)}`;
    await captureConflict(runtime, "push", error);
    if (runtime.conflict) {
      runtime.nextPushRetryAt = null;
      runtime.pushAttempts = 0;
    } else {
      runtime.pushAttempts += 1;
      runtime.nextPushRetryAt = new Date(
        Date.now() + gitPushRetryDelayMs(runtime.pushAttempts),
      ).toISOString();
    }
  }
}

export async function pushGitRepo(name: string): Promise<void> {
  const runtime = repoRuntime(name);
  await serial(() => pushRuntime(runtime));
}

export interface SetlistConflictCopy {
  id: string;
  name: string;
  sourcePath: string;
}

export interface SetlistConflictCopyResult {
  copies: SetlistConflictCopy[];
  resolved: boolean;
}

export interface SongConflictCopy {
  id: string;
  title: string;
  sourcePath: string;
}

export interface SongConflictCopyResult {
  copies: SongConflictCopy[];
  resolved: boolean;
}

async function finishConflictResolution(
  runtime: RepoRuntime,
  message: string,
): Promise<boolean> {
  await runtime.git.add(["-A"]);
  const status = await runtime.git.status();
  if (status.files.length) {
    await runtime.git.commit(message);
  }
  const branch = runtime.config.branch;
  await runtime.git.raw(["fetch", "origin", branch]);
  try {
    await runtime.git.raw(["merge", "--no-edit", `origin/${branch}`]);
  } catch (error) {
    await runtime.git.raw(["merge", "--abort"]).catch(() => undefined);
    runtime.lastError = `Merge failed: ${safeError(error, runtime.config.remote)}`;
    await captureConflict(runtime, "pull", error);
    throw new Error(runtime.lastError);
  }
  runtime.localCommit = (await runtime.git.revparse(["HEAD"])).trim() || null;
  runtime.lastError = null;
  runtime.conflict = null;
  await refreshRepoData(runtime);
  await pushRuntime(runtime);
  return !runtime.conflict;
}

export async function createSongConflictCopies(
  name: string,
): Promise<SongConflictCopyResult> {
  const runtime = repoRuntime(name);
  if (runtime.config.name !== "songs") {
    throw new Error("Song conflict copies are only available for the songs repository");
  }
  const conflict = runtime.conflict;
  if (!conflict) throw new Error("There is no active Git conflict");
  if (conflict.kind !== "push") {
    throw new Error("Conflict copies are only available for push conflicts");
  }
  const songPattern = /^songs\/[^/]+\.json$/;
  const assetPattern = /^assets\//;
  const songPaths = conflict.paths.filter((entry) => songPattern.test(entry));
  const sharedPaths = conflict.paths.filter((entry) => assetPattern.test(entry));
  const unknownPaths = conflict.paths.filter(
    (entry) => !songPattern.test(entry) && !assetPattern.test(entry),
  );
  if (unknownPaths.length) {
    throw new Error(
      `Resolve unknown paths first: ${unknownPaths.slice(0, 5).join(", ")}`,
    );
  }
  const branch = runtime.config.branch;
  return serial(async () => {
    const copies: SongConflictCopy[] = [];
    for (const sourcePath of songPaths) {
      const localPath = path.join(runtime.config.path, sourcePath);
      if (!fs.existsSync(localPath)) continue;
      try {
        await runtime.git.raw(["cat-file", "-e", `origin/${branch}:${sourcePath}`]);
      } catch {
        continue;
      }
      let song: z.infer<typeof songFileSchema>;
      try {
        const parsed = songFileSchema.safeParse(JSON.parse(fs.readFileSync(localPath, "utf8")));
        if (!parsed.success) continue;
        song = parsed.data;
      } catch {
        continue;
      }
      const id = randomUUID();
      const title = `${song.title} (conflict copy)`;
      const root = path.resolve(runtime.config.path, "assets");
      const assets = (song.assets ?? []).map((asset) => {
        const relative = asset.path.replace(/\\/g, "/");
        const source = path.resolve(runtime.config.path, relative);
        if (!source.startsWith(`${root}${path.sep}`) || !fs.existsSync(source)) return asset;
        const newPath = path.posix.join(
          "assets",
          repoId(id),
          path.posix.basename(relative),
        );
        const target = path.join(runtime.config.path, newPath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(source, target);
        return { ...asset, path: newPath };
      });
      const copy = {
        ...song,
        id,
        title,
        differentFromIds: [],
        alternativeIds: [],
        assets,
      };
      writeAtomically(
        path.join(runtime.config.path, "songs", `${id}.json`),
        `${JSON.stringify(copy, null, 2)}\n`,
      );
      copies.push({ id, title, sourcePath });
      await runtime.git.raw(["checkout", `origin/${branch}`, "--", sourcePath]);
      try {
        await runtime.git.raw(["checkout", `origin/${branch}`, "--", `assets/${repoId(song.id)}`]);
      } catch {
        // The remote song may not have any assets.
      }
    }
    for (const sharedPath of sharedPaths) {
      await runtime.git
        .raw(["checkout", `origin/${branch}`, "--", sharedPath])
        .catch(() => undefined);
    }
    if (!copies.length) {
      throw new Error("No conflicting songs could be copied");
    }
    const resolved = await finishConflictResolution(
      runtime,
      "songs: preserve conflict copies",
    );
    return { copies, resolved };
  });
}

export async function createSetlistConflictCopies(
  name: string,
): Promise<SetlistConflictCopyResult> {
  const runtime = repoRuntime(name);
  if (runtime.config.name !== "setlists") {
    throw new Error("Conflict copies are only available for the setlists repository");
  }
  const conflict = runtime.conflict;
  if (!conflict) throw new Error("There is no active Git conflict");
  if (conflict.kind !== "push") {
    throw new Error("Conflict copies are only available for push conflicts");
  }
  const setlistPattern = /^setlists\/[^/]+\.json$/;
  const sharedPattern = /^(settings|tarp)\//;
  const setlistPaths = conflict.paths.filter((entry) => setlistPattern.test(entry));
  const sharedPaths = conflict.paths.filter((entry) => sharedPattern.test(entry));
  const unknownPaths = conflict.paths.filter(
    (entry) => !setlistPattern.test(entry) && !sharedPattern.test(entry),
  );
  if (unknownPaths.length) {
    throw new Error(
      `Resolve unknown paths first: ${unknownPaths.slice(0, 5).join(", ")}`,
    );
  }
  const branch = runtime.config.branch;
  return serial(async () => {
    const copies: SetlistConflictCopy[] = [];
    for (const sourcePath of setlistPaths) {
      const localPath = path.join(runtime.config.path, sourcePath);
      if (!fs.existsSync(localPath)) continue;
      try {
        await runtime.git.raw(["cat-file", "-e", `origin/${branch}:${sourcePath}`]);
      } catch {
        // The file only exists locally; the merge will preserve it.
        continue;
      }
      let manifest: SetlistManifest;
      try {
        manifest = parseSetlistFile(fs.readFileSync(localPath), path.basename(sourcePath)).manifest;
      } catch {
        continue;
      }
      const id = randomUUID();
      const name = `${manifest.setlist.name} (conflict copy)`;
      const copy: SetlistManifest = {
        ...manifest,
        exportedAt: new Date().toISOString(),
        setlist: {
          ...manifest.setlist,
          id,
          name,
          churchsuitePlanId: null,
          source: "manual",
          syncChurchSuite: false,
        },
      };
      writeAtomically(
        path.join(runtime.config.path, "setlists", `${id}.json`),
        `${JSON.stringify(copy, null, 2)}\n`,
      );
      importSetlist(copy);
      copies.push({ id, name, sourcePath });
      await runtime.git.raw(["checkout", `origin/${branch}`, "--", sourcePath]);
    }
    for (const sharedPath of sharedPaths) {
      await runtime.git
        .raw(["checkout", `origin/${branch}`, "--", sharedPath])
        .catch(() => undefined);
    }
    if (!copies.length) {
      throw new Error("No conflicting setlists could be copied");
    }
    const resolved = await finishConflictResolution(
      runtime,
      "setlists: preserve conflict copies",
    );
    return { copies, resolved };
  });
}

export async function takeRemoteSharedFiles(name: string): Promise<boolean> {
  const runtime = repoRuntime(name);
  if (runtime.config.name !== "setlists" && runtime.config.name !== "songs") {
    throw new Error("Shared files are stored in the songs or setlists repository");
  }
  const conflict = runtime.conflict;
  if (!conflict) throw new Error("There is no active Git conflict");
  if (conflict.kind !== "push") {
    throw new Error("Taking remote shared files is only available for push conflicts");
  }
  const sharedPattern =
    runtime.config.name === "songs" ? /^assets\// : /^(settings|tarp)\//;
  const otherPaths = conflict.paths.filter((entry) => !sharedPattern.test(entry));
  if (otherPaths.length) {
    throw new Error(
      `Resolve content paths first: ${otherPaths.slice(0, 5).join(", ")}`,
    );
  }
  const branch = runtime.config.branch;
  return serial(async () => {
    for (const sourcePath of conflict.paths) {
      await runtime.git.raw(["checkout", `origin/${branch}`, "--", sourcePath]);
    }
    return finishConflictResolution(
      runtime,
      "shared: take remote settings and Tarp files",
    );
  });
}

export async function resolveGitConflict(
  name: string,
  action:
    | "pull"
    | "retry"
    | "discard-local"
    | "conflict-copy"
    | "take-remote",
): Promise<void> {
  const runtime = repoRuntime(name);
  if (action === "conflict-copy") {
    if (runtime.config.name === "songs") {
      await createSongConflictCopies(name);
    } else {
      await createSetlistConflictCopies(name);
    }
    return;
  }
  if (action === "take-remote") {
    await takeRemoteSharedFiles(name);
    return;
  }
  if (action === "retry") {
    await pushGitRepo(name);
    return;
  }
  if (action === "pull") {
    await pullGitRepo(name);
    return;
  }
  if (!runtime.config.remote) {
    throw new Error("This repository has no remote to pull from");
  }
  await serial(async () => {
    await runtime.git.raw(["fetch", "origin", runtime.config.branch]);
    await runtime.git.raw(["reset", "--hard", `origin/${runtime.config.branch}`]);
    runtime.localCommit = (await runtime.git.revparse(["HEAD"])).trim() || null;
    runtime.lastError = null;
    runtime.conflict = null;
    runtime.lastPullAt = new Date().toISOString();
    await refreshRepoData(runtime);
  });
}

export function configureGitAutoSync(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
  if (!GIT_ENABLED) return;
  const interval = getGitSettings().pullIntervalSeconds;
  if (interval > 0) {
    timer = setInterval(() => {
      void syncGitFromRemotes().catch(() => undefined);
    }, interval * 1000);
    timer.unref();
  }
  retryTimer = setInterval(() => {
    const now = Date.now();
    for (const runtime of runtimes.values()) {
      if (runtime.conflict || !runtime.nextPushRetryAt) continue;
      if (new Date(runtime.nextPushRetryAt).getTime() > now) continue;
      void serial(() => pushRuntime(runtime)).catch(() => undefined);
    }
  }, 30_000);
  retryTimer.unref();
}

export async function initializeGitStorage(): Promise<void> {
  if (!GIT_ENABLED) return;
  try {
    await serial(async () => {
      for (const config of Object.values(GIT_REPOS)) {
        try {
          const runtime = await ensureRepo(config);
          await pullRuntime(runtime);

          if (config.name === "songs") {
            const dir = path.join(config.path, "songs");
            const hasFiles = fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.endsWith(".json"));
            if (hasFiles) await importSongsFromRepo(runtime);
            else await exportAllSongs(runtime);
            await backfillSongAssets(runtime);
          }
          if (config.name === "setlists") {
            importSharedSettingsFromRepo(runtime);
            await importTarpFromRepo(runtime);
            const dir = path.join(config.path, "setlists");
            const hasFiles = fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.endsWith(".json"));
            if (hasFiles) await importSetlistsFromRepo(runtime);
            else await exportAllSetlists(runtime);
            await exportAllTarp(runtime);
            await exportSharedSettings(runtime);
          }
          if (config.name === "bibles") {
            const hasFiles =
              fs.existsSync(config.path) &&
              fs.readdirSync(config.path).some((name) => /\.(sqlite3?|db|json)$/i.test(name));
            if (hasFiles) {
              setBibleDir(config.path);
              reloadBibleCatalog();
            }
          }
        } catch (error) {
          const existing = runtimes.get(config.name);
          if (existing) existing.lastError = safeError(error, config.remote);
          // eslint-disable-next-line no-console
          console.warn(`[sm] Git repository ${config.name} unavailable: ${safeError(error, config.remote)}`);
        }
      }
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(`[sm] Git storage disabled: ${(error as Error).message}`);
  }

  configureGitAutoSync();
}

async function exportAllSongs(runtime: RepoRuntime): Promise<void> {
  const rows = db.prepare("SELECT id FROM songs ORDER BY title COLLATE NOCASE").all() as Array<{ id: string }>;
  const keepIds = new Set(rows.map((row) => repoId(row.id)));
  for (let index = 0; index < rows.length; index += 1) {
    if (index > 0) await yieldToEventLoop();
    const row = rows[index];
    const json = songJson(row.id);
    if (!json) continue;
    await copySongAssetsToRepo(runtime, row.id);
    writeAtomically(path.join(runtime.config.path, "songs", `${row.id}.json`), json);
  }
  const assetsDir = path.join(runtime.config.path, "assets");
  if (fs.existsSync(assetsDir)) {
    for (const name of fs.readdirSync(assetsDir)) {
      if (!keepIds.has(name)) fs.rmSync(path.join(assetsDir, name), { recursive: true, force: true });
    }
  }
  await commit(runtime, `songs: export ${rows.length} songs`);
}

async function exportAllSetlists(runtime: RepoRuntime): Promise<void> {
  const rows = db.prepare("SELECT id FROM setlists").all() as Array<{ id: string }>;
  for (let index = 0; index < rows.length; index += 1) {
    if (index > 0) await yieldToEventLoop();
    const row = rows[index];
    const manifest = buildSetlistExport(row.id, false).manifest;
    writeAtomically(
      path.join(runtime.config.path, "setlists", `${row.id}.json`),
      JSON.stringify(manifest, null, 2),
    );
  }
  await commit(runtime, `setlists: export ${rows.length} set lists`);
}

export async function saveSongToGit(id: string): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("songs");
  if (!runtime) return;
  await serial(() => writeSong(runtime, id));
}

export async function saveSongsForSetlistToGit(setlistId: string): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("songs");
  if (!runtime) return;
  const rows = db
    .prepare(
      "SELECT DISTINCT song_id FROM setlist_items WHERE setlist_id = ? AND song_id IS NOT NULL",
    )
    .all(setlistId) as Array<{ song_id: string }>;
  for (const row of rows) {
    await saveSongToGit(row.song_id);
  }
}

export async function deleteSongFromGit(id: string): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("songs");
  if (!runtime) return;
  await serial(() => deleteSong(runtime, id));
}

export async function deleteSongsFromGit(ids: string[]): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave || !ids.length) return;
  const runtime = runtimes.get("songs");
  if (!runtime) return;
  await serial(async () => {
    let removed = 0;
    for (const id of ids) {
      const file = path.join(runtime.config.path, "songs", `${id}.json`);
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed += 1;
      }
      const assets = path.join(runtime.config.path, "assets", repoId(id));
      if (fs.existsSync(assets)) {
        fs.rmSync(assets, { recursive: true, force: true });
        removed += 1;
      }
    }
    if (removed) await commit(runtime, `songs: delete ${removed}`);
  });
}

export async function saveSetlistToGit(id: string): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("setlists");
  if (!runtime) return;
  const manifest = buildSetlistExport(id, false).manifest;
  await serial(async () => {
    writeAtomically(
      path.join(runtime.config.path, "setlists", `${id}.json`),
      JSON.stringify(manifest, null, 2),
    );
    await commit(runtime, `setlist: update ${id}`);
  });
}

export async function deleteSetlistFromGit(id: string): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("setlists");
  if (!runtime) return;
  await serial(async () => {
    const file = path.join(runtime.config.path, "setlists", `${id}.json`);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      await commit(runtime, `setlist: delete ${id}`);
    }
  });
}

export async function saveTarpLibraryToGit(): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("setlists");
  if (!runtime) return;
  await serial(() => exportAllTarp(runtime));
}

export async function saveSharedSettingsToGit(): Promise<void> {
  if (!GIT_ENABLED || !getGitSettings().autoSave) return;
  const runtime = runtimes.get("setlists");
  if (!runtime) return;
  await serial(() => exportSharedSettings(runtime));
}

export async function saveSharedLayoutToGit(config: LayoutConfig): Promise<void> {
  const runtime = runtimes.get("setlists");
  if (!runtime) throw new Error("Shared layout storage is not available");
  const file = path.join(runtime.config.path, SHARED_LAYOUT_RELATIVE_PATH);
  await serial(async () => {
    writeAtomically(file, `${JSON.stringify(config, null, 2)}\n`);
    await commit(runtime, "layout: update shared navigation layout");
  });
}

export async function exportAllToGit(): Promise<void> {
  const songs = runtimes.get("songs");
  const setlists = runtimes.get("setlists");
  if (songs) await serial(() => exportAllSongs(songs));
  if (setlists) await serial(() => exportAllSetlists(setlists));
  if (setlists) await serial(() => exportAllTarp(setlists));
  if (setlists) await serial(() => exportSharedSettings(setlists));
}

export async function pushGit(): Promise<void> {
  for (const runtime of runtimes.values()) {
    await pushRuntime(runtime);
  }
}

export function gitConflicts(): GitConflict[] {
  return [...runtimes.values()]
    .map((runtime) => runtime.conflict)
    .filter((conflict): conflict is GitConflict => Boolean(conflict));
}

export function gitStatus(): Array<Record<string, unknown>> {
  const settings = getGitSettings();
  return [...runtimes.values()].map((runtime) => ({
    name: runtime.config.name,
    path: runtime.config.path,
    remote: redactRemote(runtime.config.remote),
    branch: runtime.config.branch,
    optional: runtime.config.optional,
    lfs: runtime.config.lfs,
    autoSave: settings.autoSave,
    autoPush: settings.autoPush,
    lastPullAt: runtime.lastPullAt,
    lastPushAt: runtime.lastPushAt,
    localCommit: runtime.localCommit,
    error: runtime.lastError,
    conflict: runtime.conflict,
    nextPushRetryAt: runtime.nextPushRetryAt,
    pushAttempts: runtime.pushAttempts,
  }));
}

export function shutdownGit(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
}
