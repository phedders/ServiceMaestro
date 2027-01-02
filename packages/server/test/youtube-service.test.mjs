import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("uses the optional yt-dlp service when SM_YTDLP_URL is configured", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-youtube-service-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const http = await import("node:http");
    const base = process.env.SM_MODULE_BASE;
    const requests = [];
    const server = http.createServer((req, res) => {
      if (req.headers.authorization !== "Bearer secret-token") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ available: true, version: "2026.12.12" }));
        return;
      }
      if (req.method === "POST" && req.url === "/download") {
        let raw = "";
        req.setEncoding("utf8");
        req.on("data", (chunk) => { raw += chunk; });
        req.on("end", () => {
          const body = JSON.parse(raw);
          requests.push(body);
          const filename = body.audio ? "Service Song.m4a" : "Service Song.mp4";
          const bytes = Buffer.from(body.audio ? "service-audio" : "service-video");
          res.writeHead(200, {
            "content-type": "application/octet-stream",
            "content-length": String(bytes.length),
            "x-ytdlp-filename": encodeURIComponent(filename),
          });
          res.end(bytes);
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    process.env.SM_YTDLP_URL = "http://127.0.0.1:" + address.port + "/";
    process.env.SM_YTDLP_TOKEN = "secret-token";
    const { getYtDlpStatus, downloadYouTubeMedia } = await import(base + "youtube-import.js");
    const { listVideos } = await import(base + "videos.js");
    const status = await getYtDlpStatus(true);
    const video = await downloadYouTubeMedia({
      url: "https://www.youtube.com/watch?v=abc123",
      folder: "backing",
    });
    const audio = await downloadYouTubeMedia({
      url: "https://youtu.be/abc123",
      folder: "backing",
      extractAudio: true,
    });
    const listed = listVideos().map((entry) => entry.path);
    await new Promise((resolve) => server.close(resolve));
    const unavailable = await getYtDlpStatus(true);
    let unavailableError = "";
    try {
      await downloadYouTubeMedia({ url: "https://youtu.be/abc123" });
    } catch (error) {
      unavailableError = error.message;
    }
    console.log(JSON.stringify({
      status,
      video,
      audio,
      listed,
      requests,
      unavailable,
      unavailableError,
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
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.deepEqual(data.status, { available: true, version: "2026.12.12" });
  assert.equal(data.video.path, "backing/Service-Song.mp4");
  assert.equal(data.video.mime, "video/mp4");
  assert.equal(data.audio.path, "backing/Service-Song.m4a");
  assert.equal(data.audio.mime, "audio/mp4");
  assert.deepEqual(data.listed, [
    "backing/Service-Song.m4a",
    "backing/Service-Song.mp4",
  ]);
  assert.deepEqual(data.requests, [
    { url: "https://www.youtube.com/watch?v=abc123", audio: false },
    { url: "https://youtu.be/abc123", audio: true },
  ]);
  assert.deepEqual(data.unavailable, { available: false, version: null });
  assert.equal(data.unavailableError, "YouTube import service is not available");
});
