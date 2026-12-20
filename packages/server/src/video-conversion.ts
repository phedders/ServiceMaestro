import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { VideoConversionJob, VideoConversionStatus } from "@sm/shared";
import { VIDEOS_DIR } from "./config.js";
import { resolveVideo, videoMime } from "./videos.js";

const jobs = new Map<string, VideoConversionJob>();
const children = new Map<string, ChildProcessByStdio<null, Readable, Readable>>();
const TEMP_PREFIX = ".sm-convert-";

function ffmpegPath(): string {
  return process.env.SM_FFMPEG_PATH?.trim() || "ffmpeg";
}

function ffprobePath(): string {
  return process.env.SM_FFPROBE_PATH?.trim() || "ffprobe";
}

function clone(job: VideoConversionJob): VideoConversionJob {
  return { ...job };
}

function isActive(job: VideoConversionJob): boolean {
  return job.status === "queued" || job.status === "running";
}

function relativeToVideos(absolute: string): string {
  return path.relative(VIDEOS_DIR, absolute).split(path.sep).join("/");
}

function reservedOutputs(): Set<string> {
  return new Set(
    [...jobs.values()].filter(isActive).map((job) => job.outputPath.toLowerCase()),
  );
}

function chooseOutputPath(absolute: string): string {
  const directory = path.dirname(absolute);
  const extension = path.extname(absolute);
  const base = path.basename(absolute, extension);
  const stem = extension.toLowerCase() === ".mp4" ? `${base}-converted` : base;
  const reserved = reservedOutputs();
  let counter = 1;
  while (true) {
    const name = counter === 1 ? `${stem}.mp4` : `${stem}-${counter}.mp4`;
    const candidate = path.join(directory, name);
    if (
      !fs.existsSync(candidate) &&
      !reserved.has(relativeToVideos(candidate).toLowerCase())
    ) {
      return candidate;
    }
    counter += 1;
  }
}

function pruneJobs(): void {
  const completed = [...jobs.values()]
    .filter((job) => !isActive(job))
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const excess = completed.length - 100;
  for (let index = 0; index < excess; index += 1) {
    jobs.delete(completed[index].id);
  }
}

function setJobStatus(
  job: VideoConversionJob,
  status: VideoConversionStatus,
  error: string | null = null,
): void {
  job.status = status;
  job.error = error;
  job.updatedAt = new Date().toISOString();
}

function errorSummary(stderr: string, fallback: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines.slice(-3).join(" ") || fallback).slice(0, 1000);
}

function runConversion(
  job: VideoConversionJob,
  sourceAbsolute: string,
  targetAbsolute: string,
): void {
  const tempAbsolute = path.join(
    path.dirname(targetAbsolute),
    `${TEMP_PREFIX}${job.id}.mp4`,
  );
  setJobStatus(job, "running");
  let durationSeconds = 0;
  let stderr = "";
  let stdoutBuffer = "";
  let finished = false;

  const finish = (status: VideoConversionStatus, error: string | null = null) => {
    if (finished) return;
    finished = true;
    children.delete(job.id);
    try {
      if (fs.existsSync(tempAbsolute)) fs.unlinkSync(tempAbsolute);
    } catch {
      // Ignore cleanup errors; the temp file is hidden from the library.
    }
    setJobStatus(job, status, error);
  };

  try {
    execFile(
      ffprobePath(),
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
        sourceAbsolute,
      ],
      { timeout: 15_000 },
      (error, stdout) => {
        if (error) return;
        const value = Number.parseFloat(String(stdout).trim());
        if (Number.isFinite(value) && value > 0) durationSeconds = value;
      },
    );
  } catch {
    // Duration is only used for progress display.
  }

  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn(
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
        "0:v:0",
        "-map",
        "0:a:0?",
        "-sn",
        "-dn",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
        "-f",
        "mp4",
        tempAbsolute,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (error) {
    finish("error", error instanceof Error ? error.message : String(error));
    return;
  }
  children.set(job.id, child);
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");

  child.stdout.on("data", (chunk: string) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      const separator = line.indexOf("=");
      if (separator < 0) continue;
      const key = line.slice(0, separator);
      const value = line.slice(separator + 1);
      if (key !== "out_time_us" && key !== "out_time_ms") continue;
      if (durationSeconds <= 0) continue;
      const microseconds = Number.parseInt(value, 10);
      if (!Number.isFinite(microseconds)) continue;
      const percent = (microseconds / (durationSeconds * 1_000_000)) * 100;
      job.progress = Math.max(job.progress, Math.min(99, Math.round(percent)));
      job.updatedAt = new Date().toISOString();
    }
  });

  child.stderr.on("data", (chunk: string) => {
    stderr = `${stderr}${chunk}`.slice(-4000);
  });

  child.on("error", (error) => {
    finish(
      "error",
      error.message.includes("ENOENT")
        ? "FFmpeg is not installed on the server"
        : error.message,
    );
  });

  child.on("close", (code, signal) => {
    if (finished) return;
    if (code !== 0) {
      finish(
        "error",
        errorSummary(
          stderr,
          signal ? `FFmpeg stopped by ${signal}` : `FFmpeg exited with code ${code}`,
        ),
      );
      return;
    }
    try {
      if (!fs.existsSync(tempAbsolute)) {
        finish("error", "FFmpeg produced no output file");
        return;
      }
      finished = true;
      fs.renameSync(tempAbsolute, targetAbsolute);
      job.progress = 100;
      setJobStatus(job, "done");
    } catch (error) {
      finish("error", error instanceof Error ? error.message : String(error));
    }
  });
}

export function listActiveVideoConversions(): VideoConversionJob[] {
  return [...jobs.values()]
    .filter(isActive)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(clone);
}

export function getVideoConversion(id: string): VideoConversionJob | null {
  const job = jobs.get(id);
  return job ? clone(job) : null;
}

export function startVideoConversion(relative: string): VideoConversionJob {
  const sourceAbsolute = resolveVideo(relative);
  if (!sourceAbsolute || !fs.existsSync(sourceAbsolute)) {
    throw new Error("Video not found");
  }
  if (videoMime(relative) === "application/octet-stream") {
    throw new Error("Unsupported video format");
  }
  const sourcePath = relativeToVideos(sourceAbsolute);
  const existing = [...jobs.values()].find(
    (job) => isActive(job) && job.path.toLowerCase() === sourcePath.toLowerCase(),
  );
  if (existing) throw new Error("A conversion is already running for this video");

  const targetAbsolute = chooseOutputPath(sourceAbsolute);
  const now = new Date().toISOString();
  const job: VideoConversionJob = {
    id: randomUUID(),
    path: sourcePath,
    outputPath: relativeToVideos(targetAbsolute),
    status: "queued",
    progress: 0,
    error: null,
    createdAt: now,
    updatedAt: now,
  };
  jobs.set(job.id, job);
  pruneJobs();
  void Promise.resolve().then(() => runConversion(job, sourceAbsolute, targetAbsolute));
  return clone(job);
}

function cleanupStaleTempFiles(directory: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      cleanupStaleTempFiles(absolute);
    } else if (entry.name.startsWith(TEMP_PREFIX) && entry.name.endsWith(".mp4")) {
      try {
        if (Date.now() - fs.statSync(absolute).mtimeMs > 60 * 60 * 1000) {
          fs.unlinkSync(absolute);
        }
      } catch {
        // Ignore files that disappeared or cannot be removed.
      }
    }
  }
}

cleanupStaleTempFiles(VIDEOS_DIR);
