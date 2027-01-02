import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("backing-track uploads can extract and keep audio only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-audio-extract-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  const videosDir = path.join(dir, "videos");
  const ffmpegLog = path.join(dir, "ffmpeg-args.log");
  const fakeFfmpeg = path.join(dir, "fake-ffmpeg");
  fs.mkdirSync(videosDir, { recursive: true });
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");
  fs.writeFileSync(
    fakeFfmpeg,
    `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.SM_FAKE_FFMPEG_LOG, JSON.stringify(args) + "\\n");
if (process.env.SM_FAKE_FFMPEG_FAIL === "1") {
  console.error("Stream map '0:a:0' matches no streams.");
  process.exit(1);
}
const output = args[args.length - 1];
fs.writeFileSync(output, Buffer.from("fake-m4a-audio"));
`,
    { mode: 0o755 },
  );

  const script = `
    import { Readable } from "node:stream";
    const base = process.env.SM_MODULE_BASE;
    const { saveVideo, listVideos } = await import(base + "videos.js");
    const { db } = await import(base + "db.js");
    const { createSession } = await import(base + "auth.js");
    const { COOKIE_NAME } = await import(base + "config.js");
    const { default: Fastify } = await import("fastify");
    const { default: multipart } = await import("@fastify/multipart");
    const { videoRoutes } = await import(base + "routes/videos.js");

    const extracted = await saveVideo({
      stream: Readable.from(Buffer.from("fake-video-bytes")),
      filename: "Worship Clip.mp4",
      folder: "backing",
      extractAudio: true,
    });
    const audioAsIs = await saveVideo({
      stream: Readable.from(Buffer.from("already-audio")),
      filename: "Already Audio.mp3",
      folder: "backing",
      extractAudio: true,
    });
    const videoAsIs = await saveVideo({
      stream: Readable.from(Buffer.from("keep-video")),
      filename: "Keep Video.mp4",
      folder: "backing",
    });

    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
    const cookie = COOKIE_NAME + "=" + createSession(admin.id).token;
    const app = Fastify();
    await app.register(multipart);
    await app.register(videoRoutes);
    const boundary = "----sm-audio-extract-test";
    const payload = Buffer.concat([
      Buffer.from('--' + boundary + '\\r\\nContent-Disposition: form-data; name="folder"\\r\\n\\r\\nsetlists\\r\\n'),
      Buffer.from('--' + boundary + '\\r\\nContent-Disposition: form-data; name="extractAudio"\\r\\n\\r\\n1\\r\\n'),
      Buffer.from('--' + boundary + '\\r\\nContent-Disposition: form-data; name="file"; filename="Route Clip.mp4"\\r\\nContent-Type: video/mp4\\r\\n\\r\\n'),
      Buffer.from("route-video"),
      Buffer.from('\\r\\n--' + boundary + '--\\r\\n'),
    ]);
    const response = await app.inject({
      method: "POST",
      url: "/api/videos",
      headers: {
        cookie,
        "content-type": "multipart/form-data; boundary=" + boundary,
      },
      payload,
    });
    const routed = response.json();

    process.env.SM_FAKE_FFMPEG_FAIL = "1";
    let failed = null;
    try {
      await saveVideo({
        stream: Readable.from(Buffer.from("silent-video")),
        filename: "Silent.mp4",
        folder: "backing",
        extractAudio: true,
      });
    } catch (error) {
      failed = error.message;
    }
    delete process.env.SM_FAKE_FFMPEG_FAIL;

    const listed = listVideos();
    const backingFiles = fs.readdirSync(process.env.SM_VIDEOS_DIR + "/backing");
    console.log(JSON.stringify({
      extracted,
      audioAsIs,
      videoAsIs,
      routeStatus: response.statusCode,
      routed,
      failed,
      listed,
      backingFiles,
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
      SM_FFMPEG_PATH: fakeFfmpeg,
      SM_FAKE_FFMPEG_LOG: ffmpegLog,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.deepEqual(
    { path: data.extracted.path, name: data.extracted.name, mime: data.extracted.mime, playable: data.extracted.playable },
    { path: "backing/Worship-Clip.m4a", name: "Worship-Clip.m4a", mime: "audio/mp4", playable: true },
  );
  assert.equal(data.audioAsIs.path, "backing/Already-Audio.mp3");
  assert.equal(data.videoAsIs.path, "backing/Keep-Video.mp4");
  assert.equal(data.routeStatus, 201);
  assert.equal(data.routed.video.path, "setlists/Route-Clip.m4a");
  assert.equal(data.routed.video.mime, "audio/mp4");
  assert.equal(data.failed, "The selected video has no audio track to extract.");
  assert.deepEqual(
    data.listed.map((entry) => entry.path),
    [
      "backing/Already-Audio.mp3",
      "backing/Keep-Video.mp4",
      "backing/Worship-Clip.m4a",
      "setlists/Route-Clip.m4a",
    ],
  );
  assert.deepEqual(data.backingFiles.sort(), [
    "Already-Audio.mp3",
    "Keep-Video.mp4",
    "Worship-Clip.m4a",
  ]);

  const invocations = fs
    .readFileSync(ffmpegLog, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(invocations.length, 3);
  assert.ok(invocations[0].includes("-vn"));
  assert.ok(invocations[0].includes("0:a:0"));
  assert.match(invocations[0].at(-1), /\.sm-audio-extract-.*\.m4a$/);
});
