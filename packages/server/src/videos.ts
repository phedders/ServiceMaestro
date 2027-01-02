import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { promisify } from "node:util";
import type { VideoAsset } from "@sm/shared";
import { VIDEOS_DIR } from "./config.js";

const execFileAsync = promisify(execFile);
const AUDIO_EXTRACT_PREFIX = ".sm-audio-";

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".m4v": "video/x-m4v",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".ogg": "audio/ogg",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mpeg": "video/mpeg",
  ".mpg": "video/mpeg",
  ".wmv": "video/x-ms-wmv",
  ".avi": "video/x-msvideo",
  ".mts": "video/mp2t",
  ".m2ts": "video/mp2t",
  ".ts": "video/mp2t",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".oga": "audio/ogg",
  ".flac": "audio/flac",
  ".opus": "audio/ogg",
};

const AUDIO_EXTENSIONS = new Set([".mp3", ".m4a", ".aac", ".wav", ".ogg", ".oga", ".flac", ".opus"]);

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
  return PLAYABLE_EXTENSIONS.has(extension) || AUDIO_EXTENSIONS.has(extension);
}

fs.mkdirSync(VIDEOS_DIR, { recursive: true });
cleanupStaleAudioTemps(VIDEOS_DIR);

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

function uniqueFilename(directory: string, base: string, extension: string): string {
  let filename = `${base}${extension}`;
  let counter = 1;
  while (fs.existsSync(path.join(directory, filename))) {
    filename = `${base}-${counter}${extension}`;
    counter += 1;
  }
  return filename;
}

function buildAsset(absolute: string, folder: string): VideoAsset {
  const extension = path.extname(absolute).toLowerCase();
  const mime = MIME_BY_EXT[extension] ?? "application/octet-stream";
  const stat = fs.statSync(absolute);
  const filename = path.basename(absolute);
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

function ffmpegPath(): string {
  return process.env.SM_FFMPEG_PATH?.trim() || "ffmpeg";
}

function extractErrorSummary(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3)
    .join(" ")
    .slice(0, 1000);
}

async function extractAudioOnly(
  sourceAbsolute: string,
  targetDirectory: string,
  base: string,
  tempId: string,
): Promise<string> {
  const tempOutput = path.join(targetDirectory, `${AUDIO_EXTRACT_PREFIX}extract-${tempId}.m4a`);
  try {
    try {
      await execFileAsync(
        ffmpegPath(),
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-y",
          "-i",
          sourceAbsolute,
          "-map",
          "0:a:0",
          "-vn",
          "-sn",
          "-dn",
          "-map_metadata",
          "-1",
          "-c:a",
          "aac",
          "-b:a",
          "192k",
          "-ac",
          "2",
          "-movflags",
          "+faststart",
          tempOutput,
        ],
        { maxBuffer: 4 * 1024 * 1024 },
      );
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & {
        stderr?: string | Buffer;
        killed?: boolean;
        signal?: string;
      };
      if (failure.code === "ENOENT") {
        throw new Error("FFmpeg is not installed on the server");
      }
      const stderr =
        typeof failure.stderr === "string"
          ? failure.stderr
          : Buffer.isBuffer(failure.stderr)
            ? failure.stderr.toString("utf8")
            : "";
      if (
        /matches no streams|no audio|does not contain any stream|output file.*does not contain any stream/i.test(
          stderr,
        )
      ) {
        throw new Error("The selected video has no audio track to extract.");
      }
      const summary = extractErrorSummary(stderr);
      throw new Error(
        `Could not extract audio${summary ? `: ${summary}` : failure.killed ? " from the video" : ""}`,
      );
    }
    if (!fs.existsSync(tempOutput) || fs.statSync(tempOutput).size === 0) {
      throw new Error("FFmpeg produced no audio file");
    }
    const filename = uniqueFilename(targetDirectory, base, ".m4a");
    const targetAbsolute = path.join(targetDirectory, filename);
    fs.renameSync(tempOutput, targetAbsolute);
    return targetAbsolute;
  } finally {
    try {
      if (fs.existsSync(tempOutput)) fs.unlinkSync(tempOutput);
    } catch {
      // Ignore temp cleanup errors.
    }
  }
}

function cleanupStaleAudioTemps(directory: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      cleanupStaleAudioTemps(absolute);
      continue;
    }
    if (!entry.name.startsWith(AUDIO_EXTRACT_PREFIX)) continue;
    try {
      if (Date.now() - fs.statSync(absolute).mtimeMs > 60 * 60 * 1000) {
        fs.unlinkSync(absolute);
      }
    } catch {
      // Ignore files that disappeared or cannot be removed.
    }
  }
}

export async function saveVideo(input: {
  stream: Readable;
  filename: string;
  folder?: string;
  /** Extract an M4A audio-only copy from an uploaded video and discard the video. */
  extractAudio?: boolean;
}): Promise<VideoAsset> {
  const extension = path.extname(input.filename).toLowerCase();
  const mime = MIME_BY_EXT[extension];
  if (!mime) {
    throw new Error(
      "Unsupported media type. Use MP4, M4V, WebM, OGV, MOV, MP3, M4A, AAC, WAV, OGG, FLAC or OPUS.",
    );
  }
  const folder = cleanRelative(input.folder ?? "");
  const directory = folder ? path.join(VIDEOS_DIR, folder) : VIDEOS_DIR;
  fs.mkdirSync(directory, { recursive: true });

  const safe = safeFilename(input.filename);
  const base = path.basename(safe, extension);
  if (input.extractAudio && !AUDIO_EXTENSIONS.has(extension)) {
    const tempId = randomUUID();
    const tempInput = path.join(directory, `${AUDIO_EXTRACT_PREFIX}source-${tempId}${extension}`);
    try {
      await pipeline(input.stream, fs.createWriteStream(tempInput));
      const targetAbsolute = await extractAudioOnly(tempInput, directory, base, tempId);
      return buildAsset(targetAbsolute, folder);
    } finally {
      try {
        if (fs.existsSync(tempInput)) fs.unlinkSync(tempInput);
      } catch {
        // Ignore temp cleanup errors.
      }
    }
  }

  const filename = uniqueFilename(directory, base, extension);
  const absolute = path.join(directory, filename);
  await pipeline(input.stream, fs.createWriteStream(absolute));
  return buildAsset(absolute, folder);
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
