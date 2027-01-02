import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import type { VideoAsset, YtDlpStatus } from "@sm/shared";
import { VIDEOS_DIR } from "./config.js";
import { saveVideo } from "./videos.js";

const execFileAsync = promisify(execFile);
const YTDLP_PREFIX = ".sm-ytdlp-";
const STATUS_TTL_MS = 30_000;
const UNAVAILABLE_TTL_MS = 5_000;
const SERVICE_TIMEOUT_MS = 20 * 60 * 1000;

let statusCache: { key: string; at: number; status: YtDlpStatus } | null = null;

function ytDlpPath(): string {
  return process.env.SM_YT_DLP_PATH?.trim() || "yt-dlp";
}

function ytDlpServiceUrl(): string {
  return (process.env.SM_YTDLP_URL ?? process.env.SM_YT_DLP_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
}

function ytDlpToken(): string {
  return process.env.SM_YTDLP_TOKEN?.trim() ?? "";
}

function authHeaders(): Record<string, string> {
  const token = ytDlpToken();
  return token ? { authorization: `Bearer ${token}` } : {};
}

function ytDlpErrorSummary(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const meaningful = lines.filter((line) => !line.startsWith("[download]"));
  return (meaningful.slice(-3).join(" ") || lines.slice(-3).join(" ")).slice(0, 1000);
}

export async function getYtDlpStatus(refresh = false): Promise<YtDlpStatus> {
  const serviceUrl = ytDlpServiceUrl();
  const executable = ytDlpPath();
  const key = serviceUrl
    ? `service:${serviceUrl}:${ytDlpToken()}`
    : `binary:${executable}`;
  const ttl = statusCache?.status.available ? STATUS_TTL_MS : UNAVAILABLE_TTL_MS;
  if (
    !refresh &&
    statusCache &&
    statusCache.key === key &&
    Date.now() - statusCache.at < ttl
  ) {
    return { ...statusCache.status };
  }
  if (serviceUrl) {
    try {
      const response = await fetch(`${serviceUrl}/health`, {
        headers: authHeaders(),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`Service returned ${response.status}`);
      const data = (await response.json()) as {
        available?: unknown;
        version?: unknown;
      };
      const version =
        typeof data.version === "string"
          ? data.version.trim().slice(0, 100) || null
          : null;
      statusCache = {
        key,
        at: Date.now(),
        status: { available: data.available !== false, version },
      };
    } catch {
      statusCache = {
        key,
        at: Date.now(),
        status: { available: false, version: null },
      };
    }
    return { ...statusCache.status };
  }
  try {
    const result = await execFileAsync(executable, ["--version"], {
      timeout: 5_000,
      maxBuffer: 64 * 1024,
    });
    const version =
      String(result.stdout)
        .trim()
        .split(/\r?\n/)
        .find(Boolean)?.slice(0, 100) ?? null;
    statusCache = {
      key,
      at: Date.now(),
      status: { available: true, version },
    };
  } catch {
    statusCache = {
      key,
      at: Date.now(),
      status: { available: false, version: null },
    };
  }
  return { ...statusCache.status };
}

export function normalizeYouTubeUrl(value: string): string {
  const raw = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Enter a valid YouTube URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Enter a valid YouTube URL");
  }
  const host = parsed.hostname.toLowerCase();
  const isYouTube =
    host === "youtu.be" ||
    host === "youtube.com" ||
    host.endsWith(".youtube.com") ||
    host === "youtube-nocookie.com" ||
    host.endsWith(".youtube-nocookie.com");
  if (!isYouTube) throw new Error("Only YouTube URLs can be pulled with yt-dlp");
  return parsed.toString();
}

function cleanupStaleYtDlpTemps(directory: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(YTDLP_PREFIX)) continue;
    const absolute = path.join(directory, entry.name);
    try {
      if (Date.now() - fs.statSync(absolute).mtimeMs > 60 * 60 * 1000) {
        fs.rmSync(absolute, { recursive: true, force: true });
      }
    } catch {
      // Ignore temp directories that disappeared or cannot be removed.
    }
  }
}

try {
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  cleanupStaleYtDlpTemps(VIDEOS_DIR);
} catch {
  // The media library may not be writable yet; upload will surface the error.
}

