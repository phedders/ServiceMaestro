import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("converts an unplayable video in the background and lists the MP4", (t) => {
  const ffmpegCheck = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (ffmpegCheck.status !== 0) {
    t.skip("ffmpeg is not installed");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-video-convert-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  const generated = spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc=size=160x120:rate=5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=44100",
      "-t",
      "0.4",
      "-c:v",
      "mpeg2video",
      "-c:a",
      "mp2",
      "-f",
      "mpeg",
      path.join(videosDir, "legacy.mpg"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(generated.status, 0, generated.stderr);

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { listVideos } = await import(base + "videos.js");
    const { startVideoConversion, getVideoConversion, listActiveVideoConversions } =
      await import(base + "video-conversion.js");
    const before = listVideos().find((video) => video.path === "legacy.mpg");
    const started = startVideoConversion("legacy.mpg");
    const activeImmediately = listActiveVideoConversions().some((job) => job.id === started.id);
    let job = started;
    const deadline = Date.now() + 30_000;
    while (job.status === "queued" || job.status === "running") {
      if (Date.now() > deadline) throw new Error("conversion timed out");
      await new Promise((resolve) => setTimeout(resolve, 100));
      job = getVideoConversion(started.id);
    }
    const after = listVideos();
    console.log(JSON.stringify({
      beforePlayable: before.playable,
      activeImmediately,
      job,
      output: after.find((video) => video.path === job.outputPath),
    }));
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_VIDEOS_DIR: videosDir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
    timeout: 40_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.beforePlayable, false);
  assert.equal(data.job.status, "done");
  assert.equal(data.job.progress, 100);
  assert.equal(data.job.outputPath, "legacy.mp4");
  assert.equal(data.output?.playable, true);
  assert.equal(data.output?.name, "legacy.mp4");
});
