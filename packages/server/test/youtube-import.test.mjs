import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("offers and performs YouTube imports through yt-dlp when available", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-youtube-import-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  const ytDlpLog = path.join(dir, "ytdlp-args.log");
  const fakeYtDlp = path.join(dir, "fake-yt-dlp");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.writeFileSync(
    fakeYtDlp,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("2026.01.01");
  process.exit(0);
}
fs.appendFileSync(process.env.SM_FAKE_YTDLP_LOG, JSON.stringify(args) + "\\n");
if (process.env.SM_FAKE_YTDLP_FAIL === "1") {
  console.error("ERROR: Video unavailable");
  process.exit(1);
}
const outIndex = args.indexOf("-o");
const template = args[outIndex + 1];
const formatIndex = args.indexOf("-f");
const format = formatIndex >= 0 ? args[formatIndex + 1] : "";
const extension = format.includes("bestaudio") ? "m4a" : "mp4";
fs.writeFileSync(
  path.join(path.dirname(template), "Test_Song_abc123." + extension),
  Buffer.from("fake-youtube-" + extension),
);
`,
    { mode: 0o755 },
  );

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { default: Fastify } = await import("fastify");
    const { videoRoutes } = await import(base + "routes/videos.js");
    const { getYtDlpStatus } = await import(base + "youtube-import.js");
    const fs = await import("node:fs");

    const user = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(user.id).token;
    const app = Fastify();
    await app.register(videoRoutes);
    const request = async (method, url, payload) => {
      const response = await app.inject({
        method,
        url,
        headers: {
          cookie,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });
      return { status: response.statusCode, body: response.json() };
    };

    const available = await getYtDlpStatus();
    const listed = await request("GET", "/api/videos");
    const video = await request("POST", "/api/videos/youtube", {
      url: "https://www.youtube.com/watch?v=abc123",
      folder: "backing",
    });
    const audio = await request("POST", "/api/videos/youtube", {
      url: "https://youtu.be/abc123",
      folder: "backing",
      extractAudio: true,
    });
    const badUrl = await request("POST", "/api/videos/youtube", {
      url: "https://example.com/watch?v=abc123",
    });
    process.env.SM_FAKE_YTDLP_FAIL = "1";
    const failed = await request("POST", "/api/videos/youtube", {
      url: "https://www.youtube.com/watch?v=bad",
    });
    delete process.env.SM_FAKE_YTDLP_FAIL;
    process.env.SM_YT_DLP_PATH = ${JSON.stringify(path.join(dir, "missing-yt-dlp"))};
    const unavailable = await getYtDlpStatus();
    const unavailablePull = await request("POST", "/api/videos/youtube", {
      url: "https://www.youtube.com/watch?v=abc123",
    });
    const tempDirs = fs
      .readdirSync(process.env.SM_VIDEOS_DIR)
      .filter((name) => name.startsWith(".sm-ytdlp-"));
    console.log(JSON.stringify({
      available,
      listed,
      video,
      audio,
      badUrl,
      failed,
      unavailable,
      unavailablePull,
      tempDirs,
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
      SM_YT_DLP_PATH: fakeYtDlp,
      SM_FAKE_YTDLP_LOG: ytDlpLog,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.deepEqual(data.available, { available: true, version: "2026.01.01" });
  assert.deepEqual(data.listed.body.ytDlp, { available: true, version: "2026.01.01" });
  assert.equal(data.video.status, 201);
  assert.equal(data.video.body.video.path, "backing/Test_Song_abc123.mp4");
  assert.equal(data.video.body.video.mime, "video/mp4");
  assert.equal(data.audio.status, 201);
  assert.equal(data.audio.body.video.path, "backing/Test_Song_abc123.m4a");
  assert.equal(data.audio.body.video.mime, "audio/mp4");
  assert.equal(data.badUrl.status, 400);
  assert.equal(data.badUrl.body.error, "Only YouTube URLs can be pulled with yt-dlp");
  assert.equal(data.failed.status, 400);
  assert.match(data.failed.body.error, /Video unavailable/);
  assert.deepEqual(data.unavailable, { available: false, version: null });
  assert.equal(data.unavailablePull.status, 503);
  assert.equal(data.unavailablePull.body.error, "yt-dlp is not installed on the server");
  assert.deepEqual(data.tempDirs, []);

  const invocations = fs
    .readFileSync(ytDlpLog, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(invocations.length, 3);
  assert.ok(invocations[0].includes("--no-playlist"));
  assert.ok(invocations[0].some((arg) => arg.includes("best[ext=mp4]")));
  assert.ok(invocations[1].some((arg) => arg.includes("bestaudio[ext=m4a]")));
  assert.equal(invocations[1].at(-1), "https://youtu.be/abc123");
});