async function downloadYouTubeFromService(
  input: {
    url: string;
    folder?: string;
    extractAudio?: boolean;
  },
  url: string,
): Promise<VideoAsset> {
  const serviceUrl = ytDlpServiceUrl();
  let response: Response;
  try {
    response = await fetch(`${serviceUrl}/download`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...authHeaders(),
      },
      body: JSON.stringify({ url, audio: input.extractAudio === true }),
      signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
    });
  } catch (error) {
    statusCache = null;
    const timedOut =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new Error(
      timedOut
        ? "YouTube download timed out"
        : "YouTube import service is not reachable",
    );
  }
  if (!response.ok) {
    let message = "";
    try {
      const data = (await response.json()) as { error?: unknown };
      if (typeof data?.error === "string") message = data.error;
    } catch {
      // Use the HTTP status below when the service did not return JSON.
    }
    if (response.status === 401) {
      throw new Error("YouTube import service rejected the shared token");
    }
    throw new Error(
      message
        ? `Could not pull from YouTube: ${message}`
        : `Could not pull from YouTube (service returned ${response.status})`,
    );
  }
  const encoded = response.headers.get("x-ytdlp-filename") ?? "";
  let filename = "youtube-media";
  if (encoded) {
    try {
      filename = decodeURIComponent(encoded);
    } catch {
      filename = encoded;
    }
  }
  if (!response.body) {
    throw new Error("YouTube import service returned no media");
  }
  const stream = Readable.fromWeb(
    response.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>,
  );
  return await saveVideo({
    stream,
    filename,
    folder: input.folder,
    extractAudio: input.extractAudio,
  });
}

export async function downloadYouTubeMedia(input: {
  url: string;
  folder?: string;
  extractAudio?: boolean;
}): Promise<VideoAsset> {
  const url = normalizeYouTubeUrl(input.url);
  const serviceUrl = ytDlpServiceUrl();
  const status = await getYtDlpStatus();
  if (!status.available) {
    throw new Error(
      serviceUrl
        ? "YouTube import service is not available"
        : "yt-dlp is not installed on the server",
    );
  }
  if (serviceUrl) {
    return downloadYouTubeFromService(input, url);
  }

  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(VIDEOS_DIR, YTDLP_PREFIX));
  try {
    const outputTemplate = path.join(tempDir, "%(title).120s [%(id)s].%(ext)s");
    const format = input.extractAudio
      ? "bestaudio[ext=m4a]/best[ext=m4a]/bestaudio/best"
      : "best[ext=mp4]/best[ext=webm]/best";
    try {
      await execFileAsync(
        ytDlpPath(),
        [
          "--no-playlist",
          "--playlist-items",
          "1",
          "--max-downloads",
          "1",
          "--no-progress",
          "--restrict-filenames",
          "--no-warnings",
          "--socket-timeout",
          "30",
          "-f",
          format,
          "-o",
          outputTemplate,
          url,
        ],
        { timeout: 15 * 60 * 1000, maxBuffer: 8 * 1024 * 1024 },
      );
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & {
        stderr?: string | Buffer;
        killed?: boolean;
        signal?: string;
      };
      if (failure.code === "ENOENT") {
        statusCache = null;
        throw new Error("yt-dlp is not installed on the server");
      }
      if (failure.killed || failure.code === "ETIMEDOUT") {
        throw new Error("YouTube download timed out");
      }
      const stderr =
        typeof failure.stderr === "string"
          ? failure.stderr
          : Buffer.isBuffer(failure.stderr)
            ? failure.stderr.toString("utf8")
            : "";
      const summary = ytDlpErrorSummary(stderr);
      throw new Error(
        `Could not pull from YouTube${summary ? `: ${summary}` : ""}`,
      );
    }

    const files = fs
      .readdirSync(tempDir, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith(".") &&
          !/\.(part|ytdl|temp)$/i.test(entry.name),
      )
      .map((entry) => {
        const absolute = path.join(tempDir, entry.name);
        return { name: entry.name, absolute, bytes: fs.statSync(absolute).size };
      })
      .sort((a, b) => b.bytes - a.bytes);
    const downloaded = files[0];
    if (!downloaded) {
      throw new Error("yt-dlp did not produce a media file");
    }
    return await saveVideo({
      stream: fs.createReadStream(downloaded.absolute),
      filename: downloaded.name,
      folder: input.folder,
      extractAudio: input.extractAudio,
    });
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors; stale hidden directories are cleaned on restart.
    }
  }
}
