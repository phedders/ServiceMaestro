import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { VideoAsset } from "@sm/shared";
import { VIDEOS_DIR } from "./config.js";

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/x-m4v",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".ogg": "video/ogg",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".wmv": "video/x-ms-wmv",
  ".avi": "video/x-msvideo",
  ".mts": "video/mp2t",
  ".m2ts": "video/mp2t",
  ".ts": "video/mp2t",
};

// Chromium can play these directly. MPEG-2, WMV and AVI are listed so they can
// be managed, but need ffmpeg conversion before a browser display can use them.
const PLAYABLE_EXTENSIONS = new Set([
  ".mp4",
  ".m4v",
  ".webm",
  ".ogv",
  ".ogg",
  ".mov",
  ".mkv",
]);

function isPlayable(extension: string): boolean {
  return PLAYABLE_EXTENSIONS.has(extension);
}

fs.mkdirSync(VIDEOS_DIR, { recursive: true });

function cleanRelative(value: string): string {
  const normalized = value.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = normalized.split("/").filter((part) => part && part !== "." && part !== "..");
  return parts.join("/");
}

export function resolveVideo(relative: string): string | null {
  const clean = cleanRelative(relative);
  if (!clean) return null;
  const absolute = path.resolve(VIDEOS_DIR, clean);
  if (!absolute.startsWith(`${path.resolve(VIDEOS_DIR)}${path.sep}`)) return null;
  return absolute;
}

export function listVideos(query?: string): VideoAsset[] {
  const q = query?.trim().toLowerCase();
  const results: VideoAsset[] = [];

  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      const extension = path.extname(entry.name).toLowerCase();
      const mime = MIME_BY_EXT[extension];
      if (!mime) continue;
      const relative = path.relative(VIDEOS_DIR, absolute).split(path.sep).join("/");
      if (q && !relative.toLowerCase().includes(q)) continue;
      const stat = fs.statSync(absolute);
      results.push({
        path: relative,
        name: path.basename(relative),
        folder: path.dirname(relative) === "." ? "" : path.dirname(relative),
        mime,
        bytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        url: `/display/videos/file?path=${encodeURIComponent(relative)}`,
        playable: isPlayable(extension),
      });
    }
  };

  walk(VIDEOS_DIR);
  return results.sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: "base" }));
}

function safeFilename(filename: string): string {
  const extension = path.extname(filename).toLowerCase();
  const base = path
    .basename(filename, extension)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || "video";
  return `${base}${extension}`;
}

export async function saveVideo(input: {
  stream: Readable;
  filename: string;
  folder?: string;
}): Promise<VideoAsset> {
  const extension = path.extname(input.filename).toLowerCase();
  const mime = MIME_BY_EXT[extension];
  if (!mime) {
    throw new Error("Unsupported video type. Use MP4, M4V, WebM, OGV or MOV.");
  }
  const folder = cleanRelative(input.folder ?? "");
  const directory = folder ? path.join(VIDEOS_DIR, folder) : VIDEOS_DIR;
  fs.mkdirSync(directory, { recursive: true });

  const safe = safeFilename(input.filename);
  const base = path.basename(safe, extension);
  let filename = safe;
  let counter = 1;
  while (fs.existsSync(path.join(directory, filename))) {
    filename = `${base}-${counter}${extension}`;
    counter += 1;
  }
  const absolute = path.join(directory, filename);
  await pipeline(input.stream, fs.createWriteStream(absolute));
  const stat = fs.statSync(absolute);
  const relative = path.relative(VIDEOS_DIR, absolute).split(path.sep).join("/");
  return {
    path: relative,
    name: filename,
    folder,
    mime,
    bytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    url: `/display/videos/file?path=${encodeURIComponent(relative)}`,
    playable: isPlayable(extension),
  };
}

export function deleteVideo(relative: string): boolean {
  const absolute = resolveVideo(relative);
  if (!absolute || !fs.existsSync(absolute)) return false;
  fs.unlinkSync(absolute);
  let directory = path.dirname(absolute);
  const root = path.resolve(VIDEOS_DIR);
  while (directory.startsWith(root) && directory !== root) {
    if (fs.readdirSync(directory).length > 0) break;
    fs.rmdirSync(directory);
    directory = path.dirname(directory);
  }
  return true;
}

export function videoMime(relative: string): string {
  return MIME_BY_EXT[path.extname(relative).toLowerCase()] ?? "application/octet-stream";
}
