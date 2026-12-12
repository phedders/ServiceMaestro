import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const moduleBase = new URL("../dist/", import.meta.url).href;

test("video pages expose a seek command for the transport slider", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sm-video-seek-"));
  const emptyEnv = path.join(dir, "empty.env");
  const emptyConfig = path.join(dir, "config.yaml");
  fs.writeFileSync(emptyEnv, "");
  fs.writeFileSync(emptyConfig, "{}\n");

  const script = `
    const base = process.env.SM_MODULE_BASE;
    const { db } = await import(base + "db.js");
    const { live } = await import(base + "live.js");
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO setlists (id, name, service_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    ).run("video-set", "Video Service", "2026-12-14", now, now);
    db.prepare(
      "INSERT INTO setlist_items (id, setlist_id, position, kind, title, content, image_fit, rotation, max_lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run("video-item", "video-set", 0, "video", "Welcome video", "video.mp4", "scale", 90, 4);

    const started = live.start("video-set", "live");
    const first = live.command({ type: "videoSeek", seconds: 12.5 });
    const second = live.command({ type: "videoSeek", seconds: 42 });
    live.reportVideoStatus({
      path: "video.mp4",
      currentTime: 18.25,
      duration: 120,
      playing: true,
      outputId: "full",
    });
    const playback = live.getState().videoPlayback;
    live.reportVideoStatus(null);
    const cleared = live.getState().videoPlayback;
    console.log(JSON.stringify({
      page: {
        kind: started.pages[0]?.itemKind ?? null,
        source: started.pages[0]?.source ?? null,
        html: started.pages[0]?.html ?? "",
      },
      first: first.videoSeek,
      second: second.videoSeek,
      playback,
      cleared,
    }));
  `;

  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      SM_ENV_FILE: emptyEnv,
      SM_CONFIG_FILE: emptyConfig,
      SM_DATA_DIR: dir,
      SM_GIT_ENABLED: "false",
      SM_MODULE_BASE: moduleBase,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);

  assert.equal(data.page.kind, "video");
  assert.equal(data.page.source, "video.mp4");
  assert.match(data.page.html, /<video /);
  assert.match(data.page.html, /data-rotation="90"/);
  assert.match(data.page.html, /rotate\(90deg\)/);
  assert.equal(data.first.seconds, 12.5);
  assert.equal(data.second.seconds, 42);
  assert.ok(data.second.token > data.first.token);
  assert.equal(data.playback.path, "video.mp4");
  assert.equal(data.playback.currentTime, 18.25);
  assert.equal(data.playback.duration, 120);
  assert.equal(data.playback.playing, true);
  assert.equal(data.cleared, null);
});
